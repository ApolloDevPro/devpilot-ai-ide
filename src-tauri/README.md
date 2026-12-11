# src-tauri

The Tauri 2 desktop shell for DevPilot AI IDE. It hosts the React frontend in a
single native window and exposes typed Rust commands for local workspace access.

## Run the desktop app (development)

From the repository root (the Tauri CLI looks for `src-tauri/` relative to it):

```powershell
npm --prefix frontend install
.\frontend\node_modules\.bin\tauri.cmd dev
```

`beforeDevCommand` starts the Vite dev server on port 5173 and `devUrl` points
the window at it. On startup, Tauri also launches the FastAPI backend as a
child process. Install `backend/requirements.txt` into `backend/.venv` first;
Tauri prefers that interpreter. The backend binds to loopback on a random port
and receives a new per-launch bearer token through its environment.

## Build

```powershell
npm --prefix frontend run build      # frontend -> frontend/dist
.\frontend\node_modules\.bin\tauri.cmd build   # bundles the desktop app
```

`frontendDist` is `../frontend/dist`; the Rust build embeds that output.

## Layout

- `Cargo.toml`, `build.rs` — Rust crate and Tauri build script
- `src/main.rs`, `src/lib.rs` — window entry point and workspace commands
- `tauri.conf.json` — window, build and bundle configuration
- `capabilities/default.json` — native permissions
- `icons/` — application icons

## Native commands

`src/lib.rs` registers the commands used by the UI: `pick_folder`,
`pick_save_path`, `read_dir`, `read_file`, `write_file`, `create_file`,
`create_dir`, `rename_path`, `delete_path`, and `watch_workspace`. Writes accept
an optional expected SHA-256 hash and report a `conflict` instead of overwriting
a file that changed on disk.

The backend source is included in the application resources. The Python
runtime and backend dependencies are not bundled yet, so packaged builds still
require an installed Python environment with `backend/requirements.txt`
installed. Bundling that runtime is part of the later packaging milestone.
