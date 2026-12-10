import DOMPurify from "dompurify";
import type { Mermaid, MermaidConfig } from "mermaid";

const SAFE_LOCAL_CLICK_DIRECTIVE =
  /^\s*click\s+[a-z_][a-z0-9_-]*\s+"#local-file\/[^"\s]+"\s*$/iu;
const CLICK_DIRECTIVE_START = /^click(\s|$)/u;

export function sanitizeMermaidSourceForRender(source: string): string {
  const lines: string[] = [];
  let insideConfigDirective = false;

  for (const line of source.split("\n")) {
    const trimmed = line.trim();
    if (insideConfigDirective) {
      insideConfigDirective = !trimmed.includes("}%%");
      continue;
    }
    if (trimmed.startsWith("%%{")) {
      insideConfigDirective = !trimmed.includes("}%%");
      continue;
    }
    if (
      CLICK_DIRECTIVE_START.test(trimmed) &&
      !SAFE_LOCAL_CLICK_DIRECTIVE.test(line)
    ) {
      continue;
    }
    lines.push(line);
  }
  return lines.join("\n");
}

export function decodeLocalClickHref(href: string | null): string | null {
  if (!href) return null;
  const idx = href.indexOf("#local-file/");
  if (idx === -1) return null;
  const raw = href.slice(idx + "#local-file/".length);
  if (!raw) return null;
  return raw
    .split("/")
    .map((seg) => {
      try {
        return decodeURIComponent(seg);
      } catch {
        return seg;
      }
    })
    .join("/");
}

export function enforceSafeLocalMermaidLinks(root: ParentNode): void {
  for (const anchor of root.querySelectorAll("a")) {
    const rawHref =
      anchor.getAttribute("href") ?? anchor.getAttribute("xlink:href") ?? "";
    const decoded = decodeLocalClickHref(rawHref);
    if (!decoded) {
      anchor.removeAttribute("href");
      anchor.removeAttribute("xlink:href");
      continue;
    }
    anchor.setAttribute("href", rawHref.slice(rawHref.indexOf("#local-file/")));
    anchor.setAttribute("data-local-path", decoded);
    anchor.removeAttribute("xlink:href");
    anchor.removeAttribute("target");
  }
}

export function buildMermaidConfig(params: {
  isDark: boolean;
  mergeEdges?: boolean;
}): MermaidConfig {
  const { isDark, mergeEdges = false } = params;
  const themeVariables = isDark
    ? {
        background: "#131720",
        primaryColor: "#1e2533",
        primaryBorderColor: "#586882",
        primaryTextColor: "#e6ecf7",
        lineColor: "#94a3b8",
        secondaryColor: "#19202d",
        tertiaryColor: "#1d2432",
        clusterBkg: "#161c27",
        clusterBorder: "#334155",
        edgeLabelBackground: "#161c27",
        fontFamily:
          'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      }
    : {
        background: "#f8f7f4",
        primaryColor: "#ffffff",
        primaryBorderColor: "#334155",
        primaryTextColor: "#0f172a",
        lineColor: "#475569",
        secondaryColor: "#f1f5f9",
        tertiaryColor: "#f8fafc",
        clusterBkg: "#f1efe9",
        clusterBorder: "#cbd5e1",
        edgeLabelBackground: "#f8f7f4",
        fontFamily:
          'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      };

  return {
    startOnLoad: false,
    suppressErrorRendering: true,
    securityLevel: "antiscript",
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
      wrappingWidth: 220,
      curve: "linear",
      nodeSpacing: 46,
      rankSpacing: 54,
      padding: 16,
    },
    themeVariables,
  };
}

const SANITIZE_OPTIONS = {
  USE_PROFILES: { html: true, svg: true, svgFilters: true },
  FORBID_TAGS: ["script"],
};

let mermaidPromise: Promise<Mermaid> | null = null;

function loadMermaid(): Promise<Mermaid> {
  mermaidPromise ??= import("mermaid").then(({ default: mermaid }) => mermaid);
  return mermaidPromise;
}

export async function renderSanitizedMermaidSvg(params: {
  source: string;
  isDark: boolean;
  mergeEdges?: boolean;
}): Promise<string> {
  const mermaid = await loadMermaid();
  const safeSource = sanitizeMermaidSourceForRender(params.source);

  mermaid.initialize(
    buildMermaidConfig({
      isDark: params.isDark,
      mergeEdges: params.mergeEdges ?? false,
    }),
  );

  const stage = document.createElement("div");
  stage.setAttribute("aria-hidden", "true");
  stage.style.cssText =
    "position:fixed;left:-99999px;top:0;width:8192px;height:0;overflow:hidden;visibility:hidden;pointer-events:none;";
  document.body.appendChild(stage);

  try {
    const id = `localdiagram_${Math.random().toString(36).slice(2, 10)}`;
    const { svg } = await mermaid.render(id, safeSource, stage);
    const holder = document.createElement("div");
    holder.innerHTML = DOMPurify.sanitize(svg, SANITIZE_OPTIONS);
    enforceSafeLocalMermaidLinks(holder);
    const svgEl = holder.querySelector("svg");
    if (!svgEl) {
      throw new Error("Mermaid returned no SVG output.");
    }
    const vb = svgEl.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
    if (vb && vb.length === 4 && vb[2]! > 0 && vb[3]! > 0) {
      svgEl.setAttribute("width", String(Math.ceil(vb[2]!)));
      svgEl.setAttribute("height", String(Math.ceil(vb[3]!)));
    } else {
      svgEl.removeAttribute("height");
    }
    svgEl.style.maxWidth = "none";
    svgEl.style.display = "block";
    return svgEl.outerHTML;
  } finally {
    stage.remove();
  }
}
