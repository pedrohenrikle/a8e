import {
  carveChannels,
  carveKeys,
  carveLayout,
  LABEL_H,
  LABEL_PAD,
  roundedPath,
  type CarvedGeometry,
  type Measure,
  type Rect,
} from "./carved-geometry";
import {
  horizontal,
  pathCorners,
  segmentsOf,
  vertical,
  type CarvedLayout,
  type Point,
  type Segment,
} from "./carved-layout";

export const CANVAS_PAD = 24;
export const VIEWER_TEXT = 1.08;

const CARVE_SCALES = [0.85, 0.72, 0.62];
const FILE_PAD = 38;
const FOLDED_FILE_PAD = 26;
const LABEL_END_ROOM = 12;
const LABEL_STEP = 6;
const LABEL_REACH = 72;
const LABEL_TRUNK_REACH = 18;
const SPREAD_ROUNDS = 12;
const ROW_SLACK = 12;
const KEY_SIDES = 24;
const FILE_ICON = 14;
const FILE_LINE = 13;
const POCKET_PAD = 14;
const NEIGHBOUR_ROOM = 12;
const FILE_ROOM_GAP = 14;
const GROUP_GAP = 8;
const NAME_CLEARANCE = 6;
const NAME_INSET = 10;
const NAME_REACH = 220;

const crosses = (segment: Segment, box: Rect) => {
  const x0 = Math.min(segment.a[0], segment.b[0]);
  const x1 = Math.max(segment.a[0], segment.b[0]);
  const y0 = Math.min(segment.a[1], segment.b[1]);
  const y1 = Math.max(segment.a[1], segment.b[1]);
  return x1 > box.x && x0 < box.x + box.w && y1 > box.y && y0 < box.y + box.h;
};

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const overlapsWithin = (a: Rect, b: Rect, margin = 2) =>
  !(
    a.x + a.w < b.x - margin ||
    a.x > b.x + b.w + margin ||
    a.y + a.h < b.y - margin ||
    a.y > b.y + b.h + margin
  );

function runCrosses(run: Segment, box: Rect, inset = 1.5) {
  return crosses(run, {
    x: box.x + inset,
    y: box.y + inset,
    w: box.w - inset * 2,
    h: box.h - inset * 2,
  });
}

function onRun(run: Segment, [x, y]: Point, slack = 2.5) {
  const x0 = Math.min(run.a[0], run.b[0]) - slack;
  const x1 = Math.max(run.a[0], run.b[0]) + slack;
  const y0 = Math.min(run.a[1], run.b[1]) - slack;
  const y1 = Math.max(run.a[1], run.b[1]) + slack;
  return x >= x0 && x <= x1 && y >= y0 && y <= y1;
}

function sameLine(p: Segment, q: Segment) {
  if (vertical(p) && vertical(q)) return Math.abs(p.a[0] - q.a[0]) < 1.5;
  if (horizontal(p) && horizontal(q)) return Math.abs(p.a[1] - q.a[1]) < 1.5;
  return false;
}

export function clearGroupNames(geometry: CarvedGeometry): CarvedGeometry {
  const runs = geometry.grooves.flatMap((groove) => segmentsOf(groove.d));
  let moved = false;
  const pockets = geometry.pockets.map((pocket) => {
    const { labelBox } = pocket;
    const blocked = (x: number) => {
      const box = {
        x: x - NAME_CLEARANCE,
        y: labelBox.y,
        w: labelBox.w + NAME_CLEARANCE * 2,
        h: labelBox.h,
      };
      return (
        runs.some((run) => crosses(run, box)) ||
        geometry.labels.some((label) => overlaps(label, box)) ||
        geometry.pockets.some(
          (other) => other !== pocket && overlaps(other.labelBox, box),
        )
      );
    };
    if (!blocked(labelBox.x)) return pocket;
    const last = Math.min(
      pocket.x + pocket.w - NAME_INSET - labelBox.w,
      pocket.x + NAME_INSET + Math.max(NAME_REACH, labelBox.w),
    );
    for (let x = pocket.x + NAME_INSET; x <= last; x += 2) {
      if (blocked(x)) continue;
      moved = true;
      return { ...pocket, labelBox: { ...labelBox, x } };
    }
    return pocket;
  });
  return moved ? { ...geometry, pockets } : geometry;
}

