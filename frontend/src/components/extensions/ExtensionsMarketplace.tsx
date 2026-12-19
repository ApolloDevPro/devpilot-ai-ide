import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2, Store } from "lucide-react";
import type {
  InstalledExtension,
  MarketplaceExtension,
} from "../../types/extensions";
import {
  MARKETPLACE_CATEGORIES,
  searchMarketplace,
} from "../../services/extensions/extensionMarketplace";
import ExtensionCard from "./ExtensionCard";

interface ExtensionsMarketplaceProps {
  query: string;
  category: string;
  onCategoryChange: (category: string) => void;
  installed: InstalledExtension[];
  busyKey: string | null;
  onSelect: (extension: MarketplaceExtension) => void;
  onInstall: (extension: MarketplaceExtension) => void;
}

export default function ExtensionsMarketplace({
  query,
  category,
  onCategoryChange,
  installed,
  busyKey,
  onSelect,
  onInstall,
}: ExtensionsMarketplaceProps) {
  const [items, setItems] = useState<MarketplaceExtension[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const requestId = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const current = ++requestId.current;
    const timer = window.setTimeout(
      async () => {
        setLoading(true);
        setError(null);
        try {
          const result = await searchMarketplace({
            query,
            categoryId: category,
            size: 30,
            signal: controller.signal,
          });
          if (current !== requestId.current) return;
          setItems(result.extensions);
          setTotal(result.totalSize);
        } catch (searchError) {
          if (controller.signal.aborted) return;
          if (current !== requestId.current) return;
          setError(
            searchError instanceof Error
              ? searchError.message
              : "Could not load marketplace extensions."
          );
          setItems([]);
        } finally {
          if (current === requestId.current) setLoading(false);
        }
      },
      query ? 280 : 0
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, category, reloadToken]);

  return (
    <div className="ext-view">
      <div className="ext-category-select">
        <select
          value={category}
          onChange={(event) => onCategoryChange(event.target.value)}
          aria-label="Extension category"
        >
          {MARKETPLACE_CATEGORIES.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </div>

      {loading && items.length === 0 ? (
        <div className="ext-empty">
          <Loader2 size={18} className="spin" />
          <span>Searching Open VSX…</span>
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
          <Store size={18} />
          <span>
            {query ? `No extensions found for “${query}”.` : "No extensions found."}
          </span>
        </div>
      ) : (
        <>
          <div className="ext-list-heading">
            <span>
              {total.toLocaleString()} extension{total === 1 ? "" : "s"} on Open VSX
            </span>
            {loading && <Loader2 size={12} className="spin" />}
          </div>
          <div className="ext-card-list">
            {items.map((extension) => {
              const installedRecord = installed.find((record) => record.id === extension.id);
              const busy = busyKey === `install:${extension.id}`;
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
                  busy={busy}
                  showStats
                  actionLabel={
                    installedRecord
                      ? installedRecord.manifest.version === extension.version
                        ? "Installed"
                        : "Update"
                      : "Install"
                  }
                  onAction={
                    installedRecord &&
                    installedRecord.manifest.version === extension.version
                      ? undefined
                      : () => onInstall(extension)
                  }
                  onSelect={() => onSelect(extension)}
                />
              );
            })}
          </div>
          {error && (
            <div className="ext-inline-error">
              <AlertTriangle size={12} /> {error}
            </div>
          )}
        </>
      )}
    </div>
  );
}
