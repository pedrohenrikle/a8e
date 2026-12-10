export interface CarvedBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type CarvedTone =
  | "toneBlue"
  | "toneAmber"
  | "toneMint"
  | "toneRose"
  | "toneIndigo"
  | "toneTeal"
  | "toneNeutral";

export type CarvedShape = "rect" | "circle" | "database" | "hexagon";

export interface CarvedGroup extends CarvedBox {
  id: string;
  label: string;
}

export interface CarvedNode extends CarvedBox {
  id: string;
  title: string;
  detail: string | null;
  file: string | null;
  localPath: string | null;
  tone: CarvedTone;
  shape: CarvedShape;
}

export interface CarvedEdge {
  id: string;
  from: string;
  to: string;
  d: string;
  dashed?: boolean;
}

export interface CarvedLabel extends CarvedBox {
  id: string;
  text: string;
}

export interface CarvedLayout {
  viewBox: CarvedBox;
  groups: CarvedGroup[];
  nodes: CarvedNode[];
  edges: CarvedEdge[];
  labels: CarvedLabel[];
}

export type Point = [number, number];
export type Segment = { a: Point; b: Point };

const TONES = new Set<CarvedTone>([
  "toneBlue",
  "toneAmber",
  "toneMint",
  "toneRose",
  "toneIndigo",
  "toneTeal",
  "toneNeutral",
]);

export function toneFromClasses(classes: Iterable<string>): CarvedTone {
  for (const name of classes) {
    if (TONES.has(name as CarvedTone)) return name as CarvedTone;
  }
  return "toneNeutral";
}

export function shapeFromTag(tagName: string | undefined): CarvedShape {
  switch (tagName?.toLowerCase()) {
    case "circle":
      return "circle";
    case "path":
      return "database";
    case "polygon":
      return "hexagon";
    default:
      return "rect";
  }
}

export function nodeIdFromElementId(elementId: string): string {
  return elementId.replace(/^.*flowchart-(.*)-\d+$/, "$1");
}

export function groupIdFromElementId(elementId: string): string {
  const index = elementId.indexOf("group_");
  return index >= 0 ? elementId.slice(index) : elementId;
}

export function edgeEndpoints(
  edgeId: string,
  nodeIds: ReadonlySet<string>,
): { from: string; to: string } | null {
  const body = edgeId.replace(/^L_/, "").replace(/_\d+$/, "");
  for (let i = body.indexOf("_"); i > 0; i = body.indexOf("_", i + 1)) {
    const from = body.slice(0, i);
    const to = body.slice(i + 1);
    if (nodeIds.has(from) && nodeIds.has(to)) return { from, to };
  }
  return null;
}

export function fileFromLocalPath(localPath: string | null | undefined): string | null {
  if (!localPath) return null;
  const trimmed = localPath.trim().replace(/\\/g, "/");
  if (!trimmed) return null;
  const isDir = trimmed.endsWith("/");
  const clean = isDir ? trimmed.slice(0, -1) : trimmed;
  const base = clean.split("/").filter(Boolean).pop();
  if (!base) return null;
  return isDir ? `${base}/` : base;
}

