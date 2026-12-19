export type PermissionId =
  | "commands.register"
  | "commands.execute"
  | "editor.read"
  | "editor.write"
  | "notifications.show"
  | "terminal.run"
  | "ui.register"
  | "workspace.read"
  | "workspace.write";

export interface PermissionDescriptor {
  id: PermissionId;
  label: string;
  description: string;
  risk: "low" | "medium" | "high";
}

export const EXTENSION_PERMISSIONS: PermissionDescriptor[] = [
  {
    id: "commands.register",
    label: "Register commands",
    description: "Add commands to the DevPilot command palette and keybindings.",
    risk: "low",
  },
  {
    id: "commands.execute",
    label: "Execute commands",
    description: "Run commands registered by other extensions or DevPilot.",
    risk: "medium",
  },
  {
    id: "editor.read",
    label: "Read active editor",
    description: "Read the active file path, language and selected text.",
    risk: "medium",
  },
  {
    id: "editor.write",
    label: "Modify editor",
    description: "Apply edits to the active editor document.",
    risk: "high",
  },
  {
    id: "notifications.show",
    label: "Show notifications",
    description: "Display information, warning and error messages inside DevPilot.",
    risk: "low",
  },
  {
    id: "terminal.run",
    label: "Run in terminal",
    description: "Send commands to a DevPilot terminal.",
    risk: "high",
  },
  {
    id: "ui.register",
    label: "Register UI contributions",
    description: "Contribute commands, menus and other interface elements.",
    risk: "low",
  },
  {
    id: "workspace.read",
    label: "Read workspace files",
    description: "Read files inside the currently open workspace.",
    risk: "medium",
  },
  {
    id: "workspace.write",
    label: "Write workspace files",
    description: "Create or modify files inside the currently open workspace.",
    risk: "high",
  },
];

const BY_ID = new Map(EXTENSION_PERMISSIONS.map((permission) => [permission.id, permission]));

export function permissionDescriptor(id: string): PermissionDescriptor {
  return (
    BY_ID.get(id as PermissionId) ?? {
      id: id as PermissionId,
      label: id,
      description: "Capability requested by this extension.",
      risk: "medium",
    }
  );
}

export function permissionLabel(id: string): string {
  return permissionDescriptor(id).label;
}

export function requestedPermissions(manifest: {
  permissions?: string[];
}): string[] {
  return Array.from(new Set(manifest.permissions ?? []));
}

export function knownPermission(id: string): boolean {
  return BY_ID.has(id as PermissionId);
}

export function permissionForApiCall(namespace: string, method: string): PermissionId | null {
  switch (`${namespace}.${method}`) {
    case "commands.registerCommand":
      return "commands.register";
    case "commands.executeCommand":
      return "commands.execute";
    case "window.showInformationMessage":
    case "window.showWarningMessage":
    case "window.showErrorMessage":
      return "notifications.show";
    case "workspace.getWorkspaceFolders":
    case "workspace.readFile":
    case "workspace.findFiles":
      return "workspace.read";
    case "workspace.writeFile":
      return "workspace.write";
    case "editor.getActiveEditor":
    case "editor.getSelectedText":
    case "editor.documentText":
      return "editor.read";
    case "editor.applyEdit":
      return "editor.write";
    case "terminal.run":
      return "terminal.run";
    case "languages.registerDocumentFormattingEditProvider":
    case "languages.registerCompletionItemProvider":
      return "ui.register";
    default:
      return null;
  }
}

export function hasPermission(
  granted: string[],
  required: PermissionId | null
): boolean {
  if (!required) return true;
  return granted.includes(required);
}
