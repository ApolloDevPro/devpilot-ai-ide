import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Blocks,
  CheckCircle2,
  ChevronLeft,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  RotateCcw,
  Settings,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import type {
  ExtensionLogEntry,
  InstalledExtension,
  MarketplaceExtension,
  MarketplaceExtensionDetail,
} from "../../types/extensions";
import {
  clearExtensionLogs,
  getExtensionLogs,
} from "../../services/extensions/extensionManager";
import {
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
import ExtensionSettings from "./ExtensionSettings";

interface ExtensionDetailsProps {
  mode: "installed" | "marketplace";
  installedRecord?: InstalledExtension;
  marketplaceItem?: MarketplaceExtension;
  allInstalled: InstalledExtension[];
  busyKey: string | null;
  initialTab?: "overview" | "settings" | "logs";
  onBack: () => void;
  onInstall?: (extension: MarketplaceExtension, version?: string) => void;
  onToggle?: (extension: InstalledExtension, enabled: boolean) => void;
  onUninstall?: (extension: InstalledExtension) => void;
  onRollback?: (extension: InstalledExtension, version: string) => void;
  onSettingsSaved?: () => void;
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

function formatLogTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

export function ExtensionLogs({
  extensionId,
  onError,
}: {
  extensionId: string;
  onError: (message: string) => void;
}) {
  const [logs, setLogs] = useState<ExtensionLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getExtensionLogs(extensionId, 120)
      .then((entries) => {
        if (!cancelled) setLogs(entries);
      })
      .catch((error) => {
        if (!cancelled) {
          onError(error instanceof Error ? error.message : "Could not load extension logs.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [extensionId, reloadToken, onError]);

  return (
    <div className="ext-logs-view">
      <div className="ext-logs-toolbar">
        <span className="ext-muted small">
          {logs.length} recent log{logs.length === 1 ? "" : "s"}
        </span>
        <div className="ext-inline-actions">
          <button
            type="button"
            className="ext-link-button"
            onClick={() => setReloadToken((value) => value + 1)}
            disabled={loading}
          >
            Refresh
          </button>
          <button
            type="button"
            className="ext-link-button danger"
            onClick={() => {
              clearExtensionLogs(extensionId)
                .then(() => setLogs([]))
                .catch((error) =>
                  onError(error instanceof Error ? error.message : "Could not clear logs.")
                );
            }}
            disabled={logs.length === 0}
          >
            Clear
          </button>
        </div>
      </div>
      {loading && logs.length === 0 ? (
        <div className="ext-empty small">
          <Loader2 size={14} className="spin" /> Loading logs…
        </div>
      ) : logs.length === 0 ? (
        <div className="ext-empty small">
          <FileText size={15} /> No logs for this extension yet.
        </div>
      ) : (
        <div className="ext-log-list">
          {logs
            .slice()
            .reverse()
            .map((entry, index) => (
              <div key={`${entry.timestamp}-${index}`} className={`ext-log-row ${entry.level}`}>
                <span className="ext-log-time">{formatLogTime(entry.timestamp)}</span>
                <span className={`ext-log-level ${entry.level}`}>{entry.level}</span>
                <span className="ext-log-message">{entry.message}</span>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

export default function ExtensionDetails({
  mode,
  installedRecord,
  marketplaceItem,
  allInstalled,
  busyKey,
  initialTab = "overview",
  onBack,
  onInstall,
  onToggle,
  onUninstall,
  onRollback,
  onSettingsSaved,
}: ExtensionDetailsProps) {
  const [detail, setDetail] = useState<MarketplaceExtensionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [selectedVersion, setSelectedVersion] = useState<string>("");
  const [tab, setTab] = useState<"overview" | "settings" | "logs">(initialTab);
  const [actionError, setActionError] = useState<string | null>(null);

  const namespace = marketplaceItem?.namespace ?? installedRecord?.namespace ?? "";
  const name = marketplaceItem?.name ?? installedRecord?.manifest.name ?? "";

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, installedRecord?.id, marketplaceItem?.id]);

  useEffect(() => {
    setActionError(null);
    if (mode !== "marketplace" || !namespace || !name) {
      setDetail(null);
      return;
    }
    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError(null);
    getMarketplaceExtension(namespace, name, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setDetail(result);
        setSelectedVersion(result.latestVersion);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setDetailError(
          error instanceof Error ? error.message : "Could not load extension details."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [mode, namespace, name, marketplaceItem?.id]);

  const displayName =
    installedRecord?.manifest.displayName ||
    installedRecord?.manifest.name ||
    detail?.displayName ||
    marketplaceItem?.displayName ||
    name;
  const publisher =
    installedRecord?.manifest.publisher ||
    detail?.publisher ||
    marketplaceItem?.publisher ||
    namespace;
  const description =
    installedRecord?.manifest.description ||
    detail?.description ||
    marketplaceItem?.description ||
    "No description provided.";
  const requested = requestedPermissions(installedRecord?.manifest ?? {});
  const features = installedRecord
    ? manifestFeatureList(installedRecord.manifest)
    : [];
  const dependencies = installedRecord
    ? dependencyStatuses(installedRecord, allInstalled)
    : [];
  const busy = installedRecord
    ? busyKey === installedRecord.id
    : busyKey === `install:${marketplaceItem?.id ?? ""}`;
  const isInstalledSameVersion =
    mode === "marketplace" &&
    installedRecord &&
    installedRecord.manifest.version === (selectedVersion || detail?.latestVersion);

  const handleInstall = () => {
    if (!marketplaceItem || !onInstall) return;
    onInstall(
      {
        ...marketplaceItem,
        ...(detail ?? {}),
        version: selectedVersion || detail?.latestVersion || marketplaceItem.version,
      },
      selectedVersion || detail?.latestVersion
    );
  };

  return (
    <div className="ext-details">
      <div className="ext-details-header">
        <button type="button" className="ext-back-button" onClick={onBack}>
          <ChevronLeft size={14} /> Extensions
        </button>
      </div>

      <div className="ext-details-hero">
        <div className="ext-card-icon large" aria-hidden="true">
          {marketplaceItem?.iconUrl || detail?.iconUrl ? (
            <img
              src={detail?.iconUrl || marketplaceItem?.iconUrl}
              alt=""
            />
          ) : (
            <Blocks size={24} />
          )}
        </div>
        <div className="ext-details-title">
          <h3>
            {displayName}
            {(marketplaceItem?.verified || detail?.verified) && (
              <CheckCircle2 size={13} className="ext-verified" aria-label="Verified publisher" />
            )}
          </h3>
          <span className="ext-card-publisher">
            {publisher} · v
            {installedRecord?.manifest.version ||
              selectedVersion ||
              detail?.latestVersion ||
              marketplaceItem?.version}
          </span>
        </div>
      </div>

      {mode === "marketplace" && (
        <div className="ext-details-primary-actions">
          {installedRecord ? (
            <span className="ext-installed-banner">
              <CheckCircle2 size={13} /> Installed (v{installedRecord.manifest.version})
            </span>
          ) : null}
          {detail && detail.versions.length > 1 && !installedRecord && (
            <select
              value={selectedVersion}
              onChange={(event) => setSelectedVersion(event.target.value)}
              aria-label="Extension version"
              className="ext-version-select"
            >
              {detail.versions.slice(0, 40).map((version) => (
                <option key={version.version} value={version.version}>
                  v{version.version}
                  {version.version === detail.latestVersion ? " (latest)" : ""}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="ext-primary-button"
            disabled={busy || Boolean(isInstalledSameVersion) || !marketplaceItem}
            onClick={handleInstall}
          >
            <Download size={13} />
            {busy
              ? "Working…"
              : isInstalledSameVersion
                ? "Installed"
                : installedRecord
                  ? "Update / Reinstall"
                  : "Install"}
          </button>
          {detail && (
            <a
              className="ext-link-button"
              href={`https://open-vsx.org/extension/${namespace}/${name}`}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={11} /> Open VSX
            </a>
          )}
        </div>
      )}

      {mode === "installed" && installedRecord && (
        <div className="ext-details-primary-actions">
          <label className="ext-enable-toggle">
            <span>{installedRecord.enabled ? "Enabled" : "Disabled"}</span>
            <span className="ext-switch">
              <input
                type="checkbox"
                checked={installedRecord.enabled}
                disabled={busy}
                onChange={(event) => onToggle?.(installedRecord, event.target.checked)}
              />
              <span className="ext-switch-track" />
            </span>
          </label>
          <button
            type="button"
            className="ext-danger-button"
            disabled={busy}
            onClick={() => onUninstall?.(installedRecord)}
          >
            <Trash2 size={12} /> Uninstall
          </button>
        </div>
      )}

      {actionError && (
        <div className="ext-inline-error">
          <AlertTriangle size={12} /> {actionError}
        </div>
      )}

      {installedRecord && (
        <div className="ext-details-tabs" role="tablist">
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
            <Settings size={11} /> Settings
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
      )}

      {tab === "overview" && (
        <div className="ext-details-body">
          {mode === "marketplace" && detailLoading ? (
            <div className="ext-empty small">
              <Loader2 size={15} className="spin" /> Loading extension details…
            </div>
          ) : mode === "marketplace" && detailError ? (
            <div className="ext-inline-error">
              <AlertTriangle size={12} /> {detailError}
            </div>
          ) : null}

          <p className="ext-details-description">{description}</p>

          {((detail ?? marketplaceItem)?.categories?.length ?? 0) > 0 && (
            <div className="ext-tag-row">
              {(detail ?? marketplaceItem)?.categories?.map((category) => (
                <span key={category} className="ext-pill">
                  {category}
                </span>
              ))}
            </div>
          )}

          {features.length > 0 && (
            <section className="ext-details-section">
              <h4>Features</h4>
              <div className="ext-feature-grid">
                {installedRecord?.manifest.contributes?.commands
                  ?.slice(0, 8)
                  .map((command) => (
                    <div key={command.command} className="ext-feature-row">
                      <CheckCircle2 size={11} />
                      <span>{command.title}</span>
                    </div>
                  ))}
                {features.map((feature) => (
                  <div key={feature} className="ext-feature-row">
                    <CheckCircle2 size={11} />
                    <span>{feature}</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {installedRecord && (
            <>
              <section className="ext-details-section">
                <h4>
                  <ShieldCheck size={13} /> Permissions
                </h4>
                {requested.length === 0 ? (
                  <p className="ext-muted small">No DevPilot API permissions requested.</p>
                ) : (
                  <div className="ext-permission-list compact">
                    {requested.map((permission) => {
                      const granted = installedRecord.grantedPermissions.includes(permission);
                      const descriptor = permissionDescriptor(permission);
                      return (
                        <div
                          key={permission}
                          className={`ext-detail-permission${granted ? " granted" : " denied"}`}
                        >
                          <span className="ext-permission-status" aria-label={granted ? "Granted" : "Not granted"}>
                            {granted ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
                          </span>
                          <span>
                            <strong>{descriptor.label}</strong>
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
                <section className="ext-details-section">
                  <h4>Dependencies</h4>
                  <div className="ext-dependency-list">
                    {dependencies.map((dependency) => (
                      <div key={dependency.id} className="ext-dependency-row">
                        {dependency.satisfied ? (
                          <CheckCircle2 size={12} className="ok" />
                        ) : (
                          <AlertTriangle size={12} className="warn" />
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

              <section className="ext-details-section">
                <h4>Installation</h4>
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
                <section className="ext-details-section">
                  <h4>
                    <RotateCcw size={13} /> Rollback versions
                  </h4>
                  <div className="ext-backup-list">
                    {installedRecord.backupVersions.map((version) => (
                      <div key={version} className="ext-backup-row">
                        <span>v{version}</span>
                        <button
                          type="button"
                          className="ext-secondary-button small"
                          disabled={busy}
                          onClick={() => onRollback?.(installedRecord, version)}
                        >
                          Roll back
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {installedRecord.manifest.activationEvents?.length ? (
                <section className="ext-details-section">
                  <h4>Activation events</h4>
                  <div className="ext-tag-row">
                    {installedRecord.manifest.activationEvents.map((event) => (
                      <code key={event} className="ext-code-pill">
                        {event}
                      </code>
                    ))}
                  </div>
                </section>
              ) : null}

              {installedRecord.manifest.keywords?.length ? (
                <section className="ext-details-section">
                  <h4>Keywords</h4>
                  <div className="ext-tag-row">
                    {installedRecord.manifest.keywords.map((keyword) => (
                      <span key={keyword} className="ext-pill">
                        {keyword}
                      </span>
                    ))}
                  </div>
                </section>
              ) : null}
            </>
          )}

          {mode === "marketplace" && detail && (
            <section className="ext-details-section">
              <h4>Marketplace info</h4>
              <dl className="ext-meta-grid">
                <dt>Latest version</dt>
                <dd>{detail.latestVersion}</dd>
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
                {detail.repositoryUrl ? (
                  <>
                    <dt>Repository</dt>
                    <dd>
                      <a href={detail.repositoryUrl} target="_blank" rel="noreferrer">
                        {detail.repositoryUrl}
                      </a>
                    </dd>
                  </>
                ) : null}
              </dl>
              <p className="ext-muted small">
                Installations from Open VSX are validated, unzipped into the DevPilot
                extension directory and only executed in the isolated extension host.
              </p>
            </section>
          )}
        </div>
      )}

      {tab === "settings" && installedRecord && (
        <div className="ext-details-body">
          <ExtensionSettings
            extension={installedRecord}
            onSaved={() => onSettingsSaved?.()}
            onError={(message) => setActionError(message)}
          />
        </div>
      )}

      {tab === "logs" && installedRecord && (
        <div className="ext-details-body">
          <ExtensionLogs
            extensionId={installedRecord.id}
            onError={(message) => setActionError(message)}
          />
        </div>
      )}
    </div>
  );
}
