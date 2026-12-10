const PNG_EXPORT_SCALE = 4;
const MAX_PNG_EXPORT_DIMENSION = 16_000;
const MAX_PNG_EXPORT_PIXELS = 100_000_000;
const SVG_NS = "http://www.w3.org/2000/svg";

function slugify(value: string): string {
  return (
    value
      .replace(/[^\w.-]+/g, "-")
      .replace(/^[.-]+|[.-]+$/g, "")
      .toLowerCase() || "local"
  );
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.download = filename;
  anchor.href = url;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function downloadTextFile(
  content: string,
  filename: string,
  mime = "text/plain;charset=utf-8",
): void {
  downloadBlob(new Blob([content], { type: mime }), filename);
}

function getSvgDimensions(svgElement: SVGSVGElement): {
  width: number;
  height: number;
} {
  const viewBox = svgElement.viewBox?.baseVal;
  if (viewBox && viewBox.width > 0 && viewBox.height > 0) {
    return { width: viewBox.width, height: viewBox.height };
  }
  const bbox = svgElement.getBBox();
  return {
    width: Math.max(1, bbox.width),
    height: Math.max(1, bbox.height),
  };
}

function serializeStandaloneSvg(
  svgElement: SVGSVGElement,
  width: number,
  height: number,
  scale: number,
): string {
  const clone = svgElement.cloneNode(true) as SVGSVGElement;
  for (const prop of ["width", "height", "max-width", "transform"]) {
    clone.style.removeProperty(prop);
  }
  if (!clone.getAttribute("viewBox")) {
    clone.setAttribute("viewBox", `0 0 ${width} ${height}`);
  }
  clone.setAttribute("xmlns", SVG_NS);
  clone.setAttribute("width", String(Math.ceil(width * scale)));
  clone.setAttribute("height", String(Math.ceil(height * scale)));
  return new XMLSerializer().serializeToString(clone);
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode diagram SVG."));
    img.src = url;
  });
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode PNG image."));
    }, "image/png");
  });
}

export async function exportSvgAsPng(
  svgElement: SVGSVGElement,
  backgroundColor: string,
  projectName: string,
): Promise<void> {
  const { width, height } = getSvgDimensions(svgElement);
  const pad = 28;
  const fullW = width + pad * 2;
  const fullH = height + pad * 2;

  let scale = Math.min(
    PNG_EXPORT_SCALE,
    MAX_PNG_EXPORT_DIMENSION / fullW,
    MAX_PNG_EXPORT_DIMENSION / fullH,
    Math.sqrt(MAX_PNG_EXPORT_PIXELS / (fullW * fullH)),
  );
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new Error("Diagram is too large to export as PNG.");
  }

  for (;;) {
    try {
      const svgString = serializeStandaloneSvg(svgElement, width, height, scale);
      const svgBlob = new Blob([svgString], {
        type: "image/svg+xml;charset=utf-8",
      });
      const svgUrl = URL.createObjectURL(svgBlob);
      try {
        const img = await loadImage(svgUrl);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(fullW * scale));
        canvas.height = Math.max(1, Math.floor(fullH * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Unable to create 2D export canvas.");
        ctx.fillStyle = backgroundColor;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, pad, pad, width, height);
        const png = await canvasToPng(canvas);
        downloadBlob(png, `${slugify(projectName)}-diagram.png`);
        return;
      } finally {
        URL.revokeObjectURL(svgUrl);
      }
    } catch (error) {
      if (scale / 2 < 1) throw error;
      scale /= 2;
    }
  }
}

export function exportSvgFile(
  svgElement: SVGSVGElement,
  projectName: string,
): void {
  const { width, height } = getSvgDimensions(svgElement);
  const svgString = serializeStandaloneSvg(svgElement, width, height, 1);
  downloadTextFile(
    svgString,
    `${slugify(projectName)}-diagram.svg`,
    "image/svg+xml;charset=utf-8",
  );
}
