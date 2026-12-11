import { useEffect, useState } from "react";
import materialManifestJson from "material-icon-theme/dist/material-icons.json";
import type { Manifest } from "material-icon-theme";

export type FileIconTheme = "material" | "minimal";

interface FileIconProps {
  name: string;
  isDirectory?: boolean;
  expanded?: boolean;
  isRoot?: boolean;
  theme: FileIconTheme;
  size?: number;
}

const materialManifest: Manifest = materialManifestJson;
const materialIconAssets = import.meta.glob<string>(
  "../../node_modules/material-icon-theme/icons/*.svg",
  { import: "default", query: "?url&no-inline" }
);
const materialIconLoaders = new Map(
  Object.entries(materialIconAssets).map(([path, load]) => [
    path.split("/").pop() ?? path,
    load,
  ])
);

function iconFileFor(id: string | undefined): string | undefined {
  if (!id) return undefined;
  const iconPath = materialManifest.iconDefinitions?.[id]?.iconPath;
  return iconPath?.split("/").pop();
}

function materialIconId(
  name: string,
  isDirectory: boolean,
  expanded: boolean,
  isRoot: boolean
): string | undefined {
  const lowerName = name.toLowerCase();
  if (isDirectory) {
    const names = isRoot
      ? expanded
        ? materialManifest.rootFolderNamesExpanded
        : materialManifest.rootFolderNames
      : expanded
      ? materialManifest.folderNamesExpanded
      : materialManifest.folderNames;
    const defaultIcon = isRoot
      ? expanded
        ? materialManifest.rootFolderExpanded ?? materialManifest.folderExpanded
        : materialManifest.rootFolder ?? materialManifest.folder
      : expanded
      ? materialManifest.folderExpanded
      : materialManifest.folder;
    return names?.[lowerName] ?? defaultIcon;
  }

  const extension = lowerName.split(".").pop() ?? lowerName;
  return (
    materialManifest.fileNames?.[lowerName] ??
    materialManifest.fileExtensions?.[extension] ??
    materialManifest.file
  );
}

export default function FileIcon({
  name,
  isDirectory = false,
  expanded = false,
  isRoot = false,
  theme,
  size = 14,
}: FileIconProps) {
  const iconId =
    theme === "minimal"
      ? isDirectory
        ? expanded
          ? materialManifest.folderExpanded ?? materialManifest.folder
          : materialManifest.folder
        : materialManifest.file
      : materialIconId(name, isDirectory, expanded, isRoot);
  const iconFile = iconFileFor(iconId);
  const [loadedIcon, setLoadedIcon] = useState<{ file: string; src: string } | null>(null);

  useEffect(() => {
    let active = true;
    if (!iconFile) return;
    const load = materialIconLoaders.get(iconFile);
    if (!load) {
      console.error(`Material Icon Theme asset "${iconFile}" is missing.`);
      return;
    }
    void load()
      .then((src) => {
        if (active) setLoadedIcon({ file: iconFile, src });
      })
      .catch((error) => {
        if (active) console.error(`Could not load Material icon "${iconFile}".`, error);
      });
    return () => {
      active = false;
    };
  }, [iconFile]);

  if (!iconFile || loadedIcon?.file !== iconFile) {
    return (
      <span
        className="file-icon-placeholder"
        style={{ width: size, height: size }}
        aria-hidden="true"
      />
    );
  }

  return (
    <img
      className="file-icon"
      src={loadedIcon.src}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}
