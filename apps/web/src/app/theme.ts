// Appearance boot (docs/DESIGN.md "Theme and accent"): imported FIRST in main.tsx so <html> carries the stored
// theme / accent / contrast / font scale / interface size before the first render (no flash). The static skeleton in
// index.html (before any JS; CSP forbids inline scripts) follows prefers-color-scheme through tokens.css.
import { computed, effect } from "@preact/signals";
import { THEME_MODES, type ThemeMode } from "../settings/schema";
import { settings, updateSettings } from "../settings/store";
import { windowRole } from "../session/role";
import { coarsePointer } from "../mobile/device";

export const themeMode = computed<ThemeMode>(() => settings.value.theme);

/** Next mode for the toolbar toggle: system → light → dark → system. */
export function nextThemeMode(m: ThemeMode): ThemeMode {
  return THEME_MODES[(THEME_MODES.indexOf(m) + 1) % THEME_MODES.length];
}

export function cycleTheme(): void {
  updateSettings({ theme: nextThemeMode(settings.peek().theme) });
}

/** "rgb(r, g, b)" → "#rrggbb"; anything else (color(srgb …), keywords) goes through a 1×1 canvas. */
function toHex(css: string): string | null {
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(css);
  let rgb: number[] | null = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  if (!rgb) {
    const ctx = document.createElement("canvas").getContext?.("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    rgb = Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3));
  }
  return `#${rgb.map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

let probe: HTMLElement | null = null;
/**
 * Keep <meta name="theme-color"> (browser / PWA title bar, window buttons over the Window Controls Overlay, iOS
 * status bar) in step with the menubar, the topmost strip of the app, so the title bar and the menubar read as one
 * band. The full-view window has no menubar: there its toolbar is the top strip. The token may be a color-mix(), so
 * it is resolved through a probe element.
 */
function syncThemeColor(): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta || !document.body) return;
  if (!probe) {
    probe = document.createElement("span");
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText = "position:fixed;width:0;height:0;visibility:hidden;pointer-events:none;background:" + (windowRole.kind === "viewer" || windowRole.kind === "ai" ? "var(--toolbar-bg)" : "var(--menubar-bg-solid,var(--menubar-bg))");
  }
  if (!probe.isConnected) document.body.append(probe);
  const v = toHex(getComputedStyle(probe).backgroundColor);
  if (v) meta.content = v;
}

let started = false;
export function initAppearance(): void {
  if (started || typeof document === "undefined") return;
  started = true;
  const root = document.documentElement;
  effect(() => {
    const s = settings.value;
    root.dataset.theme = s.theme;
    root.dataset.accent = s.accent;
    root.dataset.style = s.uiStyle; // professional | fancy | minimal (app/styles/*.css); --toolbar-bg below follows it
    root.style.setProperty("--font-scale", String(s.fontScale));
    // Interface size: zoom the whole page; the PDF pane undoes it (pdf.css, app/zoom.ts). Touch devices have pinch
    // zoom and the system text size instead, and their sheet / drag code does not convert coordinates.
    const ui = coarsePointer.value ? 1 : s.uiScale;
    root.style.setProperty("--ui-scale", String(ui));
    root.style.zoom = ui === 1 ? "" : String(ui);
    if (s.highContrast) root.dataset.contrast = "high";
    else delete root.dataset.contrast;
    syncThemeColor();
  });
  // "system": the OS switching light/dark changes the toolbar colour too.
  if (typeof matchMedia === "function") matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => syncThemeColor());
}

initAppearance();
