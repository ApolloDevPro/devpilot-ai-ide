import Explorer from "./Explorer";
import SearchPanel from "./SearchPanel";
import SourceControlPanel from "./SourceControlPanel";
import RunPanel from "./RunPanel";
import ExtensionsSidebar from "./extensions/ExtensionsSidebar";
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
  onOpenExtension: (target: import("../types/extensions").ExtensionEditorTarget) => void;
}

// The Primary Side Bar hosts the dynamic views (Explorer, Search, Source
// Control, Run and Debug, Extensions). Each view is backed by its own service
// layer; Extensions uses the extension manager and runtime.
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
  onOpenExtension,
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
    <ExtensionsSidebar
      workspaceRoot={workspaceRoot}
      tree={tree}
      onOpenExtension={onOpenExtension}
    />
  );
}
