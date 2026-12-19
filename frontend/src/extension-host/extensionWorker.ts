// Dedicated worker that executes third-party extension JavaScript away from the
// renderer DOM. The worker exposes only the devpilot API; every call is
// forwarded to the host process where permissions and workspace boundaries are
// enforced. This is an isolation boundary, not a complete OS-level sandbox.

import type { ExtensionManifest } from "../types/extensions";
import type {
  ApiCallFromWorker,
  HostToWorkerMessage,
  WorkerToHostMessage,
} from "./protocol";

const scope = self as unknown as {
  postMessage: (message: WorkerToHostMessage) => void;
  onmessage: ((event: MessageEvent<HostToWorkerMessage>) => void) | null;
  close: () => void;
};

try {
  Object.defineProperty(scope, "fetch", {
    value: () =>
      Promise.reject(new Error("Extensions cannot make network requests directly.")),
    configurable: false,
    writable: false,
  });
  Object.defineProperty(scope, "WebSocket", {
    value: undefined,
    configurable: false,
    writable: false,
  });
} catch {
  // Some worker hosts expose non-configurable globals; the API permission
  // bridge still blocks DevPilot capabilities.
}

let extensionId = "";
let pendingCalls = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (error: Error) => void }
>();
let nextCallId = 1;
let commandHandlers = new Map<string, (...args: unknown[]) => unknown>();
let deactivateCallback: (() => unknown) | undefined;
let activated = false;

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return "Unknown extension error";
  }
}

function postLog(level: "info" | "warn" | "error", message: string, ...args: unknown[]) {
  const text = [message, ...args.map((value) => {
    if (typeof value === "string") return value;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  })].join(" ");
  scope.postMessage({
    type: "log",
    extensionId,
    level,
    message: text.slice(0, 4_000),
  });
}

function callApi(namespace: string, method: string, args: unknown[]): Promise<unknown> {
  const callId = nextCallId++;
  return new Promise((resolve, reject) => {
    pendingCalls.set(callId, { resolve, reject });
    const message: ApiCallFromWorker = {
      type: "api-call",
      extensionId,
      callId,
      namespace,
      method,
      args,
    };
    try {
      scope.postMessage(message);
    } catch (error) {
      pendingCalls.delete(callId);
      reject(new Error(`Could not serialize API arguments: ${errorMessage(error)}`));
    }
  });
}

function createApi() {
  const disposable = (dispose: () => void) => ({ dispose });

  const registerCommand = (
    command: string,
    callback: (...args: unknown[]) => unknown
  ) => {
    if (typeof command !== "string" || !command.trim()) {
      throw new Error("Command name must be a non-empty string.");
    }
    if (typeof callback !== "function") {
      throw new Error("Command callback must be a function.");
    }
    commandHandlers.set(command, callback);
    scope.postMessage({ type: "command-registered", extensionId, command });
    void callApi("commands", "registerCommand", [command]).catch((error) => {
      postLog("warn", `Could not register command ${command}: ${errorMessage(error)}`);
    });
    return disposable(() => {
      commandHandlers.delete(command);
      scope.postMessage({ type: "command-unregistered", extensionId, command });
    });
  };

  return {
    commands: {
      registerCommand,
      executeCommand: (command: string, ...args: unknown[]) =>
        callApi("commands", "executeCommand", [command, ...args]),
    },
    window: {
      showInformationMessage: (message: string) =>
        callApi("window", "showInformationMessage", [String(message)]).then(() => undefined),
      showWarningMessage: (message: string) =>
        callApi("window", "showWarningMessage", [String(message)]).then(() => undefined),
      showErrorMessage: (message: string) =>
        callApi("window", "showErrorMessage", [String(message)]).then(() => undefined),
    },
    workspace: {
      getWorkspaceFolders: () => callApi("workspace", "getWorkspaceFolders", []),
      readFile: (path: string) => callApi("workspace", "readFile", [path]),
      writeFile: (path: string, content: string) =>
        callApi("workspace", "writeFile", [path, content]),
      findFiles: (pattern: string) => callApi("workspace", "findFiles", [pattern]),
    },
    editor: {
      getActiveEditor: () => callApi("editor", "getActiveEditor", []),
      getSelectedText: () => callApi("editor", "getSelectedText", []),
      documentText: () => callApi("editor", "documentText", []),
      applyEdit: (content: string) => callApi("editor", "applyEdit", [content]),
    },
    terminal: {
      run: (command: string) => callApi("terminal", "run", [String(command)]),
    },
    languages: {
      registerDocumentFormattingEditProvider: (
        selector: unknown,
        _provider: unknown
      ) => {
        void callApi("languages", "registerDocumentFormattingEditProvider", [
          selector,
        ]).catch((error) => {
          postLog(
            "warn",
            `Could not register formatting provider: ${errorMessage(error)}`
          );
        });
        return disposable(() => undefined);
      },
    },
  };
}

