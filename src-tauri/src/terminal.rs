use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::thread;

use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use tauri::{Emitter, State};

#[derive(Default)]
pub struct TerminalState {
    sessions: Mutex<HashMap<String, TerminalSession>>,
}

struct TerminalSession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalOutput {
    terminal_id: String,
    data: Vec<u8>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalExit {
    terminal_id: String,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalProfile {
    id: String,
    label: String,
    is_default: bool,
}

fn approved_workspace(
    workspace: &tauri::State<'_, super::WorkspaceState>,
) -> Result<PathBuf, String> {
    workspace
        .0
        .lock()
        .map_err(|error| error.to_string())?
        .clone()
        .ok_or_else(|| "Open a workspace before starting a terminal".to_string())
}

fn default_shell() -> String {
    #[cfg(windows)]
    {
        std::env::var("ComSpec").unwrap_or_else(|_| "cmd.exe".to_string())
    }

    #[cfg(not(windows))]
    {
        std::env::var("SHELL")
            .ok()
            .filter(|shell| !shell.is_empty() && std::path::Path::new(shell).is_file())
            .unwrap_or_else(|| {
                if std::path::Path::new("/bin/zsh").is_file() {
                    "/bin/zsh".to_string()
                } else {
                    "/bin/bash".to_string()
                }
            })
    }
}

fn shell_profiles() -> Vec<TerminalProfile> {
    #[cfg(windows)]
    {
        let mut profiles = Vec::new();
        if find_on_path("pwsh.exe").is_some() {
            profiles.push(TerminalProfile {
                id: "pwsh".to_string(),
                label: "PowerShell 7".to_string(),
                is_default: false,
            });
        }
        let powershell = std::env::var_os("SystemRoot")
            .map(|root| {
                PathBuf::from(root)
                    .join("System32")
                    .join("WindowsPowerShell")
                    .join("v1.0")
                    .join("powershell.exe")
            })
            .filter(|path| path.is_file());
        if powershell.is_some() {
            profiles.push(TerminalProfile {
                id: "powershell".to_string(),
                label: "Windows PowerShell".to_string(),
                is_default: true,
            });
        }
        if std::env::var_os("ComSpec").is_some() || find_on_path("cmd.exe").is_some() {
            profiles.push(TerminalProfile {
                id: "cmd".to_string(),
                label: "Command Prompt (cmd.exe)".to_string(),
                is_default: powershell.is_none(),
            });
        }
        if find_git_bash().is_some() {
            profiles.push(TerminalProfile {
                id: "gitbash".to_string(),
                label: "Git Bash".to_string(),
                is_default: false,
            });
        }
        profiles
    }

    #[cfg(not(windows))]
    {
        let default = default_shell();
        let default_name = Path::new(&default)
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("shell");
        let mut profiles = vec![TerminalProfile {
            id: "default".to_string(),
            label: format!("Default ({default_name})"),
            is_default: true,
        }];
        for (id, label, paths) in [
            ("zsh", "zsh", &["/bin/zsh"][..]),
            ("bash", "bash", &["/bin/bash"][..]),
            (
                "fish",
                "fish",
                &["/usr/local/bin/fish", "/opt/homebrew/bin/fish"][..],
            ),
        ] {
            if shell_on_path(id, paths).is_ok() {
                profiles.push(TerminalProfile {
                    id: id.to_string(),
                    label: label.to_string(),
                    is_default: false,
                });
            }
        }
        profiles
    }
}

fn find_on_path(program: &str) -> Option<PathBuf> {
    let path = Path::new(program);
    if path.is_absolute() && path.is_file() {
        return Some(path.to_path_buf());
    }
    let search_path = std::env::var_os("PATH")?;
    for directory in std::env::split_paths(&search_path) {
        let candidate = directory.join(program);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

// Locates Git Bash (bash.exe from Git for Windows) relative to `git.exe` on
// PATH or in the standard per-machine and per-user install locations.
#[cfg(windows)]
fn find_git_bash() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(git) = find_on_path("git.exe") {
        if let Some(root) = git.parent().and_then(Path::parent) {
            candidates.push(root.join("bin").join("bash.exe"));
            candidates.push(root.join("usr").join("bin").join("bash.exe"));
        }
    }
    for variable in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(root) = std::env::var_os(variable) {
            let git_root = PathBuf::from(root).join("Git");
            candidates.push(git_root.join("bin").join("bash.exe"));
            candidates.push(git_root.join("usr").join("bin").join("bash.exe"));
        }
    }
    if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
        let git_root = PathBuf::from(local_app_data).join("Programs").join("Git");
        candidates.push(git_root.join("bin").join("bash.exe"));
        candidates.push(git_root.join("usr").join("bin").join("bash.exe"));
    }
    candidates.into_iter().find(|path| path.is_file())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ShellKind {
    PowerShell,
    Bash,
    Zsh,
    Fish,
    Cmd,
    Other,
}

fn shell_kind(profile: &str, shell: &str) -> ShellKind {
    match profile {
        #[cfg(windows)]
        "pwsh" | "powershell" => ShellKind::PowerShell,
        #[cfg(windows)]
        "gitbash" => ShellKind::Bash,
        #[cfg(windows)]
        "cmd" => ShellKind::Cmd,
        "bash" => ShellKind::Bash,
        "zsh" => ShellKind::Zsh,
        "fish" => ShellKind::Fish,
        _ => {
            let name = Path::new(shell)
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or_default()
                .to_ascii_lowercase();
            if name.contains("zsh") {
                ShellKind::Zsh
            } else if name.contains("bash") {
                ShellKind::Bash
            } else if name.contains("fish") {
                ShellKind::Fish
            } else if name.contains("pwsh") || name.contains("powershell") {
                ShellKind::PowerShell
            } else if name == "cmd.exe" || name == "cmd" {
                ShellKind::Cmd
            } else {
                ShellKind::Other
            }
        }
    }
}

const POWERSHELL_INTEGRATION: &str = r#"# DevPilot shell integration: reports command boundaries and the current
# directory through OSC 633 so the IDE can show exit status and inherit cwd.
if ($global:__DevPilotInstalled) { return }
$global:__DevPilotInstalled = $true
$global:__DevPilotEsc = [char]27
$global:__DevPilotBel = [char]7
$global:__DevPilotLastHistory = 0
function global:prompt {
  $devpilotSuccess = $?
  $devpilotExit = 0
  if ($devpilotSuccess) {
    $devpilotExit = 0
  } elseif ($global:LASTEXITCODE -ne $null) {
    $devpilotExit = [int]$global:LASTEXITCODE
  } else {
    $devpilotExit = 1
  }
  $devpilotHistory = 0
  try {
    $devpilotItem = Get-History -Count 1 -ErrorAction SilentlyContinue
    if ($devpilotItem -ne $null) { $devpilotHistory = [int]$devpilotItem.Id }
  } catch { }
  if ($global:__DevPilotLastHistory -gt 0 -and $devpilotHistory -gt $global:__DevPilotLastHistory) {
    [Console]::Write("$($global:__DevPilotEsc)]633;D;$devpilotExit$($global:__DevPilotBel)")
  }
  $global:__DevPilotLastHistory = $devpilotHistory
  $devpilotPromptPath = $null
  try {
    $devpilotCwd = (Get-Location).ProviderPath
    if ($devpilotCwd) {
      $devpilotPromptPath = $devpilotCwd
      [Console]::Write("$($global:__DevPilotEsc)]633;P;Cwd=$devpilotCwd$($global:__DevPilotBel)")
    }
  } catch { }
  if (-not $devpilotPromptPath) {
    try { $devpilotPromptPath = (Get-Location).Path } catch { $devpilotPromptPath = "PS" }
  }
  if ($devpilotPromptPath.StartsWith('\\?\UNC\')) {
    $devpilotPromptPath = '\\' + $devpilotPromptPath.Substring(8)
  } elseif ($devpilotPromptPath.StartsWith('\\?\')) {
    $devpilotPromptPath = $devpilotPromptPath.Substring(4)
  }
  return "$($global:__DevPilotEsc)]633;A$($global:__DevPilotBel)$devpilotPromptPath> $($global:__DevPilotEsc)]633;B$($global:__DevPilotBel)"
}
"#;

const BASH_INTEGRATION: &str = r#"# DevPilot shell integration. DevPilot launches bash with --rcfile pointing
# here, so recreate login-shell initialization before installing the hooks.
if [ -f /etc/profile ]; then . /etc/profile; fi
if [ -f "$HOME/.bash_profile" ]; then
  . "$HOME/.bash_profile"
elif [ -f "$HOME/.bash_login" ]; then
  . "$HOME/.bash_login"
elif [ -f "$HOME/.profile" ]; then
  . "$HOME/.profile"
fi
if [ -f "$HOME/.bashrc" ]; then . "$HOME/.bashrc"; fi

__devpilot_esc=$'\033'
__devpilot_bel=$'\a'
__devpilot_b_prompt='\[\e]633;B\a\]'

__devpilot_pc_decl=$(declare -p PROMPT_COMMAND 2>/dev/null)
case "$__devpilot_pc_decl" in
  "declare -a"*) __devpilot_previous_prompt_command=$(printf '%s;' "${PROMPT_COMMAND[@]}") ;;
  *) __devpilot_previous_prompt_command=${PROMPT_COMMAND-} ;;
esac
unset __devpilot_pc_decl

__devpilot_display_path() {
  if command -v cygpath >/dev/null 2>&1; then
    cygpath -w "$PWD"
  else
    printf '%s' "$PWD"
  fi
}

__devpilot_prompt_command() {
  local __devpilot_status=$?
  printf '%s]633;D;%s%s' "$__devpilot_esc" "$__devpilot_status" "$__devpilot_bel"
  printf '%s]633;P;Cwd=%s%s' "$__devpilot_esc" "$PWD" "$__devpilot_bel"
  if [ -n "$__devpilot_previous_prompt_command" ]; then
    eval "$__devpilot_previous_prompt_command"
  fi
  PS1='$(__devpilot_display_path)> '"$__devpilot_b_prompt"
  printf '%s]633;A%s' "$__devpilot_esc" "$__devpilot_bel"
}

PROMPT_COMMAND=__devpilot_prompt_command
PS0="${PS0-}${__devpilot_esc}]633;C${__devpilot_bel}"
"#;

const ZSH_SHELL_ENV: &str = r#"# DevPilot shell integration bootstrap.
if [[ -n "${DEVPILOT_USER_ZDOTDIR-}" && -f "${DEVPILOT_USER_ZDOTDIR}/.zshenv" ]]; then
  __devpilot_zdotdir="$ZDOTDIR"
  ZDOTDIR="$DEVPILOT_USER_ZDOTDIR"
  source "$DEVPILOT_USER_ZDOTDIR/.zshenv"
  ZDOTDIR="$__devpilot_zdotdir"
  unset __devpilot_zdotdir
fi
"#;

const ZSH_PROFILE: &str = r#"# DevPilot shell integration bootstrap.
if [[ -n "${DEVPILOT_USER_ZDOTDIR-}" && -f "${DEVPILOT_USER_ZDOTDIR}/.zprofile" ]]; then
  __devpilot_zdotdir="$ZDOTDIR"
  ZDOTDIR="$DEVPILOT_USER_ZDOTDIR"
  source "$DEVPILOT_USER_ZDOTDIR/.zprofile"
  ZDOTDIR="$__devpilot_zdotdir"
  unset __devpilot_zdotdir
fi
"#;

const ZSH_LOGIN: &str = r#"# DevPilot shell integration bootstrap.
if [[ -n "${DEVPILOT_USER_ZDOTDIR-}" && -f "${DEVPILOT_USER_ZDOTDIR}/.zlogin" ]]; then
  __devpilot_zdotdir="$ZDOTDIR"
  ZDOTDIR="$DEVPILOT_USER_ZDOTDIR"
  source "$DEVPILOT_USER_ZDOTDIR/.zlogin"
  ZDOTDIR="$__devpilot_zdotdir"
  unset __devpilot_zdotdir
fi
"#;

const ZSH_INTEGRATION: &str = r#"# DevPilot shell integration: sources the user's zshrc, then reports command
# boundaries and the current directory through OSC 633.
if [[ -n "${DEVPILOT_USER_ZDOTDIR-}" && -f "${DEVPILOT_USER_ZDOTDIR}/.zshrc" ]]; then
  __devpilot_zdotdir="$ZDOTDIR"
  ZDOTDIR="$DEVPILOT_USER_ZDOTDIR"
  source "$DEVPILOT_USER_ZDOTDIR/.zshrc"
  ZDOTDIR="$__devpilot_zdotdir"
  unset __devpilot_zdotdir
fi
if [[ -n "${DEVPILOT_USER_ZDOTDIR-}" ]]; then
  ZDOTDIR="$DEVPILOT_USER_ZDOTDIR"
fi

autoload -Uz add-zsh-hook
setopt prompt_subst

__devpilot_esc=$'\e'
__devpilot_bel=$'\a'
__devpilot_b_prompt='%{'$'\e'']633;B\a%}'

__devpilot_display_path() {
  if (( $+commands[cygpath] )); then
    cygpath -w "$PWD"
  else
    print -rn -- "$PWD"
  fi
}

__devpilot_preexec() {
  printf '%s]633;C%s' "$__devpilot_esc" "$__devpilot_bel"
}

__devpilot_precmd() {
  local __devpilot_status=$?
  printf '%s]633;D;%s%s' "$__devpilot_esc" "$__devpilot_status" "$__devpilot_bel"
  printf '%s]633;P;Cwd=%s%s' "$__devpilot_esc" "$PWD" "$__devpilot_bel"
  PS1='$(__devpilot_display_path)> '"$__devpilot_b_prompt"
  printf '%s]633;A%s' "$__devpilot_esc" "$__devpilot_bel"
}

add-zsh-hook preexec __devpilot_preexec
add-zsh-hook precmd __devpilot_precmd
"#;

struct IntegrationScripts {
    bash_rc: PathBuf,
    powershell: PathBuf,
    zsh_dir: PathBuf,
}

fn prepare_integration_at(dir: &Path) -> Result<IntegrationScripts, String> {
    let zsh_dir = dir.join("zsh");
    std::fs::create_dir_all(&zsh_dir).map_err(|error| {
        format!("Could not create the terminal integration directory: {error}")
    })?;
    let write = |path: &Path, contents: &str| -> Result<(), String> {
        std::fs::write(path, contents)
            .map_err(|error| format!("Could not write {}: {error}", path.display()))
    };
    let bash_rc = dir.join("devpilot.bash");
    let powershell = dir.join("devpilot.ps1");
    write(&bash_rc, BASH_INTEGRATION)?;
    write(&powershell, POWERSHELL_INTEGRATION)?;
    write(&zsh_dir.join(".zshenv"), ZSH_SHELL_ENV)?;
    write(&zsh_dir.join(".zprofile"), ZSH_PROFILE)?;
    write(&zsh_dir.join(".zshrc"), ZSH_INTEGRATION)?;
    write(&zsh_dir.join(".zlogin"), ZSH_LOGIN)?;
    Ok(IntegrationScripts {
        bash_rc,
        powershell,
        zsh_dir,
    })
}

static INTEGRATION_SCRIPTS: OnceLock<Result<IntegrationScripts, String>> = OnceLock::new();

// Writes the integration scripts once per process. The directory is scoped by
// PID so multiple DevPilot instances never truncate each other's active files.
fn integration_scripts() -> Result<&'static IntegrationScripts, String> {
    INTEGRATION_SCRIPTS
        .get_or_init(|| {
            prepare_integration_at(
                &std::env::temp_dir().join(format!(
                    "devpilot-shell-integration-{}",
                    std::process::id()
                )),
            )
        })
        .as_ref()
        .map_err(Clone::clone)
}

#[cfg(windows)]
fn msys_path(path: &Path) -> String {
    let mut text = path.to_string_lossy().replace('\\', "/");
    if let Some(stripped) = text.strip_prefix("//?/") {
        text = stripped.to_string();
    }
    if text.len() > 1 && text.as_bytes()[1] == b':' {
        return format!("/{}{}", text[..1].to_ascii_lowercase(), &text[2..]);
    }
    text
}

#[cfg(not(windows))]
fn msys_path(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

// Applies per-shell integration hooks. PowerShell gets a startup script, bash
// gets an rcfile that replays login initialization, and zsh gets a temporary
// ZDOTDIR whose dotfiles source the user's originals before adding hooks.
fn apply_shell_integration(
    kind: ShellKind,
    scripts: &IntegrationScripts,
    args: &mut Vec<String>,
    env: &mut Vec<(String, String)>,
    user_env: &[(String, String)],
) -> Result<(), String> {
    match kind {
        ShellKind::PowerShell => {
            args.push("-NoExit".to_string());
            args.push("-ExecutionPolicy".to_string());
            args.push("Bypass".to_string());
            args.push("-File".to_string());
            args.push(scripts.powershell.to_string_lossy().into_owned());
            Ok(())
        }
        ShellKind::Bash => {
            args.retain(|arg| arg != "-l" && arg != "--login");
            // Bash only accepts GNU long options before single-letter flags.
            args.insert(0, msys_path(&scripts.bash_rc));
            args.insert(0, "--rcfile".to_string());
            Ok(())
        }
        ShellKind::Zsh => {
            let user_zdotdir = user_env
                .iter()
                .rev()
                .find(|(key, _)| key == "ZDOTDIR")
                .map(|(_, value)| value.clone())
                .or_else(|| std::env::var("ZDOTDIR").ok())
                .or_else(|| home_dir().map(|path| path.to_string_lossy().into_owned()))
                .ok_or_else(|| "Could not determine the zsh configuration directory".to_string())?;
            env.push(("DEVPILOT_USER_ZDOTDIR".to_string(), user_zdotdir));
            env.push(("ZDOTDIR".to_string(), scripts.zsh_dir.to_string_lossy().into_owned()));
            Ok(())
        }
        ShellKind::Cmd => {
            env.push(("PROMPT".to_string(), "$P$G".to_string()));
            Ok(())
        }
        ShellKind::Fish => {
            args.push("-C".to_string());
            args.push("function fish_prompt; printf '%s> ' $PWD; end".to_string());
            Ok(())
        }
        _ => Ok(()),
    }
}

fn path_within(root: &Path, candidate: &Path) -> bool {
    #[cfg(windows)]
    {
        let root = root.to_string_lossy().to_ascii_lowercase();
        let candidate = candidate.to_string_lossy().to_ascii_lowercase();
        candidate == root || candidate.starts_with(&format!("{root}\\"))
    }
    #[cfg(not(windows))]
    {
        candidate == root || candidate.starts_with(root)
    }
}

fn resolve_terminal_cwd(root: &Path, requested: Option<String>) -> PathBuf {
    requested
        .map(PathBuf::from)
        .and_then(|path| std::fs::canonicalize(path).ok())
        .filter(|path| path.is_dir() && path_within(root, path))
        .unwrap_or_else(|| root.to_path_buf())
}

// Windows canonicalization returns verbatim paths (\\?\C:\...). Shells and
// their prompts should receive normal paths (C:\..., \\server\share).
fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        let text = path.to_string_lossy();
        if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{rest}"));
        }
        if let Some(rest) = text.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    path.to_path_buf()
}

