import { useEffect, useState } from "react";
import MonacoEditor from "@monaco-editor/react";
import type { ColorTheme, OpenFile } from "../types";
import FileIcon, { type FileIconTheme } from "./FileIcon";

interface TabMenuState {
  x: number;
  y: number;
  path: string;
}

interface EditorProps {
  openFiles: OpenFile[];
  activePath: string | null;
  onChange: (path: string, content: string) => void;
  onActivate: (path: string) => void;
  onClose: (path: string) => void;
  onCloseOthers: (path: string) => void;
  onCloseAll: () => void;
  onReorder: (from: string, to: string) => void;
  onRename: (path: string) => void;
  onCursorPosition: (line: number, column: number) => void;
  onOpenFolder?: () => void;
  showWelcome: boolean;
  recentWorkspaces: string[];
  onOpenRecent: (path: string) => void;
  onReloadExternalChange: () => void;
  onKeepLocalVersion: () => void;
  fileIconTheme: FileIconTheme;
  colorTheme: ColorTheme;
}

export default function Editor({
  openFiles,
  activePath,
  onChange,
  onActivate,
  onClose,
  onCloseOthers,
  onCloseAll,
  onReorder,
  onRename,
  onCursorPosition,
  onOpenFolder,
  showWelcome,
  recentWorkspaces,
  onOpenRecent,
  onReloadExternalChange,
  onKeepLocalVersion,
  fileIconTheme,
  colorTheme,
}: EditorProps) {
  const [menu, setMenu] = useState<TabMenuState | null>(null);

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

  const activeFile = openFiles.find((file) => file.path === activePath);

  if (!activeFile) {
    return (
      <div className="editor-empty">
        {showWelcome ? (
          <>
            <div className="editor-empty-icon">{"</>"}</div>
            <div className="editor-empty-title">Welcome to DevPilot AI IDE</div>
            <div className="editor-empty-hint">Open a project folder to start working.</div>
            {onOpenFolder && (
              <button type="button" className="editor-empty-action" onClick={onOpenFolder}>
                Open Folder…
              </button>
            )}
            {recentWorkspaces.length > 0 && (
              <div className="recent-workspaces">
                <div className="recent-workspaces-title">Recent</div>
                {recentWorkspaces.map((path) => (
                  <button
                    key={path}
                    type="button"
                    className="recent-workspace"
                    title={path}
                    onClick={() => onOpenRecent(path)}
                  >
                    <span>{path.split(/[\\/]/).filter(Boolean).pop() ?? path}</span>
                    <small>{path}</small>
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="editor-empty-icon">{"</>"}</div>
            <div className="editor-empty-title">No file open</div>
            <div className="editor-empty-hint">
              Select a file from the explorer or open a project folder to start editing.
            </div>
          </>
        )}
      </div>
    );
  }

  const modelPath = activeFile.path.startsWith("untitled:")
    ? activeFile.path
    : `file:///${activeFile.path.replace(/\\/g, "/").replace(/^\/+/, "")}`;

  const menuFile = menu ? openFiles.find((file) => file.path === menu.path) : undefined;
  const menumable = menuFile ? menuFile.path.startsWith("untitled:") : false;

  return (
    <div className="editor-shell">
      <div className="editor-tabs" role="tablist">
        {openFiles.map((file) => {
          const isActive = file.path === activePath;
          const tooltip = file.deletedFromDisk
            ? `${file.name} (deleted on disk)`
            : file.externalChange
            ? `${file.name} (changed on disk)`
            : file.preview
            ? `${file.name} (preview — double-click to pin)`
            : file.path;
          return (
            <div
              key={file.path}
              role="tab"
              aria-selected={isActive}
              draggable
              className={`editor-tab${isActive ? " active" : ""}${file.modified ? " modified" : ""}${file.externalChange ? " external" : ""}${file.preview ? " preview" : ""}`}
              title={tooltip}
              onClick={() => onActivate(file.path)}
              onDoubleClick={() => onActivate(file.path)}
              onDragStart={(event) => {
                event.dataTransfer.setData("application/x-devpilot-tab", file.path);
                event.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(event) => {
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
              }}
              onDrop={(event) => {
                event.preventDefault();
                const from = event.dataTransfer.getData("application/x-devpilot-tab");
                if (from && from !== file.path) onReorder(from, file.path);
              }}
              onAuxClick={(event) => {
                if (event.button === 1) {
                  event.preventDefault();
                  onClose(file.path);
                }
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                const width = 190;
                const height = 176;
                setMenu({
                  x: Math.min(event.clientX, window.innerWidth - width),
                  y: Math.min(event.clientY, window.innerHeight - height),
                  path: file.path,
                });
              }}
            >
              <FileIcon name={file.name} theme={fileIconTheme} size={14} />
              <span className="editor-tab-name">{file.name}</span>
              {file.externalChange ? (
                <span className="modified-dot external" aria-label="Changed on disk" />
              ) : (
                file.modified && <span className="modified-dot" aria-label="Unsaved changes" />
              )}
              <button
                className="editor-tab-close"
                aria-label={`Close ${file.name}`}
                title={`Close ${file.name}`}
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  onClose(file.path);
                }}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>
      {(activeFile.externalChange || activeFile.deletedFromDisk) && (
        <div
          className={`editor-banner ${activeFile.deletedFromDisk ? "editor-banner-danger" : "editor-banner-warning"}`}
          role="alert"
        >
          <span>
            {activeFile.deletedFromDisk
              ? "This file was deleted on disk. Saving this version will recreate it."
              : "This file changed on disk while open."}
          </span>
          <div className="editor-banner-actions">
            {activeFile.externalChange && !activeFile.deletedFromDisk && (
              <button type="button" onClick={onReloadExternalChange}>
                Reload from Disk
              </button>
            )}
            {activeFile.externalChange && (
              <button type="button" onClick={onKeepLocalVersion}>
                Keep My Version
              </button>
            )}
          </div>
        </div>
      )}
      <div className="editor-monaco">
        <MonacoEditor
          path={modelPath}
          height="100%"
          theme={colorTheme === "light" ? "vs" : "vs-dark"}
          language={activeFile.language}
          value={activeFile.content}
          onChange={(value) => onChange(activeFile.path, value ?? "")}
          onMount={(editor) => {
            editor.onDidChangeCursorPosition(({ position }) => {
              onCursorPosition(position.lineNumber, position.column);
            });
          }}
          options={{
            minimap: { enabled: true },
            fontFamily: 'Consolas, "Courier New", monospace',
            fontSize: 13,
            tabSize: 2,
            wordWrap: "on",
            scrollBeyondLastLine: false,
            automaticLayout: true,
            smoothScrolling: true,
          }}
        />
      </div>

      {menu && menuFile && (
        <div
          className="context-menu"
          style={{ top: menu.y, left: menu.x }}
          role="menu"
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button type="button" role="menuitem" onClick={() => onClose(menu.path)}>
            Close
            <span className="context-menu-shortcut">Ctrl+W</span>
          </button>
          <button type="button" role="menuitem" onClick={() => onCloseOthers(menu.path)}>
            Close Others
          </button>
          <button type="button" role="menuitem" onClick={onCloseAll}>
            Close All
          </button>
          {menumable && (
            <>
              <div className="context-menu-separator" />
              <button type="button" role="menuitem" onClick={() => onRename(menu.path)}>
                Rename…
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
