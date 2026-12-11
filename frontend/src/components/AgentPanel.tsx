import { useEffect, useState } from "react";
import { health } from "../services/api";

interface Message {
  id: number;
  role: "user" | "assistant";
  content: string;
}

type BackendStatus = "checking" | "connected" | "offline";

export default function AgentPanel() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [nextId, setNextId] = useState(1);
  const [backendStatus, setBackendStatus] = useState<BackendStatus>("checking");
  const [backendError, setBackendError] = useState("");

  useEffect(() => {
    let cancelled = false;
    let retryTimer: number | undefined;

    const checkBackend = async () => {
      try {
        await health();
        if (cancelled) return;
        setBackendStatus("connected");
        setBackendError("");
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
    };
  }, []);

  const handleSend = (event: React.FormEvent) => {
    event.preventDefault();
    const text = input.trim();
    if (!text) return;
    setInput("");
    const response =
      backendStatus === "connected"
        ? "The secure backend is connected. Model-provider integration is the next milestone."
        : backendStatus === "checking"
          ? "The secure backend is still starting. Please try again shortly."
          : `The secure backend is unavailable: ${backendError}`;
    setMessages((current) => [
      ...current,
      { id: nextId, role: "user", content: text },
      { id: nextId + 1, role: "assistant", content: response },
    ]);
    setNextId((value) => value + 2);
  };

  return (
    <div className="agent-shell">
      <div className="agent-heading">
        <span className="agent-heading-title">AGENT</span>
        <span
          className={`agent-badge ${backendStatus}`}
          role="status"
          title={backendError || "Authenticated local backend status"}
        >
          {backendStatus === "checking" ? "starting" : backendStatus === "connected" ? "ready" : "offline"}
        </span>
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
                  ? "Secure backend connected. Model-provider integration is the next milestone."
                  : `Backend unavailable: ${backendError}`}
            </div>
          </div>
        ) : (
          messages.map((message) => (
            <div key={message.id} className={`agent-message ${message.role}`}>
              <div className={`agent-avatar ${message.role}`}>
                {message.role === "user" ? "U" : "A"}
              </div>
              <div className="agent-message-copy">{message.content}</div>
            </div>
          ))
        )}
      </div>

      <form className="agent-composer" onSubmit={handleSend}>
        <textarea
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Type a message…"
          rows={2}
          aria-label="Message the agent"
        />
        <div className="agent-composer-actions">
          <button type="submit" disabled={!input.trim()} title="Send">
            Send
          </button>
        </div>
      </form>
    </div>
  );
}
