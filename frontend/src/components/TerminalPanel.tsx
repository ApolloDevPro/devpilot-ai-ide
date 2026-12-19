import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  Columns2,
  CopyPlus,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
  Rows2,
  Settings,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import TerminalView, {
  type TerminalCommandResult,
  type TerminalStatus,
  type TerminalViewHandle,
} from "./TerminalView";
import { listTerminalProfiles, type TerminalProfile } from "../services/terminal";
import {
  DEFAULT_TERMINAL_SETTINGS,
  loadTerminalSettings,
  normalizeTerminalSettings,
  parseEnvironmentText,
  parseShellArgsText,
  saveTerminalSettings,
  type TerminalSettings,
} from "../services/terminalSettings";
import { isTauri } from "../services/workspace";
import type { ColorTheme } from "../types";

export type PanelTab = "problems" | "output" | "ports" | "debug" | "terminal" | "spellchecker";

export interface OutputLine {
  stream: "stdout" | "stderr" | "system";
  text: string;
}

const TABS: { id: PanelTab; label: string }[] = [
  { id: "problems", label: "PROBLEMS" },
  { id: "output", label: "OUTPUT" },
  { id: "ports", label: "PORTS" },
  { id: "debug", label: "DEBUG CONSOLE" },
  { id: "terminal", label: "TERMINAL" },
  { id: "spellchecker", label: "SPELLCHECKER" },
];

interface TerminalPanelProps {
  activeTab: PanelTab;
  onTabChange: (tab: PanelTab) => void;
  onClose?: () => void;
  output: OutputLine[];
  onClearOutput?: () => void;
  workspaceRoot: string | null;
  focusSignal?: number;
  newTerminalSignal?: number;
  splitSignal?: number;
  splitDownSignal?: number;
  duplicateSignal?: number;
  maximizeSignal?: number;
  clearSignal?: number;
  runCommandRequest?: { id: number; command: string } | null;
  colorTheme: ColorTheme;
  onTerminalFocusChange?: (focused: boolean) => void;
  onOpenFile?: (path: string, line?: number, column?: number) => void;
}

interface TerminalSession {
  id: string;
  title: string;
  shellProfile: string;
  workspaceRoot: string;
  status: TerminalStatus;
  paneId: string;
  cwd?: string;
  lastCommand?: string;
  initialCommand?: string;
  commandRunning?: boolean;
  lastExitCode?: number;
  lastCommandDurationMs?: number;
}

interface TerminalPane {
  id: string;
  activeSessionId: string | null;
}

type SplitOrientation = "row" | "column";

interface StoredTerminalSession {
  id: string;
  title: string;
  shellProfile: string;
  paneId: string;
  cwd?: string;
}

interface StoredTerminalLayout {
  version: number;
  sessions: StoredTerminalSession[];
  panes: TerminalPane[];
  activePaneId: string | null;
  orientation: SplitOrientation;
}

const TERMINAL_LAYOUT_VERSION = 1;
const TERMINAL_LAYOUT_KEY_PREFIX = "devpilot:terminal-layout:";
const COMMAND_STATUS_PROFILES = new Set(["pwsh", "powershell", "gitbash", "bash", "zsh"]);

function terminalLayoutKey(workspaceRoot: string): string {
  return `${TERMINAL_LAYOUT_KEY_PREFIX}${workspaceRoot}`;
}

function readTerminalLayout(
  workspaceRoot: string,
  profiles: TerminalProfile[]
): StoredTerminalLayout | null {
  try {
    const stored = window.localStorage.getItem(terminalLayoutKey(workspaceRoot));
    if (!stored) return null;
    const parsed: unknown = JSON.parse(stored);
    if (!parsed || typeof parsed !== "object") return null;
    const layout = parsed as Partial<StoredTerminalLayout>;
    if (layout.version !== TERMINAL_LAYOUT_VERSION) return null;
    if (!Array.isArray(layout.sessions) || !Array.isArray(layout.panes)) return null;

    const profileIds = new Set(profiles.map((profile) => profile.id));
    const sessionIds = new Set<string>();
    const sessions: StoredTerminalSession[] = [];
    for (const value of layout.sessions) {
      if (!value || typeof value !== "object") continue;
      const candidate = value as Partial<StoredTerminalSession>;
      if (
        typeof candidate.id !== "string" ||
        !candidate.id ||
        sessionIds.has(candidate.id) ||
        typeof candidate.shellProfile !== "string" ||
        !profileIds.has(candidate.shellProfile) ||
        typeof candidate.paneId !== "string" ||
        !candidate.paneId
      ) {
        continue;
      }
      sessionIds.add(candidate.id);
      sessions.push({
        id: candidate.id,
        title:
          typeof candidate.title === "string" && candidate.title.trim()
            ? candidate.title
            : "Terminal",
        shellProfile: candidate.shellProfile,
        paneId: candidate.paneId,
        cwd:
          typeof candidate.cwd === "string" && candidate.cwd.trim()
            ? candidate.cwd
            : undefined,
      });
    }
    if (sessions.length === 0) return null;

    const paneIds = new Set<string>();
    const panes: TerminalPane[] = [];
    for (const value of layout.panes) {
      if (!value || typeof value !== "object") continue;
      const candidate = value as Partial<TerminalPane>;
      if (
        typeof candidate.id !== "string" ||
        !candidate.id ||
        paneIds.has(candidate.id) ||
        !sessions.some((session) => session.paneId === candidate.id)
      ) {
        continue;
      }
      paneIds.add(candidate.id);
      const activeSessionId =
        typeof candidate.activeSessionId === "string" &&
        sessions.some(
          (session) =>
            session.id === candidate.activeSessionId && session.paneId === candidate.id
        )
          ? candidate.activeSessionId
          : null;
      panes.push({ id: candidate.id, activeSessionId });
    }
    for (const session of sessions) {
      if (paneIds.has(session.paneId)) continue;
      paneIds.add(session.paneId);
      panes.push({ id: session.paneId, activeSessionId: session.id });
    }
    for (const pane of panes) {
      if (pane.activeSessionId) continue;
      pane.activeSessionId =
        sessions.find((session) => session.paneId === pane.id)?.id ?? null;
    }

    const activePaneId =
      typeof layout.activePaneId === "string" && paneIds.has(layout.activePaneId)
        ? layout.activePaneId
        : panes[0]?.id ?? null;
    return {
      version: TERMINAL_LAYOUT_VERSION,
      sessions,
      panes,
      activePaneId,
      orientation: layout.orientation === "column" ? "column" : "row",
    };
  } catch {
    return null;
  }
}

