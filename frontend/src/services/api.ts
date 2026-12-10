// Client for the local FastAPI backend (see docs section 9.4 and 9.5).
// TODO: read the port and per-launch token supplied by the Tauri shell.
const BASE_URL = "http://127.0.0.1:8000";

export async function health(): Promise<{ status: string }> {
  const res = await fetch(`${BASE_URL}/api/health`);
  if (!res.ok) throw new Error(`Health check failed: ${res.status}`);
  return res.json();
}
