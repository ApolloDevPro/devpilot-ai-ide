import { X } from "lucide-react";

export type PanelTab = "problems" | "output" | "debug" | "terminal";

const TABS: { id: PanelTab; label: string }[] = [
  { id: "problems", label: "PROBLEMS" },
  { id: "output", label: "OUTPUT" },
  { id: "debug", label: "DEBUG CONSOLE" },
  { id: "terminal", label: "TERMINAL" },
];

interface TerminalPanelProps {
  activeTab: PanelTab;
  onTabChange: (tab: PanelTab) => void;
  onClose?: () => void;
}

// The bottom Panel hosts the Problems, Output, Debug Console and Terminal
// tabs (documentation 13.1). Phase 1 renders the terminal shell and
// informative placeholders; a real PTY terminal arrives in Phase 5.
export default function TerminalPanel({ activeTab, onTabChange, onClose }: TerminalPanelProps) {
  return (
    <div className="panel-shell">
      <div className="panel-tabs" role="tablist">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={`panel-tab${activeTab === tab.id ? " active" : ""}`}
            onClick={() => onTabChange(tab.id)}
          >
            {tab.label}
          </button>
        ))}
        <div className="panel-actions">
          {onClose && (
            <button type="button" title="Close Panel" aria-label="Close panel" onClick={onClose}>
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="panel-content">
        {activeTab === "terminal" && (
          <>
            <div className="terminal-line terminal-muted">
              DevPilot Terminal — real command execution arrives in Phase 5.
            </div>
            <div className="terminal-line">
              <span className="terminal-prompt">$</span>
              <span className="terminal-cursor" />
            </div>
          </>
        )}
        {activeTab === "problems" && (
          <div className="panel-message">No problems have been detected in the workspace.</div>
        )}
        {activeTab === "output" && (
          <div className="panel-message">The output channel is not available yet.</div>
        )}
        {activeTab === "debug" && (
          <div className="panel-message">
            The debug console is available once debugging is integrated.
          </div>
        )}
      </div>
    </div>
  );
}