const ENTITY: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeLabelText(text: string): string {
  return text
    .replace(
      /[&#]#?(\d+);|[&#]([a-z]+);/g,
      (whole, code: string | undefined, name: string | undefined) =>
        code !== undefined
          ? String.fromCodePoint(Number(code))
          : (ENTITY[name!] ?? whole),
    )
    .trim();
}

export function mermaidNodeLabels(source: string): Map<string, string[]> {
  const labels = new Map<string, string[]>();
  const pattern =
    /^\s*([A-Za-z][\w-]*)\s*(?:\[\(|\(\(|\{\{|\[\[|\[\/|\[|\(|>)"(.*)"(?:\)\]|\)\)|\}\}|\]\]|\/\]|\]|\))\s*$/;
  for (const line of source.split("\n")) {
    const match = pattern.exec(line);
    if (!match) continue;
    labels.set(
      match[1]!,
      match[2]!
        .split(/<br\s*\/?>/i)
        .map(decodeLabelText)
        .filter(Boolean),
    );
  }
  return labels;
}

const FILE_LINE = /^\[(.+)\]$/;

export function splitNodeLines(lines: readonly string[]): {
  title: string;
  detail: string | null;
  file: string | null;
} {
  const clean = lines.map((line) => line.trim()).filter(Boolean);
  let file: string | null = null;
  const last = clean[clean.length - 1];
  const fileMatch = last ? FILE_LINE.exec(last) : null;
  if (fileMatch) {
    file = fileMatch[1]!.trim();
    clean.pop();
  }
  const [title = "", ...rest] = clean;
  return { title, detail: rest.length ? rest.join(" ") : null, file };
}

const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
const MAX_PARSED_CORNERS = 4096;
const parsedCorners = new Map<string, readonly Point[]>();

export function pathCorners(d: string): Point[] {
  let corners = parsedCorners.get(d);
  if (!corners) {
    corners = parseCorners(d);
    if (parsedCorners.size >= MAX_PARSED_CORNERS) parsedCorners.clear();
    parsedCorners.set(d, corners);
  }
  return corners.map(([x, y]): Point => [x, y]);
}

function parseCorners(d: string): Point[] {
  const out: Point[] = [];
  const commands = d.match(/[MLHVQCSTAZ][^MLHVQCSTAZ]*/gi) ?? [];
  let current: Point = [0, 0];
  for (const command of commands) {
    const type = command[0]!.toUpperCase();
    const n = (command.slice(1).match(NUMBER) ?? []).map(Number);
    let next: Point | null = null;
    switch (type) {
      case "M":
      case "L":
      case "T":
        for (let i = 0; i + 1 < n.length; i += 2) {
          next = [n[i]!, n[i + 1]!];
          out.push(next);
        }
        break;
      case "H":
        if (n.length) {
          next = [n[n.length - 1]!, current[1]];
          out.push(next);
        }
        break;
      case "V":
        if (n.length) {
          next = [current[0], n[n.length - 1]!];
          out.push(next);
        }
        break;
      case "Q":
        for (let i = 0; i + 3 < n.length; i += 4) {
          out.push([n[i]!, n[i + 1]!]);
          next = [n[i + 2]!, n[i + 3]!];
        }
        break;
      case "C":
      case "S": {
        const step = type === "C" ? 6 : 4;
        for (let i = 0; i + step - 1 < n.length; i += step) {
          next = [n[i + step - 2]!, n[i + step - 1]!];
          out.push(next);
        }
        break;
      }
      case "A":
        for (let i = 0; i + 6 < n.length; i += 7) {
          next = [n[i + 5]!, n[i + 6]!];
          out.push(next);
        }
        break;
    }
    if (next) current = next;
  }
  return simplifyPolyline(out);
}

function simplifyPolyline(points: readonly Point[]): Point[] {
  const unique: Point[] = [];
  for (const point of points) {
    const last = unique[unique.length - 1];
    if (
      last &&
      Math.abs(point[0] - last[0]) < 0.5 &&
      Math.abs(point[1] - last[1]) < 0.5
    ) {
      continue;
    }
    unique.push(point);
  }
  if (unique.length < 3) return unique;
  const result: Point[] = [unique[0]!];
  for (let i = 1; i < unique.length - 1; i++) {
    const a = result[result.length - 1]!;
    const b = unique[i]!;
    const c = unique[i + 1]!;
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    const span = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
    if (Math.abs(cross) / span > 0.5) result.push(b);
  }
  result.push(unique[unique.length - 1]!);
  return result;
}

const round = (value: number) => Math.round(value * 10) / 10;

export function polylinePath(points: readonly Point[]): string {
  return points
    .map(([x, y], i) => `${i ? "L" : "M"}${round(x)},${round(y)}`)
    .join("");
}

export function roundLayout(layout: CarvedLayout): CarvedLayout {
  const box = <T extends CarvedBox>(item: T): T => ({
    ...item,
    x: round(item.x),
    y: round(item.y),
    w: round(item.w),
    h: round(item.h),
  });
  return {
    viewBox: box(layout.viewBox),
    groups: layout.groups.map(box),
    nodes: layout.nodes.map(box),
    edges: layout.edges.map((edge) => ({
      ...edge,
      d: polylinePath(pathCorners(edge.d)),
    })),
    labels: layout.labels.map(box),
  };
}

export function segmentsOf(d: string, min = 1): Segment[] {
  const points = pathCorners(d);
  const out: Segment[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) > min) out.push({ a, b });
  }
  return out;
}

export const vertical = ({ a, b }: Segment) => Math.abs(a[0] - b[0]) < 0.5;
export const horizontal = ({ a, b }: Segment) => Math.abs(a[1] - b[1]) < 0.5;

const BUNDLE_GAP = 20;
const BUNDLE_MIN_RUN = 60;

export function bundledLength(
  layout: CarvedLayout,
  gapLimit = BUNDLE_GAP,
): number {
  const runs = layout.edges.flatMap((edge) =>
    segmentsOf(edge.d).map((segment) => ({ edge: edge.id, ...segment })),
  );
  let total = 0;
  for (let i = 0; i < runs.length; i++) {
    for (let j = i + 1; j < runs.length; j++) {
      const p = runs[i]!;
      const q = runs[j]!;
      if (p.edge === q.edge) continue;
      const axis = vertical(p) && vertical(q) ? 1 : 0;
      if (axis === 0 && !(horizontal(p) && horizontal(q))) continue;
      const gap = Math.abs(p.a[1 - axis]! - q.a[1 - axis]!);
      if (gap < 0.5 || gap > gapLimit) continue;
      const overlap =
        Math.min(
          Math.max(p.a[axis], p.b[axis]),
          Math.max(q.a[axis], q.b[axis]),
        ) -
        Math.max(
          Math.min(p.a[axis], p.b[axis]),
          Math.min(q.a[axis], q.b[axis]),
        );
      if (overlap > BUNDLE_MIN_RUN) total += overlap;
    }
  }
  return total;
}

export const BUNDLED_LAYOUT = 2000;
