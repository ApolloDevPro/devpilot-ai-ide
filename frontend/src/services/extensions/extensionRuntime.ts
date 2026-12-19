import type {
  ExtensionCommandContribution,
  ExtensionNotification,
  InstalledExtension,
  RuntimeCommand,
} from "../../types/extensions";
import {
  ExtensionHost,
  type ExtensionHostBridge,
} from "./extensionHost";
import {
  listInstalledExtensions,
  readExtensionMain,
  writeExtensionLog,
} from "./extensionRegistry";
import {
  hasPermission,
  permissionForApiCall,
} from "./extensionPermissions";
import * as workspaceService from "../workspace";

export interface ActiveEditorSnapshot {
  path: string;
  languageId: string;
  language: string;
  selectedText: string;
  content?: string;
}

export interface ExtensionRuntimeContext {
  workspaceRoot: string | null;
  getActiveEditor: () => ActiveEditorSnapshot | undefined;
  getSelectedText: () => string;
  readWorkspaceFile?: (path: string) => Promise<string>;
  writeWorkspaceFile?: (path: string, content: string) => Promise<void>;
  applyEditorEdit?: (content: string) => void | Promise<void>;
  runInTerminal?: (command: string) => void | Promise<void>;
}

let context: ExtensionRuntimeContext = {
  workspaceRoot: null,
  getActiveEditor: () => undefined,
  getSelectedText: () => "",
};

export function configureExtensionRuntime(
  next: Partial<ExtensionRuntimeContext>
): void {
  context = { ...context, ...next };
}

export function setExtensionWorkspaceRoot(workspaceRoot: string | null): void {
  context.workspaceRoot = workspaceRoot;
}

type RuntimeState = "inactive" | "starting" | "active" | "error";

let installedCache: InstalledExtension[] = [];
const hosts = new Map<string, ExtensionHost>();
const registrationCommands = new Map<
  string,
  { extensionId: string; command: string }
>();
const states = new Map<string, RuntimeState>();
const commandListeners = new Set<() => void>();
const notificationListeners = new Set<(notification: ExtensionNotification) => void>();
let notificationCounter = 0;
let initialization: Promise<void> | null = null;
let builtinCommandHandler:
  | ((command: string, args: unknown[]) => Promise<unknown> | unknown)
  | null = null;

export function setBuiltinCommandHandler(
  handler: ((command: string, args: unknown[]) => Promise<unknown> | unknown) | null
): void {
  builtinCommandHandler = handler;
}

function emitCommandsChanged(): void {
  for (const listener of commandListeners) listener();
}

export function subscribeExtensionCommands(listener: () => void): () => void {
  commandListeners.add(listener);
  return () => commandListeners.delete(listener);
}

export function subscribeExtensionNotifications(
  listener: (notification: ExtensionNotification) => void
): () => void {
  notificationListeners.add(listener);
  return () => notificationListeners.delete(listener);
}

export function pushExtensionNotification(
  kind: ExtensionNotification["kind"],
  message: string,
  extensionId?: string
): void {
  const notification: ExtensionNotification = {
    id: `ext-notification-${++notificationCounter}`,
    kind,
    message,
    extensionId,
  };
  for (const listener of notificationListeners) listener(notification);
}

export function getRuntimeState(extensionId: string): RuntimeState {
  return states.get(extensionId) ?? "inactive";
}

export function setInstalledExtensionCache(list: InstalledExtension[]): void {
  installedCache = list;
  emitCommandsChanged();
}

function contributionCommands(extension: InstalledExtension): ExtensionCommandContribution[] {
  const commands = extension.manifest.contributes?.commands;
  return Array.isArray(commands) ? commands : [];
}

export function getRegisteredExtensionCommands(): RuntimeCommand[] {
  const result: RuntimeCommand[] = [];
  const seen = new Set<string>();
  for (const extension of installedCache) {
    if (!extension.enabled) continue;
    for (const contribution of contributionCommands(extension)) {
      if (!contribution?.command || seen.has(contribution.command)) continue;
      seen.add(contribution.command);
      result.push({
        command: contribution.command,
        title: contribution.title || contribution.command,
        category: contribution.category,
        extensionId: extension.id,
        extensionName:
          extension.manifest.displayName || extension.manifest.name,
        active: states.get(extension.id) === "active",
      });
    }
  }
  for (const registration of registrationCommands.values()) {
    if (seen.has(registration.command)) continue;
    const extension = installedCache.find((item) => item.id === registration.extensionId);
    if (!extension?.enabled) continue;
    seen.add(registration.command);
    result.push({
      command: registration.command,
      title: registration.command,
      extensionId: extension.id,
      extensionName: extension.manifest.displayName || extension.manifest.name,
      active: states.get(extension.id) === "active",
    });
  }
  return result;
}

function extensionById(id: string): InstalledExtension | undefined {
  return installedCache.find((extension) => extension.id === id);
}

function isAbsolutePath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("/");
}

