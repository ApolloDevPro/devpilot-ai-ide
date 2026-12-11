import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  File,
  FilePlus,
  Folder,
  FolderPlus,
  RefreshCw,
} from "lucide-react";
import { WorkspaceFile } from "../types";
import FileIcon, { type FileIconTheme } from "./FileIcon";

type CreateKind = "file" | "folder";

interface CreateState {
  parentPath: string;
  kind: CreateKind;
}

interface ContextMenuState {
  x: number;
  y: number;
  file: WorkspaceFile;
}

interface InlineFieldProps {
  initial: string;
  placeholder?: string;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}

function InlineField({ initial, placeholder, onSubmit, onCancel }: InlineFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const settled = useRef(false);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    const dot = initial.lastIndexOf(".");
    if (dot > 0) input.setSelectionRange(0, dot);
    else input.select();
  }, [initial]);

  const commit = () => {
    if (settled.current) return;
    settled.current = true;
    const value = inputRef.current?.value.trim() ?? "";
    if (value) onSubmit(value);
    else onCancel();
  };

  const cancel = () => {
    if (settled.current) return;
    settled.current = true;
    onCancel();
  };

  return (
    <input
      ref={inputRef}
      className="tree-inline-input"
      defaultValue={initial}
      placeholder={placeholder}
      spellCheck={false}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        } else if (event.key === "Escape") {
          event.preventDefault();
          cancel();
        }
      }}
      onBlur={commit}
    />
  );
}

const flattenVisible = (
  nodes: WorkspaceFile[],
  expanded: Record<string, boolean>,
  acc: WorkspaceFile[] = []
) => {
  for (const node of nodes) {
    acc.push(node);
    if (node.isDirectory && node.children && (expanded[node.path] ?? true)) {
      flattenVisible(node.children, expanded, acc);
    }
  }
  return acc;
};

const findNode = (nodes: WorkspaceFile[], path: string): WorkspaceFile | null => {
  for (const node of nodes) {
    if (node.path === path) return node;
    if (node.children) {
      const found = findNode(node.children, path);
      if (found) return found;
    }
  }
  return null;
};

const findParent = (
  nodes: WorkspaceFile[],
  target: string,
  parent: WorkspaceFile | null = null
): WorkspaceFile | null => {
  for (const node of nodes) {
    if (node.path === target) return parent;
    if (node.children) {
      const found = findParent(node.children, target, node);
      if (found) return found;
    }
  }
  return null;
};

const allDirectoryPaths = (nodes: WorkspaceFile[], acc: string[] = []) => {
  for (const node of nodes) {
    if (node.isDirectory) {
      acc.push(node.path);
      if (node.children) allDirectoryPaths(node.children, acc);
    }
  }
  return acc;
};

interface TreeProps {
  nodes: WorkspaceFile[];
  depth: number;
  activePath: string | null;
  selected: Set<string>;
  expanded: Record<string, boolean>;
  creating: CreateState | null;
  renaming: string | null;
  onRowClick: (event: React.MouseEvent, file: WorkspaceFile) => void;
  onRowDoubleClick: (file: WorkspaceFile) => void;
  onToggle: (path: string) => void;
  onContextMenu: (event: React.MouseEvent, file: WorkspaceFile) => void;
  onCreateSubmit: (value: string) => void;
  onRenameSubmit: (file: WorkspaceFile, value: string) => void;
  onCancelInline: () => void;
  fileIconTheme: FileIconTheme;
}

