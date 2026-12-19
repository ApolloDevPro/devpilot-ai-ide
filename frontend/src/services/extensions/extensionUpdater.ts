import type {
  ExtensionUpdateInfo,
  InstalledExtension,
} from "../../types/extensions";
import {
  compareVersionStrings,
  getMarketplaceExtension,
  getVersionDownloadUrl,
} from "./extensionMarketplace";

export async function checkUpdateForExtension(
  extension: InstalledExtension,
  signal?: AbortSignal
): Promise<ExtensionUpdateInfo | null> {
  if (extension.source === "local") return null;
  const namespace = extension.namespace || extension.manifest.publisher;
  if (!namespace) return null;
  try {
    const detail = await getMarketplaceExtension(
      namespace,
      extension.manifest.name,
      signal
    );
    if (
      compareVersionStrings(detail.latestVersion, extension.manifest.version) <= 0
    ) {
      return null;
    }
    return {
      extension,
      latestVersion: detail.latestVersion,
      currentVersion: extension.manifest.version,
      downloadUrl:
        detail.versions.find((item) => item.version === detail.latestVersion)
          ?.downloadUrl || detail.downloadUrl,
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw error;
  }
}

export async function checkForUpdates(
  installed: InstalledExtension[],
  signal?: AbortSignal
): Promise<ExtensionUpdateInfo[]> {
  const results = await Promise.all(
    installed.map(async (extension) => {
      try {
        return await checkUpdateForExtension(extension, signal);
      } catch {
        return null;
      }
    })
  );
  return results.filter((item): item is ExtensionUpdateInfo => item !== null);
}

export async function getUpdateDownloadUrl(
  extension: InstalledExtension
): Promise<string> {
  const namespace = extension.namespace || extension.manifest.publisher;
  const detail = await getMarketplaceExtension(namespace, extension.manifest.name);
  return (
    detail.versions.find((item) => item.version === detail.latestVersion)
      ?.downloadUrl ||
    (await getVersionDownloadUrl(
      namespace,
      extension.manifest.name,
      detail.latestVersion
    ))
  );
}
