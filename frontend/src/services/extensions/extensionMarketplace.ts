import type {
  MarketplaceExtension,
  MarketplaceExtensionDetail,
  MarketplaceVersionInfo,
} from "../../types/extensions";

export const OPEN_VSX_BASE = "https://open-vsx.org/api";

export interface MarketplaceCategory {
  id: string;
  label: string;
  query?: string;
  openVsxCategory?: string;
}

export const MARKETPLACE_CATEGORIES: MarketplaceCategory[] = [
  { id: "all", label: "All categories" },
  { id: "languages", label: "Programming Languages", openVsxCategory: "Programming Languages" },
  { id: "themes", label: "Themes", openVsxCategory: "Themes" },
  { id: "ai", label: "AI assistants", query: "ai assistant" },
  { id: "formatting", label: "Code formatting", query: "formatter prettier" },
  { id: "linters", label: "Linters", openVsxCategory: "Linters" },
  { id: "debugging", label: "Debugging", openVsxCategory: "Debuggers" },
  { id: "git", label: "Git tools", openVsxCategory: "SCM Providers" },
  { id: "database", label: "Database", query: "database sql" },
  { id: "productivity", label: "Productivity", query: "todo bookmarks productivity" },
  { id: "web", label: "Web development", query: "html css react" },
  { id: "devops", label: "DevOps", query: "docker kubernetes devops" },
  { id: "snippets", label: "Snippets", openVsxCategory: "Snippets" },
];

interface OpenVsxSearchItem {
  namespace?: string;
  name?: string;
  version?: string;
  displayName?: string;
  description?: string;
  publisher?: string;
  namespaceDisplayName?: string;
  downloadCount?: number;
  averageRating?: number;
  reviewCount?: number;
  verified?: boolean;
  categories?: string[];
  tags?: string[];
  files?: { download?: string; icon?: string };
  allVersions?: Record<string, string>;
  engines?: Record<string, string>;
  repository?: string | { url?: string };
  homepage?: string;
  license?: string;
  timestamp?: string;
  targetPlatform?: string;
}

function fallbackDownloadUrl(namespace: string, name: string, version: string): string {
  return `${OPEN_VSX_BASE}/${encodeURIComponent(namespace)}/${encodeURIComponent(
    name
  )}/${encodeURIComponent(version)}/file/${encodeURIComponent(
    `${namespace}.${name}-${version}.vsix`
  )}`;
}

function normaliseSearchItem(item: OpenVsxSearchItem): MarketplaceExtension | null {
  const namespace = item.namespace;
  const name = item.name;
  const version = item.version;
  if (!namespace || !name || !version) return null;
  const displayName = item.displayName?.trim() || name;
  return {
    id: `${namespace.toLowerCase()}.${name.toLowerCase()}`,
    namespace,
    name,
    version,
    displayName,
    description: item.description?.trim() || "No description provided.",
    publisher: item.publisher || item.namespaceDisplayName || namespace,
    downloadCount: item.downloadCount ?? 0,
    averageRating: item.averageRating,
    reviewCount: item.reviewCount,
    verified: item.verified,
    categories: item.categories ?? [],
    keywords: item.tags ?? [],
    iconUrl: item.files?.icon,
    downloadUrl: item.files?.download || fallbackDownloadUrl(namespace, name, version),
  };
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(20_000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: combined,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new Error(
      "Could not reach the Open VSX marketplace. Check your network connection."
    );
  }
  if (!response.ok) {
    throw new Error(`Open VSX returned HTTP ${response.status}.`);
  }
  return (await response.json()) as T;
}

export interface MarketplaceSearchOptions {
  query?: string;
  categoryId?: string;
  size?: number;
  offset?: number;
  sortBy?: "downloadCount" | "timestamp" | "averageRating" | "relevance";
  signal?: AbortSignal;
}

export interface MarketplaceSearchResult {
  extensions: MarketplaceExtension[];
  totalSize: number;
}

export async function searchMarketplace(
  options: MarketplaceSearchOptions = {}
): Promise<MarketplaceSearchResult> {
  const size = Math.min(Math.max(options.size ?? 24, 1), 50);
  const offset = Math.max(options.offset ?? 0, 0);
  const category = MARKETPLACE_CATEGORIES.find((item) => item.id === options.categoryId);
  const rawQuery = (options.query ?? "").trim();
  let query = rawQuery;
  if (!query && category?.query) query = category.query;
  if (query && category?.query && rawQuery) query = `${rawQuery} ${category.query}`;

  const params = new URLSearchParams();
  params.set("query", query);
  params.set("size", String(size));
  params.set("offset", String(offset));
  params.set("sortBy", options.sortBy ?? (query ? "relevance" : "downloadCount"));
  if (category?.openVsxCategory) {
    params.set("category", category.openVsxCategory);
  }
  const payload = await fetchJson<{
    extensions?: OpenVsxSearchItem[];
    totalSize?: number;
  }>(`${OPEN_VSX_BASE}/-/search?${params.toString()}`, options.signal);

  return {
    extensions: (payload.extensions ?? [])
      .map(normaliseSearchItem)
      .filter((item): item is MarketplaceExtension => item !== null),
    totalSize: payload.totalSize ?? 0,
  };
}

