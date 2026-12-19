import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { ArrowDownToLine, ChevronDown, ChevronUp, Copy, History, Search, X } from "lucide-react";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon, type ISearchOptions } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import {
  Terminal,
  type IDecoration,
  type ILink,
  type IMarker,
  type ITheme,
} from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import {
  closeTerminal,
  onTerminalExit,
  onTerminalOutput,
  openExternalUrl,
  resizeTerminal,
  startTerminal,
  writeTerminal,
} from "../services/terminal";
import type { TerminalSettings } from "../services/terminalSettings";
import { isTauri } from "../services/workspace";
import type { ColorTheme } from "../types";

// Terminal palettes mirroring VS Code's default Dark+ / Light+ terminals so the
// shell matches the workbench instead of xterm's built-in colors.
const DARK_TERMINAL_THEME: ITheme = {
  background: "#1e1e1e",
  foreground: "#cccccc",
  cursor: "#aeafad",
  selectionBackground: "#264f78",
  black: "#000000",
  red: "#cd3131",
  green: "#0dbc79",
  yellow: "#e5e510",
  blue: "#2472c8",
  magenta: "#bc3fbc",
  cyan: "#11a8cd",
  white: "#e5e5e5",
  brightBlack: "#666666",
  brightRed: "#f14c4c",
  brightGreen: "#23d18b",
  brightYellow: "#f5f543",
  brightBlue: "#3b8eea",
  brightMagenta: "#d670d6",
  brightCyan: "#29b8db",
  brightWhite: "#e5e5e5",
};

const LIGHT_TERMINAL_THEME: ITheme = {
  background: "#ffffff",
  foreground: "#333333",
  cursor: "#333333",
  selectionBackground: "#add6ff",
  black: "#000000",
  red: "#cd3131",
  green: "#00bc00",
  yellow: "#949800",
  blue: "#0451a5",
  magenta: "#bc05bc",
  cyan: "#0598bc",
  white: "#555555",
  brightBlack: "#666666",
  brightRed: "#cd3131",
  brightGreen: "#14ce14",
  brightYellow: "#b5ba00",
  brightBlue: "#0451a5",
  brightMagenta: "#bc05bc",
  brightCyan: "#0598bc",
  brightWhite: "#a5a5a5",
};

function terminalTheme(colorTheme: ColorTheme): ITheme {
  return colorTheme === "light" ? LIGHT_TERMINAL_THEME : DARK_TERMINAL_THEME;
}

const SEARCH_OPTIONS: ISearchOptions = {
  decorations: {
    matchBackground: "#515c6a",
    matchBorder: "#515c6a",
    matchOverviewRuler: "#d18616",
    activeMatchBackground: "#515c6a",
    activeMatchBorder: "#ffd700",
    activeMatchColorOverviewRuler: "#ffd700",
  },
};

// Matches workspace file paths with optional :line:column suffixes, e.g.
// "src/App.tsx:12:3", "./script.sh", "/tmp/log.txt", "C:\\repo\\main.rs:4".
const FILE_LINK_PATTERN =
  /((?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|\/)?(?:[\w.@~+-]+[\\/])*[\w.@~+-]+\.[A-Za-z][A-Za-z0-9]{0,7})(?::(\d+))?(?::(\d+))?/g;

const USER_AGENT = typeof navigator === "undefined" ? "" : navigator.userAgent;
const IS_MAC = /Mac/i.test(USER_AGENT);
const IS_WINDOWS = /Windows/i.test(USER_AGENT);

function normalizeTerminalCwd(workspaceRoot: string, rawCwd: string): string {
  const cwd = rawCwd.trim();
  const windowsRoot = /^[A-Za-z]:/.test(workspaceRoot) || workspaceRoot.includes("\\");
  if (!windowsRoot) return cwd;
  const msys = cwd.match(/^\/(?:cygdrive\/)?([A-Za-z])\/(.*)$/);
  if (msys) {
    return `${msys[1].toUpperCase()}:\\${msys[2].replace(/\//g, "\\")}`;
  }
  if (cwd.startsWith("\\\\?\\UNC\\")) return `\\\\${cwd.slice("\\\\?\\UNC\\".length)}`;
  if (cwd.startsWith("\\\\?\\")) return cwd.slice("\\\\?\\".length);
  return cwd;
}

function resolveWorkspacePath(workspaceRoot: string, rawPath: string): string {
  const cleaned = rawPath.trim();
  const windowsRoot = /^[A-Za-z]:/.test(workspaceRoot) || workspaceRoot.includes("\\");
  if (windowsRoot) {
    // Git Bash prints POSIX-style paths such as /c/Users/...; translate them
    // back to native Windows paths before opening them in the editor.
    const msys = cleaned.match(/^\/(?:cygdrive\/)?([A-Za-z])\/(.*)$/);
    if (msys) {
      return `${msys[1].toUpperCase()}:\\${msys[2].replace(/\//g, "\\")}`;
    }
    if (/^[A-Za-z]:[\\/]/.test(cleaned) || cleaned.startsWith("\\\\")) {
      return cleaned;
    }
  } else if (cleaned.startsWith("/")) {
    return cleaned;
  }
  const root = workspaceRoot.replace(/[\\/]+$/, "");
  const separator = windowsRoot ? "\\" : "/";
  const relative = cleaned
    .replace(/^\.{1,2}[\\/]/, "")
    .split(/[\\/]/)
    .filter(Boolean)
    .join(separator);
  return `${root}${separator}${relative}`;
}

