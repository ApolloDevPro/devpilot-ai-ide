import {
  Blocks,
  CheckCircle2,
  Command,
  Eye,
  FileCode2,
  Keyboard,
  Palette,
  Settings,
  ShieldCheck,
} from "lucide-react";
import type {
  ExtensionManifest,
  InstalledExtension,
  MarketplaceExtension,
} from "../../types/extensions";

interface ExtensionInstalledPreviewProps {
  manifest?: ExtensionManifest | null;
  marketplace?: MarketplaceExtension | null;
  installed?: InstalledExtension | null;
  previewVersion?: string;
}

function formatDefault(value: unknown): string {
  if (value === undefined) return "not set";
  if (typeof value === "string") return JSON.stringify(value);
  try {
    const text = JSON.stringify(value);
    if (!text) return String(value);
    return text.length > 44 ? `${text.slice(0, 41)}...` : text;
  } catch {
    return String(value);
  }
}

export default function ExtensionInstalledPreview({
  manifest,
  marketplace,
  installed,
  previewVersion,
}: ExtensionInstalledPreviewProps) {
  const displayName =
    manifest?.displayName ||
    manifest?.name ||
    marketplace?.displayName ||
    installed?.manifest.displayName ||
    installed?.manifest.name ||
    "Extension";
  const publisher =
    manifest?.publisher ||
    marketplace?.publisher ||
    installed?.manifest.publisher ||
    "Unknown publisher";
  const version =
    installed?.manifest.version ||
    previewVersion ||
    manifest?.version ||
    marketplace?.version ||
    "";
  const description =
    manifest?.description ||
    marketplace?.description ||
    installed?.manifest.description ||
    "No description provided.";
  const iconUrl = marketplace?.iconUrl || undefined;
  const categories = (
    manifest?.categories ??
    marketplace?.categories ??
    installed?.manifest.categories ??
    []
  ).slice(0, 6);
  const contributes = manifest?.contributes ?? installed?.manifest.contributes;
  const commands = contributes?.commands ?? [];
  const languages = contributes?.languages ?? [];
  const themes = contributes?.themes ?? [];
  const keybindings = contributes?.keybindings ?? [];
  const settings = Object.entries(contributes?.configuration?.properties ?? {});
  const snippets = contributes?.snippets ?? [];
  const viewCount = Object.values(contributes?.views ?? {}).reduce(
    (total, items) => total + (Array.isArray(items) ? items.length : 0),
    0
  );
  const menuCount = Object.values(contributes?.menus ?? {}).reduce(
    (total, items) => total + (Array.isArray(items) ? items.length : 0),
    0
  );
  const hasContributions =
    commands.length > 0 ||
    languages.length > 0 ||
    themes.length > 0 ||
    keybindings.length > 0 ||
    settings.length > 0 ||
    snippets.length > 0 ||
    viewCount > 0 ||
    menuCount > 0;
  const selectedDiffers =
    Boolean(installed && previewVersion) &&
    installed?.manifest.version !== previewVersion;
  const statusLabel = installed
    ? installed.enabled
      ? "Enabled"
      : "Disabled"
    : "Not installed yet";

  return (
    <section
      className={`ext-installed-preview${installed ? " is-installed" : ""}`}
      aria-label="Extension appearance after installation"
    >
      <div className="ext-preview-header">
        <div>
          <h3>
            <Eye size={15} />
            {installed
              ? "How it looks after installation"
              : "Preview of how it looks after installation"}
          </h3>
          <p>
            {installed
              ? installed.enabled
                ? "This extension is installed and active in DevPilot. Its sidebar card, commands and contributed features are shown below."
                : "This extension is installed but disabled. Enable it to make its commands and contributed features available."
              : "This is a preview of the extension card and installed details. Its commands, languages, themes and settings appear after installation."}
          </p>
        </div>
        <span
          className={`ext-preview-status ${
            installed ? (installed.enabled ? "enabled" : "disabled") : "pending"
          }`}
        >
          {statusLabel}
        </span>
      </div>

      {selectedDiffers && (
        <div className="ext-preview-version-note">
          Selected version v{previewVersion} will replace the currently installed v
          {installed?.manifest.version}.
        </div>
      )}

      <div className="ext-preview-grid">
        <div className="ext-preview-card-column">
          <span className="ext-preview-label">Extensions sidebar card</span>
          <div className="ext-preview-card">
            <div className="ext-preview-card-icon" aria-hidden="true">
              {iconUrl ? <img src={iconUrl} alt="" /> : <Blocks size={22} />}
            </div>
            <div className="ext-preview-card-body">
              <div className="ext-preview-card-heading">
                <strong>{displayName}</strong>
                <span
                  className={`ext-preview-card-badge ${
                    installed ? (installed.enabled ? "enabled" : "disabled") : "pending"
                  }`}
                >
                  {installed
                    ? installed.enabled
                      ? "Installed"
                      : "Disabled"
                    : `Version ${version}`}
                </span>
              </div>
              <div className="ext-preview-card-meta">
                {publisher}
                {version ? ` - v${version}` : ""}
                {installed ? ` - ${installed.source}` : " - after installation"}
              </div>
              <p>{description}</p>
              {categories.length > 0 && (
                <div className="ext-preview-card-tags">
                  {categories.map((category) => (
                    <span key={category} className="ext-pill">
                      {category}
                    </span>
                  ))}
                </div>
              )}
              <div className="ext-preview-card-footer">
                {installed ? (
                  <span className="ext-preview-footer-ok">
                    <CheckCircle2 size={12} /> Installed in DevPilot
                  </span>
                ) : (
                  <span>Appears here once installation finishes</span>
                )}
                {installed && (
                  <span className="ext-preview-footer-perms">
                    <ShieldCheck size={12} /> {installed.grantedPermissions.length} granted
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="ext-preview-contrib-column">
          <span className="ext-preview-label">What appears in DevPilot</span>
          {hasContributions ? (
            <div className="ext-preview-contrib-list">
              {commands.length > 0 && (
                <div className="ext-preview-contrib-block">
                  <h4>
                    <Command size={12} /> Command Palette
                    <em>{commands.length}</em>
                  </h4>
                  <div className="ext-preview-rows">
                    {commands.slice(0, 8).map((command) => (
                      <div key={command.command} className="ext-preview-row">
                        <span>{command.title}</span>
                        <code>
                          {command.category ? `${command.category}: ` : ""}
                          {command.command}
                        </code>
                      </div>
                    ))}
                    {commands.length > 8 && (
                      <span className="ext-preview-more">
                        +{commands.length - 8} more command
                        {commands.length - 8 === 1 ? "" : "s"}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {languages.length > 0 && (
                <div className="ext-preview-contrib-block">
                  <h4>
                    <FileCode2 size={12} /> Languages
                    <em>{languages.length}</em>
                  </h4>
                  <div className="ext-preview-chips">
                    {languages.slice(0, 8).map((language) => {
                      const suffixes = [
                        ...(language.extensions ?? []),
                        ...(language.filenames ?? []),
                      ];
                      return (
                        <span key={language.id} className="ext-preview-chip">
                          <strong>{language.id}</strong>
                          {suffixes.length > 0 ? ` (${suffixes.join(", ")})` : ""}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              {themes.length > 0 && (
                <div className="ext-preview-contrib-block">
                  <h4>
                    <Palette size={12} /> Themes
                    <em>{themes.length}</em>
                  </h4>
                  <div className="ext-preview-themes">
                    {themes.slice(0, 4).map((theme, index) => {
                      const light = theme.uiTheme?.toLowerCase().includes("light");
                      return (
                        <div
                          key={`${theme.id ?? theme.label ?? "theme"}-${index}`}
                          className="ext-preview-theme"
                        >
                          <div
                            className="ext-preview-theme-swatch"
                            style={{
                              background: light ? "#ffffff" : "#1e1e1e",
                              borderColor: light ? "#d4d4d4" : "#3c3c3c",
                            }}
                          >
                            <span style={{ background: light ? "#f3f3f3" : "#252526" }} />
                            <span style={{ background: light ? "#0066cc" : "#007acc" }} />
                            <span style={{ background: light ? "#1f1f1f" : "#d4d4d4" }} />
                          </div>
                          <div>
                            <strong>{theme.label || theme.id || "Theme"}</strong>
                            <small>{theme.uiTheme || "color theme"}</small>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {settings.length > 0 && (
                <div className="ext-preview-contrib-block">
                  <h4>
                    <Settings size={12} /> Settings
                    <em>{settings.length}</em>
                  </h4>
                  <div className="ext-preview-rows">
                    {settings.slice(0, 6).map(([key, property]) => (
                      <div key={key} className="ext-preview-row">
                        <span>{property.description || key}</span>
                        <code>{formatDefault(property.default)}</code>
                      </div>
                    ))}
                    {settings.length > 6 && (
                      <span className="ext-preview-more">
                        +{settings.length - 6} more setting
                        {settings.length - 6 === 1 ? "" : "s"}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {keybindings.length > 0 && (
                <div className="ext-preview-contrib-block">
                  <h4>
                    <Keyboard size={12} /> Keyboard Shortcuts
                    <em>{keybindings.length}</em>
                  </h4>
                  <div className="ext-preview-rows">
                    {keybindings.slice(0, 6).map((binding, index) => (
                      <div
                        key={`${binding.command}-${binding.key}-${index}`}
                        className="ext-preview-row"
                      >
                        <kbd>{binding.mac || binding.key}</kbd>
                        <code>{binding.command}</code>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(snippets.length > 0 || viewCount > 0 || menuCount > 0) && (
                <div className="ext-preview-contrib-block">
                  <h4>Additional contributions</h4>
                  <div className="ext-preview-chips">
                    {snippets.length > 0 && (
                      <span className="ext-preview-chip">
                        <strong>{snippets.length}</strong> snippet group
                        {snippets.length === 1 ? "" : "s"}
                      </span>
                    )}
                    {viewCount > 0 && (
                      <span className="ext-preview-chip">
                        <strong>{viewCount}</strong> view{viewCount === 1 ? "" : "s"}
                      </span>
                    )}
                    {menuCount > 0 && (
                      <span className="ext-preview-chip">
                        <strong>{menuCount}</strong> menu item{menuCount === 1 ? "" : "s"}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="ext-preview-contrib-empty">
              {installed
                ? "This extension does not contribute static commands, languages, themes or settings. Features it registers at runtime appear in the Command Palette and Settings while it is enabled."
                : "Install this extension to load its contributed commands, languages, themes, shortcuts and settings. Marketplace packages are inspected before extraction."}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
