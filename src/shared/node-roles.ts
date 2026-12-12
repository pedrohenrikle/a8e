import type { DiagramGraphNode } from "./types";

export type NodeRoleId =
  | "entry_ui"
  | "api_pipeline"
  | "core_logic"
  | "storage"
  | "worker_async"
  | "shared_util";

export interface NodeRoleSpec {
  id: NodeRoleId;
  label: string;
  shortLabel: string;
  mermaidClass: string;
  /** Swatch color for UI legend & badges */
  swatch: string;
  /** Mermaid fill / stroke / text */
  fill: string;
  stroke: string;
  color: string;
}

export const NODE_ROLES: Record<NodeRoleId, NodeRoleSpec> = {
  entry_ui: {
    id: "entry_ui",
    label: "Entry / UI",
    shortLabel: "UI / Entry",
    mermaidClass: "roleEntryUi",
    swatch: "#3b82f6",
    fill: "#dbeafe",
    stroke: "#2563eb",
    color: "#1e3a8a",
  },
  api_pipeline: {
    id: "api_pipeline",
    label: "API / Pipeline",
    shortLabel: "API / Router",
    mermaidClass: "roleApiPipeline",
    swatch: "#7c3aed",
    fill: "#ede9fe",
    stroke: "#7c3aed",
    color: "#3b0764",
  },
  core_logic: {
    id: "core_logic",
    label: "Core Logic",
    shortLabel: "Core",
    mermaidClass: "roleCoreLogic",
    swatch: "#0d9488",
    fill: "#ccfbf1",
    stroke: "#0f766e",
    color: "#134e4a",
  },
  storage: {
    id: "storage",
    label: "Storage / State",
    shortLabel: "Storage",
    mermaidClass: "roleStorage",
    swatch: "#d97706",
    fill: "#fef3c7",
    stroke: "#d97706",
    color: "#78350f",
  },
  worker_async: {
    id: "worker_async",
    label: "Worker / Stream",
    shortLabel: "Worker",
    mermaidClass: "roleWorkerAsync",
    swatch: "#e11d48",
    fill: "#ffe4e6",
    stroke: "#e11d48",
    color: "#881337",
  },
  shared_util: {
    id: "shared_util",
    label: "Shared / Config",
    shortLabel: "Shared",
    mermaidClass: "roleSharedUtil",
    swatch: "#16a34a",
    fill: "#dcfce7",
    stroke: "#16a34a",
    color: "#14532d",
  },
};

export const NODE_ROLE_ORDER: readonly NodeRoleId[] = [
  "entry_ui",
  "api_pipeline",
  "core_logic",
  "storage",
  "worker_async",
  "shared_util",
];

/**
 * Classify a diagram node into a consistent semantic role based on its shape,
 * path, label, and type so every diagram uses a predictable color-by-type map.
 */
export function classifyNodeRole(
  node: Pick<DiagramGraphNode, "label" | "type" | "path" | "shape">,
): NodeRoleId {
  const pathLower = (node.path ?? "").toLowerCase();
  const textLower = `${node.label} ${node.type} ${pathLower}`.toLowerCase();

  // 1. Explicit database / storage / cache / state
  if (
    node.shape === "database" ||
    /(?:^|[/._-])(?:store|storage|db|database|redis|upstash|postgres|sqlite|r2|s3|cache|prisma|drizzle|mongo|kv|state|index-?store|catalog)(?:$|[/._-])|\.(?:sql|psql|plsql|ddl|dml)$/.test(
      pathLower,
    ) ||
    /\b(?:database|storage|cache|redis|sqlite|postgres|store|sql|schema)\b/.test(textLower)
  ) {
    return "storage";
  }

  // 2. Workers, queues, streams, schedulers, background jobs, shell scripts
  if (
    node.shape === "queue" ||
    /(?:^|[/._-])(?:worker|workers|queue|job|jobs|cron|scheduler|broker|bus|sse|stream|realtime|presence|webhook)(?:$|[/._-])|\.(?:sh|bash|zsh|ksh|fish)$/.test(
      pathLower,
    ) ||
    /\b(?:worker|queue|scheduler|stream|sse|webhook|background|shell)\b/.test(
      textLower,
    )
  ) {
    return "worker_async";
  }

  // 3. API endpoints, routers, orchestrators, pipelines, gateways, servers, infrastructure
  if (
    node.shape === "hexagon" ||
    /(?:^|\/)(?:api|routes?|router|controllers?|handlers?|middleware|proxy|gateway|infra|terraform|modules)\//.test(
      pathLower,
    ) ||
    /(?:^|[/._-])(?:route|router|server|app-server|orchestrator|pipeline|planner|gateway|proxy|controller|handler|dispatcher|endpoint|mcp)(?:$|[/._-])|\.(?:tf|tfvars|hcl)$/.test(
      pathLower,
    )
  ) {
    return "api_pipeline";
  }

  // 4. Shared types, schemas, configs, utilities, styles, helpers, readouts
  if (
    /(?:^|\/)(?:shared|types?|utils?|lib|helpers?|config|constants?|schemas?|styles?)\//.test(
      pathLower,
    ) ||
    /(?:^|[/._-])(?:types?|schema|config|constants?|utils?|helpers?|format|styles?|css|readout|export|markdown|security|guard|policy|limits?|flags?)(?:$|[/._-])/.test(
      pathLower,
    ) ||
    /\.(?:css|scss|less|json|toml|ya?ml)$/.test(pathLower)
  ) {
    return "shared_util";
  }

  // 5. Frontend UI, components, pages, views, hooks, CLI / main entry points
  if (
    node.shape === "circle" ||
    /(?:^|\/)(?:client|components?|pages?|views?|screens?|ui|hooks?|frontend)\//.test(
      pathLower,
    ) ||
    /\.(?:tsx|jsx|vue|svelte)$/.test(pathLower) ||
    /(?:^|[/._-])(?:main|cli|index|app|page|client|canvas|drawer|modal|dialog|toolbar|header|footer)(?:$|[/._-])/.test(
      pathLower,
    )
  ) {
    return "entry_ui";
  }

  // 6. Core domain services, analyzers, compilers, engines
  return "core_logic";
}

export function getRoleForNode(
  node: Pick<DiagramGraphNode, "label" | "type" | "path" | "shape">,
): NodeRoleSpec {
  return NODE_ROLES[classifyNodeRole(node)];
}
