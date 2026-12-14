import Explorer from "./Explorer";
import SearchPanel from "./SearchPanel";
import SourceControlPanel from "./SourceControlPanel";
import RunPanel from "./RunPanel";
import type { FileIconTheme } from "./FileIcon";
import type { SearchMatch } from "../services/workspace";
import type { TaskDescriptor, Toolchain } from "../services/run";
import { WorkspaceFile, type OpenFile } from "../types";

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

const PLACEHOLDERS: Record<
  Exclude<PrimaryView, "explorer" | "search" | "source-control" | "run">,
  string
> = {
  extensions:
    "The extension system is planned for Phase 9. No extensions are installed.",
};

interface SideBarProps {
  view: PrimaryView;
  tree: WorkspaceFile[];
  rootName: string;
  workspaceRoot: string | null;
  activePath: string | null;
  activeFile: OpenFile | null;
  onOpenFile: (file: WorkspaceFile, pin: boolean) => void;
  onOpenSearchMatch: (match: SearchMatch) => void;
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
  toolchains: Toolchain[];
  toolchainsLoading: boolean;
  runningLabel: string | null;
  onRefreshToolchains: () => void;
  onRunActiveFile: () => void;
  onBuildActiveFile: () => void;
  onCancelTask: () => void;
  onRunCustomTask: (task: TaskDescriptor) => void;
  onShowOutput: () => void;
}

// The Primary Side Bar hosts the dynamic views (Explorer, Search, Source
// Control, Run and Debug, Extensions). Explorer, Search, Source Control and
// Run are functional; Extensions renders an informative placeholder.
export default function SideBar({
  view,
  tree,
  rootName,
  workspaceRoot,
  activePath,
  activeFile,
  onOpenFile,
  onOpenSearchMatch,
  onCreate,
  onRename,
  onDelete,
  onRefresh,
  workspaceLoading,
  workspaceErrors,
  fileIconTheme,
  toolchains,
  toolchainsLoading,
  runningLabel,
  onRefreshToolchains,
  onRunActiveFile,
  onBuildActiveFile,
  onCancelTask,
  onRunCustomTask,
  onShowOutput,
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

  if (view === "search") {
    return (
      <SearchPanel
        workspaceRoot={workspaceRoot}
        fileIconTheme={fileIconTheme}
        onOpenMatch={onOpenSearchMatch}
      />
    );
  }

  if (view === "source-control") {
    return <SourceControlPanel workspaceRoot={workspaceRoot} />;
  }

  if (view === "run") {
    return (
      <RunPanel
        workspaceRoot={workspaceRoot}
        activeFile={activeFile}
        toolchains={toolchains}
        toolchainsLoading={toolchainsLoading}
        runningLabel={runningLabel}
        onRefreshToolchains={onRefreshToolchains}
        onRunActiveFile={onRunActiveFile}
        onBuildActiveFile={onBuildActiveFile}
        onCancel={onCancelTask}
        onRunTask={onRunCustomTask}
        onShowOutput={onShowOutput}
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