function insertGap(
  layout: CarvedLayout,
  axis: 0 | 1,
  at: number,
  by: number,
): CarvedLayout {
  const move = (value: number) => (value >= at ? value + by : value);
  const pos = axis === 0 ? "x" : "y";
  const size = axis === 0 ? "w" : "h";
  const centred = <T extends Rect>(box: T): T =>
    box[pos] + box[size] / 2 >= at ? { ...box, [pos]: box[pos] + by } : box;
  return {
    ...layout,
    viewBox: { ...layout.viewBox, [size]: layout.viewBox[size] + by },
    nodes: layout.nodes.map(centred),
    labels: layout.labels.map(centred),
    groups: layout.groups.map((group) => {
      const start = move(group[pos]);
      const end = move(group[pos] + group[size]);
      return { ...group, [pos]: start, [size]: end - start };
    }),
    edges: layout.edges.map((edge) => ({
      ...edge,
      d: pathCorners(edge.d)
        .map((point, i) => {
          const [x, y] =
            axis === 0
              ? [move(point[0]), point[1]]
              : [point[0], move(point[1])];
          return `${i ? "L" : "M"}${x},${y}`;
        })
        .join(""),
    })),
  };
}

const FILE_BREAK = /(?<=[/_.\-])/;

function fileLines(
  file: string,
  room: number,
  measure: Measure,
): [string, string] | null {
  const parts = file.split(FILE_BREAK);
  let first = "";
  for (let i = 0; i < parts.length - 1; i++) {
    const next = first + parts[i];
    if (measure(next, "file") > room + 0.5) break;
    first = next;
  }
  if (!first) return null;
  const rest = file.slice(first.length);
  return measure(rest, "file") <= room + 0.5 ? [first, rest] : null;
}

function twoLineRoom(file: string, measure: Measure): number {
  const parts = file.split(FILE_BREAK);
  let best = Infinity;
  let first = "";
  for (let i = 0; i < parts.length - 1; i++) {
    first += parts[i];
    best = Math.min(
      best,
      Math.max(
        measure(first, "file"),
        measure(file.slice(first.length), "file"),
      ),
    );
  }
  return best;
}

function roomForFiles(
  layout: CarvedLayout,
  scale: number,
  measure: Measure,
  carved: Pick<CarvedGeometry, "tiles" | "pockets" | "grooves">,
): { at: number; by: number }[] {
  const lines = new Map<number, number>();
  const text = measure.size ?? 1;
  const sideways = new Set<string>();
  for (const groove of carved.grooves) {
    const points = pathCorners(groove.d);
    const level = (a?: Point, b?: Point) =>
      a && b && Math.abs(a[1] - b[1]) < 0.5 && Math.abs(a[0] - b[0]) > 0.5;
    if (level(points[points.length - 2], points[points.length - 1]))
      sideways.add(groove.to);
    if (level(points[0], points[1])) sideways.add(groove.from);
  }
  for (const [k, tile] of carved.tiles.entries()) {
    if (tile.round || !tile.file || sideways.has(tile.id)) continue;
    const icon = tile.localPath && !tile.wrap ? FILE_ICON * text : 0;
    const room = tile.w - KEY_SIDES * text - icon;
    const need = Math.min(
      measure(tile.file, "file"),
      twoLineRoom(tile.file, measure),
    );
    if (!(need < Infinity) || need <= room + 0.5) continue;
    const half = (need - room + 1) / 2;
    const node = layout.nodes[k]!;
    const level = carved.tiles.filter(
      (other) =>
        other !== tile &&
        other.y < tile.y + tile.h &&
        tile.y < other.y + other.h,
    );
    const around = carved.pockets
      .map((pocket, index) => ({ pocket, group: layout.groups[index]! }))
      .filter(({ pocket }) => pocket.members.includes(tile.id))
      .sort((a, b) => a.pocket.w - b.pocket.w)[0];
    const pad = POCKET_PAD * text;
    for (const side of [1, -1] as const) {
      const edge = side > 0 ? tile.x + tile.w : tile.x;
      const nodeEdge = side > 0 ? node.x + node.w : node.x;
      let freeRoom = Infinity;
      let at: number | null = null;
      for (const other of level) {
        const otherEdge = side > 0 ? other.x : other.x + other.w;
        const gap = (otherEdge - edge) * side;
        if (gap < 0 || gap >= freeRoom) continue;
        const otherNode = layout.nodes[carved.tiles.indexOf(other)]!;
        freeRoom = gap - FILE_ROOM_GAP * text;
        at =
          (nodeEdge + (side > 0 ? otherNode.x : otherNode.x + otherNode.w)) / 2;
      }
      if (around) {
        const wall =
          side > 0
            ? around.pocket.x + around.pocket.w - pad
            : around.pocket.x + pad;
        const gap = (wall - edge) * side;
        if (gap < freeRoom) {
          freeRoom = gap;
          const groupEdge =
            side > 0 ? around.group.x + around.group.w : around.group.x;
          at = (nodeEdge + groupEdge) / 2;
        }
      }
      if (at !== null && freeRoom < half) {
        const key = Math.round(at * 10) / 10;
        lines.set(
          key,
          Math.max(lines.get(key) ?? 0, (half - freeRoom) / scale),
        );
      }
    }
  }
  return [...lines].map(([at, by]) => ({ at, by }));
}