function resolveWorkspacePath(rawPath: string): string {
  if (isAbsolutePath(rawPath)) return rawPath;
  const root = context.workspaceRoot;
  if (!root) throw new Error("No workspace folder is open.");
  const separator = root.includes("\\") ? "\\" : "/";
  return `${root.replace(/[\\/]+$/, "")}${separator}${rawPath.replace(/^[\\/]+/, "")}`;
}

async function readWorkspaceFile(path: string): Promise<string> {
  if (context.readWorkspaceFile) return context.readWorkspaceFile(path);
  if (!workspaceService.isTauri()) {
    throw new Error("Workspace access is available only in the desktop app.");
  }
  const resolved = resolveWorkspacePath(path);
  const data = await workspaceService.readFile(resolved);
  return data.content;
}

async function writeWorkspaceFile(path: string, content: string): Promise<void> {
  if (context.writeWorkspaceFile) return context.writeWorkspaceFile(path, content);
  if (!workspaceService.isTauri()) {
    throw new Error("Workspace access is available only in the desktop app.");
  }
  const resolved = resolveWorkspacePath(path);
  const exists = await workspaceService.pathExists(resolved).catch(() => false);
  if (!exists) {
    await workspaceService.createFile(resolved);
  }
  const current = await workspaceService.readFile(resolved);
  await workspaceService.writeFile(resolved, content, current.hash);
}

function normalizeLevel(level: string): "info" | "warn" | "error" {
  if (level === "warn" || level === "error") return level;
  return "info";
}

function handleApiCall(
  extension: InstalledExtension,
  namespace: string,
  method: string,
  args: unknown[]
): Promise<unknown> {
  return (async () => {
    const required = permissionForApiCall(namespace, method);
    if (!hasPermission(extension.grantedPermissions, required)) {
      const message = `Extension '${extension.id}' is missing permission '${required}' for ${namespace}.${method}.`;
      void writeExtensionLog(extension.id, "warn", message);
      throw new Error(message);
    }

    if (namespace === "commands" && method === "registerCommand") {
      return true;
    }
    if (namespace === "commands" && method === "executeCommand") {
      const [command, ...rest] = args;
      if (typeof command !== "string") throw new Error("Command name must be a string.");
      return executeExtensionCommand(command, rest);
    }
    if (namespace === "window") {
      const message = String(args[0] ?? "");
      if (method === "showInformationMessage") {
        pushExtensionNotification("info", message, extension.id);
        return undefined;
      }
      if (method === "showWarningMessage") {
        pushExtensionNotification("warning", message, extension.id);
        return undefined;
      }
      if (method === "showErrorMessage") {
        pushExtensionNotification("error", message, extension.id);
        return undefined;
      }
    }
    if (namespace === "workspace") {
      if (method === "getWorkspaceFolders") {
        return context.workspaceRoot ? [context.workspaceRoot] : [];
      }
      if (method === "readFile") {
        const path = String(args[0] ?? "");
        if (!path) throw new Error("A file path is required.");
        return readWorkspaceFile(path);
      }
      if (method === "writeFile") {
        const path = String(args[0] ?? "");
        const content = String(args[1] ?? "");
        if (!path) throw new Error("A file path is required.");
        await writeWorkspaceFile(path, content);
        return true;
      }
      if (method === "findFiles") {
        throw new Error("workspace.findFiles is not implemented yet.");
      }
    }
    if (namespace === "editor") {
      const snapshot = context.getActiveEditor();
      if (method === "getActiveEditor") {
        return snapshot
          ? { ...snapshot, selectedText: context.getSelectedText() || snapshot.selectedText }
          : undefined;
      }
      if (method === "getSelectedText") return context.getSelectedText();
      if (method === "documentText") return snapshot?.content ?? "";
      if (method === "applyEdit") {
        if (!context.applyEditorEdit) {
          throw new Error("The active editor does not support extension edits yet.");
        }
        await context.applyEditorEdit(String(args[0] ?? ""));
        return true;
      }
    }
    if (namespace === "terminal" && method === "run") {
      if (!context.runInTerminal) {
        throw new Error("No terminal adapter is connected.");
      }
      await context.runInTerminal(String(args[0] ?? ""));
      return true;
    }
    if (namespace === "languages" && method === "registerDocumentFormattingEditProvider") {
      return true;
    }
    throw new Error(`Extension API '${namespace}.${method}' is not available.`);
  })();
}

function makeBridge(extension: InstalledExtension): ExtensionHostBridge {
  return {
    handleApiCall,
    onLog(ext, level, message) {
      void writeExtensionLog(ext.id, normalizeLevel(level), message);
    },
    onCommandRegistered(ext, command) {
      if (!ext.grantedPermissions.includes("commands.register")) return;
      const key = `${ext.id}::${command}`;
      registrationCommands.set(key, { extensionId: ext.id, command });
      emitCommandsChanged();
    },
    onCommandUnregistered(ext, command) {
      registrationCommands.delete(`${ext.id}::${command}`);
      emitCommandsChanged();
    },
    onStateChange(ext, state, detail) {
      if (state === "starting") states.set(ext.id, "starting");
      else if (state === "active") states.set(ext.id, "active");
      else if (state === "error") states.set(ext.id, "error");
      else if (state === "stopped") states.set(ext.id, "inactive");
      if (detail) {
        void writeExtensionLog(
          ext.id,
          state === "error" ? "error" : "info",
          detail
        );
      }
      emitCommandsChanged();
    },
  };
}

