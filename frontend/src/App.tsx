import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  Files,
  Search,
  GitBranch,
  Play,
  Blocks,
  Sparkles,
  Settings,
  Bell,
  PanelLeft,
  PanelRight,
  PanelBottom,
  AlertTriangle,
  CheckCircle2,
  X,
  type LucideIcon,
} from "lucide-react";
import SideBar, { PrimaryView } from "./components/SideBar";
import Editor, { type EditorActions, type RevealPosition } from "./components/Editor";
import MenuBar from "./components/MenuBar";
import type { FileIconTheme } from "./components/FileIcon";
import AgentPanel from "./components/AgentPanel";
import TerminalPanel, { type OutputLine, type PanelTab } from "./components/TerminalPanel";
import QuickPick, { type QuickPickItem } from "./components/QuickPick";
import SettingsDialog from "./components/SettingsDialog";
import ExtensionEditorPage from "./components/extensions/ExtensionEditorPage";
import { languageForPath } from "./utils/language";
import { baseName, clamp, isSubPath, joinPath, parentDir } from "./utils/paths";
import type { ColorTheme, OpenFile, WorkspaceFile } from "./types";
import type {
  ExtensionEditorTarget,
  ExtensionNotification,
  RuntimeCommand,
} from "./types/extensions";
import {
  configureExtensionRuntime,
  executeExtensionCommand,
  getRegisteredExtensionCommands,
  initializeExtensionRuntime,
  notifyLanguageActivation,
  pushExtensionNotification,
  setBuiltinCommandHandler,
  subscribeExtensionCommands,
  subscribeExtensionNotifications,
} from "./services/extensions/extensionRuntime";
import {
  loadEditorSettings,
  normalizeEditorSettings,
  saveEditorSettings,
  type EditorSettings,
} from "./services/settings";
import {
  cancelTask,
  detectToolchains,
  loadCustomTasks,
  onTaskExit,
  onTaskOutput,
  planForFile,
  resolveTaskSteps,
  runTask,
  type TaskDescriptor,
  type Toolchain,
} from "./services/run";
import {
  isTauri,
  pickFolder,
  pickSavePath,
  setWorkspace,
  readDir,
  readFile,
  pathExists,
  writeFile,
  createFile as fsCreateFile,
  createDir as fsCreateDir,
  renamePath,
  deletePath,
  watchWorkspace,
  onFsChange,
  type SearchMatch,
} from "./services/workspace";
import "./App.css";

const MIN_SIDEBAR = 160;
const MAX_SIDEBAR = 480;
const MIN_SECONDARY = 240;
const MAX_SECONDARY = 560;
const MIN_PANEL = 100;
const MAX_PANEL = 420;
const MAX_TREE_DEPTH = 12;
const RECENT_WORKSPACES_KEY = "devpilot.recentWorkspaces";
const FILE_ICON_THEME_KEY = "devpilot.fileIconTheme";
const COLOR_THEME_KEY = "devpilot.colorTheme";
const SESSION_KEY = "devpilot.session";
const MAX_RECENT_WORKSPACES = 8;

interface StoredOpenFile {
  path: string;
  preview: boolean;
}

interface StoredSession {
  root: string;
  open: StoredOpenFile[];
  active: string | null;
}

const IGNORED_NAMES = new Set([
  "node_modules",
  ".git",
  "target",
  "dist",
  "build",
  ".venv",
  "venv",
  "__pycache__",
  ".next",
  ".turbo",
  ".idea",
  ".vscode",
  ".DS_Store",
]);

const collectPaths = (nodes: WorkspaceFile[], acc: Set<string> = new Set()) => {
  for (const node of nodes) {
    acc.add(node.path);
    if (node.children) collectPaths(node.children, acc);
  }
  return acc;
};

const flattenFiles = (nodes: WorkspaceFile[], acc: WorkspaceFile[] = []) => {
  for (const node of nodes) {
    if (node.isDirectory) {
      if (node.children) flattenFiles(node.children, acc);
    } else {
      acc.push(node);
    }
  }
  return acc;
};

const uniqueNameFor = (dir: string, raw: string, nodes: WorkspaceFile[]) => {
  const existing = collectPaths(nodes);
  if (!existing.has(joinPath(dir, raw))) return raw;
  const dot = raw.lastIndexOf(".");
  const base = dot > 0 ? raw.slice(0, dot) : raw;
  const ext = dot > 0 ? raw.slice(dot) : "";
  let index = 2;
  while (existing.has(joinPath(dir, `${base}-${index}${ext}`))) index += 1;
  return `${base}-${index}${ext}`;
};

interface WorkspaceTreeResult {
  tree: WorkspaceFile[];
  errors: string[];
}

function readRecentWorkspaces(): string[] {
  try {
    const stored = window.localStorage.getItem(RECENT_WORKSPACES_KEY);
    if (!stored) return [];
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];
    return Array.from(new Set(parsed.filter((path): path is string => typeof path === "string")))
      .slice(0, MAX_RECENT_WORKSPACES);
  } catch (error) {
    console.error("Could not load recent workspaces.", error);
    return [];
  }
}

function readFileIconTheme(): FileIconTheme {
  try {
    return window.localStorage.getItem(FILE_ICON_THEME_KEY) === "minimal"
      ? "minimal"
      : "material";
  } catch (error) {
    console.error("Could not load the file icon theme.", error);
    return "material";
  }
}

function readColorTheme(): ColorTheme {
  try {
    return window.localStorage.getItem(COLOR_THEME_KEY) === "light" ? "light" : "dark";
  } catch (error) {
    console.error("Could not load the color theme.", error);
    return "dark";
  }
}

function readStoredSession(): StoredSession | null {
  try {
    const stored = window.localStorage.getItem(SESSION_KEY);
    if (!stored) return null;
    const parsed: unknown = JSON.parse(stored);
    if (typeof parsed !== "object" || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.root !== "string" || !Array.isArray(record.open)) return null;
    const open = record.open.filter(
      (entry): entry is StoredOpenFile =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as { path?: unknown }).path === "string"
    );
    return {
      root: record.root,
      open,
      active: typeof record.active === "string" ? record.active : null,
    };
  } catch (error) {
    console.error("Could not load the previous session.", error);
    return null;
  }
}

async function loadChildren(
  dir: string,
  depth: number,
  errors: string[],
  required = false
): Promise<WorkspaceFile[]> {
  if (depth >= MAX_TREE_DEPTH) {
    errors.push(`Stopped reading "${dir}" because the maximum tree depth was reached.`);
    return [];
  }
  let entries;
  try {
    entries = await readDir(dir);
  } catch (error) {
    if (required) throw error;
    errors.push(`Could not read "${dir}": ${String(error)}`);
    return [];
  }
  const nodes: WorkspaceFile[] = [];
  for (const entry of entries) {
    if (IGNORED_NAMES.has(entry.name)) continue;
    if (entry.isDir) {
      nodes.push({
        path: entry.path,
        name: entry.name,
        isDirectory: true,
        children: await loadChildren(entry.path, depth + 1, errors),
      });
    } else {
      nodes.push({ path: entry.path, name: entry.name, isDirectory: false });
    }
  }
  return nodes;
}

async function buildTree(root: string): Promise<WorkspaceTreeResult> {
  const errors: string[] = [];
  return {
    tree: [
      {
        path: root,
        name: baseName(root),
        isDirectory: true,
        children: await loadChildren(root, 0, errors, true),
      },
    ],
    errors,
  };
}

const ACTIVITY_ITEMS: { id: PrimaryView; label: string; Icon: LucideIcon }[] = [
  { id: "explorer", label: "Explorer", Icon: Files },
  { id: "search", label: "Search", Icon: Search },
  { id: "source-control", label: "Source Control", Icon: GitBranch },
  { id: "run", label: "Run and Debug", Icon: Play },
  { id: "extensions", label: "Extensions", Icon: Blocks },
];

const ENCODING_LABELS: Record<string, string> = {
  utf8: "UTF-8",
  "utf8-bom": "UTF-8 BOM",
  utf16le: "UTF-16 LE",
  utf16be: "UTF-16 BE",
};

const EOL_LABELS: Record<string, string> = {
  lf: "LF",
  crlf: "CRLF",
  cr: "CR",
};

