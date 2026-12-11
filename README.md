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

> **Project status.** Phase 1 (desktop foundation and workbench) and Phase 2
> (real local workspace) are implemented. The AI agent, integrated terminal,
> source control, and language services are planned for later phases. The
> FastAPI backend currently exposes only a health endpoint.

## Highlights

- **Native desktop shell** — Tauri 2 window that runs the real React UI, not a
  browser tab. Local file access is exposed through typed Rust commands.
- **VS Code-style workbench** — activity bar, primary and secondary side bars,
  editor group, bottom panel, and status bar, all resizable and collapsible.
- **Real workspace editing** — open any local folder, browse a live tree, and
  create, rename, delete, open, and save real files.
- **Safe saves** — writes are guarded by a SHA-256 hash check so an external edit
  is never silently overwritten; the watcher flags files that change on disk.
- **Monaco editor** — syntax highlighting, tabs, preview/pinned tabs, drag
  reordering, multiple cursors, and dirty-state tracking.
- **Command-driven UI** — full application menu, global keyboard shortcuts,
  command palette (`Ctrl+Shift+P`), and quick open (`Ctrl+P`).
- **Agent and panel shells** — the secondary agent chat pane and the
  Problems/Output/Debug/Terminal panel are in place for later phases.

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
│ t  │ Panel: Problems | Output | Debug Console | Terminal                  │
│ y  ├──────────────────────────────────────────────────────────────────────┤
│    │ Status bar: branch · workspace · language · cursor · encoding        │
└────┴──────────────────────────────────────────────────────────────────────┘
```

## Tech stack

| Layer        | Technology                                                        |
| ------------ | ----------------------------------------------------------------- |
| Desktop shell| Tauri 2 (Rust, WebView2 on Windows)                                |
| Frontend     | React 19, TypeScript, Vite (rolldown-vite)                          |
| Editor       | Monaco Editor via `@monaco-editor/react`                           |
| Icons        | `lucide-react`                                                     |
| Native file IO | Rust commands using `rfd`, `notify`, and `sha2`                  |
| Backend      | Python 3.13, FastAPI, Uvicorn, Pydantic Settings (scaffold)        |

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
- **Rust** stable toolchain with the MSVC target
- **Tauri prerequisites** for your OS (WebView2 and the Visual Studio C++
  build tools on Windows)
- **Python 3.13** only if you want to run the backend scaffold

### 1. Install frontend dependencies

From the repository root:

```powershell
npm --prefix frontend install
```

### 2. Run the desktop app

Run the Tauri CLI from the **repository root** — it locates `src-tauri/`
relative to the root, so `npx tauri dev` from `frontend/` will not work:

```powershell
cd "C:\path\to\devpilot-ai-ide"
npm --prefix frontend install
.\frontend\node_modules\.bin\tauri.cmd dev
```

Notes:

- Stop any standalone `npm run dev` first — the Vite server uses port 5173 with
  `strictPort`.
- The first launch downloads and compiles the Rust crates and can take several
  minutes; later launches are much faster.
- A native window opens (not a browser tab). Vite serves the UI at
  `http://localhost:5173`, and the window loads it automatically.

### Build a desktop installer

```powershell
cd "C:\path\to\devpilot-ai-ide"
npm --prefix frontend install
.\frontend\node_modules\.bin\tauri.cmd build
```

The Windows NSIS installer is written to
`src-tauri\target\release\bundle\nsis\`, and the standalone executable is
`src-tauri\target\release\devpilot-ai-ide.exe`.

### 3. Run the backend (optional, scaffold)

```powershell
cd backend
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt -r requirements-dev.txt
Copy-Item .env.example .env   # then fill in your provider settings
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Health check: `http://127.0.0.1:8000/api/health` · Tests: `pytest`

## Available scripts

Run these from `frontend/` (or with `npm --prefix frontend run <script>`):

| Script            | Description                                          |
| ----------------- | ---------------------------------------------------- |
| `npm run dev`     | Start the Vite dev server on port 5173               |
| `npm run build`   | Type-check and build the production frontend         |
| `npm run preview` | Preview the production build locally                 |

## Keyboard shortcuts

| Action                      | Shortcut            |
| --------------------------- | ------------------- |
| Quick open file             | `Ctrl+P`            |
| Command palette             | `Ctrl+Shift+P`      |
| Save / Save As / Save All   | `Ctrl+S` / `Ctrl+Shift+S` |
| Close editor                | `Ctrl+W`            |
| Toggle primary side bar     | `Ctrl+B`            |
| Toggle panel                | `Ctrl+J`            |
| Focus terminal panel        | `` Ctrl+` ``        |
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
| `watch_workspace`| Watch the workspace recursively and emit change events        |

## Security model

- API keys and provider settings live only in the backend environment
  (`backend/.env`), which is git-ignored — never commit real secrets.
- The frontend never talks to a model directly. The backend, not the model,
  is responsible for enforcing permissions and approving actions.
- File writes use expected-hash checks, and the watcher surfaces external
  changes instead of overwriting them.
- Native permissions are kept minimal in `src-tauri/capabilities/`; custom
  workspace commands are the only filesystem surface the UI uses.

## Roadmap

- [x] Desktop foundation and VS Code-style workbench layout
- [x] Full menu bar, keyboard shortcuts, command palette, and quick open
- [x] Real workspace: open folder, live tree, create/rename/delete, save, watcher
- [x] Monaco tabs with preview/pin, drag reordering, and dirty tracking
- [ ] FastAPI sidecar with per-launch authentication
- [ ] Model provider integration and the approval-based agent tool loop
- [ ] Integrated terminal (PTY), in-workspace search, and source control
- [ ] LSP diagnostics/completions and workspace indexing
- [ ] Extension system, packaging, and signing

## Documentation

The full specification lives at
[`DevPilot_AI_IDE_Project_Documentation_v1.2.pdf`](./DevPilot_AI_IDE_Project_Documentation_v1.2.pdf).
See also [`src-tauri/README.md`](./src-tauri/README.md) for shell-specific notes.
