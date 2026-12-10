import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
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
import {
  classifyNodeRole,
  NODE_ROLE_ORDER,
  NODE_ROLES,
  type NodeRoleId,
} from "../../shared/node-roles";
import type { DiagramGraphNode } from "../../shared/types";
import { renderSanitizedMermaidSvg } from "../lib/mermaid-renderer";

interface DiagramCanvasProps {
  mermaidSource: string;
  nodes: DiagramGraphNode[];
  isDark: boolean;
  onSelectFile: (relativePath: string) => void;
  svgContainerRef: RefObject<HTMLDivElement | null>;
}

const MIN_SCALE = 0.2;
const MAX_SCALE = 3.5;

export function DiagramCanvas({
  mermaidSource,
  nodes,
  isDark,
  onSelectFile,
  svgContainerRef,
}: DiagramCanvasProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [svgMarkup, setSvgMarkup] = useState<string>("");
  const [renderError, setRenderError] = useState<string | null>(null);
  const [rendering, setRendering] = useState<boolean>(true);
  const [mergeEdges, setMergeEdges] = useState<boolean>(false);
  const [fullscreen, setFullscreen] = useState<boolean>(false);
  const [hoveredPath, setHoveredPath] = useState<string | null>(null);
  const [hoveredTitle, setHoveredTitle] = useState<string | null>(null);
  const [dimOthers, setDimOthers] = useState<boolean>(false);
  const [activeRole, setActiveRole] = useState<NodeRoleId | null>(null);
  const [pinnedRole, setPinnedRole] = useState<NodeRoleId | null>(null);

  const roleLegend = useMemo(() => {
    const counts = new Map<NodeRoleId, number>();
    for (const node of nodes) {
      const roleId = classifyNodeRole(node);
      counts.set(roleId, (counts.get(roleId) ?? 0) + 1);
    }
    return NODE_ROLE_ORDER.filter((id) => (counts.get(id) ?? 0) > 0).map(
      (id) => ({
        ...NODE_ROLES[id],
        count: counts.get(id) ?? 0,
      }),
    );
  }, [nodes]);

  const [transform, setTransform] = useState({ x: 24, y: 24, scale: 1 });
  const transformRef = useRef(transform);
  transformRef.current = transform;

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
  const [dragging, setDragging] = useState(false);

  // Render sanitized Mermaid SVG with ELK layout
  useEffect(() => {
    let cancelled = false;
    setRendering(true);
    setRenderError(null);

    void renderSanitizedMermaidSvg({
      source: mermaidSource,
      isDark,
      mergeEdges,
    })
      .then((html) => {
        if (cancelled) return;
        setSvgMarkup(html);
        setRendering(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setRenderError(
          error instanceof Error ? error.message : "Failed to render diagram.",
        );
        setRendering(false);
      });

    return () => {
      cancelled = true;
    };
  }, [mermaidSource, isDark, mergeEdges]);

  const fitToView = useCallback(() => {
    const viewport = viewportRef.current;
    const svg = svgContainerRef.current?.querySelector("svg");
    if (!viewport || !svg) return;

    const vw = viewport.clientWidth;
    const vh = viewport.clientHeight;
    if (vw <= 0 || vh <= 0) return;

    const viewBox = svg.viewBox?.baseVal;
    const sw = viewBox && viewBox.width > 0 ? viewBox.width : svg.clientWidth || 800;
    const sh = viewBox && viewBox.height > 0 ? viewBox.height : svg.clientHeight || 500;

    const pad = 16;
    const scale = Math.max(
      MIN_SCALE,
      Math.min(1.3, (vw - pad * 2) / sw, (vh - pad * 2) / sh),
    );
    const x = (vw - sw * scale) / 2;
    const y = Math.max(12, (vh - sh * scale) / 2);

    setTransform({ x, y, scale });
  }, [svgContainerRef]);

  // Fit diagram automatically whenever new SVG renders or fullscreen toggles
  useEffect(() => {
    if (!svgMarkup) return;
    const raf = requestAnimationFrame(() => fitToView());
    return () => cancelAnimationFrame(raf);
  }, [svgMarkup, fullscreen, fitToView]);

  // Re-fit when container is resized (window resize or vertical drag handle)
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !svgMarkup || typeof ResizeObserver === "undefined") return;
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
  }, [svgMarkup, fitToView]);

  // Escape exits fullscreen
  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen]);

  // Ctrl/Cmd + wheel zoom (or plain wheel in fullscreen)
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
      setTransform({
        scale: nextScale,
        x: pointerX - (pointerX - cur.x) * ratio,
        y: pointerY - (pointerY - cur.y) * ratio,
      });
    };

    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, [fullscreen]);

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
    setTransform({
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
      setDragging(true);
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    }
    if (!drag.moved) return;
    setTransform((prev) => ({
      ...prev,
      x: drag.origX + dx,
      y: drag.origY + dy,
    }));
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag.active || drag.pointerId !== e.pointerId) return;
    drag.active = false;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  // Highlight connected edges & nodes on hover (inspired by GitDiagram's channel pour)
  const clearHighlights = useCallback(() => {
    const svg = svgContainerRef.current?.querySelector("svg");
    if (!svg) return;
    for (const el of svg.querySelectorAll(".hl-active")) {
      el.classList.remove("hl-active");
    }
    setDimOthers(false);
    setHoveredPath(null);
    setHoveredTitle(null);
  }, [svgContainerRef]);

  const handleSvgPointerOver = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (dragRef.current.active) return;
    const target = e.target instanceof Element ? e.target : null;
    const nodeEl = target?.closest<SVGGElement>("g.node");
    if (!nodeEl) {
      if (dimOthers || hoveredPath) clearHighlights();
      return;
    }

    const anchor = nodeEl.closest<Element>("a[data-local-path]");
    const localPath = anchor?.getAttribute("data-local-path") ?? null;
    const labelText =
      nodeEl.querySelector("text")?.textContent?.trim() ?? null;
    setHoveredPath(localPath);
    setHoveredTitle(labelText);

    const svg = svgContainerRef.current?.querySelector("svg");
    if (!svg) return;
    const rawId = nodeEl.id || "";
    const match = /(node_[a-z][a-z0-9_]*)/.exec(rawId);
    const mermaidId = match?.[1];
    if (!mermaidId) return;

    for (const el of svg.querySelectorAll(".hl-active")) {
      el.classList.remove("hl-active");
    }
    nodeEl.classList.add("hl-active");

    const neighborIds = new Set<string>([mermaidId]);
    let foundEdges = 0;

    for (const link of svg.querySelectorAll("path.flowchart-link")) {
      const edgeId = link.getAttribute("data-id") || link.id || "";
      if (edgeId.includes(`_${mermaidId}_`) || edgeId.startsWith(`L_${mermaidId}_`) || edgeId.endsWith(`_${mermaidId}`)) {
        foundEdges += 1;
        link.classList.add("hl-active");
        link.closest(".edgePath")?.classList.add("hl-active");
        for (const label of svg.querySelectorAll("g.edgeLabel")) {
          const dataId = label.querySelector("[data-id]")?.getAttribute("data-id");
          if (dataId && dataId === edgeId) {
            label.classList.add("hl-active");
          }
        }
        // Highlight connected neighbor node
        const parts = edgeId.match(/node_[a-z][a-z0-9_]*/g) ?? [];
        for (const p of parts) neighborIds.add(p);
      }
    }

    if (foundEdges > 0) {
      for (const n of svg.querySelectorAll("g.node")) {
        const m = /(node_[a-z][a-z0-9_]*)/.exec(n.id || "");
        if (m?.[1] && neighborIds.has(m[1])) {
          n.classList.add("hl-active");
        }
      }
      setDimOthers(true);
    } else {
      setDimOthers(false);
    }
  };

  const handleSvgClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const target = e.target instanceof Element ? e.target : null;
    const anchor = target?.closest<Element>("a[data-local-path]");
    if (!anchor) return;
    e.preventDefault();
    if (dragRef.current.moved) return;
    const localPath = anchor.getAttribute("data-local-path");
    if (localPath) {
      onSelectFile(localPath);
    }
  };

  // Highlight all nodes belonging to a hovered or pinned legend role
  const effectiveRole = pinnedRole ?? activeRole;
  useEffect(() => {
    const svg = svgContainerRef.current?.querySelector("svg");
    if (!svg) return;
    if (!effectiveRole) {
      for (const el of svg.querySelectorAll(".hl-role")) {
        el.classList.remove("hl-role");
      }
      return;
    }
    const targetClass = NODE_ROLES[effectiveRole].mermaidClass;
    for (const n of svg.querySelectorAll("g.node")) {
      if (n.classList.contains(targetClass)) n.classList.add("hl-role");
      else n.classList.remove("hl-role");
    }
  }, [effectiveRole, svgMarkup, svgContainerRef]);

  // Reset pinned role when diagram changes
  useEffect(() => {
    setPinnedRole(null);
    setActiveRole(null);
  }, [mermaidSource]);

  return (
    <div className={`diagram-frame ${fullscreen ? "fullscreen" : ""}`}>
      <div className="diagram-subbar">
        {roleLegend.length > 0 ? (
          <div
            className="diagram-legend"
            role="group"
            aria-label="Node color legend by type"
          >
            {roleLegend.map((role) => {
              const isPinned = pinnedRole === role.id;
              return (
                <button
                  key={role.id}
                  type="button"
                  className={`legend-pill ${isPinned ? "pinned" : ""}`}
                  onMouseEnter={() => setActiveRole(role.id)}
                  onMouseLeave={() => setActiveRole(null)}
                  onClick={() =>
                    setPinnedRole((curr) => (curr === role.id ? null : role.id))
                  }
                  title={`Highlight ${role.label} nodes (click to toggle filter)`}
                >
                  <span
                    className="legend-dot"
                    style={{ background: role.swatch }}
                    aria-hidden="true"
                  />
                  <span>{role.label}</span>
                  <span className="legend-count">{role.count}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div />
        )}

        <div className="diagram-controls" role="toolbar" aria-label="Diagram controls">
          <button type="button" onClick={() => stepZoom(1.2)} title="Zoom in">
            <ZoomIn size={15} />
          </button>
          <span className="zoom-label">{Math.round(transform.scale * 100)}%</span>
          <button type="button" onClick={() => stepZoom(1 / 1.2)} title="Zoom out">
            <ZoomOut size={15} />
          </button>
          <button type="button" onClick={fitToView} title="Fit diagram to frame">
            <RotateCcw size={14} /> Fit
          </button>
          <button
            type="button"
            onClick={() =>
              setTransform((prev) => ({ ...prev, scale: 1 }))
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
        className={`diagram-viewport ${dragging ? "dragging" : ""}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onMouseLeave={clearHighlights}
      >
        {rendering && !svgMarkup && (
          <div className="empty-state">
            <Expand size={22} className="spin" />
            <p>Laying out diagram with ELK...</p>
          </div>
        )}
        {renderError && (
          <div style={{ padding: 24 }}>
            <div className="error-banner">{renderError}</div>
          </div>
        )}
        <div
          ref={stageRef}
          className={`diagram-stage ${dimOthers ? "dim-others" : ""} ${effectiveRole ? "dim-by-role" : ""}`}
          style={{
            transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
          }}
          onMouseMove={handleSvgPointerOver}
          onClick={handleSvgClick}
        >
          <div
            ref={svgContainerRef}
            dangerouslySetInnerHTML={{ __html: svgMarkup }}
          />
        </div>
      </div>

      <div className="diagram-hover-bar">
        {hoveredPath ? (
          <>
            <FileCode2 size={14} />
            <span>{hoveredTitle ? `${hoveredTitle} · ` : ""}</span>
            <code>{hoveredPath}</code>
            <span>(click to inspect)</span>
          </>
        ) : (
          <span>
            Click a node to inspect local file · Drag to pan ·{" "}
            {fullscreen ? "Scroll" : "Ctrl/⌘ + Scroll"} to zoom
          </span>
        )}
      </div>
    </div>
  );
}