function sandboxConsole() {
  return {
    log: (...args: unknown[]) => postLog("info", "[log]", ...args),
    info: (...args: unknown[]) => postLog("info", "[info]", ...args),
    warn: (...args: unknown[]) => postLog("warn", "[warn]", ...args),
    error: (...args: unknown[]) => postLog("error", "[error]", ...args),
    debug: (...args: unknown[]) => postLog("info", "[debug]", ...args),
  };
}

function resolveExports(moduleExports: unknown): {
  activate?: (...args: unknown[]) => unknown;
  deactivate?: () => unknown;
} {
  if (typeof moduleExports === "function") {
    return { activate: moduleExports as (...args: unknown[]) => unknown };
  }
  if (moduleExports && typeof moduleExports === "object") {
    const record = moduleExports as Record<string, unknown>;
    return {
      activate:
        typeof record.activate === "function"
          ? (record.activate as (...args: unknown[]) => unknown)
          : undefined,
      deactivate:
        typeof record.deactivate === "function"
          ? (record.deactivate as () => unknown)
          : undefined,
    };
  }
  return {};
}

async function activate(code: string, manifest: ExtensionManifest) {
  commandHandlers = new Map();
  deactivateCallback = undefined;
  activated = false;
  const api = createApi();
  const moduleObject = { exports: {} as unknown };
  const exportsObject = moduleObject.exports as Record<string, unknown>;
  const sourceName = `devpilot-extension://${extensionId}/main.js`;
  const factory = new Function(
    "module",
    "exports",
    "devpilot",
    "console",
    `"use strict";\n${code}\n//# sourceURL=${sourceName}`
  ) as (
    module: { exports: unknown },
    exports: Record<string, unknown>,
    devpilot: unknown,
    console: ReturnType<typeof sandboxConsole>
  ) => void;
  factory(moduleObject, exportsObject, api, sandboxConsole());
  const exported = resolveExports(moduleObject.exports);
  if (!exported.activate) {
    throw new Error(
      `Extension '${manifest.displayName || manifest.name}' does not export an activate() function.`
    );
  }
  deactivateCallback = exported.deactivate;
  const context = {
    extensionId,
    extensionPath: sourceName,
    subscriptions: [] as { dispose?: () => void }[],
  };
  await exported.activate(context);
  activated = true;
  postLog("info", "Extension activated");
  scope.postMessage({ type: "activated", extensionId });
}

scope.onmessage = async (event: MessageEvent<HostToWorkerMessage>) => {
  const message = event.data;
  if (!message || typeof message !== "object") return;

  if (message.type === "activate") {
    extensionId = message.extensionId;
    try {
      await activate(message.code, message.manifest);
    } catch (error) {
      postLog("error", `Activation failed: ${errorMessage(error)}`);
      scope.postMessage({
        type: "activation-error",
        extensionId,
        error: errorMessage(error),
      });
    }
    return;
  }

  if (message.type === "api-result") {
    const pending = pendingCalls.get(message.callId);
    if (!pending) return;
    pendingCalls.delete(message.callId);
    if (message.ok) pending.resolve(message.result);
    else pending.reject(new Error(message.error || "Extension API call failed."));
    return;
  }

  if (message.type === "invoke-command") {
    const handler = commandHandlers.get(message.command);
    if (!handler) {
      scope.postMessage({
        type: "command-result",
        requestId: message.requestId,
        ok: false,
        error: `Command '${message.command}' is not registered by this extension.`,
      });
      return;
    }
    try {
      const result = await handler(...message.args);
      let cloneable = result;
      try {
        structuredClone(result);
      } catch {
        cloneable = result === undefined ? undefined : String(result);
      }
      scope.postMessage({
        type: "command-result",
        requestId: message.requestId,
        ok: true,
        result: cloneable,
      });
    } catch (error) {
      scope.postMessage({
        type: "command-result",
        requestId: message.requestId,
        ok: false,
        error: errorMessage(error),
      });
    }
    return;
  }

  if (message.type === "deactivate" || message.type === "dispose") {
    if (message.type === "deactivate" && activated && deactivateCallback) {
      try {
        await deactivateCallback();
      } catch (error) {
        postLog("warn", `Deactivation failed: ${errorMessage(error)}`);
      }
    }
    commandHandlers.clear();
    activated = false;
    if (message.type === "dispose") {
      scope.postMessage({ type: "disposed", extensionId });
      scope.close();
    } else {
      scope.postMessage({ type: "deactivated", extensionId });
    }
  }
};

scope.postMessage({ type: "ready", extensionId });
