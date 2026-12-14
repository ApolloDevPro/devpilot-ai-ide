import { useEffect, useState } from "react";
import { searchWorkspace, type SearchMatch } from "../services/workspace";
import { baseName } from "../utils/paths";
import FileIcon, { type FileIconTheme } from "./FileIcon";

interface SearchPanelProps {
  workspaceRoot: string | null;
  fileIconTheme: FileIconTheme;
  onOpenMatch: (match: SearchMatch) => void;
}

export default function SearchPanel({
  workspaceRoot,
  fileIconTheme,
  onOpenMatch,
}: SearchPanelProps) {
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [results, setResults] = useState<SearchMatch[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [hasSearched, setHasSearched] = useState(false);

  useEffect(() => {
    const trimmed = query.trim();
    if (!workspaceRoot || !trimmed) {
      setResults([]);
      setError("");
      setHasSearched(false);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError("");
    const timer = window.setTimeout(() => {
      searchWorkspace(trimmed, caseSensitive)
        .then((matches) => {
          if (cancelled) return;
          setResults(matches);
          setHasSearched(true);
        })
        .catch((reason) => {
          if (cancelled) return;
          setError(String(reason));
          setResults([]);
          setHasSearched(true);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, caseSensitive, workspaceRoot]);

  return (
    <div className="search-shell">
      <div className="sidebar-heading">SEARCH</div>
      <form className="search-form" onSubmit={(event) => event.preventDefault()}>
        <input
          className="search-input"
          type="text"
          placeholder="Search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Search the workspace"
          disabled={!workspaceRoot}
        />
        <label className="search-option">
          <input
            type="checkbox"
            checked={caseSensitive}
            onChange={(event) => setCaseSensitive(event.target.checked)}
          />
          Match case
        </label>
      </form>

      <div className="search-status" role="status" aria-live="polite">
        {!workspaceRoot
          ? "Open a folder to search."
          : loading
            ? "Searching…"
            : hasSearched
              ? error
                ? ""
                : `${results.length}${results.length === 500 ? "+" : ""} result${results.length === 1 ? "" : "s"}`
              : query.trim()
                ? ""
                : "Type to search the workspace."}
      </div>

      {error && (
        <div className="search-error" role="alert">
          {error}
        </div>
      )}

      <div className="search-results">
        {hasSearched && !loading && !error && results.length === 0 && (
          <div className="search-empty">No results found.</div>
        )}
        {results.map((match, index) => (
          <button
            key={`${match.path}:${match.line}:${match.column}:${index}`}
            type="button"
            className="search-result"
            title={`${match.path}:${match.line}:${match.column}`}
            onClick={() => onOpenMatch(match)}
          >
            <div className="search-result-head">
              <FileIcon name={baseName(match.path)} theme={fileIconTheme} size={14} />
              <span className="search-result-name">{baseName(match.path)}</span>
              <span className="search-result-location">
                {match.line}:{match.column}
              </span>
            </div>
            <div className="search-result-preview">{match.preview || "(blank line)"}</div>
          </button>
        ))}
      </div>
    </div>
  );
}