function compareVersionStrings(a: string, b: string): number {
  const parse = (value: string) => {
    const [core, prerelease] = value.split("-", 2);
    const numbers = core.split(".").map((part) => Number.parseInt(part, 10) || 0);
    return { numbers, prerelease: prerelease ?? "" };
  };
  const left = parse(a);
  const right = parse(b);
  const length = Math.max(left.numbers.length, right.numbers.length, 3);
  for (let index = 0; index < length; index += 1) {
    const diff = (left.numbers[index] ?? 0) - (right.numbers[index] ?? 0);
    if (diff !== 0) return diff;
  }
  if (left.prerelease === right.prerelease) return 0;
  if (!left.prerelease) return 1;
  if (!right.prerelease) return -1;
  return left.prerelease.localeCompare(right.prerelease, undefined, { numeric: true });
}

export { compareVersionStrings };

export async function getMarketplaceExtension(
  namespace: string,
  name: string,
  signal?: AbortSignal
): Promise<MarketplaceExtensionDetail> {
  const payload = await fetchJson<OpenVsxSearchItem>(
    `${OPEN_VSX_BASE}/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
    signal
  );
  const base = normaliseSearchItem(payload);
  if (!base) throw new Error("The marketplace returned incomplete extension metadata.");
  const versions: MarketplaceVersionInfo[] = Object.keys(payload.allVersions ?? {})
    .filter((version) => version !== "latest")
    .map((version) => ({
      version,
      downloadUrl: fallbackDownloadUrl(namespace, name, version),
      engines: undefined,
    }))
    .sort((left, right) => compareVersionStrings(right.version, left.version));
  if (!versions.some((item) => item.version === base.version)) {
    versions.unshift({
      version: base.version,
      downloadUrl: base.downloadUrl,
      engines: payload.engines,
    });
  }
  const repositoryUrl =
    typeof payload.repository === "string"
      ? payload.repository
      : payload.repository?.url;
  return {
    ...base,
    versions,
    latestVersion: base.version,
    repositoryUrl,
    license: payload.license,
    homepage: payload.homepage,
  };
}

export async function getVersionDownloadUrl(
  namespace: string,
  name: string,
  version: string
): Promise<string> {
  try {
    const payload = await fetchJson<OpenVsxSearchItem>(
      `${OPEN_VSX_BASE}/${encodeURIComponent(namespace)}/${encodeURIComponent(
        name
      )}/${encodeURIComponent(version)}`
    );
    if (payload.files?.download) return payload.files.download;
  } catch {
    // Fall back to the conventional Open VSX file URL below.
  }
  return fallbackDownloadUrl(namespace, name, version);
}

export async function downloadVsix(
  downloadUrl: string,
  signal?: AbortSignal
): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetch(downloadUrl, { cache: "no-store", signal });
  } catch {
    throw new Error("Could not download the extension package from Open VSX.");
  }
  if (!response.ok) {
    throw new Error(`Extension download failed with HTTP ${response.status}.`);
  }
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength === 0) {
    throw new Error("The marketplace returned an empty extension package.");
  }
  if (buffer.byteLength > 120 * 1024 * 1024) {
    throw new Error("The extension package is too large to install.");
  }
  return new Uint8Array(buffer);
}

export function bytesToNumberArray(bytes: Uint8Array): number[] {
  return Array.from(bytes);
}

export async function getRecommendedExtensions(
  fileNames: string[],
  signal?: AbortSignal
): Promise<MarketplaceExtension[]> {
  const queries: string[] = [];
  const extensions = new Set(
    fileNames
      .map((name) => {
        const lower = name.toLowerCase();
        const dot = lower.lastIndexOf(".");
        return dot >= 0 ? lower.slice(dot) : lower;
      })
      .filter(Boolean)
  );
  const add = (query: string) => {
    if (!queries.includes(query) && queries.length < 4) queries.push(query);
  };
  if (extensions.has(".py") || fileNames.some((name) => name.toLowerCase() === "pyproject.toml")) {
    add("python");
  }
  if (extensions.has(".ts") || extensions.has(".tsx") || extensions.has(".js") || extensions.has(".jsx")) {
    add("eslint prettier");
  }
  if (extensions.has(".java")) add("java");
  if (extensions.has(".rs") || fileNames.some((name) => name.toLowerCase() === "cargo.toml")) {
    add("rust-analyzer");
  }
  if (extensions.has(".go")) add("golang");
  if (extensions.has(".c") || extensions.has(".cpp") || extensions.has(".h") || extensions.has(".hpp")) {
    add("c++ clangd");
  }
  if (extensions.has(".html") || extensions.has(".css") || extensions.has(".scss")) {
    add("html css");
  }
  if (extensions.has(".sql")) add("sql database");
  if (fileNames.some((name) => name.toLowerCase().includes("dockerfile"))) add("docker");
  if (queries.length === 0) {
    queries.push("prettier", "eslint");
  }
  const results = await Promise.all(
    queries.map((query) =>
      searchMarketplace({ query, size: 8, sortBy: "downloadCount", signal }).catch(
        () => ({ extensions: [], totalSize: 0 })
      )
    )
  );
  const seen = new Set<string>();
  const merged: MarketplaceExtension[] = [];
  for (const result of results) {
    for (const extension of result.extensions) {
      if (seen.has(extension.id)) continue;
      seen.add(extension.id);
      merged.push(extension);
    }
  }
  return merged
    .sort((left, right) => right.downloadCount - left.downloadCount)
    .slice(0, 18);
}
