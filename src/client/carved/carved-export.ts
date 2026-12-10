import {
  channelTrims,
  cutPathAroundBoxes,
  shaftPath,
  tipSize,
  type CarvedGeometry,
  type CutoutBox,
  type Rect,
} from "./carved-geometry";
import { CANVAS_PAD, canvasSize } from "./carved-refine";

type Rgba = [number, number, number, number];
const LX = 0.45;
const LY = 1;
const OFFSCREEN = 100_000;

function parseColor(value: string): Rgba | null {
  const text = value.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(text)?.[1];
  if (hex) {
    const full =
      hex.length <= 4
        ? [...hex].map((d) => d + d).join("")
        : hex.padEnd(8, "f");
    const ch = (i: number) => parseInt(full.slice(i * 2, i * 2 + 2), 16);
    return [ch(0), ch(1), ch(2), ch(3) / 255];
  }
  const nums = /^rgba?\(([^)]+)\)$/i
    .exec(text)?.[1]
    ?.split(/[\s,/]+/)
    .filter(Boolean)
    .map(Number);
  if (!nums || nums.length < 3 || nums.some(Number.isNaN)) return null;
  return [nums[0]!, nums[1]!, nums[2]!, nums[3] ?? 1];
}

const css = ([r, g, b, a]: Rgba) =>
  `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${a})`;

function plainColor(): (value: string) => string {
  const pixel = document.createElement("canvas");
  pixel.width = 1;
  pixel.height = 1;
  const ctx = pixel.getContext("2d", { willReadFrequently: true });
  return (value) => {
    if (!ctx || !value) return value;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "#000";
    ctx.fillStyle = value;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return css([r!, g!, b!, Math.round((a! / 255) * 1000) / 1000]);
  };
}

const mix = (a: Rgba, b: Rgba, share: number): Rgba => [
  a[0] + (b[0] - a[0]) * share,
  a[1] + (b[1] - a[1]) * share,
  a[2] + (b[2] - a[2]) * share,
  1,
];

function roundRectPath(
  path: Path2D | CanvasRenderingContext2D,
  { x, y, w, h }: Rect,
  radius: number,
) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  path.moveTo(x + r, y);
  path.arcTo(x + w, y, x + w, y + h, r);
  path.arcTo(x + w, y + h, x, y + h, r);
  path.arcTo(x, y + h, x, y, r);
  path.arcTo(x, y, x + w, y, r);
  path.closePath();
}

const grow = ({ x, y, w, h }: Rect, by: number): Rect => ({
  x: x - by,
  y: y - by,
  w: w + by * 2,
  h: h + by * 2,
});

const shift = ({ x, y, w, h }: Rect, dx: number, dy: number): Rect => ({
  x: x + dx,
  y: y + dy,
  w,
  h,
});

interface ExportPalette {
  slab: string;
  pocket: string;
  ink: string;
  muted: string;
  label: string;
  edge: string;
  lip: string;
  groove: string;
  grooveFloor: string;
  grooveHi: string;
  shade: [number, number, number];
  shadeA: number;
  tones: Record<
    string,
    { top: string; bot: string; side?: string; file?: string }
  >;
  pockets: Map<string, { fill: string; name: string }>;
  fonts: { title: string; file: string; label: string; group: string };
}

const TONE_NAMES = ["blue", "amber", "mint", "rose", "indigo", "teal"];

