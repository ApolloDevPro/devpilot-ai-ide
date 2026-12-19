import type { ExtensionManifest } from "../types/extensions";

export interface ActivateMessage {
  type: "activate";
  extensionId: string;
  code: string;
  manifest: ExtensionManifest;
}

export interface ApiCallFromWorker {
  type: "api-call";
  extensionId: string;
  callId: number;
  namespace: string;
  method: string;
  args: unknown[];
}

export type WorkerToHostMessage =
  | { type: "ready"; extensionId: string }
  | { type: "activated"; extensionId: string }
  | { type: "activation-error"; extensionId: string; error: string }
  | ApiCallFromWorker
  | { type: "command-registered"; extensionId: string; command: string }
  | { type: "command-unregistered"; extensionId: string; command: string }
  | { type: "log"; extensionId: string; level: "info" | "warn" | "error"; message: string }
  | {
      type: "command-result";
      requestId: number;
      ok: boolean;
      result?: unknown;
      error?: string;
    }
  | { type: "deactivated"; extensionId: string }
  | { type: "disposed"; extensionId: string };

export type HostToWorkerMessage =
  | ActivateMessage
  | {
      type: "api-result";
      callId: number;
      ok: boolean;
      result?: unknown;
      error?: string;
    }
  | {
      type: "invoke-command";
      requestId: number;
      command: string;
      args: unknown[];
    }
  | { type: "deactivate" }
  | { type: "dispose" };
