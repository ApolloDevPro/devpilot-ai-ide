# DevPilot AI IDE

A standalone desktop IDE with an approval-based AI coding agent
(Tauri + React/TypeScript + Monaco, Python/FastAPI backend).

> **Status: project scaffold.** The folder structure follows Section 14 of the
> project documentation (v1.2). Only the backend health endpoint and the
> workspace path-safety helper are implemented. Everything else is a placeholder
> and must not be treated as complete until implemented and tested.

## Layout

| Folder | Purpose |
|---|---|
| `frontend/` | React + TypeScript UI (explorer, Monaco editor, agent panel, terminal, approval dialog) |
| `src-tauri/` | Tauri desktop shell (generate with `npx tauri init`, see its README) |
| `backend/` | FastAPI service: agent, LLM adapter, tools, security, LSP, indexing, storage |
| `docs/` | Project documentation |

## Run the backend

```powershell
cd backend
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt -r requirements-dev.txt
copy .env.example .env        # then edit; never commit .env
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
pytest
```

Health check: http://127.0.0.1:8000/api/health

## Run the frontend

```bash
cd frontend
npm install
npm run dev
```

`package.json` uses `latest` as a placeholder for every version. After the
first successful `npm install`, pin the installed versions.

## Add the desktop shell

From the project root: `npx tauri init` (frontend dist `../frontend/dist`,
dev URL `http://localhost:5173`). See `src-tauri/README.md`.

## Rules

- The backend, not the model, enforces permissions (see `backend/app/security/`).
- API keys live only in backend environment variables or a secure credential store.
- Track feature status in `docs/` (Appendix B of the documentation).
