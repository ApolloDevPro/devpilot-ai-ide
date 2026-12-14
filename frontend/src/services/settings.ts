// Persisted editor preferences. The workbench theme and file-icon theme keep
// their existing storage keys in App.tsx; everything editor-specific lives
// here so the Settings dialog and the editor share one source of truth.
export interface EditorSettings {
  fontSize: number;
  tabSize: number;
  wordWrap: boolean;
  minimap: boolean;
  lineNumbers: boolean;
}

const EDITOR_SETTINGS_KEY = "devpilot.editorSettings";

export const DEFAULT_EDITOR_SETTINGS: EditorSettings = {
  fontSize: 13,
  tabSize: 2,
  wordWrap: true,
  minimap: true,
  lineNumbers: true,
};

const clampNumber = (value: unknown, min: number, max: number, fallback: number) => {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
};

export function normalizeEditorSettings(raw: unknown): EditorSettings {
  const value = (raw ?? {}) as Partial<EditorSettings>;
  return {
    fontSize: clampNumber(value.fontSize, 8, 32, DEFAULT_EDITOR_SETTINGS.fontSize),
    tabSize: clampNumber(value.tabSize, 1, 8, DEFAULT_EDITOR_SETTINGS.tabSize),
    wordWrap:
      typeof value.wordWrap === "boolean"
        ? value.wordWrap
        : DEFAULT_EDITOR_SETTINGS.wordWrap,
    minimap:
      typeof value.minimap === "boolean"
        ? value.minimap
        : DEFAULT_EDITOR_SETTINGS.minimap,
    lineNumbers:
      typeof value.lineNumbers === "boolean"
        ? value.lineNumbers
        : DEFAULT_EDITOR_SETTINGS.lineNumbers,
  };
}

export function loadEditorSettings(): EditorSettings {
  try {
    const stored = window.localStorage.getItem(EDITOR_SETTINGS_KEY);
    if (!stored) return DEFAULT_EDITOR_SETTINGS;
    return normalizeEditorSettings(JSON.parse(stored));
  } catch {
    return DEFAULT_EDITOR_SETTINGS;
  }
}

export function saveEditorSettings(settings: EditorSettings): void {
  try {
    window.localStorage.setItem(EDITOR_SETTINGS_KEY, JSON.stringify(settings));
  } catch (error) {
    console.error("Could not save editor settings.", error);
  }
}