struct ShellLaunch {
    args: Vec<String>,
    env: Vec<(String, String)>,
}

fn prepare_shell_launch(
    profile: &str,
    shell: &str,
    extra_args: Vec<String>,
    user_env: Vec<(String, String)>,
) -> Result<ShellLaunch, String> {
    if extra_args.iter().any(|arg| arg.contains('\0')) {
        return Err("Shell arguments cannot contain NUL characters".to_string());
    }
    for (key, value) in &user_env {
        if key.is_empty() || key.contains('=') || key.contains('\0') || value.contains('\0') {
            return Err(format!("Invalid environment variable: {key}"));
        }
    }
    let kind = shell_kind(profile, shell);
    let mut args: Vec<String> = shell_args(profile).into_iter().map(str::to_string).collect();
    args.extend(extra_args);
    let mut env: Vec<(String, String)> = vec![
        ("TERM".to_string(), "xterm-256color".to_string()),
        ("COLORTERM".to_string(), "truecolor".to_string()),
    ];
    env.extend(user_env.iter().cloned());
    match integration_scripts() {
        Ok(scripts) => {
            if let Err(error) = apply_shell_integration(kind, scripts, &mut args, &mut env, &user_env)
            {
                eprintln!("[DevPilot terminal] Shell integration disabled: {error}");
            }
        }
        Err(error) => {
            eprintln!("[DevPilot terminal] Shell integration disabled: {error}");
        }
    }
    Ok(ShellLaunch { args, env })
}

