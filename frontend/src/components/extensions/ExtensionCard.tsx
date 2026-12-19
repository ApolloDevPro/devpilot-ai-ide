import type { KeyboardEvent } from "react";
import {
  Blocks,
  CheckCircle2,
  Download,
  Settings,
  Trash2,
} from "lucide-react";

export interface ExtensionCardItem {
  id: string;
  displayName: string;
  publisher: string;
  description?: string;
  iconUrl?: string;
  version?: string;
  categories?: string[];
  downloadCount?: number;
  averageRating?: number;
  verified?: boolean;
}

interface ExtensionCardProps {
  item: ExtensionCardItem;
  installed?: boolean;
  installedVersion?: string;
  enabled?: boolean;
  busy?: boolean;
  showStats?: boolean;
  actionLabel?: string;
  onAction?: () => void;
  onSelect?: () => void;
  onToggle?: (enabled: boolean) => void;
  onUninstall?: () => void;
  onSettings?: () => void;
}

function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(value);
}

export default function ExtensionCard({
  item,
  installed = false,
  installedVersion,
  enabled = true,
  busy = false,
  showStats = false,
  actionLabel,
  onAction,
  onSelect,
  onToggle,
  onUninstall,
  onSettings,
}: ExtensionCardProps) {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect?.();
    }
  };

  return (
    <div
      className={`ext-card${installed && !enabled ? " disabled" : ""}`}
      role={onSelect ? "button" : undefined}
      tabIndex={onSelect ? 0 : undefined}
      onClick={onSelect}
      onKeyDown={onSelect ? handleKeyDown : undefined}
    >
      <div className="ext-card-top">
        <div className="ext-card-icon" aria-hidden="true">
          {item.iconUrl ? (
            <img src={item.iconUrl} alt="" loading="lazy" />
          ) : (
            <Blocks size={20} />
          )}
        </div>
        <div className="ext-card-title-row">
          <div className="ext-card-title">
            <span className="ext-card-name">{item.displayName}</span>
            {item.verified && (
              <CheckCircle2
                className="ext-verified"
                size={12}
                aria-label="Verified publisher"
              />
            )}
          </div>
          <span className="ext-card-publisher">
            {item.publisher}
            {item.version ? ` · v${item.version}` : ""}
          </span>
        </div>
        {installed && (
          <div className="ext-card-installed-actions" onClick={(event) => event.stopPropagation()}>
            {onToggle && (
              <label className="ext-switch" title={enabled ? "Disable extension" : "Enable extension"}>
                <input
                  type="checkbox"
                  checked={enabled}
                  disabled={busy}
                  onChange={(event) => onToggle(event.target.checked)}
                />
                <span className="ext-switch-track" />
              </label>
            )}
            {onSettings && (
              <button
                type="button"
                className="ext-icon-button"
                title="Extension settings"
                aria-label={`Settings for ${item.displayName}`}
                onClick={onSettings}
                disabled={busy}
              >
                <Settings size={13} />
              </button>
            )}
            {onUninstall && (
              <button
                type="button"
                className="ext-icon-button danger"
                title="Uninstall extension"
                aria-label={`Uninstall ${item.displayName}`}
                onClick={onUninstall}
                disabled={busy}
              >
                <Trash2 size={13} />
              </button>
            )}
          </div>
        )}
      </div>
      {item.description && <p className="ext-card-description">{item.description}</p>}
      <div className="ext-card-footer">
        <div className="ext-card-meta">
          {installedVersion && installed && (
            <span className="ext-pill installed">Installed v{installedVersion}</span>
          )}
          {!installed && item.categories?.[0] && (
            <span className="ext-pill">{item.categories[0]}</span>
          )}
          {showStats && typeof item.downloadCount === "number" && (
            <span className="ext-stat">
              <Download size={10} /> {compactNumber(item.downloadCount)}
            </span>
          )}
          {showStats && typeof item.averageRating === "number" && item.averageRating > 0 && (
            <span className="ext-stat">★ {item.averageRating.toFixed(1)}</span>
          )}
        </div>
        {onAction && actionLabel && (
          <button
            type="button"
            className={`ext-action-button${installed ? " installed" : ""}`}
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation();
              onAction();
            }}
          >
            {busy ? "Working…" : actionLabel}
          </button>
        )}
      </div>
    </div>
  );
}
