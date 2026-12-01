// Applies settings to the page: font scale / contrast as CSS variables on :root, and the line-number
// overlay signal of the PDF viewer. Imported once (notes/lifecycle.ts).
import { effect } from "@preact/signals";
import { lineOverlayEnabled } from "../pdf/viewer";
import { settings, updateSettings } from "./store";
import "./settings.css";

let started = false;
export function initSettingsEffects(): void {
  if (started || typeof document === "undefined") return;
  started = true;
  const root = document.documentElement;
  effect(() => {
    const s = settings.value;
    root.style.setProperty("--font-scale", String(s.fontScale));
    if (s.highContrast) root.dataset.contrast = "high";
    else delete root.dataset.contrast;
  });
  // settings -> viewer
  effect(() => {
    const v = settings.value.lineOverlay;
    if (v !== null && lineOverlayEnabled.peek() !== v) lineOverlayEnabled.value = v;
  });
  // viewer -> settings (the toolbar toggle); the first run only subscribes.
  let first = true;
  effect(() => {
    const v = lineOverlayEnabled.value;
    if (first) {
      first = false;
      return;
    }
    if (settings.peek().lineOverlay !== v) updateSettings({ lineOverlay: v });
  });
}

initSettingsEffects();
