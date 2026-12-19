<div align="center">

# DevPilot AI IDE

**A standalone, VS Code-style desktop IDE with an approval-based AI coding agent.**

Tauri 2 · React · TypeScript · Monaco · Rust · FastAPI

</div>

---

DevPilot is a desktop development environment that pairs a native **Tauri 2** shell
with a **Monaco**-powered editor and a workbench modeled on VS Code. The long-term
goal is a coding agent that proposes changes which you explicitly approve before
they touch your files; the desktop shell and local workspace are the foundation
that everything else is built on.

> **Project status.** Phases 1 and 2 (desktop workbench and local workspace)
> and Phase 3 (model connectivity) are implemented: the authenticated FastAPI
> sidecar streams responses from any OpenAI-compatible provider and persists
> conversation history in SQLite. The approval-based agent tool loop (Phase 4)
> remains planned.

> **Platform focus.** Windows, macOS and Linux are first-class desktop targets
> (NSIS installer, `.dmg`, and `.deb`/AppImage respectively, built by CI on
> `.github/workflows/desktop.yml`). Existing model connectivity is preserved,
> but cross-platform IDE workflows take priority before further AI-agent work.

## Highlights

- **Native desktop shell** — Tauri 2 window that runs the real React UI, not a
  browser tab. Local file access is exposed through typed Rust commands.
- **VS Code-style workbench** — activity bar, primary and secondary side bars,
  editor group, bottom panel, and status bar, all resizable and collapsible.
- **Real workspace editing** — open any local folder, browse a live tree, and
  create, rename, delete, open, and save real files.
- **In-workspace search** — search file contents with case options, jump straight
  to the matching line, and skip `node_modules`, build output and other noise.
- **Session restore** — reopen the previous workspace with its open editor tabs
  and active file.
- **Recent workspaces** — reopen recently used local folders from the welcome
  screen or the File menu.
- **File icon themes** — Material Icon Theme file and folder icons, with a
  restrained Minimal option selectable from View > File Icon Theme.
- **Color themes** — persistent Dark and Light workbench themes, selectable
  from View > Color Theme and applied to both the workbench and Monaco editor.
- **Safe saves** — writes are guarded by a SHA-256 hash check so an external edit
  is never silently overwritten; the watcher offers reload or keep-local actions
  when a file changes on disk.
- **Monaco editor** — syntax highlighting, tabs, preview/pinned tabs, drag
  reordering, multiple cursors, and dirty-state tracking.
- **Command-driven UI** — full application menu, global keyboard shortcuts,
  command palette (`Ctrl+Shift+P`), and quick open (`Ctrl+P`).
- **Agent pane** — the secondary agent pane streams live responses from the
  configured provider, supports cancellation, restores conversation history,
  and reports clear provider/rate-limit errors. Problems, Output, Ports, Debug
  Console, Terminal, and Spellchecker panels are in place.
- **Integrated terminal and tasks** — xterm.js terminal backed by a native PTY
  with shell profiles, splits, tabs, search, history, shell integration, and
  persistent layouts. The Run view and Output panel execute and cancel build/run
  tasks for the active file or custom `.devpilot/tasks.json` commands.
- **Workspace search** — search across project files from the Search view and
  jump directly to matches in the editor.
- **Authenticated backend sidecar** — Tauri starts FastAPI on loopback with a
  random port and per-launch bearer token; the token is exposed to the UI only
  through Tauri IPC and protected API routes reject missing or invalid tokens.
- **Conversation persistence** — sessions and messages are stored in a local
  SQLite database and replayed into the agent pane on reconnect.

