import { useEffect, useState } from "react";
import { AlertTriangle, Lightbulb, Loader2 } from "lucide-react";
import type {
  InstalledExtension,
  MarketplaceExtension,
} from "../../types/extensions";
import { getRecommendedExtensions } from "../../services/extensions/extensionMarketplace";
import ExtensionCard from "./ExtensionCard";

interface ExtensionsRecommendedProps {
  fileNames: string[];
  installed: InstalledExtension[];
  busyKey: string | null;
  onSelect: (extension: MarketplaceExtension) => void;
  onInstall: (extension: MarketplaceExtension) => void;
}

export default function ExtensionsRecommended({
  fileNames,
  installed,
  busyKey,
  onSelect,
  onInstall,
}: ExtensionsRecommendedProps) {
  const [items, setItems] = useState<MarketplaceExtension[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    getRecommendedExtensions(fileNames, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setItems(result);
      })
      .catch((recommendError) => {
        if (controller.signal.aborted) return;
        setError(
          recommendError instanceof Error
            ? recommendError.message
            : "Could not load recommendations."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [fileNames, reloadToken]);

  return (
    <div className="ext-view">
      <div className="ext-recommend-note">
        <Lightbulb size={13} />
        <span>
          Suggested from Open VSX based on the files in your workspace.
        </span>
      </div>
      {loading && items.length === 0 ? (
        <div className="ext-empty">
          <Loader2 size={18} className="spin" />
          <span>Finding recommended extensions…</span>
        </div>
      ) : error ? (
        <div className="ext-empty error">
          <AlertTriangle size={18} />
          <span>{error}</span>
          <button
            type="button"
            className="ext-link-button"
            onClick={() => setReloadToken((value) => value + 1)}
          >
            Try again
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="ext-empty">
          <span>No recommendations available right now.</span>
        </div>
      ) : (
        <div className="ext-card-list">
          {items.map((extension) => {
            const installedRecord = installed.find((record) => record.id === extension.id);
            return (
              <ExtensionCard
                key={`${extension.id}@${extension.version}`}
                item={{
                  id: extension.id,
                  displayName: extension.displayName,
                  publisher: extension.publisher,
                  description: extension.description,
                  iconUrl: extension.iconUrl,
                  version: extension.version,
                  categories: extension.categories,
                  downloadCount: extension.downloadCount,
                  averageRating: extension.averageRating,
                  verified: extension.verified,
                }}
                installed={Boolean(installedRecord)}
                installedVersion={installedRecord?.manifest.version}
                busy={busyKey === `install:${extension.id}`}
                showStats
                actionLabel={installedRecord ? "Installed" : "Install"}
                onAction={
                  installedRecord ? undefined : () => onInstall(extension)
                }
                onSelect={() => onSelect(extension)}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
