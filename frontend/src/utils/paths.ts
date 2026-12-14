export const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export const dirSeparator = (path: string) => (path.includes("\\") ? "\\" : "/");

export const joinPath = (dir: string, name: string) =>
  `${dir.replace(/[\\/]+$/, "")}${dirSeparator(dir)}${name}`;

export const baseName = (path: string) =>
  path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export const parentDir = (path: string) => {
  const index = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return index > 0 ? path.slice(0, index) : path;
};

export const isSubPath = (parent: string, child: string) =>
  child === parent || child.startsWith(`${parent}\\`) || child.startsWith(`${parent}/`);