interface TerminalViewProps {
  terminalId: string;
  workspaceRoot: string;
  shellProfile: string;
  settings: TerminalSettings;
  initialCwd?: string;
  initialCommand?: string;
  environment?: Record<string, string>;
  extraArgs?: string[];
  active: boolean;
  focused?: boolean;
  focusSignal: number;
  colorTheme: ColorTheme;
  onFocusChange?: (focused: boolean) => void;
  onOpenFile?: (path: string, line?: number, column?: number) => void;
  onCwdChange?: (terminalId: string, cwd: string) => void;
  onCommandStart?: (terminalId: string, command: string) => void;
  onCommandResult?: (terminalId: string, result: TerminalCommandResult) => void;
  onStatusChange: (terminalId: string, status: TerminalStatus) => void;
}

export type TerminalStatus = "starting" | "running" | "exited" | "error";

export interface TerminalCommandResult {
  command?: string;
  exitCode: number;
  durationMs: number;
}

export interface TerminalViewHandle {
  clear: () => void;
  focus: () => void;
}

const HISTORY_STORAGE_KEY = "devpilot:terminal-history";
const HISTORY_EVENT = "devpilot:terminal-history-updated";
const MAX_HISTORY = 500;

interface StoredHistory {
  commands: string[];
  error: string | null;
}

function loadHistory(): StoredHistory {
  try {
    const stored = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!stored) return { commands: [], error: null };
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) {
      return { commands: [], error: "Stored terminal history is not a list." };
    }
    return {
      commands: parsed
        .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
        .slice(-MAX_HISTORY),
      error: null,
    };
  } catch (reason) {
    return {
      commands: [],
      error: `Could not load terminal history: ${reason instanceof Error ? reason.message : String(reason)}`,
    };
  }
}