// Arguments each shell profile is launched with.
fn shell_args(profile: &str) -> Vec<&'static str> {
    match profile {
        #[cfg(windows)]
        "gitbash" => vec!["--login", "-i"],
        #[cfg(windows)]
        "powershell" | "pwsh" => vec!["-NoLogo"],
        // POSIX shells start as interactive login shells so ~/.bash_profile,
        // ~/.zprofile and friends configure PATH, toolchains and aliases the
        // same way a system terminal would.
        #[cfg(not(windows))]
        "bash" | "zsh" | "fish" | "default" => vec!["-l", "-i"],
        _ => Vec::new(),
    }
}

fn shell_for_profile(profile: &str) -> Result<String, String> {
    match profile {
        "default" => Ok(default_shell()),
        #[cfg(windows)]
        "pwsh" => find_on_path("pwsh.exe")
            .map(|path| path.to_string_lossy().into_owned())
            .ok_or_else(|| "PowerShell 7 is not installed or is not on PATH".to_string()),
        #[cfg(windows)]
        "powershell" => std::env::var_os("SystemRoot")
            .map(|root| {
                PathBuf::from(root)
                    .join("System32")
                    .join("WindowsPowerShell")
                    .join("v1.0")
                    .join("powershell.exe")
            })
            .filter(|path| path.is_file())
            .map(|path| path.to_string_lossy().into_owned())
            .ok_or_else(|| "Windows PowerShell could not be found".to_string()),
        #[cfg(windows)]
        "cmd" => std::env::var("ComSpec")
            .ok()
            .filter(|path| Path::new(path).is_file())
            .or_else(|| find_on_path("cmd.exe").map(|path| path.to_string_lossy().into_owned()))
            .ok_or_else(|| "Command Prompt could not be found".to_string()),
        #[cfg(windows)]
        "gitbash" => find_git_bash()
            .map(|path| path.to_string_lossy().into_owned())
            .ok_or_else(|| "Git Bash was not found. Install Git for Windows.".to_string()),
        #[cfg(not(windows))]
        "zsh" => shell_on_path("zsh", &["/bin/zsh"]),
        #[cfg(not(windows))]
        "bash" => shell_on_path("bash", &["/bin/bash"]),
        #[cfg(not(windows))]
        "fish" => shell_on_path("fish", &["/usr/local/bin/fish", "/opt/homebrew/bin/fish"]),
        _ => Err(format!("Unknown terminal profile: {profile}")),
    }
}

