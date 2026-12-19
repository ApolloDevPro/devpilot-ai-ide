import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Download,
  RefreshCw,
  Store,
  Upload,
  X,
} from "lucide-react";
import type {
  ExtensionEditorTarget,
  ExtensionUpdateInfo,
  InstalledExtension,
  MarketplaceExtension,
  PendingInstall,
} from "../../types/extensions";
import type { WorkspaceFile } from "../../types";
import {
  bootstrapExtensions,
  discardPendingInstall,
  installPendingExtension,
  prepareMarketplaceExtension,
  prepareMarketplaceUpdate,
  prepareVsixFile,
  refreshExtensions,
  rollbackInstalledExtension,
  toggleExtensionEnabled,
  uninstallExtension,
} from "../../services/extensions/extensionManager";
import ExtensionSearch from "./ExtensionSearch";
import ExtensionsMarketplace from "./ExtensionsMarketplace";
import ExtensionsInstalled from "./ExtensionsInstalled";
import ExtensionsRecommended from "./ExtensionsRecommended";
import ExtensionsUpdates from "./ExtensionsUpdates";
import ExtensionPermissionDialog from "./ExtensionPermissionDialog";

export type ExtensionsTab = "marketplace" | "installed" | "recommended" | "updates";

interface ExtensionsSidebarProps {
  workspaceRoot: string | null;
  tree: WorkspaceFile[];
  onOpenExtension: (target: ExtensionEditorTarget) => void;
}

function collectFileNames(nodes: WorkspaceFile[], result: string[] = []): string[] {
  for (const node of nodes) {
    if (node.isDirectory) {
      if (node.children?.length) collectFileNames(node.children, result);
    } else {
      result.push(node.name);
    }
    if (result.length >= 400) break;
  }
  return result;
}

function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return fallback;
}

function notifyExtensionsChanged(): void {
  window.dispatchEvent(new CustomEvent("devpilot:extensions-changed"));
}