function gapBetween(
  a: Rect,
  b: Rect,
  pa: Rect,
  pb: Rect,
  scale: number,
): { axis: 0 | 1; at: number; by: number } | null {
  const options: { axis: 0 | 1; at: number; by: number }[] = [];
  for (const [first, second, carvedFirst, carvedSecond] of [
    [a, b, pa, pb],
    [b, a, pb, pa],
  ] as const) {
    if (first.x + first.w <= second.x) {
      options.push({
        axis: 0,
        at: (first.x + first.w + second.x) / 2,
        by:
          (carvedFirst.x + carvedFirst.w + GROUP_GAP + 2 - carvedSecond.x) /
          scale,
      });
    }
    if (first.y + first.h <= second.y) {
      options.push({
        axis: 1,
        at: (first.y + first.h + second.y) / 2,
        by:
          (carvedFirst.y + carvedFirst.h + GROUP_GAP + 2 - carvedSecond.y) /
          scale,
      });
    }
  }
  return (
    options.filter((option) => option.by > 0).sort((p, q) => p.by - q.by)[0] ??
    null
  );
}

function spreadGroups(
  layout: CarvedLayout,
  scale: number,
  measure: Measure,
): CarvedLayout {
  let current = layout;
  const nested = (outer: Rect, inner: Rect) =>
    inner.x >= outer.x - 1 &&
    inner.y >= outer.y - 1 &&
    inner.x + inner.w <= outer.x + outer.w + 1 &&
    inner.y + inner.h <= outer.y + outer.h + 1;
  for (let round = 0; round < SPREAD_ROUNDS; round++) {
    const carved = carveKeys(current, { scale, measure });
    const { pockets } = carved;
    let fix: { axis: 0 | 1; at: number; by: number } | null = null;
    for (let i = 0; i < pockets.length && !fix; i++) {
      for (let j = 0; j < pockets.length && !fix; j++) {
        if (i === j) continue;
        const a = current.groups[i]!;
        const b = current.groups[j]!;
        if (nested(a, b) || nested(b, a)) continue;
        const pa = pockets[i]!;
        const pb = pockets[j]!;
        const meets =
          pa.x < pb.x + pb.w + GROUP_GAP &&
          pb.x < pa.x + pa.w + GROUP_GAP &&
          pa.y < pb.y + pb.h + GROUP_GAP &&
          pb.y < pa.y + pa.h + GROUP_GAP;
        if (!meets) continue;
        fix = gapBetween(a, b, pa, pb, scale);
      }
    }
    if (!fix) {
      for (let i = 0; i < carved.pockets.length && !fix; i++) {
        const group = current.groups[i]!;
        const pocket = carved.pockets[i]!;
        for (let k = 0; k < carved.tiles.length && !fix; k++) {
          const tile = carved.tiles[k]!;
          if (pocket.members.includes(tile.id)) continue;
          const node = current.nodes[k]!;
          if (
            !(
              tile.x < pocket.x + pocket.w + GROUP_GAP &&
              pocket.x < tile.x + tile.w + GROUP_GAP &&
              tile.y < pocket.y + pocket.h + GROUP_GAP &&
              pocket.y < tile.y + tile.h + GROUP_GAP
            )
          ) {
            continue;
          }
          fix = gapBetween(group, node, pocket, tile, scale);
        }
      }
    }
    if (!fix) {
      const lines = roomForFiles(current, scale, measure, {
        ...carved,
        grooves: carveChannels(current, carved.tiles, scale),
      });
      if (!lines.length) return current;
      for (const line of lines.sort((a, b) => b.at - a.at)) {
        current = insertGap(current, 0, line.at, line.by);
      }
      continue;
    }
    if (!(fix.by > 0)) return current;
    current = insertGap(current, fix.axis, fix.at, fix.by);
  }
  return current;
}

