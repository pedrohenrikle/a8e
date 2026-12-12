import DOMPurify from "dompurify";
import type { Mermaid, MermaidConfig } from "mermaid";
import {
  decodeLocalClickHref,
  enforceSafeLocalMermaidLinks,
  sanitizeMermaidSourceForRender,
} from "../lib/mermaid-renderer";
import {
  BUNDLED_LAYOUT,
  bundledLength,
  edgeEndpoints,
  fileFromLocalPath,
  groupIdFromElementId,
  mermaidNodeLabels,
  nodeIdFromElementId,
  pathCorners,
  polylinePath,
  roundLayout,
  shapeFromTag,
  splitNodeLines,
  toneFromClasses,
  type CarvedLayout,
  type Point,
} from "./carved-layout";

const STAGE_WIDTH = 32768;

const SANITIZE_OPTIONS = {
  USE_PROFILES: { html: true, svg: true, svgFilters: true },
  FORBID_TAGS: ["script"],
};

let mermaidLoad: Promise<Mermaid> | null = null;

function loadMermaid(): Promise<Mermaid> {
  mermaidLoad ??= import("mermaid").then(
    ({ default: mermaid }) => mermaid,
    (error: unknown) => {
      mermaidLoad = null;
      throw error;
    },
  );
  return mermaidLoad;
}

function buildLayoutMermaidConfig(mergeEdges: boolean): MermaidConfig {
  return {
    startOnLoad: false,
    suppressErrorRendering: true,
    securityLevel: "antiscript",
    maxTextSize: 250_000,
    maxEdges: 1000,
    secure: ["securityLevel", "startOnLoad", "maxTextSize"],
    theme: "base",
    htmlLabels: false,
    layout: "elk",
    elk: {
      mergeEdges,
      nodePlacementStrategy: "BRANDES_KOEPF",
    },
    look: "classic",
    flowchart: {
      wrappingWidth: 200,
      curve: "linear",
      nodeSpacing: 50,
      rankSpacing: 50,
      padding: 15,
    },
  };
}

export function extractLayout(
  svg: SVGSVGElement,
  options: { source?: string } = {},
): CarvedLayout {
  const toDiagram = svg.getScreenCTM()?.inverse();
  if (!toDiagram) throw new Error("Diagram SVG is not laid out yet.");
  const sourceLabels = options.source
    ? mermaidNodeLabels(options.source)
    : new Map<string, string[]>();

  const box = (element: Element) => {
    const rect = element.getBoundingClientRect();
    const a = new DOMPoint(rect.left, rect.top).matrixTransform(toDiagram);
    const b = new DOMPoint(rect.right, rect.bottom).matrixTransform(toDiagram);
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  };

  const lines = (element: Element): string[] => {
    const rows = [...element.querySelectorAll("tspan.text-outer-tspan")];
    const source = rows.length ? rows : [...element.querySelectorAll("text")];
    return source
      .map((row) => (row.textContent ?? "").replace(/\s+/g, " ").trim())
      .filter(Boolean);
  };

  const groups: CarvedLayout["groups"] = [
    ...svg.querySelectorAll("g.cluster"),
  ].map((group) => ({
    id: groupIdFromElementId(group.id),
    label: lines(group.querySelector(".cluster-label") ?? group).join(" "),
    ...box(group.querySelector(":scope > rect") ?? group),
  }));

  const nodes: CarvedLayout["nodes"] = [...svg.querySelectorAll("g.node")].map(
    (node) => {
      const id = nodeIdFromElementId(node.id);
      const shape = node.querySelector(
        ":scope > rect, :scope > circle, :scope > polygon, :scope > path, :scope > g > path",
      );
      const link = node.closest("a");
      const rawHref =
        link?.getAttribute("href") ?? link?.getAttribute("xlink:href") ?? null;
      const localPath =
        link?.getAttribute("data-local-path") ?? decodeLocalClickHref(rawHref);
      const { title, detail, file } = splitNodeLines(
        sourceLabels.get(id) ?? lines(node),
      );
      return {
        id,
        title,
        detail,
        file: file ?? fileFromLocalPath(localPath),
        localPath,
        tone: toneFromClasses(node.classList),
        shape: shapeFromTag(shape?.tagName),
        ...box(shape ?? node),
      };
    },
  );

  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges: CarvedLayout["edges"] = [];
  for (const path of svg.querySelectorAll<SVGPathElement>(
    "path.flowchart-link",
  )) {
    const id = path.getAttribute("data-id") || path.id;
    const ends = edgeEndpoints(id, nodeIds);
    if (!ends) continue;
    const toRoot = toDiagram.multiply(path.getScreenCTM() ?? new DOMMatrix());
    const points = pathCorners(path.getAttribute("d") ?? "").map(
      ([x, y]): Point => {
        const p = new DOMPoint(x, y).matrixTransform(toRoot);
        return [p.x, p.y];
      },
    );
    if (points.length < 2) continue;
    const classes = path.getAttribute("class") ?? "";
    edges.push({
      id,
      ...ends,
      d: polylinePath(points),
      dashed: /dotted|dashed/.test(classes),
    });
  }

  const labels: CarvedLayout["labels"] = [];
  for (const label of svg.querySelectorAll("g.edgeLabel")) {
    const text = lines(label).join(" ");
    const id = label.querySelector("[data-id]")?.getAttribute("data-id");
    if (!text || !id) continue;
    labels.push({ id, text, ...box(label) });
  }

  const viewBox = svg.viewBox.baseVal;
  return roundLayout({
    viewBox: {
      x: viewBox.x,
      y: viewBox.y,
      w: viewBox.width,
      h: viewBox.height,
    },
    groups,
    nodes,
    edges,
    labels,
  });
}

