// UI scale (Settings ▸ Appearance ▸ Interface size): CSS `zoom` on <html> (app/theme.ts sets --ui-scale and the
// zoom). Under standardized CSS zoom (Chromium 128+, Firefox 126+), getBoundingClientRect(), getClientRects()
// and MouseEvent.clientX/Y are in viewport pixels, while style lengths of an element under <html> are multiplied by
// the zoom. Code that places a fixed / absolute element from those coordinates converts them with these helpers
// ("layout px"). The PDF scroll container and the area-select layer undo the zoom (pdf.css), so pdf.js and code
// that works only inside them keep plain viewport pixels.

/** The zoom factor of <html> (1 when unset or unsupported). */
export function uiZoom(): number {
  if (typeof document === "undefined") return 1;
  const root = document.documentElement as HTMLElement & { currentCSSZoom?: number };
  const z = root.currentCSSZoom;
  if (typeof z === "number" && z > 0) return z;
  // No currentCSSZoom: compare the visual and the layout width of <body> (the root's client sizes are special-cased).
  const b = document.body;
  const w = b?.offsetWidth ?? 0;
  return b && w > 0 ? b.getBoundingClientRect().width / w || 1 : 1;
}

export interface LayoutRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/** A viewport rect (getBoundingClientRect / getClientRects) in layout px of an element under <html>. */
export function toLayoutRect(r: DOMRectReadOnly, z = uiZoom()): LayoutRect {
  return { left: r.left / z, top: r.top / z, right: r.right / z, bottom: r.bottom / z, width: r.width / z, height: r.height / z };
}

/** el.getBoundingClientRect() in layout px. */
export function layoutRect(el: Element, z = uiZoom()): LayoutRect {
  return toLayoutRect(el.getBoundingClientRect(), z);
}

/** A viewport point (clientX / clientY) in layout px. */
export function layoutPoint(x: number, y: number, z = uiZoom()): { x: number; y: number } {
  return { x: x / z, y: y / z };
}

/** The window's size in layout px. */
export function layoutViewport(z = uiZoom()): { width: number; height: number } {
  return { width: window.innerWidth / z, height: window.innerHeight / z };
}