function alignRows(geometry: CarvedGeometry): CarvedGeometry {
  const tiles = geometry.tiles.map((tile) => ({ ...tile }));
  const middle = (tile: Rect) => tile.y + tile.h / 2;
  const rows: (typeof tiles)[] = [];
  for (const tile of [...tiles].sort((a, b) => middle(a) - middle(b))) {
    if (tile.round) continue;
    const row = rows.find((each) =>
      each.some(
        (other) =>
          Math.abs(middle(other) - middle(tile)) <= ROW_SLACK &&
          (other.x + other.w <= tile.x || tile.x + tile.w <= other.x),
      ),
    );
    if (row) row.push(tile);
    else rows.push([tile]);
  }
  const moved = new Map<string, number>();
  for (const row of rows) {
    if (row.length < 2) continue;
    const counts = new Map<number, number>();
    for (const tile of row) {
      const top = Math.round(tile.y * 2) / 2;
      counts.set(top, (counts.get(top) ?? 0) + 1);
    }
    const [edge] = [...counts.entries()].sort(
      (a, b) => b[1] - a[1] || b[0] - a[0],
    )[0]!;
    for (const tile of row) {
      const dy = edge - tile.y;
      if (Math.abs(dy) < 0.25 || Math.abs(dy) > ROW_SLACK) continue;
      tile.y += dy;
      moved.set(tile.id, dy);
    }
  }
  if (!moved.size) return geometry;

  const byId = new Map(tiles.map((tile) => [tile.id, tile]));
  const grooves = geometry.grooves.map((groove) => {
    const into = moved.get(groove.to);
    const outOf = moved.get(groove.from);
    if (into === undefined && outOf === undefined) return groove;
    const points = pathCorners(groove.d);
    if (points.length < 2) return groove;
    let tip = groove.tip;
    if (into !== undefined) {
      const last = points.length - 1;
      const a = points[last - 1]!;
      const b = points[last]!;
      if (Math.abs(a[0] - b[0]) < 0.5) {
        points[last] = [b[0], b[1] + into];
      } else if (last >= 2 && Math.abs(points[last - 2]![0] - a[0]) < 0.5) {
        points[last - 1] = [a[0], a[1] + into];
        points[last] = [b[0], b[1] + into];
      }
      tip = { ...tip, y: points[last]![1] };
    }
    if (outOf !== undefined) {
      const a = points[0]!;
      const b = points[1]!;
      if (
        Math.abs(a[0] - b[0]) < 0.5 &&
        Math.abs(b[1] - a[1]) > Math.abs(outOf)
      ) {
        points[0] = [a[0], a[1] + outOf];
      }
    }
    return { ...groove, d: roundedPath(points), tip };
  });
  const labels = geometry.labels.map((label) => {
    for (const [id, dy] of moved) {
      const tile = byId.get(id)!;
      if (overlapsWithin(label, tile, 1)) return { ...label, y: label.y + dy };
    }
    return label;
  });
  const pockets = geometry.pockets.map((pocket) => {
    let { y, h } = pocket;
    for (const id of pocket.members) {
      const tile = byId.get(id);
      if (!tile || !moved.has(id)) continue;
      const bottom = Math.max(y + h, tile.y + tile.h + POCKET_PAD);
      y = Math.min(y, tile.y - POCKET_PAD - pocket.labelBox.h);
      h = bottom - y;
    }
    if (y === pocket.y && h === pocket.h) return pocket;
    const labelBox = {
      ...pocket.labelBox,
      y: pocket.labelBox.y + y - pocket.y,
    };
    return { ...pocket, y, h, labelBox };
  });
  const bounds = { ...geometry.bounds };
  for (const box of [...tiles, ...pockets, ...labels]) {
    bounds.y0 = Math.min(bounds.y0, box.y);
    bounds.y1 = Math.max(bounds.y1, box.y + box.h);
  }
  return { ...geometry, tiles, grooves, labels, pockets, bounds };
}