#[cfg(not(windows))]
fn shell_on_path(name: &str, standard_paths: &[&str]) -> Result<String, String> {
    standard_paths
        .iter()
        .map(Path::new)
        .find(|path| path.is_file())
        .map(|path| path.to_string_lossy().into_owned())
        .or_else(|| find_on_path(name).map(|path| path.to_string_lossy().into_owned()))
        .ok_or_else(|| format!("{name} is not installed"))
}

// Opens a web link from terminal output in the user's default browser. Only
// http(s) and mailto links are allowed, and the URL is passed as a single
// argument (no shell) so terminal output cannot inject commands.
#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let lower = url.trim().to_ascii_lowercase();
    let allowed = lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("mailto:");
    if !allowed {
        return Err("Only http, https and mailto links can be opened".to_string());
    }
    if url.chars().any(char::is_control) {
        return Err("Link contains invalid characters".to_string());
    }
    let url = url.trim();

    #[cfg(target_os = "windows")]
    let status = Command::new("rundll32")
        .arg("url.dll,FileProtocolHandler")
        .arg(url)
        .status();
    #[cfg(target_os = "macos")]
    let status = Command::new("open").arg(url).status();
    #[cfg(all(unix, not(target_os = "macos")))]
    let status = Command::new("xdg-open").arg(url).status();

    match status {
        Ok(status) if status.success() => Ok(()),
        Ok(status) => Err(format!("The link opener exited with status {status}")),
        Err(error) => Err(format!("Could not open link: {error}")),
    }
}

