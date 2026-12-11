import { useState } from "react";

interface Message {
  id: number;
  role: "user" | "assistant";
  content: string;
}

const NOT_CONNECTED_NOTE =
  "The AI agent is not connected yet. Model connectivity arrives in Phase 3 " +
  "and the agent tool loop in Phase 4 (see the project roadmap).";

// Agent chat, plans, tool activity and approval requests (FR-07, FR-10, FR-11).
// Phase 1 ships the interface shell only; the backend agent is a later phase.
export default function AgentPanel() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [nextId, setNextId] = useState(1);

  const handleSend = (event: React.FormEvent) => {
    event.preventDefault();
    const text = input.trim();
    if (!text) return;
    setInput("");
    setMessages((current) => [
      ...current,
      { id: nextId, role: "user", content: text },
      { id: nextId + 1, role: "assistant", content: NOT_CONNECTED_NOTE },
    ]);
    setNextId((value) => value + 2);
  };

  return (
    <div className="agent-shell">
      <div className="agent-heading">
        <span className="agent-heading-title">AGENT</span>
        <span className="agent-badge">offline</span>
      </div>

      <div className="agent-messages">
        {messages.length === 0 ? (
          <div className="agent-welcome">
            <div className="agent-welcome-icon">AI</div>
            <div className="agent-welcome-title">DevPilot Agent</div>
            <div className="agent-welcome-hint">
              Ask the agent to help with your code. Agent responses will be
              enabled in a later phase.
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
