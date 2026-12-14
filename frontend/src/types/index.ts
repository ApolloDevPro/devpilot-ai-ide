export type ColorTheme = "dark" | "light";

export type FileEncoding = "utf8" | "utf8-bom" | "utf16le" | "utf16be";

export type FileEol = "lf" | "crlf" | "cr";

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
  encoding?: FileEncoding;
  eol?: FileEol;
}

export interface CursorPosition {
  line: number;
  column: number;
}

export type ApprovalDecision = "approved" | "rejected";
