import { useEffect, useRef } from "react";
import { Trash2, X } from "lucide-react";

export type PanelTab = "problems" | "output" | "debug" | "terminal";

export interface OutputLine {
  stream: "stdout" | "stderr" | "system";
  text: string;
}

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
  output: OutputLine[];
  onClearOutput?: () => void;
}

// The bottom Panel hosts the Problems, Output, Debug Console and Terminal
// tabs (documentation 13.1). The Output tab now streams native build/run
// task output; a real PTY terminal arrives in a later phase.
export default function TerminalPanel({
  activeTab,
  onTabChange,
  onClose,
  output,
  onClearOutput,
}: TerminalPanelProps) {
  const logRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [output]);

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
          {activeTab === "output" && output.length > 0 && onClearOutput && (
            <button type="button" title="Clear Output" aria-label="Clear output" onClick={onClearOutput}>
              <Trash2 size={14} />
            </button>
          )}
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
              DevPilot Terminal — run commands from the Run and Debug view.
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
        {activeTab === "output" &&
          (output.length === 0 ? (
            <div className="panel-message">
              Run a file or task to stream its build and program output here.
            </div>
          ) : (
            <div className="task-output" role="log" aria-live="polite" ref={logRef}>
              {output.map((line, index) => (
                <div key={index} className={`task-output-line ${line.stream}`}>
                  {line.text}
                </div>
              ))}
            </div>
          ))}
        {activeTab === "debug" && (
          <div className="panel-message">
            The debug console is available once debugging is integrated.
          </div>
        )}
      </div>
    </div>
  );
}
