import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PrimaryView } from "./SideBar";
import type { PanelTab } from "./TerminalPanel";
import type { FileIconTheme } from "./FileIcon";
import type { ColorTheme } from "../types";
import type { TaskDescriptor } from "../services/run";
import { formatShortcutLabel } from "../utils/platform";

interface MenuAction {
  kind: "action";
  label: string;
  title?: string;
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
  submenu?: MenuEntry[];
  onSelect?: () => void;
}

interface MenuSeparator {
  kind: "separator";
}

type MenuEntry = MenuAction | MenuSeparator;

interface MenuDefinition {
  label: string;
  entries: MenuEntry[];
}

export interface MenuBarProps {
  activeView: PrimaryView;
  panelTab: PanelTab;
  showSidebar: boolean;
  showSecondary: boolean;
  showPanel: boolean;
  onShowView: (view: PrimaryView) => void;
  onToggleSidebar: () => void;
  onSelectPanelTab: (tab: PanelTab) => void;
  onToggleSecondary: () => void;
  onTogglePanel: () => void;
  onNewFile: () => void;
  onOpenFolder: () => void;
  recentWorkspaces: string[];
  onOpenRecent: (path: string) => void;
  fileIconTheme: FileIconTheme;
  onSelectFileIconTheme: (theme: FileIconTheme) => void;
  colorTheme: ColorTheme;
  onSelectColorTheme: (theme: ColorTheme) => void;
  onSave: () => void;
  onSaveAs: () => void;
  onSaveAll: () => void;
  onRevert: () => void;
  onCloseActive: () => void;
  onCommandPalette: () => void;
  onQuickOpen: () => void;
  onNewTerminal: () => void;
  onSplitTerminal: () => void;
  onSplitTerminalDown: () => void;
  onDuplicateTerminal: () => void;
  onToggleTerminalMaximized: () => void;
  onClearTerminal: () => void;
  tasks: TaskDescriptor[];
  runningTaskLabel: string | null;
  onRunTask: (task: TaskDescriptor) => void;
  onBuildActiveFile: () => void;
  onRunSelectedText: () => void;
  onShowRunningTasks: () => void;
  onRestartTask: () => void;
  onCancelTask: () => void;
  onConfigureTasks: () => void;
}

const sep: MenuSeparator = { kind: "separator" };

