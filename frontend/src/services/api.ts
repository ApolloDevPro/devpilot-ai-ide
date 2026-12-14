import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./workspace";

interface BackendConnection {
  baseUrl: string;
  token: string;
}

export interface ChatSession {
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
}

export interface ChatMessage {
  id: number;
  session_id: string;
  role: "user" | "assistant";
  content: string;
  created_at: number;
}

export async function backendConnection(): Promise<BackendConnection> {
  if (!isTauri()) {
    throw new Error("The authenticated backend is available only in the desktop app.");
  }
  return invoke<BackendConnection>("backend_connection");
}

async function authorizedFetch(
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  const connection = await backendConnection();
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${connection.token}`);
  return fetch(`${connection.baseUrl}${path}`, {
    ...init,
    headers,
    cache: "no-store",
  });
}

async function errorDetail(response: Response): Promise<string> {
  try {
    const payload: unknown = await response.json();
    if (
      typeof payload === "object" &&
      payload !== null &&
      "detail" in payload &&
      typeof (payload as { detail: unknown }).detail === "string"
    ) {
      return (payload as { detail: string }).detail;
    }
  } catch {
    // Fall through to the generic message.
  }
  return `The backend returned HTTP ${response.status}.`;
}

export async function health(): Promise<{ status: "authenticated" }> {
  const response = await authorizedFetch("/api/session", {
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) {
    throw new Error(`Authenticated backend check failed with HTTP ${response.status}.`);
  }

  const payload: unknown = await response.json();
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("status" in payload) ||
    payload.status !== "authenticated"
  ) {
    throw new Error("The backend returned an unexpected authentication response.");
  }
  return { status: "authenticated" };
}

export async function listSessions(): Promise<ChatSession[]> {
  const response = await authorizedFetch("/api/sessions");
  if (!response.ok) throw new Error(await errorDetail(response));
  const payload = (await response.json()) as { sessions: ChatSession[] };
  return payload.sessions;
}

export async function createSession(title = ""): Promise<ChatSession> {
  const response = await authorizedFetch("/api/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  if (!response.ok) throw new Error(await errorDetail(response));
  return (await response.json()) as ChatSession;
}

export async function getSession(
  sessionId: string
): Promise<ChatSession & { messages: ChatMessage[] }> {
  const response = await authorizedFetch(`/api/sessions/${sessionId}`);
  if (!response.ok) throw new Error(await errorDetail(response));
  return (await response.json()) as ChatSession & { messages: ChatMessage[] };
}

export async function deleteSession(sessionId: string): Promise<void> {
  const response = await authorizedFetch(`/api/sessions/${sessionId}`, {
    method: "DELETE",
  });
  if (!response.ok) throw new Error(await errorDetail(response));
}

export interface StreamChatOptions {
  sessionId: string;
  message: string;
  signal?: AbortSignal;
  onDelta: (text: string) => void;
  onError: (message: string) => void;
  onDone: (message: string) => void;
}

/**
 * Stream a chat completion as Server-Sent Events. Resolves when the stream
 * ends; rejects on transport or HTTP errors (an aborted request rejects with an
 * AbortError which callers should ignore).
 */
export async function streamChat({
  sessionId,
  message,
  signal,
  onDelta,
  onError,
  onDone,
}: StreamChatOptions): Promise<void> {
  const response = await authorizedFetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({ session_id: sessionId, message }),
    signal,
  });

  if (!response.ok) {
    throw new Error(await errorDetail(response));
  }
  if (!response.body) {
    throw new Error("The backend did not return a streaming response.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const dispatch = (block: string) => {
    let event = "message";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length === 0) return;
    let payload: unknown;
    try {
      payload = JSON.parse(dataLines.join("\n"));
    } catch {
      return;
    }
    const record = (payload ?? {}) as Record<string, unknown>;
    if (event === "delta" && typeof record.text === "string") {
      onDelta(record.text);
    } else if (event === "error") {
      onError(typeof record.message === "string" ? record.message : "The model request failed.");
    } else if (event === "done") {
      onDone(typeof record.message === "string" ? record.message : "");
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index = buffer.indexOf("\n\n");
    while (index !== -1) {
      const block = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      if (block.trim()) dispatch(block);
      index = buffer.indexOf("\n\n");
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) dispatch(buffer);
}
