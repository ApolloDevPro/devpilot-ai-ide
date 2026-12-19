import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface TerminalOutputPayload {
  terminalId: string;
  data: number[];
}

export interface TerminalExitPayload {
  terminalId: string;
}

export interface TerminalProfile {
  id: string;
  label: string;
  isDefault: boolean;
}

export function listTerminalProfiles(): Promise<TerminalProfile[]> {
  return invoke<TerminalProfile[]>("list_terminal_profiles");
}

export interface TerminalLaunchOptions {
  cwd?: string;
  env?: Record<string, string>;
  args?: string[];
}

export function startTerminal(
  terminalId: string,
  shellProfile: string,
  cols: number,
  rows: number,
  options: TerminalLaunchOptions = {}
): Promise<void> {
  const environment = options.env && Object.keys(options.env).length > 0 ? options.env : null;
  return invoke<void>("start_terminal", {
    terminalId,
    shellProfile,
    cols,
    rows,
    cwd: options.cwd ?? null,
    env: environment,
    args: options.args && options.args.length > 0 ? options.args : null,
  });
}

export function writeTerminal(terminalId: string, data: string): Promise<void> {
  return invoke<void>("write_terminal", { terminalId, data });
}

export function resizeTerminal(terminalId: string, cols: number, rows: number): Promise<void> {
  return invoke<void>("resize_terminal", { terminalId, cols, rows });
}

export function closeTerminal(terminalId: string): Promise<void> {
  return invoke<void>("close_terminal", { terminalId });
}

export function openExternalUrl(url: string): Promise<void> {
  return invoke<void>("open_external_url", { url });
}

export function onTerminalOutput(
  handler: (payload: TerminalOutputPayload) => void
): Promise<() => void> {
  return listen<TerminalOutputPayload>("terminal://output", (event) => handler(event.payload));
}

export function onTerminalExit(
  handler: (payload: TerminalExitPayload) => void
): Promise<() => void> {
  return listen<TerminalExitPayload>("terminal://exit", (event) => handler(event.payload));
}
