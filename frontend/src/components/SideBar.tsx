import Explorer from "./Explorer";
import type { FileIconTheme } from "./FileIcon";
import { WorkspaceFile } from "../types";

export type PrimaryView =
  | "explorer"
  | "search"
  | "source-control"
  | "run"
  | "extensions";

const VIEW_TITLES: Record<PrimaryView, string> = {
  explorer: "EXPLORER",
  search: "SEARCH",
  "source-control": "SOURCE CONTROL",
  run: "RUN AND DEBUG",
  extensions: "EXTENSIONS",
};

const PLACEHOLDERS: Record<Exclude<PrimaryView, "explorer">, string> = {
  search:
    "Search the workspace here. File search arrives in a later phase.",
  "source-control":
    "No source control provider is configured yet. Git integration arrives in Phase 6.",
  run: "Run and Debug configuration appears here once the debugger is integrated.",
  extensions:
    "The extension system is planned for Phase 9. No extensions are installed.",
};

interface SideBarProps {
  view: PrimaryView;
  tree: WorkspaceFile[];
  rootName: string;
  activePath: string | null;
  onOpenFile: (file: WorkspaceFile, pin: boolean) => void;
  onCreate: (
    parentPath: string,
    kind: "file" | "folder",
    name: string
  ) => void | Promise<void>;
  onRename: (file: WorkspaceFile, name: string) => void | Promise<void>;
  onDelete: (files: WorkspaceFile[]) => void | Promise<void>;
  onRefresh: () => void;
  workspaceLoading: boolean;
  workspaceErrors: string[];
  fileIconTheme: FileIconTheme;
}

// The Primary Side Bar hosts the dynamic views (Explorer, Search, Source
// Control, Run and Debug, Extensions). The Explorer is functional; the
// remaining views render informative placeholders.
export default function SideBar({
  view,
  tree,
  rootName,
  activePath,
  onOpenFile,
  onCreate,
  onRename,
  onDelete,
  onRefresh,
  workspaceLoading,
  workspaceErrors,
  fileIconTheme,
}: SideBarProps) {
  if (view === "explorer") {
    return (
      <Explorer
        tree={tree}
        rootName={rootName}
        activePath={activePath}
        onOpenFile={onOpenFile}
        onCreate={onCreate}
        onRename={onRename}
        onDelete={onDelete}
        onRefresh={onRefresh}
        workspaceLoading={workspaceLoading}
        workspaceErrors={workspaceErrors}
        fileIconTheme={fileIconTheme}
      />
    );
  }

  return (
    <div className="sidebar-shell">
      <div className="sidebar-heading">{VIEW_TITLES[view]}</div>
      <div className="sidebar-placeholder">{PLACEHOLDERS[view]}</div>
    </div>
  );
}
