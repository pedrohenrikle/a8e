import {
  getRoleForNode,
  NODE_ROLE_ORDER,
  NODE_ROLES,
} from "../../shared/node-roles";
import {
  diagramGraphSchema,
  normalizeDiagramText,
  type DiagramGraph,
  type DiagramGraphEdge,
  type DiagramGraphNode,
} from "../../shared/types";

export type GraphValidationCategory =
  | "schema_validation"
  | "invalid_json"
  | "duplicate_group_id"
  | "duplicate_node_id"
  | "unknown_group_id"
  | "missing_repository_path"
  | "missing_evidence_path"
  | "unknown_edge_source"
  | "unknown_edge_target";

export interface GraphValidationIssue {
  category: GraphValidationCategory;
  path: string;
  message: string;
}

export interface GraphValidationResult {
  valid: boolean;
  issues: GraphValidationIssue[];
}

export interface EdgeEvidenceContext {
  readPaths: readonly string[];
  references: Readonly<Record<string, readonly string[]>>;
}

function buildIssue(
  category: GraphValidationCategory,
  path: string,
  message: string,
): GraphValidationIssue {
  return { category, path, message };
}

export function buildFileTreeLookup(fileTree: string): Set<string> {
  return new Set(
    fileTree
      .split("\n")
      .map((entry) => entry.trim())
      .filter(Boolean),
  );
}

export function parseDiagramGraph(rawOutput: string): {
  graph: DiagramGraph | null;
  issues: GraphValidationIssue[];
} {
  try {
    const parsed = JSON.parse(rawOutput) as unknown;
    const result = diagramGraphSchema.safeParse(parsed);
    if (!result.success) {
      return {
        graph: null,
        issues: result.error.issues.map((issue) =>
          buildIssue(
            "schema_validation",
            issue.path.join(".") || "graph",
            issue.message,
          ),
        ),
      };
    }
    return { graph: result.data, issues: [] };
  } catch (error) {
    return {
      graph: null,
      issues: [
        buildIssue(
          "invalid_json",
          "graph",
          error instanceof Error ? error.message : "Output was not valid JSON.",
        ),
      ],
    };
  }
}

