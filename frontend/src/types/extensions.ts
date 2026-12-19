export interface ExtensionCommandContribution {
  command: string;
  title: string;
  category?: string;
}

export interface ExtensionLanguageContribution {
  id: string;
  aliases?: string[];
  extensions?: string[];
  filenames?: string[];
}

export interface ExtensionThemeContribution {
  id?: string;
  label?: string;
  path?: string;
  uiTheme?: string;
}

export interface ExtensionKeybindingContribution {
  command: string;
  key: string;
  mac?: string;
  when?: string;
}

export interface ExtensionConfigurationProperty {
  type?: string | string[];
  default?: unknown;
  description?: string;
  enum?: unknown[];
  enumDescriptions?: string[];
  scope?: string;
}

export interface ExtensionContributes {
  commands?: ExtensionCommandContribution[];
  languages?: ExtensionLanguageContribution[];
  themes?: ExtensionThemeContribution[];
  snippets?: { language?: string; path?: string }[];
  keybindings?: ExtensionKeybindingContribution[];
  configuration?: {
    title?: string;
    properties?: Record<string, ExtensionConfigurationProperty>;
  };
  menus?: Record<string, unknown[]>;
  views?: Record<string, unknown[]>;
  [key: string]: unknown;
}

export interface ExtensionManifest {
  name: string;
  publisher: string;
  displayName?: string;
  description?: string;
  version: string;
  engines?: Record<string, string>;
  categories?: string[];
  keywords?: string[];
  activationEvents?: string[];
  main?: string | null;
  contributes?: ExtensionContributes;
  permissions?: string[];
  dependencies?: Record<string, string>;
  extensionDependencies?: string[];
  icon?: string | null;
}

export interface InstalledExtension {
  id: string;
  manifest: ExtensionManifest;
  enabled: boolean;
  installedAt: number;
  source: string;
  namespace?: string | null;
  downloadUrl?: string | null;
  packageHash: string;
  grantedPermissions: string[];
  settings: Record<string, unknown>;
  backupVersions: string[];
}

export interface InspectedExtension {
  manifest: ExtensionManifest;
  sha256: string;
  warnings: string[];
}

export interface ExtensionLogEntry {
  extensionId: string;
  timestamp: number;
  level: "info" | "warn" | "error" | string;
  message: string;
}

export interface MarketplaceExtension {
  id: string;
  namespace: string;
  name: string;
  version: string;
  displayName: string;
  description: string;
  publisher: string;
  downloadCount: number;
  averageRating?: number;
  reviewCount?: number;
  verified?: boolean;
  categories: string[];
  keywords?: string[];
  iconUrl?: string;
  downloadUrl: string;
}

export interface MarketplaceVersionInfo {
  version: string;
  downloadUrl: string;
  timestamp?: string;
  engines?: Record<string, string>;
}

export interface MarketplaceExtensionDetail extends MarketplaceExtension {
  versions: MarketplaceVersionInfo[];
  latestVersion: string;
  repositoryUrl?: string;
  license?: string;
  homepage?: string;
}

export interface ExtensionUpdateInfo {
  extension: InstalledExtension;
  latestVersion: string;
  downloadUrl: string;
  currentVersion: string;
}

export interface RuntimeCommand {
  command: string;
  title: string;
  category?: string;
  extensionId: string;
  extensionName: string;
  active: boolean;
}

export interface ExtensionNotification {
  id: string;
  kind: "info" | "warning" | "error";
  message: string;
  extensionId?: string;
}

export type ExtensionEditorTarget =
  | {
      mode: "marketplace";
      extension: MarketplaceExtension;
      tab?: "overview";
      key: number;
    }
  | {
      mode: "installed";
      id: string;
      tab?: "overview" | "settings" | "logs";
      key: number;
    };

export interface PendingInstall {
  fileName: string;
  stagedToken: string;
  manifest: ExtensionManifest;
  warnings: string[];
  source: string;
  namespace?: string;
  downloadUrl?: string;
  marketplace?: MarketplaceExtension;
  existing?: InstalledExtension;
  sha256?: string;
}