export function activationEventsMatch(
  extension: InstalledExtension,
  event: string
): boolean {
  const events = extension.manifest.activationEvents;
  if (!Array.isArray(events) || events.length === 0) {
    return event === "onStartupFinished";
  }
  return events.includes("*") || events.includes(event);
}

export async function activateExtension(id: string): Promise<void> {
  const extension = extensionById(id);
  if (!extension) throw new Error(`Extension '${id}' is not installed.`);
  if (!extension.enabled) throw new Error(`Extension '${id}' is disabled.`);
  const existing = hosts.get(id);
  if (existing?.isActive) return;
  if (existing) existing.dispose();
  states.set(id, "starting");
  emitCommandsChanged();

  if (!extension.manifest.main) {
    states.set(id, "active");
    void writeExtensionLog(id, "info", "Contribution-only extension activated (no main entry).");
    emitCommandsChanged();
    return;
  }

  let code: string;
  try {
    code = await readExtensionMain(id);
  } catch (error) {
    states.set(id, "error");
    emitCommandsChanged();
    throw error;
  }
  const host = new ExtensionHost(extension, makeBridge(extension));
  hosts.set(id, host);
  try {
    await host.start(code);
  } catch (error) {
    states.set(id, "error");
    emitCommandsChanged();
    host.dispose();
    hosts.delete(id);
    throw error;
  }
}

export async function deactivateExtension(id: string): Promise<void> {
  const host = hosts.get(id);
  if (host) {
    await host.deactivate();
    hosts.delete(id);
  }
  for (const key of Array.from(registrationCommands.keys())) {
    if (registrationCommands.get(key)?.extensionId === id) {
      registrationCommands.delete(key);
    }
  }
  states.set(id, "inactive");
  emitCommandsChanged();
}

export function disposeExtensionHost(id: string): void {
  const host = hosts.get(id);
  if (host) {
    host.dispose();
    hosts.delete(id);
  }
  for (const key of Array.from(registrationCommands.keys())) {
    if (registrationCommands.get(key)?.extensionId === id) {
      registrationCommands.delete(key);
    }
  }
  states.set(id, "inactive");
  emitCommandsChanged();
}

export async function initializeExtensionRuntime(): Promise<void> {
  if (initialization) return initialization;
  initialization = (async () => {
    if (!workspaceService.isTauri()) return;
    try {
      const installed = await listInstalledExtensions();
      installedCache = installed;
      emitCommandsChanged();
      await Promise.allSettled(
        installed
          .filter(
            (extension) =>
              extension.enabled &&
              extension.manifest.main &&
              activationEventsMatch(extension, "onStartupFinished")
          )
          .map((extension) => activateExtension(extension.id))
      );
    } catch (error) {
      console.warn("Could not initialize extension runtime:", error);
    }
  })();
  await initialization;
}

export async function notifyLanguageActivation(language: string | undefined): Promise<void> {
  if (!language) return;
  const event = `onLanguage:${language.toLowerCase()}`;
  const toActivate = installedCache.filter(
    (extension) =>
      extension.enabled &&
      extension.manifest.main &&
      activationEventsMatch(extension, event) &&
      getRuntimeState(extension.id) !== "active"
  );
  await Promise.allSettled(toActivate.map((extension) => activateExtension(extension.id)));
}

export async function executeExtensionCommand(
  command: string,
  args: unknown[] = []
): Promise<unknown> {
  const entry = Array.from(registrationCommands.values()).find(
    (item) => item.command === command
  );
  let extensionId = entry?.extensionId;
  if (!extensionId) {
    for (const extension of installedCache) {
      if (!extension.enabled) continue;
      if (
        contributionCommands(extension).some(
          (contribution) => contribution.command === command
        )
      ) {
        extensionId = extension.id;
        break;
      }
    }
  }
  if (!extensionId) {
    if (builtinCommandHandler) return builtinCommandHandler(command, args);
    throw new Error(`Command '${command}' was not found.`);
  }
  const extension = extensionById(extensionId);
  if (!extension?.enabled) throw new Error(`Extension '${extensionId}' is disabled.`);
  if (!extension.manifest.main) {
    throw new Error(`Extension '${extensionId}' does not provide a runnable main entry.`);
  }
  if (!hosts.get(extensionId)?.isActive) {
    await activateExtension(extensionId);
  }
  const host = hosts.get(extensionId);
  if (!host) throw new Error(`Extension '${extensionId}' is not active.`);
  return host.invokeCommand(command, args);
}

export function resetExtensionRuntimeForTests(): void {
  for (const host of hosts.values()) host.dispose();
  hosts.clear();
  registrationCommands.clear();
  states.clear();
  installedCache = [];
  initialization = null;
  emitCommandsChanged();
}
