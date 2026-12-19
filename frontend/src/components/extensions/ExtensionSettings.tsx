import { useEffect, useMemo, useState } from "react";
import { RotateCcw, Save, ShieldCheck } from "lucide-react";
import type {
  ExtensionConfigurationProperty,
  InstalledExtension,
} from "../../types/extensions";
import {
  changeExtensionPermissions,
  saveExtensionSettings,
} from "../../services/extensions/extensionManager";
import {
  permissionDescriptor,
  requestedPermissions,
} from "../../services/extensions/extensionPermissions";

interface ExtensionSettingsProps {
  extension: InstalledExtension;
  onSaved: () => void;
  onError: (message: string) => void;
}

function defaultForProperty(property: ExtensionConfigurationProperty): unknown {
  if (property.default !== undefined) return property.default;
  const type = Array.isArray(property.type) ? property.type[0] : property.type;
  if (type === "boolean") return false;
  if (type === "number" || type === "integer") return 0;
  if (type === "array") return [];
  if (type === "object") return {};
  if (property.enum?.length) return property.enum[0];
  return "";
}

function coerceProperty(
  property: ExtensionConfigurationProperty,
  value: unknown
): unknown {
  const types = Array.isArray(property.type)
    ? property.type
    : property.type
      ? [property.type]
      : [];
  if (types.includes("boolean")) return Boolean(value);
  if (types.includes("number") || types.includes("integer")) {
    const number = typeof value === "number" ? value : Number(value);
    return Number.isFinite(number) ? number : 0;
  }
  if (types.includes("array") || types.includes("object")) {
    if (typeof value !== "string") return value;
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}

export default function ExtensionSettings({
  extension,
  onSaved,
  onError,
}: ExtensionSettingsProps) {
  const properties = useMemo(
    () => extension.manifest.contributes?.configuration?.properties ?? {},
    [extension.manifest.contributes]
  );
  const propertyEntries = useMemo(() => Object.entries(properties), [properties]);
  const requested = useMemo(
    () => requestedPermissions(extension.manifest),
    [extension.manifest]
  );
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [granted, setGranted] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    const nextValues: Record<string, unknown> = {};
    for (const [key, property] of propertyEntries) {
      nextValues[key] = extension.settings?.[key] ?? defaultForProperty(property);
    }
    setValues(nextValues);
    setGranted(extension.grantedPermissions ?? []);
    setStatus(null);
  }, [extension.id, extension.installedAt, extension.grantedPermissions, extension.settings, propertyEntries]);

  const handleSave = async () => {
    setSaving(true);
    setStatus(null);
    try {
      const normalized: Record<string, unknown> = {};
      for (const [key, property] of propertyEntries) {
        normalized[key] = coerceProperty(property, values[key]);
      }
      await changeExtensionPermissions(extension.id, granted);
      await saveExtensionSettings(extension.id, normalized);
      setStatus("Settings saved.");
      onSaved();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not save extension settings.";
      onError(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ext-settings-view">
      {propertyEntries.length > 0 && (
        <section className="ext-settings-section">
          <h4>Extension preferences</h4>
          <div className="ext-settings-fields">
            {propertyEntries.map(([key, property]) => {
              const label = key.split(".").pop() || key;
              const value = values[key];
              const types = Array.isArray(property.type)
                ? property.type
                : [property.type ?? "string"];
              if (types.includes("boolean")) {
                return (
                  <label key={key} className="ext-setting-row checkbox">
                    <span>
                      <strong>{label}</strong>
                      {property.description && <small>{property.description}</small>}
                      <code>{key}</code>
                    </span>
                    <input
                      type="checkbox"
                      checked={Boolean(value)}
                      onChange={(event) =>
                        setValues((current) => ({
                          ...current,
                          [key]: event.target.checked,
                        }))
                      }
                    />
                  </label>
                );
              }
              if (property.enum && property.enum.length > 0) {
                return (
                  <label key={key} className="ext-setting-row">
                    <span>
                      <strong>{label}</strong>
                      {property.description && <small>{property.description}</small>}
                      <code>{key}</code>
                    </span>
                    <select
                      value={String(value ?? "")}
                      onChange={(event) => {
                        const index = property.enum?.findIndex(
                          (option) => String(option) === event.target.value
                        );
                        const selected =
                          index !== undefined && index >= 0
                            ? property.enum?.[index]
                            : event.target.value;
                        setValues((current) => ({ ...current, [key]: selected }));
                      }}
                    >
                      {property.enum.map((option) => (
                        <option key={String(option)} value={String(option)}>
                          {String(option)}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              }
              if (types.includes("array") || types.includes("object")) {
                const text =
                  typeof value === "string" ? value : JSON.stringify(value ?? {}, null, 2);
                return (
                  <label key={key} className="ext-setting-row stacked">
                    <span>
                      <strong>{label}</strong>
                      {property.description && <small>{property.description}</small>}
                      <code>{key}</code>
                    </span>
                    <textarea
                      rows={3}
                      value={text}
                      onChange={(event) =>
                        setValues((current) => ({
                          ...current,
                          [key]: event.target.value,
                        }))
                      }
                    />
                  </label>
                );
              }
              return (
                <label key={key} className="ext-setting-row">
                  <span>
                    <strong>{label}</strong>
                    {property.description && <small>{property.description}</small>}
                    <code>{key}</code>
                  </span>
                  <input
                    type={types.includes("number") || types.includes("integer") ? "number" : "text"}
                    value={String(value ?? "")}
                    onChange={(event) =>
                      setValues((current) => ({
                        ...current,
                        [key]: event.target.value,
                      }))
                    }
                  />
                </label>
              );
            })}
          </div>
        </section>
      )}

      <section className="ext-settings-section">
        <h4>
          <ShieldCheck size={13} /> Permissions
        </h4>
        {requested.length === 0 ? (
          <p className="ext-muted">
            This extension did not request any DevPilot API permissions.
          </p>
        ) : (
          <div className="ext-permission-list">
            {requested.map((permission) => {
              const descriptor = permissionDescriptor(permission);
              return (
                <label key={permission} className="ext-permission-row">
                  <input
                    type="checkbox"
                    checked={granted.includes(permission)}
                    onChange={(event) =>
                      setGranted((current) =>
                        event.target.checked
                          ? Array.from(new Set([...current, permission]))
                          : current.filter((item) => item !== permission)
                      )
                    }
                  />
                  <span>
                    <strong>
                      {descriptor.label}
                      <span className={`ext-risk ${descriptor.risk}`}>
                        {descriptor.risk}
                      </span>
                    </strong>
                    <small>{descriptor.description}</small>
                    <code>{permission}</code>
                  </span>
                </label>
              );
            })}
          </div>
        )}
        <p className="ext-muted small">
          Revoking an API permission blocks future calls from this extension. Restart
          the extension by toggling it off and on to apply permission changes.
        </p>
      </section>

      {status && <div className="ext-success-banner">{status}</div>}
      {saving && <div className="ext-muted small">Saving…</div>}
      <div className="ext-settings-actions">
        <button
          type="button"
          className="ext-secondary-button"
          onClick={() => {
            const defaults: Record<string, unknown> = {};
            for (const [key, property] of propertyEntries) {
              defaults[key] = defaultForProperty(property);
            }
            setValues(defaults);
            setStatus(null);
          }}
          disabled={saving}
        >
          <RotateCcw size={12} /> Reset
        </button>
        <button
          type="button"
          className="ext-primary-button"
          onClick={() => void handleSave()}
          disabled={saving}
        >
          <Save size={12} /> {saving ? "Saving…" : "Save settings"}
        </button>
      </div>
    </div>
  );
}