## Workbench at a glance

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Menu bar                                                    layout toggles │
├────┬──────────────┬───────────────────────────┬──────────────────────────┤
│ A  │ Explorer     │  Editor tabs              │  Agent (secondary)       │
│ c  │              │                           │                          │
│ t  │  folder      │  Monaco editor            │  chat / plans / tools    │
│ i  │  tree        │                           │                          │
│ v  │              │                           │                          │
│ i  ├──────────────┴───────────────────────────┴──────────────────────────┤
│ t  │ Panel: Problems|Output|Ports|Debug Console|Terminal|Spellchecker    │
│ y  ├──────────────────────────────────────────────────────────────────────┤
│    │ Status bar: branch · workspace · language · cursor · encoding        │
└────┴──────────────────────────────────────────────────────────────────────┘
```

## Tech stack

| Layer        | Technology                                                        |
| ------------ | ----------------------------------------------------------------- |
| Desktop shell| Tauri 2 (Rust; WebView2 on Windows, WKWebView on macOS, WebKitGTK on Linux) |
| Frontend     | React 19, TypeScript, Vite (rolldown-vite)                          |
| Editor       | Monaco Editor via `@monaco-editor/react`                           |
| Icons        | `lucide-react`                                                     |
| Native file IO | Rust commands using `rfd`, `notify`, and `sha2`                  |
| Backend      | Python 3.13, FastAPI, Uvicorn, Pydantic Settings (local sidecar)    |

## Repository layout

```text
devpilot-ai-ide/
├─ frontend/                       React + TypeScript UI (Vite)
│  └─ src/
│     ├─ components/               MenuBar, Explorer, Editor, SideBar, panels
│     ├─ services/workspace.ts     Typed bridge to the Tauri commands
│     ├─ utils/language.ts         File-extension to language mapping
│     ├─ types/                    Shared TypeScript types
│     └─ App.tsx                   Workbench state and layout
├─ src-tauri/                      Rust / Tauri desktop shell
│  ├─ src/lib.rs                   Native workspace commands + file watcher
│  ├─ capabilities/default.json    Native permissions
│  └─ tauri.conf.json              Window, build, and bundle config
├─ backend/                        FastAPI service scaffold (agent, tools, security)
├─ docs/                           Project notes and progress
└─ DevPilot_AI_IDE_Project_Documentation_v1.2.pdf
```

## Getting started

### Prerequisites

- **Node.js** 20+ and npm
- **Rust** stable toolchain (MSVC target on Windows)
- **Windows:** WebView2 Runtime and Visual Studio Build Tools with the
  **Desktop development with C++** workload
- **Windows installer:** NSIS (`choco install nsis`)
- **macOS:** Xcode Command Line Tools
- **Linux:** WebKitGTK 4.1 and GTK 3 development packages, e.g. on Debian/Ubuntu:
  `libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev patchelf`
- **Python 3.13** and the backend requirements — needed for *development* runs
  and for building the sidecar; packaged installers bundle a frozen backend
  binary (see “Build a desktop installer”) and need no system Python

### 1. Install frontend dependencies

From the repository root:

```powershell
npm ci --prefix frontend
```

### 2. Prepare the backend for development

Tauri starts the backend automatically. The Tauri config declares a
platform-specific sidecar, so build it once on Windows before the first
desktop launch. Run these commands from the repository root:

```powershell
py -3.13 -m venv backend\.venv
& .\backend\.venv\Scripts\python.exe -m pip install -r .\backend\requirements-dev.txt
& .\backend\.venv\Scripts\python.exe .\backend\build_sidecar.py
```

This creates
`src-tauri\binaries\devpilot-backend-<host-triple>.exe` (for example,
`devpilot-backend-x86_64-pc-windows-msvc.exe` on x64 Windows). Rebuild it after
changing backend code or recreating the working tree. `requirements-dev.txt`
includes the runtime dependencies and PyInstaller.

On macOS and Linux, install the backend requirements and build the sidecar with
the host Python (PyInstaller does not cross-compile):

```sh
python3 -m pip install -r backend/requirements-dev.txt
python3 backend/build_sidecar.py
```

Provider credentials are optional for running the IDE. To enable model-backed
chat, copy `backend/.env.example` to `backend/.env` and set `MODEL_API_KEY` and
`MODEL_NAME`; any OpenAI-compatible endpoint can be configured with
`MODEL_BASE_URL`.

### 3. Run the desktop app

In PowerShell, run the Tauri CLI from the **repository root** so it locates
`src-tauri/`:

```powershell
.\frontend\node_modules\.bin\tauri.cmd dev
```

On macOS and Linux:

```sh
./frontend/node_modules/.bin/tauri dev
```

Notes:

- Tauri starts Vite for you. Stop any separately-started `npm run dev` first;
  the Vite server uses port 5173 with `strictPort`.
- The first launch downloads and compiles the Rust crates and can take several
  minutes; later launches are much faster.
- A native window opens (not a browser tab). Vite serves the UI at
  `http://localhost:5173`, and the window loads it automatically.
- The shell starts the backend on an ephemeral `127.0.0.1` port and creates a
  new bearer token for that launch. The Agent pane reports whether its
  authenticated connection is ready.