export function normalizeKnownGraphPaths(
  graph: DiagramGraph,
  paths: ReadonlySet<string>,
): DiagramGraph {
  const canonical = (p: string) => {
    if (paths.has(p)) return p;
    const repaired = p.replace(/^\.\//, "").replace(/\/+$/, "");
    return paths.has(repaired) ? repaired : p;
  };
  return {
    ...graph,
    nodes: graph.nodes.map((node) =>
      node.path && !paths.has(node.path)
        ? { ...node, path: canonical(node.path) }
        : node,
    ),
    edges: graph.edges.map((edge) => {
      if (edge.evidencePath === undefined) return edge;
      const evidencePath = edge.evidencePath?.trim()
        ? canonical(edge.evidencePath.trim())
        : null;
      return evidencePath === edge.evidencePath
        ? edge
        : { ...edge, evidencePath };
    }),
  };
}

export function validateDiagramGraph(
  graph: DiagramGraph,
  fileTreeLookup: ReadonlySet<string>,
): GraphValidationResult {
  const issues: GraphValidationIssue[] = [];
  const groupIds = new Set<string>();
  const nodeIds = new Set<string>();

  graph.groups.forEach((group, index) => {
    if (groupIds.has(group.id)) {
      issues.push(
        buildIssue(
          "duplicate_group_id",
          `groups.${index}.id`,
          `Duplicate group id "${group.id}".`,
        ),
      );
    }
    groupIds.add(group.id);
  });

  graph.nodes.forEach((node, index) => {
    if (nodeIds.has(node.id)) {
      issues.push(
        buildIssue(
          "duplicate_node_id",
          `nodes.${index}.id`,
          `Duplicate node id "${node.id}".`,
        ),
      );
    }
    nodeIds.add(node.id);

    if (node.groupId && !groupIds.has(node.groupId)) {
      issues.push(
        buildIssue(
          "unknown_group_id",
          `nodes.${index}.groupId`,
          `Unknown group id "${node.groupId}" for node "${node.id}".`,
        ),
      );
    }

    if (node.path && !fileTreeLookup.has(node.path)) {
      issues.push(
        buildIssue(
          "missing_repository_path",
          `nodes.${index}.path`,
          `Path "${node.path}" does not exist in the local file tree.`,
        ),
      );
    }
  });

  graph.edges.forEach((edge, index) => {
    if (!nodeIds.has(edge.from)) {
      issues.push(
        buildIssue(
          "unknown_edge_source",
          `edges.${index}.from`,
          `Unknown source node id "${edge.from}".`,
        ),
      );
    }
    if (!nodeIds.has(edge.to)) {
      issues.push(
        buildIssue(
          "unknown_edge_target",
          `edges.${index}.to`,
          `Unknown target node id "${edge.to}".`,
        ),
      );
    }
    if (edge.evidencePath && !fileTreeLookup.has(edge.evidencePath)) {
      issues.push(
        buildIssue(
          "missing_evidence_path",
          `edges.${index}.evidencePath`,
          `Evidence path "${edge.evidencePath}" does not exist in the local file tree.`,
        ),
      );
    }
  });

  return { valid: issues.length === 0, issues };
}

export function formatGraphValidationFeedback(
  issues: GraphValidationIssue[],
): string {
  return issues.map((issue) => `${issue.path}: ${issue.message}`).join("\n");
}

const REPAIRABLE_PATH_CATEGORIES = new Set<GraphValidationCategory>([
  "missing_repository_path",
  "missing_evidence_path",
]);

export function isRepairableWithoutRetry(
  issues: GraphValidationIssue[],
): boolean {
  return (
    issues.length > 0 &&
    issues.every((issue) => REPAIRABLE_PATH_CATEGORIES.has(issue.category))
  );
}

export function stripUnknownGraphPaths(
  graph: DiagramGraph,
  fileTreeLookup: ReadonlySet<string>,
): {
  graph: DiagramGraph;
  strippedPathCount: number;
  strippedEvidenceCount: number;
} {
  let strippedPathCount = 0;
  let strippedEvidenceCount = 0;

  const nodes = graph.nodes.map((node) => {
    if (node.path && !fileTreeLookup.has(node.path)) {
      strippedPathCount += 1;
      return { ...node, path: null };
    }
    return node;
  });

  const edges = graph.edges.map((edge) => {
    if (edge.evidencePath && !fileTreeLookup.has(edge.evidencePath)) {
      strippedEvidenceCount += 1;
      return { ...edge, evidencePath: null };
    }
    return edge;
  });

  if (!strippedPathCount && !strippedEvidenceCount) {
    return { graph, strippedPathCount: 0, strippedEvidenceCount: 0 };
  }
  return {
    graph: { ...graph, nodes, edges },
    strippedPathCount,
    strippedEvidenceCount,
  };
}

const README_PATTERN = /^readme(?:\.[a-z0-9]+)?$/i;

function covers(nodePath: string, filePath: string): boolean {
  return filePath === nodePath || filePath.startsWith(`${nodePath}/`);
}

export function applyEdgeEvidence(
  graph: DiagramGraph,
  context: EdgeEvidenceContext,
  fileTreeLookup: ReadonlySet<string>,
): {
  graph: DiagramGraph;
  strippedEvidenceCount: number;
  filledEvidenceCount: number;
} {
  const seen = new Set(context.readPaths);
  const readmes = new Set<string>();
  for (const p of fileTreeLookup) if (README_PATTERN.test(p)) readmes.add(p);

  const relevant = (
    file: string,
    from?: DiagramGraphNode,
    to?: DiagramGraphNode,
  ) => {
    if (readmes.has(file)) return true;
    if (!seen.has(file)) return false;
    if ([from?.path, to?.path].some((p) => p && covers(p, file))) return true;
    const refs = context.references[file] ?? [];
    return [from?.path, to?.path].every(
      (p) => p && refs.some((ref) => covers(p, ref)),
    );
  };

  const nodes = new Map<string, DiagramGraphNode>(
    graph.nodes.map((node) => [node.id, node]),
  );

  const support = (from?: DiagramGraphNode, to?: DiagramGraphNode) => {
    if (!from?.path || !to?.path) return null;
    for (const [a, b] of [
      [from.path, to.path],
      [to.path, from.path],
    ] as const) {
      for (const file of context.readPaths) {
        if (!covers(a, file)) continue;
        if (a === b) {
          if (file === a) return file;
          continue;
        }
        if (context.references[file]?.some((p) => covers(b, p))) return file;
      }
    }
    return null;
  };

  let strippedEvidenceCount = 0;
  let filledEvidenceCount = 0;

  const edges = graph.edges.map((edge) => {
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    let evidencePath = edge.evidencePath ?? null;
    if (evidencePath && !relevant(evidencePath, from, to)) {
      strippedEvidenceCount += 1;
      evidencePath = null;
    }
    if (!evidencePath) {
      evidencePath = support(from, to);
      if (evidencePath) filledEvidenceCount += 1;
    }
    return evidencePath === (edge.evidencePath ?? null)
      ? edge
      : { ...edge, evidencePath };
  });

  return {
    graph:
      strippedEvidenceCount || filledEvidenceCount
        ? { ...graph, edges }
        : graph,
    strippedEvidenceCount,
    filledEvidenceCount,
  };
}

// ─── Deterministic Mermaid Compiler ──────────────────────────────────────────

export function escapeMermaidText(value: string): string {
  const escaped = normalizeDiagramText(value)
    .replace(/&/g, "&amp;")
    .replace(/#/g, "&#35;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/`/g, "&#96;")
    .replace(/\\/g, "&#92;")
    .replace(/\|/g, "&#124;")
    .replace(/\[/g, "&#91;")
    .replace(/\]/g, "&#93;")
    .replace(/\{/g, "&#123;")
    .replace(/\}/g, "&#125;")
    .replace(/\(/g, "&#40;")
    .replace(/\)/g, "&#41;")
    .trim();

  return escaped || "Unnamed";
}

const genericNodeTypes = new Set([
  "app",
  "application",
  "component",
  "directory",
  "folder",
  "library",
  "module",
  "package",
  "project",
  "repo",
  "repository",
  "service",
  "system",
  "utility",
]);

const MAX_NODE_FILE_HINT_LENGTH = 20;

function detailForNode(node: DiagramGraphNode): string | null {
  const type = node.type.trim();
  if (!type) return null;
  const normalizedType = type.toLowerCase();
  const normalizedLabel = node.label.trim().toLowerCase();
  if (
    genericNodeTypes.has(normalizedType) ||
    normalizedType === normalizedLabel ||
    normalizedType.includes(normalizedLabel) ||
    normalizedLabel.includes(normalizedType) ||
    type.split(/\s+/).length > 4
  ) {
    return null;
  }
  return escapeMermaidText(type);
}

function fileHintForNode(node: DiagramGraphNode): string | null {
  const filePath = node.path?.trim();
  if (!filePath || filePath.endsWith("/") || !filePath.includes(".")) {
    return null;
  }
  const fileName = filePath.split("/").pop()?.trim();
  if (!fileName || fileName.length > MAX_NODE_FILE_HINT_LENGTH) {
    return null;
  }
  return `[${escapeMermaidText(fileName)}]`;
}

function labelForNode(node: DiagramGraphNode): string {
  const primaryLabel = escapeMermaidText(node.label);
  const secondaryDetail = detailForNode(node);
  const fileHint = fileHintForNode(node);
  return [primaryLabel, fileHint ?? secondaryDetail]
    .filter(Boolean)
    .join("<br/>");
}

function mermaidNodeId(nodeId: string): string {
  return `node_${nodeId}`;
}

function mermaidGroupId(groupId: string): string {
  return `group_${groupId}`;
}

function renderNode(node: DiagramGraphNode): string {
  const label = labelForNode(node);
  const shape = node.shape ?? "box";
  const nodeId = mermaidNodeId(node.id);

  switch (shape) {
    case "database":
      return `${nodeId}[("${label}")]`;
    case "circle":
      return `${nodeId}(("${label}"))`;
    case "hexagon":
      return `${nodeId}{{"${label}"}}`;
    case "queue":
    case "document":
    case "box":
    default:
      return `${nodeId}["${label}"]`;
  }
}

function renderEdge(edge: DiagramGraphEdge): string {
  const connector = edge.style === "dashed" ? "-.->" : "-->";
  const from = mermaidNodeId(edge.from);
  const to = mermaidNodeId(edge.to);
  if (!edge.label) {
    return `${from} ${connector} ${to}`;
  }
  return `${from} ${connector}|"${escapeMermaidText(edge.label)}"| ${to}`;
}

export function toneClassForNode(node: DiagramGraphNode): string {
  return getRoleForNode(node).mermaidClass;
}

export function buildLocalClickHref(filePath: string): string {
  const encoded = filePath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  return `#local-file/${encoded}`;
}

export function compileDiagramGraph(graph: DiagramGraph): string {
  const lines: string[] = ["flowchart TD"];
  const groupedNodeIds = new Set<string>();
  const classAssignments = new Map<string, string[]>();

  const pushNode = (node: DiagramGraphNode, indent = "") => {
    lines.push(`${indent}${renderNode(node)}`);
    const className = toneClassForNode(node);
    classAssignments.set(className, [
      ...(classAssignments.get(className) ?? []),
      node.id,
    ]);
  };

  for (const group of graph.groups) {
    const members = graph.nodes.filter((n) => n.groupId === group.id);
    if (!members.length) continue;
    lines.push("");
    lines.push(
      `subgraph ${mermaidGroupId(group.id)}["${escapeMermaidText(group.label)}"]`,
    );
    for (const node of members) {
      pushNode(node, "  ");
      groupedNodeIds.add(node.id);
    }
    lines.push("end");
  }

  const ungroupedNodes = graph.nodes.filter(
    (node) => !groupedNodeIds.has(node.id),
  );
  if (ungroupedNodes.length) {
    lines.push("");
    for (const node of ungroupedNodes) {
      pushNode(node);
    }
  }

  if (graph.edges.length) {
    lines.push("");
    for (const edge of graph.edges) {
      lines.push(renderEdge(edge));
    }
  }

  const nodesWithPaths = graph.nodes.filter((node) => node.path);
  if (nodesWithPaths.length) {
    lines.push("");
    for (const node of nodesWithPaths) {
      lines.push(
        `click ${mermaidNodeId(node.id)} "${buildLocalClickHref(node.path!)}"`,
      );
    }
  }

  lines.push("");
  for (const roleId of NODE_ROLE_ORDER) {
    const role = NODE_ROLES[roleId];
    lines.push(
      `classDef ${role.mermaidClass} fill:${role.fill},stroke:${role.stroke},stroke-width:1.75px,color:${role.color}`,
    );
  }

  for (const [className, nodeIds] of classAssignments) {
    if (!nodeIds.length) continue;
    lines.push(`class ${nodeIds.map(mermaidNodeId).join(",")} ${className}`);
  }

  return lines.join("\n").trim();
}