const TerminalView = forwardRef<TerminalViewHandle, TerminalViewProps>(function TerminalView({
  terminalId,
  workspaceRoot,
  shellProfile,
  settings,
  initialCwd,
  initialCommand,
  environment,
  extraArgs,
  active,
  focused: focusedProp,
  focusSignal,
  colorTheme,
  onFocusChange,
  onOpenFile,
  onCwdChange,
  onCommandStart,
  onCommandResult,
  onStatusChange,
}: TerminalViewProps, ref) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const ptyRunRef = useRef(0);
  const focused = focusedProp ?? active;
  const wasFocusedRef = useRef(focused);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const activeRef = useRef(active);
  activeRef.current = active;
  const colorThemeRef = useRef(colorTheme);
  colorThemeRef.current = colorTheme;
  const onFocusChangeRef = useRef(onFocusChange);
  onFocusChangeRef.current = onFocusChange;
  const workspaceRootRef = useRef(workspaceRoot);
  workspaceRootRef.current = workspaceRoot;
  const onOpenFileRef = useRef(onOpenFile);
  onOpenFileRef.current = onOpenFile;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const initialCwdRef = useRef(initialCwd);
  initialCwdRef.current = initialCwd;
  const initialCommandRef = useRef(initialCommand);
  const environmentRef = useRef(environment);
  environmentRef.current = environment;
  const extraArgsRef = useRef(extraArgs);
  extraArgsRef.current = extraArgs;
  const onCwdChangeRef = useRef(onCwdChange);
  onCwdChangeRef.current = onCwdChange;
  const onCommandStartRef = useRef(onCommandStart);
  onCommandStartRef.current = onCommandStart;
  const onCommandResultRef = useRef(onCommandResult);
  onCommandResultRef.current = onCommandResult;
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const findOpenRef = useRef(false);
  const sessionIdRef = useRef<string | null>(null);
  const sessionReadyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [findOpen, setFindOpen] = useState(false);
  findOpenRef.current = findOpen;
  const [pendingPaste, setPendingPaste] = useState<string | null>(null);
  const [findTerm, setFindTerm] = useState("");
  const [findResult, setFindResult] = useState({ index: -1, count: 0 });
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const supported = isTauri();

  useImperativeHandle(
    ref,
    () => ({
      clear: () => {
        const terminal = terminalRef.current;
        if (!terminal) return;
        terminal.clear();
        terminal.focus();
      },
      focus: () => terminalRef.current?.focus(),
    }),
    []
  );

  const [storedHistory] = useState(loadHistory);
  const [commandHistory, setCommandHistory] = useState(storedHistory.commands);
  const [historyError, setHistoryError] = useState<string | null>(storedHistory.error);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [historyNotice, setHistoryNotice] = useState<string | null>(null);
  const historyInitializedRef = useRef(false);

  const filteredHistory = useMemo(() => {
    const query = historySearch.trim().toLocaleLowerCase();
    return commandHistory
      .filter((command) => command.toLocaleLowerCase().includes(query))
      .slice()
      .reverse();
  }, [commandHistory, historySearch]);

  useEffect(() => {
    if (!historyInitializedRef.current) {
      historyInitializedRef.current = true;
      return;
    }
    try {
      window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(commandHistory));
      window.dispatchEvent(new CustomEvent(HISTORY_EVENT, { detail: commandHistory }));
      setHistoryError(null);
    } catch (reason) {
      setHistoryError(
        `Could not save terminal history: ${reason instanceof Error ? reason.message : String(reason)}`
      );
    }
  }, [commandHistory]);

  useEffect(() => {
    const syncHistory = (event: Event) => {
      if (!(event instanceof CustomEvent) || !Array.isArray(event.detail)) return;
      const commands = event.detail.filter(
        (value): value is string => typeof value === "string" && value.trim().length > 0
      ).slice(-MAX_HISTORY);
      setCommandHistory((current) =>
        current.length === commands.length && current.every((command, index) => command === commands[index])
          ? current
          : commands
      );
    };
    window.addEventListener(HISTORY_EVENT, syncHistory);
    return () => window.removeEventListener(HISTORY_EVENT, syncHistory);
  }, []);

  const requestPaste = useCallback((text: string) => {
    if (!text) return;
    const currentSettings = settingsRef.current;
    if (currentSettings.confirmMultiLinePaste && /[\r\n]/.test(text.trim())) {
      setPendingPaste(text);
      return;
    }
    terminalRef.current?.paste(text);
  }, []);

  const pendingPastePreview = useMemo(() => {
    if (pendingPaste === null) return { lines: 0, preview: "" };
    const lines = pendingPaste.split(/\r?\n/);
    const preview = lines.slice(0, 6).join("\n");
    return {
      lines: lines.length,
      preview: preview.length > 500 ? `${preview.slice(0, 500)}…` : preview,
    };
  }, [pendingPaste]);

  useEffect(() => {
    if (!supported || !workspaceRoot || !hostRef.current) return;

    const host = hostRef.current;
    const fit = new FitAddon();
    const currentSettings = settingsRef.current;
    const terminal = new Terminal({
      cursorBlink: currentSettings.cursorBlink,
      cursorStyle: currentSettings.cursorStyle,
      fontFamily: currentSettings.fontFamily,
      fontSize: currentSettings.fontSize,
      lineHeight: currentSettings.lineHeight,
      scrollback: currentSettings.scrollback,
      overviewRuler: { width: 10 },
      theme: terminalTheme(colorThemeRef.current),
      rightClickSelectsWord: IS_MAC,
    });
    terminal.loadAddon(fit);
    terminal.open(host);
    terminalRef.current = terminal;
    fitRef.current = fit;

    // Command boundaries: every Enter creates a marker so Ctrl+Up/Down can jump
    // between commands even on shells without integration, while OSC 633 from
    // the shell adds the exit status and the shell's current directory.
    const commandMarkers: IMarker[] = [];
    const commandDecorations: IDecoration[] = [];
    let pendingCommandMarker: IMarker | null = null;
    let commandStartedAt = 0;
    let activeCommand = "";

    const registerCommandMarker = (): IMarker | null => {
      const marker = terminal.registerMarker(0);
      if (!marker) return null;
      commandMarkers.push(marker);
      marker.onDispose(() => {
        const index = commandMarkers.indexOf(marker);
        if (index >= 0) commandMarkers.splice(index, 1);
        if (pendingCommandMarker === marker) pendingCommandMarker = null;
      });
      return marker;
    };

    const markCommandStart = () => {
      if (commandStartedAt === 0) commandStartedAt = Date.now();
      const active = terminal.buffer.active;
      if (active.type !== "normal") return;
      const cursorLine = active.baseY + active.cursorY;
      let marker: IMarker | null = commandMarkers[commandMarkers.length - 1] ?? null;
      if (!marker || marker.isDisposed || Math.abs(marker.line - cursorLine) > 2) {
        marker = registerCommandMarker();
      }
      pendingCommandMarker = marker;
    };

    const finishCommand = (code: number) => {
      const durationMs =
        commandStartedAt > 0 ? Math.max(0, Date.now() - commandStartedAt) : 0;
      const command = activeCommand;
      commandStartedAt = 0;
      activeCommand = "";
      if (command || durationMs > 0) {
        onCommandResultRef.current?.(terminalId, {
          command: command || undefined,
          exitCode: code,
          durationMs,
        });
      }
      const marker = pendingCommandMarker;
      pendingCommandMarker = null;
      if (!marker || marker.isDisposed) return;
      const decoration = terminal.registerDecoration({
        marker,
        width: 1,
        height: 1,
        overviewRulerOptions: {
          color: code === 0 ? "#3fb950" : "#f85149",
          position: "right",
        },
      });
      if (decoration) commandDecorations.push(decoration);
    };

    const jumpToCommand = (direction: "prev" | "next"): boolean => {
      const active = terminal.buffer.active;
      if (active.type !== "normal") return false;
      const valid = commandMarkers
        .filter((marker) => !marker.isDisposed && marker.line >= 0)
        .sort((left, right) => left.line - right.line);
      if (valid.length === 0) return false;
      const cursorLine = active.baseY + active.cursorY;
      let target: IMarker | null = null;
      if (direction === "prev") {
        for (const marker of valid) {
          if (marker.line < cursorLine) target = marker;
        }
        target ??= valid[0];
      } else {
        for (let index = valid.length - 1; index >= 0; index -= 1) {
          if (valid[index].line > cursorLine) target = valid[index];
        }
        target ??= valid[valid.length - 1];
      }
      if (!target) return false;
      terminal.scrollToLine(Math.max(0, target.line - 1));
      return true;
    };

    const osc = terminal.parser.registerOscHandler(633, (data) => {
      if (data === "C") {
        markCommandStart();
        return true;
      }
      if (data.startsWith("D;")) {
        const parsed = Number.parseInt(data.slice(2), 10);
        finishCommand(Number.isFinite(parsed) ? parsed : 0);
        return true;
      }
      if (data.startsWith("P;Cwd=")) {
        const cwd = normalizeTerminalCwd(
          workspaceRootRef.current,
          data.slice("P;Cwd=".length)
        );
        if (cwd) onCwdChangeRef.current?.(terminalId, cwd);
        return true;
      }
      return true;
    });

    const search = new SearchAddon();
    terminal.loadAddon(search);
    searchRef.current = search;
    const searchResults = search.onDidChangeResults((event) =>
      setFindResult({ index: event.resultIndex, count: event.resultCount })
    );

    // URLs open in the system browser on Ctrl/Cmd+click rather than navigating
    // the desktop webview away from the IDE.
    const webLinks = new WebLinksAddon((event, uri) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      void openExternalUrl(uri).catch((reason: unknown) => {
        setError(`Could not open link: ${String(reason)}`);
      });
    });
    terminal.loadAddon(webLinks);

    // Detect workspace file paths (with optional :line:column) and open them in
    // the editor on Ctrl/Cmd+click, like VS Code's terminal link handling.
    const fileLinks = terminal.registerLinkProvider({
      provideLinks: (y, callback) => {
        const line = terminal.buffer.active.getLine(y - 1);
        if (!line) {
          callback(undefined);
          return;
        }
        const text = line.translateToString(true);
        const links: ILink[] = [];
        FILE_LINK_PATTERN.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = FILE_LINK_PATTERN.exec(text))) {
          const full = match[0];
          const targetPath = match[1];
          const targetLine = match[2] ? Number.parseInt(match[2], 10) : undefined;
          const targetColumn = match[3] ? Number.parseInt(match[3], 10) : undefined;
          // Skip matches that are really part of a URL; the web-links addon
          // handles those.
          if (/https?:\/\/\S*$/i.test(text.slice(0, match.index))) continue;
          const start = match.index;
          links.push({
            range: {
              start: { x: start + 1, y },
              end: { x: start + full.length, y },
            },
            text: full,
            activate: (event) => {
              if (!(event.ctrlKey || event.metaKey)) return;
              event.preventDefault();
              const handler = onOpenFileRef.current;
              if (!handler) return;
              handler(
                resolveWorkspacePath(workspaceRootRef.current, targetPath),
                targetLine,
                targetColumn
              );
            },
          });
        }
        callback(links.length > 0 ? links : undefined);
      },
    });

    const textarea = terminal.textarea;
    const handleFocus = () => {
      if (activeRef.current) onFocusChangeRef.current?.(true);
    };
    const handleBlur = () => {
      if (activeRef.current) onFocusChangeRef.current?.(false);
    };
    textarea?.addEventListener("focus", handleFocus);
    textarea?.addEventListener("blur", handleBlur);

    const copySelection = () => {
      const selection = terminal.getSelection();
      if (!selection || !navigator.clipboard?.writeText) return false;
      void navigator.clipboard.writeText(selection).catch((reason: unknown) => {
        setError(`Could not copy: ${String(reason)}`);
      });
      return true;
    };
    const pasteFromClipboard = () => {
      if (!navigator.clipboard?.readText) return;
      void navigator.clipboard
        .readText()
        .then((text) => {
          if (text) requestPaste(text);
        })
        .catch((reason: unknown) => {
          setError(`Could not paste: ${String(reason)}`);
        });
    };
    const applyFontSize = (next: number) => {
      const bounded = Math.min(40, Math.max(6, next));
      if (terminal.options.fontSize === bounded) return;
      terminal.options.fontSize = bounded;
      if (!hostRef.current?.clientWidth || !hostRef.current.clientHeight) return;
      fit.fit();
      const currentId = sessionIdRef.current;
      if (currentId && sessionReadyRef.current) {
        void resizeTerminal(currentId, terminal.cols, terminal.rows).catch((reason: unknown) => {
          setError(`Could not resize terminal: ${String(reason)}`);
        });
      }
    };
    // Copy-on-select mirrors VS Code: write the selection when the mouse is
    // released rather than on every intermediate selection change.
    const handleMouseUp = () => {
      if (!settingsRef.current.copyOnSelect) return;
      const selection = terminal.getSelection();
      if (selection && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(selection).catch((reason: unknown) => {
          setError(`Could not copy: ${String(reason)}`);
        });
      }
    };
    host.addEventListener("mouseup", handleMouseUp);

    // VS Code-style clipboard handling: Ctrl+C copies a selection (and only
    // sends SIGINT when there is none), Ctrl+V / Ctrl+Shift+V paste, and
    // Ctrl+Shift+C / Ctrl+Insert always copy.
    terminal.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown") return true;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      // Let Ctrl+` / Ctrl+Shift+` bubble to the app so it can toggle or add a
      // terminal while the shell has focus; xterm would otherwise consume it.
      if (mod && (event.key === "`" || event.key === "~")) return false;
      // Let Ctrl+Shift+5 bubble to the app so it can split the terminal.
      if (mod && event.shiftKey && event.code === "Digit5") return false;
      if (mod && !event.shiftKey && !event.altKey && key === "f") {
        event.preventDefault();
        setFindOpen(true);
        return false;
      }
      if (event.key === "Escape" && findOpenRef.current) {
        event.preventDefault();
        setFindOpen(false);
        search.clearDecorations();
        return false;
      }
      if (mod && !event.altKey && (event.key === "=" || event.key === "+")) {
        event.preventDefault();
        applyFontSize((terminal.options.fontSize ?? settingsRef.current.fontSize) + 1);
        return false;
      }
      if (mod && !event.altKey && event.key === "-") {
        event.preventDefault();
        applyFontSize((terminal.options.fontSize ?? settingsRef.current.fontSize) - 1);
        return false;
      }
      if (mod && !event.altKey && event.key === "0") {
        event.preventDefault();
        applyFontSize(settingsRef.current.fontSize);
        return false;
      }
      if (mod && !event.shiftKey && !event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        event.preventDefault();
        const direction = event.key === "ArrowUp" ? "prev" : "next";
        if (!jumpToCommand(direction)) {
          terminal.scrollLines(direction === "prev" ? -1 : 1);
        }
        return false;
      }
      if (mod && event.shiftKey && key === "c") {
        event.preventDefault();
        copySelection();
        return false;
      }
      if (mod && event.shiftKey && key === "v") {
        event.preventDefault();
        pasteFromClipboard();
        return false;
      }
      if (event.key === "Insert") {
        if (event.shiftKey) {
          event.preventDefault();
          pasteFromClipboard();
          return false;
        }
        if (event.ctrlKey) {
          event.preventDefault();
          copySelection();
          return false;
        }
      }
      if (mod && !event.shiftKey && !event.altKey && key === "c" && terminal.hasSelection()) {
        event.preventDefault();
        copySelection();
        return false;
      }
      if (mod && !event.shiftKey && !event.altKey && key === "v") {
        event.preventDefault();
        pasteFromClipboard();
        return false;
      }
      return true;
    });

    // Windows: right-click copies a highlighted selection, otherwise pastes.
    // macOS/Linux: open a context menu (macOS also selects the word, via the
    // rightClickSelectsWord option); the menu is rendered by the component.
    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      if (IS_WINDOWS) {
        if (!copySelection()) pasteFromClipboard();
        return;
      }
      setContextMenu({ x: event.clientX, y: event.clientY });
    };
    host.addEventListener("contextmenu", handleContextMenu);

    const commandBufferRef = { current: "" };
    const captureReliableRef = { current: true };
    const wasAlternateBufferRef = { current: false };
    const input = terminal.onData((data) => {
      const nativeId = sessionIdRef.current;
      if (!nativeId || !sessionReadyRef.current) return;

      if (terminal.buffer.active.type === "alternate") {
        commandBufferRef.current = "";
        captureReliableRef.current = false;
        wasAlternateBufferRef.current = true;
      } else {
        if (wasAlternateBufferRef.current) {
          commandBufferRef.current = "";
          captureReliableRef.current = true;
          wasAlternateBufferRef.current = false;
        }
        for (const character of data) {
          const code = character.codePointAt(0) ?? 0;
          if (code === 13 || code === 10) {
            if (terminal.buffer.active.type === "normal") {
              const currentLine = terminal.buffer.active.baseY + terminal.buffer.active.cursorY;
              const lastMarker = commandMarkers[commandMarkers.length - 1];
              if (!lastMarker || lastMarker.isDisposed || lastMarker.line !== currentLine) {
                registerCommandMarker();
              }
            }
            const command = captureReliableRef.current ? commandBufferRef.current.trim() : "";
            if (command) {
              commandStartedAt = Date.now();
              activeCommand = command;
              onCommandStartRef.current?.(terminalId, command);
              setCommandHistory((previous) => {
                if (previous[previous.length - 1] === command) return previous;
                const next = [...previous, command];
                return next.length > MAX_HISTORY ? next.slice(-MAX_HISTORY) : next;
              });
            }
            commandBufferRef.current = "";
            captureReliableRef.current = true;
          } else if (code === 3 || code === 21) {
            commandBufferRef.current = "";
            captureReliableRef.current = true;
          } else if (code === 8 || code === 127) {
            if (captureReliableRef.current) {
              commandBufferRef.current = Array.from(commandBufferRef.current).slice(0, -1).join("");
            }
          } else if (code < 32) {
            commandBufferRef.current = "";
            captureReliableRef.current = false;
          } else if (captureReliableRef.current) {
            commandBufferRef.current += character;
          }
        }
      }

      void writeTerminal(nativeId, data).catch((reason: unknown) => {
        setError(`Could not write to terminal: ${String(reason)}`);
      });
    });

    const resizeObserver = new ResizeObserver(() => {
      if (hostRef.current?.clientWidth && hostRef.current.clientHeight) {
        fit.fit();
        const terminalId = sessionIdRef.current;
        if (terminalId && sessionReadyRef.current) {
          void resizeTerminal(terminalId, terminal.cols, terminal.rows).catch((reason: unknown) => {
            setError(`Could not resize terminal: ${String(reason)}`);
          });
        }
      }
    });
    resizeObserver.observe(host);

    return () => {
      input.dispose();
      resizeObserver.disconnect();
      searchResults.dispose();
      fileLinks.dispose();
      webLinks.dispose();
      osc.dispose();
      for (const decoration of commandDecorations) decoration.dispose();
      search.dispose();
      searchRef.current = null;
      textarea?.removeEventListener("focus", handleFocus);
      textarea?.removeEventListener("blur", handleBlur);
      host.removeEventListener("contextmenu", handleContextMenu);
      host.removeEventListener("mouseup", handleMouseUp);
      terminal.dispose();
      terminalRef.current = null;
      fitRef.current = null;
    };
  }, [supported, workspaceRoot]);

  // Apply color-theme changes to the existing terminal without recreating it,
  // so scrollback and the running shell are preserved.
  useEffect(() => {
    if (terminalRef.current) terminalRef.current.options.theme = terminalTheme(colorTheme);
  }, [colorTheme]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    terminal.options.fontFamily = settings.fontFamily;
    terminal.options.fontSize = settings.fontSize;
    terminal.options.lineHeight = settings.lineHeight;
    terminal.options.scrollback = settings.scrollback;
    terminal.options.cursorStyle = settings.cursorStyle;
    terminal.options.cursorBlink = settings.cursorBlink;
    if (!hostRef.current?.clientWidth || !hostRef.current.clientHeight) return;
    fitRef.current?.fit();
    const currentId = sessionIdRef.current;
    if (currentId && sessionReadyRef.current) {
      void resizeTerminal(currentId, terminal.cols, terminal.rows).catch((reason: unknown) => {
        setError(`Could not resize terminal: ${String(reason)}`);
      });
    }
  }, [
    settings.cursorBlink,
    settings.cursorStyle,
    settings.fontFamily,
    settings.fontSize,
    settings.lineHeight,
    settings.scrollback,
  ]);

  useEffect(() => {
    if (!supported || !workspaceRoot || !terminalRef.current) return;

    let disposed = false;
    let unlistenOutput: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;
    // Unique native session id per effect run. React StrictMode mounts effects
    // twice in development; reusing `terminalId` would let one run's cleanup
    // close the other run's live PTY or collide on start_terminal.
    const ptyId = `${terminalId}#${++ptyRunRef.current}`;
    sessionIdRef.current = ptyId;
    sessionReadyRef.current = false;
    setError(null);
    onStatusChange(terminalId, "starting");

    const start = async () => {
      try {
        const terminal = terminalRef.current;
        if (!terminal) return;
        unlistenOutput = await onTerminalOutput((payload) => {
          if (payload.terminalId === ptyId) {
            terminal.write(Uint8Array.from(payload.data));
          }
        });
        if (disposed) {
          unlistenOutput?.();
          return;
        }
        unlistenExit = await onTerminalExit((payload) => {
          if (payload.terminalId !== ptyId) return;
          terminal.write("\r\n[Terminal session ended]\r\n");
          sessionIdRef.current = null;
          sessionReadyRef.current = false;
          setError("The terminal session ended. Restart it to continue.");
          onStatusChange(terminalId, "exited");
          void closeTerminal(ptyId).catch((reason: unknown) => {
            setError(`Terminal ended, but cleanup failed: ${String(reason)}`);
          });
        });
        if (disposed) {
          unlistenOutput?.();
          unlistenExit?.();
          return;
        }
        if (hostRef.current?.clientWidth && hostRef.current.clientHeight) {
          fitRef.current?.fit();
        }
        await startTerminal(ptyId, shellProfile, terminal.cols, terminal.rows, {
          cwd: initialCwdRef.current,
          env: environmentRef.current,
          args: extraArgsRef.current,
        });
        if (disposed) {
          await closeTerminal(ptyId);
        } else if (sessionIdRef.current === ptyId) {
          sessionReadyRef.current = true;
          onStatusChange(terminalId, "running");
          const queuedCommand = initialCommandRef.current;
          if (queuedCommand) {
            initialCommandRef.current = undefined;
            await writeTerminal(ptyId, `${queuedCommand}\r`);
          }
        }
      } catch (reason) {
        if (!disposed) {
          setError(`Could not start terminal: ${String(reason)}`);
          onStatusChange(terminalId, "error");
        }
      }
    };

    void start();
    return () => {
      disposed = true;
      unlistenOutput?.();
      unlistenExit?.();
      sessionReadyRef.current = false;
      if (sessionIdRef.current === ptyId) sessionIdRef.current = null;
      void closeTerminal(ptyId).catch((reason: unknown) => {
        console.error("Could not close terminal session.", reason);
      });
    };
  }, [supported, workspaceRoot, shellProfile, retry, terminalId, onStatusChange]);

  useEffect(() => {
    if (!active || !terminalRef.current || !hostRef.current?.clientWidth) return;
    fitRef.current?.fit();
    const terminalId = sessionIdRef.current;
    if (terminalId && sessionReadyRef.current) {
      void resizeTerminal(terminalId, terminalRef.current.cols, terminalRef.current.rows).catch(
        (reason: unknown) => setError(`Could not resize terminal: ${String(reason)}`)
      );
    }
  }, [active]);

  // Move keyboard focus into the shell when this terminal becomes the focused
  // pane/session, and whenever Ctrl+` / the "View: Terminal" command asks for
  // it. The initial mount is skipped so opening the app does not steal focus.
  useEffect(() => {
    const becameFocused = focused && !wasFocusedRef.current;
    wasFocusedRef.current = focused;
    if (focused && (becameFocused || focusSignal > 0)) terminalRef.current?.focus();
  }, [focused, focusSignal]);

  useEffect(() => {
    if (findOpen) {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    }
  }, [findOpen]);

  useEffect(() => {
    if (!contextMenu) return;
    const dismiss = () => setContextMenu(null);
    window.addEventListener("mousedown", dismiss);
    window.addEventListener("keydown", dismiss);
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", dismiss);
    return () => {
      window.removeEventListener("mousedown", dismiss);
      window.removeEventListener("keydown", dismiss);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (pendingPaste === null) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setPendingPaste(null);
      terminalRef.current?.focus();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [pendingPaste]);

  const runFind = (term: string, direction: "next" | "prev") => {
    const search = searchRef.current;
    if (!search) return;
    if (!term) {
      search.clearDecorations();
      setFindResult({ index: -1, count: 0 });
      return;
    }
    if (direction === "next") search.findNext(term, { ...SEARCH_OPTIONS, incremental: true });
    else search.findPrevious(term, SEARCH_OPTIONS);
  };

  const closeFind = () => {
    setFindOpen(false);
    searchRef.current?.clearDecorations();
    terminalRef.current?.focus();
  };

  const menuCopy = () => {
    const terminal = terminalRef.current;
    setContextMenu(null);
    if (!terminal) return;
    const selection = terminal.getSelection();
    if (selection && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(selection)
        .catch((reason: unknown) => setError(`Could not copy: ${String(reason)}`));
    }
    terminal.focus();
  };

  const menuPaste = () => {
    const terminal = terminalRef.current;
    setContextMenu(null);
    if (!terminal) return;
    terminal.focus();
    if (!navigator.clipboard?.readText) return;
    void navigator.clipboard
      .readText()
      .then((text) => {
        if (text) requestPaste(text);
      })
      .catch((reason: unknown) => setError(`Could not paste: ${String(reason)}`));
  };

  const menuSelectAll = () => {
    terminalRef.current?.selectAll();
    terminalRef.current?.focus();
    setContextMenu(null);
  };

  const menuClear = () => {
    terminalRef.current?.clear();
    terminalRef.current?.focus();
    setContextMenu(null);
  };

  const copyHistoryCommand = async (command: string) => {
    try {
      if (!navigator.clipboard) throw new Error("Clipboard access is unavailable.");
      await navigator.clipboard.writeText(command);
      setHistoryNotice("Copied. Paste the command at a shell prompt.");
      setHistoryError(null);
    } catch (reason) {
      setHistoryError(
        `Could not copy command: ${reason instanceof Error ? reason.message : String(reason)}`
      );
    }
  };

  const pasteHistoryCommand = (command: string) => {
    setHistoryOpen(false);
    terminalRef.current?.focus();
    requestPaste(command);
  };

  const closeHistory = () => {
    setHistoryOpen(false);
    if (focusedRef.current) terminalRef.current?.focus();
  };

  if (!supported) {
    return <div className="terminal-placeholder">The integrated terminal is available in the desktop app.</div>;
  }
  if (!workspaceRoot) {
    return <div className="terminal-placeholder">Open a workspace to start a terminal.</div>;
  }

  return (
    <div className="terminal-view">
      <div className="terminal-host" ref={hostRef} />
      <button
        type="button"
        className="terminal-history-trigger"
        title="Search command history"
        aria-label="Search command history"
        aria-expanded={historyOpen}
        onClick={() => {
          if (historyOpen) {
            closeHistory();
          } else {
            setHistorySearch("");
            setHistoryNotice(null);
            setHistoryOpen(true);
          }
        }}
      >
        <History size={14} />
      </button>
      {historyOpen && (
        <div
          className="terminal-history-popover"
          role="dialog"
          aria-label="Command history"
          onKeyDown={(event) => {
            if (event.key === "Escape") closeHistory();
          }}
        >
          <div className="terminal-history-header">
            <strong>Command History</strong>
            <button type="button" aria-label="Close command history" onClick={closeHistory}>
              <X size={14} />
            </button>
          </div>
          <input
            type="search"
            autoFocus
            value={historySearch}
            onChange={(event) => setHistorySearch(event.target.value)}
            placeholder="Search recent commands"
            aria-label="Search recent commands"
          />
          <p className="terminal-history-hint">
            Use the shell's arrow keys for native history. Search or copy saved commands here.
          </p>
          {historyError && <p className="terminal-history-message error" role="alert">{historyError}</p>}
          {historyNotice && <p className="terminal-history-message" role="status">{historyNotice}</p>}
          <div className="terminal-history-list">
            {filteredHistory.map((command, index) => (
              <div className="terminal-history-entry" key={`${index}:${command}`}>
                <code title={command}>{command}</code>
                <button
                  type="button"
                  title="Paste command into terminal"
                  aria-label={`Paste recent command ${index + 1}`}
                  onClick={() => pasteHistoryCommand(command)}
                >
                  <ArrowDownToLine size={13} />
                </button>
                <button
                  type="button"
                  title="Copy command"
                  aria-label={`Copy recent command ${index + 1}`}
                  onClick={() => void copyHistoryCommand(command)}
                >
                  <Copy size={13} />
                </button>
              </div>
            ))}
            {filteredHistory.length === 0 && (
              <div className="terminal-history-empty">
                {commandHistory.length === 0 ? "No commands saved yet." : "No matching commands."}
              </div>
            )}
          </div>
        </div>
      )}
      {findOpen && (
        <div className="terminal-find" role="search" onMouseDown={(event) => event.stopPropagation()}>
          <Search size={14} className="terminal-find-icon" />
          <input
            ref={findInputRef}
            type="text"
            value={findTerm}
            placeholder="Find"
            aria-label="Find in terminal"
            spellCheck={false}
            onChange={(event) => {
              const term = event.target.value;
              setFindTerm(term);
              runFind(term, "next");
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Escape") {
                event.preventDefault();
                closeFind();
              } else if (event.key === "Enter") {
                event.preventDefault();
                runFind(findTerm, event.shiftKey ? "prev" : "next");
              }
            }}
          />
          <span className="terminal-find-count">
            {findTerm
              ? findResult.count > 0
                ? `${findResult.index + 1}/${findResult.count}`
                : "No results"
              : ""}
          </span>
          <button
            type="button"
            aria-label="Previous match"
            title="Previous match (Shift+Enter)"
            disabled={!findTerm}
            onClick={() => runFind(findTerm, "prev")}
          >
            <ChevronUp size={14} />
          </button>
          <button
            type="button"
            aria-label="Next match"
            title="Next match (Enter)"
            disabled={!findTerm}
            onClick={() => runFind(findTerm, "next")}
          >
            <ChevronDown size={14} />
          </button>
          <button type="button" aria-label="Close find" title="Close (Esc)" onClick={closeFind}>
            <X size={14} />
          </button>
        </div>
      )}
      {contextMenu && (
        <div
          className="terminal-context-menu"
          role="menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            disabled={!terminalRef.current?.hasSelection()}
            onClick={menuCopy}
          >
            Copy
          </button>
          <button type="button" role="menuitem" onClick={menuPaste}>
            Paste
          </button>
          <button type="button" role="menuitem" onClick={menuSelectAll}>
            Select All
          </button>
          <button type="button" role="menuitem" onClick={menuClear}>
            Clear
          </button>
        </div>
      )}
      {pendingPaste !== null && (
        <div
          className="terminal-paste-overlay"
          role="presentation"
          onMouseDown={() => {
            setPendingPaste(null);
            terminalRef.current?.focus();
          }}
        >
          <div
            className="terminal-paste-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Confirm paste"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <strong>
              Paste {pendingPastePreview.lines} line{pendingPastePreview.lines === 1 ? "" : "s"}?
            </strong>
            <pre>{pendingPastePreview.preview}</pre>
            <div className="terminal-paste-actions">
              <button
                type="button"
                autoFocus
                onClick={() => {
                  const text = pendingPaste;
                  setPendingPaste(null);
                  terminalRef.current?.focus();
                  terminalRef.current?.paste(text);
                }}
              >
                Paste
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingPaste(null);
                  terminalRef.current?.focus();
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
      {error && (
        <div className="terminal-error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setRetry((current) => current + 1)}>
            Restart
          </button>
        </div>
      )}
    </div>
  );
});

export default TerminalView;