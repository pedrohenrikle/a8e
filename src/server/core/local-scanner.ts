import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { RepositoryPathType, UploadedLocalFile } from "../../shared/types";

export const MAX_SCAN_ENTRIES = 12_000;
export const MAX_README_BYTES = 128_000;
export const MAX_LOCAL_FILE_BYTES = 512_000;

const ALWAYS_IGNORED_DIRS = new Set([
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".output",
  ".turbo",
  ".cache",
  ".parcel-cache",
  ".venv",
  "venv",
  "__pycache__",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
  "dist",
  "build",
  "out",
  "coverage",
  "target",
  ".idea",
  ".vscode",
  ".gradle",
  "vendor",
  "Pods",
  ".wrangler",
  ".open-next",
]);

const README_PATTERN = /^readme(?:\.(?:md|mdx|txt|rst))?$/i;

export interface LocalRepoData {
  projectName: string;
  rootPath: string | null;
  sourceKind: "disk" | "upload";
  fileTree: string;
  pathTypes: Map<string, RepositoryPathType>;
  fileSizes: Map<string, number>;
  readme: string;
  totalFiles: number;
  treeTruncated: boolean;
  readFile: (relativePath: string) => Promise<string | null>;
}

/** Lightweight matcher for common root .gitignore directory/file patterns. */
function compileGitignoreMatcher(raw: string): (relPath: string, isDir: boolean) => boolean {
  const rules: Array<{ dirOnly: boolean; regex: RegExp }> = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("!")) continue;
    const dirOnly = line.endsWith("/");
    const cleaned = line.replace(/^\/+/, "").replace(/\/+$/, "");
    if (!cleaned) continue;
    const escaped = cleaned
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, "___GLOBSTAR___")
      .replace(/\*/g, "[^/]*")
      .replace(/\?/g, "[^/]")
      .replace(/___GLOBSTAR___/g, ".*");
    const anchored = line.startsWith("/") || cleaned.includes("/");
    const pattern = anchored
      ? new RegExp(`^${escaped}(?:/.*)?$`)
      : new RegExp(`(?:^|/)${escaped}(?:/.*)?$`);
    rules.push({ dirOnly, regex: pattern });
  }
  return (relPath: string, isDir: boolean) => {
    for (const rule of rules) {
      if (rule.dirOnly && !isDir) continue;
      if (rule.regex.test(relPath)) return true;
    }
    return false;
  };
}

function normalizeRelPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "").replace(/\/+$/, "");
}

/** Resolve a relative path safely inside rootDir, rejecting any traversal escape. */
export function resolveSafeLocalPath(rootDir: string, relativePath: string): string | null {
  const resolvedRoot = path.resolve(rootDir);
  const cleaned = normalizeRelPath(relativePath);
  if (!cleaned || cleaned.includes("\0")) return null;
  const fullPath = path.resolve(resolvedRoot, cleaned);
  if (fullPath !== resolvedRoot && !fullPath.startsWith(`${resolvedRoot}${path.sep}`)) {
    return null;
  }
  return fullPath;
}

export async function readSafeTextFile(
  fullPath: string,
  maxBytes = MAX_LOCAL_FILE_BYTES,
): Promise<string | null> {
  try {
    const info = await stat(fullPath);
    if (!info.isFile() || info.size > maxBytes) return null;
    const buffer = await readFile(fullPath);
    if (buffer.byteLength > maxBytes || buffer.includes(0)) return null;
    return new TextDecoder("utf-8", { fatal: false }).decode(buffer);
  } catch {
    return null;
  }
}