function readPalette(container: Element): ExportPalette {
  const style = getComputedStyle(container);
  const token = (name: string) => style.getPropertyValue(name).trim();
  const shade = token("--e6-shade")
    .split(",")
    .map((part) => Number(part.trim()));
  const sans = token("--e6-font") || "sans-serif";
  const mono = token("--e6-mono") || "monospace";
  const plain = plainColor();

  const resolved = (el: Element, prop: string) => {
    const probe = document.createElement("i");
    probe.style.color = `var(${prop})`;
    el.appendChild(probe);
    const val = getComputedStyle(probe).color;
    probe.remove();
    return plain(val);
  };

  const tones: ExportPalette["tones"] = {
    toneNeutral: {
      top: plain(token("--e6-tile-top") || "#fdfbff"),
      bot: plain(token("--e6-tile-bot") || "#f3edfb"),
    },
  };
  for (const tone of TONE_NAMES) {
    const name = `tone${tone[0]!.toUpperCase()}${tone.slice(1)}`;
    const tile = container.querySelector(`[data-tone="${name}"]`);
    const file = tile?.querySelector("small");
    tones[name] = tile
      ? {
          top: resolved(tile, "--tile-top"),
          bot: resolved(tile, "--tile-bot"),
          side: resolved(tile, "--tile-side"),
          file: file ? plain(getComputedStyle(file).color) : undefined,
        }
      : tones.toneNeutral!;
  }

  const groove = parseColor(token("--e6-groove"));
  const pockets: ExportPalette["pockets"] = new Map();
  for (const el of container.querySelectorAll("[data-pocket]")) {
    const nameEl = el.querySelector(".e6-group-name");
    pockets.set(el.getAttribute("data-pocket") ?? "", {
      fill: plain(getComputedStyle(el).backgroundColor),
      name: plain(nameEl ? getComputedStyle(nameEl).color : token("--e6-muted")),
    });
  }

  return {
    slab: plain(token("--e6-slab") || "#f3e9fe"),
    pocket: plain(token("--e6-pocket") || "#ebe0fa"),
    ink: plain(token("--e6-ink") || "#16101e"),
    muted: plain(token("--e6-muted") || "#7b6f8a"),
    label: plain(token("--e6-ink-2") || "#463d53"),
    edge: plain(token("--e6-edge") || "rgba(58,26,100,0.14)"),
    lip: plain(token("--e6-lip") || "rgba(255,255,255,0.95)"),
    groove: groove
      ? css([groove[0], groove[1], groove[2], Math.min(1, groove[3] * 1.4)])
      : "rgba(66, 34, 110, 0.5)",
    grooveFloor: plain(token("--e6-groove-floor") || "rgba(66,34,110,0.085)"),
    grooveHi: plain(token("--e6-groove-hi") || "rgba(255,255,255,0.95)"),
    shade:
      shade.length === 3 && shade.every(Number.isFinite)
        ? (shade as [number, number, number])
        : [52, 22, 94],
    shadeA: Number(token("--e6-shade-a")) || 1,
    tones,
    pockets,
    fonts: { title: sans, file: mono, label: mono, group: mono },
  };
}

function fitText(ctx: CanvasRenderingContext2D, text: string, width: number) {
  if (ctx.measureText(text).width <= width) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= width) lo = mid;
    else hi = mid - 1;
  }
  return `${text.slice(0, lo).trimEnd()}…`;
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  width: number,
  max: number,
) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const [idx, word] of words.entries()) {
    const next = line ? `${line} ${word}` : word;
    if (!line || ctx.measureText(next).width <= width) {
      line = next;
      continue;
    }
    lines.push(line);
    line = word;
    if (lines.length === max - 1) {
      line = words.slice(idx).join(" ");
      break;
    }
  }
  if (line) lines.push(line);
  return lines.map((p, i) => (i === lines.length - 1 ? fitText(ctx, p, width) : p));
}