function paneSlotStyle(
  index: number,
  count: number,
  orientation: SplitOrientation
): CSSProperties {
  const size = count > 0 ? 100 / count : 100;
  return orientation === "row"
    ? { left: `${index * size}%`, top: 0, width: `${size}%`, height: "100%" }
    : { left: 0, top: `${index * size}%`, width: "100%", height: `${size}%` };
}

function formatCommandDuration(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs < 0) return "";
  if (durationMs < 1000) return `${Math.max(1, Math.round(durationMs))}ms`;
  if (durationMs < 60_000) {
    return `${(durationMs / 1000).toFixed(durationMs < 10_000 ? 2 : 1)}s`;
  }
  const minutes = Math.floor(durationMs / 60_000);
  const seconds = Math.round((durationMs % 60_000) / 1000);
  return `${minutes}m ${seconds}s`;
}

interface NumberSettingProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  onCommit: (value: number) => void;
}

function NumberSetting({ value, min, max, step = 1, onCommit }: NumberSettingProps) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        const trimmed = draft.trim();
        const next = trimmed === "" ? value : Number(trimmed);
        if (Number.isFinite(next)) onCommit(next);
        setDraft(String(value));
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}

// The bottom Panel hosts the Problems, Output, Ports, Debug Console, Terminal
// and Spellchecker tabs (documentation 13.1). The Terminal tab runs
// workspace-rooted native PTY sessions with restorable tabs, split panes,
// command metadata and shell integration.
export default function TerminalPanel({
  activeTab,
  onTabChange,
  onClose,
  output,
  onClearOutput,
  workspaceRoot,
  focusSignal = 0,
  newTerminalSignal = 0,
  splitSignal = 0,
  splitDownSignal = 0,
  duplicateSignal = 0,
  maximizeSignal = 0,
  clearSignal = 0,
  runCommandRequest = null,
  colorTheme,
  onTerminalFocusChange,
  onOpenFile,
}: TerminalPanelProps) {
  const logRef = useRef<HTMLDivElement | null>(null);
  const [terminalActivated, setTerminalActivated] = useState(activeTab === "terminal");
  const [focusToken, setFocusToken] = useState(0);
  const pendingNewTerminalRef = useRef(false);
  const pendingSplitRef = useRef(false);
  const pendingSplitDownRef = useRef(false);
  const pendingDuplicateRef = useRef(false);
  const pendingRunCommandRef = useRef<string | null>(null);
  const [profiles, setProfiles] = useState<TerminalProfile[]>([]);
  const [profilesLoading, setProfilesLoading] = useState(false);
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [profileError, setProfileError] = useState<string | null>(null);
  const [sessions, setSessions] = useState<TerminalSession[]>([]);
  const [panes, setPanes] = useState<TerminalPane[]>([]);
  const [activePaneId, setActivePaneId] = useState<string | null>(null);
  const [splitOrientation, setSplitOrientation] = useState<SplitOrientation>("row");
  const [fullscreen, setFullscreen] = useState(false);
  const [draggedSessionId, setDraggedSessionId] = useState<string | null>(null);
  const [dropTargetSessionId, setDropTargetSessionId] = useState<string | null>(null);
  const [dropTargetPaneId, setDropTargetPaneId] = useState<string | null>(null);
  const [terminalSettings, setTerminalSettings] =
    useState<TerminalSettings>(loadTerminalSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const terminalSettingsRef = useRef(terminalSettings);
  terminalSettingsRef.current = terminalSettings;
  const viewRefs = useRef(new Map<string, TerminalViewHandle>());
  const profileSessionCountsRef = useRef<Record<string, number>>({});
  const previousWorkspaceRef = useRef(workspaceRoot);
  const startupWorkspaceRef = useRef<string | null>(null);
  const layoutRestoredRef = useRef<string | null>(null);
  const pendingLayoutRestoreRef = useRef<{
    workspaceRoot: string;
    sessionCount: number;
    paneCount: number;
  } | null>(null);

  const terminalEnvironment = useMemo(
    () => parseEnvironmentText(terminalSettings.environment),
    [terminalSettings.environment]
  );
  const terminalExtraArgs = useMemo(
    () => parseShellArgsText(terminalSettings.shellArgs),
    [terminalSettings.shellArgs]
  );

  useEffect(() => {
    saveTerminalSettings(terminalSettings);
  }, [terminalSettings]);

  const updateTerminalSettings = useCallback((patch: Partial<TerminalSettings>) => {
    setTerminalSettings((current) => normalizeTerminalSettings({ ...current, ...patch }));
  }, []);

  const panesRef = useRef(panes);
  panesRef.current = panes;
  const activePaneIdRef = useRef(activePaneId);
  activePaneIdRef.current = activePaneId;
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;

  const activePane = panes.find((pane) => pane.id === activePaneId) ?? panes[0] ?? null;
  const activeSessionId = activePane?.activeSessionId ?? null;
  const activeSession = sessions.find((session) => session.id === activeSessionId) ?? null;
  const activeSessionRef = useRef(activeSession);
  activeSessionRef.current = activeSession;
  const paneSessions = activePane
    ? sessions.filter((session) => session.paneId === activePane.id)
    : [];

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [output]);

  useEffect(() => {
    if (activeTab === "terminal") setTerminalActivated(true);
    else setFullscreen(false);
  }, [activeTab]);

  // Ctrl+` and the "View: Terminal" command ask the shell input to take focus
  // rather than merely revealing the panel.
  useEffect(() => {
    if (focusSignal > 0) setFocusToken((value) => value + 1);
  }, [focusSignal]);

  useEffect(() => {
    if (previousWorkspaceRef.current === workspaceRoot) return;
    previousWorkspaceRef.current = workspaceRoot;
    startupWorkspaceRef.current = null;
    layoutRestoredRef.current = null;
    pendingLayoutRestoreRef.current = null;
    pendingNewTerminalRef.current = false;
    pendingSplitRef.current = false;
    pendingSplitDownRef.current = false;
    pendingDuplicateRef.current = false;
    profileSessionCountsRef.current = {};
    setSessions([]);
    setPanes([]);
    setActivePaneId(null);
    setSplitOrientation("row");
    setFullscreen(false);
    setDraggedSessionId(null);
    setDropTargetSessionId(null);
    setDropTargetPaneId(null);
  }, [workspaceRoot]);

  useEffect(() => {
    if (!terminalActivated || !workspaceRoot || !isTauri()) return;
    let disposed = false;
    setProfiles([]);
    setProfilesLoading(true);
    setProfileError(null);
    void listTerminalProfiles()
      .then((availableProfiles) => {
        if (disposed) return;
        setProfiles(availableProfiles);
        setProfilesLoading(false);
        setSelectedProfileId((current) => {
          if (availableProfiles.some((profile) => profile.id === current)) return current;
          const preferredId = terminalSettingsRef.current.defaultProfileId;
          return (
            availableProfiles.find((profile) => profile.id === preferredId) ??
            availableProfiles.find((profile) => profile.isDefault) ??
            availableProfiles[0]
          )?.id ?? "";
        });
      })
      .catch((reason: unknown) => {
        if (!disposed) {
          setProfilesLoading(false);
          setProfileError(`Could not load shell profiles: ${String(reason)}`);
        }
      });
    return () => {
      disposed = true;
    };
  }, [terminalActivated, workspaceRoot]);

  useEffect(() => {
    const preferredId = terminalSettings.defaultProfileId;
    if (!preferredId) return;
    if (profiles.some((profile) => profile.id === preferredId)) {
      setSelectedProfileId(preferredId);
    }
  }, [profiles, terminalSettings.defaultProfileId]);

  useEffect(() => {
    if (clearSignal <= 0) return;
    const session = activeSessionRef.current;
    if (!session) return;
    viewRefs.current.get(session.id)?.clear();
  }, [clearSignal]);

  useEffect(() => {
    if (!settingsOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setSettingsOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [settingsOpen]);

  const createTerminal = useCallback(
    (
      requestedProfileId?: string,
      paneId?: string,
      focus = true,
      options: { cwd?: string; title?: string; initialCommand?: string } = {}
    ) => {
      const shellProfile = requestedProfileId ?? selectedProfileId;
      const profile = profiles.find((candidate) => candidate.id === shellProfile);
      if (!workspaceRoot || !profile || !isTauri()) return;

      const profileCounts = profileSessionCountsRef.current;
      const number = (profileCounts[shellProfile] ?? 0) + 1;
      profileCounts[shellProfile] = number;
      const targetPaneId =
        paneId ?? activePaneIdRef.current ?? panesRef.current[0]?.id ?? crypto.randomUUID();
      const session: TerminalSession = {
        id: crypto.randomUUID(),
        title:
          options.title?.trim() ||
          (number === 1 ? profile.label : `${profile.label} (${number})`),
        shellProfile,
        workspaceRoot,
        status: "starting",
        paneId: targetPaneId,
        cwd: options.cwd?.trim() || undefined,
        initialCommand: options.initialCommand,
      };
      setSessions((current) => [...current, session]);
      setPanes((current) => {
        if (!current.some((pane) => pane.id === targetPaneId)) {
          return [...current, { id: targetPaneId, activeSessionId: session.id }];
        }
        return current.map((pane) =>
          pane.id === targetPaneId ? { ...pane, activeSessionId: session.id } : pane
        );
      });
      setActivePaneId(targetPaneId);
      if (focus) setFocusToken((value) => value + 1);
    },
    [profiles, selectedProfileId, workspaceRoot]
  );

  const splitPane = useCallback(
    (orientation: SplitOrientation = "row") => {
      setSplitOrientation(orientation);
      const session = activeSessionRef.current;
      createTerminal(session?.shellProfile, crypto.randomUUID(), true, {
        cwd: session?.cwd,
      });
    },
    [createTerminal]
  );

  const duplicateSession = useCallback(() => {
    const session = activeSessionRef.current;
    if (!session) return;
    createTerminal(session.shellProfile, session.paneId, true, {
      cwd: session.cwd,
      title: `${session.title} copy`,
    });
  }, [createTerminal]);

  const restoreTerminalLayout = useCallback(
    (availableProfiles: TerminalProfile[]) => {
      if (!workspaceRoot) return false;
      const layout = readTerminalLayout(workspaceRoot, availableProfiles);
      if (!layout) return false;
      const profileCounts: Record<string, number> = {};
      for (const session of layout.sessions) {
        profileCounts[session.shellProfile] =
          (profileCounts[session.shellProfile] ?? 0) + 1;
      }
      profileSessionCountsRef.current = profileCounts;
      setSessions(
        layout.sessions.map((session) => ({
          ...session,
          workspaceRoot,
          status: "starting" as const,
        }))
      );
      setPanes(layout.panes);
      setActivePaneId(layout.activePaneId);
      setSplitOrientation(layout.orientation);
      pendingLayoutRestoreRef.current = {
        workspaceRoot,
        sessionCount: layout.sessions.length,
        paneCount: layout.panes.length,
      };
      return true;
    },
    [workspaceRoot]
  );

  useEffect(() => {
    if (
      !terminalActivated ||
      activeTab !== "terminal" ||
      !workspaceRoot ||
      !selectedProfileId ||
      !profiles.some((profile) => profile.id === selectedProfileId) ||
      sessions.length > 0 ||
      startupWorkspaceRef.current === workspaceRoot
    ) {
      return;
    }
    startupWorkspaceRef.current = workspaceRoot;
    if (restoreTerminalLayout(profiles)) return;
    layoutRestoredRef.current = workspaceRoot;
    createTerminal(selectedProfileId, undefined, false);
  }, [
    activeTab,
    createTerminal,
    profiles,
    restoreTerminalLayout,
    selectedProfileId,
    sessions.length,
    terminalActivated,
    workspaceRoot,
  ]);

  useEffect(() => {
    const pending = pendingLayoutRestoreRef.current;
    if (!pending || pending.workspaceRoot !== workspaceRoot) return;
    if (sessions.length !== pending.sessionCount || panes.length !== pending.paneCount) return;
    pendingLayoutRestoreRef.current = null;
    layoutRestoredRef.current = workspaceRoot;
  }, [panes.length, sessions.length, workspaceRoot]);

  useEffect(() => {
    if (!workspaceRoot || layoutRestoredRef.current !== workspaceRoot) return;
    const layout: StoredTerminalLayout = {
      version: TERMINAL_LAYOUT_VERSION,
      sessions: sessions.map(({ id, title, shellProfile, paneId, cwd }) => ({
        id,
        title,
        shellProfile,
        paneId,
        cwd,
      })),
      panes,
      activePaneId,
      orientation: splitOrientation,
    };
    try {
      window.localStorage.setItem(terminalLayoutKey(workspaceRoot), JSON.stringify(layout));
    } catch (reason) {
      console.error("Could not save terminal layout.", reason);
    }
  }, [activePaneId, panes, sessions, splitOrientation, workspaceRoot]);

  // Ctrl+Shift+` opens another terminal, like VS Code. Shell profiles may still
  // be loading when the shortcut fires, so creation waits until one is ready.
  useEffect(() => {
    if (newTerminalSignal > 0) {
      setTerminalActivated(true);
      pendingNewTerminalRef.current = true;
    }
  }, [newTerminalSignal]);

  useEffect(() => {
    if (!runCommandRequest) return;
    setTerminalActivated(true);
    pendingRunCommandRef.current = runCommandRequest.command;
  }, [runCommandRequest]);

  useEffect(() => {
    if (!pendingRunCommandRef.current) return;
    if (!workspaceRoot || !selectedProfileId || profiles.length === 0) return;
    const command = pendingRunCommandRef.current;
    pendingRunCommandRef.current = null;
    createTerminal(undefined, undefined, true, {
      title: "Extension",
      initialCommand: command,
    });
  }, [createTerminal, profiles.length, selectedProfileId, workspaceRoot]);

  useEffect(() => {
    if (!pendingNewTerminalRef.current) return;
    if (!workspaceRoot || !selectedProfileId || profiles.length === 0) return;
    pendingNewTerminalRef.current = false;
    createTerminal();
  }, [createTerminal, profiles.length, selectedProfileId, workspaceRoot, runCommandRequest]);

  // Ctrl+Shift+5 splits the active terminal into a new pane.
  useEffect(() => {
    if (splitSignal > 0) {
      setTerminalActivated(true);
      pendingSplitRef.current = true;
    }
  }, [splitSignal]);

  useEffect(() => {
    if (!pendingSplitRef.current) return;
    if (!workspaceRoot || !selectedProfileId || profiles.length === 0) return;
    pendingSplitRef.current = false;
    splitPane("row");
  }, [profiles.length, selectedProfileId, splitPane, workspaceRoot]);

  useEffect(() => {
    if (splitDownSignal > 0) {
      setTerminalActivated(true);
      pendingSplitDownRef.current = true;
    }
  }, [splitDownSignal]);

  useEffect(() => {
    if (!pendingSplitDownRef.current) return;
    if (!workspaceRoot || !selectedProfileId || profiles.length === 0) return;
    pendingSplitDownRef.current = false;
    splitPane("column");
  }, [profiles.length, selectedProfileId, splitPane, workspaceRoot]);

  useEffect(() => {
    if (duplicateSignal <= 0) return;
    setTerminalActivated(true);
    if (activeSessionRef.current) pendingDuplicateRef.current = true;
  }, [duplicateSignal]);

  useEffect(() => {
    if (!pendingDuplicateRef.current) return;
    if (!workspaceRoot || !activeSessionRef.current || profiles.length === 0) return;
    pendingDuplicateRef.current = false;
    duplicateSession();
  }, [duplicateSession, profiles.length, workspaceRoot]);

  useEffect(() => {
    if (maximizeSignal <= 0) return;
    setTerminalActivated(true);
    setFullscreen((current) => !current);
  }, [maximizeSignal]);

  const updateSessionStatus = useCallback((terminalId: string, status: TerminalStatus) => {
    setSessions((current) =>
      current.map((session) =>
        session.id === terminalId
          ? status === "starting"
            ? {
                ...session,
                status,
                commandRunning: false,
                lastCommand: undefined,
                lastExitCode: undefined,
                lastCommandDurationMs: undefined,
              }
            : {
                ...session,
                status,
                commandRunning:
                  status === "exited" || status === "error"
                    ? false
                    : session.commandRunning,
              }
          : session
      )
    );
  }, []);

  const updateSessionCwd = useCallback((terminalId: string, cwd: string) => {
    setSessions((current) =>
      current.map((session) =>
        session.id === terminalId && session.cwd !== cwd ? { ...session, cwd } : session
      )
    );
  }, []);

  const updateSessionCommandStart = useCallback((terminalId: string, command: string) => {
    setSessions((current) =>
      current.map((session) =>
        session.id === terminalId
          ? {
              ...session,
              lastCommand: command,
              commandRunning: true,
              lastExitCode: undefined,
              lastCommandDurationMs: undefined,
            }
          : session
      )
    );
  }, []);

  const updateSessionCommandResult = useCallback(
    (terminalId: string, result: TerminalCommandResult) => {
      setSessions((current) =>
        current.map((session) =>
          session.id === terminalId
            ? {
                ...session,
                lastCommand:
                  result.command?.trim() ||
                  (session.commandRunning ? session.lastCommand : undefined),
                commandRunning: false,
                lastExitCode: result.exitCode,
                lastCommandDurationMs: result.durationMs,
              }
            : session
        )
      );
    },
    []
  );

  const reorderSession = useCallback((draggedId: string, targetId: string) => {
    if (draggedId === targetId) return;
    setSessions((current) => {
      const dragged = current.find((session) => session.id === draggedId);
      const target = current.find((session) => session.id === targetId);
      if (!dragged || !target || dragged.paneId !== target.paneId) return current;
      const next = current.filter((session) => session.id !== draggedId);
      const targetIndex = next.findIndex((session) => session.id === targetId);
      if (targetIndex < 0) return current;
      next.splice(targetIndex, 0, dragged);
      return next;
    });
  }, []);

  const moveSessionToPane = useCallback((sessionId: string, targetPaneId: string) => {
    const session = sessionsRef.current.find((candidate) => candidate.id === sessionId);
    if (!session || session.paneId === targetPaneId) return;
    const sourcePaneId = session.paneId;
    const remainingSourceSessions = sessionsRef.current.filter(
      (candidate) => candidate.id !== sessionId && candidate.paneId === sourcePaneId
    );
    setSessions((current) =>
      current.map((candidate) =>
        candidate.id === sessionId ? { ...candidate, paneId: targetPaneId } : candidate
      )
    );
    setPanes((current) => {
      const next = current.map((pane) => {
        if (pane.id === targetPaneId) return { ...pane, activeSessionId: sessionId };
        if (pane.id === sourcePaneId && pane.activeSessionId === sessionId) {
          return {
            ...pane,
            activeSessionId: remainingSourceSessions[remainingSourceSessions.length - 1]?.id ?? null,
          };
        }
        return pane;
      });
      return remainingSourceSessions.length > 0
        ? next
        : next.filter((pane) => pane.id !== sourcePaneId);
    });
    setActivePaneId(targetPaneId);
    setFocusToken((value) => value + 1);
  }, []);

  // Removing the view runs its cleanup, which closes the associated native PTY.
  const killSession = (terminalId: string) => {
    const session = sessionsRef.current.find((candidate) => candidate.id === terminalId);
    if (!session) return;
    const remainingSessions = sessionsRef.current.filter((candidate) => candidate.id !== terminalId);
    setSessions(remainingSessions);
    const remainingPaneSessions = remainingSessions.filter(
      (candidate) => candidate.paneId === session.paneId
    );
    if (remainingPaneSessions.length > 0) {
      setPanes((current) =>
        current.map((pane) =>
          pane.id === session.paneId && pane.activeSessionId === terminalId
            ? { ...pane, activeSessionId: remainingPaneSessions[remainingPaneSessions.length - 1].id }
            : pane
        )
      );
      return;
    }
    const remainingPanes = panesRef.current.filter((pane) => pane.id !== session.paneId);
    setPanes(remainingPanes);
    if (activePaneIdRef.current === session.paneId) {
      setActivePaneId(remainingPanes[remainingPanes.length - 1]?.id ?? null);
    }
  };

  const activateSession = (sessionId: string) => {
    const session = sessionsRef.current.find((candidate) => candidate.id === sessionId);
    if (!session) return;
    setPanes((current) =>
      current.map((pane) =>
        pane.id === session.paneId ? { ...pane, activeSessionId: sessionId } : pane
      )
    );
    setActivePaneId(session.paneId);
    setFocusToken((value) => value + 1);
  };

  const renameSession = (session: TerminalSession) => {
    const requestedName = window.prompt("Rename terminal", session.title);
    const title = requestedName?.trim();
    if (!title) return;
    setSessions((current) =>
      current.map((item) => (item.id === session.id ? { ...item, title } : item))
    );
  };

  return (
    <div className={`panel-shell${fullscreen ? " terminal-fullscreen" : ""}`}>
      <div className="panel-tabs" role="tablist">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={`panel-tab${activeTab === tab.id ? " active" : ""}`}
            onClick={() => {
              if (tab.id === "terminal") {
                setTerminalActivated(true);
                setFocusToken((value) => value + 1);
              }
              onTabChange(tab.id);
            }}
          >
            {tab.label}
          </button>
        ))}
        <div className="panel-actions">
          {activeTab === "output" && output.length > 0 && onClearOutput && (
            <button type="button" title="Clear Output" aria-label="Clear output" onClick={onClearOutput}>
              <Trash2 size={14} />
            </button>
          )}
          {onClose && (
            <button
              type="button"
              title="Close Panel"
              aria-label="Close panel"
              onClick={() => {
                setFullscreen(false);
                onClose();
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      <div className={`panel-content${activeTab === "terminal" ? " panel-content-terminal" : ""}`}>
        {terminalActivated && (
          <div className="terminal-workspace" hidden={activeTab !== "terminal"}>
            <div className="terminal-toolbar">
              <div className="terminal-session-tabs" role="tablist" aria-label="Terminal sessions">
                {paneSessions.map((session) => (
                  <div
                    key={session.id}
                    role="tab"
                    draggable
                    aria-selected={session.id === activeSessionId}
                    className={`terminal-session-tab${session.id === activeSessionId ? " active" : ""}${
                      dropTargetSessionId === session.id ? " drop-target" : ""
                    }`}
                    onClick={() => activateSession(session.id)}
                    title={session.cwd ? `${session.title}\n${session.cwd}` : session.title}
                    onDragStart={(event) => {
                      setDraggedSessionId(session.id);
                      setDropTargetPaneId(null);
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", session.id);
                    }}
                    onDragEnd={() => {
                      setDraggedSessionId(null);
                      setDropTargetSessionId(null);
                      setDropTargetPaneId(null);
                    }}
                    onDragOver={(event) => {
                      if (!draggedSessionId || draggedSessionId === session.id) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      if (dropTargetSessionId !== session.id) {
                        setDropTargetSessionId(session.id);
                      }
                    }}
                    onDragLeave={(event) => {
                      const related = event.relatedTarget;
                      if (related instanceof Node && event.currentTarget.contains(related)) return;
                      setDropTargetSessionId((current) =>
                        current === session.id ? null : current
                      );
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      const draggedId =
                        event.dataTransfer.getData("text/plain") || draggedSessionId;
                      if (draggedId) reorderSession(draggedId, session.id);
                      setDraggedSessionId(null);
                      setDropTargetSessionId(null);
                      setDropTargetPaneId(null);
                    }}
                  >
                    <button
                      type="button"
                      className="terminal-session-tab-main"
                      onClick={() => activateSession(session.id)}
                    >
                      <Terminal size={12} className="terminal-session-icon" aria-hidden="true" />
                      <span className="terminal-session-title">{session.title}</span>
                      {session.commandRunning && (
                        <span className="terminal-session-state running">running</span>
                      )}
                      {session.status === "exited" && <span className="terminal-session-state">exited</span>}
                      {session.status === "error" && <span className="terminal-session-state">error</span>}
                      {!session.commandRunning && session.lastExitCode !== undefined && (
                        <span
                          className={`terminal-session-state exit ${
                            session.lastExitCode === 0 ? "ok" : "error"
                          }`}
                          title={`Exit code ${session.lastExitCode}`}
                        >
                          {session.lastExitCode === 0 ? "ok" : `exit ${session.lastExitCode}`}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      className="terminal-session-kill"
                      title="Kill Terminal"
                      aria-label={`Kill terminal ${session.title}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        killSession(session.id);
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
              {activeSession &&
                (activeSession.commandRunning ||
                  activeSession.lastExitCode !== undefined ||
                  activeSession.lastCommand) && (
                  <div
                    className={`terminal-command-status${
                      activeSession.commandRunning
                        ? " running"
                        : activeSession.lastExitCode !== undefined &&
                            activeSession.lastExitCode !== 0
                          ? " error"
                          : " ok"
                    }`}
                    title={[
                      activeSession.lastCommand,
                      activeSession.lastExitCode !== undefined
                        ? `Exit code ${activeSession.lastExitCode}`
                        : null,
                      activeSession.lastCommandDurationMs !== undefined
                        ? `Duration ${formatCommandDuration(activeSession.lastCommandDurationMs)}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join("\n")}
                  >
                    <span className="terminal-command-state">
                      {activeSession.commandRunning
                        ? "running"
                        : activeSession.lastExitCode !== undefined
                          ? `exit ${activeSession.lastExitCode}`
                          : "idle"}
                    </span>
                    {activeSession.lastCommand && (
                      <span className="terminal-command-text">{activeSession.lastCommand}</span>
                    )}
                    {!activeSession.commandRunning &&
                      activeSession.lastCommandDurationMs !== undefined && (
                        <span className="terminal-command-duration">
                          {formatCommandDuration(activeSession.lastCommandDurationMs)}
                        </span>
                      )}
                  </div>
                )}
              <div className="terminal-toolbar-actions">
                {profiles.length > 0 && (
                  <select
                    aria-label="Shell profile for new terminal"
                    value={selectedProfileId}
                    onChange={(event) => setSelectedProfileId(event.target.value)}
                  >
                    {profiles.map((profile) => (
                      <option key={profile.id} value={profile.id}>
                        {profile.label}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  title="New Terminal"
                  aria-label="New terminal"
                  disabled={!workspaceRoot || profiles.length === 0 || !isTauri()}
                  onClick={() => createTerminal()}
                >
                  <Plus size={14} />
                </button>
                <button
                  type="button"
                  title="Split Terminal Right (Ctrl+Shift+5)"
                  aria-label="Split terminal right"
                  disabled={!workspaceRoot || profiles.length === 0 || !isTauri()}
                  onClick={() => splitPane("row")}
                >
                  <Columns2 size={14} />
                </button>
                <button
                  type="button"
                  title="Split Terminal Down"
                  aria-label="Split terminal down"
                  disabled={!workspaceRoot || profiles.length === 0 || !isTauri()}
                  onClick={() => splitPane("column")}
                >
                  <Rows2 size={14} />
                </button>
                <button
                  type="button"
                  title="Duplicate Terminal"
                  aria-label="Duplicate terminal"
                  disabled={!activeSession}
                  onClick={duplicateSession}
                >
                  <CopyPlus size={14} />
                </button>
                <span className="terminal-toolbar-divider" aria-hidden="true" />
                <button
                  type="button"
                  title="Terminal Settings"
                  aria-label="Terminal settings"
                  onClick={() => setSettingsOpen(true)}
                >
                  <Settings size={14} />
                </button>
                <button
                  type="button"
                  title={fullscreen ? "Restore Panel" : "Maximize Panel"}
                  aria-label={fullscreen ? "Restore panel" : "Maximize panel"}
                  onClick={() => setFullscreen((current) => !current)}
                >
                  {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                </button>
                {activeSession && (
                  <>
                    <span className="terminal-toolbar-divider" aria-hidden="true" />
                    <button
                      type="button"
                      title="Rename Terminal"
                      aria-label="Rename terminal"
                      onClick={() => renameSession(activeSession)}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className="terminal-action-danger"
                      title="Kill Terminal"
                      aria-label="Kill terminal"
                      onClick={() => killSession(activeSession.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </>
                )}
              </div>
            </div>
            <div className={`terminal-panes terminal-panes-${splitOrientation}`}>
              <div className="terminal-session-layer">
                {panes.flatMap((pane, paneIndex) =>
                  sessions
                    .filter((session) => session.paneId === pane.id)
                    .map((session) => (
                      <div
                        key={session.id}
                        className={[
                          "terminal-pane-slot",
                          `terminal-pane-slot-${splitOrientation}`,
                          paneIndex === 0 ? "first" : "",
                          pane.id === activePaneId ? "active" : "",
                          dropTargetPaneId === pane.id ? "drop-target" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        style={paneSlotStyle(paneIndex, panes.length, splitOrientation)}
                        hidden={session.id !== pane.activeSessionId}
                        onMouseDown={() => setActivePaneId(pane.id)}
                        onDragOver={(event) => {
                          if (!draggedSessionId) return;
                          const dragged = sessionsRef.current.find(
                            (candidate) => candidate.id === draggedSessionId
                          );
                          if (!dragged || dragged.paneId === pane.id) return;
                          event.preventDefault();
                          event.dataTransfer.dropEffect = "move";
                          if (dropTargetPaneId !== pane.id) setDropTargetPaneId(pane.id);
                        }}
                        onDragLeave={(event) => {
                          const related = event.relatedTarget;
                          if (related instanceof Node && event.currentTarget.contains(related)) {
                            return;
                          }
                          setDropTargetPaneId((current) =>
                            current === pane.id ? null : current
                          );
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          const draggedId =
                            event.dataTransfer.getData("text/plain") || draggedSessionId;
                          if (draggedId) moveSessionToPane(draggedId, pane.id);
                          setDraggedSessionId(null);
                          setDropTargetSessionId(null);
                          setDropTargetPaneId(null);
                        }}
                      >
                        <TerminalView
                          ref={(handle) => {
                            if (handle) viewRefs.current.set(session.id, handle);
                            else viewRefs.current.delete(session.id);
                          }}
                          terminalId={session.id}
                          workspaceRoot={session.workspaceRoot}
                          shellProfile={session.shellProfile}
                          settings={terminalSettings}
                          initialCwd={session.cwd}
                          initialCommand={session.initialCommand}
                          environment={terminalEnvironment}
                          extraArgs={terminalExtraArgs}
                          active={activeTab === "terminal" && session.id === pane.activeSessionId}
                          focused={
                            activeTab === "terminal" &&
                            pane.id === activePaneId &&
                            session.id === pane.activeSessionId
                          }
                          focusSignal={pane.id === activePaneId ? focusToken : 0}
                          colorTheme={colorTheme}
                          onFocusChange={(focused) => {
                            if (focused) {
                              setActivePaneId(pane.id);
                              onTerminalFocusChange?.(true);
                            } else {
                              onTerminalFocusChange?.(false);
                            }
                          }}
                          onOpenFile={onOpenFile}
                          onCwdChange={updateSessionCwd}
                          onCommandStart={
                            COMMAND_STATUS_PROFILES.has(session.shellProfile)
                              ? updateSessionCommandStart
                              : undefined
                          }
                          onCommandResult={updateSessionCommandResult}
                          onStatusChange={updateSessionStatus}
                        />
                      </div>
                    ))
                )}
              </div>
            </div>
            {profileError && workspaceRoot && (
              <div className="terminal-panel-error" role="alert">{profileError}</div>
            )}
            {!workspaceRoot && (
              <div className="terminal-empty-message">Open a workspace to start a terminal.</div>
            )}
            {workspaceRoot && !isTauri() && (
              <div className="terminal-empty-message">
                The integrated terminal is available in the desktop app.
              </div>
            )}
            {workspaceRoot && isTauri() && !profilesLoading && profiles.length === 0 && !profileError && (
              <div className="terminal-empty-message">No supported shell profiles were found.</div>
            )}
            {workspaceRoot && profiles.length > 0 && sessions.length === 0 && (
              <div className="terminal-empty-message">Select a shell profile and choose + to create a terminal.</div>
            )}
          </div>
        )}
        {activeTab === "problems" && (
          <div className="panel-message">No problems have been detected in the workspace.</div>
        )}
        {activeTab === "ports" && (
          <div className="panel-message">No forwarded ports.</div>
        )}
        {activeTab === "output" &&
          (output.length === 0 ? (
            <div className="panel-message">
              Run a file or task to stream its build and program output here.
            </div>
          ) : (
            <div className="task-output" role="log" aria-live="polite" ref={logRef}>
              {output.map((line, index) => (
                <div key={index} className={`task-output-line ${line.stream}`}>
                  {line.text}
                </div>
              ))}
            </div>
          ))}
        {activeTab === "debug" && (
          <div className="panel-message">
            The debug console is available once debugging is integrated.
          </div>
        )}
        {activeTab === "spellchecker" && (
          <div className="panel-message">No spelling issues detected.</div>
        )}
      </div>
      {settingsOpen && (
        <div className="settings-backdrop" onMouseDown={() => setSettingsOpen(false)}>
          <div
            className="settings-dialog terminal-settings-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Terminal settings"
            onMouseDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <header className="settings-header">
              <h2>Terminal Settings</h2>
              <button
                type="button"
                className="settings-close"
                aria-label="Close terminal settings"
                onClick={() => setSettingsOpen(false)}
              >
                ×
              </button>
            </header>
            <div className="settings-body">
              <section className="settings-section">
                <h3>Profile</h3>
                <label className="settings-row">
                  <span>Default shell profile</span>
                  <select
                    value={terminalSettings.defaultProfileId}
                    onChange={(event) =>
                      updateTerminalSettings({ defaultProfileId: event.target.value })
                    }
                  >
                    <option value="">Use detected default</option>
                    {profiles.map((profile) => (
                      <option key={profile.id} value={profile.id}>
                        {profile.label}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="settings-hint">
                  New terminals start with this profile. The toolbar selector overrides it for the
                  next terminal.
                </p>
              </section>
              <section className="settings-section">
                <h3>Appearance</h3>
                <label className="settings-row settings-row-stacked">
                  <span>Font family</span>
                  <input
                    type="text"
                    value={terminalSettings.fontFamily}
                    onChange={(event) => updateTerminalSettings({ fontFamily: event.target.value })}
                  />
                </label>
                <label className="settings-row">
                  <span>Font size (px)</span>
                  <NumberSetting
                    value={terminalSettings.fontSize}
                    min={6}
                    max={40}
                    step={1}
                    onCommit={(fontSize) => updateTerminalSettings({ fontSize })}
                  />
                </label>
                <label className="settings-row">
                  <span>Line height</span>
                  <NumberSetting
                    value={terminalSettings.lineHeight}
                    min={0.8}
                    max={2}
                    step={0.1}
                    onCommit={(lineHeight) => updateTerminalSettings({ lineHeight })}
                  />
                </label>
                <label className="settings-row">
                  <span>Scrollback lines</span>
                  <NumberSetting
                    value={terminalSettings.scrollback}
                    min={0}
                    max={100000}
                    step={100}
                    onCommit={(scrollback) => updateTerminalSettings({ scrollback })}
                  />
                </label>
                <label className="settings-row">
                  <span>Cursor style</span>
                  <select
                    value={terminalSettings.cursorStyle}
                    onChange={(event) =>
                      updateTerminalSettings({
                        cursorStyle: event.target.value as TerminalSettings["cursorStyle"],
                      })
                    }
                  >
                    <option value="block">Block</option>
                    <option value="bar">Bar</option>
                    <option value="underline">Underline</option>
                  </select>
                </label>
                <label className="settings-row">
                  <span>Blinking cursor</span>
                  <input
                    type="checkbox"
                    checked={terminalSettings.cursorBlink}
                    onChange={(event) => updateTerminalSettings({ cursorBlink: event.target.checked })}
                  />
                </label>
              </section>
              <section className="settings-section">
                <h3>Behavior</h3>
                <label className="settings-row">
                  <span>Copy on select</span>
                  <input
                    type="checkbox"
                    checked={terminalSettings.copyOnSelect}
                    onChange={(event) => updateTerminalSettings({ copyOnSelect: event.target.checked })}
                  />
                </label>
                <label className="settings-row">
                  <span>Confirm multi-line paste</span>
                  <input
                    type="checkbox"
                    checked={terminalSettings.confirmMultiLinePaste}
                    onChange={(event) =>
                      updateTerminalSettings({ confirmMultiLinePaste: event.target.checked })
                    }
                  />
                </label>
              </section>
              <section className="settings-section">
                <h3>Launch</h3>
                <label className="settings-row settings-row-stacked">
                  <span>Environment variables</span>
                  <textarea
                    rows={4}
                    placeholder="KEY=value"
                    value={terminalSettings.environment}
                    onChange={(event) => updateTerminalSettings({ environment: event.target.value })}
                  />
                </label>
                <label className="settings-row settings-row-stacked">
                  <span>Shell arguments</span>
                  <input
                    type="text"
                    placeholder="--login"
                    value={terminalSettings.shellArgs}
                    onChange={(event) => updateTerminalSettings({ shellArgs: event.target.value })}
                  />
                </label>
              </section>
              <button
                type="button"
                className="settings-reset"
                onClick={() => setTerminalSettings({ ...DEFAULT_TERMINAL_SETTINGS })}
              >
                Reset terminal settings
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