- In the integrated terminal, choose Command Prompt, Windows PowerShell, or
  Git Bash from the shell profile selector; Git Bash is available when Git for
  Windows is installed. Use the `+` button (`` Ctrl+Shift+` ``) to create
  sessions, the split buttons (`Ctrl+Shift+5` for right, or the down-arrow
  button) to open another pane, the duplicate button to copy the active shell,
  and drag session tabs to reorder them. The `X` or kill button on a session tab
  terminates it, while the maximize button expands the terminal to the full
  window. The gear button configures the default profile, font, cursor,
  scrollback, copy/paste behavior, environment variables, and shell arguments.
  Terminal settings, open sessions, split layout, active tabs, and working
  directories persist across restarts. New terminals start in the open
  workspace, and the prompt shows the full current directory followed by `>`
  (for example `C:\Users\me\project>`) and updates after `cd`. Shell integration
  reports each command's running state, exit code, and duration in the terminal
  toolbar and session tab.
- The terminal follows VS Code keyboard and mouse conventions: `` Ctrl+` ``
  toggles/focuses the panel, `Ctrl+F` finds in the scrollback,
  `Ctrl+=`/`Ctrl+-`/`Ctrl+0` change the font size, and `Ctrl+Up`/`Ctrl+Down`
  jump between command prompts. `Ctrl+C` copies a selection or sends SIGINT when
  nothing is selected, `Ctrl+V` pastes, `Ctrl+Shift+C`/`Ctrl+Shift+V` always
  copy/paste, and multi-line pastes ask for confirmation. `Ctrl+click` opens
  URLs and workspace file links in the editor. The History button opens a
  searchable list of recent commands saved across app restarts; the selected
  shell's native Up/Down keys still provide its own history.

### Build a desktop installer

Packaged builds bundle the FastAPI backend as a frozen PyInstaller sidecar
(`externalBin`), so end users need no Python installation. Build the sidecar
*for the target platform* first (PyInstaller cannot cross-compile), then the
installer. On Windows:

```powershell
cd "C:\path\to\devpilot-ai-ide"
python -m pip install -r backend/requirements-dev.txt
python backend/build_sidecar.py
npm --prefix frontend install
.\frontend\node_modules\.bin\tauri.cmd build --bundles nsis
```

On macOS, build the app and disk image with:

```sh
python3 -m pip install -r backend/requirements-dev.txt
python3 backend/build_sidecar.py
./frontend/node_modules/.bin/tauri build --bundles dmg
```

On Linux (Debian/Ubuntu prerequisites above), build the `.deb` and AppImage:

```sh
python3 -m pip install -r backend/requirements-dev.txt
python3 backend/build_sidecar.py
./frontend/node_modules/.bin/tauri build --bundles deb,appimage
```

Installers are written under `src-tauri/target/release/bundle/`
(`nsis/`, `dmg/`, `deb/`, `appimage/` per platform). CI builds all three
operating systems on every push — see `.github/workflows/desktop.yml` and
download the `devpilot-<os>` workflow artifacts for ready-made installers.
The macOS CI runner is Apple Silicon, so the DMG is an arm64 build; Intel
Macs can build from source with the commands above.

### Backend tests

```powershell
cd backend
python -m pip install -r requirements-dev.txt
python -m pytest
```

```sh
cd backend
python3 -m pip install -r requirements-dev.txt
python3 -m pytest
```

`/api/health` is an unauthenticated liveness check. Other `/api` routes require
the current launch token; the frontend receives it through Tauri IPC.

| Route | Purpose |
| ----- | ------- |
| `GET /api/health` | Unauthenticated liveness check |
| `GET /api/session` | Authenticated connection check |
| `GET/POST /api/sessions` | List and create conversation sessions |
| `GET/DELETE /api/sessions/{id}` | Read a session with its messages, or delete it |
| `POST /api/chat` | Stream an assistant reply as Server-Sent Events |

## Available scripts

Run these from `frontend/` (or with `npm --prefix frontend run <script>`):

| Script            | Description                                          |
| ----------------- | ---------------------------------------------------- |
| `npm run dev`     | Start the Vite dev server on port 5173               |
| `npm run build`   | Type-check and build the production frontend         |
| `npm run preview` | Preview the production build locally                 |

## Keyboard shortcuts

On macOS, the shortcut labels use Command (⌘) and Option (⌥); on Windows they
use Ctrl and Alt.

| Action                      | Shortcut            |
| --------------------------- | ------------------- |
| Quick open file             | `Ctrl+P`            |
| Command palette             | `Ctrl+Shift+P`      |
| Save / Save As / Save All   | `Ctrl+S` / `Ctrl+Shift+S` |
| Close editor                | `Ctrl+W`            |
| Toggle primary side bar     | `Ctrl+B`            |
| Toggle panel                | `Ctrl+J`            |
| Toggle / focus terminal     | `` Ctrl+` ``        |
| New terminal                | `` Ctrl+Shift+` ``  |
| Split terminal right        | `Ctrl+Shift+5`      |
| Terminal find / font size   | `Ctrl+F` / `Ctrl+=` / `Ctrl+-` / `Ctrl+0` |
| Explorer / Search / SCM     | `Ctrl+Shift+E` / `F` / `G` |
| Run / Extensions views      | `Ctrl+Shift+D` / `X` |
| Problems / Output / Debug   | `Ctrl+Shift+M` / `U` / `Y` |
| Rename / Delete (Explorer)  | `F2` / `Delete`     |

## Native workspace commands

These commands are implemented in `src-tauri/src/lib.rs` and called through
`frontend/src/services/workspace.ts`.

| Command          | Purpose                                                       |
| ---------------- | ------------------------------------------------------------- |
| `pick_folder`    | Native folder picker for opening a workspace                  |
| `pick_save_path` | Native save dialog for Save As                                |
| `read_dir`       | List a directory as a typed tree                              |
| `read_file`      | Read a UTF-8 file and return its SHA-256 hash                 |
| `write_file`     | Write with an optional expected hash; returns `conflict` on mismatch |
| `create_file`    | Create a new empty file                                       |
| `create_dir`     | Create a new directory                                        |
| `rename_path`    | Rename or move a file or folder                               |
| `delete_path`    | Delete a file or folder                                       |
| `search_workspace` | Case-insensitive text search across the workspace           |
| `watch_workspace`| Watch the workspace recursively and emit change events        |

## Security model

- API keys and provider settings live in the backend environment
  (`backend/.env`), which is git-ignored, or in the OS credential store via
  `keyring`. Never commit real secrets.
- Conversation history and settings are stored locally in SQLite; provider keys
  are never written to the database or exposed to the frontend.
- The frontend never talks to a model directly. The backend, not the model,
  is responsible for enforcing permissions and approving actions.
- File writes use expected-hash checks, and the watcher surfaces external
  changes instead of overwriting them.
- The FastAPI sidecar binds only to loopback, uses a fresh 256-bit bearer token
  for each app launch, compares tokens in constant time, and allows only the
  desktop and local development origins. The public health route exposes no
  workspace or credential data.
- Native permissions are kept minimal in `src-tauri/capabilities/`; custom
  workspace commands are the only filesystem surface the UI uses.

## Roadmap

- [x] Desktop foundation and VS Code-style workbench layout
- [x] Full menu bar, keyboard shortcuts, command palette, and quick open
- [x] Real workspace: open folder, live tree, create/rename/delete, save, watcher
- [x] Monaco tabs with preview/pin, drag reordering, and dirty tracking
- [x] FastAPI sidecar with per-launch authentication
- [x] Model provider integration: streaming chat, cancellation, limits and history
- [ ] Approval-based agent tool loop (plans, diffs, approvals, audit trail)
- [x] Integrated terminal (PTY), in-workspace search, and task runner
- [ ] Source control (Git status, diffs, staging, commit, branches)
- [ ] LSP diagnostics/completions and workspace indexing
- [ ] Extension system, packaging, and signing

## Documentation

The full specification lives at
[`DevPilot_AI_IDE_Project_Documentation_v1.2.pdf`](./DevPilot_AI_IDE_Project_Documentation_v1.2.pdf).
See [`docs/IDE_ROADMAP.md`](./docs/IDE_ROADMAP.md) for the
cross-platform implementation sequence and acceptance criteria, and
[`src-tauri/README.md`](./src-tauri/README.md) for shell-specific notes.

Material Icon Theme assets are provided by
[`material-icon-theme`](https://github.com/material-extensions/vscode-material-icon-theme)
under the MIT license; see `frontend/public/licenses/material-icon-theme.txt`.