export default function App() {
  const [workspaceRoot, setWorkspaceRoot] = useState<string | null>(null);
  const [tree, setTree] = useState<WorkspaceFile[]>([]);
  const [recentWorkspaces, setRecentWorkspaces] = useState(readRecentWorkspaces);
  const [fileIconTheme, setFileIconTheme] = useState(readFileIconTheme);
  const [colorTheme, setColorTheme] = useState(readColorTheme);
  const [restoreSession] = useState(readStoredSession);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceErrors, setWorkspaceErrors] = useState<string[]>([]);
  const [openFiles, setOpenFiles] = useState<OpenFile[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [revealPosition, setRevealPosition] = useState<RevealPosition | null>(null);

  const [activeView, setActiveView] = useState<PrimaryView>("explorer");
  const [showSidebar, setShowSidebar] = useState(true);
  const [showSecondary, setShowSecondary] = useState(true);
  const [showPanel, setShowPanel] = useState(true);
  const [panelTab, setPanelTab] = useState<PanelTab>("terminal");
  const [terminalFocusSignal, setTerminalFocusSignal] = useState(0);
  const [terminalFocused, setTerminalFocused] = useState(false);
  const [newTerminalSignal, setNewTerminalSignal] = useState(0);
  const [splitTerminalSignal, setSplitTerminalSignal] = useState(0);
  const [splitDownTerminalSignal, setSplitDownTerminalSignal] = useState(0);
  const [duplicateTerminalSignal, setDuplicateTerminalSignal] = useState(0);
  const [maximizeTerminalSignal, setMaximizeTerminalSignal] = useState(0);
  const [clearTerminalSignal, setClearTerminalSignal] = useState(0);
  const [terminalCommandRequest, setTerminalCommandRequest] = useState<{
    id: number;
    command: string;
  } | null>(null);
  const [extensionToasts, setExtensionToasts] = useState<ExtensionNotification[]>([]);
  const [extensionCommands, setExtensionCommands] = useState<RuntimeCommand[]>([]);
  const [extensionPage, setExtensionPage] = useState<ExtensionEditorTarget | null>(null);
  const [paletteMode, setPaletteMode] = useState<"commands" | "files" | null>(null);

  const [sidebarWidth, setSidebarWidth] = useState(240);
  const [secondaryWidth, setSecondaryWidth] = useState(320);
  const [panelHeight, setPanelHeight] = useState(180);
  const [editorSettings, setEditorSettings] = useState<EditorSettings>(loadEditorSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toolchains, setToolchains] = useState<Toolchain[]>([]);
  const [toolchainsLoading, setToolchainsLoading] = useState(false);
  const [runningTask, setRunningTask] = useState<{ id: string; label: string } | null>(null);
  const [customTasks, setCustomTasks] = useState<TaskDescriptor[]>([]);
  const [outputLines, setOutputLines] = useState<OutputLine[]>([]);

  const openFilesRef = useRef<OpenFile[]>([]);
  openFilesRef.current = openFiles;
  const shortcutsRef = useRef<(event: KeyboardEvent) => void>(() => {});
  const editorActionsRef = useRef<EditorActions | null>(null);
  const runningTaskIdRef = useRef<string | null>(null);
  const lastTaskRef = useRef<{ descriptor: TaskDescriptor; mode: "run" | "build" } | null>(null);
  const toolchainsPromise = useRef<Promise<Toolchain[]> | null>(null);
  const untitledCounter = useRef(0);
  const refreshTimer = useRef<number | null>(null);
  const restoreRan = useRef(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(RECENT_WORKSPACES_KEY, JSON.stringify(recentWorkspaces));
    } catch (error) {
      console.error("Could not save recent workspaces.", error);
    }
  }, [recentWorkspaces]);

  useEffect(() => {
    try {
      window.localStorage.setItem(FILE_ICON_THEME_KEY, fileIconTheme);
    } catch (error) {
      console.error("Could not save the file icon theme.", error);
    }
  }, [fileIconTheme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(COLOR_THEME_KEY, colorTheme);
    } catch (error) {
      console.error("Could not save the color theme.", error);
    }
  }, [colorTheme]);

  useEffect(() => {
    saveEditorSettings(editorSettings);
  }, [editorSettings]);

  const rootName = workspaceRoot ? baseName(workspaceRoot) : "No Folder Opened";
  const rootPath = tree[0]?.path ?? (workspaceRoot ?? "");
  const activeFile = openFiles.find((file) => file.path === activePath);
  const activeFileRef = useRef<OpenFile | undefined>(activeFile);
  activeFileRef.current = activeFile;
  const activeLanguage = activeFile ? languageForPath(activeFile.path) : undefined;

  const ensureToolchains = useCallback(() => {
    if (!toolchainsPromise.current) {
      setToolchainsLoading(true);
      toolchainsPromise.current = detectToolchains()
        .then((list) => {
          setToolchains(list);
          return list;
        })
        .catch((error) => {
          console.error("Could not detect toolchains.", error);
          return [] as Toolchain[];
        })
        .finally(() => setToolchainsLoading(false));
    }
    return toolchainsPromise.current;
  }, []);

  const handleRefreshToolchains = useCallback(() => {
    toolchainsPromise.current = null;
    void ensureToolchains();
  }, [ensureToolchains]);

  const refreshCustomTasks = useCallback(async () => {
    if (!workspaceRoot || !isTauri()) {
      setCustomTasks([]);
      return;
    }
    const { tasks } = await loadCustomTasks(workspaceRoot);
    setCustomTasks(tasks);
  }, [workspaceRoot]);

  useEffect(() => {
    void refreshCustomTasks();
  }, [refreshCustomTasks]);

  useEffect(() => {
    if (activeView === "run") void ensureToolchains();
  }, [activeView, ensureToolchains]);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    void (async () => {
      const unOutput = await onTaskOutput((payload) => {
        if (payload.taskId !== runningTaskIdRef.current) return;
        setOutputLines((current) => {
          const next = [...current, { stream: payload.stream, text: payload.text }];
          return next.length > 4000 ? next.slice(next.length - 4000) : next;
        });
      });
      const unExit = await onTaskExit((payload) => {
        if (payload.taskId !== runningTaskIdRef.current) return;
        runningTaskIdRef.current = null;
        setRunningTask(null);
        if (!payload.success && !payload.canceled) {
          setOutputLines((current) => {
            const next = [
              ...current,
              {
                stream: "system" as const,
                text: `[exited with code ${payload.code ?? "unknown"}]\n`,
              },
            ];
            return next.length > 4000 ? next.slice(next.length - 4000) : next;
          });
        }
      });
      if (disposed) {
        unOutput();
        unExit();
      } else {
        unlisteners.push(unOutput, unExit);
      }
    })();
    return () => {
      disposed = true;
      unlisteners.forEach((unlisten) => unlisten());
      const running = runningTaskIdRef.current;
      if (running) void cancelTask(running).catch(() => undefined);
    };
  }, []);

  const startTask = useCallback(
    async (descriptor: TaskDescriptor, mode: "run" | "build") => {
      if (!workspaceRoot) {
        window.alert("Open a folder before running a task.");
        return;
      }
      if (runningTaskIdRef.current) {
        window.alert("A task is already running. Stop it first.");
        return;
      }
      const buildSteps = descriptor.buildSteps ?? [];
      const steps = mode === "build" ? buildSteps : [...buildSteps, ...descriptor.runSteps];
      if (steps.length === 0) {
        window.alert(
          mode === "build" ? "This task has no build step." : "This task has no run command."
        );
        return;
      }
      lastTaskRef.current = { descriptor, mode };
      const id = `task-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const resolved = resolveTaskSteps(steps, workspaceRoot, activePath);
      runningTaskIdRef.current = id;
      setRunningTask({ id, label: descriptor.label });
      setOutputLines([]);
      setPanelTab("output");
      setShowPanel(true);
      try {
        await runTask(id, descriptor.label, descriptor.cwd ?? workspaceRoot, resolved);
      } catch (error) {
        runningTaskIdRef.current = null;
        setRunningTask(null);
        setOutputLines([{ stream: "stderr", text: `${String(error)}\n` }]);
      }
    },
    [workspaceRoot, activePath]
  );

  const handleRunActiveFile = useCallback(async () => {
    const file = openFilesRef.current.find((open) => open.path === activePath);
    if (!file) {
      window.alert("Open a file to run it.");
      return;
    }
    if (file.path.startsWith("untitled:")) {
      window.alert("Save the file before running it.");
      return;
    }
    if (!workspaceRoot) {
      window.alert("Open a folder to run a file.");
      return;
    }
    const tools = await ensureToolchains();
    const plan = planForFile(file.path, tools);
    if (!plan) {
      window.alert(
        `No runner is available for ${file.name}.\nAdd one in .devpilot/tasks.json.`
      );
      return;
    }
    await startTask(plan, "run");
  }, [activePath, workspaceRoot, ensureToolchains, startTask]);

  const handleBuildActiveFile = useCallback(async () => {
    const file = openFilesRef.current.find((open) => open.path === activePath);
    if (!file) {
      window.alert("Open a file to build it.");
      return;
    }
    if (file.path.startsWith("untitled:")) {
      window.alert("Save the file before building it.");
      return;
    }
    if (!workspaceRoot) {
      window.alert("Open a folder to build a file.");
      return;
    }
    const tools = await ensureToolchains();
    const plan = planForFile(file.path, tools);
    if (!plan) {
      window.alert(
        `No build command is available for ${file.name}.\nAdd one in .devpilot/tasks.json.`
      );
      return;
    }
    if (!plan.buildSteps?.length) {
      window.alert(`${file.name} does not need a separate build step.`);
      return;
    }
    await startTask(plan, "build");
  }, [activePath, workspaceRoot, ensureToolchains, startTask]);

  const handleRunSelectedText = useCallback(() => {
    const text = editorActionsRef.current?.getSelectedText().trim();
    if (!text) {
      window.alert("Select text in the editor to run.");
      return;
    }
    if (!workspaceRoot) {
      window.alert("Open a folder before running a task.");
      return;
    }
    const isWindows =
      typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);
    const descriptor: TaskDescriptor = {
      label: "Selected Text",
      runSteps: [
        {
          program: isWindows ? "cmd" : "sh",
          args: isWindows ? ["/c", text] : ["-c", text],
        },
      ],
      source: "custom",
      cwd: workspaceRoot,
    };
    void startTask(descriptor, "run");
  }, [startTask, workspaceRoot]);

  const handleCancelTask = useCallback(() => {
    const running = runningTaskIdRef.current;
    if (running) {
      void cancelTask(running).catch((error) => {
        window.alert(`Could not stop the task: ${String(error)}`);
      });
    }
  }, []);

  const handleRunCustomTask = useCallback(
    (task: TaskDescriptor) => {
      void startTask(task, "run");
    },
    [startTask]
  );

  const handleRestartTask = useCallback(async () => {
    const last = lastTaskRef.current;
    if (!last) {
      window.alert("No task has been run yet.");
      return;
    }
    const running = runningTaskIdRef.current;
    if (running) {
      try {
        await cancelTask(running);
      } catch (error) {
        window.alert(`Could not stop the task: ${String(error)}`);
        return;
      }
      for (let attempt = 0; attempt < 100 && runningTaskIdRef.current; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 50));
      }
      if (runningTaskIdRef.current) {
        window.alert("The running task did not stop in time.");
        return;
      }
    }
    await startTask(last.descriptor, last.mode);
  }, [startTask]);

  const handleShowOutput = useCallback(() => {
    setPanelTab("output");
    setShowPanel(true);
  }, []);

  const refreshTree = useCallback(async (root: string) => {
    try {
      const next = await buildTree(root);
      setTree(next.tree);
      setWorkspaceErrors(next.errors);
      return true;
    } catch (error) {
      setTree([]);
      setWorkspaceErrors([`Could not read workspace "${root}": ${String(error)}`]);
      return false;
    }
  }, []);

  const openWorkspaceAt = useCallback(
    async (folder: string) => {
      const switching = folder !== workspaceRoot;
      const dirtyFiles = openFilesRef.current.filter((file) => file.modified);
      if (
        switching &&
        dirtyFiles.length > 0 &&
        !window.confirm(
          `Opening another workspace will discard unsaved changes in ${dirtyFiles.length} ${
            dirtyFiles.length === 1 ? "file" : "files"
          }. Continue?`
        )
      ) {
        return;
      }

      setWorkspaceLoading(true);
      setWorkspaceErrors([]);
      try {
        await setWorkspace(folder);
        if (switching) {
          setOpenFiles([]);
          setActivePath(null);
          setTree([]);
        }
        setWorkspaceRoot(folder);
        const loaded = await refreshTree(folder);
        if (!loaded) return;
        await watchWorkspace(folder);
        setRecentWorkspaces((current) =>
          [folder, ...current.filter((path) => path !== folder)].slice(
            0,
            MAX_RECENT_WORKSPACES
          )
        );
      } catch (error) {
        const message = `Could not open workspace "${folder}": ${String(error)}`;
        setWorkspaceErrors([message]);
        window.alert(message);
      } finally {
        setWorkspaceLoading(false);
      }
    },
    [workspaceRoot, refreshTree]
  );

  useEffect(() => {
    if (restoreRan.current || !isTauri() || !restoreSession) return;
    restoreRan.current = true;
    void (async () => {
      await openWorkspaceAt(restoreSession.root);
      const restored: OpenFile[] = [];
      for (const entry of restoreSession.open) {
        try {
          const data = await readFile(entry.path);
          restored.push({
            path: entry.path,
            name: baseName(entry.path),
            content: data.content,
            language: languageForPath(entry.path),
            modified: false,
            savedHash: data.hash,
            encoding: data.encoding,
            eol: data.eol,
            preview: entry.preview,
          });
        } catch {
          // Skip files that were deleted or are no longer readable.
        }
      }
      if (restored.length > 0) {
        setOpenFiles(restored);
        const preferred = restoreSession.active;
        setActivePath(
          preferred && restored.some((file) => file.path === preferred)
            ? preferred
            : restored[restored.length - 1].path
        );
      }
    })();
  }, [openWorkspaceAt, restoreSession]);

  useEffect(() => {
    if (!workspaceRoot) return;
    const payload: StoredSession = {
      root: workspaceRoot,
      open: openFiles.map((file) => ({ path: file.path, preview: Boolean(file.preview) })),
      active: activePath,
    };
    try {
      window.localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
    } catch (error) {
      console.error("Could not save the editor session.", error);
    }
  }, [workspaceRoot, openFiles, activePath]);

  const handleOpenFolder = useCallback(async () => {
    if (!isTauri()) {
      window.alert("Opening a project folder is only available in the desktop application.");
      return;
    }
    try {
      const folder = await pickFolder();
      if (!folder) return;
      await openWorkspaceAt(folder);
    } catch (error) {
      window.alert(`Could not open folder: ${String(error)}`);
    }
  }, [openWorkspaceAt]);

  const handleOpenRecent = useCallback(
    (folder: string) => {
      if (!isTauri()) {
        window.alert("Opening a recent workspace is only available in the desktop application.");
        return;
      }
      void openWorkspaceAt(folder);
    },
    [openWorkspaceAt]
  );

  const handleRefresh = useCallback(async () => {
    if (!workspaceRoot) return;
    setWorkspaceLoading(true);
    try {
      await refreshTree(workspaceRoot);
    } finally {
      setWorkspaceLoading(false);
    }
  }, [workspaceRoot, refreshTree]);

  const handleOpenNode = useCallback(
    async (file: WorkspaceFile, pin: boolean) => {
      if (file.isDirectory) return;
      const existing = openFilesRef.current.find((open) => open.path === file.path);
      if (existing) {
        setActivePath(file.path);
        if (pin && existing.preview) {
          setOpenFiles((current) =>
            current.map((open) =>
              open.path === file.path ? { ...open, preview: false } : open
            )
          );
        }
        return;
      }
      if (!workspaceRoot) return;
      try {
        const data = await readFile(file.path);
        const opened: OpenFile = {
          path: file.path,
          name: file.name,
          content: data.content,
          language: languageForPath(file.name),
          modified: false,
          savedHash: data.hash,
          encoding: data.encoding,
          eol: data.eol,
          preview: !pin,
        };
        setOpenFiles((current) => {
          const index = current.findIndex((open) => open.path === file.path);
          if (index !== -1) {
            if (pin && current[index].preview) {
              const next = current.slice();
              next[index] = { ...next[index], preview: false };
              return next;
            }
            return current;
          }
          if (!pin) {
            const previewIndex = current.findIndex((open) => open.preview);
            if (previewIndex !== -1) {
              const next = current.slice();
              next[previewIndex] = opened;
              return next;
            }
          }
          return [...current, opened];
        });
        setActivePath(file.path);
      } catch (error) {
        window.alert(`Could not open file: ${String(error)}`);
      }
    },
    [workspaceRoot]
  );

  const handleOpenSearchMatch = useCallback(
    async (match: SearchMatch) => {
      await handleOpenNode(
        { path: match.path, name: baseName(match.path), isDirectory: false },
        true
      );
      setRevealPosition({ path: match.path, line: match.line, column: match.column });
    },
    [handleOpenNode]
  );

  const handleOpenFileFromTerminal = useCallback(
    async (path: string, line?: number, column?: number) => {
      await handleOpenNode({ path, name: baseName(path), isDirectory: false }, true);
      if (line) setRevealPosition({ path, line, column: column ?? 1 });
    },
    [handleOpenNode]
  );

  const handleConfigureTasks = useCallback(async () => {
    if (!workspaceRoot) {
      window.alert("Open a folder to configure tasks.");
      return;
    }
    const tasksDir = joinPath(workspaceRoot, ".devpilot");
    const tasksPath = joinPath(tasksDir, "tasks.json");
    try {
      if (!(await pathExists(tasksDir))) await fsCreateDir(tasksDir);
      if (!(await pathExists(tasksPath))) {
        const template = `${JSON.stringify(
          {
            tasks: [
              {
                label: "Example",
                command: "npm",
                args: ["run", "build"],
              },
            ],
          },
          null,
          2
        )}\n`;
        await writeFile(tasksPath, template, null);
        await refreshTree(workspaceRoot);
      }
      await handleOpenNode({ path: tasksPath, name: "tasks.json", isDirectory: false }, true);
      await refreshCustomTasks();
    } catch (error) {
      window.alert(`Could not open tasks.json: ${String(error)}`);
    }
  }, [workspaceRoot, handleOpenNode, refreshTree, refreshCustomTasks]);

  const activateTab = useCallback((path: string) => {
    setActivePath(path);
    setOpenFiles((current) =>
      current.map((open) =>
        open.path === path && open.preview ? { ...open, preview: false } : open
      )
    );
  }, []);

  const handleCloseOthers = useCallback((path: string) => {
    const others = openFilesRef.current.filter((open) => open.path !== path);
    if (
      others.some((open) => open.modified) &&
      !window.confirm("Discard unsaved changes in the other editors?")
    ) {
      return;
    }
    setOpenFiles(openFilesRef.current.filter((open) => open.path === path));
    setActivePath(path);
  }, []);

  const handleCloseAll = useCallback(() => {
    if (
      openFilesRef.current.some((open) => open.modified) &&
      !window.confirm("Discard all unsaved changes?")
    ) {
      return;
    }
    setOpenFiles([]);
    setActivePath(null);
  }, []);

  const handleReorderTabs = useCallback((from: string, to: string) => {
    setOpenFiles((current) => {
      const fromIndex = current.findIndex((open) => open.path === from);
      const toIndex = current.findIndex((open) => open.path === to);
      if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return current;
      const next = current.slice();
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const handleChange = useCallback((path: string, content: string) => {
    setOpenFiles((current) =>
      current.map((item) =>
        item.path === path
          ? { ...item, content, modified: true, externalChange: false, preview: false }
          : item
      )
    );
  }, []);

  const handleClose = useCallback(
    (path: string) => {
      const target = openFiles.find((item) => item.path === path);
      if (target?.modified && !window.confirm(`Discard unsaved changes to ${target.name}?`)) {
        return;
      }
      const remaining = openFiles.filter((item) => item.path !== path);
      setOpenFiles(remaining);
      if (activePath === path) {
        setActivePath(remaining.length > 0 ? remaining[remaining.length - 1].path : null);
      }
    },
    [openFiles, activePath]
  );

  const persistFile = useCallback(
    async (path: string) => {
      const file = openFilesRef.current.find((open) => open.path === path);
      if (!file) return;
      if (path.startsWith("untitled:")) return;
      if (!workspaceRoot && !file.outsideWorkspace) return;
      try {
        const expected = file.deletedFromDisk ? null : file.savedHash ?? null;
        const result = await writeFile(
          path,
          file.content,
          expected,
          file.encoding ?? "utf8",
          file.eol ?? "lf"
        );
        setOpenFiles((current) =>
          current.map((open) =>
            open.path === path
              ? {
                  ...open,
                  modified: false,
                  savedHash: result.hash,
                  externalChange: false,
                  deletedFromDisk: false,
                }
              : open
          )
        );
      } catch (error) {
        if (String(error) === "conflict") {
          window.alert(
            `"${file.name}" changed on disk. Reopen it before saving so external changes are not overwritten.`
          );
          setOpenFiles((current) =>
            current.map((open) =>
              open.path === path ? { ...open, externalChange: true } : open
            )
          );
        } else {
          window.alert(`Could not save "${file.name}": ${String(error)}`);
        }
      }
    },
    [workspaceRoot]
  );

  const handleSaveAs = useCallback(async () => {
    const file = openFilesRef.current.find((open) => open.path === activePath);
    if (!file) return;
    if (!isTauri()) {
      window.alert("Save As is only available in the desktop application.");
      return;
    }
    try {
      const target = await pickSavePath(file.name);
      if (!target) return;
      const result = await writeFile(
        target,
        file.content,
        null,
        file.encoding ?? "utf8",
        file.eol ?? "lf"
      );
      const name = baseName(target);
      setOpenFiles((current) =>
        current.map((open) =>
          open.path === file.path
            ? {
                ...open,
                path: target,
                name,
                language: languageForPath(name),
                modified: false,
                savedHash: result.hash,
                externalChange: false,
                deletedFromDisk: false,
                outsideWorkspace: !workspaceRoot || !isSubPath(workspaceRoot, target),
              }
            : open
        )
      );
      setActivePath(target);
      if (workspaceRoot && isSubPath(workspaceRoot, target)) {
        await refreshTree(workspaceRoot);
      }
    } catch (error) {
      window.alert(`Could not save file: ${String(error)}`);
    }
  }, [activePath, workspaceRoot, refreshTree]);

  const handleSave = useCallback(() => {
    if (!activePath) return;
    if (activePath.startsWith("untitled:")) {
      void handleSaveAs();
      return;
    }
    void persistFile(activePath);
  }, [activePath, persistFile, handleSaveAs]);

  const handleSaveAll = useCallback(() => {
    openFilesRef.current
      .filter((file) => file.modified && !file.path.startsWith("untitled:"))
      .forEach((file) => void persistFile(file.path));
  }, [persistFile]);

  const handleRevert = useCallback(async () => {
    const file = openFilesRef.current.find((open) => open.path === activePath);
    if (!file) return;
    if (
      file.modified &&
      !window.confirm(`Reload "${file.name}" and discard its unsaved changes?`)
    ) {
      return;
    }
    if (file.path.startsWith("untitled:") || (!workspaceRoot && !file.outsideWorkspace)) {
      setOpenFiles((current) =>
        current.map((open) =>
          open.path === file.path
            ? { ...open, modified: false, externalChange: false }
            : open
        )
      );
      return;
    }
    try {
      const data = await readFile(file.path);
      setOpenFiles((current) =>
        current.map((open) =>
          open.path === file.path
            ? {
                ...open,
                content: data.content,
                modified: false,
                savedHash: data.hash,
                encoding: data.encoding,
                eol: data.eol,
                externalChange: false,
                deletedFromDisk: false,
              }
            : open
        )
      );
    } catch (error) {
      window.alert(`Could not revert file: ${String(error)}`);
    }
  }, [activePath, workspaceRoot]);

  const handleKeepLocalVersion = useCallback(async () => {
    const file = openFilesRef.current.find((open) => open.path === activePath);
    if (!file?.externalChange) return;
    if (file.deletedFromDisk) {
      setOpenFiles((current) =>
        current.map((open) =>
          open.path === file.path
            ? { ...open, modified: true, externalChange: false }
            : open
        )
      );
      return;
    }
    try {
      const data = await readFile(file.path);
      setOpenFiles((current) =>
        current.map((open) =>
          open.path === file.path
            ? {
                ...open,
                modified: true,
                savedHash: data.hash,
                encoding: data.encoding,
                eol: data.eol,
                externalChange: false,
                deletedFromDisk: false,
              }
            : open
        )
      );
    } catch (error) {
      window.alert(`Could not keep the editor version of "${file.name}": ${String(error)}`);
    }
  }, [activePath]);

  const handleNewFile = useCallback(() => {
    const suggested = `Untitled-${untitledCounter.current + 1}`;
    const input = window.prompt("Enter a name for the new file", suggested);
    if (input === null) return;
    const name = input.trim() || suggested;
    untitledCounter.current += 1;
    const file: OpenFile = {
      path: `untitled:${untitledCounter.current}`,
      name,
      content: "",
      language: languageForPath(name),
      modified: false,
      encoding: "utf8",
      eol: "lf",
    };
    setOpenFiles((current) => [...current, file]);
    setActivePath(file.path);
  }, []);

  const handleRenameTab = useCallback((path: string) => {
    const target = openFilesRef.current.find((open) => open.path === path);
    if (!target) return;
    const input = window.prompt("Rename file", target.name);
    if (input === null) return;
    const name = input.trim();
    if (!name || name === target.name) return;
    setOpenFiles((current) =>
      current.map((open) =>
        open.path === path ? { ...open, name, language: languageForPath(name) } : open
      )
    );
  }, []);

  const handleCreate = useCallback(
    async (parentPath: string, kind: "file" | "folder", rawName: string) => {
      if (!workspaceRoot || !rootPath) return;
      const dir = parentPath || rootPath;
      const raw = rawName.trim();
      if (!raw) return;
      const name = uniqueNameFor(dir, raw, tree);
      const path = joinPath(dir, name);
      try {
        if (kind === "file") await fsCreateFile(path);
        else await fsCreateDir(path);
        await refreshTree(workspaceRoot);
        if (kind === "file") {
          await handleOpenNode({ path, name, isDirectory: false }, true);
        }
      } catch (error) {
        window.alert(`Could not create ${kind}: ${String(error)}`);
      }
    },
    [rootPath, tree, workspaceRoot, refreshTree, handleOpenNode]
  );

  const handleRename = useCallback(
    async (file: WorkspaceFile, rawName: string) => {
      if (file.path === rootPath) return;
      const name = rawName.trim();
      if (!name || name === file.name) return;
      const nextPath = joinPath(parentDir(file.path), name);
      if (!workspaceRoot || !isSubPath(workspaceRoot, file.path)) return;
      try {
        await renamePath(file.path, nextPath);
        await refreshTree(workspaceRoot);
      } catch (error) {
        window.alert(`Could not rename: ${String(error)}`);
        return;
      }
      setOpenFiles((current) =>
        current.map((open) => {
          if (!isSubPath(file.path, open.path)) return open;
          const updatedPath = `${nextPath}${open.path.slice(file.path.length)}`;
          return {
            ...open,
            path: updatedPath,
            name: open.path === file.path ? name : open.name,
          };
        })
      );
      if (activePath && isSubPath(file.path, activePath)) {
        setActivePath(`${nextPath}${activePath.slice(file.path.length)}`);
      }
    },
    [workspaceRoot, refreshTree, activePath, rootPath]
  );

  const handleDelete = useCallback(
    async (files: WorkspaceFile[]) => {
      const targets = files.filter((file) => file.path !== rootPath);
      if (targets.length === 0) return;
      const dirtyFiles = openFilesRef.current.filter(
        (open) => open.modified && targets.some((file) => isSubPath(file.path, open.path))
      );
      const label =
        targets.length === 1
          ? `${targets[0].isDirectory ? "folder" : "file"} "${targets[0].name}"`
          : `${targets.length} items`;
      const dirtyWarning =
        dirtyFiles.length > 0
          ? ` This will also discard unsaved changes in ${dirtyFiles
              .map((file) => `"${file.name}"`)
              .join(", ")}.`
          : "";
      if (!window.confirm(`Delete ${label}? This cannot be undone.${dirtyWarning}`)) return;
      if (!workspaceRoot) return;
      try {
        for (const file of targets) {
          if (isSubPath(workspaceRoot, file.path)) await deletePath(file.path);
        }
        await refreshTree(workspaceRoot);
      } catch (error) {
        window.alert(`Could not delete: ${String(error)}`);
        return;
      }
      const remaining = openFilesRef.current.filter(
        (open) => !targets.some((file) => isSubPath(file.path, open.path))
      );
      if (remaining.length !== openFilesRef.current.length) {
        setOpenFiles(remaining);
        if (activePath && targets.some((file) => isSubPath(file.path, activePath))) {
          setActivePath(remaining.length ? remaining[remaining.length - 1].path : null);
        }
      }
    },
    [workspaceRoot, refreshTree, activePath, rootPath]
  );

  useEffect(() => {
    if (!workspaceRoot) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    onFsChange((paths) => {
      for (const changed of paths) {
        const match = openFilesRef.current.find((open) => open.path === changed);
        if (!match) continue;
        void pathExists(match.path)
          .then((exists) => {
            if (!exists) {
              setOpenFiles((current) =>
                current.map((open) =>
                  open.path === match.path
                    ? { ...open, deletedFromDisk: true, externalChange: true }
                    : open
                )
              );
              return;
            }
            void readFile(match.path)
              .then((data) => {
                setOpenFiles((current) =>
                  current.map((open) =>
                    open.path !== match.path
                      ? open
                      : open.savedHash === data.hash
                      ? { ...open, externalChange: false, deletedFromDisk: false }
                      : { ...open, externalChange: true }
                  )
                );
              })
              .catch((error) => {
                const message = `Could not check "${match.name}" after a filesystem change: ${String(error)}`;
                setWorkspaceErrors((current) =>
                  current.includes(message) ? current : [...current, message]
                );
              });
          })
          .catch((error) => {
            const message = `Could not check "${match.name}" after a filesystem change: ${String(error)}`;
            setWorkspaceErrors((current) =>
              current.includes(message) ? current : [...current, message]
            );
          });
      }
      const tasksPath = joinPath(joinPath(workspaceRoot, ".devpilot"), "tasks.json");
      if (paths.some((changed) => changed === tasksPath)) void refreshCustomTasks();
      if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
      refreshTimer.current = window.setTimeout(() => {
        void refreshTree(workspaceRoot);
      }, 300);
    }).then((dispose) => {
      if (disposed) dispose();
      else unlisten = dispose;
    });
    return () => {
      disposed = true;
      unlisten?.();
      if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
    };
  }, [workspaceRoot, refreshTree, refreshCustomTasks]);

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
      const un = await getCurrentWindow().onCloseRequested((event) => {
        const dirty = openFilesRef.current.filter((file) => file.modified);
        if (dirty.length === 0) return;
        const label =
          dirty.length === 1 ? `"${dirty[0].name}"` : `${dirty.length} open files`;
        const discard = window.confirm(
          `${label} has unsaved changes. Close the window without saving?`
        );
        if (!discard) event.preventDefault();
      });
      if (disposed) un();
      else unlisten = un;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const handleActivity = useCallback(
    (view: PrimaryView) => {
      if (showSidebar && activeView === view) {
        setShowSidebar(false);
        return;
      }
      setActiveView(view);
      setShowSidebar(true);
    },
    [showSidebar, activeView]
  );

  const handleShowView = useCallback((view: PrimaryView) => {
    setActiveView(view);
    setShowSidebar(true);
  }, []);

  const createNewTerminal = useCallback(() => {
    setShowPanel(true);
    setPanelTab("terminal");
    setTerminalFocusSignal((value) => value + 1);
    setNewTerminalSignal((value) => value + 1);
  }, []);

  const splitTerminal = useCallback(() => {
    setShowPanel(true);
    setPanelTab("terminal");
    setSplitTerminalSignal((value) => value + 1);
  }, []);

  const splitTerminalDown = useCallback(() => {
    setShowPanel(true);
    setPanelTab("terminal");
    setSplitDownTerminalSignal((value) => value + 1);
  }, []);

  const duplicateTerminal = useCallback(() => {
    setShowPanel(true);
    setPanelTab("terminal");
    setDuplicateTerminalSignal((value) => value + 1);
  }, []);

  const toggleTerminalMaximized = useCallback(() => {
    setShowPanel(true);
    setPanelTab("terminal");
    setMaximizeTerminalSignal((value) => value + 1);
  }, []);

  const clearTerminal = useCallback(() => {
    setShowPanel(true);
    setPanelTab("terminal");
    setClearTerminalSignal((value) => value + 1);
  }, []);

  shortcutsRef.current = (event) => {
    if (paletteMode || settingsOpen) return;
    const key = event.key.toLowerCase();

    // While the shell has focus, keys it needs (Ctrl+S, Ctrl+F, Ctrl+W, ...)
    // go to the shell instead of triggering the matching editor command.
    // Panel/palette shortcuts still work, matching VS Code.
    const target = event.target;
    const inTerminal =
      target instanceof Element && target.closest(".terminal-host") !== null;
    if (
      inTerminal &&
      !event.shiftKey &&
      (event.ctrlKey || event.metaKey) &&
      ["f", "h", "s", "w", "n", "g"].includes(key)
    ) {
      return;
    }

    if (key === "f5") {
      event.preventDefault();
      void handleRunActiveFile();
      return;
    }
    if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && key === "f") {
      event.preventDefault();
      editorActionsRef.current?.formatDocument();
      return;
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey) {
      if (key === "z") {
        event.preventDefault();
        setEditorSettings((current) => ({ ...current, wordWrap: !current.wordWrap }));
      }
      return;
    }

    const ctrl = event.ctrlKey || event.metaKey;
    if (!ctrl) return;

    if (event.shiftKey && key === "b") {
      event.preventDefault();
      void handleBuildActiveFile();
      return;
    }
    if (!event.shiftKey && key === ",") {
      event.preventDefault();
      setSettingsOpen(true);
      return;
    }
    if (!event.shiftKey && key === "g") {
      event.preventDefault();
      editorActionsRef.current?.goToLine();
      return;
    }
    if (event.shiftKey && key === "o") {
      event.preventDefault();
      editorActionsRef.current?.goToSymbol();
      return;
    }
    if (!event.shiftKey && key === "f") {
      event.preventDefault();
      editorActionsRef.current?.find();
      return;
    }
    if (!event.shiftKey && key === "h") {
      event.preventDefault();
      editorActionsRef.current?.replace();
      return;
    }
    if (!event.shiftKey && key === "s") {
      event.preventDefault();
      handleSave();
      return;
    }
    if (event.shiftKey && key === "s") {
      event.preventDefault();
      void handleSaveAs();
      return;
    }
    if (!event.shiftKey && key === "w") {
      event.preventDefault();
      if (activePath) handleClose(activePath);
      return;
    }
    if (!event.shiftKey && key === "n") {
      event.preventDefault();
      handleNewFile();
      return;
    }
    if (!event.shiftKey && key === "b") {
      event.preventDefault();
      setShowSidebar((value) => !value);
      return;
    }
    if (!event.shiftKey && key === "j") {
      event.preventDefault();
      setShowPanel((value) => !value);
      return;
    }
    if (event.shiftKey && event.code === "Digit5") {
      event.preventDefault();
      splitTerminal();
      return;
    }
    if (event.code === "Backquote") {
      event.preventDefault();
      if (event.shiftKey) {
        createNewTerminal();
        return;
      }
      if (!showPanel || panelTab !== "terminal") {
        setShowPanel(true);
        setPanelTab("terminal");
        setTerminalFocusSignal((value) => value + 1);
      } else if (!terminalFocused) {
        setTerminalFocusSignal((value) => value + 1);
      } else {
        setShowPanel(false);
      }
      return;
    }
    if (event.shiftKey && key === "p") {
      event.preventDefault();
      setPaletteMode("commands");
      return;
    }
    if (!event.shiftKey && key === "p") {
      event.preventDefault();
      setPaletteMode("files");
      return;
    }
    if (event.shiftKey && key === "e") {
      event.preventDefault();
      handleShowView("explorer");
      return;
    }
    if (event.shiftKey && key === "f") {
      event.preventDefault();
      handleShowView("search");
      return;
    }
    if (event.shiftKey && key === "g") {
      event.preventDefault();
      handleShowView("source-control");
      return;
    }
    if (event.shiftKey && key === "d") {
      event.preventDefault();
      handleShowView("run");
      return;
    }
    if (event.shiftKey && key === "x") {
      event.preventDefault();
      handleShowView("extensions");
      return;
    }
    if (event.shiftKey && key === "m") {
      event.preventDefault();
      setPanelTab("problems");
      setShowPanel(true);
      return;
    }
    if (event.shiftKey && key === "u") {
      event.preventDefault();
      setPanelTab("output");
      setShowPanel(true);
      return;
    }
    if (event.shiftKey && key === "y") {
      event.preventDefault();
      setPanelTab("debug");
      setShowPanel(true);
    }
  };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => shortcutsRef.current(event);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const beginResize = (
    event: React.MouseEvent<HTMLDivElement>,
    region: "sidebar" | "secondary" | "panel"
  ) => {
    event.preventDefault();
    const horizontal = region !== "panel";
    const start = horizontal ? event.clientX : event.clientY;
    const initial =
      region === "sidebar" ? sidebarWidth : region === "secondary" ? secondaryWidth : panelHeight;

    const move = (next: MouseEvent) => {
      const delta = (horizontal ? next.clientX : next.clientY) - start;
      if (region === "sidebar") {
        setSidebarWidth(clamp(initial + delta, MIN_SIDEBAR, MAX_SIDEBAR));
      } else if (region === "secondary") {
        setSecondaryWidth(clamp(initial - delta, MIN_SECONDARY, MAX_SECONDARY));
      } else {
        setPanelHeight(clamp(initial - delta, MIN_PANEL, MAX_PANEL));
      }
    };
    const stop = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", stop);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", stop);
  };

  const keyboardResize = (
    event: React.KeyboardEvent<HTMLDivElement>,
    region: "sidebar" | "secondary" | "panel"
  ) => {
    const direction =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? -1
        : 0;
    if (!direction) return;
    event.preventDefault();
    if (region === "sidebar") {
      setSidebarWidth((width) => clamp(width + direction * 16, MIN_SIDEBAR, MAX_SIDEBAR));
    } else if (region === "secondary") {
      setSecondaryWidth((width) => clamp(width - direction * 16, MIN_SECONDARY, MAX_SECONDARY));
    } else {
      setPanelHeight((height) => clamp(height - direction * 16, MIN_PANEL, MAX_PANEL));
    }
  };

  const layoutStyle = {
    "--sidebar-track": showSidebar ? `${sidebarWidth}px` : "0px",
    "--sidebar-divider": showSidebar ? "1px" : "0px",
    "--secondary-track": showSecondary ? `${secondaryWidth}px` : "0px",
    "--secondary-divider": showSecondary ? "1px" : "0px",
    "--panel-divider": showPanel ? "4px" : "0px",
    "--panel-height": showPanel ? `${panelHeight}px` : "0px",
  } as CSSProperties;

  const titleSuffix = `${rootName} — DevPilot AI IDE`;

  useEffect(() => {
    void initializeExtensionRuntime();
  }, []);

  useEffect(() => {
    configureExtensionRuntime({
      workspaceRoot,
      getActiveEditor: () => {
        const file = activeFileRef.current;
        if (!file) return undefined;
        return {
          path: file.path,
          languageId: languageForPath(file.path),
          language: languageForPath(file.path),
          selectedText: editorActionsRef.current?.getSelectedText() ?? "",
          content: file.content,
        };
      },
      getSelectedText: () => editorActionsRef.current?.getSelectedText() ?? "",
      applyEditorEdit: (content) => {
        editorActionsRef.current?.replaceContent(content);
      },
      runInTerminal: (command) => {
        setShowPanel(true);
        setPanelTab("terminal");
        setTerminalCommandRequest({
          id: Date.now(),
          command,
        });
      },
    });
  }, [workspaceRoot]);

  useEffect(() => {
    if (!activeLanguage) return;
    void notifyLanguageActivation(activeLanguage);
  }, [activeLanguage]);

  // Opening a file in the editor replaces the extension details page so the
  // editor remains the primary surface for source code.
  useEffect(() => {
    setExtensionPage(null);
  }, [activePath]);

  useEffect(() => {
    const update = () => setExtensionCommands(getRegisteredExtensionCommands());
    update();
    return subscribeExtensionCommands(update);
  }, []);

  useEffect(
    () =>
      subscribeExtensionNotifications((notification) => {
        setExtensionToasts((current) => [...current.slice(-3), notification]);
      }),
    []
  );

  useEffect(() => {
    if (extensionToasts.length === 0) return;
    const timer = window.setTimeout(() => {
      setExtensionToasts((current) => current.slice(1));
    }, 7000);
    return () => window.clearTimeout(timer);
  }, [extensionToasts]);

  useEffect(() => {
    setBuiltinCommandHandler((command) => {
      switch (command) {
        case "workbench.action.files.save":
          handleSave();
          return true;
        case "workbench.action.files.openFolder":
          void handleOpenFolder();
          return true;
        case "workbench.action.find":
          editorActionsRef.current?.find();
          return true;
        case "workbench.action.showCommands":
          setPaletteMode("commands");
          return true;
        default:
          throw new Error(`Command '${command}' is not available.`);
      }
    });
    return () => setBuiltinCommandHandler(null);
  }, [handleSave, handleOpenFolder]);

  const commandItems = useMemo<QuickPickItem[]>(
    () => [
    { id: "file.new", label: "File: New Text File", detail: "Ctrl+N", run: handleNewFile },
    {
      id: "file.openFolder",
      label: "File: Open Folder…",
      detail: "Ctrl+K Ctrl+O",
      run: () => void handleOpenFolder(),
    },
    { id: "file.save", label: "File: Save", detail: "Ctrl+S", run: handleSave },
    {
      id: "file.saveAs",
      label: "File: Save As…",
      detail: "Ctrl+Shift+S",
      run: () => void handleSaveAs(),
    },
    { id: "file.saveAll", label: "File: Save All", run: handleSaveAll },
    { id: "file.revert", label: "File: Revert File", run: () => void handleRevert() },
    {
      id: "edit.find",
      label: "Edit: Find",
      detail: "Ctrl+F",
      run: () => editorActionsRef.current?.find(),
    },
    {
      id: "edit.replace",
      label: "Edit: Replace",
      detail: "Ctrl+H",
      run: () => editorActionsRef.current?.replace(),
    },
    {
      id: "edit.goToLine",
      label: "Go to Line…",
      detail: "Ctrl+G",
      run: () => editorActionsRef.current?.goToLine(),
    },
    {
      id: "edit.goToSymbol",
      label: "Go to Symbol in File…",
      detail: "Ctrl+Shift+O",
      run: () => editorActionsRef.current?.goToSymbol(),
    },
    {
      id: "edit.format",
      label: "Format Document",
      detail: "Shift+Alt+F",
      run: () => editorActionsRef.current?.formatDocument(),
    },
    {
      id: "edit.wordWrap",
      label: "View: Toggle Word Wrap",
      detail: "Alt+Z",
      run: () =>
        setEditorSettings((current) => ({ ...current, wordWrap: !current.wordWrap })),
    },
    {
      id: "preferences.open",
      label: "Preferences: Open Settings",
      detail: "Ctrl+,",
      run: () => setSettingsOpen(true),
    },
    {
      id: "run.activeFile",
      label: "Run: Run Active File",
      detail: "F5",
      run: () => void handleRunActiveFile(),
    },
    {
      id: "run.buildActiveFile",
      label: "Run: Build Active File",
      detail: "Ctrl+Shift+B",
      run: () => void handleBuildActiveFile(),
    },
    {
      id: "run.stop",
      label: "Run: Stop Active Task",
      run: handleCancelTask,
    },
    {
      id: "run.output",
      label: "View: Output",
      run: handleShowOutput,
    },
    {
      id: "file.close",
      label: "View: Close Editor",
      detail: "Ctrl+W",
      run: () => {
        if (activePath) handleClose(activePath);
      },
    },
    {
      id: "view.explorer",
      label: "View: Show Explorer",
      detail: "Ctrl+Shift+E",
      run: () => handleShowView("explorer"),
    },
    {
      id: "view.search",
      label: "View: Show Search",
      detail: "Ctrl+Shift+F",
      run: () => handleShowView("search"),
    },
    {
      id: "view.scm",
      label: "View: Show Source Control",
      detail: "Ctrl+Shift+G",
      run: () => handleShowView("source-control"),
    },
    {
      id: "view.run",
      label: "View: Show Run and Debug",
      detail: "Ctrl+Shift+D",
      run: () => handleShowView("run"),
    },
    {
      id: "view.extensions",
      label: "View: Show Extensions",
      detail: "Ctrl+Shift+X",
      run: () => handleShowView("extensions"),
    },
    {
      id: "view.sidebar",
      label: "View: Toggle Primary Side Bar",
      detail: "Ctrl+B",
      run: () => setShowSidebar((value) => !value),
    },
    {
      id: "view.panel",
      label: "View: Toggle Panel",
      detail: "Ctrl+J",
      run: () => setShowPanel((value) => !value),
    },
    {
      id: "view.secondary",
      label: "View: Toggle Secondary Side Bar",
      run: () => setShowSecondary((value) => !value),
    },
    {
      id: "panel.problems",
      label: "View: Problems",
      detail: "Ctrl+Shift+M",
      run: () => {
        setPanelTab("problems");
        setShowPanel(true);
      },
    },
    {
      id: "panel.output",
      label: "View: Output",
      detail: "Ctrl+Shift+U",
      run: () => {
        setPanelTab("output");
        setShowPanel(true);
      },
    },
    {
      id: "panel.ports",
      label: "View: Ports",
      run: () => {
        setPanelTab("ports");
        setShowPanel(true);
      },
    },
    {
      id: "panel.debug",
      label: "View: Debug Console",
      detail: "Ctrl+Shift+Y",
      run: () => {
        setPanelTab("debug");
        setShowPanel(true);
      },
    },
    {
      id: "panel.terminal",
      label: "View: Terminal",
      detail: "Ctrl+`",
      run: () => {
        setPanelTab("terminal");
        setShowPanel(true);
        setTerminalFocusSignal((value) => value + 1);
      },
    },
    {
      id: "panel.spellchecker",
      label: "Spellchecker: Show",
      run: () => {
        setPanelTab("spellchecker");
        setShowPanel(true);
      },
    },
    {
      id: "terminal.new",
      label: "Terminal: Create New Terminal",
      detail: "Ctrl+Shift+`",
      run: createNewTerminal,
    },
    {
      id: "terminal.split",
      label: "Terminal: Split Terminal Right",
      detail: "Ctrl+Shift+5",
      run: splitTerminal,
    },
    {
      id: "terminal.splitDown",
      label: "Terminal: Split Terminal Down",
      run: splitTerminalDown,
    },
    {
      id: "terminal.duplicate",
      label: "Terminal: Duplicate Terminal",
      run: duplicateTerminal,
    },
    {
      id: "terminal.toggleMaximized",
      label: "Terminal: Toggle Maximized Panel",
      run: toggleTerminalMaximized,
    },
    {
      id: "terminal.clear",
      label: "Terminal: Clear",
      run: clearTerminal,
    },
    {
      id: "help.about",
      label: "Help: About",
      run: () => window.alert("DevPilot AI IDE\nVersion 0.1.0"),
    },
    ...extensionCommands.map((command) => ({
      id: `extension:${command.extensionId}:${command.command}`,
      label: `${command.extensionName}: ${command.title}`,
      detail: command.command,
      run: () => {
        void executeExtensionCommand(command.command).catch((error: unknown) => {
          pushExtensionNotification(
            "error",
            error instanceof Error ? error.message : String(error),
            command.extensionId
          );
        });
      },
    })),
    ],
    [
      handleNewFile,
      handleOpenFolder,
      handleSave,
      handleSaveAs,
      handleSaveAll,
      handleRevert,
      activePath,
      handleClose,
      handleShowView,
      createNewTerminal,
      splitTerminal,
      splitTerminalDown,
      duplicateTerminal,
      toggleTerminalMaximized,
      clearTerminal,
      extensionCommands,
    ]
  );

  const fileItems = useMemo<QuickPickItem[]>(
    () =>
      flattenFiles(tree).map((file) => ({
        id: `file:${file.path}`,
        label: file.name,
        detail: file.path,
        run: () => void handleOpenNode(file, true),
      })),
    [tree, handleOpenNode]
  );

  return (
    <div
      className={[
        "app",
        colorTheme === "light" ? "theme-light" : "",
        showSidebar ? "" : "hide-sidebar",
        showSecondary ? "" : "hide-secondary",
        showPanel ? "" : "hide-panel",
      ]
        .filter(Boolean)
        .join(" ")}
      style={layoutStyle}
    >
      <header className="toolbar">
        <MenuBar
          activeView={activeView}
          panelTab={panelTab}
          showSidebar={showSidebar}
          showSecondary={showSecondary}
          showPanel={showPanel}
          onShowView={handleShowView}
          onToggleSidebar={() => setShowSidebar((value) => !value)}
          onSelectPanelTab={(tab) => {
            setPanelTab(tab);
            setShowPanel(true);
          }}
          onToggleSecondary={() => setShowSecondary((value) => !value)}
          onTogglePanel={() => setShowPanel((value) => !value)}
          onNewFile={handleNewFile}
          onOpenFolder={handleOpenFolder}
          recentWorkspaces={recentWorkspaces}
          onOpenRecent={handleOpenRecent}
          fileIconTheme={fileIconTheme}
          onSelectFileIconTheme={setFileIconTheme}
          colorTheme={colorTheme}
          onSelectColorTheme={setColorTheme}
          onSave={handleSave}
          onSaveAs={handleSaveAs}
          onSaveAll={handleSaveAll}
          onRevert={handleRevert}
          onCloseActive={() => {
            if (activeFile) handleClose(activeFile.path);
          }}
          onCommandPalette={() => setPaletteMode("commands")}
          onQuickOpen={() => setPaletteMode("files")}
          onNewTerminal={createNewTerminal}
          onSplitTerminal={splitTerminal}
          onSplitTerminalDown={splitTerminalDown}
          onDuplicateTerminal={duplicateTerminal}
          onToggleTerminalMaximized={toggleTerminalMaximized}
          onClearTerminal={clearTerminal}
          tasks={customTasks}
          runningTaskLabel={runningTask?.label ?? null}
          onRunTask={handleRunCustomTask}
          onBuildActiveFile={() => void handleBuildActiveFile()}
          onRunSelectedText={handleRunSelectedText}
          onShowRunningTasks={() => {
            handleShowView("run");
            handleShowOutput();
          }}
          onRestartTask={() => void handleRestartTask()}
          onCancelTask={handleCancelTask}
          onConfigureTasks={() => void handleConfigureTasks()}
        />
        <div className="toolbar-title" title={activeFile ? activeFile.path : rootName}>
          {activeFile ? `${activeFile.name} — ${titleSuffix}` : titleSuffix}
        </div>
        <div className="toolbar-actions">
          <button
            className={`layout-button${showSidebar ? " active" : ""}`}
            title="Toggle Primary Side Bar"
            aria-label="Toggle Primary Side Bar"
            aria-pressed={showSidebar}
            onClick={() => setShowSidebar((value) => !value)}
          >
            <PanelLeft size={16} />
          </button>
          <button
            className={`layout-button${showPanel ? " active" : ""}`}
            title="Toggle Panel"
            aria-label="Toggle Panel"
            aria-pressed={showPanel}
            onClick={() => setShowPanel((value) => !value)}
          >
            <PanelBottom size={16} />
          </button>
          <button
            className={`layout-button${showSecondary ? " active" : ""}`}
            title="Toggle Secondary Side Bar"
            aria-label="Toggle Secondary Side Bar"
            aria-pressed={showSecondary}
            onClick={() => setShowSecondary((value) => !value)}
          >
            <PanelRight size={16} />
          </button>
          <button
            className="layout-button"
            title="Settings"
            aria-label="Settings"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={16} />
          </button>
        </div>
      </header>

      <aside className="activity-bar" aria-label="Activity Bar">
        {ACTIVITY_ITEMS.map(({ id, label, Icon }) => {
          const active = showSidebar && activeView === id;
          return (
            <button
              key={id}
              className={`activity-button${active ? " active" : ""}`}
              title={label}
              aria-label={label}
              aria-pressed={active}
              onClick={() => handleActivity(id)}
            >
              <Icon size={22} strokeWidth={1.6} />
            </button>
          );
        })}
        <div className="activity-divider" />
        <button
          className={`activity-button${showSecondary ? " active" : ""}`}
          title="Agent (Secondary Side Bar)"
          aria-label="Agent"
          aria-pressed={showSecondary}
          onClick={() => setShowSecondary((value) => !value)}
        >
          <Sparkles size={22} strokeWidth={1.6} />
        </button>
        <div className="activity-spacer" />
        <button
          className="activity-button"
          title="Settings"
          aria-label="Settings"
          onClick={() => setSettingsOpen(true)}
        >
          <Settings size={22} strokeWidth={1.6} />
        </button>
      </aside>

      <aside className="sidebar">
        <SideBar
          view={activeView}
          tree={tree}
          rootName={rootName}
          workspaceRoot={workspaceRoot}
          activePath={activePath}
          activeFile={activeFile ?? null}
          onOpenFile={handleOpenNode}
          onOpenSearchMatch={handleOpenSearchMatch}
          onCreate={handleCreate}
          onRename={handleRename}
          onDelete={handleDelete}
          onRefresh={handleRefresh}
          workspaceLoading={workspaceLoading}
          workspaceErrors={workspaceErrors}
          fileIconTheme={fileIconTheme}
          toolchains={toolchains}
          toolchainsLoading={toolchainsLoading}
          runningLabel={runningTask?.label ?? null}
          onRefreshToolchains={handleRefreshToolchains}
          onRunActiveFile={handleRunActiveFile}
          onBuildActiveFile={handleBuildActiveFile}
          onCancelTask={handleCancelTask}
          onRunCustomTask={handleRunCustomTask}
          onShowOutput={handleShowOutput}
          onOpenExtension={setExtensionPage}
        />
      </aside>
      <div
        className="sidebar-resizer"
        role="separator"
        aria-label="Resize primary side bar"
        aria-orientation="vertical"
        tabIndex={0}
        onMouseDown={(event) => beginResize(event, "sidebar")}
        onKeyDown={(event) => keyboardResize(event, "sidebar")}
      />

      <main className="editor-area">
        {extensionPage ? (
          <ExtensionEditorPage
            target={extensionPage}
            onClose={() => setExtensionPage(null)}
          />
        ) : (
          <Editor
            openFiles={openFiles}
            activePath={activePath}
            onChange={handleChange}
            onActivate={activateTab}
            onClose={handleClose}
            onCloseOthers={handleCloseOthers}
            onCloseAll={handleCloseAll}
            onReorder={handleReorderTabs}
            onRename={handleRenameTab}
            onCursorPosition={(line, column) => setCursor({ line, column })}
            onOpenFolder={handleOpenFolder}
            showWelcome={!workspaceRoot}
            recentWorkspaces={recentWorkspaces}
            onOpenRecent={handleOpenRecent}
            onReloadExternalChange={handleRevert}
            onKeepLocalVersion={handleKeepLocalVersion}
            fileIconTheme={fileIconTheme}
            colorTheme={colorTheme}
            settings={editorSettings}
            actionsRef={editorActionsRef}
            revealPosition={revealPosition}
          />
        )}
      </main>

      <div
        className="secondary-resizer"
        role="separator"
        aria-label="Resize secondary side bar"
        aria-orientation="vertical"
        tabIndex={0}
        onMouseDown={(event) => beginResize(event, "secondary")}
        onKeyDown={(event) => keyboardResize(event, "secondary")}
      />
      <aside className="secondary">
        <AgentPanel />
      </aside>

      <div
        className="panel-resizer"
        role="separator"
        aria-label="Resize panel"
        aria-orientation="horizontal"
        tabIndex={0}
        onMouseDown={(event) => beginResize(event, "panel")}
        onKeyDown={(event) => keyboardResize(event, "panel")}
      />
      <section className="panel">
        <TerminalPanel
          activeTab={panelTab}
          onTabChange={setPanelTab}
          onClose={() => setShowPanel(false)}
          output={outputLines}
          onClearOutput={() => setOutputLines([])}
          workspaceRoot={workspaceRoot}
          focusSignal={terminalFocusSignal}
          newTerminalSignal={newTerminalSignal}
          splitSignal={splitTerminalSignal}
          splitDownSignal={splitDownTerminalSignal}
          duplicateSignal={duplicateTerminalSignal}
          maximizeSignal={maximizeTerminalSignal}
          clearSignal={clearTerminalSignal}
          runCommandRequest={terminalCommandRequest}
          colorTheme={colorTheme}
          onTerminalFocusChange={setTerminalFocused}
          onOpenFile={handleOpenFileFromTerminal}
        />
      </section>

      <footer className="status">
        <div className="status-left">
          <span className="status-item" title="Source control branch">
            <GitBranch size={12} /> main
          </span>
          <span className="status-item" title={workspaceRoot ?? "No folder opened"}>
            {rootName}
          </span>
          <span className="status-item">{workspaceRoot ? "Workspace" : "No Folder"}</span>
          {workspaceLoading && (
            <span className="status-item" role="status" aria-live="polite">
              Loading workspace…
            </span>
          )}
          {workspaceErrors.length > 0 && (
            <span
              className="status-item status-warning"
              role="alert"
              title={workspaceErrors.join("\n")}
            >
              Workspace issues: {workspaceErrors.length}
            </span>
          )}
        </div>
        <div className="status-right">
          {activeFile && <span className="status-item">{activeFile.language}</span>}
          {activeFile?.deletedFromDisk && (
            <span className="status-item status-warning">Deleted on disk</span>
          )}
          {activeFile?.externalChange && !activeFile?.deletedFromDisk && (
            <span className="status-item status-warning">Changed on disk</span>
          )}
          <span className="status-item">
            {ENCODING_LABELS[activeFile?.encoding ?? "utf8"] ?? "UTF-8"}
          </span>
          <span className="status-item">{EOL_LABELS[activeFile?.eol ?? "lf"] ?? "LF"}</span>
          <span className="status-item">Spaces: {editorSettings.tabSize}</span>
          <span className="status-item">
            Ln {cursor.line}, Col {cursor.column}
          </span>
          <span className="status-item" title="Notifications">
            <Bell size={12} />
          </span>
        </div>
      </footer>

      {settingsOpen && (
        <SettingsDialog
          settings={editorSettings}
          onChange={(next) => setEditorSettings(normalizeEditorSettings(next))}
          colorTheme={colorTheme}
          fileIconTheme={fileIconTheme}
          onColorThemeChange={setColorTheme}
          onFileIconThemeChange={setFileIconTheme}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {paletteMode && (
        <QuickPick
          items={paletteMode === "commands" ? commandItems : fileItems}
          placeholder={
            paletteMode === "commands" ? "Search commands…" : "Search files by name…"
          }
          onClose={() => setPaletteMode(null)}
        />
      )}

      {extensionToasts.length > 0 && (
        <div className="ext-toast-stack" role="region" aria-label="Extension notifications">
          {extensionToasts.map((toast) => (
            <div key={toast.id} className={`ext-toast ${toast.kind}`}>
              {toast.kind === "info" ? (
                <CheckCircle2 size={14} />
              ) : (
                <AlertTriangle size={14} />
              )}
              <div className="ext-toast-body">
                <span>{toast.message}</span>
                {toast.extensionId && (
                  <small>{toast.extensionId}</small>
                )}
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() =>
                  setExtensionToasts((current) =>
                    current.filter((item) => item.id !== toast.id)
                  )
                }
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