#[tauri::command]
pub fn list_terminal_profiles() -> Vec<TerminalProfile> {
    shell_profiles()
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn start_terminal(
    app: tauri::AppHandle,
    terminals: State<'_, TerminalState>,
    workspace: State<'_, super::WorkspaceState>,
    terminal_id: String,
    shell_profile: String,
    cols: u16,
    rows: u16,
    cwd: Option<String>,
    env: Option<HashMap<String, String>>,
    args: Option<Vec<String>>,
) -> Result<(), String> {
    if terminal_id.is_empty() {
        return Err("Terminal ID cannot be empty".to_string());
    }
    let root = approved_workspace(&workspace)?;
    let root = std::fs::canonicalize(root).map_err(|error| error.to_string())?;
    if !root.is_dir() {
        return Err("Workspace root is not a directory".to_string());
    }
    let working_dir = strip_verbatim_prefix(&resolve_terminal_cwd(&root, cwd));
    let shell = shell_for_profile(&shell_profile)?;
    let launch = prepare_shell_launch(
        &shell_profile,
        &shell,
        args.unwrap_or_default(),
        env.map(|env| env.into_iter().collect()).unwrap_or_default(),
    )?;

    let mut sessions = terminals
        .sessions
        .lock()
        .map_err(|error| error.to_string())?;
    if sessions.contains_key(&terminal_id) {
        return Err("Terminal session already exists".to_string());
    }

    let pty = native_pty_system();
    let pair = pty
        .openpty(PtySize {
            rows: rows.max(2),
            cols: cols.max(2),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|error| format!("Could not create terminal: {error}"))?;

    let mut command = CommandBuilder::new(shell);
    for arg in &launch.args {
        command.arg(arg);
    }
    for (key, value) in &launch.env {
        command.env(key, value);
    }
    command.cwd(&working_dir);
    let reader = pair
        .master
        .try_clone_reader()
        .map_err(|error| format!("Could not read terminal output: {error}"))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|error| format!("Could not write to terminal: {error}"))?;
    let child = pair
        .slave
        .spawn_command(command)
        .map_err(|error| format!("Could not start shell: {error}"))?;

    sessions.insert(
        terminal_id.clone(),
        TerminalSession {
            master: pair.master,
            writer,
            child,
        },
    );
    drop(sessions);

    let app_handle = app.clone();
    let session_id = terminal_id.clone();
    thread::spawn(move || {
        let mut reader = reader;
        let mut buffer = [0u8; 4096];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(length) => {
                    let payload = TerminalOutput {
                        terminal_id: session_id.clone(),
                        data: buffer[..length].to_vec(),
                    };
                    if let Err(error) = app_handle.emit("terminal://output", payload) {
                        eprintln!("[DevPilot terminal] Could not emit output: {error}");
                    }
                }
                Err(error) => {
                    eprintln!("[DevPilot terminal] Could not read output: {error}");
                    break;
                }
            }
        }

        if let Err(error) = app_handle.emit(
            "terminal://exit",
            TerminalExit {
                terminal_id: session_id.clone(),
            },
        ) {
            eprintln!("[DevPilot terminal] Could not emit exit: {error}");
        }
    });

    Ok(())
}

