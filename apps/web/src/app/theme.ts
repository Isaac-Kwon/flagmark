// Appearance boot (docs/DESIGN.md "Theme and accent"): imported FIRST in main.tsx so <html> carries the stored
// theme / accent / contrast / font scale before the first render (no flash). The static skeleton in
// index.html (before any JS; CSP forbids inline scripts) follows prefers-color-scheme through tokens.css.
import { computed, effect } from "@preact/signals";
import { THEME_MODES, type ThemeMode } from "../settings/schema";
import { settings, updateSettings } from "../settings/store";

export const themeMode = computed<ThemeMode>(() => settings.value.theme);

/** Next mode for the toolbar toggle: system → light → dark → system. */
export function nextThemeMode(m: ThemeMode): ThemeMode {
  return THEME_MODES[(THEME_MODES.indexOf(m) + 1) % THEME_MODES.length];
}

export function cycleTheme(): void {
  updateSettings({ theme: nextThemeMode(settings.peek().theme) });
}

/** Keep <meta name="theme-color"> (browser / PWA title bar) in step with the toolbar colour. */
function syncThemeColor(root: HTMLElement): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) return;
  const v = getComputedStyle(root).getPropertyValue("--toolbar-bg").trim();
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
    if (s.highContrast) root.dataset.contrast = "high";
    else delete root.dataset.contrast;
    syncThemeColor(root);
  });
  // "system": the OS switching light/dark changes the toolbar colour too.
  if (typeof matchMedia === "function") matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => syncThemeColor(root));
}

initAppearance();
