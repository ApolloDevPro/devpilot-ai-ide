// Native workspace bridge backed by the Tauri shell commands in
// src-tauri/src/lib.rs. These calls are only available inside the desktop
// window; see isTauri().
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface DirEntry {
  name: string;
  path: string;
  isDir: boolean;
}

export interface FileData {
  content: string;
  hash: string;
}

export interface WriteResult {
  hash: string;
}

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function pickFolder(): Promise<string | null> {
  return invoke<string | null>("pick_folder");
}

export function pickSavePath(defaultName: string): Promise<string | null> {
  return invoke<string | null>("pick_save_path", { defaultName });
}

export function setWorkspace(root: string): Promise<void> {
  return invoke<void>("set_workspace", { root });
}

export function readDir(path: string): Promise<DirEntry[]> {
  return invoke<DirEntry[]>("read_dir", { path });
}

export function readFile(path: string, allowOutside = false): Promise<FileData> {
  return invoke<FileData>("read_file", { path, allowOutside });
}

export function pathExists(path: string): Promise<boolean> {
  return invoke<boolean>("path_exists", { path });
}

export function writeFile(
  path: string,
  content: string,
  expectedHash: string | null,
  allowOutside = false
): Promise<WriteResult> {
  return invoke<WriteResult>("write_file", { path, content, expectedHash, allowOutside });
}

export function createFile(path: string): Promise<void> {
  return invoke<void>("create_file", { path });
}

export function createDir(path: string): Promise<void> {
  return invoke<void>("create_dir", { path });
}

export function renamePath(from: string, to: string): Promise<void> {
  return invoke<void>("rename_path", { from, to });
}

export function deletePath(path: string): Promise<void> {
  return invoke<void>("delete_path", { path });
}

export function watchWorkspace(root: string): Promise<void> {
  return invoke<void>("watch_workspace", { root });
}

export function onFsChange(handler: (paths: string[]) => void): Promise<() => void> {
  return listen<string[]>("workspace://fs-change", (event) => handler(event.payload));
}