#[tauri::command]
pub fn write_terminal(
    terminals: State<'_, TerminalState>,
    terminal_id: String,
    data: String,
) -> Result<(), String> {
    let mut sessions = terminals
        .sessions
        .lock()
        .map_err(|error| error.to_string())?;
    let session = sessions
        .get_mut(&terminal_id)
        .ok_or_else(|| "Terminal session is not running".to_string())?;
    session
        .writer
        .write_all(data.as_bytes())
        .and_then(|_| session.writer.flush())
        .map_err(|error| format!("Could not write to terminal: {error}"))
}

#[tauri::command]
pub fn resize_terminal(
    terminals: State<'_, TerminalState>,
    terminal_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let sessions = terminals
        .sessions
        .lock()
        .map_err(|error| error.to_string())?;
    let session = sessions
        .get(&terminal_id)
        .ok_or_else(|| "Terminal session is not running".to_string())?;
    session
        .master
        .resize(PtySize {
            rows: rows.max(2),
            cols: cols.max(2),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|error| format!("Could not resize terminal: {error}"))
}

fn stop_session(mut session: TerminalSession) -> Result<(), String> {
    let already_exited = session
        .child
        .try_wait()
        .map_err(|error| format!("Could not check terminal process: {error}"))?
        .is_some();
    if !already_exited {
        session
            .child
            .kill()
            .map_err(|error| format!("Could not stop terminal process: {error}"))?;
        session
            .child
            .wait()
            .map_err(|error| format!("Could not wait for terminal process: {error}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn close_terminal(
    terminals: State<'_, TerminalState>,
    terminal_id: String,
) -> Result<(), String> {
    let session = terminals
        .sessions
        .lock()
        .map_err(|error| error.to_string())?
        .remove(&terminal_id);
    if let Some(session) = session {
        stop_session(session)?;
    }
    Ok(())
}

pub fn close_all(terminals: &TerminalState) {
    let sessions = match terminals.sessions.lock() {
        Ok(mut sessions) => std::mem::take(&mut *sessions),
        Err(error) => {
            eprintln!("[DevPilot terminal] Could not access sessions: {error}");
            return;
        }
    };
    for (terminal_id, session) in sessions {
        if let Err(error) = stop_session(session) {
            eprintln!("[DevPilot terminal] Could not close {terminal_id}: {error}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        integration_scripts, prepare_shell_launch, resolve_terminal_cwd, shell_args,
        shell_for_profile, strip_verbatim_prefix, ShellKind,
    };

    #[test]
    fn rejects_unlisted_shell_profiles() {
        assert!(shell_for_profile("custom-shell.exe").is_err());
    }

    #[test]
    fn integration_scripts_emit_osc_633() {
        let scripts = integration_scripts().expect("integration scripts");
        let bash = std::fs::read_to_string(&scripts.bash_rc).expect("bash integration");
        let powershell =
            std::fs::read_to_string(&scripts.powershell).expect("powershell integration");
        let zsh = std::fs::read_to_string(scripts.zsh_dir.join(".zshrc")).expect("zsh integration");
        for script in [bash, powershell, zsh] {
            assert!(script.contains("]633;A"));
            assert!(script.contains("]633;D;"));
            assert!(script.contains("]633;P;Cwd="));
        }
    }

    #[test]
    fn rejects_invalid_environment_names() {
        let result = prepare_shell_launch(
            "bash",
            "/bin/bash",
            Vec::new(),
            vec![("BAD=KEY".to_string(), "1".to_string())],
        );
        assert!(result.is_err());
    }

    #[test]
    fn rejects_nul_in_shell_arguments() {
        let result = prepare_shell_launch(
            "bash",
            "/bin/bash",
            vec!["bad\0arg".to_string()],
            Vec::new(),
        );
        assert!(result.is_err());
    }

    #[test]
    fn cwd_is_confined_to_the_workspace() {
        let base = std::env::temp_dir().join(format!(
            "devpilot-cwd-test-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let root = base.join("root");
        let inside = root.join("nested");
        let outside = base.join("outside");
        std::fs::create_dir_all(&inside).expect("inside directory");
        std::fs::create_dir_all(&outside).expect("outside directory");
        let root = std::fs::canonicalize(&root).expect("canonical root");
        let inside = std::fs::canonicalize(&inside).expect("canonical inside");

        assert_eq!(
            resolve_terminal_cwd(&root, Some(inside.to_string_lossy().into_owned())),
            inside
        );
        assert_eq!(
            resolve_terminal_cwd(&root, Some(outside.to_string_lossy().into_owned())),
            root
        );
        assert_eq!(resolve_terminal_cwd(&root, None), root);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[cfg(windows)]
    #[test]
    fn converts_paths_for_git_bash() {
        use super::msys_path;
        use std::path::Path;
        assert_eq!(
            msys_path(Path::new(r"C:\Users\me\devpilot.bash")),
            "/c/Users/me/devpilot.bash"
        );
        assert_eq!(
            msys_path(Path::new(r"\\?\C:\Temp\devpilot.bash")),
            "/c/Temp/devpilot.bash"
        );
    }

    #[cfg(windows)]
    #[test]
    fn strips_verbatim_prefix_from_shell_cwd() {
        use std::path::PathBuf;
        assert_eq!(
            strip_verbatim_prefix(std::path::Path::new(r"\\?\C:\Users\me\project")),
            PathBuf::from(r"C:\Users\me\project")
        );
        assert_eq!(
            strip_verbatim_prefix(std::path::Path::new(r"\\?\UNC\server\share\project")),
            PathBuf::from(r"\\server\share\project")
        );
        assert_eq!(
            strip_verbatim_prefix(std::path::Path::new(r"C:\Users\me\project")),
            PathBuf::from(r"C:\Users\me\project")
        );
    }

    #[cfg(windows)]
    #[test]
    fn git_bash_launch_uses_rcfile() {
        let launch = prepare_shell_launch(
            "gitbash",
            r"C:\Program Files\Git\bin\bash.exe",
            Vec::new(),
            Vec::new(),
        )
        .expect("git bash launch");
        assert!(launch.args.iter().any(|arg| arg == "--rcfile"));
        assert!(!launch.args.iter().any(|arg| arg == "--login" || arg == "-l"));
        assert!(launch
            .args
            .iter()
            .any(|arg| arg.starts_with('/') && arg.ends_with("devpilot.bash")));
        let rcfile_index = launch
            .args
            .iter()
            .position(|arg| arg == "--rcfile")
            .expect("rcfile flag");
        let interactive_index = launch
            .args
            .iter()
            .position(|arg| arg == "-i")
            .expect("interactive flag");
        assert!(rcfile_index < interactive_index);
    }

    #[cfg(windows)]
    #[test]
    fn powershell_launch_runs_the_integration_script() {
        let launch =
            prepare_shell_launch("powershell", "powershell.exe", Vec::new(), Vec::new())
                .expect("powershell launch");
        assert!(launch.args.iter().any(|arg| arg == "-NoExit"));
        assert!(launch.args.iter().any(|arg| arg == "-File"));
        assert!(launch
            .args
            .iter()
            .any(|arg| arg.ends_with("devpilot.ps1")));
    }

    #[test]
    fn shell_kinds_cover_supported_shells() {
        use super::shell_kind;
        assert_eq!(shell_kind("bash", "/bin/bash"), ShellKind::Bash);
        assert_eq!(shell_kind("zsh", "/bin/zsh"), ShellKind::Zsh);
        assert_eq!(shell_kind("fish", "/usr/local/bin/fish"), ShellKind::Fish);
        assert_eq!(
            shell_kind("default", "/bin/zsh"),
            ShellKind::Zsh
        );
        assert_eq!(
            shell_kind("default", "/opt/homebrew/bin/bash"),
            ShellKind::Bash
        );
        assert_eq!(shell_kind("default", "/usr/bin/fish"), ShellKind::Fish);
        assert_eq!(shell_kind("other", "/bin/tcsh"), ShellKind::Other);
    }

    #[cfg(windows)]
    #[test]
    fn git_bash_launches_as_login_interactive() {
        assert_eq!(shell_args("gitbash"), vec!["--login", "-i"]);
    }

    #[cfg(windows)]
    #[test]
    fn powershell_suppresses_logo() {
        assert_eq!(shell_args("powershell"), vec!["-NoLogo"]);
        assert_eq!(shell_args("pwsh"), vec!["-NoLogo"]);
    }

    #[cfg(not(windows))]
    #[test]
    fn posix_shells_start_as_login_interactive() {
        assert_eq!(shell_args("bash"), vec!["-l", "-i"]);
        assert_eq!(shell_args("zsh"), vec!["-l", "-i"]);
        assert_eq!(shell_args("fish"), vec!["-l", "-i"]);
        assert_eq!(shell_args("default"), vec!["-l", "-i"]);
    }

    // End-to-end PTY smoke test: spawn each discoverable Windows shell, send
    // a command, verify its output comes back, then kill the process.
    #[cfg(windows)]
    #[test]
    fn spawns_shells_and_kills_them() {
        use super::{find_git_bash, prepare_shell_launch, shell_for_profile};
        use portable_pty::{native_pty_system, CommandBuilder, PtySize};
        use std::io::{Read, Write};
        use std::sync::mpsc;
        use std::time::{Duration, Instant};

        let mut profiles = vec!["powershell", "cmd"];
        if find_git_bash().is_some() {
            profiles.push("gitbash");
        }

        for profile in profiles {
            let shell = shell_for_profile(profile)
                .unwrap_or_else(|error| panic!("{profile} should be discoverable: {error}"));
            let pair = native_pty_system()
                .openpty(PtySize {
                    rows: 24,
                    cols: 80,
                    pixel_width: 0,
                    pixel_height: 0,
                })
                .expect("openpty");
            let launch = prepare_shell_launch(profile, &shell, Vec::new(), Vec::new())
                .unwrap_or_else(|error| panic!("{profile} launch should be valid: {error}"));
            let mut command = CommandBuilder::new(&shell);
            for arg in &launch.args {
                command.arg(arg);
            }
            for (key, value) in &launch.env {
                command.env(key, value);
            }
            let mut child = pair.slave.spawn_command(command).expect("spawn shell");
            let mut writer = pair.master.take_writer().expect("pty writer");
            let mut reader = pair.master.try_clone_reader().expect("pty reader");

            let (tx, rx) = mpsc::channel::<Vec<u8>>();
            std::thread::spawn(move || {
                let mut buffer = [0u8; 1024];
                loop {
                    match reader.read(&mut buffer) {
                        Ok(0) | Err(_) => break,
                        Ok(length) => {
                            if tx.send(buffer[..length].to_vec()).is_err() {
                                break;
                            }
                        }
                    }
                }
            });

            fn count_occurrences(haystack: &[u8], needle: &[u8]) -> usize {
                haystack
                    .windows(needle.len())
                    .filter(|window| *window == needle)
                    .count()
            }

            let marker = b"devpilot-pty-marker";
            let command = if profile == "powershell" {
                b"Write-Output devpilot-pty-marker\r".as_slice()
            } else {
                b"echo devpilot-pty-marker\r".as_slice()
            };
            writer.write_all(command).expect("write to pty");
            writer.flush().expect("flush pty input");

            // PowerShell queries the terminal for its cursor position
            // (\x1b[6n, a Device Status Report) before rendering the prompt and
            // blocks until the terminal replies. xterm.js answers this
            // automatically in the app, so the smoke test emulates the reply
            // or the shell never reads the queued command.
            let mut output: Vec<u8> = Vec::new();
            let mut cursor_reports = 0usize;
            let deadline = Instant::now() + Duration::from_secs(30);
            loop {
                if count_occurrences(&output, marker) > 0 {
                    break;
                }
                let remaining = deadline.saturating_duration_since(Instant::now());
                if remaining.is_zero() {
                    panic!("timed out waiting for {profile} output; raw bytes: {output:02x?}");
                }
                let chunk = rx.recv_timeout(remaining).unwrap_or_else(|_| {
                    panic!("timed out waiting for {profile} output; raw bytes: {output:02x?}")
                });
                output.extend_from_slice(&chunk);
                let requests = count_occurrences(&output, b"\x1b[6n");
                while cursor_reports < requests {
                    writer
                        .write_all(b"\x1b[1;1R")
                        .expect("write cursor position report");
                    writer.flush().expect("flush cursor position report");
                    cursor_reports += 1;
                }
            }
            assert!(
                count_occurrences(&output, marker) > 0,
                "{profile} output missing marker: {}",
                String::from_utf8_lossy(&output)
            );

            child.kill().expect("kill shell");
            child.wait().expect("shell exit");
        }
    }
}
