import { useEffect, useMemo, useState } from "react";
import { Hammer, Play, RefreshCw, Square, TerminalSquare } from "lucide-react";
import type { OpenFile } from "../types";
import {
  loadCustomTasks,
  planForFile,
  summarizeSteps,
  type TaskDescriptor,
  type Toolchain,
} from "../services/run";

interface RunPanelProps {
  workspaceRoot: string | null;
  activeFile: OpenFile | null;
  toolchains: Toolchain[];
  toolchainsLoading: boolean;
  runningLabel: string | null;
  onRefreshToolchains: () => void;
  onRunActiveFile: () => void;
  onBuildActiveFile: () => void;
  onCancel: () => void;
  onRunTask: (task: TaskDescriptor) => void;
  onShowOutput: () => void;
}

const extensionOf = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot).toLowerCase() : "";
};

export default function RunPanel({
  workspaceRoot,
  activeFile,
  toolchains,
  toolchainsLoading,
  runningLabel,
  onRefreshToolchains,
  onRunActiveFile,
  onBuildActiveFile,
  onCancel,
  onRunTask,
  onShowOutput,
}: RunPanelProps) {
  const [customTasks, setCustomTasks] = useState<TaskDescriptor[]>([]);
  const [customError, setCustomError] = useState("");
  const [loadingTasks, setLoadingTasks] = useState(false);
  const [showAllTools, setShowAllTools] = useState(false);

  useEffect(() => {
    let disposed = false;
    if (!workspaceRoot) {
      setCustomTasks([]);
      setCustomError("");
      return;
    }
    setLoadingTasks(true);
    void loadCustomTasks(workspaceRoot)
      .then(({ tasks, error }) => {
        if (disposed) return;
        setCustomTasks(tasks);
        setCustomError(error ?? "");
      })
      .finally(() => {
        if (!disposed) setLoadingTasks(false);
      });
    return () => {
      disposed = true;
    };
  }, [workspaceRoot]);

  const plan = useMemo(
    () => (activeFile ? planForFile(activeFile.path, toolchains) : null),
    [activeFile, toolchains]
  );

  const availableTools = toolchains.filter((tool) => tool.available);
  const visibleTools = showAllTools ? availableTools : availableTools.slice(0, 10);
  const missingTools = toolchains.length - availableTools.length;
  const busy = runningLabel !== null;

  return (
    <div className="sidebar-shell run-panel">
      <div className="sidebar-heading">
        <span>RUN AND DEBUG</span>
        <button
          type="button"
          className="run-refresh"
          title="Re-detect installed toolchains"
          aria-label="Re-detect installed toolchains"
          disabled={toolchainsLoading}
          onClick={onRefreshToolchains}
        >
          <RefreshCw size={14} className={toolchainsLoading ? "run-spinning" : ""} />
        </button>
      </div>

      {!workspaceRoot ? (
        <div className="sidebar-placeholder">Open a folder to build and run files.</div>
      ) : (
        <>
          {busy && (
            <div className="run-running" role="status">
              <span className="run-running-label" title={runningLabel ?? undefined}>
                {runningLabel}
              </span>
              <button type="button" className="run-button run-button-danger" onClick={onCancel}>
                <Square size={11} /> Stop
              </button>
            </div>
          )}

          <div className="run-section">
            <div className="run-section-title">ACTIVE FILE</div>
            {activeFile ? (
              <>
                <div className="run-file" title={activeFile.path}>
                  {activeFile.name}
                </div>
                {plan ? (
                  <>
                    <div className="run-meta">{plan.language}</div>
                    <div className="run-command" title={summarizeSteps(plan.buildSteps)}>
                      <span className="run-command-key">build</span>
                      {summarizeSteps(plan.buildSteps) || "not required"}
                    </div>
                    <div className="run-command" title={summarizeSteps(plan.runSteps)}>
                      <span className="run-command-key">run</span>
                      {summarizeSteps(plan.runSteps)}
                    </div>
                    <div className="run-actions">
                      <button
                        type="button"
                        className="run-button"
                        disabled={busy}
                        onClick={onRunActiveFile}
                      >
                        <Play size={12} /> Run
                      </button>
                      <button
                        type="button"
                        className="run-button run-button-secondary"
                        disabled={busy || !plan.buildSteps?.length}
                        title={
                          plan.buildSteps?.length
                            ? "Compile without running"
                            : "This language has no separate build step"
                        }
                        onClick={onBuildActiveFile}
                      >
                        <Hammer size={12} /> Build
                      </button>
                      <button
                        type="button"
                        className="run-button run-button-secondary"
                        onClick={onShowOutput}
                      >
                        <TerminalSquare size={12} /> Output
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="run-note">
                    No built-in runner for <code>{extensionOf(activeFile.name) || "this file"}</code>.
                    Add one in <code>.devpilot/tasks.json</code>.
                  </div>
                )}
              </>
            ) : (
              <div className="run-note">Open a file to see its build and run commands.</div>
            )}
          </div>

          <div className="run-section">
            <div className="run-section-title">TOOLCHAINS</div>
            {toolchainsLoading && toolchains.length === 0 ? (
              <div className="run-note" role="status">
                Detecting installed compilers and runtimes…
              </div>
            ) : (
              <>
                <div className="run-note">
                  {availableTools.length} detected
                  {missingTools > 0 ? ` · ${missingTools} not installed` : ""}
                </div>
                {visibleTools.map((tool) => (
                  <div className="run-tool" key={tool.id} title={tool.version ?? tool.command}>
                    <span className="run-tool-dot" />
                    <span className="run-tool-name">{tool.name}</span>
                    <span className="run-tool-version">{tool.version ?? tool.command}</span>
                  </div>
                ))}
                {availableTools.length > visibleTools.length && (
                  <button
                    type="button"
                    className="run-link"
                    onClick={() => setShowAllTools(true)}
                  >
                    Show all {availableTools.length}
                  </button>
                )}
                {showAllTools && availableTools.length > 10 && (
                  <button type="button" className="run-link" onClick={() => setShowAllTools(false)}>
                    Show less
                  </button>
                )}
              </>
            )}
          </div>

          <div className="run-section">
            <div className="run-section-title">CUSTOM TASKS</div>
            {customError ? (
              <div className="search-error" role="alert">{customError}</div>
            ) : loadingTasks ? (
              <div className="run-note">Loading .devpilot/tasks.json…</div>
            ) : customTasks.length === 0 ? (
              <div className="run-note">
                Add <code>.devpilot/tasks.json</code> to run any other language or tool.
                <pre className="run-snippet">{`{
  "tasks": [
    { "label": "Compile Zig", "command": "zig", "args": ["build-exe", "\${file}"] }
  ]
}`}</pre>
              </div>
            ) : (
              customTasks.map((task) => (
                <div className="run-task" key={task.label}>
                  <span className="run-task-label" title={summarizeSteps(task.runSteps)}>
                    {task.label}
                  </span>
                  <button
                    type="button"
                    className="run-button run-button-small"
                    disabled={busy}
                    onClick={() => onRunTask(task)}
                  >
                    <Play size={11} /> Run
                  </button>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}