export async function renderCarvedPngBlob(
  geometry: CarvedGeometry,
  container: Element,
): Promise<Blob> {
  const palette = readPalette(container);
  const { width, height } = canvasSize(geometry);
  const scale = Math.min(3, 10000 / Math.max(width, height, 1));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(width * scale));
  canvas.height = Math.max(1, Math.ceil(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Unable to create 2D export canvas.");

  ctx.fillStyle = palette.slab;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.translate(CANVAS_PAD - geometry.bounds.x0, CANVAS_PAD - geometry.bounds.y0);

  const shadeColor = (a: number) => `rgba(${palette.shade.join(", ")}, ${a})`;
  const shadeRgba: Rgba = [...palette.shade, 1];
  const t = geometry.text ?? 1;
  const px = (v: number) => `${+(v * t).toFixed(3)}px`;

  const rounded = (rect: Rect, radius: number) => {
    const p = new Path2D();
    roundRectPath(p, rect, radius);
    return p;
  };

  const castShadow = (
    shape: Path2D,
    dx: number,
    dy: number,
    blur: number,
    color: string,
  ) => {
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = blur * scale;
    ctx.shadowOffsetX = (dx + OFFSCREEN) * scale;
    ctx.shadowOffsetY = dy * scale;
    ctx.translate(-OFFSCREEN, 0);
    ctx.fillStyle = "#000";
    ctx.fill(shape);
    ctx.restore();
  };

  const insetShadow = (
    rect: Rect,
    radius: number,
    dx: number,
    dy: number,
    blur: number,
    spread: number,
    color: string,
  ) => {
    ctx.save();
    ctx.clip(rounded(rect, radius));
    const frame = new Path2D();
    roundRectPath(frame, grow(rect, 4000), 0);
    roundRectPath(frame, grow(rect, -spread), radius - spread);
    ctx.shadowColor = color;
    ctx.shadowBlur = blur * scale;
    ctx.shadowOffsetX = dx * scale;
    ctx.shadowOffsetY = dy * scale;
    ctx.fillStyle = "#000";
    ctx.fill(frame, "evenodd");
    ctx.restore();
  };

  // Pockets
  for (const pocket of geometry.pockets) {
    const shape = rounded(pocket, 20);
    const pCol = palette.pockets.get(pocket.id);
    castShadow(shape, LX * 0.6, LY, 0, palette.lip);
    ctx.fillStyle = pCol?.fill || palette.pocket;
    ctx.fill(shape);
    insetShadow(pocket, 20, LX * 1.5, LY * 3, 3, 0, shadeColor(0.1 * palette.shadeA));
    insetShadow(pocket, 20, LX * 4, LY * 9, 14, -4, shadeColor(0.12 * palette.shadeA));
    ctx.save();
    ctx.clip(shape);
    ctx.lineWidth = 2;
    ctx.strokeStyle = shadeColor(0.07);
    ctx.stroke(shape);
    ctx.restore();

    ctx.font = `500 ${px(10)} ${palette.fonts.group}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    const name = pocket.label.toUpperCase();
    const nameX = pocket.labelBox.x + 6;
    const nameY = pocket.y + 9 + 3 * t + 7 * t;
    ctx.fillStyle = palette.lip;
    ctx.fillText(name, nameX, nameY + 1);
    ctx.fillStyle = pCol?.name || palette.muted;
    ctx.fillText(name, nameX, nameY);
  }

  // Channels
  ctx.save();
  const clear = new Path2D();
  roundRectPath(clear, grow({ x: 0, y: 0, w: 1, h: 1 }, 100_000), 0);
  for (const box of [
    ...geometry.labels,
    ...geometry.pockets.map((p) => p.labelBox),
  ]) {
    roundRectPath(clear, { x: box.x, y: box.y + 1, w: box.w, h: box.h - 2 }, 5);
  }
  ctx.clip(clear, "evenodd");
  const { length: tipLen, half: tipHalf } = tipSize(true);
  const trims = channelTrims(true);
  const strokeLayer = (color: string, w: number, dx: number, dy: number, by: number) => {
    ctx.save();
    ctx.translate(dx, dy);
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const groove of geometry.grooves) {
      ctx.setLineDash(groove.dashed ? [2, 7] : []);
      ctx.stroke(new Path2D(shaftPath(groove.d, by)));
    }
    ctx.restore();
  };
  strokeLayer(palette.grooveHi, 2, 0.9, 1.7, trims.lip);
  strokeLayer(palette.grooveFloor, 5, 0, 0, trims.floor);
  strokeLayer(palette.groove, 1.75, -0.5, -0.9, trims.line);
  ctx.setLineDash([]);
  ctx.fillStyle = palette.groove;
  for (const { tip } of geometry.grooves) {
    ctx.save();
    ctx.translate(tip.x, tip.y);
    ctx.rotate((tip.angle * Math.PI) / 180);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-tipLen, -tipHalf);
    ctx.lineTo(-tipLen, tipHalf);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  // Labels
  ctx.font = `400 ${px(9.5)} ${palette.fonts.label}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const label of geometry.labels) {
    const x = label.x + label.w / 2;
    const y = label.y + (2 + 6.5) * t;
    ctx.fillStyle = palette.lip;
    ctx.fillText(label.text, x, y + 1);
    ctx.fillStyle = palette.label;
    ctx.fillText(label.text, x, y);
  }

  // Tiles
  for (const tile of geometry.tiles) {
    const radius = tile.round ? tile.w / 2 : 10;
    const tone = palette.tones[tile.tone] ?? palette.tones.toneNeutral!;
    const bottom = parseColor(tone.bot) ?? [243, 237, 251, 1];
    const side = tone.side || css(mix(bottom, shadeRgba, 0.13));
    const body = rounded(tile, radius);

    castShadow(rounded(grow(tile, -4), radius - 4), LX * 9, LY * 13, 18, shadeColor(0.17 * palette.shadeA));
    castShadow(body, LX * 2, LY * 3, 5, shadeColor(0.12 * palette.shadeA));
    castShadow(body, LX * 0.6, LY, 1, shadeColor(0.2 * palette.shadeA));

    ctx.fillStyle = palette.edge;
    ctx.fill(rounded(grow(shift(tile, 0, 2.5), 1), radius + 1));
    ctx.fillStyle = side;
    ctx.fill(rounded(shift(tile, 0, 2.5), radius));
    ctx.fillStyle = palette.edge;
    ctx.fill(rounded(grow(tile, 1), radius + 1));
    const grad = ctx.createLinearGradient(0, tile.y, 0, tile.y + tile.h);
    grad.addColorStop(0, tone.top);
    grad.addColorStop(1, tone.bot);
    ctx.fillStyle = grad;
    ctx.fill(body);

    const pad = (tile.round ? 8 : 12) * t;
    const room = tile.round ? tile.w - 4 : tile.w - pad * 2;
    ctx.font = `600 ${px(12.5)} ${palette.fonts.title}`;
    const titleLines =
      tile.wrap || tile.round
        ? wrapText(ctx, tile.title, room, tile.round ? 4 : 3)
        : [fitText(ctx, tile.title, room)];
    const titleH = titleLines.length * 14.4 * t;
    ctx.font = `400 ${px(9.5)} ${palette.fonts.file}`;
    const fileLines = tile.file ? [fitText(ctx, tile.file, room)] : [];
    const total = titleH + (fileLines.length ? 4 * t + 13 * t : 0);
    let y = tile.y + (tile.h - total) / 2;
    const x = tile.round ? tile.x + tile.w / 2 : tile.x + pad;
    ctx.textAlign = tile.round ? "center" : "left";
    ctx.textBaseline = "middle";
    ctx.font = `600 ${px(12.5)} ${palette.fonts.title}`;
    ctx.fillStyle = palette.ink;
    for (const line of titleLines) {
      ctx.fillText(line, x, y + 7.2 * t);
      y += 14.4 * t;
    }
    if (fileLines.length) {
      y += 4 * t;
      ctx.font = `400 ${px(9.5)} ${palette.fonts.file}`;
      ctx.fillStyle = tone.file || palette.muted;
      ctx.fillText(fileLines[0]!, x, y + 6.5 * t);
    }
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode PNG image."));
    }, "image/png");
  });
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildCarvedStandaloneSvg(
  geometry: CarvedGeometry,
  container: Element,
): string {
  const palette = readPalette(container);
  const { width, height } = canvasSize(geometry);
  const ox = CANVAS_PAD - geometry.bounds.x0;
  const oy = CANVAS_PAD - geometry.bounds.y0;
  const t = geometry.text ?? 1;
  const { length: tipLen, half: tipHalf } = tipSize(true);
  const trims = channelTrims(true);
  const cutouts: CutoutBox[] = [
    ...geometry.labels.map((b) => ({
      x: b.x - 2,
      y: b.y - 1,
      w: b.w + 4,
      h: b.h + 2,
      rx: 7,
    })),
    ...geometry.pockets.map(({ labelBox: b }) => ({
      x: b.x,
      y: b.y + 1,
      w: b.w,
      h: b.h - 2,
      rx: 5,
    })),
  ];

  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<defs><filter id="cardShadow" x="-15%" y="-15%" width="130%" height="145%"><feDropShadow dx="2" dy="4" stdDeviation="4" flood-color="rgba(${palette.shade.join(",")},0.16)"/></filter></defs>`,
    `<rect width="${width}" height="${height}" fill="${escapeXml(palette.slab)}"/>`,
    `<g transform="translate(${ox.toFixed(1)} ${oy.toFixed(1)})">`,
  ];

  for (const p of geometry.pockets) {
    const col = palette.pockets.get(p.id);
    out.push(
      `<rect x="${p.x.toFixed(1)}" y="${p.y.toFixed(1)}" width="${p.w.toFixed(1)}" height="${p.h.toFixed(1)}" rx="20" fill="${escapeXml(col?.fill || palette.pocket)}" stroke="${escapeXml(palette.edge)}" stroke-width="1"/>`,
    );
    out.push(
      `<text x="${(p.labelBox.x + 6).toFixed(1)}" y="${(p.y + 9 + 10 * t).toFixed(1)}" font-family="${escapeXml(palette.fonts.group)}" font-size="${(10 * t).toFixed(1)}" letter-spacing="0.7" fill="${escapeXml(col?.name || palette.muted)}">${escapeXml(p.label.toUpperCase())}</text>`,
    );
  }

  for (const g of geometry.grooves) {
    const d = cutPathAroundBoxes(shaftPath(g.d, trims.line), cutouts, 0, 0, 1);
    const dash = g.dashed ? ` stroke-dasharray="2 7"` : "";
    out.push(
      `<path d="${d}" fill="none" stroke="${escapeXml(palette.groove)}" stroke-width="1.6" stroke-linecap="round"${dash}/>`,
    );
    out.push(
      `<path d="M0,0 L${-tipLen},${-tipHalf} L${-tipLen},${tipHalf} Z" fill="${escapeXml(palette.groove)}" transform="translate(${g.tip.x.toFixed(1)} ${g.tip.y.toFixed(1)}) rotate(${g.tip.angle.toFixed(1)})"/>`,
    );
  }

  for (const l of geometry.labels) {
    out.push(
      `<text x="${(l.x + l.w / 2).toFixed(1)}" y="${(l.y + 9 * t).toFixed(1)}" text-anchor="middle" font-family="${escapeXml(palette.fonts.label)}" font-size="${(9.5 * t).toFixed(1)}" fill="${escapeXml(palette.label)}">${escapeXml(l.text)}</text>`,
    );
  }

  for (const tile of geometry.tiles) {
    const tone = palette.tones[tile.tone] ?? palette.tones.toneNeutral!;
    const rx = tile.round ? tile.w / 2 : 10;
    out.push(
      `<rect x="${tile.x.toFixed(1)}" y="${tile.y.toFixed(1)}" width="${tile.w.toFixed(1)}" height="${tile.h.toFixed(1)}" rx="${rx.toFixed(1)}" fill="${escapeXml(tone.top)}" stroke="${escapeXml(palette.edge)}" stroke-width="1" filter="url(#cardShadow)"/>`,
    );
    const tx = tile.round ? tile.x + tile.w / 2 : tile.x + 12 * t;
    const anchor = tile.round ? "middle" : "start";
    const ty = tile.file ? tile.y + tile.h * 0.42 : tile.y + tile.h * 0.54;
    out.push(
      `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}" font-family="${escapeXml(palette.fonts.title)}" font-size="${(12.5 * t).toFixed(1)}" font-weight="600" fill="${escapeXml(palette.ink)}">${escapeXml(tile.title)}</text>`,
    );
    if (tile.file) {
      out.push(
        `<text x="${tx.toFixed(1)}" y="${(tile.y + tile.h * 0.74).toFixed(1)}" text-anchor="${anchor}" font-family="${escapeXml(palette.fonts.file)}" font-size="${(9.5 * t).toFixed(1)}" fill="${escapeXml(tone.file || palette.muted)}">${escapeXml(tile.file)}</text>`,
      );
    }
  }

  out.push("</g></svg>");
  return out.join("\n");
}
