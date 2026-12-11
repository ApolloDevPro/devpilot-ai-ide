import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./workspace";

interface BackendConnection {
  baseUrl: string;
  token: string;
}

export async function health(): Promise<{ status: "authenticated" }> {
  if (!isTauri()) {
    throw new Error("The authenticated backend is available only in the desktop app.");
  }

  const connection = await invoke<BackendConnection>("backend_connection");
  const response = await fetch(`${connection.baseUrl}/api/session`, {
    headers: { Authorization: `Bearer ${connection.token}` },
    cache: "no-store",
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) {
    throw new Error(`Authenticated backend check failed with HTTP ${response.status}.`);
  }

  const payload: unknown = await response.json();
  if (
    typeof payload !== "object"
    || payload === null
    || !("status" in payload)
    || payload.status !== "authenticated"
  ) {
    throw new Error("The backend returned an unexpected authentication response.");
  }
  return { status: "authenticated" };
}