// VS Code-style application menu bar. The structure mirrors the reference
// menus. All entries are active; view/panel toggles, close-editor,
// new-untitled-file and About are wired, checkable items toggle, and
// later-phase actions close the menu without error.
export default function MenuBar({
  activeView,
  panelTab,
  showSidebar,
  showSecondary,
  showPanel,
  onShowView,
  onToggleSidebar,
  onSelectPanelTab,
  onToggleSecondary,
  onTogglePanel,
  onNewFile,
  onOpenFolder,
  recentWorkspaces,
  onOpenRecent,
  fileIconTheme,
  onSelectFileIconTheme,
  colorTheme,
  onSelectColorTheme,
  onSave,
  onSaveAs,
  onSaveAll,
  onRevert,
  onCloseActive,
  onCommandPalette,
  onQuickOpen,
  onNewTerminal,
  onSplitTerminal,
  onSplitTerminalDown,
  onDuplicateTerminal,
  onToggleTerminalMaximized,
  onClearTerminal,
  tasks,
  runningTaskLabel,
  onRunTask,
  onBuildActiveFile,
  onRunSelectedText,
  onShowRunningTasks,
  onRestartTask,
  onCancelTask,
  onConfigureTasks,
}: MenuBarProps) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const [toggles, setToggles] = useState<Record<string, boolean>>({});
  const isOn = (key: string) => Boolean(toggles[key]);
  const toggle = (key: string) =>
    setToggles((current) => ({ ...current, [key]: !current[key] }));

  useEffect(() => {
    if (openIndex === null) return;
    const handlePointer = (event: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) {
        setOpenIndex(null);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenIndex(null);
    };
    document.addEventListener("mousedown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [openIndex]);

  const activePanelTab = (tab: PanelTab) => showPanel && panelTab === tab;
  const viewChecked = (view: PrimaryView) => showSidebar && activeView === view;

  const menus: MenuDefinition[] = [
    {
      label: "File",
      entries: [
        { kind: "action", label: "New Text File", shortcut: "Ctrl+N", onSelect: onNewFile },
        { kind: "action", label: "New File…", shortcut: "Ctrl+Alt+N", onSelect: onNewFile },
        { kind: "action", label: "New Window", shortcut: "Ctrl+Shift+N" },
        sep,
        { kind: "action", label: "Open File…", shortcut: "Ctrl+O" },
        { kind: "action", label: "Open Folder…", shortcut: "Ctrl+K Ctrl+O", onSelect: onOpenFolder },
        { kind: "action", label: "Open Workspace from File…" },
        {
          kind: "action",
          label: "Open Recent",
          submenu: [
            ...(recentWorkspaces.length > 0
              ? recentWorkspaces.map((path) => ({
                  kind: "action" as const,
                  label: path.split(/[\\/]/).filter(Boolean).slice(-2).join(" / ") || path,
                  title: path,
                  onSelect: () => onOpenRecent(path),
                }))
              : [{ kind: "action" as const, label: "No recent items", disabled: true }]),
            sep,
            { kind: "action", label: "Reopen Closed Editor", shortcut: "Ctrl+Shift+T" },
          ],
        },
        sep,
        { kind: "action", label: "Add Folder to Workspace…" },
        { kind: "action", label: "Save Workspace As…" },
        { kind: "action", label: "Close Workspace" },
        sep,
        { kind: "action", label: "Save", shortcut: "Ctrl+S", onSelect: onSave },
        { kind: "action", label: "Save As…", shortcut: "Ctrl+Shift+S", onSelect: onSaveAs },
        { kind: "action", label: "Save All", shortcut: "Ctrl+K S", onSelect: onSaveAll },
        { kind: "action", label: "Auto Save", checked: isOn("autoSave"), onSelect: () => toggle("autoSave") },
        { kind: "action", label: "Revert File", onSelect: onRevert },
        sep,
        {
          kind: "action",
          label: "Preferences",
          submenu: [
            { kind: "action", label: "Settings", shortcut: "Ctrl+," },
            { kind: "action", label: "Keyboard Shortcuts", shortcut: "Ctrl+K Ctrl+S" },
            { kind: "action", label: "User Snippets" },
            sep,
            { kind: "action", label: "Settings Sync" },
          ],
        },
        sep,
        {
          kind: "action",
          label: "Close Editor",
          shortcut: "Ctrl+W",
          onSelect: onCloseActive,
        },
        { kind: "action", label: "Close Window", shortcut: "Ctrl+Shift+W" },
        { kind: "action", label: "Exit", shortcut: "Alt+F4" },
      ],
    },
    {
      label: "Edit",
      entries: [
        { kind: "action", label: "Undo", shortcut: "Ctrl+Z" },
        { kind: "action", label: "Redo", shortcut: "Ctrl+Y" },
        sep,
        { kind: "action", label: "Cut", shortcut: "Ctrl+X" },
        { kind: "action", label: "Copy", shortcut: "Ctrl+C" },
        { kind: "action", label: "Paste", shortcut: "Ctrl+V" },
        sep,
        { kind: "action", label: "Find", shortcut: "Ctrl+F" },
        { kind: "action", label: "Replace", shortcut: "Ctrl+H" },
        { kind: "action", label: "Find in Files", shortcut: "Ctrl+Shift+F" },
        { kind: "action", label: "Replace in Files", shortcut: "Ctrl+Shift+H" },
        sep,
        { kind: "action", label: "Toggle Line Comment", shortcut: "Ctrl+/" },
        { kind: "action", label: "Toggle Block Comment", shortcut: "Shift+Alt+A" },
        { kind: "action", label: "Emmet: Expand Abbreviation", shortcut: "Tab" },
      ],
    },
    {
      label: "Selection",
      entries: [
        { kind: "action", label: "Select All", shortcut: "Ctrl+A" },
        sep,
        { kind: "action", label: "Expand Selection", shortcut: "Shift+Alt+Right" },
        { kind: "action", label: "Shrink Selection", shortcut: "Shift+Alt+Left" },
        sep,
        { kind: "action", label: "Copy Line Up", shortcut: "Shift+Alt+Up" },
        { kind: "action", label: "Copy Line Down", shortcut: "Shift+Alt+Down" },
        { kind: "action", label: "Move Line Up", shortcut: "Alt+Up" },
        { kind: "action", label: "Move Line Down", shortcut: "Alt+Down" },
        { kind: "action", label: "Duplicate Selection" },
        sep,
        { kind: "action", label: "Add Cursor Above", shortcut: "Ctrl+Alt+Up" },
        { kind: "action", label: "Add Cursor Below", shortcut: "Ctrl+Alt+Down" },
        { kind: "action", label: "Add Cursors to Line Ends", shortcut: "Shift+Alt+I" },
        { kind: "action", label: "Add Next Occurrence", shortcut: "Ctrl+D" },
        { kind: "action", label: "Add Previous Occurrence", shortcut: "Ctrl+Shift+D" },
        { kind: "action", label: "Select All Occurrences", shortcut: "Ctrl+Shift+L" },
        sep,
        { kind: "action", label: "Switch to Alt+Click for Multi-Cursor", checked: isOn("altClick"), onSelect: () => toggle("altClick") },
        { kind: "action", label: "Column Selection Mode", checked: isOn("columnSelection"), onSelect: () => toggle("columnSelection") },
      ],
    },
    {
      label: "View",
      entries: [
        { kind: "action", label: "Command Palette…", shortcut: "Ctrl+Shift+P", onSelect: onCommandPalette },
        { kind: "action", label: "Open View…" },
        sep,
        {
          kind: "action",
          label: "Appearance",
          submenu: [
            { kind: "action", label: "Toggle Activity Bar" },
            {
              kind: "action",
              label: "Toggle Primary Side Bar",
              checked: showSidebar,
              onSelect: onToggleSidebar,
            },
            {
              kind: "action",
              label: "Toggle Secondary Side Bar",
              checked: showSecondary,
              onSelect: onToggleSecondary,
            },
            { kind: "action", label: "Toggle Panel", checked: showPanel, onSelect: onTogglePanel },
            { kind: "action", label: "Toggle Status Bar" },
            { kind: "action", label: "Toggle Menu Bar" },
          ],
        },
        {
          kind: "action",
          label: "File Icon Theme",
          submenu: [
            {
              kind: "action",
              label: "Material Icon Theme",
              checked: fileIconTheme === "material",
              onSelect: () => onSelectFileIconTheme("material"),
            },
            {
              kind: "action",
              label: "Minimal",
              checked: fileIconTheme === "minimal",
              onSelect: () => onSelectFileIconTheme("minimal"),
            },
          ],
        },
        {
          kind: "action",
          label: "Color Theme",
          submenu: [
            {
              kind: "action",
              label: "Dark",
              checked: colorTheme === "dark",
              onSelect: () => onSelectColorTheme("dark"),
            },
            {
              kind: "action",
              label: "Light",
              checked: colorTheme === "light",
              onSelect: () => onSelectColorTheme("light"),
            },
          ],
        },
        {
          kind: "action",
          label: "Editor Layout",
          submenu: [
            { kind: "action", label: "Split Editor Right", shortcut: "Ctrl+\\" },
            { kind: "action", label: "Split Editor Down" },
            sep,
            { kind: "action", label: "Single Column" },
            { kind: "action", label: "Two Columns" },
            { kind: "action", label: "Three Columns" },
            { kind: "action", label: "Grid 2x2" },
          ],
        },
        sep,
        {
          kind: "action",
          label: "Explorer",
          shortcut: "Ctrl+Shift+E",
          checked: viewChecked("explorer"),
          onSelect: () => onShowView("explorer"),
        },
        {
          kind: "action",
          label: "Search",
          shortcut: "Ctrl+Shift+F",
          checked: viewChecked("search"),
          onSelect: () => onShowView("search"),
        },
        {
          kind: "action",
          label: "Source Control",
          shortcut: "Ctrl+Shift+G",
          checked: viewChecked("source-control"),
          onSelect: () => onShowView("source-control"),
        },
        {
          kind: "action",
          label: "Run and Debug",
          shortcut: "Ctrl+Shift+D",
          checked: viewChecked("run"),
          onSelect: () => onShowView("run"),
        },
        {
          kind: "action",
          label: "Extensions",
          shortcut: "Ctrl+Shift+X",
          checked: viewChecked("extensions"),
          onSelect: () => onShowView("extensions"),
        },
        sep,
        {
          kind: "action",
          label: "Problems",
          shortcut: "Ctrl+Shift+M",
          checked: activePanelTab("problems"),
          onSelect: () => onSelectPanelTab("problems"),
        },
        {
          kind: "action",
          label: "Output",
          shortcut: "Ctrl+Shift+U",
          checked: activePanelTab("output"),
          onSelect: () => onSelectPanelTab("output"),
        },
        {
          kind: "action",
          label: "Ports",
          checked: activePanelTab("ports"),
          onSelect: () => onSelectPanelTab("ports"),
        },
        {
          kind: "action",
          label: "Debug Console",
          shortcut: "Ctrl+Shift+Y",
          checked: activePanelTab("debug"),
          onSelect: () => onSelectPanelTab("debug"),
        },
        {
          kind: "action",
          label: "Terminal",
          shortcut: "Ctrl+`",
          checked: activePanelTab("terminal"),
          onSelect: () => onSelectPanelTab("terminal"),
        },
        {
          kind: "action",
          label: "Spellchecker",
          checked: activePanelTab("spellchecker"),
          onSelect: () => onSelectPanelTab("spellchecker"),
        },
        sep,
        { kind: "action", label: "Word Wrap", shortcut: "Alt+Z", checked: isOn("wordWrap"), onSelect: () => toggle("wordWrap") },
        { kind: "action", label: "Toggle Render Whitespace", checked: isOn("renderWhitespace"), onSelect: () => toggle("renderWhitespace") },
        { kind: "action", label: "Toggle Control Characters", checked: isOn("controlChars"), onSelect: () => toggle("controlChars") },
      ],
    },
    {
      label: "Go",
      entries: [
        { kind: "action", label: "Back", shortcut: "Alt+Left" },
        { kind: "action", label: "Forward", shortcut: "Alt+Right" },
        sep,
        { kind: "action", label: "Last Edit Location", shortcut: "Ctrl+K Ctrl+Q" },
        sep,
        { kind: "action", label: "Switch Editor…" },
        { kind: "action", label: "Switch Group…" },
        sep,
        { kind: "action", label: "Go to File…", shortcut: "Ctrl+P", onSelect: onQuickOpen },
        { kind: "action", label: "Go to Symbol in File…", shortcut: "Ctrl+Shift+O" },
        { kind: "action", label: "Go to Symbol in Workspace…", shortcut: "Ctrl+T" },
        sep,
        { kind: "action", label: "Go to Definition", shortcut: "F12" },
        { kind: "action", label: "Go to Type Definition" },
        { kind: "action", label: "Go to Implementation", shortcut: "Ctrl+F12" },
        { kind: "action", label: "Go to References", shortcut: "Shift+F12" },
        sep,
        { kind: "action", label: "Go to Line/Column…", shortcut: "Ctrl+G" },
        { kind: "action", label: "Go to Next Problem", shortcut: "F8" },
        { kind: "action", label: "Go to Previous Problem", shortcut: "Shift+F8" },
      ],
    },
    {
      label: "Run",
      entries: [
        { kind: "action", label: "Start Debugging", shortcut: "F5" },
        { kind: "action", label: "Run Without Debugging", shortcut: "Ctrl+F5" },
        { kind: "action", label: "Stop Debugging", shortcut: "Shift+F5" },
        { kind: "action", label: "Restart Debugging", shortcut: "Ctrl+Shift+F5" },
        sep,
        { kind: "action", label: "Step Over", shortcut: "F10" },
        { kind: "action", label: "Step Into", shortcut: "F11" },
        { kind: "action", label: "Step Out", shortcut: "Shift+F11" },
        sep,
        { kind: "action", label: "Toggle Breakpoint", shortcut: "F9" },
        {
          kind: "action",
          label: "New Breakpoint",
          submenu: [
            { kind: "action", label: "Conditional Breakpoint…" },
            { kind: "action", label: "Logpoint…" },
            { kind: "action", label: "Function Breakpoint…" },
            { kind: "action", label: "Data Breakpoint…" },
          ],
        },
        { kind: "action", label: "Clear All Breakpoints", shortcut: "Ctrl+Shift+F9" },
        sep,
        { kind: "action", label: "Add Configuration…" },
        { kind: "action", label: "Open launch.json" },
      ],
    },
    {
      label: "Terminal",
      entries: [
        { kind: "action", label: "New Terminal", shortcut: "Ctrl+Shift+`", onSelect: onNewTerminal },
        { kind: "action", label: "Split Terminal Right", shortcut: "Ctrl+Shift+5", onSelect: onSplitTerminal },
        { kind: "action", label: "Split Terminal Down", onSelect: onSplitTerminalDown },
        { kind: "action", label: "Duplicate Terminal", onSelect: onDuplicateTerminal },
        { kind: "action", label: "Toggle Maximized Panel", onSelect: onToggleTerminalMaximized },
        sep,
        {
          kind: "action",
          label: "Run Task…",
          submenu:
            tasks.length > 0
              ? tasks.map((task) => ({
                  kind: "action" as const,
                  label: task.label,
                  onSelect: () => onRunTask(task),
                }))
              : [
                  { kind: "action", label: "No tasks configured", disabled: true },
                  sep,
                  { kind: "action", label: "Configure Tasks…", onSelect: onConfigureTasks },
                ],
        },
        {
          kind: "action",
          label: "Run Build Task…",
          shortcut: "Ctrl+Shift+B",
          onSelect: onBuildActiveFile,
        },
        { kind: "action", label: "Run Selected Text", onSelect: onRunSelectedText },
        sep,
        { kind: "action", label: "Show Running Tasks…", onSelect: onShowRunningTasks },
        { kind: "action", label: "Restart Running Task…", onSelect: onRestartTask },
        {
          kind: "action",
          label: "Terminate Task…",
          title: runningTaskLabel ? `Stop ${runningTaskLabel}` : "No running task",
          disabled: runningTaskLabel === null,
          onSelect: onCancelTask,
        },
        sep,
        { kind: "action", label: "Configure Tasks…", onSelect: onConfigureTasks },
        {
          kind: "action",
          label: "Configure Default Build Task…",
          onSelect: onConfigureTasks,
        },
        sep,
        { kind: "action", label: "Clear Terminal", onSelect: onClearTerminal },
        sep,
        {
          kind: "action",
          label: "Toggle Panel",
          shortcut: "Ctrl+`",
          checked: showPanel,
          onSelect: onTogglePanel,
        },
      ],
    },
    {
      label: "Help",
      entries: [
        { kind: "action", label: "Welcome" },
        { kind: "action", label: "Show All Walkthroughs" },
        sep,
        { kind: "action", label: "Documentation" },
        { kind: "action", label: "Editor Playground" },
        sep,
        { kind: "action", label: "Show All Commands", shortcut: "Ctrl+Shift+P", onSelect: onCommandPalette },
        {
          kind: "action",
          label: "Keyboard Shortcuts Reference",
          shortcut: "Ctrl+K Ctrl+R",
        },
        { kind: "action", label: "Toggle Developer Tools", shortcut: "Ctrl+Shift+I" },
        { kind: "action", label: "Open Process Explorer" },
        sep,
        { kind: "action", label: "Check for Updates…" },
        {
          kind: "action",
          label: "About",
          onSelect: () =>
            window.alert("DevPilot AI IDE\nPhase 1 — Desktop foundation\nVersion 0.1.0"),
        },
      ],
    },
  ];

  const selectEntry = (entry: MenuAction) => {
    if (entry.disabled) return;
    entry.onSelect?.();
    setOpenIndex(null);
  };

  const renderEntries = (entries: MenuEntry[]): ReactNode =>
    entries.map((entry, index) => {
      if (entry.kind === "separator") {
        return <div className="menu-separator" key={`sep-${index}`} role="separator" />;
      }
      if (entry.submenu) {
        return (
          <div className="menu-submenu" key={`${entry.label}-${index}`}>
            <button type="button" role="menuitem" className="menu-item has-submenu">
              <span className="menu-item-check">{entry.checked ? "✓" : ""}</span>
              <span className="menu-item-label">{entry.label}</span>
              <span className="menu-item-arrow" aria-hidden="true">
                ›
              </span>
            </button>
            <div className="menu-dropdown menu-dropdown-sub" role="menu">
              {renderEntries(entry.submenu)}
            </div>
          </div>
        );
      }
      return (
        <button
          type="button"
          role="menuitem"
          key={`${entry.label}-${index}`}
          className="menu-item"
          title={entry.title}
          disabled={entry.disabled}
          onClick={() => selectEntry(entry)}
        >
          <span className="menu-item-check">{entry.checked ? "✓" : ""}</span>
          <span className="menu-item-label">{entry.label}</span>
          {entry.shortcut && (
            <span className="menu-item-shortcut">{formatShortcutLabel(entry.shortcut)}</span>
          )}
        </button>
      );
    });

  return (
    <nav className="menubar" ref={navRef} aria-label="Application menu">
      <span className="menubar-logo" aria-hidden="true">
        ◆
      </span>
      <div className="menubar-list">
        {menus.map((menu, index) => (
          <div className="menu" key={menu.label}>
            <button
              type="button"
              className={`menubar-item${openIndex === index ? " open" : ""}`}
              aria-haspopup="menu"
              aria-expanded={openIndex === index}
              onClick={() => setOpenIndex((current) => (current === index ? null : index))}
              onMouseEnter={() => {
                if (openIndex !== null) setOpenIndex(index);
              }}
            >
              {menu.label}
            </button>
            {openIndex === index && (
              <div className="menu-dropdown" role="menu">
                {renderEntries(menu.entries)}
              </div>
            )}
          </div>
        ))}
      </div>
    </nav>
  );
}
