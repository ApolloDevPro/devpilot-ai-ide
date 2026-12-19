import type {
  ExtensionLogEntry,
  ExtensionUpdateInfo,
  InstalledExtension,
  MarketplaceExtension,
  PendingInstall,
} from "../../types/extensions";
import {
  clearExtensionLogs as clearLogsNative,
  discardStagedVsix,
  getExtensionLogs as getLogsNative,
  inspectStagedVsix,
  installStagedVsix,
  listInstalledExtensions,
  rollbackExtension as rollbackNative,
  setExtensionEnabled,
  setExtensionPermissions,
  stageVsix,
  uninstallExtension as uninstallNative,
  updateExtensionSettings,
  writeExtensionLog,
} from "./extensionRegistry";
import {
  downloadVsix,
  getMarketplaceExtension,
  getVersionDownloadUrl,
} from "./extensionMarketplace";
import {
  activateExtension,
  deactivateExtension,
  disposeExtensionHost,
  initializeExtensionRuntime,
  pushExtensionNotification,
  setInstalledExtensionCache,
  subscribeExtensionCommands,
  executeExtensionCommand,
  getRegisteredExtensionCommands,
  notifyLanguageActivation,
  configureExtensionRuntime,
} from "./extensionRuntime";
import {
  dependencyStatuses,
  satisfiesVersion,
} from "./extensionValidator";

export {
  activateExtension,
  configureExtensionRuntime,
  deactivateExtension,
  executeExtensionCommand,
  getRegisteredExtensionCommands,
  initializeExtensionRuntime,
  notifyLanguageActivation,
  subscribeExtensionCommands,
};

let cachedInstalled: InstalledExtension[] = [];

export function getCachedInstalled(): InstalledExtension[] {
  return cachedInstalled;
}

async function refreshInstalled(): Promise<InstalledExtension[]> {
  const list = await listInstalledExtensions();
  cachedInstalled = list;
  setInstalledExtensionCache(list);
  for (const extension of list) {
    if (!extension.enabled) disposeExtensionHost(extension.id);
  }
  return list;
}

export async function bootstrapExtensions(): Promise<InstalledExtension[]> {
  const list = await refreshInstalled();
  await initializeExtensionRuntime();
  return list;
}

export async function refreshExtensions(): Promise<InstalledExtension[]> {
  return refreshInstalled();
}

function fileNameFor(
  namespace: string,
  name: string,
  version: string
): string {
  return `${namespace}.${name}-${version}.vsix`;
}

async function stageAndInspect(
  bytes: Uint8Array
): Promise<{ token: string; inspected: Awaited<ReturnType<typeof inspectStagedVsix>> }> {
  const token = await stageVsix(bytes);
  try {
    const inspected = await inspectStagedVsix(token);
    return { token, inspected };
  } catch (error) {
    await discardStagedVsix(token).catch(() => undefined);
    throw error;
  }
}

export async function prepareMarketplaceExtension(
  extension: MarketplaceExtension,
  version?: string
): Promise<PendingInstall> {
  const selectedVersion = version || extension.version;
  let downloadUrl = extension.downloadUrl;
  if (version || selectedVersion !== extension.version) {
    downloadUrl = await getVersionDownloadUrl(
      extension.namespace,
      extension.name,
      selectedVersion
    );
  }
  const bytes = await downloadVsix(downloadUrl);
  const { token, inspected } = await stageAndInspect(bytes);
  const fileName = fileNameFor(extension.namespace, extension.name, selectedVersion);
  return {
    fileName,
    stagedToken: token,
    manifest: inspected.manifest,
    warnings: inspected.warnings,
    sha256: inspected.sha256,
    source: "open-vsx",
    namespace: extension.namespace,
    downloadUrl,
    marketplace: { ...extension, version: selectedVersion, downloadUrl },
  };
}

export async function prepareMarketplaceUpdate(
  info: ExtensionUpdateInfo
): Promise<PendingInstall> {
  const bytes = await downloadVsix(info.downloadUrl);
  const { token, inspected } = await stageAndInspect(bytes);
  const namespace =
    info.extension.namespace || info.extension.manifest.publisher;
  const fileName = fileNameFor(
    namespace,
    info.extension.manifest.name,
    info.latestVersion
  );
  return {
    fileName,
    stagedToken: token,
    manifest: inspected.manifest,
    warnings: inspected.warnings,
    sha256: inspected.sha256,
    source: info.extension.source,
    namespace,
    downloadUrl: info.downloadUrl,
    existing: info.extension,
  };
}

export async function prepareVsixFile(file: File): Promise<PendingInstall> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { token, inspected } = await stageAndInspect(bytes);
  return {
    fileName: file.name || "extension.vsix",
    stagedToken: token,
    manifest: inspected.manifest,
    warnings: inspected.warnings,
    sha256: inspected.sha256,
    source: "local",
  };
}

export async function discardPendingInstall(pending: PendingInstall): Promise<void> {
  await discardStagedVsix(pending.stagedToken).catch(() => undefined);
}

function shouldActivateOnLoad(extension: InstalledExtension): boolean {
  const events = extension.manifest.activationEvents;
  if (!events || events.length === 0) return true;
  return events.includes("*") || events.includes("onStartupFinished");
}

async function maybeActivate(extension: InstalledExtension): Promise<void> {
  if (!extension.enabled || !extension.manifest.main) return;
  try {
    await activateExtension(extension.id);
  } catch (error) {
    void writeExtensionLog(
      extension.id,
      "error",
      error instanceof Error ? error.message : String(error)
    );
  }
}

