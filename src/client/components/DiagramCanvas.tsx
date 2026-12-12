import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import {
  Expand,
  FileCode2,
  GitMerge,
  Maximize2,
  Minimize2,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { CarvedDiagram } from "../carved/CarvedDiagram";
import type {
  CarvedGeometry,
  CarvedTile,
  Measure,
} from "../carved/carved-geometry";
import type { CarvedLayout, CarvedTone } from "../carved/carved-layout";
import {
  canvasSize,
  pickBestCarving,
  VIEWER_TEXT,
} from "../carved/carved-refine";
import { computeCarvedLayout } from "../carved/extract-layout";
import { createTextMeasure } from "../carved/text-measure";

interface DiagramCanvasProps {
  mermaidSource: string;
  isDark: boolean;
  onSelectFile: (relativePath: string) => void;
  svgContainerRef: RefObject<HTMLDivElement | null>;
  geometryRef: RefObject<CarvedGeometry | null>;
}

const MIN_SCALE = 0.08;
const MAX_SCALE = 3.5;

const TONE_SWATCH: Record<CarvedTone, { light: string; dark: string }> = {
  toneMint: { light: "#23a86e", dark: "#4cc98f" },
  toneBlue: { light: "#4d7ff0", dark: "#7ea4ff" },
  toneAmber: { light: "#e59a24", dark: "#f2b54e" },
  toneRose: { light: "#e2517c", dark: "#f27a9d" },
  toneTeal: { light: "#13a0a6", dark: "#3cc4c9" },
  toneIndigo: { light: "#7a5cf2", dark: "#a28bff" },
  toneNeutral: { light: "#7b6f8a", dark: "#958ca3" },
};

let sharedMeasurePromise: Promise<Measure> | null = null;

function getViewerMeasure(): Promise<Measure> {
  sharedMeasurePromise ??= createTextMeasure(VIEWER_TEXT);
  return sharedMeasurePromise;
}

/** Isolated hover status bar so hovering tiles NEVER re-renders DiagramCanvas or CarvedDiagram */
function HoverStatusBar({
  fullscreen,
  registerSetter,
}: {
  fullscreen: boolean;
  registerSetter: (fn: (tile: CarvedTile | null) => void) => void;
}) {
  const [tile, setTile] = useState<CarvedTile | null>(null);
  useEffect(() => {
    registerSetter(setTile);
  }, [registerSetter]);

  return (
    <div className="diagram-hover-bar">
      {tile?.localPath ? (
        <>
          <FileCode2 size={14} />
          <span>{tile.title} · </span>
          <code>{tile.localPath}</code>
          <span>(click to inspect)</span>
        </>
      ) : tile ? (
        <span>{tile.title} (external entry actor)</span>
      ) : (
        <span>
          Click any raised module key to inspect local file · Drag to pan ·{" "}
          {fullscreen ? "Scroll" : "Ctrl/⌘ + Scroll"} to zoom
        </span>
      )}
    </div>
  );
}

export function DiagramCanvas({
  mermaidSource,
  isDark,
  onSelectFile,
  svgContainerRef,
  geometryRef,
}: DiagramCanvasProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const zoomLabelRef = useRef<HTMLSpanElement>(null);
  const hoverSetterRef = useRef<(tile: CarvedTile | null) => void>(() => {});

  const [layout, setLayout] = useState<CarvedLayout | null>(null);
  const [measure, setMeasure] = useState<Measure | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [rendering, setRendering] = useState<boolean>(true);
  const [mergeEdges, setMergeEdges] = useState<boolean>(false);
  const [fullscreen, setFullscreen] = useState<boolean>(false);
  const [activePocketId, setActivePocketId] = useState<string | null>(null);
  const [pinnedPocketId, setPinnedPocketId] = useState<string | null>(null);

  // Imperative GPU transform state — zero React re-renders during pan & zoom
  const transformRef = useRef({ x: 24, y: 24, scale: 1 });
  const rafRef = useRef<number>(0);

  const flushTransform = useCallback(() => {
    rafRef.current = 0;
    const { x, y, scale } = transformRef.current;
    const stage = stageRef.current;
    if (stage) {
      stage.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
    }
    const label = zoomLabelRef.current;
    if (label) {
      label.textContent = `${Math.round(scale * 100)}%`;
    }
  }, []);

  const scheduleTransform = useCallback(
    (next: { x: number; y: number; scale: number }) => {
      transformRef.current = next;
      if (!rafRef.current) {
        rafRef.current = requestAnimationFrame(flushTransform);
      }
    },
    [flushTransform],
  );

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({
    active: false,
    moved: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });

  // Initialize shared text measurer once
  useEffect(() => {
    let cancelled = false;
    void getViewerMeasure().then((m) => {
      if (!cancelled) setMeasure(() => m);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Compute ELK layout offscreen via Mermaid and extract CarvedLayout
  useEffect(() => {
    let cancelled = false;
    setRendering(true);
    setRenderError(null);
    setPinnedPocketId(null);
    setActivePocketId(null);

    void computeCarvedLayout(mermaidSource, {
      mergeEdges,
      autoBundle: !mergeEdges,
      cancelled: () => cancelled,
    })
      .then((extracted) => {
        if (cancelled || !extracted) return;
        setLayout(extracted);
        setRendering(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setRenderError(
          error instanceof Error ? error.message : "Failed to lay out diagram.",
        );
        setRendering(false);
      });

    return () => {
      cancelled = true;
    };
  }, [mermaidSource, mergeEdges]);

  // Carve geometry from layout + measured font metrics
  const geometry = useMemo<CarvedGeometry | null>(() => {
    if (!layout || !measure) return null;
    const vw = viewportRef.current?.clientWidth || 1280;
    const vh = viewportRef.current?.clientHeight || 820;
    return pickBestCarving(layout, measure, vw, vh);
  }, [layout, measure]);

  useEffect(() => {
    geometryRef.current = geometry;
  }, [geometry, geometryRef]);

  // Subsystem legend derived from carved pockets & their dominant tone
  const pocketLegend = useMemo(() => {
    if (!geometry) return [];
    const tileTone = new Map(geometry.tiles.map((t) => [t.id, t.tone]));
    return geometry.pockets.map((pocket) => {
      const counts = new Map<CarvedTone, number>();
      for (const id of pocket.members) {
        const tone = tileTone.get(id);
        if (tone && tone !== "toneNeutral") {
          counts.set(tone, (counts.get(tone) ?? 0) + 1);
        }
      }
      let dominant: CarvedTone = "toneNeutral";
      for (const [tone, count] of counts) {
        if (count > (counts.get(dominant) ?? 0)) dominant = tone;
      }
      const swatch = isDark
        ? TONE_SWATCH[dominant].dark
        : TONE_SWATCH[dominant].light;
      return {
        id: pocket.id,
        label: pocket.label,
        count: pocket.members.length,
        members: new Set(pocket.members),
        swatch,
      };
    });
  }, [geometry, isDark]);

  // Hidden/ghosted IDs when hovering or pinning a subsystem legend pill
  const effectivePocketId = pinnedPocketId ?? activePocketId;
  const hiddenIds = useMemo<ReadonlySet<string> | undefined>(() => {
    if (!geometry || !effectivePocketId) return undefined;
    const target = pocketLegend.find((p) => p.id === effectivePocketId);
    if (!target) return undefined;
    const hidden = new Set<string>();
    for (const p of geometry.pockets) {
      if (p.id !== effectivePocketId) hidden.add(p.id);
    }
    for (const t of geometry.tiles) {
      if (!target.members.has(t.id)) hidden.add(t.id);
    }
    for (const g of geometry.grooves) {
      if (!target.members.has(g.from) && !target.members.has(g.to)) {
        hidden.add(g.id);
      }
    }
    return hidden;
  }, [geometry, effectivePocketId, pocketLegend]);

  const fitToView = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport || !geometry) return;
    const vw = viewport.clientWidth;
    const vh = viewport.clientHeight;
    if (vw <= 0 || vh <= 0) return;

    const { width: sw, height: sh } = canvasSize(geometry);
    const pad = 16;
    const scale = Math.max(
      MIN_SCALE,
      Math.min(1.18, (vw - pad * 2) / sw, (vh - pad * 2) / sh),
    );
    const x = (vw - sw * scale) / 2;
    const y = Math.max(12, (vh - sh * scale) / 2);
    transformRef.current = { x, y, scale };
    flushTransform();
  }, [geometry, flushTransform]);

  useEffect(() => {
    if (!geometry) return;
    const raf = requestAnimationFrame(() => fitToView());
    return () => cancelAnimationFrame(raf);
  }, [geometry, fullscreen, fitToView]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !geometry || typeof ResizeObserver === "undefined") return;
    let first = true;
    const observer = new ResizeObserver(() => {
      if (first) {
        first = false;
        return;
      }
      fitToView();
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [geometry, fitToView]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector(".overlay-backdrop")) {
        setFullscreen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const onWheel = (e: WheelEvent) => {
      if (!fullscreen && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const pointerX = e.clientX - rect.left;
      const pointerY = e.clientY - rect.top;
      const cur = transformRef.current;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const nextScale = Math.max(
        MIN_SCALE,
        Math.min(MAX_SCALE, cur.scale * factor),
      );
      const ratio = nextScale / cur.scale;
      scheduleTransform({
        scale: nextScale,
        x: pointerX - (pointerX - cur.x) * ratio,
        y: pointerY - (pointerY - cur.y) * ratio,
      });
    };

    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, [fullscreen, scheduleTransform]);

  const stepZoom = (factor: number) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const cx = viewport.clientWidth / 2;
    const cy = viewport.clientHeight / 2;
    const cur = transformRef.current;
    const nextScale = Math.max(
      MIN_SCALE,
      Math.min(MAX_SCALE, cur.scale * factor),
    );
    const ratio = nextScale / cur.scale;
    scheduleTransform({
      scale: nextScale,
      x: cx - (cx - cur.x) * ratio,
      y: cy - (cy - cur.y) * ratio,
    });
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    dragRef.current = {
      active: true,
      moved: false,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: transformRef.current.x,
      origY: transformRef.current.y,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag.active || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 4) {
      drag.moved = true;
      viewportRef.current?.classList.add("dragging");
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    }
    if (!drag.moved) return;
    scheduleTransform({
      ...transformRef.current,
      x: drag.origX + dx,
      y: drag.origY + dy,
    });
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag.active || drag.pointerId !== e.pointerId) return;
    drag.active = false;
    viewportRef.current?.classList.remove("dragging");
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleTileSelect = useCallback(
    (localPath: string) => {
      if (dragRef.current.moved) return;
      onSelectFile(localPath);
    },
    [onSelectFile],
  );

  const handleHoverTile = useCallback((tile: CarvedTile | null) => {
    hoverSetterRef.current(tile);
  }, []);

  const registerHoverSetter = useCallback(
    (fn: (tile: CarvedTile | null) => void) => {
      hoverSetterRef.current = fn;
    },
    [],
  );

  return (
    <div className={`diagram-frame ${fullscreen ? "fullscreen" : ""}`}>
      <div className="diagram-subbar">
        {pocketLegend.length > 0 ? (
          <div
            className="diagram-legend"
            role="group"
            aria-label="Subsystem color legend"
          >
            {pocketLegend.map((pocket) => {
              const isPinned = pinnedPocketId === pocket.id;
              return (
                <button
                  key={pocket.id}
                  type="button"
                  className={`legend-pill ${isPinned ? "pinned" : ""}`}
                  onMouseEnter={() => setActivePocketId(pocket.id)}
                  onMouseLeave={() => setActivePocketId(null)}
                  onClick={() =>
                    setPinnedPocketId((curr) =>
                      curr === pocket.id ? null : pocket.id,
                    )
                  }
                  title={`Highlight ${pocket.label} subsystem (click to toggle filter)`}
                >
                  <span
                    className="legend-dot"
                    style={{ background: pocket.swatch }}
                    aria-hidden="true"
                  />
                  <span>{pocket.label}</span>
                  <span className="legend-count">{pocket.count}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div />
        )}

        <div
          className="diagram-controls"
          role="toolbar"
          aria-label="Diagram controls"
        >
          <button type="button" onClick={() => stepZoom(1.2)} title="Zoom in">
            <ZoomIn size={15} />
          </button>
          <span ref={zoomLabelRef} className="zoom-label">
            100%
          </span>
          <button
            type="button"
            onClick={() => stepZoom(1 / 1.2)}
            title="Zoom out"
          >
            <ZoomOut size={15} />
          </button>
          <button
            type="button"
            onClick={fitToView}
            title="Fit diagram to frame"
          >
            <RotateCcw size={14} /> Fit
          </button>
          <button
            type="button"
            onClick={() =>
              scheduleTransform({ ...transformRef.current, scale: 1 })
            }
            title="Reset zoom to 100%"
          >
            1:1
          </button>
          <button
            type="button"
            className={mergeEdges ? "active" : ""}
            onClick={() => setMergeEdges((v) => !v)}
            title="Toggle ELK edge trunk merging for dense diagrams"
          >
            <GitMerge size={14} /> Bus
          </button>
          <button
            type="button"
            onClick={() => setFullscreen((v) => !v)}
            title={fullscreen ? "Exit fullscreen (Esc)" : "Expand fullscreen"}
          >
            {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        </div>
      </div>

      <div
        ref={viewportRef}
        className="diagram-viewport e6-slab-viewport"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        {rendering && !geometry && (
          <div className="empty-state">
            <Expand size={22} className="spin" />
            <p>Carving architecture diagram with ELK...</p>
          </div>
        )}
        {renderError && (
          <div style={{ padding: 24 }}>
            <div className="error-banner">{renderError}</div>
          </div>
        )}
        {geometry && (
          <div ref={stageRef} className="diagram-stage">
            <div ref={svgContainerRef}>
              <CarvedDiagram
                geometry={geometry}
                hidden={hiddenIds}
                reading
                onSelectFile={handleTileSelect}
                onHoverTile={handleHoverTile}
              />
            </div>
          </div>
        )}
      </div>

      <HoverStatusBar
        fullscreen={fullscreen}
        registerSetter={registerHoverSetter}
      />
    </div>
  );
}
