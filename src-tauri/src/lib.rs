mod extensions;
mod terminal;

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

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

// Paths the user has explicitly approved through native dialogs. Webview
// JavaScript cannot extend these lists — only `pick_folder` and
// `pick_save_path` (which show real OS dialogs) add entries — so the
// workspace boundary is enforced here in Rust, not by frontend policy.
#[derive(Default)]
struct ApprovedPaths {
    // Canonical workspace roots chosen via the folder picker. Persisted to
    // the app config directory so recent-workspace reopening still works
    // after a restart without trusting paths stored by the frontend.
    workspaces: Mutex<Vec<PathBuf>>,
    // Resolved paths chosen via the save dialog. Files opened from here may
    // be read/written even though they live outside the workspace (Save As
    // to an external location, then subsequent saves to the same file).
    files: Mutex<Vec<PathBuf>>,
}

fn approved_workspaces_file(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join("approved-workspaces.json"))
}

fn load_approved_workspaces(app: &tauri::AppHandle) -> Vec<PathBuf> {
    let Some(file) = approved_workspaces_file(app) else {
        return Vec::new();
    };
    let Ok(text) = std::fs::read_to_string(&file) else {
        return Vec::new();
    };
    let Ok(paths) = serde_json::from_str::<Vec<String>>(&text) else {
        return Vec::new();
    };
    paths
        .iter()
        .filter_map(|path| std::fs::canonicalize(path).ok())
        .collect()
}

fn persist_approved_workspaces(app: &tauri::AppHandle, workspaces: &[PathBuf]) {
    let Some(file) = approved_workspaces_file(app) else {
        return;
    };
    let strings: Vec<String> = workspaces
        .iter()
        .map(|path| path.to_string_lossy().to_string())
        .collect();
    let Ok(json) = serde_json::to_string(&strings) else {
        return;
    };
    if let Some(parent) = file.parent() {
        if let Err(error) = std::fs::create_dir_all(parent) {
            eprintln!("[DevPilot] Could not create config directory: {error}");
            return;
        }
    }
    if let Err(error) = std::fs::write(&file, json) {
        eprintln!("[DevPilot] Could not persist approved workspaces: {error}");
    }
}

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
    encoding: String,
    eol: String,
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

const BOM_UTF8: [u8; 3] = [0xEF, 0xBB, 0xBF];
const BOM_UTF16LE: [u8; 2] = [0xFF, 0xFE];
const BOM_UTF16BE: [u8; 2] = [0xFE, 0xFF];

// Detects the on-disk text encoding. Only the BOM-marked variants we can
// round-trip losslessly are recognized; everything else is treated as UTF-8.
fn detect_encoding(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&BOM_UTF8) {
        "utf8-bom"
    } else if bytes.starts_with(&BOM_UTF16LE) {
        "utf16le"
    } else if bytes.starts_with(&BOM_UTF16BE) {
        "utf16be"
    } else {
        "utf8"
    }
}

fn decode_text(bytes: &[u8], encoding: &str) -> Result<String, String> {
    match encoding {
        "utf8-bom" => {
            let body: &[u8] = if bytes.len() >= BOM_UTF8.len() {
                &bytes[BOM_UTF8.len()..]
            } else {
                &[]
            };
            String::from_utf8(body.to_vec())
                .map_err(|_| "File is not valid UTF-8 text".to_string())
        }
        "utf16le" | "utf16be" => {
            let body: &[u8] = if bytes.len() >= 2 { &bytes[2..] } else { &[] };
            let mut units = Vec::with_capacity(body.len() / 2);
            for chunk in body.chunks_exact(2) {
                let pair = [chunk[0], chunk[1]];
                units.push(if encoding == "utf16le" {
                    u16::from_le_bytes(pair)
                } else {
                    u16::from_be_bytes(pair)
                });
            }
            String::from_utf16(&units)
                .map_err(|_| "File is not valid UTF-16 text".to_string())
        }
        _ => String::from_utf8(bytes.to_vec())
            .map_err(|_| "File is not valid UTF-8 text".to_string()),
    }
}

fn detect_eol(text: &str) -> &'static str {
    if text.contains("\r\n") {
        "crlf"
    } else if text.contains('\r') {
        "cr"
    } else {
        "lf"
    }
}

// Normalizes every recognized line terminator to `eol` so the editor's
// newline handling (which works in LF) never silently rewrites the file.
fn normalize_eol(text: &str, eol: &str) -> String {
    let lf = text.replace("\r\n", "\n").replace('\r', "\n");
    match eol {
        "crlf" => lf.replace('\n', "\r\n"),
        "cr" => lf.replace('\n', "\r"),
        _ => lf,
    }
}

fn encode_text(text: &str, encoding: &str) -> Vec<u8> {
    match encoding {
        "utf8-bom" => {
            let mut buffer = BOM_UTF8.to_vec();
            buffer.extend_from_slice(text.as_bytes());
            buffer
        }
        "utf16le" | "utf16be" => {
            let mut buffer = if encoding == "utf16be" {
                BOM_UTF16BE.to_vec()
            } else {
                BOM_UTF16LE.to_vec()
            };
            for unit in text.encode_utf16() {
                if encoding == "utf16be" {
                    buffer.extend_from_slice(&unit.to_be_bytes());
                } else {
                    buffer.extend_from_slice(&unit.to_le_bytes());
                }
            }
            buffer
        }
        _ => text.as_bytes().to_vec(),
    }
}

fn workspace_root(state: &tauri::State<WorkspaceState>) -> Result<PathBuf, String> {
    let guard = state.0.lock().map_err(|error| error.to_string())?;
    guard
        .clone()
        .ok_or_else(|| "No workspace is open".to_string())
}