function wrapFiles(geometry: CarvedGeometry, measure: Measure): CarvedGeometry {
  const text = measure.size ?? 1;
  const fileLine = FILE_LINE * text;
  const gap = NEIGHBOUR_ROOM * text;
  const grown = new Map<string, number>();
  const tiles = geometry.tiles.map((tile) => ({ ...tile }));
  const others: Rect[] = [
    ...geometry.labels,
    ...geometry.pockets.map((pocket) => pocket.labelBox),
  ];
  const sideways = new Set<string>();
  for (const groove of geometry.grooves) {
    const points = pathCorners(groove.d);
    const level = (a?: Point, b?: Point) =>
      a && b && Math.abs(a[1] - b[1]) < 0.5 && Math.abs(a[0] - b[0]) > 0.5;
    if (level(points[points.length - 2], points[points.length - 1]))
      sideways.add(groove.to);
    if (level(points[0], points[1])) sideways.add(groove.from);
  }
  const free = (box: Rect, self: Rect) =>
    !tiles.some((other) => other !== self && overlapsWithin(box, other, gap)) &&
    !others.some((other) => overlapsWithin(box, other, 2)) &&
    geometry.pockets.every((pocket) => {
      const inside =
        self.x >= pocket.x - 0.5 &&
        self.x + self.w <= pocket.x + pocket.w + 0.5 &&
        self.y >= pocket.y - 0.5 &&
        self.y + self.h <= pocket.y + pocket.h + 0.5;
      const pad = POCKET_PAD * text;
      return inside
        ? box.x >= pocket.x + pad && box.x + box.w <= pocket.x + pocket.w - pad
        : !overlapsWithin(box, pocket, gap);
    });
  for (const tile of tiles) {
    if (tile.round || !tile.file) continue;
    const icon = tile.localPath && !tile.wrap ? FILE_ICON * text : 0;
    const room = tile.w - KEY_SIDES * text - icon;
    const need = measure(tile.file, "file");
    if (need <= room + 0.5) continue;
    const extra = need - room + 1;
    const wider = {
      x: tile.x - extra / 2,
      y: tile.y,
      w: tile.w + extra,
      h: tile.h,
    };
    if (!sideways.has(tile.id) && free(wider, tile)) {
      Object.assign(tile, { x: wider.x, w: wider.w });
      continue;
    }
    if (!fileLines(tile.file, room, measure)) {
      const short = twoLineRoom(tile.file, measure) - room + 1;
      if (!(short < Infinity) || sideways.has(tile.id)) continue;
      const roomier = {
        x: tile.x - short / 2,
        y: tile.y,
        w: tile.w + short,
        h: tile.h,
      };
      if (!free(roomier, tile)) continue;
      Object.assign(tile, { x: roomier.x, w: roomier.w });
    }
    const below = {
      x: tile.x,
      y: tile.y + tile.h,
      w: tile.w,
      h: fileLine + 4,
    };
    if (
      tiles.some(
        (other) => other !== tile && overlapsWithin(below, other, 0),
      ) ||
      others.some((other) => overlapsWithin(below, other, 0))
    ) {
      continue;
    }
    grown.set(tile.id, tile.y + tile.h);
    tile.h += fileLine;
    tile.fileWrap = true;
  }
  if (!grown.size && tiles.every((tile, i) => tile.w === geometry.tiles[i]!.w))
    return geometry;

  const grooves = geometry.grooves.map((groove) => {
    const bottom = grown.get(groove.to);
    if (bottom === undefined || groove.tip.y < bottom) return groove;
    const points = pathCorners(groove.d);
    const last = points[points.length - 1]!;
    points[points.length - 1] = [last[0], last[1] + fileLine];
    return {
      ...groove,
      d: roundedPath(points),
      tip: { ...groove.tip, y: groove.tip.y + fileLine },
    };
  });
  const byId = new Map(tiles.map((tile) => [tile.id, tile]));
  const pockets = geometry.pockets.map((pocket) => {
    let y1 = pocket.y + pocket.h;
    for (const id of pocket.members) {
      const tile = byId.get(id);
      if (tile?.fileWrap)
        y1 = Math.max(y1, tile.y + tile.h + POCKET_PAD * text);
    }
    return y1 === pocket.y + pocket.h
      ? pocket
      : { ...pocket, h: y1 - pocket.y };
  });
  const bounds = { ...geometry.bounds };
  for (const box of [...tiles, ...pockets]) {
    bounds.x0 = Math.min(bounds.x0, box.x);
    bounds.x1 = Math.max(bounds.x1, box.x + box.w);
    bounds.y1 = Math.max(bounds.y1, box.y + box.h);
  }
  return { ...geometry, tiles, grooves, pockets, bounds };
}

