export interface WorkspaceFile {
  path: string;
  isDirectory: boolean;
}

export type ApprovalDecision = "approved" | "rejected";
