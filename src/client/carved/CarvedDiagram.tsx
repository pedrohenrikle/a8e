import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type RefObject,
} from "react";
import {
  channelTrims,
  cutPathAroundBoxes,
  shaftPath,
  tipSize,
  type CarvedGeometry,
  type CarvedGroove,
  type CarvedTile,
  type CutoutBox,
} from "./carved-geometry";
import { CANVAS_PAD } from "./carved-refine";
import "./carved-diagram.css";

interface CarvedDiagramProps {
  geometry: CarvedGeometry;
  hidden?: ReadonlySet<string>;
  lampRef?: RefObject<HTMLElement | null>;
  reading?: boolean;
  onSelectFile?: (localPath: string) => void;
  onHoverTile?: (tile: CarvedTile | null) => void;
}

const ARROW_ICON = (
  <svg
    viewBox="0 0 10 10"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.4"
    aria-hidden="true"
  >
    <path d="M3 7l4-4M3.5 3H7v3.5" />
  </svg>
);

const LABEL_HALO = 2;
const RISE_STEP_MS = 45;
const RISE_START_MS = 30;

const matches = (query: string) =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia(query).matches;

export function CarvedDiagram({
  geometry,
  hidden,
  lampRef,
  reading = true,
  onSelectFile,
  onHoverTile,
}: CarvedDiagramProps) {
  const planeRef = useRef<HTMLDivElement>(null);
  const lampState = useRef({ x: 0.25, y: -0.4, tx: 0.25, ty: -0.4 });
  const inlays = useRef(new Map<string, SVGPathElement>());
  const tips = useRef(new Map<string, SVGPathElement>());
  const labelEls = useRef(new Map<string, HTMLSpanElement>());

  const { tiles, pockets, grooves, labels, bounds } = geometry;
  const offsetX = CANVAS_PAD - bounds.x0;
  const offsetY = CANVAS_PAD - bounds.y0;
  const width = Math.ceil(bounds.x1 - bounds.x0 + CANVAS_PAD * 2);
  const height = Math.ceil(bounds.y1 - bounds.y0 + CANVAS_PAD * 2);

  const tip = tipSize(reading);
  const tipPath = `M0,0 L${-tip.length},${-tip.half} L${-tip.length},${tip.half} Z`;

  const shafts = useMemo(() => {
    const trims = channelTrims(reading);
    const cutouts: CutoutBox[] = [
      ...labels.map((box) => ({
        x: box.x - LABEL_HALO,
        y: box.y - LABEL_HALO + 1,
        w: box.w + LABEL_HALO * 2,
        h: box.h + LABEL_HALO * 2 - 2,
        rx: 7,
      })),
      ...pockets.map(({ labelBox: box }) => ({
        x: box.x,
        y: box.y + 1,
        w: box.w,
        h: box.h - 2,
        rx: 5,
      })),
    ];
    const lipPad = reading ? 1 : 0.8;
    const floorPad = reading ? 2.5 : 2;
    const linePad = reading ? 0.875 : 0.65;
    const inlayPad = reading ? 1.3 : 1.1;

    return new Map(
      grooves.map((groove) => {
        const lineShaft = shaftPath(groove.d, trims.line);
        return [
          groove.id,
          {
            line: cutPathAroundBoxes(lineShaft, cutouts, 0.5, 0.9, linePad),
            inlay: cutPathAroundBoxes(lineShaft, cutouts, 0, 0, inlayPad),
            floor: cutPathAroundBoxes(
              shaftPath(groove.d, trims.floor),
              cutouts,
              0,
              0,
              floorPad,
            ),
            lip: cutPathAroundBoxes(
              shaftPath(groove.d, trims.lip),
              cutouts,
              -0.9,
              -1.7,
              lipPad,
            ),
          },
        ];
      }),
    );
  }, [grooves, labels, pockets, reading]);

  const byTile = useMemo(() => {
    const map = new Map<string, CarvedGroove[]>();
    for (const groove of grooves) {
      for (const id of [groove.from, groove.to]) {
        const list = map.get(id);
        if (list) list.push(groove);
        else map.set(id, [groove]);
      }
    }
    return map;
  }, [grooves]);

  const light = (tileId: string, on: boolean) => {
    const reduced = matches("(prefers-reduced-motion: reduce)");
    const touching = byTile.get(tileId);
    if (!touching?.length) return;
    const pour: { inlay: SVGPathElement; tip: SVGPathElement; ms: number }[] =
      [];

    for (const groove of touching) {
      const inlay = inlays.current.get(groove.id);
      const tipEl = tips.current.get(groove.id);
      if (!inlay || !tipEl) continue;
      if (on && !reduced && typeof inlay.getTotalLength === "function") {
        const length = inlay.getTotalLength();
        const ms = Math.round(Math.min(700, 260 + length * 1.05));
        const wasOn = inlay.dataset.on === "true";
        inlay.style.transition = "none";
        inlay.style.strokeDasharray = `${length} ${length}`;
        inlay.style.strokeDashoffset = wasOn ? "0" : String(length);
        pour.push({ inlay, tip: tipEl, ms });
      } else if (!on) {
        inlay.style.transition = "opacity 200ms ease";
        tipEl.style.transitionDelay = "0ms";
      }
      inlay.dataset.on = String(on);
      tipEl.dataset.on = String(on);
      const label = labelEls.current.get(groove.id);
      if (label) label.dataset.on = String(on);
    }

    if (pour.length) {
      void planeRef.current?.offsetWidth;
      for (const { inlay, tip: tipEl, ms } of pour) {
        inlay.style.transition = `stroke-dashoffset ${ms}ms cubic-bezier(0.33, 1, 0.68, 1), opacity 100ms ease`;
        inlay.style.strokeDashoffset = "0";
        tipEl.style.transitionDelay = `${Math.round(ms * 0.55)}ms`;
      }
    }
  };

  // Staggered rise animation from entry outward
  useLayoutEffect(() => {
    const plane = planeRef.current;
    if (!plane || matches("(prefers-reduced-motion: reduce)")) return;
    const keys = [...plane.querySelectorAll<HTMLElement>(".e6-tile")];
    plane.dataset.flat = "true";
    for (const key of keys) {
      const depth = Number(key.dataset.depth ?? 0);
      key.style.transitionDelay = `${depth * RISE_STEP_MS + RISE_START_MS}ms`;
    }
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        plane.dataset.flat = "false";
      });
    });
    const clear = window.setTimeout(() => {
      for (const key of keys) key.style.transitionDelay = "";
    }, 1100);
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
      clearTimeout(clear);
      for (const key of keys) key.style.transitionDelay = "";
      plane.dataset.flat = "false";
    };
  }, [geometry]);

  // Subtle directional lamp shadows following pointer
  useEffect(() => {
    const plane = planeRef.current;
    if (!plane) return;
    const fine = matches("(hover: hover) and (pointer: fine)");
    const reduced = matches("(prefers-reduced-motion: reduce)");
    if (!fine || reduced) return;
    const frame = () => lampRef?.current ?? plane;
    const keys = [...plane.querySelectorAll<HTMLElement>(".e6-tile")];
    const state = lampState.current;
    let raf = 0;

    const update = () => {
      const box = frame().getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) return;
      const lx = box.left + state.x * box.width;
      const ly = box.top + state.y * box.height;
      const planeBox = plane.getBoundingClientRect();
      for (const key of keys) {
        const cx = planeBox.left + key.offsetLeft + key.offsetWidth / 2;
        const cy = planeBox.top + key.offsetTop + key.offsetHeight / 2;
        const length = Math.hypot(cx - lx, cy - ly) || 1;
        let ux = (cx - lx) / length;
        let uy = Math.max((cy - ly) / length, 0.35);
        const m = Math.hypot(ux, uy);
        ux /= m;
        uy /= m;
        key.style.setProperty("--lx", (ux * 1.1).toFixed(3));
        key.style.setProperty("--ly", (uy * 1.1).toFixed(3));
      }
      const target = frame();
      target.style.setProperty("--e6-lamp-x", `${(state.x * 100).toFixed(1)}%`);
      target.style.setProperty("--e6-lamp-y", `${(state.y * 100).toFixed(1)}%`);
    };

    const tick = () => {
      state.x += (state.tx - state.x) * 0.08;
      state.y += (state.ty - state.y) * 0.08;
      update();
      raf =
        Math.abs(state.tx - state.x) + Math.abs(state.ty - state.y) > 0.002
          ? requestAnimationFrame(tick)
          : 0;
    };

    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      const box = frame().getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) return;
      state.tx = (event.clientX - box.left) / box.width;
      state.ty = Math.min((event.clientY - box.top) / box.height - 0.55, 0.2);
      if (!raf) raf = requestAnimationFrame(tick);
    };

    update();
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(raf);
    };
  }, [geometry, lampRef]);

  const isHidden = (id: string) => hidden?.has(id) ?? false;

  const toneOf = useMemo(() => {
    const map = new Map<string, string | undefined>();
    const tileTone = new Map(tiles.map((t) => [t.id, t.tone]));
    for (const pocket of pockets) {
      const counts = new Map<string, number>();
      for (const id of pocket.members) {
        const tone = tileTone.get(id);
        if (tone && tone !== "toneNeutral") {
          counts.set(tone, (counts.get(tone) ?? 0) + 1);
        }
      }
      let best: string | undefined;
      for (const [tone, count] of counts) {
        if (!best || count > (counts.get(best) ?? 0)) best = tone;
      }
      map.set(pocket.id, best);
    }
    return map;
  }, [pockets, tiles]);

  const pocketOf = (box: { x: number; y: number; w: number; h: number }) => {
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    let found: (typeof pockets)[number] | undefined;
    for (const pocket of pockets) {
      if (
        !isHidden(pocket.id) &&
        cx > pocket.x &&
        cx < pocket.x + pocket.w &&
        cy > pocket.y &&
        cy < pocket.y + pocket.h &&
        (!found || pocket.w * pocket.h < found.w * found.h)
      ) {
        found = pocket;
      }
    }
    return found;
  };

  const tipAt = (groove: CarvedGroove) =>
    `translate(${(groove.tip.x + 0.5).toFixed(1)} ${(groove.tip.y + 0.9).toFixed(1)}) rotate(${groove.tip.angle.toFixed(1)})`;

  return (
    <div
      ref={planeRef}
      className="e6-plane"
      data-reading={reading || undefined}
      style={
        {
          width,
          height,
          ...(geometry.text && geometry.text !== 1
            ? { "--carve-text": geometry.text }
            : null),
        } as CSSProperties
      }
    >
      <div
        style={{
          position: "absolute",
          left: offsetX,
          top: offsetY,
        }}
      >
        {pockets.map((pocket) => {
          const tone = toneOf.get(pocket.id);
          return (
            <div
              key={pocket.id}
              className={`e6-pocket ${tone ?? ""}`}
              data-pocket={pocket.id}
              data-ghost={isHidden(pocket.id) || undefined}
              style={{
                left: pocket.x,
                top: pocket.y,
                width: pocket.w,
                height: pocket.h,
              }}
            >
              <span
                className="e6-group-name"
                style={{ left: pocket.labelBox.x - pocket.x + 6 }}
              >
                {pocket.label}
              </span>
            </div>
          );
        })}

        <svg
          className="e6-cuts"
          width={Math.ceil(bounds.x1 + 32)}
          height={Math.ceil(bounds.y1 + 32)}
          aria-hidden="true"
        >
          <g className="e6-layer-hi" transform="translate(0.9 1.7)">
            {grooves.map((groove) => (
              <path
                key={groove.id}
                d={shafts.get(groove.id)?.lip}
                className="e6-groove-hi"
                data-ghost={isHidden(groove.id) || undefined}
                fill="none"
                strokeWidth={1.6}
                strokeLinecap="round"
                strokeDasharray={groove.dashed ? "2 7" : undefined}
              />
            ))}
          </g>
          <g className="e6-layer-floor">
            {grooves.map((groove) => (
              <path
                key={groove.id}
                d={shafts.get(groove.id)?.floor}
                className="e6-groove-floor"
                data-ghost={isHidden(groove.id) || undefined}
                fill="none"
                strokeWidth={4}
                strokeLinecap="round"
                strokeDasharray={groove.dashed ? "2 7" : undefined}
              />
            ))}
          </g>
          <g className="e6-layer-groove" transform="translate(-0.5 -0.9)">
            {grooves.map((groove) => (
              <path
                key={groove.id}
                d={shafts.get(groove.id)?.line}
                className="e6-groove"
                data-ghost={isHidden(groove.id) || undefined}
                fill="none"
                strokeWidth={1.3}
                strokeLinecap="round"
                strokeDasharray={groove.dashed ? "2 7" : undefined}
              />
            ))}
            {grooves.map((groove) => (
              <path
                key={groove.id}
                d={tipPath}
                className="e6-head"
                data-ghost={
                  isHidden(groove.to) || isHidden(groove.id) || undefined
                }
                transform={tipAt(groove)}
              />
            ))}
          </g>
          <g>
            {grooves.map((groove) => (
              <path
                key={groove.id}
                ref={(el) => {
                  if (el) inlays.current.set(groove.id, el);
                  else inlays.current.delete(groove.id);
                }}
                d={shafts.get(groove.id)?.inlay}
                className="e6-inlay"
                data-ghost={isHidden(groove.id) || undefined}
                fill="none"
                strokeWidth={2.2}
                strokeLinecap="round"
              />
            ))}
          </g>
          <g>
            {grooves.map((groove) => (
              <path
                key={groove.id}
                ref={(el) => {
                  if (el) tips.current.set(groove.id, el);
                  else tips.current.delete(groove.id);
                }}
                d={tipPath}
                className="e6-tip"
                data-ghost={
                  isHidden(groove.to) || isHidden(groove.id) || undefined
                }
                transform={`translate(${groove.tip.x.toFixed(1)} ${groove.tip.y.toFixed(1)}) rotate(${groove.tip.angle.toFixed(1)})`}
              />
            ))}
          </g>
        </svg>

        {labels.map((label) => {
          const pocket = pocketOf(label);
          const pocketTone = pocket ? toneOf.get(pocket.id) : undefined;
          return (
            <span
              key={label.id}
              ref={(el) => {
                if (el) labelEls.current.set(label.id, el);
                else labelEls.current.delete(label.id);
              }}
              className={`e6-label ${pocketTone ?? ""}`}
              data-surface={pocket ? "pocket" : undefined}
              data-ghost={isHidden(label.id) || undefined}
              style={{ left: label.x, top: label.y, width: label.w }}
            >
              {label.text}
            </span>
          );
        })}

        {tiles.map((tile) => {
          const ghost = isHidden(tile.id);
          const clickable = Boolean(tile.localPath);
          const classes = [
            "e6-tile",
            tile.tone,
            clickable ? "e6-clickable" : "",
            tile.round ? "e6-round" : "",
            tile.wrap ? "e6-wrap" : "",
          ]
            .filter(Boolean)
            .join(" ");

          const boxStyle: CSSProperties = {
            left: tile.x,
            top: tile.y,
            width: tile.w,
            height: tile.h,
          };

          const body = (
            <>
              <b>{tile.title}</b>
              {tile.file && (
                <small>
                  <span>
                    {tile.fileWrap
                      ? tile.file
                          .split(/(?<=[/_.-])/)
                          .flatMap((part, idx) =>
                            idx ? [<wbr key={idx} />, part] : [part],
                          )
                      : tile.file}
                  </span>
                  {clickable && ARROW_ICON}
                </small>
              )}
            </>
          );

          if (clickable) {
            return (
              <button
                key={tile.id}
                type="button"
                className={classes}
                style={boxStyle}
                data-depth={tile.depth}
                data-shape={tile.shape}
                data-tone={tile.tone}
                data-local-path={tile.localPath ?? undefined}
                data-ghost={ghost || undefined}
                aria-label={`${tile.title}, inspect ${tile.localPath}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (tile.localPath) onSelectFile?.(tile.localPath);
                }}
                onPointerEnter={(event) => {
                  if (event.pointerType !== "touch") {
                    light(tile.id, true);
                    onHoverTile?.(tile);
                  }
                }}
                onPointerLeave={(event) => {
                  if (event.pointerType !== "touch") {
                    light(tile.id, false);
                    onHoverTile?.(null);
                  }
                }}
                onFocus={() => {
                  light(tile.id, true);
                  onHoverTile?.(tile);
                }}
                onBlur={() => {
                  light(tile.id, false);
                  onHoverTile?.(null);
                }}
              >
                {body}
              </button>
            );
          }

          return (
            <div
              key={tile.id}
              className={classes}
              style={boxStyle}
              data-depth={tile.depth}
              data-shape={tile.shape}
              data-tone={tile.tone}
              data-ghost={ghost || undefined}
              onPointerEnter={(event) => {
                if (event.pointerType !== "touch") {
                  light(tile.id, true);
                  onHoverTile?.(tile);
                }
              }}
              onPointerLeave={(event) => {
                if (event.pointerType !== "touch") {
                  light(tile.id, false);
                  onHoverTile?.(null);
                }
              }}
            >
              {body}
            </div>
          );
        })}
      </div>
    </div>
  );
}
