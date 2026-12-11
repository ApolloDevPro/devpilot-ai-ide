use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::thread;

use notify::Watcher;
use sha2::{Digest, Sha256};
use tauri::{Emitter, Manager};

// Holds the active recursive file watcher for the open workspace, if any.
#[derive(Default)]
struct WatcherState(Mutex<Option<notify::RecommendedWatcher>>);

// Canonical path of the currently open workspace root. Used to keep every
// file tool inside the workspace unless the user explicitly picked a path via
// a native dialog (documentation FR-06 / section 16.2).
#[derive(Default)]
struct WorkspaceState(Mutex<Option<PathBuf>>);

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct BackendConnection {
    base_url: String,
    token: String,
}

#[derive(Default)]
struct BackendRuntime {
    child: Mutex<Option<Child>>,
    connection: Mutex<Option<BackendConnection>>,
    startup_error: Mutex<Option<String>>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DirEntryInfo {
    name: String,
    path: String,
    is_dir: bool,
}

#[derive(serde::Serialize)]
struct FileData {
    content: String,
    hash: String,
}

#[derive(serde::Serialize)]
struct WriteResult {
    hash: String,
}

fn hash_bytes(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

fn workspace_root(state: &tauri::State<WorkspaceState>) -> Result<PathBuf, String> {
    let guard = state.0.lock().map_err(|error| error.to_string())?;
    guard
        .clone()
        .ok_or_else(|| "No workspace is open".to_string())
}

// Resolves a path while ensuring it stays inside the workspace root. Existing
// ancestors are canonicalized so symlinks cannot be used to escape; the
// remaining (not yet created) components are appended lexically. Any `..`
// component is rejected outright.
fn ensure_within_workspace(
    state: &tauri::State<WorkspaceState>,
    path: &str,
) -> Result<PathBuf, String> {
    let root = workspace_root(state)?;
    let candidate = PathBuf::from(path);
    if candidate.is_relative() || !candidate.has_root() {
        return Err("Path must be absolute".to_string());
    }
    if candidate
        .components()
        .any(|component| component == Component::ParentDir)
    {
        return Err("Path escapes the workspace".to_string());
    }

    let probe = if candidate.exists() {
        std::fs::canonicalize(&candidate).map_err(|error| error.to_string())?
    } else {
        let mut ancestor = candidate.clone();
        let mut tail: Vec<std::ffi::OsString> = Vec::new();
        while !ancestor.exists() {
            match ancestor.file_name() {
                Some(name) => tail.push(name.to_os_string()),
                None => return Err("Invalid path".to_string()),
            }
            if !ancestor.pop() {
                return Err("Invalid path".to_string());
            }
        }
        let mut resolved = std::fs::canonicalize(&ancestor).map_err(|error| error.to_string())?;
        for part in tail.iter().rev() {
            resolved.push(part);
        }
        resolved
    };

    if !probe.starts_with(&root) {
        return Err("Path escapes the workspace".to_string());
    }
    Ok(candidate)
}

// Rejects modifications to the workspace root itself (delete/rename source).
fn ensure_not_root(
    state: &tauri::State<WorkspaceState>,
    resolved: &Path,
) -> Result<(), String> {
    let root = workspace_root(state)?;
    let normalized = std::fs::canonicalize(resolved).unwrap_or_else(|_| resolved.to_path_buf());
    if normalized == root {
        return Err("Cannot modify the workspace root".to_string());
    }
    Ok(())
}

// Records the active workspace root. Called after the folder picker succeeds.
#[tauri::command]
fn set_workspace(state: tauri::State<WorkspaceState>, root: String) -> Result<(), String> {
    let canonical = std::fs::canonicalize(&root).map_err(|error| error.to_string())?;
    if !canonical.is_dir() {
        return Err("Workspace root is not a directory".to_string());
    }
    let mut slot = state.0.lock().map_err(|error| error.to_string())?;
    *slot = Some(canonical);
    Ok(())
}

// Opens the native folder picker. Runs on a blocking thread so the UI thread
// stays responsive while the OS dialog is shown.
#[tauri::command]
async fn pick_folder() -> Option<String> {
    tauri::async_runtime::spawn_blocking(|| {
        rfd::FileDialog::new()
            .pick_folder()
            .map(|path| path.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten()
}

// Opens the native save dialog, used by "Save As…".
#[tauri::command]
async fn pick_save_path(default_name: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_file_name(&default_name)
            .save_file()
            .map(|path| path.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
fn read_dir(state: tauri::State<WorkspaceState>, path: String) -> Result<Vec<DirEntryInfo>, String> {
    let safe = ensure_within_workspace(&state, &path)?;
    let mut entries = Vec::new();
    let directory = std::fs::read_dir(&safe).map_err(|error| error.to_string())?;
    for entry in directory {
        let entry = entry.map_err(|error| error.to_string())?;
        let file_type = entry.file_type().map_err(|error| error.to_string())?;
        entries.push(DirEntryInfo {
            name: entry.file_name().to_string_lossy().to_string(),
            path: entry.path().to_string_lossy().to_string(),
            is_dir: file_type.is_dir(),
        });
    }
    entries.sort_by(|left, right| {
        right
            .is_dir
            .cmp(&left.is_dir)
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });
    Ok(entries)
}

#[tauri::command]
fn read_file(
    state: tauri::State<WorkspaceState>,
    path: String,
    allow_outside: Option<bool>,
) -> Result<FileData, String> {
    let target = if allow_outside.unwrap_or(false) {
        PathBuf::from(&path)
    } else {
        ensure_within_workspace(&state, &path)?
    };
    let bytes = std::fs::read(&target).map_err(|error| error.to_string())?;
    let content = String::from_utf8(bytes.clone())
        .map_err(|_| "File is not valid UTF-8 text".to_string())?;
    Ok(FileData {
        content,
        hash: hash_bytes(&bytes),
    })
}

#[tauri::command]
fn path_exists(state: tauri::State<WorkspaceState>, path: String) -> Result<bool, String> {
    let safe = ensure_within_workspace(&state, &path)?;
    Ok(safe.exists())
}

// Writes text to a file. When expected_hash is supplied, the write is refused
// if the file on disk no longer matches, preventing silent overwrites of
// external changes (documentation FR-23). allow_outside is only set by Save As
// after the user granted a destination through the native save dialog.
#[tauri::command]
fn write_file(
    state: tauri::State<WorkspaceState>,
    path: String,
    content: String,
    expected_hash: Option<String>,
    allow_outside: Option<bool>,
) -> Result<WriteResult, String> {
    let target = if allow_outside.unwrap_or(false) {
        std::fs::canonicalize(&path).unwrap_or_else(|_| PathBuf::from(&path))
    } else {
        ensure_within_workspace(&state, &path)?
    };
    if let Some(expected) = expected_hash {
        let current = std::fs::read(&target).map_err(|_| "conflict".to_string())?;
        if hash_bytes(&current) != expected {
            return Err("conflict".to_string());
        }
    }
    std::fs::write(&target, content.as_bytes()).map_err(|error| error.to_string())?;
    let written = std::fs::read(&target).map_err(|error| error.to_string())?;
    Ok(WriteResult {
        hash: hash_bytes(&written),
    })
}

#[tauri::command]
fn create_file(state: tauri::State<WorkspaceState>, path: String) -> Result<(), String> {
    let target = ensure_within_workspace(&state, &path)?;
    if target.exists() {
        return Err("A file or folder with that name already exists".to_string());
    }
    std::fs::write(&target, b"").map_err(|error| error.to_string())
}

#[tauri::command]
fn create_dir(state: tauri::State<WorkspaceState>, path: String) -> Result<(), String> {
    let target = ensure_within_workspace(&state, &path)?;
    if target.exists() {
        return Err("A file or folder with that name already exists".to_string());
    }
    std::fs::create_dir_all(&target).map_err(|error| error.to_string())
}

#[tauri::command]
fn rename_path(
    state: tauri::State<WorkspaceState>,
    from: String,
    to: String,
) -> Result<(), String> {
    let source = ensure_within_workspace(&state, &from)?;
    ensure_not_root(&state, &source)?;
    let destination = ensure_within_workspace(&state, &to)?;
    if destination.exists() {
        return Err("A file or folder with that name already exists".to_string());
    }
    std::fs::rename(&source, &destination).map_err(|error| error.to_string())
}

#[tauri::command]
fn delete_path(state: tauri::State<WorkspaceState>, path: String) -> Result<(), String> {
    let target = ensure_within_workspace(&state, &path)?;
    ensure_not_root(&state, &target)?;
    if target.is_dir() {
        std::fs::remove_dir_all(&target).map_err(|error| error.to_string())
    } else {
        std::fs::remove_file(&target).map_err(|error| error.to_string())
    }
}

// Starts (and replaces any previous) recursive watcher for the workspace and
// emits "workspace://fs-change" with the affected paths.
#[tauri::command]
fn watch_workspace(
    app: tauri::AppHandle,
    state: tauri::State<WatcherState>,
    root: String,
) -> Result<(), String> {
    let mut slot = state.0.lock().map_err(|error| error.to_string())?;
    *slot = None;
    let handle = app.clone();
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        if let Ok(event) = result {
            let relevant = matches!(
                event.kind,
                notify::EventKind::Create(_)
                    | notify::EventKind::Modify(_)
                    | notify::EventKind::Remove(_)
            );
            if relevant {
                let paths: Vec<String> = event
                    .paths
                    .iter()
                    .map(|path| path.to_string_lossy().to_string())
                    .collect();
                let _ = handle.emit("workspace://fs-change", paths);
            }
        }
    })
    .map_err(|error| error.to_string())?;
    watcher
        .watch(std::path::Path::new(&root), notify::RecursiveMode::Recursive)
        .map_err(|error| error.to_string())?;
    *slot = Some(watcher);
    Ok(())
}

fn start_backend(_app: &tauri::AppHandle) -> Result<(Child, BackendConnection), String> {
    #[cfg(debug_assertions)]
    let backend_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("backend");
    #[cfg(not(debug_assertions))]
    let backend_dir = _app
        .path()
        .resource_dir()
        .map_err(|error| format!("Could not locate application resources: {error}"))?
        .join("backend");

    if !backend_dir.is_dir() {
        return Err(format!(
            "Backend files were not found at {}",
            backend_dir.display()
        ));
    }

    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|error| format!("Could not reserve a local backend port: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| format!("Could not read the local backend port: {error}"))?
        .port();
    drop(listener);

    let mut token_bytes = [0_u8; 32];
    getrandom::fill(&mut token_bytes)
        .map_err(|error| format!("Could not generate the backend launch token: {error}"))?;
    let token = hex::encode(token_bytes);
    let port_arg = port.to_string();

    let mut candidates: Vec<(std::ffi::OsString, Vec<&str>)> = Vec::new();
    if let Some(python) = std::env::var_os("DEVPILOT_PYTHON") {
        candidates.push((python, vec!["-m"]));
    } else {
        let venv_python = if cfg!(windows) {
            backend_dir.join(".venv").join("Scripts").join("python.exe")
        } else {
            backend_dir.join(".venv").join("bin").join("python")
        };
        if venv_python.is_file() {
            candidates.push((venv_python.into_os_string(), vec!["-m"]));
        }
        #[cfg(windows)]
        candidates.push(("py".into(), vec!["-3.13", "-m"]));
        candidates.push(("python".into(), vec!["-m"]));
        #[cfg(not(windows))]
        candidates.push(("python3".into(), vec!["-m"]));
    }

    let mut spawn_errors = Vec::new();
    for (program, prefix_args) in candidates {
        let mut command = Command::new(&program);
        command
            .args(prefix_args)
            .arg("uvicorn")
            .arg("app.main:app")
            .arg("--host")
            .arg("127.0.0.1")
            .arg("--port")
            .arg(&port_arg)
            .arg("--no-access-log")
            .current_dir(&backend_dir)
            .env("DEVPILOT_API_TOKEN", &token)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());

        match command.spawn() {
            Ok(mut child) => {
                if let Some(stderr) = child.stderr.take() {
                    thread::spawn(move || {
                        for line in BufReader::new(stderr).lines() {
                            match line {
                                Ok(line) => eprintln!("[DevPilot backend] {line}"),
                                Err(error) => {
                                    eprintln!(
                                        "[DevPilot backend] Could not read log output: {error}"
                                    );
                                    break;
                                }
                            }
                        }
                    });
                }
                return Ok((
                    child,
                    BackendConnection {
                        base_url: format!("http://127.0.0.1:{port}"),
                        token,
                    },
                ));
            }
            Err(error) => spawn_errors.push(format!("{}: {error}", program.to_string_lossy())),
        }
    }

    Err(format!(
        "Could not start the FastAPI backend. Install its requirements or set DEVPILOT_PYTHON. {}",
        spawn_errors.join("; ")
    ))
}

#[tauri::command]
fn backend_connection(state: tauri::State<BackendRuntime>) -> Result<BackendConnection, String> {
    if let Some(error) = state
        .startup_error
        .lock()
        .map_err(|error| error.to_string())?
        .clone()
    {
        return Err(error);
    }

    let mut child = state.child.lock().map_err(|error| error.to_string())?;
    let process = child
        .as_mut()
        .ok_or_else(|| "The FastAPI backend process is not running".to_string())?;
    if let Some(status) = process.try_wait().map_err(|error| error.to_string())? {
        return Err(format!(
            "The FastAPI backend stopped during startup (exit status {status})"
        ));
    }

    state
        .connection
        .lock()
        .map_err(|error| error.to_string())?
        .clone()
        .ok_or_else(|| "The FastAPI backend connection is not available".to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(WatcherState::default())
        .manage(WorkspaceState::default())
        .manage(BackendRuntime::default())
        .setup(|app| {
            let state = app.state::<BackendRuntime>();
            match start_backend(app.handle()) {
                Ok((child, connection)) => {
                    *state
                        .child
                        .lock()
                        .map_err(|error| std::io::Error::other(error.to_string()))? = Some(child);
                    *state
                        .connection
                        .lock()
                        .map_err(|error| std::io::Error::other(error.to_string()))? =
                        Some(connection);
                }
                Err(error) => {
                    eprintln!("[DevPilot backend] {error}");
                    *state
                        .startup_error
                        .lock()
                        .map_err(|error| std::io::Error::other(error.to_string()))? = Some(error);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            backend_connection,
            pick_folder,
            pick_save_path,
            set_workspace,
            read_dir,
            read_file,
            path_exists,
            write_file,
            create_file,
            create_dir,
            rename_path,
            delete_path,
            watch_workspace
        ])
        .build(tauri::generate_context!())
        .expect("error while building DevPilot AI IDE")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                let state = app_handle.state::<BackendRuntime>();
                match state.child.lock() {
                    Ok(mut child) => {
                        if let Some(mut child) = child.take() {
                            if let Err(error) = child.kill() {
                                if child.try_wait().ok().flatten().is_none() {
                                    eprintln!("[DevPilot backend] Could not stop process: {error}");
                                }
                            }
                            if let Err(error) = child.wait() {
                                eprintln!(
                                    "[DevPilot backend] Could not wait for process exit: {error}"
                                );
                            }
                        }
                    }
                    Err(error) => {
                        eprintln!("[DevPilot backend] Could not access process state: {error}")
                    }
                };
            }
        });
}
