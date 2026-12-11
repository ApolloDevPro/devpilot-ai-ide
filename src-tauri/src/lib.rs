use std::sync::Mutex;

use notify::Watcher;
use sha2::{Digest, Sha256};
use tauri::Emitter;

// Holds the active recursive file watcher for the open workspace, if any.
#[derive(Default)]
struct WatcherState(Mutex<Option<notify::RecommendedWatcher>>);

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
fn read_dir(path: String) -> Result<Vec<DirEntryInfo>, String> {
    let mut entries = Vec::new();
    let directory = std::fs::read_dir(&path).map_err(|error| error.to_string())?;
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
fn read_file(path: String) -> Result<FileData, String> {
    let bytes = std::fs::read(&path).map_err(|error| error.to_string())?;
    let content = String::from_utf8(bytes.clone())
        .map_err(|_| "File is not valid UTF-8 text".to_string())?;
    Ok(FileData {
        content,
        hash: hash_bytes(&bytes),
    })
}

// Writes text to a file. When expected_hash is supplied, the write is refused
// if the file on disk no longer matches, preventing silent overwrites of
// external changes (documentation FR-23).
#[tauri::command]
fn write_file(
    path: String,
    content: String,
    expected_hash: Option<String>,
) -> Result<WriteResult, String> {
    let target = std::path::Path::new(&path);
    if let Some(expected) = expected_hash {
        let current = std::fs::read(target).map_err(|_| "conflict".to_string())?;
        if hash_bytes(&current) != expected {
            return Err("conflict".to_string());
        }
    }
    std::fs::write(target, content.as_bytes()).map_err(|error| error.to_string())?;
    let written = std::fs::read(target).map_err(|error| error.to_string())?;
    Ok(WriteResult {
        hash: hash_bytes(&written),
    })
}

#[tauri::command]
fn create_file(path: String) -> Result<(), String> {
    let target = std::path::Path::new(&path);
    if target.exists() {
        return Err("A file or folder with that name already exists".to_string());
    }
    std::fs::write(target, b"").map_err(|error| error.to_string())
}

#[tauri::command]
fn create_dir(path: String) -> Result<(), String> {
    std::fs::create_dir_all(&path).map_err(|error| error.to_string())
}

#[tauri::command]
fn rename_path(from: String, to: String) -> Result<(), String> {
    if std::path::Path::new(&to).exists() {
        return Err("A file or folder with that name already exists".to_string());
    }
    std::fs::rename(&from, &to).map_err(|error| error.to_string())
}

#[tauri::command]
fn delete_path(path: String) -> Result<(), String> {
    let target = std::path::Path::new(&path);
    if target.is_dir() {
        std::fs::remove_dir_all(target).map_err(|error| error.to_string())
    } else {
        std::fs::remove_file(target).map_err(|error| error.to_string())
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(WatcherState::default())
        .invoke_handler(tauri::generate_handler![
            pick_folder,
            pick_save_path,
            read_dir,
            read_file,
            write_file,
            create_file,
            create_dir,
            rename_path,
            delete_path,
            watch_workspace
        ])
        .run(tauri::generate_context!())
        .expect("error while running DevPilot AI IDE");
}