function dropEmptyGroups(geometry: CarvedGeometry): CarvedGeometry {
  const holds = (outer: Rect, inner: Rect) =>
    inner.x >= outer.x - 1 &&
    inner.y >= outer.y - 1 &&
    inner.x + inner.w <= outer.x + outer.w + 1 &&
    inner.y + inner.h <= outer.y + outer.h + 1;
  const pockets = geometry.pockets.filter(
    (pocket) =>
      pocket.members.length > 0 ||
      geometry.pockets.some(
        (other) => other !== pocket && holds(pocket, other),
      ),
  );
  return pockets.length === geometry.pockets.length
    ? geometry
    : { ...geometry, pockets };
}

function liftStrayLabels(geometry: CarvedGeometry): {
  geometry: CarvedGeometry;
  lifted: CarvedGeometry["labels"];
} {
  const runs = new Map(
    geometry.grooves.map((groove) => [groove.id, segmentsOf(groove.d)]),
  );
  const lifted: CarvedGeometry["labels"] = [];
  const labels = geometry.labels.filter((label) => {
    const own = runs.get(label.id);
    if (!own) return true;
    const centre: Point = [label.x + label.w / 2, label.y + label.h / 2];
    const home = own.filter((run) => onRun(run, centre));
    const stray =
      !home.length ||
      [...runs].some(
        ([id, other]) =>
          id !== label.id &&
          other.some(
            (run) =>
              runCrosses(run, label) &&
              !home.some((mine) => sameLine(mine, run)),
          ),
      );
    if (stray) lifted.push(label);
    return !stray;
  });
  return lifted.length
    ? { geometry: { ...geometry, labels }, lifted }
    : { geometry, lifted };
}