function Tree({
  nodes,
  depth,
  activePath,
  selected,
  expanded,
  creating,
  renaming,
  onRowClick,
  onRowDoubleClick,
  onToggle,
  onContextMenu,
  onCreateSubmit,
  onRenameSubmit,
  onCancelInline,
  fileIconTheme,
}: TreeProps) {
  return (
    <div className="file-tree">
      {nodes.map((file) => {
        const isOpen = expanded[file.path] ?? true;
        const isSelected = selected.has(file.path);
        const isActive = !file.isDirectory && file.path === activePath;
        const indent = 8 + depth * 14;
        const isRenaming = renaming === file.path;

        return (
          <div key={file.path}>
            <div
              className={`tree-row${file.isDirectory ? " directory" : ""}${isSelected || isActive ? " active" : ""}${isRenaming ? " renaming" : ""}`}
              style={{ paddingLeft: indent }}
              title={file.path}
              role="treeitem"
              aria-expanded={file.isDirectory ? isOpen : undefined}
              aria-selected={isSelected || isActive}
              data-tree-path={file.path}
              onClick={(event) => onRowClick(event, file)}
              onDoubleClick={() => onRowDoubleClick(file)}
              onContextMenu={(event) => onContextMenu(event, file)}
            >
              {file.isDirectory ? (
                <span
                  className="tree-chevron"
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggle(file.path);
                  }}
                >
                  {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </span>
              ) : (
                <span className="tree-chevron-spacer" />
              )}
              <FileIcon
                name={file.name}
                isDirectory={file.isDirectory}
                expanded={isOpen}
                isRoot={depth === 0}
                theme={fileIconTheme}
              />
              {isRenaming ? (
                <InlineField
                  initial={file.name}
                  onSubmit={(value) => onRenameSubmit(file, value)}
                  onCancel={onCancelInline}
                />
              ) : (
                <span className="tree-name">{file.name}</span>
              )}
            </div>
            {file.isDirectory && isOpen && (
              <div>
                {creating && creating.parentPath === file.path && (
                  <div
                    className="tree-row directory inline-row"
                    style={{ paddingLeft: 8 + (depth + 1) * 14 }}
                    onClick={(event) => event.stopPropagation()}
                  >
                    <span className="tree-chevron-spacer" />
                    {creating.kind === "folder" ? <Folder size={14} /> : <File size={14} />}
                    <InlineField
                      initial=""
                      placeholder={creating.kind === "folder" ? "Folder name" : "File name"}
                      onSubmit={onCreateSubmit}
                      onCancel={onCancelInline}
                    />
                  </div>
                )}
                {file.children && file.children.length > 0 && (
                  <Tree
                    nodes={file.children}
                    depth={depth + 1}
                    activePath={activePath}
                    selected={selected}
                    expanded={expanded}
                    creating={creating}
                    renaming={renaming}
                    onRowClick={onRowClick}
                    onRowDoubleClick={onRowDoubleClick}
                    onToggle={onToggle}
                    onContextMenu={onContextMenu}
                    onCreateSubmit={onCreateSubmit}
                    onRenameSubmit={onRenameSubmit}
                    onCancelInline={onCancelInline}
                    fileIconTheme={fileIconTheme}
                  />
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export interface ExplorerProps {
  tree: WorkspaceFile[];
  rootName: string;
  activePath: string | null;
  onOpenFile: (file: WorkspaceFile, pin: boolean) => void;
  onCreate: (parentPath: string, kind: CreateKind, name: string) => void | Promise<void>;
  onRename: (file: WorkspaceFile, name: string) => void | Promise<void>;
  onDelete: (files: WorkspaceFile[]) => void | Promise<void>;
  onRefresh: () => void;
  workspaceLoading: boolean;
  workspaceErrors: string[];
  fileIconTheme: FileIconTheme;
}

export default function Explorer({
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
}: ExplorerProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [creating, setCreating] = useState<CreateState | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const rootPath = tree[0]?.path ?? null;

  useEffect(() => {
    if (!activePath || !findNode(tree, activePath)) return;
    setSelected((current) =>
      current.size === 1 && current.has(activePath) ? current : new Set([activePath])
    );
    setAnchor(activePath);
  }, [activePath, tree]);

  const toggle = (path: string) =>
    setExpanded((current) => ({ ...current, [path]: !(current[path] ?? true) }));

  const collapseAll = () => {
    const next: Record<string, boolean> = {};
    allDirectoryPaths(tree).forEach((path) => {
      next[path] = false;
    });
    setExpanded(next);
  };

  const beginCreate = (parentPath: string, kind: CreateKind) => {
    setRenaming(null);
    setCreating({ parentPath, kind });
    setExpanded((current) => ({ ...current, [parentPath]: true }));
  };

  const beginRename = (file: WorkspaceFile) => {
    if (file.path === rootPath) return;
    setCreating(null);
    setSelected(new Set([file.path]));
    setAnchor(file.path);
    setRenaming(file.path);
  };

  const cancelInline = () => {
    setCreating(null);
    setRenaming(null);
  };

  const submitCreate = (value: string) => {
    const target = creating;
    if (!target) return;
    setCreating(null);
    void onCreate(target.parentPath, target.kind, value);
  };

  const submitRename = (file: WorkspaceFile, value: string) => {
    setRenaming(null);
    if (value && value !== file.name) void onRename(file, value);
  };

  const selectPath = (path: string) => {
    setSelected(new Set([path]));
    setAnchor(path);
    requestAnimationFrame(() => {
      const rows =
        containerRef.current?.querySelectorAll<HTMLElement>("[data-tree-path]") ?? [];
      for (const row of Array.from(rows)) {
        if (row.dataset.treePath === path) {
          row.scrollIntoView({ block: "nearest" });
          break;
        }
      }
    });
  };

  const handleRowClick = (event: React.MouseEvent, file: WorkspaceFile) => {
    containerRef.current?.focus();
    if (event.ctrlKey || event.metaKey) {
      setSelected((current) => {
        const next = new Set(current);
        if (next.has(file.path)) next.delete(file.path);
        else next.add(file.path);
        return next;
      });
      setAnchor(file.path);
      return;
    }
    if (event.shiftKey && anchor) {
      const order = flattenVisible(tree, expanded).map((node) => node.path);
      const from = order.indexOf(anchor);
      const to = order.indexOf(file.path);
      if (from >= 0 && to >= 0) {
        const [lo, hi] = from < to ? [from, to] : [to, from];
        setSelected(new Set(order.slice(lo, hi + 1)));
        return;
      }
    }
    setSelected(new Set([file.path]));
    setAnchor(file.path);
    if (!file.isDirectory) onOpenFile(file, false);
  };

  const handleRowDoubleClick = (file: WorkspaceFile) => {
    if (file.isDirectory) toggle(file.path);
    else onOpenFile(file, true);
  };

  const openMenu = (event: React.MouseEvent, file: WorkspaceFile) => {
    event.preventDefault();
    event.stopPropagation();
    if (!selected.has(file.path)) {
      setSelected(new Set([file.path]));
      setAnchor(file.path);
    }
    const width = 200;
    const height = file.isDirectory ? 168 : 118;
    setMenu({
      x: Math.min(event.clientX, window.innerWidth - width),
      y: Math.min(event.clientY, window.innerHeight - height),
      file,
    });
  };

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const runFromMenu = (action: () => void) => {
    setMenu(null);
    action();
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (creating || renaming) return;
    const order = flattenVisible(tree, expanded);
    if (order.length === 0) return;
    const [onlyPath] = Array.from(selected);
    const currentNode = selected.size === 1 && onlyPath ? findNode(tree, onlyPath) : null;
    const currentIndex = currentNode
      ? order.findIndex((node) => node.path === currentNode.path)
      : -1;

    if (event.key === "F2") {
      if (currentNode && currentNode.path !== rootPath) {
        event.preventDefault();
        beginRename(currentNode);
      }
      return;
    }

    if (event.key === "Delete") {
      const targets = order.filter((node) => selected.has(node.path) && node.path !== rootPath);
      if (targets.length > 0) {
        event.preventDefault();
        setSelected(new Set());
        void onDelete(targets);
      }
      return;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      let nextIndex: number;
      if (currentIndex < 0) nextIndex = 0;
      else if (event.key === "ArrowDown")
        nextIndex = Math.min(currentIndex + 1, order.length - 1);
      else nextIndex = Math.max(currentIndex - 1, 0);
      const next = order[nextIndex];
      if (next) selectPath(next.path);
      return;
    }

    if (event.key === "ArrowRight") {
      if (!currentNode) return;
      event.preventDefault();
      if (currentNode.isDirectory) {
        if (!(expanded[currentNode.path] ?? true)) {
          setExpanded((current) => ({ ...current, [currentNode.path]: true }));
        } else if (currentIndex >= 0 && currentIndex + 1 < order.length) {
          const next = order[currentIndex + 1];
          if (next) selectPath(next.path);
        }
      }
      return;
    }

    if (event.key === "ArrowLeft") {
      if (!currentNode) return;
      event.preventDefault();
      if (currentNode.isDirectory && (expanded[currentNode.path] ?? true)) {
        setExpanded((current) => ({ ...current, [currentNode.path]: false }));
      } else {
        const parent = findParent(tree, currentNode.path);
        if (parent) selectPath(parent.path);
      }
      return;
    }

    if (event.key === "Enter") {
      if (!currentNode) return;
      event.preventDefault();
      if (currentNode.isDirectory) toggle(currentNode.path);
      else onOpenFile(currentNode, true);
      return;
    }

    if (event.key === "Escape") {
      cancelInline();
      setMenu(null);
    }
  };

  return (
    <div
      className="explorer-shell"
      ref={containerRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
    >
      <div className="explorer-heading">
        <span className="explorer-heading-title">EXPLORER</span>
      </div>
      <div className="workspace-row">
        <ChevronDown size={14} className="workspace-chevron" />
        <span className="workspace-name" title={rootName}>
          {rootName}
        </span>
        <div className="workspace-actions">
          <button
            type="button"
            title="New File…"
            aria-label="New File"
            onClick={() => rootPath && beginCreate(rootPath, "file")}
          >
            <FilePlus size={14} />
          </button>
          <button
            type="button"
            title="New Folder…"
            aria-label="New Folder"
            onClick={() => rootPath && beginCreate(rootPath, "folder")}
          >
            <FolderPlus size={14} />
          </button>
          <button
            type="button"
            title="Refresh Explorer"
            aria-label="Refresh Explorer"
            onClick={onRefresh}
          >
            <RefreshCw size={14} />
          </button>
          <button
            type="button"
            title="Collapse Folders in Explorer"
            aria-label="Collapse Folders in Explorer"
            onClick={collapseAll}
          >
            <ChevronsDownUp size={14} />
          </button>
        </div>
      </div>
      {workspaceLoading && (
        <div className="workspace-loading" role="status" aria-live="polite">
          Loading workspace…
        </div>
      )}
      {workspaceErrors.length > 0 && (
        <div className="workspace-errors" role="alert">
          <strong>Some workspace items could not be read:</strong>
          <ul>
            {workspaceErrors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </div>
      )}
      {tree.length === 0 ? (
        <div className="explorer-empty">
          {workspaceLoading
            ? "Loading the workspace tree…"
            : workspaceErrors.length > 0
            ? "The workspace tree could not be loaded. See the error details above."
            : "You have not yet opened a folder. Use File › Open Folder… to start."}
        </div>
      ) : (
        <Tree
          nodes={tree}
          depth={0}
          activePath={activePath}
          selected={selected}
          expanded={expanded}
          creating={creating}
          renaming={renaming}
          onRowClick={handleRowClick}
          onRowDoubleClick={handleRowDoubleClick}
          onToggle={toggle}
          onContextMenu={openMenu}
          onCreateSubmit={submitCreate}
          onRenameSubmit={submitRename}
          onCancelInline={cancelInline}
          fileIconTheme={fileIconTheme}
        />
      )}

      {menu && (
        <div
          className="context-menu"
          style={{ top: menu.y, left: menu.x }}
          role="menu"
          onMouseDown={(event) => event.stopPropagation()}
        >
          {menu.file.isDirectory && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => runFromMenu(() => beginCreate(menu.file.path, "file"))}
              >
                New File…
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => runFromMenu(() => beginCreate(menu.file.path, "folder"))}
              >
                New Folder…
              </button>
              <div className="context-menu-separator" />
            </>
          )}
          {menu.file.path !== rootPath && (
            <button
              type="button"
              role="menuitem"
              onClick={() => runFromMenu(() => beginRename(menu.file))}
            >
              Rename
              <span className="context-menu-shortcut">F2</span>
            </button>
          )}
          {menu.file.path !== rootPath && (
            <button
              type="button"
              role="menuitem"
              className="danger"
              onClick={() => runFromMenu(() => void onDelete([menu.file]))}
            >
              Delete
              <span className="context-menu-shortcut">Del</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
