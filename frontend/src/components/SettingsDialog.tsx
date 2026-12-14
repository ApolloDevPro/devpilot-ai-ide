import { useEffect, useState } from "react";
import type { ColorTheme } from "../types";
import type { FileIconTheme } from "./FileIcon";
import {
  DEFAULT_EDITOR_SETTINGS,
  normalizeEditorSettings,
  type EditorSettings,
} from "../services/settings";

interface NumberFieldProps {
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
}

function NumberField({ value, min, max, onCommit }: NumberFieldProps) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  return (
    <input
      type="number"
      min={min}
      max={max}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        const next = Number(draft);
        onCommit(Number.isFinite(next) ? next : value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}

interface SettingsDialogProps {
  settings: EditorSettings;
  onChange: (settings: EditorSettings) => void;
  colorTheme: ColorTheme;
  fileIconTheme: FileIconTheme;
  onColorThemeChange: (theme: ColorTheme) => void;
  onFileIconThemeChange: (theme: FileIconTheme) => void;
  onClose: () => void;
}

export default function SettingsDialog({
  settings,
  onChange,
  colorTheme,
  fileIconTheme,
  onColorThemeChange,
  onFileIconThemeChange,
  onClose,
}: SettingsDialogProps) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const update = (patch: Partial<EditorSettings>) =>
    onChange(normalizeEditorSettings({ ...settings, ...patch }));

  return (
    <div className="settings-backdrop" onMouseDown={onClose}>
      <div
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="settings-header">
          <h2>Settings</h2>
          <button
            type="button"
            className="settings-close"
            aria-label="Close settings"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="settings-body">
          <section className="settings-section">
            <h3>Editor</h3>
            <label className="settings-row">
              <span>Font size</span>
              <NumberField
                value={settings.fontSize}
                min={8}
                max={32}
                onCommit={(fontSize) => update({ fontSize })}
              />
            </label>
            <label className="settings-row">
              <span>Tab size</span>
              <NumberField
                value={settings.tabSize}
                min={1}
                max={8}
                onCommit={(tabSize) => update({ tabSize })}
              />
            </label>
            <label className="settings-row">
              <span>Word wrap</span>
              <input
                type="checkbox"
                checked={settings.wordWrap}
                onChange={(event) => update({ wordWrap: event.target.checked })}
              />
            </label>
            <label className="settings-row">
              <span>Show minimap</span>
              <input
                type="checkbox"
                checked={settings.minimap}
                onChange={(event) => update({ minimap: event.target.checked })}
              />
            </label>
            <label className="settings-row">
              <span>Show line numbers</span>
              <input
                type="checkbox"
                checked={settings.lineNumbers}
                onChange={(event) => update({ lineNumbers: event.target.checked })}
              />
            </label>
          </section>

          <section className="settings-section">
            <h3>Workbench</h3>
            <label className="settings-row">
              <span>Color theme</span>
              <select
                value={colorTheme}
                onChange={(event) => onColorThemeChange(event.target.value as ColorTheme)}
              >
                <option value="dark">Dark</option>
                <option value="light">Light</option>
              </select>
            </label>
            <label className="settings-row">
              <span>File icon theme</span>
              <select
                value={fileIconTheme}
                onChange={(event) =>
                  onFileIconThemeChange(event.target.value as FileIconTheme)
                }
              >
                <option value="material">Material</option>
                <option value="minimal">Minimal</option>
              </select>
            </label>
          </section>

          <button
            type="button"
            className="settings-reset"
            onClick={() => onChange(DEFAULT_EDITOR_SETTINGS)}
          >
            Reset editor settings
          </button>
        </div>
      </div>
    </div>
  );
}