function restoreLabels(
  geometry: CarvedGeometry,
  layout: CarvedLayout,
  measure: Measure,
): CarvedGeometry {
  const placed = new Set(geometry.labels.map((label) => label.id));
  const missing = layout.labels.filter((label) => !placed.has(label.id));
  if (!missing.length) return geometry;
  const { scale } = geometry;
  const text = measure.size ?? 1;
  const labelH = LABEL_H * text;
  const labels = [...geometry.labels];
  const taken: Rect[] = [
    ...geometry.tiles,
    ...geometry.pockets.map((pocket) => pocket.labelBox),
    ...labels,
  ];
  const others = (id: string) =>
    geometry.grooves
      .filter((groove) => groove.id !== id)
      .flatMap((groove) => segmentsOf(groove.d));
  const span = (run: Segment, axis: 0 | 1) =>
    [
      Math.min(run.a[axis], run.b[axis]),
      Math.max(run.a[axis], run.b[axis]),
    ] as const;
  const shared = (run: Segment, against: Segment[]) =>
    against.some((other) => {
      const axis = vertical(run) && vertical(other) ? 1 : 0;
      if (axis === 0 && !(horizontal(run) && horizontal(other))) return false;
      if (Math.abs(run.a[1 - axis]! - other.a[1 - axis]!) >= 1.5) return false;
      const [a0, a1] = span(run, axis);
      const [b0, b1] = span(other, axis);
      return Math.min(a1, b1) - Math.max(a0, b0) > 4;
    });

  for (const label of missing) {
    const groove = geometry.grooves.find((each) => each.id === label.id);
    if (!groove) continue;
    const rest = others(groove.id);
    const mine = segmentsOf(groove.d);
    const crossing = rest.filter(
      (run) => !mine.some((own) => sameLine(own, run)),
    );
    const w = measure(label.text, "label") + LABEL_PAD * text;
    const home: Point = [
      (label.x + label.w / 2) * scale,
      (label.y + label.h / 2) * scale,
    ];
    const runs = segmentsOf(groove.d, LABEL_END_ROOM * 2)
      .map((run, index) => ({ run, index, trunk: shared(run, rest) }))
      .map(({ run, index, trunk }) => {
        const along = vertical(run) ? 1 : 0;
        const lo = Math.min(run.a[along], run.b[along]) + LABEL_END_ROOM;
        const hi = Math.max(run.a[along], run.b[along]) - LABEL_END_ROOM;
        const fixed = run.a[1 - along]!;
        const onIt =
          Math.abs(home[1 - along]! - fixed) < 4 &&
          home[along]! >= lo &&
          home[along]! <= hi;
        const reach = trunk ? LABEL_TRUNK_REACH : LABEL_REACH;
        return { along, lo, hi, fixed, onIt, index, reach, trunk };
      })
      .filter((run) => run.onIt || !run.trunk)
      .sort((a, b) => Number(b.onIt) - Number(a.onIt) || b.index - a.index);
    const spot = (cx: number, cy: number): Rect => ({
      x: cx - w / 2,
      y: cy - labelH / 2,
      w,
      h: labelH,
    });
    let found: Rect | null = null;
    for (const run of runs) {
      const middle = run.onIt ? home[run.along]! : (run.lo + run.hi) / 2;
      for (let step = 0; step <= run.reach && !found; step += LABEL_STEP) {
        for (const at of step ? [middle + step, middle - step] : [middle]) {
          if (at < run.lo || at > run.hi) continue;
          const box =
            run.along === 1 ? spot(run.fixed, at) : spot(at, run.fixed);
          if (taken.some((other) => overlapsWithin(box, other))) continue;
          if (crossing.some((other) => runCrosses(other, box))) continue;
          found = box;
          break;
        }
      }
      if (found) break;
    }
    if (!found) continue;
    const stamped = { id: label.id, text: label.text, ...found };
    labels.push(stamped);
    taken.push(stamped);
  }
  if (labels.length === geometry.labels.length) return geometry;
  const bounds = { ...geometry.bounds };
  for (const label of labels) {
    bounds.x0 = Math.min(bounds.x0, label.x);
    bounds.y0 = Math.min(bounds.y0, label.y);
    bounds.x1 = Math.max(bounds.x1, label.x + label.w);
    bounds.y1 = Math.max(bounds.y1, label.y + label.h);
  }
  return { ...geometry, labels, bounds };
}

export function carveForViewer(
  given: CarvedLayout,
  scale: number,
  measure: Measure,
): CarvedGeometry {
  const layout = spreadGroups(given, scale, measure);
  const carved = wrapFiles(
    alignRows(dropEmptyGroups(carveLayout(layout, { scale, measure }))),
    measure,
  );
  const { geometry: unsettled, lifted } = liftStrayLabels(carved);
  const restored = restoreLabels(unsettled, layout, measure);
  const placed = new Set(restored.labels.map((label) => label.id));
  const taken: Rect[] = [...restored.tiles, ...restored.labels];
  const kept: typeof lifted = [];
  for (const label of lifted) {
    if (placed.has(label.id)) continue;
    if (taken.some((other) => overlapsWithin(label, other, 0))) continue;
    kept.push(label);
    taken.push(label);
  }
  return clearGroupNames(
    kept.length
      ? { ...restored, labels: [...restored.labels, ...kept] }
      : restored,
  );
}

export function canvasSize(geometry: CarvedGeometry) {
  const { bounds } = geometry;
  return {
    width: Math.ceil(bounds.x1 - bounds.x0 + CANVAS_PAD * 2),
    height: Math.ceil(bounds.y1 - bounds.y0 + CANVAS_PAD * 2),
  };
}