// Directories that are never scanned for search or watched for change events.
const IGNORED_DIR_NAMES: &[&str] = &[
    "node_modules",
    ".git",
    "target",
    "dist",
    "build",
    ".venv",
    "venv",
    "__pycache__",
    ".next",
    ".turbo",
    ".idea",
    ".vscode",
];

fn is_ignored_path(path: &std::path::Path) -> bool {
    path.components().any(|component| match component {
        Component::Normal(name) => IGNORED_DIR_NAMES
            .iter()
            .any(|ignored| name.eq_ignore_ascii_case(ignored)),
        _ => false,
    })
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchMatch {
    path: String,
    line: usize,
    column: usize,
    preview: String,
}

const MAX_SEARCH_FILE_BYTES: u64 = 2_000_000;
const MAX_SEARCH_RESULTS: usize = 2000;

// Case-insensitive (by default) text search across the workspace. Skips the
// same directories as the explorer, binary/non-UTF-8 files and large files.
#[tauri::command]
fn search_workspace(
    state: tauri::State<WorkspaceState>,
    query: String,
    case_sensitive: Option<bool>,
    max_results: Option<usize>,
) -> Result<Vec<SearchMatch>, String> {
    let root = workspace_root(&state)?;
    let needle = query.trim().to_string();
    if needle.is_empty() {
        return Ok(Vec::new());
    }
    let case_sensitive = case_sensitive.unwrap_or(false);
    let limit = max_results.unwrap_or(MAX_SEARCH_RESULTS).min(MAX_SEARCH_RESULTS);
    let lowered_needle = needle.to_lowercase();

    let mut results: Vec<SearchMatch> = Vec::new();
    let mut stack = vec![root];

    while let Some(dir) = stack.pop() {
        if results.len() >= limit {
            break;
        }
        let entries = match std::fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            if results.len() >= limit {
                break;
            }
            let path = entry.path();
            if is_ignored_path(&path) {
                continue;
            }
            let file_type = match entry.file_type() {
                Ok(file_type) => file_type,
                Err(_) => continue,
            };
            if file_type.is_dir() {
                stack.push(path);
                continue;
            }
            if !file_type.is_file() {
                continue;
            }
            if entry.metadata().map(|meta| meta.len()).unwrap_or(0) > MAX_SEARCH_FILE_BYTES {
                continue;
            }
            let bytes = match std::fs::read(&path) {
                Ok(bytes) => bytes,
                Err(_) => continue,
            };
            let text = match String::from_utf8(bytes) {
                Ok(text) => text,
                Err(_) => continue,
            };
            let path_string = path.to_string_lossy().to_string();
            for (index, line) in text.lines().enumerate() {
                let haystack = if case_sensitive {
                    line.to_string()
                } else {
                    line.to_lowercase()
                };
                let target = if case_sensitive {
                    &needle
                } else {
                    &lowered_needle
                };
                if let Some(position) = haystack.find(target) {
                    results.push(SearchMatch {
                        path: path_string.clone(),
                        line: index + 1,
                        column: position + 1,
                        preview: line.trim().chars().take(200).collect(),
                    });
                    if results.len() >= limit {
                        break;
                    }
                }
            }
        }
    }

    Ok(results)
}

// Resolves a path against the filesystem: existing paths are canonicalized,
// missing tail components (a file that does not exist yet) are appended to
// the canonicalized existing ancestor.
fn resolve_candidate(candidate: &Path) -> Result<PathBuf, String> {
    if candidate.exists() {
        return std::fs::canonicalize(candidate).map_err(|error| error.to_string());
    }
    let mut ancestor = candidate.to_path_buf();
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
    Ok(resolved)
}

// Validates that a caller-supplied path is absolute and contains no `..`,
// then resolves it (see `resolve_candidate`).
fn resolved_key(path: &Path) -> Result<PathBuf, String> {
    if path.is_relative() || !path.has_root() {
        return Err("Path must be absolute".to_string());
    }
    if path
        .components()
        .any(|component| component == Component::ParentDir)
    {
        return Err("Path escapes the workspace".to_string());
    }
    resolve_candidate(path)
}

fn is_approved_file(approved: &ApprovedPaths, path: &Path) -> bool {
    let Ok(key) = resolved_key(path) else {
        return false;
    };
    approved
        .files
        .lock()
        .map(|files| files.contains(&key))
        .unwrap_or(false)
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
    let probe = resolved_key(&candidate)?;
    if !probe.starts_with(&root) {
        return Err("Path escapes the workspace".to_string());
    }
    Ok(candidate)
}

// Rejects modifications to the workspace root itself (delete/rename source).
// Fails closed: if the path cannot be canonicalized we refuse the operation
// rather than guessing with a lexical comparison that may miss the root
// (e.g. a `\\?\` prefix mismatch on Windows).
fn ensure_not_root(
    state: &tauri::State<WorkspaceState>,
    resolved: &Path,
) -> Result<(), String> {
    let root = workspace_root(state)?;
    let normalized = std::fs::canonicalize(resolved).map_err(|error| error.to_string())?;
    if normalized == root {
        return Err("Cannot modify the workspace root".to_string());
    }
    Ok(())
}

