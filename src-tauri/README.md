# src-tauri

The Tauri 2 desktop shell for DevPilot AI IDE. Phase 1 hosts the React
frontend (explorer, Monaco editor, agent panel and terminal) in a single
native window.

## Run the desktop app (development)

From the project root:

```powershell
npm --prefix frontend install
npx --prefix frontend tauri dev
```

`beforeDevCommand` starts the Vite dev server on port 5173 and `devUrl` points
the window at it. Rust tooling plus the Windows Tauri prerequisites are
required.

## Build

```powershell
npm --prefix frontend run build      # frontend -> frontend/dist
npx --prefix frontend tauri build    # bundles the desktop app
```

`frontendDist` is `../frontend/dist`; the Rust build embeds that output.

## Layout

- `Cargo.toml`, `build.rs` — Rust crate and Tauri build script
- `src/main.rs`, `src/lib.rs` — window entry point
- `tauri.conf.json` — window, build and bundle configuration
- `capabilities/default.json` — native permissions (minimal in Phase 1)
- `icons/` — application icons

Planned work (see documentation 9.4): start the FastAPI backend as a sidecar,
generate a per-launch token and pass it to the frontend, and add native folder
selection in Phase 2.
