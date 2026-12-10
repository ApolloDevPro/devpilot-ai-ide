# src-tauri

Generate the Tauri shell from the project root:

```bash
npx tauri init
```

Suggested answers: frontend dist `../frontend/dist`, dev URL
`http://localhost:5173`, dev command `npm --prefix frontend run dev`,
build command `npm --prefix frontend run build`.

Planned work (see documentation 9.4): start the FastAPI backend as a sidecar,
generate a per-launch token and pass it to the frontend, and keep native
capabilities minimal in `capabilities/`.
