import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import type {
  ExtensionUpdateInfo,
  InstalledExtension,
} from "../../types/extensions";
import { checkForUpdates } from "../../services/extensions/extensionUpdater";

interface ExtensionsUpdatesProps {
  installed: InstalledExtension[];
  busyId: string | null;
  onUpdate: (update: ExtensionUpdateInfo) => void;
  onSelect?: (extension: InstalledExtension) => void;
  onCountChange?: (count: number) => void;
}

export default function ExtensionsUpdates({
  installed,
  busyId,
  onUpdate,
  onSelect,
  onCountChange,
}: ExtensionsUpdatesProps) {
  const [updates, setUpdates] = useState<ExtensionUpdateInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    checkForUpdates(installed, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setUpdates(result);
        onCountChange?.(result.length);
      })
      .catch((updateError) => {
        if (controller.signal.aborted) return;
        setError(
          updateError instanceof Error
            ? updateError.message
            : "Could not check for extension updates."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [installed, reloadToken, onCountChange]);

  return (
    <div className="ext-view">
      <div className="ext-list-heading">
        <span>
          {loading
            ? "Checking Open VSX for updates…"
            : updates.length > 0
              ? `${updates.length} update${updates.length === 1 ? "" : "s"} available`
              : "Installed extensions are up to date"}
        </span>
        <button
          type="button"
          className="ext-link-button"
          onClick={() => setReloadToken((value) => value + 1)}
          disabled={loading}
        >
          <RefreshCw size={11} className={loading ? "spin" : ""} /> Check
        </button>
      </div>
      {loading && updates.length === 0 ? (
        <div className="ext-empty">
          <Loader2 size={18} className="spin" />
          <span>Checking for updates…</span>
        </div>
      ) : error ? (
        <div className="ext-empty error">
          <AlertTriangle size={18} />
          <span>{error}</span>
        </div>
      ) : updates.length === 0 ? (
        <div className="ext-empty">
          <CheckCircle2 size={20} />
          <span>No updates available.</span>
        </div>
      ) : (
        <div className="ext-update-list">
          {updates.map((update) => (
            <div
              key={update.extension.id}
              className="ext-update-row"
              role="button"
              tabIndex={0}
              onClick={() => onSelect?.(update.extension)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect?.(update.extension);
                }
              }}
            >
              <div className="ext-update-info">
                <span className="ext-update-name">
                  {update.extension.manifest.displayName ||
                    update.extension.manifest.name}
                </span>
                <span className="ext-update-version">
                  {update.currentVersion} → {update.latestVersion}
                </span>
              </div>
              <button
                type="button"
                className="ext-action-button"
                disabled={busyId === update.extension.id}
                onClick={(event) => {
                  event.stopPropagation();
                  onUpdate(update);
                }}
              >
                {busyId === update.extension.id ? "Updating…" : "Update"}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
