export type ColorTheme = "dark" | "light";

export interface WorkspaceFile {
  path: string;
  name: string;
  isDirectory: boolean;
  children?: WorkspaceFile[];
}

export interface OpenFile {
  path: string;
  name: string;
  content: string;
  language: string;
  modified: boolean;
  preview?: boolean;
  savedHash?: string;
  externalChange?: boolean;
  deletedFromDisk?: boolean;
  outsideWorkspace?: boolean;
}

export interface CursorPosition {
  line: number;
  column: number;
}

export type ApprovalDecision = "approved" | "rejected";
