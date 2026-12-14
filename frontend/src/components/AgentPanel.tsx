import { useEffect, useRef, useState } from "react";
import {
  createSession,
  getSession,
  health,
  listSessions,
  streamChat,
} from "../services/api";

interface Message {
  id: number;
  role: "user" | "assistant";
  content: string;
  error?: boolean;
}

type BackendStatus = "checking" | "connected" | "offline";

const isAbortError = (error: unknown) =>
  error instanceof DOMException && error.name === "AbortError";

export default function AgentPanel() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [backendStatus, setBackendStatus] = useState<BackendStatus>("checking");
  const [backendError, setBackendError] = useState("");
  const [streamError, setStreamError] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const idRef = useRef(1);
  const abortRef = useRef<AbortController | null>(null);
  const historyLoaded = useRef(false);
  const messagesRef = useRef<Message[]>([]);
  messagesRef.current = messages;

  const makeId = () => idRef.current++;

  const loadLatestConversation = async () => {
    if (historyLoaded.current) return;
    historyLoaded.current = true;
    try {
      const sessions = await listSessions();
      if (sessions.length === 0) return;
      const detail = await getSession(sessions[0].id);
      setSessionId(detail.id);
      setMessages(
        detail.messages.map((message) => ({
          id: makeId(),
          role: message.role,
          content: message.content,
        }))
      );
    } catch (error) {
      setStreamError(
        `Could not load conversation history: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  };

  useEffect(() => {
    let cancelled = false;
    let retryTimer: number | undefined;

    const checkBackend = async () => {
      try {
        await health();
        if (cancelled) return;
        setBackendStatus("connected");
        setBackendError("");
        await loadLatestConversation();
      } catch (error) {
        if (cancelled) return;
        setBackendStatus("offline");
        setBackendError(error instanceof Error ? error.message : String(error));
        retryTimer = window.setTimeout(() => void checkBackend(), 3000);
      }
    };

    void checkBackend();
    return () => {
      cancelled = true;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      abortRef.current?.abort();
    };
  }, []);

  const updateAssistant = (id: number, content: string, error = false) => {
    setMessages((current) =>
      current.map((message) =>
        message.id === id ? { ...message, content, error } : message
      )
    );
  };

  const handleNewChat = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSending(false);
    setSessionId(null);
    setMessages([]);
    setStreamError("");
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSending(false);
  };

  const handleSend = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = input.trim();
    if (!text || sending) return;
    setInput("");
    setStreamError("");

    const userMessage: Message = { id: makeId(), role: "user", content: text };
    const assistantId = makeId();
    setMessages((current) => [
      ...current,
      userMessage,
      { id: assistantId, role: "assistant", content: "" },
    ]);

    if (backendStatus !== "connected") {
      updateAssistant(
        assistantId,
        backendStatus === "checking"
          ? "The secure backend is still starting. Please try again shortly."
          : `The secure backend is unavailable: ${backendError}`,
        true
      );
      return;
    }

    let activeSessionId = sessionId;
    setSending(true);
    const controller = new AbortController();
    abortRef.current = controller;
    let accumulated = "";
    let errorMessage = "";

    try {
      if (!activeSessionId) {
        const created = await createSession();
        activeSessionId = created.id;
        setSessionId(created.id);
      }

      await streamChat({
        sessionId: activeSessionId,
        message: text,
        signal: controller.signal,
        onDelta: (delta) => {
          accumulated += delta;
          updateAssistant(assistantId, accumulated);
        },
        onError: (message) => {
          errorMessage = message;
          setStreamError(message);
        },
        onDone: (message) => {
          if (!accumulated && message) {
            accumulated = message;
            updateAssistant(assistantId, accumulated);
          }
        },
      });
    } catch (error) {
      if (!isAbortError(error)) {
        errorMessage = error instanceof Error ? error.message : String(error);
        setStreamError(errorMessage);
      }
    } finally {
      const finalText =
        accumulated ||
        (errorMessage
          ? `Request failed: ${errorMessage}`
          : controller.signal.aborted
            ? "Request cancelled."
            : "The model returned an empty response.");
      updateAssistant(assistantId, finalText, Boolean(errorMessage));
      if (abortRef.current === controller) abortRef.current = null;
      setSending(false);
    }
  };

  const canSend = input.trim().length > 0 && !sending;

  return (
    <div className="agent-shell">
      <div className="agent-heading">
        <span className="agent-heading-title">AGENT</span>
        <div className="agent-heading-actions">
          <button
            type="button"
            className="agent-new-chat"
            onClick={handleNewChat}
            disabled={sending || messages.length === 0}
            title="Start a new conversation"
          >
            New chat
          </button>
          <span
            className={`agent-badge ${backendStatus}`}
            role="status"
            title={backendError || "Authenticated local backend status"}
          >
            {backendStatus === "checking"
              ? "starting"
              : backendStatus === "connected"
                ? "ready"
                : "offline"}
          </span>
        </div>
      </div>

      <div className="agent-messages">
        {messages.length === 0 ? (
          <div className="agent-welcome">
            <div className="agent-welcome-icon">AI</div>
            <div className="agent-welcome-title">DevPilot Agent</div>
            <div className="agent-welcome-hint">
              {backendStatus === "checking"
                ? "Starting the authenticated local backend…"
                : backendStatus === "connected"
                  ? "Ask about your codebase. Responses stream from the configured model."
                  : `Backend unavailable: ${backendError}`}
            </div>
          </div>
        ) : (
          messages.map((message) => (
            <div key={message.id} className={`agent-message ${message.role}`}>
              <div className={`agent-avatar ${message.role}`}>
                {message.role === "user" ? "U" : "A"}
              </div>
              <div className={`agent-message-copy${message.error ? " agent-error" : ""}`}>
                {message.content || (sending && message.role === "assistant" ? "…" : "")}
              </div>
            </div>
          ))
        )}
      </div>

      {streamError && (
        <div className="agent-stream-error" role="alert">
          {streamError}
        </div>
      )}

      <form className="agent-composer" onSubmit={handleSend}>
        <textarea
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Type a message…"
          rows={2}
          aria-label="Message the agent"
          disabled={sending}
        />
        <div className="agent-composer-actions">
          {sending ? (
            <button type="button" onClick={handleCancel} title="Cancel request">
              Cancel
            </button>
          ) : (
            <button type="submit" disabled={!canSend} title="Send">
              Send
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
