import { Blocks, Loader2 } from "lucide-react";
import type { InstalledExtension } from "../../types/extensions";
import ExtensionCard from "./ExtensionCard";

interface ExtensionsInstalledProps {
  installed: InstalledExtension[];
  loading: boolean;
  busyId: string | null;
  onSelect: (extension: InstalledExtension) => void;
  onToggle: (extension: InstalledExtension, enabled: boolean) => void;
  onUninstall: (extension: InstalledExtension) => void;
  onSettings: (extension: InstalledExtension) => void;
  onBrowse: () => void;
}

export default function ExtensionsInstalled({
  installed,
  loading,
  busyId,
  onSelect,
  onToggle,
  onUninstall,
  onSettings,
  onBrowse,
}: ExtensionsInstalledProps) {
  if (loading && installed.length === 0) {
    return (
      <div className="ext-empty">
        <Loader2 size={18} className="spin" />
        <span>Loading installed extensions…</span>
      </div>
    );
  }
  if (installed.length === 0) {
    return (
      <div className="ext-empty">
        <Blocks size={20} />
        <span>No extensions installed yet.</span>
        <button type="button" className="ext-link-button" onClick={onBrowse}>
          Browse Marketplace
        </button>
      </div>
    );
  }
  return (
    <div className="ext-view">
      <div className="ext-list-heading">
        <span>
          {installed.length} installed · {installed.filter((item) => item.enabled).length} enabled
        </span>
      </div>
      <div className="ext-card-list">
        {installed.map((extension) => (
          <ExtensionCard
            key={extension.id}
            item={{
              id: extension.id,
              displayName: extension.manifest.displayName || extension.manifest.name,
              publisher: extension.manifest.publisher,
              description: extension.manifest.description,
              version: extension.manifest.version,
              categories: extension.manifest.categories,
            }}
            installed
            installedVersion={extension.manifest.version}
            enabled={extension.enabled}
            busy={busyId === extension.id}
            onSelect={() => onSelect(extension)}
            onToggle={(enabled) => onToggle(extension, enabled)}
            onSettings={() => onSettings(extension)}
            onUninstall={() => onUninstall(extension)}
          />
        ))}
      </div>
    </div>
  );
}
