import type { Measure, MeasureKind } from "./carved-geometry";

const MAX_CACHE = 4_000;

export function createTextMeasure(size = 1): Promise<Measure> {
  const host = document.createElement("div");
  host.className = "e6-measure e6-plane";
  host.style.setProperty("--carve-text", String(size));
  host.setAttribute("aria-hidden", "true");
  host.style.contain = "layout style";
  document.body.appendChild(host);

  const probe = (kind: MeasureKind) => {
    const wrapper = document.createElement("div");
    const element = document.createElement(
      kind === "title" ? "b" : kind === "file" ? "small" : "span",
    );
    if (kind === "title" || kind === "file") wrapper.className = "e6-tile";
    else element.className = kind === "label" ? "e6-label" : "e6-group-name";
    wrapper.style.cssText = "position:static;display:block;padding:0";
    element.style.cssText =
      "position:static;display:inline-block;padding:0;overflow:visible";
    wrapper.appendChild(element);
    host.appendChild(wrapper);
    return element;
  };

  const probes: Record<MeasureKind, HTMLElement> = {
    title: probe("title"),
    file: probe("file"),
    label: probe("label"),
    group: probe("group"),
  };

  const ready =
    typeof document.fonts?.ready !== "undefined"
      ? document.fonts.ready.catch(() => undefined)
      : Promise.resolve();

  return ready.then(() => {
    const cache = new Map<string, number>();
    const fn: Measure = (text: string, kind: MeasureKind) => {
      if (!host.isConnected) document.body.appendChild(host);
      const key = `${kind}\u0000${text}`;
      let width = cache.get(key);
      if (width === undefined) {
        const probeEl = probes[kind];
        probeEl.textContent = text;
        width = probeEl.getBoundingClientRect().width;
        if (cache.size >= MAX_CACHE) {
          const oldest = cache.keys().next().value;
          if (oldest !== undefined) cache.delete(oldest);
        }
        cache.set(key, width);
      }
      return width;
    };
    fn.size = size;
    return fn;
  });
}
