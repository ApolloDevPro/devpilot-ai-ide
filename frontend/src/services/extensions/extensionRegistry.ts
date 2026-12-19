import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../workspace";
import type {
  ExtensionLogEntry,
  InstalledExtension,
  InspectedExtension,
} from "../../types/extensions";

function requireDesktop(): void {
  if (!isTauri()) {
    throw new Error(
      "The extension manager is available only in the DevPilot desktop application."
    );
  }
}

function messageFrom(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return "Unknown extension manager error.";
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  requireDesktop();
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw new Error(messageFrom(error));
  }
}

export function listInstalledExtensions(): Promise<InstalledExtension[]> {
  return call<InstalledExtension[]>("extensions_list");
}

export async function stageVsix(bytes: Uint8Array): Promise<string> {
  requireDesktop();
  try {
    return await invoke<string>("extensions_stage_vsix", bytes);
  } catch (error) {
    throw new Error(messageFrom(error));
  }
}

export function inspectStagedVsix(token: string): Promise<InspectedExtension> {
  return call<InspectedExtension>("extensions_inspect_staged", { token });
}

export interface StagedInstallInput {
  token: string;
  fileName: string;
  source?: string;
  namespace?: string;
  downloadUrl?: string;
  grantedPermissions: string[];
}

export function installStagedVsix(
  input: StagedInstallInput
): Promise<InstalledExtension> {
  return call<InstalledExtension>("extensions_install_staged", {
    request: {
      token: input.token,
      fileName: input.fileName,
      source: input.source ?? "vsix",
      namespace: input.namespace ?? null,
      downloadUrl: input.downloadUrl ?? null,
      grantedPermissions: input.grantedPermissions,
    },
  });
}

export function discardStagedVsix(token: string): Promise<void> {
  return call<void>("extensions_discard_staged", { token });
}

export function inspectVsix(
  fileName: string,
  bytes: number[]
): Promise<InspectedExtension> {
  return call<InspectedExtension>("extensions_inspect_vsix", {
    request: { fileName, bytes },
  });
}

export interface InstallExtensionInput {
  fileName: string;
  bytes: number[];
  source?: string;
  namespace?: string;
  downloadUrl?: string;
  grantedPermissions: string[];
}

export function installVsix(input: InstallExtensionInput): Promise<InstalledExtension> {
  return call<InstalledExtension>("extensions_install_vsix", {
    request: {
      fileName: input.fileName,
      bytes: input.bytes,
      source: input.source ?? "vsix",
      namespace: input.namespace ?? null,
      downloadUrl: input.downloadUrl ?? null,
      grantedPermissions: input.grantedPermissions,
    },
  });
}

export function uninstallExtension(id: string): Promise<void> {
  return call<void>("extensions_uninstall", { id });
}

export function setExtensionEnabled(
  id: string,
  enabled: boolean
): Promise<InstalledExtension> {
  return call<InstalledExtension>("extensions_set_enabled", { id, enabled });
}

export function updateExtensionSettings(
  id: string,
  settings: Record<string, unknown>
): Promise<InstalledExtension> {
  return call<InstalledExtension>("extensions_update_settings", { id, settings });
}

export function setExtensionPermissions(
  id: string,
  permissions: string[]
): Promise<InstalledExtension> {
  return call<InstalledExtension>("extensions_set_permissions", { id, permissions });
}

export function readExtensionMain(id: string): Promise<string> {
  return call<string>("extensions_read_main", { id });
}

export function rollbackExtension(
  id: string,
  version: string
): Promise<InstalledExtension> {
  return call<InstalledExtension>("extensions_rollback", { id, version });
}

export function getExtensionLogs(
  id: string,
  limit = 200
): Promise<ExtensionLogEntry[]> {
  return call<ExtensionLogEntry[]>("extensions_get_logs", { id, limit });
}

export function clearExtensionLogs(id: string): Promise<void> {
  return call<void>("extensions_clear_logs", { id });
}

export function writeExtensionLog(
  id: string,
  level: "info" | "warn" | "error",
  message: string
): Promise<void> {
  if (!isTauri()) return Promise.resolve();
  return invoke<void>("extensions_log", { id, level, message }).catch(() => undefined);
}