// Records the active workspace root. Only roots the user picked through the
// native folder picker are accepted (`pick_folder` records them in
// `ApprovedPaths`); a path invented by frontend JavaScript is refused.
#[tauri::command]
fn set_workspace(
    state: tauri::State<WorkspaceState>,
    approved: tauri::State<'_, ApprovedPaths>,
    root: String,
) -> Result<(), String> {
    let canonical = std::fs::canonicalize(&root).map_err(|error| error.to_string())?;
    if !canonical.is_dir() {
        return Err("Workspace root is not a directory".to_string());
    }
    let list = approved
        .workspaces
        .lock()
        .map_err(|error| error.to_string())?;
    if !list.contains(&canonical) {
        return Err("Workspace was not selected through the folder picker".to_string());
    }
    drop(list);
    let mut slot = state.0.lock().map_err(|error| error.to_string())?;
    *slot = Some(canonical);
    Ok(())
}

// Opens the native folder picker. Runs on a blocking thread so the UI thread
// stays responsive while the OS dialog is shown. The picked folder is
// recorded as an approved workspace in Rust state (and persisted) before the
// path is handed to JavaScript.
#[tauri::command]
async fn pick_folder(app: tauri::AppHandle) -> Option<String> {
    let picked = tauri::async_runtime::spawn_blocking(|| rfd::FileDialog::new().pick_folder())
        .await
        .ok()
        .flatten();
    if let Some(path) = &picked {
        if let Ok(canonical) = std::fs::canonicalize(path) {
            // Resolve state from the handle after the await: a `State`
            // borrow cannot be held across the dialog await.
            let approved = app.state::<ApprovedPaths>();
            let mut list = approved
                .workspaces
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            if !list.contains(&canonical) {
                list.push(canonical);
                persist_approved_workspaces(&app, &list);
            }
            drop(list);
        }
    }
    picked.map(|path| path.to_string_lossy().to_string())
}

// Opens the native save dialog, used by "Save As…". The chosen destination is
// recorded as an approved file in Rust state, which is what later allows
// read/write of that path even outside the workspace — JavaScript cannot
// nominate outside-workspace destinations by itself.
#[tauri::command]
async fn pick_save_path(app: tauri::AppHandle, default_name: String) -> Option<String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_file_name(&default_name)
            .save_file()
    })
    .await
    .ok()
    .flatten();
    if let Some(path) = &picked {
        if let Ok(key) = resolved_key(path) {
            let approved = app.state::<ApprovedPaths>();
            let mut files = approved
                .files
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            if !files.contains(&key) {
                files.push(key);
            }
            drop(files);
        }
    }
    picked.map(|path| path.to_string_lossy().to_string())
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
    approved: tauri::State<'_, ApprovedPaths>,
    path: String,
) -> Result<FileData, String> {
    // Files picked through the save dialog (Save As destinations) may live
    // outside the workspace; everything else must be inside it. JavaScript
    // cannot widen this — the approved list is populated only by the dialog.
    let target = if is_approved_file(&approved, Path::new(&path)) {
        PathBuf::from(&path)
    } else {
        ensure_within_workspace(&state, &path)?
    };
    let bytes = std::fs::read(&target).map_err(|error| error.to_string())?;
    let hash = hash_bytes(&bytes);
    let encoding = detect_encoding(&bytes);
    let content = decode_text(&bytes, encoding)?;
    let eol = detect_eol(&content);
    Ok(FileData {
        content,
        hash,
        encoding: encoding.to_string(),
        eol: eol.to_string(),
    })
}

#[tauri::command]
fn path_exists(state: tauri::State<WorkspaceState>, path: String) -> Result<bool, String> {
    let safe = ensure_within_workspace(&state, &path)?;
    Ok(safe.exists())
}

// Writes text to a file. When expected_hash is supplied, the write is refused
// if the file on disk no longer matches, preventing silent overwrites of
// external changes (documentation FR-23). Writes outside the workspace are
// permitted only to paths the user picked through the native save dialog
// (recorded in `ApprovedPaths` by `pick_save_path`).
#[tauri::command]
fn write_file(
    state: tauri::State<WorkspaceState>,
    approved: tauri::State<'_, ApprovedPaths>,
    path: String,
    content: String,
    expected_hash: Option<String>,
    encoding: Option<String>,
    eol: Option<String>,
) -> Result<WriteResult, String> {
    let target = if is_approved_file(&approved, Path::new(&path)) {
        // `is_approved_file` already validated absoluteness/no `..` via
        // `resolved_key`; the lexical path is safe to use for the write.
        PathBuf::from(&path)
    } else {
        ensure_within_workspace(&state, &path)?
    };
    if let Some(expected) = expected_hash {
        let current = std::fs::read(&target).map_err(|_| "conflict".to_string())?;
        if hash_bytes(&current) != expected {
            return Err("conflict".to_string());
        }
    }
    let encoding = encoding.unwrap_or_else(|| "utf8".to_string());
    let eol = eol.unwrap_or_else(|| "lf".to_string());
    let normalized = normalize_eol(&content, &eol);
    let bytes = encode_text(&normalized, &encoding);
    std::fs::write(&target, &bytes).map_err(|error| error.to_string())?;
    Ok(WriteResult {
        hash: hash_bytes(&bytes),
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
// emits "workspace://fs-change" with the affected paths. The watched root
// must be the currently active (picker-approved) workspace — JavaScript
// cannot use this to watch arbitrary directories.
#[tauri::command]
fn watch_workspace(
    app: tauri::AppHandle,
    state: tauri::State<WatcherState>,
    workspace: tauri::State<WorkspaceState>,
    root: String,
) -> Result<(), String> {
    let canonical = std::fs::canonicalize(&root).map_err(|error| error.to_string())?;
    if canonical != workspace_root(&workspace)? {
        return Err("Watcher root is not the active workspace".to_string());
    }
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
                    .filter(|path| !is_ignored_path(path))
                    .map(|path| path.to_string_lossy().to_string())
                    .collect();
                if !paths.is_empty() {
                    let _ = handle.emit("workspace://fs-change", paths);
                }
            }
        }
    })
    .map_err(|error| error.to_string())?;
    watcher
        .watch(&canonical, notify::RecursiveMode::Recursive)
        .map_err(|error| error.to_string())?;
    *slot = Some(watcher);
    Ok(())
}