async function installDependency(
  dependencyId: string,
  requirement: string,
  visited: Set<string>
): Promise<void> {
  const normalizedId = dependencyId.toLowerCase();
  if (visited.has(normalizedId) || visited.size > 24) return;
  visited.add(normalizedId);
  const installed = cachedInstalled.find((item) => item.id === normalizedId);
  if (
    installed &&
    installed.enabled &&
    satisfiesVersion(installed.manifest.version, requirement)
  ) {
    return;
  }
  const dot = dependencyId.indexOf(".");
  if (dot <= 0 || dot === dependencyId.length - 1) {
    throw new Error(`Invalid dependency id '${dependencyId}'.`);
  }
  const namespace = dependencyId.slice(0, dot);
  const name = dependencyId.slice(dot + 1);
  const detail = await getMarketplaceExtension(namespace, name);
  const compatibleVersion =
    satisfiesVersion(detail.latestVersion, requirement)
      ? detail.latestVersion
      : detail.versions.find((item) => satisfiesVersion(item.version, requirement))
          ?.version ??
        detail.versions.find((item) => satisfiesVersion(detail.version, requirement))
          ?.version ??
        detail.latestVersion;
  const downloadUrl =
    detail.versions.find((item) => item.version === compatibleVersion)
      ?.downloadUrl ||
    (await getVersionDownloadUrl(namespace, name, compatibleVersion));
  const { token, inspected } = await stageAndInspect(await downloadVsix(downloadUrl));
  const fileName = fileNameFor(namespace, name, compatibleVersion);
  const record = await installStagedVsix({
    token,
    fileName,
    source: "open-vsx",
    namespace,
    downloadUrl,
    grantedPermissions: inspected.manifest.permissions ?? [],
  });
  await refreshInstalled();
  if (installed) await deactivateExtension(record.id);
  if (shouldActivateOnLoad(record)) await maybeActivate(record);
  await ensureDependencies(record, visited);
}

async function ensureDependencies(
  extension: InstalledExtension,
  visited = new Set<string>()
): Promise<void> {
  const statuses = dependencyStatuses(extension, cachedInstalled);
  for (const status of statuses) {
    if (status.satisfied) continue;
    try {
      await installDependency(status.id, status.requirement, visited);
    } catch (error) {
      const message = `Could not install dependency ${status.id}: ${
        error instanceof Error ? error.message : String(error)
      }`;
      void writeExtensionLog(extension.id, "warn", message);
      pushExtensionNotification("warning", message, extension.id);
    }
  }
}

export async function installPendingExtension(
  pending: PendingInstall,
  grantedPermissions: string[]
): Promise<InstalledExtension> {
  const wasActive = pending.existing
    ? cachedInstalled.find((item) => item.id === pending.existing?.id)?.enabled
    : false;
  if (pending.existing) {
    await deactivateExtension(pending.existing.id);
  }
  const record = await installStagedVsix({
    token: pending.stagedToken,
    fileName: pending.fileName,
    source: pending.source,
    namespace: pending.namespace,
    downloadUrl: pending.downloadUrl,
    grantedPermissions,
  });
  await refreshInstalled();
  void writeExtensionLog(
    record.id,
    "info",
    `${pending.existing ? "Updated" : "Installed"} ${record.manifest.displayName || record.manifest.name} ${record.manifest.version}`
  );
  if (record.enabled && record.manifest.main) {
    if (wasActive || shouldActivateOnLoad(record)) {
      await maybeActivate(record);
    }
  }
  await ensureDependencies(record);
  return record;
}

export async function installMarketplaceExtension(
  extension: MarketplaceExtension,
  grantedPermissions?: string[],
  version?: string
): Promise<InstalledExtension> {
  const pending = await prepareMarketplaceExtension(extension, version);
  return installPendingExtension(
    pending,
    grantedPermissions ?? pending.manifest.permissions ?? []
  );
}

export async function uninstallExtension(id: string): Promise<InstalledExtension[]> {
  await deactivateExtension(id);
  await uninstallNative(id);
  return refreshInstalled();
}

export async function toggleExtensionEnabled(
  id: string,
  enabled: boolean
): Promise<InstalledExtension[]> {
  if (!enabled) await deactivateExtension(id);
  const record = await setExtensionEnabled(id, enabled);
  const list = await refreshInstalled();
  if (enabled && record.manifest.main && shouldActivateOnLoad(record)) {
    await maybeActivate(record);
  }
  return list;
}

export async function saveExtensionSettings(
  id: string,
  settings: Record<string, unknown>
): Promise<InstalledExtension[]> {
  await updateExtensionSettings(id, settings);
  return refreshInstalled();
}

export async function changeExtensionPermissions(
  id: string,
  permissions: string[]
): Promise<InstalledExtension[]> {
  const wasActive = cachedInstalled.find((item) => item.id === id)?.enabled ?? false;
  if (wasActive) await deactivateExtension(id);
  await setExtensionPermissions(id, permissions);
  const list = await refreshInstalled();
  const record = list.find((item) => item.id === id);
  if (wasActive && record) await maybeActivate(record);
  return list;
}

export async function rollbackInstalledExtension(
  id: string,
  version: string
): Promise<InstalledExtension[]> {
  const wasEnabled = cachedInstalled.find((item) => item.id === id)?.enabled ?? false;
  await deactivateExtension(id);
  const record = await rollbackNative(id, version);
  const list = await refreshInstalled();
  if (wasEnabled && record.enabled) await maybeActivate(record);
  return list;
}

export async function getExtensionLogs(
  id: string,
  limit = 200
): Promise<ExtensionLogEntry[]> {
  return getLogsNative(id, limit);
}

export async function clearExtensionLogs(id: string): Promise<void> {
  await clearLogsNative(id);
}

export async function checkDependencies(
  extension: InstalledExtension
): Promise<ReturnType<typeof dependencyStatuses>> {
  return dependencyStatuses(extension, cachedInstalled);
}
