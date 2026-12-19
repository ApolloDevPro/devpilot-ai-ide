import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Blocks,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RotateCcw,
  Settings,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import type {
  ExtensionEditorTarget,
  InstalledExtension,
  MarketplaceExtension,
  MarketplaceExtensionDetail,
  PendingInstall,
} from "../../types/extensions";
import {
  discardPendingInstall,
  installPendingExtension,
  prepareMarketplaceExtension,
  refreshExtensions,
  rollbackInstalledExtension,
  toggleExtensionEnabled,
  uninstallExtension,
} from "../../services/extensions/extensionManager";
import {
  compareVersionStrings,
  getMarketplaceExtension,
} from "../../services/extensions/extensionMarketplace";
import {
  permissionDescriptor,
  requestedPermissions,
} from "../../services/extensions/extensionPermissions";
import {
  dependencyStatuses,
  manifestFeatureList,
} from "../../services/extensions/extensionValidator";
import ExtensionPermissionDialog from "./ExtensionPermissionDialog";
import ExtensionInstalledPreview from "./ExtensionInstalledPreview";
import ExtensionSettings from "./ExtensionSettings";
import { ExtensionLogs } from "./ExtensionDetails";

interface ExtensionEditorPageProps {
  target: ExtensionEditorTarget;
  onClose: () => void;
}

function messageFrom(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return fallback;
}

function formatDate(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return "";
  }
}