// Locates the PyInstaller-frozen backend that Tauri's `externalBin`
// bundling places next to the app executable (see backend/build_sidecar.py).
// Absent in development builds, where the venv/system Python fallbacks in
// `start_backend` are used instead.
fn bundled_sidecar_executable() -> Option<PathBuf> {
    let exe_dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
    let name = if cfg!(windows) {
        "devpilot-backend.exe"
    } else {
        "devpilot-backend"
    };
    let candidate = exe_dir.join(name);
    candidate.is_file().then_some(candidate)
}

fn start_backend(app: &tauri::AppHandle) -> Result<(Child, BackendConnection), String> {
    #[cfg(debug_assertions)]
    let backend_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("backend");
    #[cfg(not(debug_assertions))]
    let backend_dir = app
        .path()
        .resource_dir()
        .map_err(|error| format!("Could not locate application resources: {error}"))?
        .join("backend");

    let sidecar = bundled_sidecar_executable();
    if !backend_dir.is_dir() && sidecar.is_none() {
        return Err(format!(
            "Backend files were not found at {}",
            backend_dir.display()
        ));
    }

    // Writable per-user data directory for mutable state (the SQLite
    // database). Tauri resolves the platform-correct location (AppData on
    // Windows, Application Support on macOS, XDG data on Linux); the backend
    // creates it on demand.
    let data_dir = app.path().app_data_dir().ok();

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

    struct SpawnCandidate {
        program: std::ffi::OsString,
        args: Vec<String>,
    }
    // `python -m uvicorn ...` style candidate (dev/venv/system interpreters).
    let python_candidate =
        |program: std::ffi::OsString, prefix_args: &[&str]| -> SpawnCandidate {
            let mut args: Vec<String> = prefix_args.iter().map(|arg| arg.to_string()).collect();
            args.extend([
                "-m".to_string(),
                "uvicorn".to_string(),
                "app.main:app".to_string(),
                "--host".to_string(),
                "127.0.0.1".to_string(),
                "--port".to_string(),
                port_arg.clone(),
                "--no-access-log".to_string(),
            ]);
            SpawnCandidate { program, args }
        };

    let mut candidates: Vec<SpawnCandidate> = Vec::new();
    if let Some(python) = std::env::var_os("DEVPILOT_PYTHON") {
        candidates.push(python_candidate(python, &[]));
    } else {
        // Packaged installs: the frozen sidecar binary Tauri placed next to
        // the app executable. No system Python required.
        if let Some(sidecar) = &sidecar {
            candidates.push(SpawnCandidate {
                program: sidecar.clone().into_os_string(),
                args: vec![
                    "--host".to_string(),
                    "127.0.0.1".to_string(),
                    "--port".to_string(),
                    port_arg.clone(),
                ],
            });
        }
        let venv_python = if cfg!(windows) {
            backend_dir.join(".venv").join("Scripts").join("python.exe")
        } else {
            backend_dir.join(".venv").join("bin").join("python")
        };
        if venv_python.is_file() {
            candidates.push(python_candidate(venv_python.into_os_string(), &[]));
        }
        #[cfg(windows)]
        candidates.push(python_candidate("py".into(), &["-3.13"]));
        candidates.push(python_candidate("python".into(), &[]));
        #[cfg(not(windows))]
        candidates.push(python_candidate("python3".into(), &[]));
    }

    let mut spawn_errors = Vec::new();
    for candidate in candidates {
        let mut command = Command::new(&candidate.program);
        command
            .args(&candidate.args)
            .env("DEVPILOT_API_TOKEN", &token)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        if backend_dir.is_dir() {
            command.current_dir(&backend_dir);
        }
        if let Some(dir) = &data_dir {
            command.env("DEVPILOT_DATA_DIR", dir);
        }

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
            Err(error) => spawn_errors
                .push(format!("{}: {error}", candidate.program.to_string_lossy())),
        }
    }

    Err(format!(
        "Could not start the FastAPI backend. Build the sidecar (backend/build_sidecar.py), install its requirements, or set DEVPILOT_PYTHON. {}",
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

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct GitFileStatus {
    status: String,
    path: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct GitWorkspaceStatus {
    branch: String,
    files: Vec<GitFileStatus>,
}

fn parse_git_status(status_text: &str) -> GitWorkspaceStatus {
    let mut lines = status_text.lines();
    let branch = lines
        .next()
        .and_then(|line| line.strip_prefix("## "))
        .unwrap_or("Unknown branch")
        .to_string();
    let files = lines
        .filter_map(|line| {
            let status = line.get(..2)?.to_string();
            let path = line.get(3..)?.to_string();
            Some(GitFileStatus { status, path })
        })
        .collect();
    GitWorkspaceStatus { branch, files }
}

#[tauri::command]
fn get_git_status(state: tauri::State<WorkspaceState>) -> Result<GitWorkspaceStatus, String> {
    let root = workspace_root(&state)?;
    let repository = Command::new("git")
        .args(["rev-parse", "--show-toplevel"])
        .current_dir(&root)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .map_err(|error| format!("Could not start Git: {error}"))?;

    if !repository.status.success() {
        return Err("The open workspace is not a Git repository".to_string());
    }

    let repository_root = String::from_utf8_lossy(&repository.stdout);
    let repository_root = std::fs::canonicalize(repository_root.trim())
        .map_err(|error| format!("Could not resolve the Git repository root: {error}"))?;
    if repository_root != root {
        return Err("Open the Git repository root to view its source control status".to_string());
    }

    let output = Command::new("git")
        .args([
            "-c",
            "core.fsmonitor=false",
            "status",
            "--short",
            "--branch",
            "--untracked-files=all",
        ])
        .current_dir(&root)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .map_err(|error| format!("Could not run Git status: {error}"))?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Git status failed: {}", detail.trim()));
    }

    let status_text = String::from_utf8_lossy(&output.stdout);
    Ok(parse_git_status(&status_text))
}

// Tracks user-started build/run tasks so they can be cancelled. Each task may
// have several steps (compile then run); only the currently executing step is
// registered as a child process.
#[derive(Default)]
struct TaskState {
    children: Mutex<HashMap<String, Child>>,
    canceled: Mutex<HashSet<String>>,
}

impl TaskState {
    fn is_canceled(&self, task_id: &str) -> bool {
        self.canceled
            .lock()
            .map(|set| set.contains(task_id))
            .unwrap_or(false)
    }

    fn mark_canceled(&self, task_id: &str) {
        if let Ok(mut set) = self.canceled.lock() {
            set.insert(task_id.to_string());
        }
    }

    fn clear_canceled(&self, task_id: &str) {
        if let Ok(mut set) = self.canceled.lock() {
            set.remove(task_id);
        }
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ToolchainInfo {
    id: String,
    name: String,
    command: String,
    version: Option<String>,
    available: bool,
}

struct ToolchainSpec {
    id: &'static str,
    name: &'static str,
    command: &'static str,
    version_args: &'static [&'static str],
}

// Toolchains DevPilot knows how to drive. Detection only checks whether the
// executable is on PATH and captures its version; nothing is installed here.
const TOOLCHAINS: &[ToolchainSpec] = &[
    ToolchainSpec { id: "node", name: "Node.js", command: "node", version_args: &["--version"] },
    ToolchainSpec { id: "npm", name: "npm", command: "npm", version_args: &["--version"] },
    ToolchainSpec { id: "npx", name: "npx", command: "npx", version_args: &["--version"] },
    ToolchainSpec { id: "tsx", name: "tsx", command: "tsx", version_args: &["--version"] },
    ToolchainSpec { id: "ts-node", name: "ts-node", command: "ts-node", version_args: &["--version"] },
    ToolchainSpec { id: "tsc", name: "TypeScript", command: "tsc", version_args: &["--version"] },
    ToolchainSpec { id: "deno", name: "Deno", command: "deno", version_args: &["--version"] },
    ToolchainSpec { id: "bun", name: "Bun", command: "bun", version_args: &["--version"] },
    ToolchainSpec { id: "python", name: "Python", command: "python", version_args: &["--version"] },
    ToolchainSpec { id: "python3", name: "Python 3", command: "python3", version_args: &["--version"] },
    ToolchainSpec { id: "pip", name: "pip", command: "pip", version_args: &["--version"] },
    ToolchainSpec { id: "gcc", name: "GCC (C)", command: "gcc", version_args: &["--version"] },
    ToolchainSpec { id: "g++", name: "GCC (C++)", command: "g++", version_args: &["--version"] },
    ToolchainSpec { id: "clang", name: "Clang (C)", command: "clang", version_args: &["--version"] },
    ToolchainSpec { id: "clang++", name: "Clang (C++)", command: "clang++", version_args: &["--version"] },
    ToolchainSpec { id: "rustc", name: "Rust", command: "rustc", version_args: &["--version"] },
    ToolchainSpec { id: "cargo", name: "Cargo", command: "cargo", version_args: &["--version"] },
    ToolchainSpec { id: "go", name: "Go", command: "go", version_args: &["version"] },
    ToolchainSpec { id: "javac", name: "Java compiler", command: "javac", version_args: &["-version"] },
    ToolchainSpec { id: "java", name: "Java runtime", command: "java", version_args: &["-version"] },
    ToolchainSpec { id: "dotnet", name: ".NET", command: "dotnet", version_args: &["--version"] },
    ToolchainSpec { id: "ruby", name: "Ruby", command: "ruby", version_args: &["--version"] },
    ToolchainSpec { id: "php", name: "PHP", command: "php", version_args: &["--version"] },
    ToolchainSpec { id: "perl", name: "Perl", command: "perl", version_args: &["-v"] },
    ToolchainSpec { id: "lua", name: "Lua", command: "lua", version_args: &["-v"] },
    ToolchainSpec { id: "Rscript", name: "R", command: "Rscript", version_args: &["--version"] },
    ToolchainSpec { id: "bash", name: "Bash", command: "bash", version_args: &["--version"] },
    ToolchainSpec { id: "powershell", name: "PowerShell", command: "powershell", version_args: &["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"] },
    ToolchainSpec { id: "dart", name: "Dart", command: "dart", version_args: &["--version"] },
    ToolchainSpec { id: "swiftc", name: "Swift", command: "swiftc", version_args: &["--version"] },
    ToolchainSpec { id: "kotlinc", name: "Kotlin", command: "kotlinc", version_args: &["-version"] },
    ToolchainSpec { id: "elixir", name: "Elixir", command: "elixir", version_args: &["--version"] },
    ToolchainSpec { id: "ghc", name: "GHC", command: "ghc", version_args: &["--version"] },
    ToolchainSpec { id: "runghc", name: "runghc", command: "runghc", version_args: &["--version"] },
    ToolchainSpec { id: "julia", name: "Julia", command: "julia", version_args: &["--version"] },
    ToolchainSpec { id: "zig", name: "Zig", command: "zig", version_args: &["version"] },
    ToolchainSpec { id: "nim", name: "Nim", command: "nim", version_args: &["--version"] },
    ToolchainSpec { id: "crystal", name: "Crystal", command: "crystal", version_args: &["--version"] },
    ToolchainSpec { id: "scala", name: "Scala", command: "scala", version_args: &["-version"] },
    ToolchainSpec { id: "groovy", name: "Groovy", command: "groovy", version_args: &["--version"] },
    ToolchainSpec { id: "ocaml", name: "OCaml", command: "ocaml", version_args: &["-version"] },
    ToolchainSpec { id: "racket", name: "Racket", command: "racket", version_args: &["--version"] },
    ToolchainSpec { id: "tclsh", name: "Tcl", command: "tclsh", version_args: &[] },
    ToolchainSpec { id: "awk", name: "AWK", command: "awk", version_args: &["--version"] },
    ToolchainSpec { id: "dmd", name: "DMD", command: "dmd", version_args: &["--version"] },
    ToolchainSpec { id: "ldc2", name: "LDC", command: "ldc2", version_args: &["--version"] },
    ToolchainSpec { id: "dotnet-script", name: "dotnet-script", command: "dotnet-script", version_args: &["--version"] },
    ToolchainSpec { id: "cmd", name: "Command Prompt", command: "cmd", version_args: &["/c", "ver"] },
    ToolchainSpec { id: "make", name: "Make", command: "make", version_args: &["--version"] },
    ToolchainSpec { id: "cmake", name: "CMake", command: "cmake", version_args: &["--version"] },
    ToolchainSpec { id: "git", name: "Git", command: "git", version_args: &["--version"] },
];

#[cfg(windows)]
fn path_extensions() -> Vec<String> {
    std::env::var("PATHEXT")
        .ok()
        .map(|value| {
            value
                .split(';')
                .map(|ext| ext.trim().trim_start_matches('.').to_ascii_lowercase())
                .filter(|ext| !ext.is_empty())
                .collect::<Vec<_>>()
        })
        .filter(|extensions| !extensions.is_empty())
        .unwrap_or_else(|| vec!["exe".to_string(), "cmd".to_string(), "bat".to_string()])
}

#[cfg(not(windows))]
fn path_extensions() -> Vec<String> {
    Vec::new()
}

// Resolves a program name to a concrete executable. Bare names are searched on
// PATH (honouring PATHEXT on Windows so npm.cmd/tsc.cmd are found), while names
// containing a separator are resolved relative to the task directory.
fn resolve_program(program: &str, cwd: &Path) -> Option<PathBuf> {
    let trimmed = program.trim();
    if trimmed.is_empty() {
        return None;
    }
    let candidate = Path::new(trimmed);
    if candidate.is_absolute() {
        return candidate.is_file().then(|| candidate.to_path_buf());
    }
    if trimmed.contains('/') || trimmed.contains('\\') {
        let joined = cwd.join(candidate);
        return joined.is_file().then_some(joined);
    }
    let path = std::env::var_os("PATH")?;
    let extensions = path_extensions();
    for dir in std::env::split_paths(&path) {
        let direct = dir.join(trimmed);
        if direct.is_file() {
            return Some(direct);
        }
        for extension in &extensions {
            let with_extension = dir.join(format!("{trimmed}.{extension}"));
            if with_extension.is_file() {
                return Some(with_extension);
            }
        }
    }
    None
}

#[cfg(windows)]
fn hidden_command(program: &Path) -> Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut command = Command::new(program);
    command.creation_flags(CREATE_NO_WINDOW);
    command
}

#[cfg(not(windows))]
fn hidden_command(program: &Path) -> Command {
    Command::new(program)
}

fn read_version(path: &Path, args: &[&str]) -> Option<String> {
    let output = hidden_command(path)
        .args(args)
        .stdin(Stdio::null())
        .output()
        .ok()?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let text = if stdout.trim().is_empty() { stderr } else { stdout };
    text.lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(|line| line.chars().take(140).collect())
}

fn detect_toolchains_blocking() -> Vec<ToolchainInfo> {
    let handles: Vec<_> = TOOLCHAINS
        .iter()
        .map(|spec| {
            let id = spec.id;
            let name = spec.name;
            let command = spec.command;
            let version_args = spec.version_args;
            thread::spawn(move || match resolve_program(command, Path::new(".")) {
                Some(path) => ToolchainInfo {
                    id: id.to_string(),
                    name: name.to_string(),
                    command: command.to_string(),
                    version: read_version(&path, version_args),
                    available: true,
                },
                None => ToolchainInfo {
                    id: id.to_string(),
                    name: name.to_string(),
                    command: command.to_string(),
                    version: None,
                    available: false,
                },
            })
        })
        .collect();
    handles
        .into_iter()
        .filter_map(|handle| handle.join().ok())
        .collect()
}

#[tauri::command]
async fn detect_toolchains() -> Vec<ToolchainInfo> {
    tauri::async_runtime::spawn_blocking(detect_toolchains_blocking)
        .await
        .unwrap_or_default()
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct TaskStep {
    program: String,
    #[serde(default)]
    args: Vec<String>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct TaskOutput {
    task_id: String,
    stream: String,
    text: String,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct TaskExit {
    task_id: String,
    code: Option<i32>,
    success: bool,
    canceled: bool,
}

fn substitute_task_value(value: &str, temp: &Path, root: &Path) -> String {
    value
        .replace("{tmp}", &temp.to_string_lossy())
        .replace("{workspace}", &root.to_string_lossy())
        .replace("{exe}", if cfg!(windows) { ".exe" } else { "" })
}

fn sanitize_task_id(task_id: &str) -> String {
    let sanitized: String = task_id
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || character == '-' || character == '_' {
                character
            } else {
                '_'
            }
        })
        .collect();
    if sanitized.is_empty() {
        "task".to_string()
    } else {
        sanitized
    }
}

fn stream_task_output(
    app: tauri::AppHandle,
    task_id: String,
    stream: &'static str,
    reader: impl std::io::Read + Send + 'static,
) {
    thread::spawn(move || {
        for line in BufReader::new(reader).lines() {
            match line {
                Ok(text) => {
                    let text = format!("{}\n", text.trim_end_matches('\r'));
                    let _ = app.emit(
                        "task://output",
                        TaskOutput {
                            task_id: task_id.clone(),
                            stream: stream.to_string(),
                            text,
                        },
                    );
                }
                Err(_) => break,
            }
        }
    });
}

// Runs one or more steps (compile, then run) with the workspace as the sandbox
// root. `{tmp}` / `{workspace}` / `{exe}` placeholders let the frontend build
// cross-platform command lines without knowing OS details.
#[tauri::command]
fn run_task(
    app: tauri::AppHandle,
    tasks: tauri::State<TaskState>,
    workspace: tauri::State<WorkspaceState>,
    task_id: String,
    label: String,
    cwd: String,
    steps: Vec<TaskStep>,
) -> Result<(), String> {
    if steps.is_empty() {
        return Err("This task has no commands to run".to_string());
    }
    let root = workspace_root(&workspace)?;
    let working_dir =
        std::fs::canonicalize(&cwd).map_err(|error| format!("Invalid task directory: {error}"))?;
    if !working_dir.starts_with(&root) {
        return Err("Tasks must run inside the open workspace".to_string());
    }
    {
        let children = tasks.children.lock().map_err(|error| error.to_string())?;
        if children.contains_key(&task_id) {
            return Err("This task is already running".to_string());
        }
    }
    let temp = std::env::temp_dir().join(format!("devpilot-task-{}", sanitize_task_id(&task_id)));
    std::fs::create_dir_all(&temp)
        .map_err(|error| format!("Could not create the task build directory: {error}"))?;

    let mut resolved: Vec<(PathBuf, Vec<String>)> = Vec::new();
    for step in steps {
        let program = substitute_task_value(&step.program, &temp, &root);
        let program_path = resolve_program(&program, &working_dir)
            .ok_or_else(|| format!("Program not found: {}", step.program))?;
        let args = step
            .args
            .iter()
            .map(|arg| substitute_task_value(arg, &temp, &root))
            .collect();
        resolved.push((program_path, args));
    }

    tasks.clear_canceled(&task_id);
    let app_handle = app.clone();
    let task_key = task_id.clone();
    let task_label = label.clone();

    thread::spawn(move || {
        let state = app_handle.state::<TaskState>();
        let _ = app_handle.emit(
            "task://output",
            TaskOutput {
                task_id: task_key.clone(),
                stream: "system".to_string(),
                text: format!("▶ {task_label}\n"),
            },
        );
        let mut success = true;
        let mut canceled = false;
        let mut exit_code: Option<i32> = None;

        for (program, args) in resolved {
            if state.is_canceled(&task_key) {
                canceled = true;
                success = false;
                break;
            }
            let mut command = hidden_command(&program);
            command
                .args(&args)
                .current_dir(&working_dir)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            let mut child = match command.spawn() {
                Ok(child) => child,
                Err(error) => {
                    let _ = app_handle.emit(
                        "task://output",
                        TaskOutput {
                            task_id: task_key.clone(),
                            stream: "system".to_string(),
                            text: format!("Failed to start {}: {error}\n", program.display()),
                        },
                    );
                    success = false;
                    break;
                }
            };
            if let Some(stdout) = child.stdout.take() {
                stream_task_output(app_handle.clone(), task_key.clone(), "stdout", stdout);
            }
            if let Some(stderr) = child.stderr.take() {
                stream_task_output(app_handle.clone(), task_key.clone(), "stderr", stderr);
            }
            {
                let mut children = state
                    .children
                    .lock()
                    .unwrap_or_else(|error| error.into_inner());
                children.insert(task_key.clone(), child);
            }

            let (step_canceled, step_code) = loop {
                thread::sleep(Duration::from_millis(50));
                let cancel_now = state.is_canceled(&task_key);
                let outcome = {
                    let mut children = state
                        .children
                        .lock()
                        .unwrap_or_else(|error| error.into_inner());
                    match children.get_mut(&task_key) {
                        Some(child) => {
                            if cancel_now {
                                let _ = child.kill();
                            }
                            match child.try_wait() {
                                Ok(Some(status)) => {
                                    children.remove(&task_key);
                                    Some(status.code())
                                }
                                Ok(None) => None,
                                Err(_) => {
                                    children.remove(&task_key);
                                    Some(None)
                                }
                            }
                        }
                        None => Some(None),
                    }
                };
                if let Some(code) = outcome {
                    break (cancel_now, code);
                }
            };

            if step_canceled {
                canceled = true;
                success = false;
                exit_code = None;
                break;
            }
            if step_code != Some(0) {
                success = false;
                exit_code = step_code;
                break;
            }
        }

        if canceled {
            let _ = app_handle.emit(
                "task://output",
                TaskOutput {
                    task_id: task_key.clone(),
                    stream: "system".to_string(),
                    text: "■ Task stopped\n".to_string(),
                },
            );
        } else if success {
            let _ = app_handle.emit(
                "task://output",
                TaskOutput {
                    task_id: task_key.clone(),
                    stream: "system".to_string(),
                    text: format!("✓ {task_label} finished\n"),
                },
            );
        }
        let _ = app_handle.emit(
            "task://exit",
            TaskExit {
                task_id: task_key.clone(),
                code: exit_code,
                success,
                canceled,
            },
        );
        state.clear_canceled(&task_key);
    });

    Ok(())
}

#[tauri::command]
fn cancel_task(tasks: tauri::State<TaskState>, task_id: String) -> Result<(), String> {
    tasks.mark_canceled(&task_id);
    let mut children = tasks.children.lock().map_err(|error| error.to_string())?;
    if let Some(child) = children.get_mut(&task_id) {
        child
            .kill()
            .map_err(|error| format!("Could not stop the task: {error}"))?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(WatcherState::default())
        .manage(WorkspaceState::default())
        .manage(ApprovedPaths::default())
        .manage(BackendRuntime::default())
        .manage(TaskState::default())
        .manage(terminal::TerminalState::default())
        .setup(|app| {
            if let Ok(mut list) = app.state::<ApprovedPaths>().workspaces.lock() {
                *list = load_approved_workspaces(app.handle());
            }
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
            search_workspace,
            rename_path,
            delete_path,
            watch_workspace,
            get_git_status,
            detect_toolchains,
            run_task,
            cancel_task,
            terminal::open_external_url,
            terminal::list_terminal_profiles,
            terminal::start_terminal,
            terminal::write_terminal,
            terminal::resize_terminal,
            terminal::close_terminal,
            extensions::extensions_list,
            extensions::extensions_stage_vsix,
            extensions::extensions_inspect_staged,
            extensions::extensions_install_staged,
            extensions::extensions_discard_staged,
            extensions::extensions_inspect_vsix,
            extensions::extensions_install_vsix,
            extensions::extensions_uninstall,
            extensions::extensions_set_enabled,
            extensions::extensions_update_settings,
            extensions::extensions_set_permissions,
            extensions::extensions_read_main,
            extensions::extensions_rollback,
            extensions::extensions_get_logs,
            extensions::extensions_clear_logs,
            extensions::extensions_log
        ])
        .build(tauri::generate_context!())
        .expect("error while building DevPilot AI IDE")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                terminal::close_all(&app_handle.state::<terminal::TerminalState>());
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

#[cfg(test)]
mod text_encoding_tests {
    use super::*;

    #[test]
    fn round_trips_utf8_bom() {
        let text = "h\u{e9}llo\r\nworld";
        let encoded = encode_text(text, "utf8-bom");
        assert!(encoded.starts_with(&BOM_UTF8));
        assert_eq!(detect_encoding(&encoded), "utf8-bom");
        assert_eq!(decode_text(&encoded, "utf8-bom").unwrap(), text);
    }

    #[test]
    fn round_trips_utf16() {
        let text = "line one\nline two \u{1f600}";
        for encoding in ["utf16le", "utf16be"] {
            let encoded = encode_text(text, encoding);
            assert_eq!(detect_encoding(&encoded), encoding);
            assert_eq!(decode_text(&encoded, encoding).unwrap(), text);
        }
    }

    #[test]
    fn detects_line_endings() {
        assert_eq!(detect_eol("a\nb"), "lf");
        assert_eq!(detect_eol("a\r\nb"), "crlf");
        assert_eq!(detect_eol("a\rb"), "cr");
    }

    #[test]
    fn normalizes_line_endings() {
        assert_eq!(normalize_eol("a\r\nb\rc\n", "lf"), "a\nb\nc\n");
        assert_eq!(normalize_eol("a\nb", "crlf"), "a\r\nb");
        assert_eq!(normalize_eol("a\nb", "cr"), "a\rb");
    }

    #[test]
    fn rejects_invalid_text() {
        assert!(decode_text(&[0xFF, 0xFF, 0xFF], "utf8").is_err());
    }
}

#[cfg(test)]
mod git_status_tests {
    use super::*;

    #[test]
    fn parses_branch_and_changed_paths() {
        let status = parse_git_status(
            "## feature/search...origin/feature/search [ahead 1]\n M src/app.ts\nA  docs/new file.md\n?? scratch.txt\n",
        );

        assert_eq!(
            status.branch,
            "feature/search...origin/feature/search [ahead 1]"
        );
        assert_eq!(status.files.len(), 3);
        assert_eq!(status.files[0].status, " M");
        assert_eq!(status.files[0].path, "src/app.ts");
        assert_eq!(status.files[1].status, "A ");
        assert_eq!(status.files[1].path, "docs/new file.md");
        assert_eq!(status.files[2].status, "??");
        assert_eq!(status.files[2].path, "scratch.txt");
    }

    #[test]
    fn parses_clean_repository() {
        let status = parse_git_status("## main\n");

        assert_eq!(status.branch, "main");
        assert!(status.files.is_empty());
    }
}

#[cfg(test)]
mod task_runner_tests {
    use super::*;

    #[test]
    fn substitutes_task_placeholders() {
        // Built from temp_dir() so the expectations hold on Windows too,
        // where Path rendering uses backslashes instead of forward slashes.
        let temp = std::env::temp_dir().join("devpilot-task");
        let root = std::env::temp_dir().join("workspace");
        let value = substitute_task_value("{workspace}/src/{tmp}/main{exe}", &temp, &root);
        assert!(value.starts_with(&root.to_string_lossy().to_string()));
        assert!(value.contains("devpilot-task"));
        assert!(!value.contains("{exe}"));
        assert!(!value.contains("{tmp}"));
        assert!(!value.contains("{workspace}"));
    }

    #[test]
    fn sanitizes_task_ids() {
        assert_eq!(sanitize_task_id("../a b"), "___a_b");
        assert_eq!(sanitize_task_id(""), "task");
    }
}
