import type { InstalledExtension } from "../../types/extensions";

function parseVersion(value: string): { parts: number[]; pre: string } {
  const trimmed = value.trim().replace(/^v/i, "");
  const [core, pre] = trimmed.split("-", 2);
  return {
    parts: core.split(".").map((part) => Number.parseInt(part, 10) || 0),
    pre: pre ?? "",
  };
}

function compareParsed(
  left: { parts: number[]; pre: string },
  right: { parts: number[]; pre: string }
): number {
  for (let index = 0; index < 3; index += 1) {
    const diff = (left.parts[index] ?? 0) - (right.parts[index] ?? 0);
    if (diff !== 0) return diff;
  }
  if (left.pre === right.pre) return 0;
  if (!left.pre) return 1;
  if (!right.pre) return -1;
  return left.pre.localeCompare(right.pre, undefined, { numeric: true });
}

export function satisfiesVersion(version: string, requirement: string): boolean {
  const req = requirement.trim();
  if (!req || req === "*" || req === "latest") return true;
  const alternatives = req.split("||").map((part) => part.trim());
  return alternatives.some((alternative) => {
    const tokens = alternative.split(/\s+/).filter(Boolean);
    const current = parseVersion(version);
    return tokens.every((token) => {
      const match = /^(>=|<=|\^|~|>|<|=)?\s*(.+)$/.exec(token);
      const operator = match?.[1] ?? "=";
      const target = parseVersion(match?.[2] ?? token);
      const comparison = compareParsed(current, target);
      if (operator === "^") {
        if (comparison < 0) return false;
        const upper = { parts: [...target.parts], pre: "" };
        const firstNonZero = upper.parts.findIndex((part) => part > 0);
        const index = firstNonZero === -1 ? 0 : firstNonZero;
        upper.parts[index] += 1;
        for (let next = index + 1; next < upper.parts.length; next += 1) upper.parts[next] = 0;
        return compareParsed(current, upper) < 0;
      }
      if (operator === "~") {
        if (comparison < 0) return false;
        const upper = { parts: [...target.parts], pre: "" };
        upper.parts[1] = (upper.parts[1] ?? 0) + 1;
        upper.parts[2] = 0;
        return compareParsed(current, upper) < 0;
      }
      if (operator === ">=") return comparison >= 0;
      if (operator === "<=") return comparison <= 0;
      if (operator === ">") return comparison > 0;
      if (operator === "<") return comparison < 0;
      return comparison === 0;
    });
  });
}

export interface DependencyStatus {
  id: string;
  requirement: string;
  installedVersion?: string;
  satisfied: boolean;
}

export function dependencyStatuses(
  extension: InstalledExtension,
  installed: InstalledExtension[]
): DependencyStatus[] {
  const requirements: Record<string, string> = {
    ...(extension.manifest.dependencies ?? {}),
  };
  for (const id of extension.manifest.extensionDependencies ?? []) {
    if (!requirements[id]) requirements[id] = "*";
  }
  return Object.entries(requirements).map(([id, requirement]) => {
    const dependency = installed.find((item) => item.id === id.toLowerCase());
    return {
      id,
      requirement,
      installedVersion: dependency?.manifest.version,
      satisfied:
        Boolean(dependency?.enabled) &&
        (dependency ? satisfiesVersion(dependency.manifest.version, requirement) : false),
    };
  });
}

export function manifestFeatureList(manifest: {
  contributes?: {
    commands?: { title?: string; command?: string }[];
    languages?: { id?: string }[];
    themes?: { label?: string }[];
    keybindings?: { command?: string; key?: string }[];
    configuration?: { properties?: Record<string, unknown> };
  };
}): string[] {
  const features: string[] = [];
  const contributes = manifest.contributes ?? {};
  if (contributes.commands?.length) {
    features.push(
      `${contributes.commands.length} command${contributes.commands.length === 1 ? "" : "s"}`
    );
  }
  if (contributes.languages?.length) {
    features.push(
      `${contributes.languages.length} language${contributes.languages.length === 1 ? "" : "s"}`
    );
  }
  if (contributes.themes?.length) {
    features.push(
      `${contributes.themes.length} theme${contributes.themes.length === 1 ? "" : "s"}`
    );
  }
  if (contributes.keybindings?.length) {
    features.push(
      `${contributes.keybindings.length} shortcut${contributes.keybindings.length === 1 ? "" : "s"}`
    );
  }
  const configurationCount = Object.keys(contributes.configuration?.properties ?? {}).length;
  if (configurationCount > 0) {
    features.push(`${configurationCount} setting${configurationCount === 1 ? "" : "s"}`);
  }
  return features;
}
