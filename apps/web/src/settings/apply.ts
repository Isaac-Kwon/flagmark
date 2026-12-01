// Applies settings to the page: the line-number overlay signal of the PDF viewer. Root attributes (theme,
// accent, contrast, font scale) are applied by app/theme.ts, which main.tsx imports first.
// Imported once (notes/lifecycle.ts).
import { effect } from "@preact/signals";
import { lineOverlayEnabled } from "../pdf/viewer";
import { settings, updateSettings } from "./store";
import "../app/theme";
import "./settings.css";

let started = false;
export function initSettingsEffects(): void {
  if (started || typeof document === "undefined") return;
  started = true;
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
