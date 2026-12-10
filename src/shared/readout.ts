import {
  normalizeDiagramText,
  type DiagramGraph,
  type DiagramReadout,
  type ReadoutComponent,
  type ReadoutEntryPoint,
  type ReadoutGroup,
} from "./types";

const UNGROUPED_LABEL = "Other components";
const ENTRY_POINT_COUNT = 5;

function cleanText(value: string | null | undefined): string | null {
  const text = value ? normalizeDiagramText(value) : "";
  return text || null;
}

export function buildDiagramReadout(
  graph: DiagramGraph,
  explanation: string,
): DiagramReadout {
  const labels = new Map<string, string>();
  const toComponent = (
    node: DiagramGraph["nodes"][number],
  ): ReadoutComponent => {
    const label = cleanText(node.label) ?? node.id;
    labels.set(node.id, label);
    return {
      id: node.id,
      label,
      type: cleanText(node.type) ?? "component",
      description: cleanText(node.description),
      path: cleanText(node.path),
      shape: node.shape ?? "box",
    };
  };

  const knownGroupIds = new Set(graph.groups.map((group) => group.id));
  const groups: ReadoutGroup[] = graph.groups.map((group) => ({
    id: group.id,
    label: cleanText(group.label) ?? group.id,
    description: cleanText(group.description),
    components: graph.nodes
      .filter((node) => node.groupId === group.id)
      .map(toComponent),
  }));

  const ungrouped = graph.nodes
    .filter((node) => !node.groupId || !knownGroupIds.has(node.groupId))
    .map(toComponent);

  if (ungrouped.length) {
    groups.push({
      id: null,
      label: UNGROUPED_LABEL,
      description: null,
      components: ungrouped,
    });
  }

  const connections = graph.edges.flatMap((edge) => {
    const from = labels.get(edge.from);
    const to = labels.get(edge.to);
    if (!from || !to) return [];
    return [
      {
        from,
        to,
        fromId: edge.from,
        toId: edge.to,
        label: cleanText(edge.label),
        description: cleanText(edge.description),
        dashed: edge.style === "dashed",
        evidencePath: edge.evidencePath ?? null,
      },
    ];
  });

  const weight = new Map<string, number>();
  for (const edge of graph.edges) {
    weight.set(edge.from, (weight.get(edge.from) ?? 0) + 1.2);
    weight.set(edge.to, (weight.get(edge.to) ?? 0) + 1);
  }

  const seenPaths = new Set<string>();
  const entryPoints: ReadoutEntryPoint[] = groups
    .flatMap((group) => group.components)
    .filter((comp): comp is ReadoutComponent & { path: string } =>
      Boolean(comp.path),
    )
    .map((component, order) => ({ component, order }))
    .sort(
      (a, b) =>
        (weight.get(b.component.id) ?? 0) - (weight.get(a.component.id) ?? 0) ||
        a.order - b.order,
    )
    .filter(({ component }) => {
      if (seenPaths.has(component.path)) return false;
      seenPaths.add(component.path);
      return (weight.get(component.id) ?? 0) > 0;
    })
    .slice(0, ENTRY_POINT_COUNT)
    .map(({ component }) => ({
      id: component.id,
      label: component.label,
      path: component.path,
    }));

  return {
    explanation: explanation.trim(),
    entryPoints,
    groups: groups.filter((group) => group.components.length > 0),
    connections,
    componentCount: labels.size,
  };
}

function fence(content: string): string {
  const longest = Math.max(
    2,
    ...Array.from(content.matchAll(/`+/g), (match) => match[0].length),
  );
  return "`".repeat(longest + 1);
}

function inline(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function buildArchitectureMarkdown(params: {
  projectName: string;
  mermaid: string;
  readout: DiagramReadout;
}): string {
  const { projectName, mermaid, readout } = params;
  const day = new Date().toISOString().slice(0, 10);
  const lines: string[] = [
    `# ${inline(projectName)} — Architecture`,
    "",
    `> Generated 100% locally and offline by **a8e** on ${day} from the local file tree, README, and static import/reference graph.`,
    "",
  ];

  if (readout.explanation) {
    const overview = readout.explanation
      .trim()
      .replace(
        /^(#{1,6})\s+/gm,
        (_, level: string) => `${"#".repeat(Math.min(6, level.length + 2))} `,
      );
    lines.push("## Overview", "", overview, "");
  }

  if (readout.entryPoints.length) {
    lines.push(
      `Main entry points: ${readout.entryPoints
        .map((entry) => `\`${entry.path}\` (${inline(entry.label)})`)
        .join(", ")}`,
      "",
    );
  }

  const mermaidFence = fence(mermaid);
  lines.push(
    "## Diagram (Mermaid)",
    "",
    `${mermaidFence}mermaid`,
    mermaid.trim(),
    mermaidFence,
    "",
  );

  if (readout.groups.length) {
    lines.push("## Components", "");
    for (const group of readout.groups) {
      lines.push(`### ${inline(group.label)}`, "");
      if (group.description) lines.push(inline(group.description), "");
      for (const component of group.components) {
        const details = [
          component.type !== "component" ? inline(component.type) : null,
          component.description ? inline(component.description) : null,
          component.path ? `\`${component.path.replace(/`/g, "")}\`` : "External",
        ].filter(Boolean);
        lines.push(
          `- **${inline(component.label)}**${details.length ? `: ${details.join(" · ")}` : ""}`,
        );
      }
      lines.push("");
    }
  }

  if (readout.connections.length) {
    lines.push("## Connections", "");
    for (const conn of readout.connections) {
      const what = [conn.label, conn.description]
        .filter((v): v is string => Boolean(v))
        .map(inline)
        .join(" · ");
      const evidence = conn.evidencePath
        ? ` (evidence: \`${conn.evidencePath.replaceAll("`", "")}\`)`
        : "";
      const arrow = conn.dashed ? "-.->" : "→";
      lines.push(
        `- ${inline(conn.from)} ${arrow} ${inline(conn.to)}${what ? `: ${what}` : ""}${evidence}`,
      );
    }
    lines.push("");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}
