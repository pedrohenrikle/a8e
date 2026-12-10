import { getRoleForNode } from "../../shared/node-roles";
import type {
  DiagramGraph,
  DiagramGraphEdge,
  DiagramGraphGroup,
  DiagramGraphNode,
  DiagramNodeShape,
} from "../../shared/types";
import type { LocalRepoData } from "./local-scanner";
import { isManifestPath } from "./repository-context";
import type { SourceContext } from "./source-context";

const MAX_STATIC_NODES = 22;
const MAX_STATIC_GROUPS = 6;
const MAX_STATIC_EDGES = 42;

function toValidId(raw: string, used: Set<string>, prefix = "n"): string {
  let base = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!base || !/^[a-z]/.test(base)) {
    base = `${prefix}_${base || "item"}`;
  }
  base = base.slice(0, 40);
  let candidate = base;
  let counter = 2;
  while (used.has(candidate)) {
    candidate = `${base}_${counter++}`;
  }
  used.add(candidate);
  return candidate;
}

function humanizeSegment(segment: string): string {
  const withoutExt = segment.replace(/\.[^.]+$/, "");
  const cleaned = withoutExt
    .replace(/^\[(.+)\]$/, "$1")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .trim();
  if (!cleaned) return segment;
  return cleaned
    .split(/\s+/)
    .map((word) => {
      if (/^(api|ui|cli|db|sql|mcp|sse|og|r2|s3|ai|llm|rag|http|url|svg|png|css|html|json|auth|jwt|oauth|sdk|rpc|ws|kv)$/i.test(word)) {
        return word.toUpperCase();
      }
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");
}

function labelForPath(filePath: string): string {
  const parts = filePath.split("/");
  const fileName = parts.at(-1) ?? filePath;
  const stem = fileName.replace(/\.[^.]+$/, "");
  const parent = parts.length >= 2 ? parts[parts.length - 2]! : "";

  if (/^(route|page|index|mod|main|app|server|__init__|lib)$/i.test(stem) && parent) {
    const grand = parts.length >= 3 ? parts[parts.length - 3]! : "";
    if (/^(route|page)$/i.test(stem) && grand && grand !== "app" && grand !== "src") {
      return `${humanizeSegment(grand)} ${humanizeSegment(parent)}`.slice(0, 48);
    }
    return `${humanizeSegment(parent)} ${humanizeSegment(stem)}`.slice(0, 48);
  }

  return humanizeSegment(fileName).slice(0, 48);
}

function inferGroupKey(filePath: string): string {
  const parts = filePath.split("/");
  if (parts.length <= 1) return "root";

  let start = 0;
  if (parts[0] === "src" || parts[0] === "lib" || parts[0] === "app") {
    start = parts.length > 2 ? 1 : 0;
  }

  const first = parts[start]!;
  const second = parts.length > start + 2 ? parts[start + 1]! : null;

  if (
    second &&
    /^(server|client|features|components|api|packages|apps|modules|services|core|internal|cmd|pkg)$/i.test(
      first,
    )
  ) {
    return `${first}/${second}`;
  }
  return first;
}

function labelForGroupKey(key: string): string {
  if (key === "root") return "Entry & Config";
  return key
    .split("/")
    .map((part) => humanizeSegment(part))
    .join(" · ")
    .slice(0, 48);
}

function inferShape(filePath: string, isEntry: boolean): DiagramNodeShape {
  const lower = filePath.toLowerCase();
  if (/(?:store|storage|db|database|redis|upstash|postgres|sqlite|r2|s3|cache|repo|prisma|drizzle|mongo|kv)/.test(lower)) {
    return "database";
  }
  if (/(?:queue|worker|job|cron|scheduler|broker|bus|event)/.test(lower)) {
    return "queue";
  }
  if (/(?:router|route|gateway|dispatcher|pipeline|orchestrat|engine|planner|proxy)/.test(lower)) {
    return "hexagon";
  }
  if (isEntry) {
    return "circle";
  }
  return "box";
}

function inferEdgeLabel(fromPath: string, toPath: string): string {
  const toLower = toPath.toLowerCase();
  const fromLower = fromPath.toLowerCase();

  if (/(?:store|storage|db|database|redis|cache|r2|s3|sqlite|postgres)/.test(toLower)) {
    return "reads/writes";
  }
  if (/(?:validat|check|guard|auth|policy|gate|limit)/.test(toLower)) {
    return "validates via";
  }
  if (/(?:compil|render|draw|layout|mermaid|carved|export|format)/.test(toLower)) {
    return "renders via";
  }
  if (/(?:prompt|openai|anthropic|llm|model|ai|client|fetch|api)/.test(toLower)) {
    return "calls";
  }
  if (/(?:parse|extract|scan|ingest|index|context|excerpt|reference)/.test(toLower)) {
    return "analyzes with";
  }
  if (/(?:route|handler|controller|page|workspace)/.test(fromLower)) {
    return "delegates to";
  }
  return "uses";
}

function detectStackSummary(repoData: LocalRepoData, texts: Map<string, string>): string[] {
  const tags = new Set<string>();
  const extCounts = new Map<string, number>();

  for (const [filePath, type] of repoData.pathTypes) {
    if (type !== "blob") continue;
    const dot = filePath.lastIndexOf(".");
    if (dot > 0) {
      const ext = filePath.slice(dot).toLowerCase();
      extCounts.set(ext, (extCounts.get(ext) ?? 0) + 1);
    }
  }

  if ((extCounts.get(".ts") ?? 0) + (extCounts.get(".tsx") ?? 0) > 0) tags.add("TypeScript");
  else if ((extCounts.get(".js") ?? 0) + (extCounts.get(".jsx") ?? 0) > 0) tags.add("JavaScript");
  if ((extCounts.get(".py") ?? 0) > 0) tags.add("Python");
  if ((extCounts.get(".rs") ?? 0) > 0) tags.add("Rust");
  if ((extCounts.get(".go") ?? 0) > 0) tags.add("Go");
  if ((extCounts.get(".java") ?? 0) + (extCounts.get(".kt") ?? 0) > 0) tags.add("JVM");
  if ((extCounts.get(".cs") ?? 0) > 0) tags.add("C#");
  if ((extCounts.get(".rb") ?? 0) > 0) tags.add("Ruby");
  if ((extCounts.get(".php") ?? 0) > 0) tags.add("PHP");

  const pkgText = texts.get("package.json");
  if (pkgText) {
    try {
      const pkg = JSON.parse(pkgText) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (deps.next) tags.add("Next.js");
      if (deps.react) tags.add("React");
      if (deps.vite) tags.add("Vite");
      if (deps.vue) tags.add("Vue");
      if (deps.svelte) tags.add("Svelte");
      if (deps.express || deps.fastify || deps.hono) tags.add("HTTP API");
      if (deps.mermaid) tags.add("Mermaid");
      if (deps.openai || deps["@anthropic-ai/sdk"]) tags.add("LLM SDK");
    } catch {
      // Ignore malformed package.json
    }
  }

  return [...tags].slice(0, 6);
}

/**
 * Synthesize a deterministic, 100% offline architecture diagram directly from
 * local source files and their statically resolved import/reference graph.
 */
export function buildStaticArchitecture(params: {
  repoData: LocalRepoData;
  sourceContext: SourceContext;
}): { explanation: string; graph: DiagramGraph } {
  const { repoData, sourceContext } = params;
  const { readPaths, references, coreModules, paths: excerptPaths, texts } = sourceContext;

  const inDegree = new Map<string, number>();
  const outDegree = new Map<string, number>();

  for (const from of readPaths) {
    const refs = references[from] ?? [];
    outDegree.set(from, refs.length);
    for (const to of refs) {
      inDegree.set(to, (inDegree.get(to) ?? 0) + 1);
    }
  }

  // Score candidate files: prioritize core modules, excerpt picks, and high connectivity
  const candidateScores = new Map<string, number>();
  const coreSet = new Set(coreModules);
  const excerptSet = new Set(excerptPaths);

  const consider = (filePath: string) => {
    if (isManifestPath(filePath)) return;
    if (candidateScores.has(filePath)) return;
    const inDeg = inDegree.get(filePath) ?? 0;
    const outDeg = outDegree.get(filePath) ?? 0;
    const size = repoData.fileSizes.get(filePath) ?? 0;
    let s = inDeg * 5 + outDeg * 3 + Math.min(5, Math.log2(1 + size / 1000));
    if (coreSet.has(filePath)) s += 16;
    if (excerptSet.has(filePath)) s += 8;
    if (/^(?:src\/)?(?:app\/page|index|main|server|app)\./i.test(filePath)) s += 10;
    candidateScores.set(filePath, s);
  };

  for (const p of coreModules) consider(p);
  for (const p of excerptPaths) consider(p);
  for (const p of readPaths) consider(p);
  for (const list of Object.values(references)) {
    for (const target of list) {
      if (repoData.pathTypes.get(target) === "blob") consider(target);
    }
  }

  // Fallback for tiny or non-standard repos with no resolved source files
  if (candidateScores.size === 0) {
    for (const [filePath, type] of repoData.pathTypes) {
      if (type === "blob" && !isManifestPath(filePath)) {
        candidateScores.set(filePath, repoData.fileSizes.get(filePath) ?? 1);
      }
      if (candidateScores.size >= 12) break;
    }
  }

  const chosenPaths = [...candidateScores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_STATIC_NODES)
    .map(([filePath]) => filePath);

  if (chosenPaths.length === 0) {
    return {
      explanation: `No source files were detected in **${repoData.projectName}**. Verify the folder contains readable source code.`,
      graph: {
        groups: [],
        nodes: [
          {
            id: "project_root",
            label: repoData.projectName.slice(0, 48) || "Local Project",
            type: "repository",
            description: "No architecture source files detected.",
            groupId: null,
            path: null,
            shape: "box",
          },
        ],
        edges: [],
      },
    };
  }

  // Build subsystem groups (merge singleton groups into parent or leave ungrouped)
  const rawBuckets = new Map<string, string[]>();
  for (const filePath of chosenPaths) {
    const key = inferGroupKey(filePath);
    const list = rawBuckets.get(key) ?? [];
    list.push(filePath);
    rawBuckets.set(key, list);
  }

  // Keep up to MAX_STATIC_GROUPS groups that have at least 2 members (or all if small)
  const sortedGroupKeys = [...rawBuckets.entries()]
    .filter(([, members]) => members.length >= 2)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .slice(0, MAX_STATIC_GROUPS)
    .map(([key]) => key);

  const usedGroupIds = new Set<string>();
  const groupKeyToId = new Map<string, string>();
  const groups: DiagramGraphGroup[] = sortedGroupKeys.map((key) => {
    const id = toValidId(key, usedGroupIds, "grp");
    groupKeyToId.set(key, id);
    return {
      id,
      label: labelForGroupKey(key),
      description: `Subsystem grouping files under ${key === "root" ? "the project root" : key}.`,
    };
  });

  // Create nodes
  const usedNodeIds = new Set<string>();
  const pathToNodeId = new Map<string, string>();

  // Identify likely entry points (high out-degree, zero or low in-degree)
  const entryCandidates = new Set(
    chosenPaths.filter(
      (p) =>
        (inDegree.get(p) ?? 0) === 0 &&
        ((outDegree.get(p) ?? 0) > 0 ||
          /(?:^|\/)(?:main|index|server|app|page|route)\./i.test(p)),
    ),
  );

  const nodes: DiagramGraphNode[] = chosenPaths.map((filePath) => {
    const stem = filePath.split("/").slice(-2).join("_").replace(/\.[^.]+$/, "");
    const id = toValidId(stem, usedNodeIds, "mod");
    pathToNodeId.set(filePath, id);

    const groupKey = inferGroupKey(filePath);
    const groupId = groupKeyToId.get(groupKey) ?? null;
    const isEntry = entryCandidates.has(filePath);
    const shape = inferShape(filePath, isEntry);

    const label = labelForPath(filePath);
    const role = getRoleForNode({
      label,
      type: "component",
      path: filePath,
      shape,
    });

    return {
      id,
      label,
      type: role.label,
      description: null,
      groupId,
      path: filePath,
      shape,
    };
  });

  // Build real static edges strictly from resolved references (plus 2-hop through barrel files)
  const edgeKeys = new Set<string>();
  const edges: DiagramGraphEdge[] = [];

  const addEdge = (fromPath: string, toPath: string, evidencePath: string, dashed = false) => {
    if (edges.length >= MAX_STATIC_EDGES) return;
    const fromId = pathToNodeId.get(fromPath);
    const toId = pathToNodeId.get(toPath);
    if (!fromId || !toId || fromId === toId) return;
    const key = `${fromId}->${toId}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({
      from: fromId,
      to: toId,
      label: inferEdgeLabel(fromPath, toPath),
      description: null,
      style: dashed ? "dashed" : "solid",
      evidencePath,
    });
  };

  for (const fromPath of chosenPaths) {
    const directRefs = references[fromPath] ?? [];
    for (const target of directRefs) {
      if (pathToNodeId.has(target)) {
        addEdge(fromPath, target, fromPath, false);
        continue;
      }
      // If `target` is a directory reference (e.g., Go package or monorepo folder), link to a chosen file inside it
      if (repoData.pathTypes.get(target) === "tree") {
        const match = chosenPaths.find((p) => p.startsWith(`${target}/`));
        if (match) addEdge(fromPath, match, fromPath, false);
        continue;
      }
      // Follow 1-hop through an intermediate non-selected file (e.g. barrel/helper)
      const transitive = references[target] ?? [];
      for (const hop of transitive) {
        if (pathToNodeId.has(hop) && hop !== fromPath) {
          addEdge(fromPath, hop, fromPath, true);
        }
      }
    }
  }

  const stack = detectStackSummary(repoData, texts);
  const firstReadmePara = repoData.readme
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .find(
      (block) =>
        block.length > 40 &&
        !block.startsWith("#") &&
        !block.startsWith("<") &&
        !block.startsWith("[!") &&
        !block.startsWith("```"),
    )
    ?.replace(/\s+/g, " ")
    .slice(0, 260);

  const explanationParts = [
    `**${repoData.projectName}** was analyzed offline using static file ranking and multi-language import resolution${stack.length ? ` (${stack.join(", ")})` : ""}.`,
    firstReadmePara ? `${firstReadmePara}${firstReadmePara.length >= 260 ? "…" : ""}` : "",
    `The diagram maps **${nodes.length} key components** across **${groups.length || 1} subsystem${groups.length === 1 ? "" : "s"}** and **${edges.length} traced dependencies** extracted from ${readPaths.length} inspected source files (${repoData.totalFiles.toLocaleString()} total files scanned).`,
    `Every solid arrow is backed by a verified static import or symbol reference in the local codebase; dashed arrows denote indirect dependencies bridged through a re-export or helper module.`,
  ].filter(Boolean);

  return {
    explanation: explanationParts.join("\n\n"),
    graph: {
      groups,
      nodes,
      edges,
    },
  };
}
