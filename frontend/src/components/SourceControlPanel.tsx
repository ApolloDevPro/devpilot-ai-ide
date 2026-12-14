import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { getGitStatus, type GitWorkspaceStatus } from "../services/workspace";

interface SourceControlPanelProps {
  workspaceRoot: string | null;
}

export default function SourceControlPanel({ workspaceRoot }: SourceControlPanelProps) {
  const [status, setStatus] = useState<GitWorkspaceStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    if (!workspaceRoot) return;
    setLoading(true);
    setError("");
    try {
      setStatus(await getGitStatus());
    } catch (reason) {
      setStatus(null);
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoading(false);
    }
  }, [workspaceRoot]);

  useEffect(() => {
    setStatus(null);
    setError("");
    void refresh();
  }, [refresh]);

  return (
    <div className="source-control-shell">
      <div className="sidebar-heading">
        <span>SOURCE CONTROL</span>
        <button
          type="button"
          className="source-control-refresh"
          title="Refresh source control"
          aria-label="Refresh source control"
          disabled={!workspaceRoot || loading}
          onClick={() => void refresh()}
        >
          <RefreshCw size={14} className={loading ? "source-control-spinning" : ""} />
        </button>
      </div>
      {!workspaceRoot ? (
        <div className="sidebar-placeholder">Open a folder to view source control.</div>
      ) : error ? (
        <div className="search-error" role="alert">{error}</div>
      ) : loading && !status ? (
        <div className="sidebar-placeholder" role="status">Checking Git status…</div>
      ) : status ? (
        <>
          <div className="source-control-branch" title={status.branch}>
            {status.branch}
          </div>
          <div className="source-control-section">CHANGES ({status.files.length})</div>
          {status.files.length === 0 ? (
            <div className="sidebar-placeholder">No changes detected.</div>
          ) : (
            <div className="source-control-files">
              {status.files.map((file, index) => (
                <div
                  className="source-control-file"
                  key={`${file.path}:${index}`}
                  title={`${file.status.trim() || "Changed"} ${file.path}`}
                >
                  <span className="source-control-file-status">{file.status || "??"}</span>
                  <span className="source-control-file-path">{file.path}</span>
                </div>
              ))}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