export function carvingFlaws(geometry: CarvedGeometry): number {
  type Box = { x0: number; y0: number; x1: number; y1: number };
  const box = (r: Rect): Box => ({
    x0: r.x,
    y0: r.y,
    x1: r.x + r.w,
    y1: r.y + r.h,
  });
  const meets = (a: Box, b: Box, gap = 0) =>
    a.x0 < b.x1 + gap &&
    b.x0 < a.x1 + gap &&
    a.y0 < b.y1 + gap &&
    b.y0 < a.y1 + gap;
  const holds = (outer: Box, inner: Box, slack = 0.5) =>
    inner.x0 >= outer.x0 - slack &&
    inner.y0 >= outer.y0 - slack &&
    inner.x1 <= outer.x1 + slack &&
    inner.y1 <= outer.y1 + slack;
  const pockets = geometry.pockets.map((pocket) => ({
    area: box(pocket),
    name: {
      x0: pocket.labelBox.x + 4,
      y0: pocket.labelBox.y,
      x1: pocket.labelBox.x + pocket.labelBox.w - 4,
      y1: pocket.labelBox.y + pocket.labelBox.h,
    },
  }));
  const tiles = geometry.tiles.map(box);
  const labels = geometry.labels.map(box);
  let flaws = 0;
  pockets.forEach((a, i) => {
    pockets.slice(i + 1).forEach((b) => {
      if (holds(a.area, b.area) || holds(b.area, a.area)) return;
      if (meets(a.area, b.area, GROUP_GAP)) flaws++;
    });
    if (!holds(a.area, a.name, 1)) flaws++;
    for (const b of pockets) {
      if (b !== a && !holds(b.area, a.area) && meets(a.name, b.area)) flaws++;
    }
    flaws += tiles.filter((tile) => meets(a.name, tile, 2)).length;
    flaws += labels.filter((label) => meets(a.name, label, 1)).length;
  });
  for (const tile of tiles) {
    for (const { area } of pockets) {
      if (!holds(area, tile) && meets(tile, area, -0.5)) flaws++;
    }
  }
  tiles.forEach((a, i) => {
    flaws += tiles.slice(i + 1).filter((b) => meets(a, b, 2)).length;
  });
  labels.forEach((a, i) => {
    flaws += tiles.filter((tile) => meets(a, tile, -0.5)).length;
    flaws += labels.slice(i + 1).filter((b) => meets(a, b, -0.5)).length;
  });
  return flaws;
}

export function pickBestCarving(
  layout: CarvedLayout,
  measure: Measure,
  viewportWidth: number,
  viewportHeight: number,
): CarvedGeometry {
  const candidateScales = layout.nodes.length > 48 ? [0.68] : CARVE_SCALES;
  const carvings = candidateScales.map((scale) => {
    const geometry = carveForViewer(layout, scale, measure);
    const size = canvasSize(geometry);
    const cuts = geometry.tiles.filter(
      (tile) =>
        tile.file &&
        !tile.round &&
        !tile.fileWrap &&
        measure(tile.file, "file") +
          (tile.localPath && !tile.wrap ? FILE_PAD : FOLDED_FILE_PAD) *
            (measure.size ?? 1) >
          tile.w + 0.5,
    ).length;
    return {
      geometry,
      flaws: carvingFlaws(geometry),
      labels: geometry.labels.length,
      folds: geometry.tiles.filter((tile) => tile.wrap).length,
      cuts,
      zoom: Math.min(
        1,
        viewportWidth / Math.max(1, size.width),
        viewportHeight / Math.max(1, size.height),
      ),
    };
  });

  const minFlaws = Math.min(...carvings.map((c) => c.flaws));
  const clean = carvings.filter((c) => c.flaws === minFlaws);
  const maxLabels = Math.max(...clean.map((c) => c.labels));
  const minFolds = Math.min(...clean.map((c) => c.folds));
  const minCuts = Math.min(...clean.map((c) => c.cuts));

  let best: (typeof carvings)[number] | null = null;
  for (const c of clean) {
    if (c.labels < maxLabels || c.cuts > minCuts || c.folds > minFolds + 2) {
      continue;
    }
    if (!best || c.zoom > best.zoom + 0.001) best = c;
  }
  return (best ?? clean[0]!).geometry;
}
