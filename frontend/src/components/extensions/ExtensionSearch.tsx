import { RefreshCw, Search, X } from "lucide-react";

interface ExtensionSearchProps {
  value: string;
  onChange: (value: string) => void;
  onRefresh: () => void;
  refreshing?: boolean;
  placeholder?: string;
}

export default function ExtensionSearch({
  value,
  onChange,
  onRefresh,
  refreshing = false,
  placeholder = "Search extensions",
}: ExtensionSearchProps) {
  return (
    <div className="ext-search-row">
      <div className="ext-search-box">
        <Search size={13} aria-hidden="true" />
        <input
          type="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          aria-label="Search extensions"
        />
        {value && (
          <button
            type="button"
            className="ext-search-clear"
            onClick={() => onChange("")}
            aria-label="Clear extension search"
          >
            <X size={12} />
          </button>
        )}
      </div>
      <button
        type="button"
        className="ext-refresh-button"
        onClick={onRefresh}
        title="Refresh extensions"
        aria-label="Refresh extensions"
        disabled={refreshing}
      >
        <RefreshCw size={13} className={refreshing ? "spin" : ""} />
      </button>
    </div>
  );
}
