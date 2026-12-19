import type { InstalledExtension } from "../../types/extensions";
import type {
  ApiCallFromWorker,
  HostToWorkerMessage,
  WorkerToHostMessage,
} from "../../extension-host/protocol";

export interface ExtensionHostBridge {
  handleApiCall(
    extension: InstalledExtension,
    namespace: string,
    method: string,
    args: unknown[]
  ): Promise<unknown>;
  onLog(extension: InstalledExtension, level: "info" | "warn" | "error", message: string): void;
  onCommandRegistered(extension: InstalledExtension, command: string): void;
  onCommandUnregistered(extension: InstalledExtension, command: string): void;
  onStateChange(
    extension: InstalledExtension,
    state: "starting" | "active" | "error" | "stopped",
    detail?: string
  ): void;
}

interface PendingCommand {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

export class ExtensionHost {
  private worker: Worker | null = null;
  private pendingCommands = new Map<number, PendingCommand>();
  private nextRequestId = 1;
  private disposed = false;
  private active = false;

  constructor(
    private readonly extension: InstalledExtension,
    private readonly bridge: ExtensionHostBridge
  ) {}

  get isActive(): boolean {
    return this.active;
  }

  async start(code: string): Promise<void> {
    if (this.disposed) throw new Error("Extension host has been disposed.");
    if (this.worker) this.dispose();
    this.disposed = false;
    this.bridge.onStateChange(this.extension, "starting");
    const worker = new Worker(
      new URL("../../extension-host/extensionWorker.ts", import.meta.url),
      {
        type: "module",
        name: `devpilot-extension-${this.extension.id}`,
      }
    );
    this.worker = worker;

    const activation = new Promise<void>((resolve, reject) => {
      let settled = false;
      const settle = (callback: () => void) => {
        if (settled) return;
        settled = true;
        callback();
      };
      const timer = window.setTimeout(() => {
        settle(() =>
          reject(new Error(`Extension '${this.extension.id}' timed out during activation.`))
        );
      }, 15_000);

      worker.onmessage = (event: MessageEvent<WorkerToHostMessage>) => {
        const message = event.data;
        if (!message || typeof message !== "object") return;
        if (message.type === "ready" && message.extensionId !== this.extension.id) {
          return;
        }
        if (message.type === "activated") {
          window.clearTimeout(timer);
          this.active = true;
          this.bridge.onStateChange(this.extension, "active");
          settle(() => resolve());
          return;
        }
        if (message.type === "activation-error") {
          window.clearTimeout(timer);
          this.active = false;
          this.bridge.onStateChange(this.extension, "error", message.error);
          settle(() => reject(new Error(message.error)));
          return;
        }
        if (message.type === "api-call") {
          void this.handleApiCall(message);
          return;
        }
        if (message.type === "log") {
          this.bridge.onLog(this.extension, message.level, message.message);
          return;
        }
        if (message.type === "command-registered") {
          this.bridge.onCommandRegistered(this.extension, message.command);
          return;
        }
        if (message.type === "command-unregistered") {
          this.bridge.onCommandUnregistered(this.extension, message.command);
          return;
        }
        if (message.type === "command-result") {
          const pending = this.pendingCommands.get(message.requestId);
          if (!pending) return;
          this.pendingCommands.delete(message.requestId);
          if (message.ok) pending.resolve(message.result);
          else pending.reject(new Error(message.error || "Extension command failed."));
          return;
        }
        if (message.type === "deactivated" || message.type === "disposed") {
          this.active = false;
        }
      };

      worker.onerror = (event) => {
        const detail = event.message || "Extension host worker crashed.";
        window.clearTimeout(timer);
        this.active = false;
        this.bridge.onStateChange(this.extension, "error", detail);
        settle(() => reject(new Error(detail)));
      };

      const message: HostToWorkerMessage = {
        type: "activate",
        extensionId: this.extension.id,
        code,
        manifest: this.extension.manifest,
      };
      worker.postMessage(message);
    });

    await activation;
  }

  private async handleApiCall(message: ApiCallFromWorker): Promise<void> {
    if (!this.worker || message.extensionId !== this.extension.id) return;
    try {
      const result = await this.bridge.handleApiCall(
        this.extension,
        message.namespace,
        message.method,
        message.args
      );
      if (!this.worker || this.disposed) return;
      const response: HostToWorkerMessage = {
        type: "api-result",
        callId: message.callId,
        ok: true,
        result,
      };
      this.worker.postMessage(response);
    } catch (error) {
      if (!this.worker || this.disposed) return;
      const response: HostToWorkerMessage = {
        type: "api-result",
        callId: message.callId,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
      this.worker.postMessage(response);
    }
  }

  invokeCommand(command: string, args: unknown[]): Promise<unknown> {
    if (!this.worker || !this.active || this.disposed) {
      return Promise.reject(
        new Error(`Extension '${this.extension.id}' is not active.`)
      );
    }
    const requestId = this.nextRequestId++;
    return new Promise((resolve, reject) => {
      this.pendingCommands.set(requestId, { resolve, reject });
      const message: HostToWorkerMessage = {
        type: "invoke-command",
        requestId,
        command,
        args,
      };
      this.worker?.postMessage(message);
    });
  }

  async deactivate(): Promise<void> {
    if (!this.worker || this.disposed) return;
    try {
      await this.invokeDeactivate();
    } catch {
      // Force termination below; deactivation must never keep an extension alive.
    } finally {
      this.terminate();
    }
  }

  private invokeDeactivate(): Promise<void> {
    if (!this.worker) return Promise.resolve();
    return new Promise((resolve) => {
      const worker = this.worker;
      if (!worker) return resolve();
      const timer = window.setTimeout(() => resolve(), 1_500);
      const previousOnMessage = worker.onmessage;
      worker.onmessage = (event: MessageEvent<WorkerToHostMessage>) => {
        if (event.data?.type === "deactivated" || event.data?.type === "disposed") {
          window.clearTimeout(timer);
          worker.onmessage = previousOnMessage;
          resolve();
          return;
        }
        previousOnMessage?.call(worker, event);
      };
      const message: HostToWorkerMessage = { type: "deactivate" };
      worker.postMessage(message);
    });
  }

  private terminate(): void {
    this.active = false;
    for (const pending of this.pendingCommands.values()) {
      pending.reject(new Error("Extension host stopped."));
    }
    this.pendingCommands.clear();
    if (this.worker) {
      try {
        const message: HostToWorkerMessage = { type: "dispose" };
        this.worker.postMessage(message);
      } catch {
        // The worker may already be dead.
      }
      this.worker.terminate();
      this.worker = null;
    }
    this.bridge.onStateChange(this.extension, "stopped");
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.terminate();
  }
}
