export type TerminalCursorStyle = "block" | "underline" | "bar";

export interface TerminalSettings {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  scrollback: number;
  cursorStyle: TerminalCursorStyle;
  cursorBlink: boolean;
  copyOnSelect: boolean;
  confirmMultiLinePaste: boolean;
  defaultProfileId: string;
  environment: string;
  shellArgs: string;
}

export const DEFAULT_TERMINAL_SETTINGS: TerminalSettings = {
  fontFamily:
    'Consolas, "Cascadia Code", "SF Mono", Menlo, "DejaVu Sans Mono", "Courier New", monospace',
  fontSize: 13,
  lineHeight: 1.2,
  scrollback: 1000,
  cursorStyle: "block",
  cursorBlink: true,
  copyOnSelect: false,
  confirmMultiLinePaste: true,
  defaultProfileId: "",
  environment: "",
  shellArgs: "",
};

const STORAGE_KEY = "devpilot:terminal-settings";

function clampNumber(value: unknown, fallback: number, minimum: number, maximum: number): number {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(maximum, Math.max(minimum, number));
}

function normalizeCursorStyle(value: unknown): TerminalCursorStyle {
  return value === "underline" || value === "bar" || value === "block"
    ? value
    : DEFAULT_TERMINAL_SETTINGS.cursorStyle;
}

function asString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

export function normalizeTerminalSettings(value: unknown): TerminalSettings {
  const record =
    value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const fontFamily = asString(record.fontFamily, DEFAULT_TERMINAL_SETTINGS.fontFamily).trim();
  return {
    fontFamily: fontFamily || DEFAULT_TERMINAL_SETTINGS.fontFamily,
    fontSize: clampNumber(record.fontSize, DEFAULT_TERMINAL_SETTINGS.fontSize, 6, 40),
    lineHeight: clampNumber(record.lineHeight, DEFAULT_TERMINAL_SETTINGS.lineHeight, 0.8, 2),
    scrollback: Math.round(
      clampNumber(record.scrollback, DEFAULT_TERMINAL_SETTINGS.scrollback, 0, 100000)
    ),
    cursorStyle: normalizeCursorStyle(record.cursorStyle),
    cursorBlink:
      typeof record.cursorBlink === "boolean"
        ? record.cursorBlink
        : DEFAULT_TERMINAL_SETTINGS.cursorBlink,
    copyOnSelect:
      typeof record.copyOnSelect === "boolean"
        ? record.copyOnSelect
        : DEFAULT_TERMINAL_SETTINGS.copyOnSelect,
    confirmMultiLinePaste:
      typeof record.confirmMultiLinePaste === "boolean"
        ? record.confirmMultiLinePaste
        : DEFAULT_TERMINAL_SETTINGS.confirmMultiLinePaste,
    defaultProfileId: asString(record.defaultProfileId, ""),
    environment: asString(record.environment, ""),
    shellArgs: asString(record.shellArgs, ""),
  };
}

export function loadTerminalSettings(): TerminalSettings {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (!stored) return { ...DEFAULT_TERMINAL_SETTINGS };
    return normalizeTerminalSettings(JSON.parse(stored));
  } catch {
    return { ...DEFAULT_TERMINAL_SETTINGS };
  }
}

export function saveTerminalSettings(settings: TerminalSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage may be unavailable in restricted webviews; settings simply do
    // not persist in that case.
  }
}

export function parseEnvironmentText(text: string): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    if (!key || key.includes("\0") || value.includes("\0")) continue;
    environment[key] = value;
  }
  return environment;
}

export function parseShellArgsText(text: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let hasToken = false;
  for (const character of text) {
    if (quote) {
      if (character === quote) {
        quote = null;
      } else {
        current += character;
      }
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      hasToken = true;
      continue;
    }
    if (/\s/.test(character)) {
      if (hasToken) args.push(current);
      current = "";
      hasToken = false;
      continue;
    }
    current += character;
    hasToken = true;
  }
  if (hasToken) args.push(current);
  return args.filter((arg) => !arg.includes("\0"));
}