export async function scanLocalDirectory(rootInput: string): Promise<LocalRepoData> {
  const resolvedRoot = path.resolve(rootInput);
  let rootStats;
  try {
    rootStats = await stat(resolvedRoot);
  } catch {
    throw new Error(`Directory does not exist or cannot be accessed: ${resolvedRoot}`);
  }
  if (!rootStats.isDirectory()) {
    throw new Error(`Path is not a directory: ${resolvedRoot}`);
  }

  let isGitIgnored: (relPath: string, isDir: boolean) => boolean = () => false;
  const gitignoreText = await readSafeTextFile(path.join(resolvedRoot, ".gitignore"), 64_000);
  if (gitignoreText) {
    isGitIgnored = compileGitignoreMatcher(gitignoreText);
  }

  const pathTypes = new Map<string, RepositoryPathType>();
  const fileSizes = new Map<string, number>();
  const allPaths: string[] = [];
  let totalFiles = 0;
  let treeTruncated = false;
  let readmePath: string | null = null;

  const queue: string[] = [""];

  while (queue.length > 0) {
    const currentRel = queue.shift()!;
    const currentAbs = currentRel ? path.join(resolvedRoot, currentRel) : resolvedRoot;

    let entries;
    try {
      entries = await readdir(currentAbs, { withFileTypes: true });
    } catch {
      continue;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const rel = currentRel ? `${currentRel}/${entry.name}` : entry.name;

      if (entry.isDirectory()) {
        if (ALWAYS_IGNORED_DIRS.has(entry.name) || entry.name.startsWith(".")) {
          continue;
        }
        if (isGitIgnored(rel, true)) continue;
        if (allPaths.length >= MAX_SCAN_ENTRIES) {
          treeTruncated = true;
          continue;
        }
        pathTypes.set(rel, "tree");
        allPaths.push(rel);
        queue.push(rel);
        continue;
      }

      if (!entry.isFile()) continue;
      if (isGitIgnored(rel, false)) continue;

      totalFiles += 1;
      if (!currentRel && !readmePath && README_PATTERN.test(entry.name)) {
        readmePath = rel;
      }

      if (allPaths.length >= MAX_SCAN_ENTRIES) {
        treeTruncated = true;
        continue;
      }

      let size = 0;
      try {
        const info = await stat(path.join(resolvedRoot, rel));
        size = info.size;
      } catch {
        continue;
      }

      pathTypes.set(rel, "blob");
      fileSizes.set(rel, size);
      allPaths.push(rel);
    }
  }

  const readme = readmePath
    ? (await readSafeTextFile(path.join(resolvedRoot, readmePath), MAX_README_BYTES)) ?? ""
    : "";

  return {
    projectName: path.basename(resolvedRoot) || resolvedRoot,
    rootPath: resolvedRoot,
    sourceKind: "disk",
    fileTree: allPaths.sort().join("\n"),
    pathTypes,
    fileSizes,
    readme,
    totalFiles,
    treeTruncated,
    readFile: async (relativePath: string) => {
      const fullPath = resolveSafeLocalPath(resolvedRoot, relativePath);
      if (!fullPath) return null;
      return readSafeTextFile(fullPath, MAX_LOCAL_FILE_BYTES);
    },
  };
}

export function buildFromUploadedFiles(
  projectName: string,
  files: UploadedLocalFile[],
): LocalRepoData {
  const pathTypes = new Map<string, RepositoryPathType>();
  const fileSizes = new Map<string, number>();
  const contentMap = new Map<string, string>();
  let readme = "";
  let totalFiles = 0;
  let treeTruncated = false;

  // Strip shared top-level folder prefix if all files came from webkitdirectory
  const rawNormalized = files
    .map((f) => ({ ...f, path: normalizeRelPath(f.path) }))
    .filter((f) => f.path.length > 0);

  const topSegments = new Set(
    rawNormalized.map((f) => f.path.split("/")[0]!).filter(Boolean),
  );
  const stripPrefix =
    topSegments.size === 1 &&
    rawNormalized.every((f) => f.path.includes("/"))
      ? `${[...topSegments][0]}/`
      : "";

  const inferredName =
    projectName.trim() ||
    (stripPrefix ? stripPrefix.slice(0, -1) : "local-project");

  for (const file of rawNormalized) {
    const rel = stripPrefix ? file.path.slice(stripPrefix.length) : file.path;
    if (!rel) continue;
    const segments = rel.split("/");
    if (
      segments.some((seg) => ALWAYS_IGNORED_DIRS.has(seg)) ||
      segments.slice(0, -1).some((seg) => seg.startsWith("."))
    ) {
      continue;
    }

    totalFiles += 1;
    if (segments.length === 1 && !readme && README_PATTERN.test(segments[0]!)) {
      readme = file.content.slice(0, MAX_README_BYTES);
    }

    if (pathTypes.size >= MAX_SCAN_ENTRIES) {
      treeTruncated = true;
      continue;
    }

    // Record ancestor directories as trees
    for (let i = 1; i < segments.length; i++) {
      const dir = segments.slice(0, i).join("/");
      if (!pathTypes.has(dir)) {
        pathTypes.set(dir, "tree");
      }
    }

    const size = file.size ?? Buffer.byteLength(file.content, "utf8");
    pathTypes.set(rel, "blob");
    fileSizes.set(rel, size);
    if (size <= MAX_LOCAL_FILE_BYTES && !file.content.includes("\0")) {
      contentMap.set(rel, file.content);
    }
  }

  const allPaths = [...pathTypes.keys()].sort();

  return {
    projectName: inferredName,
    rootPath: null,
    sourceKind: "upload",
    fileTree: allPaths.join("\n"),
    pathTypes,
    fileSizes,
    readme,
    totalFiles,
    treeTruncated,
    readFile: async (relativePath: string) => {
      const normalized = normalizeRelPath(relativePath);
      return contentMap.get(normalized) ?? null;
    },
  };
}
