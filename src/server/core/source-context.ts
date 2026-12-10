import type { LocalRepoData } from "./local-scanner";
import {
  isArchitectureSource,
  isManifestPath,
  MAX_REFERENCE_FILES,
  MAX_SOURCE_FILES,
} from "./repository-context";
import { createReferenceResolver } from "./source-references";

export interface SourceContext {
  /** Top ranked architectural source files (prioritized by connectivity). */
  paths: string[];
  /** Every file read in full for static import/reference analysis. */
  readPaths: string[];
  /** For each read file, the repository files it imports or names. */
  references: Record<string, string[]>;
  /** Full text cache of read files. */
  texts: Map<string, string>;
  /** Core modules computed deterministically by in-degree and size. */
  coreModules: string[];
}

const READ_CONCURRENCY = 12;
const FIRST_ROUND_REFERENCE_FILES = 16;
const MAX_CORE_MODULES = 18;

const SUPPORTING_FILE =
  /(?:^|\/)(?:types?|index|mod|__init__|constants?|utils?|helpers?|errors?|[^/]*Error)\.[^/]+$|\.d\.ts$/i;

function isReexportBarrel(text: string): boolean {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !/^(?:\/\/|#|\*|\/\*)/.test(line));
  if (!lines.length) return true;
  const declarations = lines.filter((line) =>
    /^(?:export\s+(?:\*|\{[^}]*\}|type\s+\{[^}]*\})\s+from\s|export\s+\*\s+as\s|(?:pub(?:\([^)]*\))?\s+)?(?:mod|use)\s|from\s+\.\S*\s+import\s)/.test(
      line,
    ),
  ).length;
  return declarations / lines.length >= 0.6;
}

export async function buildLocalSourceContext(params: {
  repoData: LocalRepoData;
  selectedPaths: string[];
  referencePaths?: string[];
  signal?: AbortSignal;
}): Promise<SourceContext> {
  params.signal?.throwIfAborted();

  const excerptTarget = params.selectedPaths
    .filter(isArchitectureSource)
    .slice(0, MAX_SOURCE_FILES);

  const ranked = [...excerptTarget];
  const rankedSet = new Set(ranked);
  for (const filePath of params.referencePaths ?? []) {
    if (ranked.length >= MAX_SOURCE_FILES + MAX_REFERENCE_FILES) break;
    if (!isArchitectureSource(filePath) || rankedSet.has(filePath)) continue;
    ranked.push(filePath);
    rankedSet.add(filePath);
  }

  const readBudget = params.referencePaths
    ? MAX_SOURCE_FILES + MAX_REFERENCE_FILES
    : ranked.length;

  const texts = new Map<string, string>();

  const readAll = async (paths: string[]) => {
    let next = 0;
    await Promise.all(
      Array.from({ length: READ_CONCURRENCY }, async () => {
        while (next < paths.length && !params.signal?.aborted) {
          const filePath = paths[next++]!;
          const text = await params.repoData.readFile(filePath);
          if (text !== null) {
            texts.set(filePath, text);
          }
        }
      }),
    );
  };

  const resolveReferences = createReferenceResolver(params.repoData.pathTypes);
  const references: Record<string, string[]> = {};
  const indexReferences = () => {
    for (const [filePath, text] of texts) {
      references[filePath] ??= resolveReferences(filePath, text);
    }
  };

  // Round 1: read top-ranked source files
  const firstRound = ranked.slice(
    0,
    Math.min(readBudget, MAX_SOURCE_FILES + FIRST_ROUND_REFERENCE_FILES),
  );
  await readAll(firstRound);
  params.signal?.throwIfAborted();
  indexReferences();

  // Round 2: follow most depended-on unread files discovered via static imports
  const position = new Map(ranked.map((filePath, index) => [filePath, index]));
  const dependedOn = new Map<string, number>();
  for (const list of Object.values(references)) {
    for (const target of list) {
      if (
        !texts.has(target) &&
        params.repoData.pathTypes.get(target) === "blob" &&
        isArchitectureSource(target)
      ) {
        dependedOn.set(target, (dependedOn.get(target) ?? 0) + 1);
      }
    }
  }

  const followed = [...dependedOn]
    .sort(
      ([a, aCount], [b, bCount]) =>
        bCount - aCount ||
        (position.get(a) ?? Infinity) - (position.get(b) ?? Infinity) ||
        (a < b ? -1 : a > b ? 1 : 0),
    )
    .map(([filePath]) => filePath);

  const secondRound = [
    ...new Set([...followed, ...ranked.slice(firstRound.length)]),
  ].slice(0, Math.max(0, readBudget - firstRound.length));

  if (secondRound.length && !params.signal?.aborted) {
    await readAll(secondRound);
    params.signal?.throwIfAborted();
    indexReferences();
  }

  const readOrder = [...firstRound, ...secondRound].filter((filePath) =>
    texts.has(filePath),
  );
  const readSet = new Set(readOrder);

  // Rank modules by graph connectivity
  const usedBy = new Map<string, number>();
  for (const filePath of readOrder) {
    for (const target of references[filePath] ?? []) {
      if (readSet.has(target) && target !== filePath) {
        usedBy.set(target, (usedBy.get(target) ?? 0) + 1);
      }
    }
  }

  const degree = (filePath: string) =>
    Math.min(8, usedBy.get(filePath) ?? 0) * 4 +
    Math.min(8, references[filePath]?.length ?? 0);
  const connected = readOrder.some((filePath) => degree(filePath) > 0);

  const priority = (filePath: string) =>
    -0.4 * (position.get(filePath) ?? ranked.length) +
    degree(filePath) -
    (connected && !degree(filePath) && !isManifestPath(filePath) ? 15 : 0);

  const topPaths = [...readOrder]
    .sort((a, b) => priority(b) - priority(a))
    .slice(0, excerptTarget.length);

  const size = (filePath: string) => params.repoData.fileSizes.get(filePath);

  const usedUnread = new Map<string, number>();
  for (const filePath of readOrder) {
    for (const target of references[filePath] ?? []) {
      if (
        !readSet.has(target) &&
        params.repoData.pathTypes.get(target) === "blob" &&
        isArchitectureSource(target)
      ) {
        usedUnread.set(target, (usedUnread.get(target) ?? 0) + 1);
      }
    }
  }

  const coreScore = (filePath: string) =>
    3 *
      Math.min(
        4,
        (readSet.has(filePath) ? usedBy.get(filePath) : usedUnread.get(filePath)) ??
          0,
      ) +
    Math.min(6, Math.log2(1 + (size(filePath) ?? 0) / 1000));

  const coreModules = [...readOrder, ...usedUnread.keys()]
    .filter(
      (filePath) =>
        !isManifestPath(filePath) &&
        !SUPPORTING_FILE.test(filePath) &&
        !(texts.has(filePath) && isReexportBarrel(texts.get(filePath)!)) &&
        !(connected && readSet.has(filePath) && !degree(filePath)),
    )
    .map((filePath) => ({ path: filePath, score: coreScore(filePath) }))
    .filter((entry) => entry.score >= 3)
    .sort(
      (a, b) =>
        b.score - a.score || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
    )
    .slice(0, MAX_CORE_MODULES)
    .map((entry) => entry.path)
    .sort();

  return {
    paths: topPaths,
    readPaths: readOrder,
    references: Object.fromEntries(
      readOrder.map((filePath) => [filePath, references[filePath] ?? []]),
    ),
    texts,
    coreModules,
  };
}