function createStage(): HTMLDivElement {
  const stage = document.createElement("div");
  stage.setAttribute("aria-hidden", "true");
  stage.style.cssText =
    "all:initial;position:fixed;left:0;top:0;height:0;overflow:hidden;" +
    `width:${STAGE_WIDTH}px;visibility:hidden;pointer-events:none;z-index:-1`;
  document.body.append(stage);
  return stage;
}

export async function computeCarvedLayout(
  chart: string,
  options: {
    mergeEdges?: boolean;
    autoBundle?: boolean;
    cancelled?: () => boolean;
  } = {},
): Promise<CarvedLayout | null> {
  const { mergeEdges = false, autoBundle = true, cancelled = () => false } =
    options;
  const mermaid = await loadMermaid();
  if (cancelled()) return null;

  const source = sanitizeMermaidSourceForRender(chart);
  const stage = createStage();
  try {
    const runRender = async (merge: boolean): Promise<CarvedLayout> => {
      mermaid.initialize(buildLayoutMermaidConfig(merge));
      const id = `a8e_carved_${Math.random().toString(36).slice(2, 10)}`;
      const { svg } = await mermaid.render(id, source, stage);
      const holder = document.createElement("div");
      stage.append(holder);
      try {
        holder.innerHTML = DOMPurify.sanitize(svg, SANITIZE_OPTIONS);
        enforceSafeLocalMermaidLinks(holder);
        const svgEl = holder.querySelector("svg");
        if (!(svgEl instanceof SVGSVGElement)) {
          throw new Error("Mermaid returned no SVG.");
        }
        const layout = extractLayout(svgEl, { source });
        if (!layout.nodes.length) {
          throw new Error("Layout extraction found no diagram nodes.");
        }
        return layout;
      } finally {
        holder.remove();
      }
    };

    let layout = await runRender(mergeEdges);
    if (autoBundle && !mergeEdges && bundledLength(layout) > BUNDLED_LAYOUT) {
      if (cancelled()) return null;
      layout = await runRender(true);
    }
    return layout;
  } finally {
    stage.remove();
  }
}
