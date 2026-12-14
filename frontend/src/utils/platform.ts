export function formatShortcutLabel(shortcut: string): string {
  if (typeof navigator === "undefined" || !/Mac/i.test(navigator.userAgent)) {
    return shortcut;
  }
  return shortcut.replace(/\bCtrl\b/g, "⌘").replace(/\bAlt\b/g, "⌥");
}