export default function ExtensionsSidebar({
  workspaceRoot,
  tree,
  onOpenExtension,
}: ExtensionsSidebarProps) {
  const [tab, setTab] = useState<ExtensionsTab>("marketplace");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [installed, setInstalled] = useState<InstalledExtension[]>([]);
  const [loadingInstalled, setLoadingInstalled] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingInstall | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [updateCount, setUpdateCount] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fileNames = useMemo(() => collectFileNames(tree), [tree]);

  useEffect(() => {
    let cancelled = false;
    setLoadingInstalled(true);
    bootstrapExtensions()
      .then((list) => {
        if (cancelled) return;
        setInstalled(list);
      })
      .catch((loadError) => {
        if (cancelled) return;
        setError(
          errorText(
            loadError,
            "Could not load the extension registry. Extensions require the desktop app."
          )
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingInstalled(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken, workspaceRoot]);

  const refreshInstalled = useCallback(async () => {
    try {
      const list = await refreshExtensions();
      setInstalled(list);
      return list;
    } catch (refreshError) {
      setError(errorText(refreshError, "Could not refresh installed extensions."));
      return null;
    }
  }, []);

  useEffect(() => {
    const sync = () => {
      void refreshInstalled();
    };
    window.addEventListener("devpilot:extensions-changed", sync);
    return () => window.removeEventListener("devpilot:extensions-changed", sync);
  }, [refreshInstalled]);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    setError(null);
    setReloadToken((value) => value + 1);
    window.setTimeout(() => setRefreshing(false), 500);
  }, []);

  const requestMarketplaceInstall = useCallback(
    async (extension: MarketplaceExtension, version?: string) => {
      setError(null);
      setNotice(null);
      setBusyKey(`install:${extension.id}`);
      try {
        const prepared = await prepareMarketplaceExtension(extension, version);
        setPending(prepared);
      } catch (installError) {
        setError(errorText(installError, "Could not download the extension package."));
      } finally {
        setBusyKey(null);
      }
    },
    []
  );

  const requestUpdate = useCallback(async (update: ExtensionUpdateInfo) => {
    setError(null);
    setNotice(null);
    setBusyKey(update.extension.id);
    try {
      const prepared = await prepareMarketplaceUpdate(update);
      setPending(prepared);
    } catch (updateError) {
      setError(errorText(updateError, "Could not download the extension update."));
    } finally {
      setBusyKey(null);
    }
  }, []);

  const handleLocalFile = useCallback(async (file: File) => {
    setError(null);
    setNotice(null);
    setBusyKey("local-vsix");
    try {
      const prepared = await prepareVsixFile(file);
      setPending(prepared);
    } catch (fileError) {
      setError(errorText(fileError, "Could not read the selected VSIX package."));
    } finally {
      setBusyKey(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }, []);

  const confirmPending = useCallback(
    async (grantedPermissions: string[]) => {
      if (!pending) return;
      setError(null);
      setNotice(null);
      setConfirming(true);
      const busy = pending.existing
        ? pending.existing.id
        : `install:${pending.marketplace?.id ?? pending.manifest.name}`;
      setBusyKey(busy);
      try {
        const record = await installPendingExtension(pending, grantedPermissions);
        await refreshInstalled();
        notifyExtensionsChanged();
        setPending(null);
        setNotice(
          `${pending.existing ? "Updated" : "Installed"} ${
            record.manifest.displayName || record.manifest.name
          } v${record.manifest.version}.`
        );
      } catch (installError) {
        setError(errorText(installError, "Extension installation failed."));
      } finally {
        setConfirming(false);
        setBusyKey(null);
      }
    },
    [pending, refreshInstalled]
  );

  const cancelPending = useCallback(() => {
    if (confirming) return;
    const current = pending;
    setPending(null);
    if (current) void discardPendingInstall(current);
  }, [pending, confirming]);

  const handleToggle = useCallback(
    async (extension: InstalledExtension, enabled: boolean) => {
      setError(null);
      setNotice(null);
      setBusyKey(extension.id);
      try {
        const list = await toggleExtensionEnabled(extension.id, enabled);
        setInstalled(list);
        notifyExtensionsChanged();
        setNotice(
          `${extension.manifest.displayName || extension.manifest.name} ${
            enabled ? "enabled" : "disabled"
          }.`
        );
      } catch (toggleError) {
        setError(errorText(toggleError, "Could not update extension state."));
      } finally {
        setBusyKey(null);
      }
    },
    []
  );

  const handleUninstall = useCallback(
    async (extension: InstalledExtension) => {
      const displayName = extension.manifest.displayName || extension.manifest.name;
      if (
        !window.confirm(
          `Uninstall ${displayName}? Its files, settings, permissions and logs will be removed.`
        )
      ) {
        return;
      }
      setError(null);
      setNotice(null);
      setBusyKey(extension.id);
      try {
        const list = await uninstallExtension(extension.id);
        setInstalled(list);
        notifyExtensionsChanged();
        setNotice(`Uninstalled ${displayName}.`);
      } catch (uninstallError) {
        setError(errorText(uninstallError, "Could not uninstall the extension."));
      } finally {
        setBusyKey(null);
      }
    },
    []
  );

  const handleRollback = useCallback(
    async (extension: InstalledExtension, version: string) => {
      if (!window.confirm(`Roll back ${extension.manifest.name} to v${version}?`)) {
        return;
      }
      setError(null);
      setNotice(null);
      setBusyKey(extension.id);
      try {
        const list = await rollbackInstalledExtension(extension.id, version);
        setInstalled(list);
        notifyExtensionsChanged();
        setNotice(`Rolled back ${extension.manifest.name} to v${version}.`);
      } catch (rollbackError) {
        setError(errorText(rollbackError, "Could not roll back the extension."));
      } finally {
        setBusyKey(null);
      }
    },
    []
  );

  return (
    <div className="sidebar-shell extensions-sidebar">
      <div className="sidebar-heading ext-heading">
        <span>EXTENSIONS</span>
        <span className="ext-heading-count" title="Installed extensions">
          {installed.length}
        </span>
        <button
          type="button"
          className="ext-heading-button"
          title="Install from VSIX…"
          aria-label="Install extension from VSIX file"
          onClick={() => fileInputRef.current?.click()}
          disabled={busyKey !== null}
        >
          {busyKey === "local-vsix" ? (
            <RefreshCw size={12} className="spin" />
          ) : (
            <Upload size={12} />
          )}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".vsix,.zip,application/zip,application/octet-stream"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void handleLocalFile(file);
          }}
        />
      </div>

      <ExtensionSearch
        value={query}
        onChange={setQuery}
        onRefresh={handleRefresh}
        refreshing={refreshing || loadingInstalled}
      />

      <div className="ext-main-tabs" role="tablist" aria-label="Extensions views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "marketplace"}
          className={tab === "marketplace" ? "active" : ""}
          onClick={() => setTab("marketplace")}
        >
          <Store size={11} /> Marketplace
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "installed"}
          className={tab === "installed" ? "active" : ""}
          onClick={() => setTab("installed")}
        >
          <Download size={11} /> Installed
          {installed.length > 0 && (
            <span className="ext-tab-count">{installed.length}</span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "recommended"}
          className={tab === "recommended" ? "active" : ""}
          onClick={() => setTab("recommended")}
        >
          <Compass size={11} /> Recommended
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "updates"}
          className={tab === "updates" ? "active" : ""}
          onClick={() => setTab("updates")}
        >
          <RefreshCw size={11} /> Updates
          {updateCount > 0 && <span className="ext-tab-count">{updateCount}</span>}
        </button>
      </div>

      {error && (
        <div className="ext-banner error">
          <AlertTriangle size={12} />
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss">
            <X size={11} />
          </button>
        </div>
      )}
      {notice && (
        <div className="ext-banner success">
          <CheckCircle2 size={12} />
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss">
            <X size={11} />
          </button>
        </div>
      )}

      <div className="ext-sidebar-content">
        {tab === "marketplace" && (
          <ExtensionsMarketplace
            query={query}
            category={category}
            onCategoryChange={setCategory}
            installed={installed}
            busyKey={busyKey}
            onSelect={(extension) =>
              onOpenExtension({
                mode: "marketplace",
                extension,
                key: Date.now(),
              })
            }
            onInstall={(extension) => void requestMarketplaceInstall(extension)}
          />
        )}
        {tab === "installed" && (
          <ExtensionsInstalled
            installed={installed}
            loading={loadingInstalled}
            busyId={busyKey}
            onSelect={(extension) =>
              onOpenExtension({
                mode: "installed",
                id: extension.id,
                key: Date.now(),
              })
            }
            onToggle={(extension, enabled) => void handleToggle(extension, enabled)}
            onUninstall={(extension) => void handleUninstall(extension)}
            onSettings={(extension) =>
              onOpenExtension({
                mode: "installed",
                id: extension.id,
                tab: "settings",
                key: Date.now(),
              })
            }
            onBrowse={() => setTab("marketplace")}
          />
        )}
        {tab === "recommended" && (
          <ExtensionsRecommended
            fileNames={fileNames}
            installed={installed}
            busyKey={busyKey}
            onSelect={(extension) =>
              onOpenExtension({
                mode: "marketplace",
                extension,
                key: Date.now(),
              })
            }
            onInstall={(extension) => void requestMarketplaceInstall(extension)}
          />
        )}
        {tab === "updates" && (
          <ExtensionsUpdates
            installed={installed}
            busyId={busyKey}
            onUpdate={(update) => void requestUpdate(update)}
            onSelect={(extension) =>
              onOpenExtension({
                mode: "installed",
                id: extension.id,
                key: Date.now(),
              })
            }
            onCountChange={setUpdateCount}
          />
        )}
      </div>

      {pending && (
        <ExtensionPermissionDialog
          pending={pending}
          onCancel={cancelPending}
          onConfirm={(granted) => void confirmPending(granted)}
        />
      )}
    </div>
  );
}