export default function ExtensionEditorPage({
  target,
  onClose,
}: ExtensionEditorPageProps) {
  const [installed, setInstalled] = useState<InstalledExtension[]>([]);
  const [loadingInstalled, setLoadingInstalled] = useState(true);
  const [detail, setDetail] = useState<MarketplaceExtensionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [selectedVersion, setSelectedVersion] = useState("");
  const [tab, setTab] = useState<"overview" | "settings" | "logs">(
    target.tab ?? "overview"
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingInstall | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const notifyChanged = useCallback(() => {
    window.dispatchEvent(new CustomEvent("devpilot:extensions-changed"));
  }, []);

  const loadInstalled = useCallback(async () => {
    try {
      const list = await refreshExtensions();
      setInstalled(list);
      return list;
    } catch (loadError) {
      setError(
        messageFrom(
          loadError,
          "Could not load installed extensions. Extensions require the desktop app."
        )
      );
      return [];
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoadingInstalled(true);
    setError(null);
    setNotice(null);
    setProgress(null);
    setPending(null);
    setDetail(null);
    setDetailError(null);
    setTab(target.tab ?? "overview");
    setSelectedVersion(
      target.mode === "marketplace" ? target.extension.version : ""
    );
    refreshExtensions()
      .then((list) => {
        if (!cancelled) setInstalled(list);
      })
      .catch((loadError) => {
        if (!cancelled) {
          setError(
            messageFrom(
              loadError,
              "Could not load installed extensions. Extensions require the desktop app."
            )
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingInstalled(false);
      });
    return () => {
      cancelled = true;
    };
  }, [target.key, target.tab, target.mode, target.mode === "marketplace" ? target.extension : null]);

  useEffect(() => {
    const reload = () => {
      void loadInstalled();
    };
    window.addEventListener("devpilot:extensions-changed", reload);
    return () => window.removeEventListener("devpilot:extensions-changed", reload);
  }, [loadInstalled]);

  const installedRecord =
    target.mode === "installed"
      ? installed.find((item) => item.id === target.id)
      : installed.find(
          (item) =>
            item.id ===
            `${target.extension.namespace}.${target.extension.name}`.toLowerCase()
        );

  const namespace =
    target.mode === "marketplace"
      ? target.extension.namespace
      : installedRecord?.namespace || installedRecord?.manifest.publisher || "";
  const name =
    target.mode === "marketplace"
      ? target.extension.name
      : installedRecord?.manifest.name || "";

  useEffect(() => {
    if (!namespace || !name) return;
    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError(null);
    getMarketplaceExtension(namespace, name, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setDetail(result);
        setSelectedVersion((current) =>
          current && result.versions.some((item) => item.version === current)
            ? current
            : result.latestVersion
        );
      })
      .catch((fetchError) => {
        if (controller.signal.aborted) return;
        if (fetchError instanceof DOMException && fetchError.name === "AbortError") return;
        setDetailError(
          messageFrom(fetchError, "Could not load extension marketplace details.")
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [namespace, name]);

  const manifest = installedRecord?.manifest;
  const displayName =
    manifest?.displayName ||
    manifest?.name ||
    detail?.displayName ||
    (target.mode === "marketplace" ? target.extension.displayName : name);
  const publisher =
    manifest?.publisher ||
    detail?.publisher ||
    (target.mode === "marketplace" ? target.extension.publisher : namespace);
  const description =
    manifest?.description ||
    detail?.description ||
    (target.mode === "marketplace" ? target.extension.description : "") ||
    "No description provided.";
  const iconUrl =
    detail?.iconUrl ||
    (target.mode === "marketplace" ? target.extension.iconUrl : undefined) ||
    installedRecord?.manifest.icon ||
    undefined;
  const requested = manifest ? requestedPermissions(manifest) : [];
  const dependencies = installedRecord
    ? dependencyStatuses(installedRecord, installed)
    : [];
  const features = manifest ? manifestFeatureList(manifest) : [];

  const marketplaceCandidate = useMemo<MarketplaceExtension | undefined>(() => {
    if (target.mode === "marketplace") {
      return {
        ...target.extension,
        ...(detail ?? {}),
        version: selectedVersion || target.extension.version,
      };
    }
    if (!detail) return undefined;
    return {
      ...detail,
      version: selectedVersion || detail.latestVersion,
    };
  }, [target, detail, selectedVersion]);

  const installedVersion = installedRecord?.manifest.version;
  const targetVersion =
    selectedVersion || detail?.latestVersion || marketplaceCandidate?.version || "";
  const hasUpdate =
    Boolean(installedVersion && targetVersion) &&
    compareVersionStrings(targetVersion, installedVersion ?? "0.0.0") > 0;
  const isInstalledSameVersion =
    Boolean(installedVersion && targetVersion) && installedVersion === targetVersion;
  const operationBusy = busy !== null;
  const installLabel = (() => {
    if (busy === "prepare") return "Downloading…";
    if (busy === "install") return "Installing…";
    if (isInstalledSameVersion) return "Installed";
    if (installedRecord) {
      if (hasUpdate) return `Update to v${targetVersion}`;
      if (
        installedVersion &&
        targetVersion &&
        compareVersionStrings(targetVersion, installedVersion) < 0
      ) {
        return `Install v${targetVersion}`;
      }
      return "Reinstall";
    }
    return targetVersion ? `Install v${targetVersion}` : "Install";
  })();

  const completeInstall = async (prepared: PendingInstall, granted: string[]) => {
    setError(null);
    setNotice(null);
    setConfirming(true);
    setBusy("install");
    setProgress("Installing extension files and updating registry…");
    try {
      const record = await installPendingExtension(prepared, granted);
      await loadInstalled();
      notifyChanged();
      setPending(null);
      setProgress(null);
      setNotice(
        `${prepared.existing ? "Updated" : "Installed"} ${
          record.manifest.displayName || record.manifest.name
        } v${record.manifest.version}.`
      );
      setSelectedVersion(record.manifest.version);
    } catch (installError) {
      setProgress(null);
      setError(messageFrom(installError, "Extension installation failed."));
    } finally {
      setConfirming(false);
      setBusy(null);
    }
  };

  const handleInstall = async () => {
    if (!marketplaceCandidate || operationBusy) return;
    setError(null);
    setNotice(null);
    setBusy("prepare");
    setProgress("Downloading extension package from Open VSX…");
    try {
      const prepared = await prepareMarketplaceExtension(
        marketplaceCandidate,
        selectedVersion || marketplaceCandidate.version
      );
      setProgress("Package downloaded. Checking manifest and permissions…");
      if (requestedPermissions(prepared.manifest).length === 0) {
        await completeInstall(prepared, []);
      } else {
        setBusy(null);
        setProgress("Review the requested permissions to continue.");
        setPending(prepared);
      }
    } catch (installError) {
      setProgress(null);
      setBusy(null);
      setError(messageFrom(installError, "Could not download the extension package."));
    }
  };

  const cancelPending = () => {
    if (confirming) return;
    const current = pending;
    setPending(null);
    setProgress(null);
    if (current) void discardPendingInstall(current);
  };

  const handleToggle = async (enabled: boolean) => {
    if (!installedRecord || operationBusy) return;
    setError(null);
    setNotice(null);
    setBusy("toggle");
    try {
      const list = await toggleExtensionEnabled(installedRecord.id, enabled);
      setInstalled(list);
      notifyChanged();
      setNotice(
        `${installedRecord.manifest.displayName || installedRecord.manifest.name} ${
          enabled ? "enabled" : "disabled"
        }.`
      );
    } catch (toggleError) {
      setError(messageFrom(toggleError, "Could not update extension state."));
    } finally {
      setBusy(null);
    }
  };

  const handleUninstall = async () => {
    if (!installedRecord || operationBusy) return;
    const label = installedRecord.manifest.displayName || installedRecord.manifest.name;
    if (
      !window.confirm(
        `Uninstall ${label}? Its files, settings, permissions and logs will be removed.`
      )
    ) {
      return;
    }
    setError(null);
    setNotice(null);
    setBusy("uninstall");
    try {
      const list = await uninstallExtension(installedRecord.id);
      setInstalled(list);
      notifyChanged();
      if (target.mode === "installed" && target.id === installedRecord.id) {
        onClose();
      } else {
        setNotice(`Uninstalled ${label}.`);
      }
    } catch (uninstallError) {
      setError(messageFrom(uninstallError, "Could not uninstall the extension."));
    } finally {
      setBusy(null);
    }
  };

  const handleRollback = async (version: string) => {
    if (!installedRecord || operationBusy) return;
    if (!window.confirm(`Roll back ${installedRecord.manifest.name} to v${version}?`)) {
      return;
    }
    setError(null);
    setNotice(null);
    setBusy("rollback");
    try {
      const list = await rollbackInstalledExtension(installedRecord.id, version);
      setInstalled(list);
      notifyChanged();
      setNotice(`Rolled back ${installedRecord.manifest.name} to v${version}.`);
    } catch (rollbackError) {
      setError(messageFrom(rollbackError, "Could not roll back the extension."));
    } finally {
      setBusy(null);
    }
  };

  if (loadingInstalled && target.mode === "installed" && !installedRecord) {
    return (
      <div className="ext-editor-page">
        <div className="ext-editor-tabbar">
          <div className="ext-editor-tab active">
            <Blocks size={13} />
            <span>Extension</span>
            <button type="button" onClick={onClose} aria-label="Close extension page">
              <X size={12} />
            </button>
          </div>
        </div>
        <div className="ext-editor-loading">
          <Loader2 size={20} className="spin" />
          <span>Loading extension…</span>
        </div>
      </div>
    );
  }

  if (target.mode === "installed" && !installedRecord) {
    return (
      <div className="ext-editor-page">
        <div className="ext-editor-tabbar">
          <div className="ext-editor-tab active">
            <Blocks size={13} />
            <span>Extension</span>
            <button type="button" onClick={onClose} aria-label="Close extension page">
              <X size={12} />
            </button>
          </div>
        </div>
        <div className="ext-editor-loading">
          <AlertTriangle size={20} />
          <span>The extension is not installed.</span>
          <button type="button" className="ext-secondary-button" onClick={onClose}>
            Back to editor
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="ext-editor-page">
      <div className="ext-editor-tabbar">
        <div className="ext-editor-tab active">
          <Blocks size={13} />
          <span>Extension: {displayName}</span>
          <button type="button" onClick={onClose} aria-label="Close extension page">
            <X size={12} />
          </button>
        </div>
      </div>

      <div className="ext-editor-scroll">
        <div className="ext-editor-container">
          <div className="ext-editor-hero">
            <div className="ext-editor-icon" aria-hidden="true">
              {iconUrl ? <img src={iconUrl} alt="" /> : <Blocks size={36} />}
            </div>
            <div className="ext-editor-title">
              <h1>
                {displayName}
                {(detail?.verified || manifest) && (
                  <CheckCircle2
                    size={16}
                    className="ext-verified"
                    aria-label="Verified extension"
                  />
                )}
              </h1>
              <div className="ext-editor-subtitle">
                {publisher} · v{targetVersion || installedVersion || "—"}
                {detail?.downloadCount ? ` · ${detail.downloadCount.toLocaleString()} installs` : ""}
              </div>
              <p className="ext-editor-description">{description}</p>
              <div className="ext-tag-row">
                {(detail?.categories ?? manifest?.categories ?? []).slice(0, 8).map((category) => (
                  <span key={category} className="ext-pill">
                    {category}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {error && (
            <div className="ext-editor-banner error">
              <AlertTriangle size={15} />
              <span>{error}</span>
              <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
                <X size={13} />
              </button>
            </div>
          )}
          {notice && (
            <div className="ext-editor-banner success">
              <CheckCircle2 size={15} />
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss message">
                <X size={13} />
              </button>
            </div>
          )}
          {progress && (
            <div className="ext-editor-banner progress" role="status" aria-live="polite">
              {operationBusy && <Loader2 size={15} className="spin" />}
              <span>{progress}</span>
            </div>
          )}

          <div className="ext-editor-actions">
            <div className="ext-editor-action-left">
              {detail && detail.versions.length > 0 && (
                <label className="ext-editor-version">
                  <span>Version</span>
                  <select
                    value={selectedVersion || detail.latestVersion}
                    onChange={(event) => setSelectedVersion(event.target.value)}
                    disabled={operationBusy}
                    aria-label="Choose extension version to install"
                    title="Choose any published version to install, upgrade or downgrade"
                  >
                    {detail.versions.slice(0, 40).map((version) => (
                      <option key={version.version} value={version.version}>
                        v{version.version}
                        {version.version === detail.latestVersion ? " (latest)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {detailLoading && (
                <span className="ext-muted small">
                  <Loader2 size={12} className="spin" /> Loading marketplace info…
                </span>
              )}
            </div>

            <div className="ext-editor-action-buttons">
              {marketplaceCandidate && (
                <button
                  type="button"
                  className="ext-editor-install"
                  disabled={operationBusy || isInstalledSameVersion}
                  onClick={() => void handleInstall()}
                >
                  {operationBusy && busy !== "toggle" && busy !== "uninstall" && busy !== "rollback" ? (
                    <Loader2 size={15} className="spin" />
                  ) : (
                    <Download size={15} />
                  )}
                  {installLabel}
                </button>
              )}

              {installedRecord && (
                <>
                  <label className="ext-enable-toggle" title="Enable or disable extension">
                    <span>{installedRecord.enabled ? "Enabled" : "Disabled"}</span>
                    <span className="ext-switch">
                      <input
                        type="checkbox"
                        checked={installedRecord.enabled}
                        disabled={operationBusy}
                        onChange={(event) => void handleToggle(event.target.checked)}
                      />
                      <span className="ext-switch-track" />
                    </span>
                  </label>
                  <button
                    type="button"
                    className="ext-danger-button"
                    disabled={operationBusy}
                    onClick={() => void handleUninstall()}
                  >
                    <Trash2 size={13} /> Uninstall
                  </button>
                </>
              )}

              {detail && (
                <a
                  className="ext-link-button"
                  href={`https://open-vsx.org/extension/${namespace}/${name}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink size={12} /> Open VSX
                </a>
              )}
            </div>
          </div>

          {!installedRecord && (
            <div className="ext-editor-note">
              <ShieldCheck size={15} />
              <span>
                Pick any published version above. The package is downloaded, verified and
                staged in the background, and requested permissions are reviewed before
                anything is unpacked. The IDE remains fully responsive while installing.
              </span>
            </div>
          )}

          <ExtensionInstalledPreview
            manifest={manifest ?? pending?.manifest}
            marketplace={
              detail ?? (target.mode === "marketplace" ? target.extension : null)
            }
            installed={installedRecord}
            previewVersion={targetVersion || selectedVersion}
          />

          {detailError && (target.mode === "marketplace" || installedRecord) && (
            <div className="ext-inline-error">
              <AlertTriangle size={13} /> {detailError}
            </div>
          )}

          {installedRecord ? (
            <>
              <div className="ext-editor-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "overview"}
                  className={tab === "overview" ? "active" : ""}
                  onClick={() => setTab("overview")}
                >
                  Details
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "settings"}
                  className={tab === "settings" ? "active" : ""}
                  onClick={() => setTab("settings")}
                >
                  <Settings size={13} /> Settings
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "logs"}
                  className={tab === "logs" ? "active" : ""}
                  onClick={() => setTab("logs")}
                >
                  Logs
                </button>
              </div>

              {tab === "overview" && (
                <div className="ext-editor-grid">
                  <div className="ext-editor-main">
                    <section className="ext-editor-section">
                      <h3>About this extension</h3>
                      <p className="ext-details-description">{description}</p>
                      {features.length > 0 && (
                        <div className="ext-feature-grid">
                          {features.map((feature) => (
                            <div key={feature} className="ext-feature-row">
                              <CheckCircle2 size={12} />
                              <span>{feature}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    <section className="ext-editor-section">
                      <h3>
                        <ShieldCheck size={15} /> Permissions
                      </h3>
                      {requested.length === 0 ? (
                        <p className="ext-muted">
                          This extension did not request any DevPilot API permissions.
                        </p>
                      ) : (
                        <div className="ext-permission-list">
                          {requested.map((permission) => {
                            const granted = installedRecord.grantedPermissions.includes(permission);
                            const descriptor = permissionDescriptor(permission);
                            return (
                              <div
                                key={permission}
                                className={`ext-detail-permission${granted ? " granted" : " denied"}`}
                              >
                                {granted ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}
                                <span>
                                  <strong>{descriptor.label}</strong>{" "}
                                  <span className={`ext-risk ${descriptor.risk}`}>
                                    {descriptor.risk}
                                  </span>
                                  <small>
                                    {descriptor.description}
                                    {!granted ? " (not granted)" : ""}
                                  </small>
                                  <code>{permission}</code>
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>

                    {dependencies.length > 0 && (
                      <section className="ext-editor-section">
                        <h3>Dependencies</h3>
                        <div className="ext-dependency-list">
                          {dependencies.map((dependency) => (
                            <div key={dependency.id} className="ext-dependency-row">
                              {dependency.satisfied ? (
                                <CheckCircle2 size={13} className="ok" />
                              ) : (
                                <AlertTriangle size={13} className="warn" />
                              )}
                              <span>
                                <strong>{dependency.id}</strong>{" "}
                                <code>{dependency.requirement}</code>
                              </span>
                              <small>
                                {dependency.installedVersion
                                  ? `v${dependency.installedVersion}`
                                  : "Not installed"}
                              </small>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}
                  </div>

                  <aside className="ext-editor-aside">
                    <section className="ext-editor-section">
                      <h3>Installation</h3>
                      <dl className="ext-meta-grid">
                        <dt>Version</dt>
                        <dd>{installedRecord.manifest.version}</dd>
                        <dt>Source</dt>
                        <dd>{installedRecord.source}</dd>
                        <dt>Installed</dt>
                        <dd>{formatDate(installedRecord.installedAt)}</dd>
                        <dt>Engine</dt>
                        <dd>
                          {installedRecord.manifest.engines?.devpilot ||
                            installedRecord.manifest.engines?.vscode ||
                            "—"}
                        </dd>
                        <dt>Hash</dt>
                        <dd className="ext-hash" title={installedRecord.packageHash}>
                          {installedRecord.packageHash.slice(0, 16)}…
                        </dd>
                      </dl>
                    </section>

                    {installedRecord.backupVersions.length > 0 && (
                      <section className="ext-editor-section">
                        <h3>
                          <RotateCcw size={14} /> Rollback
                        </h3>
                        <div className="ext-backup-list">
                          {installedRecord.backupVersions.map((version) => (
                            <div key={version} className="ext-backup-row">
                              <span>v{version}</span>
                              <button
                                type="button"
                                className="ext-secondary-button small"
                                disabled={operationBusy}
                                onClick={() => void handleRollback(version)}
                              >
                                Roll back
                              </button>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}

                    {detail && (
                      <section className="ext-editor-section">
                        <h3>Marketplace</h3>
                        <dl className="ext-meta-grid">
                          <dt>Latest</dt>
                          <dd>v{detail.latestVersion}</dd>
                          <dt>Downloads</dt>
                          <dd>{detail.downloadCount.toLocaleString()}</dd>
                          {detail.averageRating ? (
                            <>
                              <dt>Rating</dt>
                              <dd>
                                ★ {detail.averageRating.toFixed(1)}
                                {detail.reviewCount ? ` (${detail.reviewCount})` : ""}
                              </dd>
                            </>
                          ) : null}
                          {detail.license ? (
                            <>
                              <dt>License</dt>
                              <dd>{detail.license}</dd>
                            </>
                          ) : null}
                        </dl>
                      </section>
                    )}
                  </aside>
                </div>
              )}

              {tab === "settings" && (
                <div className="ext-editor-panel">
                  <ExtensionSettings
                    extension={installedRecord}
                    onSaved={() => {
                      void loadInstalled();
                      notifyChanged();
                    }}
                    onError={(message) => setError(message)}
                  />
                </div>
              )}

              {tab === "logs" && (
                <div className="ext-editor-panel">
                  <ExtensionLogs
                    extensionId={installedRecord.id}
                    onError={(message) => setError(message)}
                  />
                </div>
              )}
            </>
          ) : (
            <div className="ext-editor-grid">
              <div className="ext-editor-main">
                <section className="ext-editor-section">
                  <h3>About this extension</h3>
                  <p className="ext-details-description">{description}</p>
                </section>

                <section className="ext-editor-section">
                  <h3>Permissions</h3>
                  <div className="ext-editor-note compact">
                    <ShieldCheck size={15} />
                    <span>
                      Requested permissions are shown for approval after the package is
                      downloaded, before installation completes.
                    </span>
                  </div>
                </section>

                {detail?.repositoryUrl || detail?.homepage ? (
                  <section className="ext-editor-section">
                    <h3>Links</h3>
                    <div className="ext-tag-row">
                      {detail.repositoryUrl && (
                        <a
                          className="ext-link-button"
                          href={detail.repositoryUrl}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <ExternalLink size={12} /> Repository
                        </a>
                      )}
                      {detail.homepage && (
                        <a
                          className="ext-link-button"
                          href={detail.homepage}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <ExternalLink size={12} /> Homepage
                        </a>
                      )}
                    </div>
                  </section>
                ) : null}
              </div>

              <aside className="ext-editor-aside">
                <section className="ext-editor-section">
                  <h3>Marketplace info</h3>
                  <dl className="ext-meta-grid">
                    <dt>Publisher</dt>
                    <dd>{publisher}</dd>
                    <dt>Version</dt>
                    <dd>v{selectedVersion || detail?.latestVersion || "—"}</dd>
                    {detail && (
                      <>
                        <dt>Downloads</dt>
                        <dd>{detail.downloadCount.toLocaleString()}</dd>
                      </>
                    )}
                    {detail?.license && (
                      <>
                        <dt>License</dt>
                        <dd>{detail.license}</dd>
                      </>
                    )}
                    {detail?.averageRating ? (
                      <>
                        <dt>Rating</dt>
                        <dd>
                          ★ {detail.averageRating.toFixed(1)}
                          {detail.reviewCount ? ` (${detail.reviewCount})` : ""}
                        </dd>
                      </>
                    ) : null}
                  </dl>
                  <p className="ext-muted small">
                    Packages are downloaded from Open VSX, validated, and unpacked on a
                    background worker so the IDE stays responsive.
                  </p>
                </section>
              </aside>
            </div>
          )}
        </div>
      </div>

      {pending && (
        <ExtensionPermissionDialog
          pending={pending}
          onCancel={cancelPending}
          onConfirm={(granted) => void completeInstall(pending, granted)}
        />
      )}
    </div>
  );
}
