// Visual viewport + safe-area metrics for the phone sheet: on-screen keyboard offset and insets.
import { signal } from "@preact/signals";

/** Height of the visual viewport (shrinks when the on-screen keyboard is shown). */
export const visualHeight = signal(typeof window === "undefined" ? 800 : (window.visualViewport?.height ?? window.innerHeight));
/** Distance between the bottom of the layout viewport and the bottom of the visual viewport (keyboard height on iOS). */
export const keyboardOffset = signal(0);
export const safeTop = signal(0);
export const safeBottom = signal(0);

let probe: HTMLElement | null = null;

function measureInsets(): void {
  if (!probe) {
    probe = document.createElement("div");
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText =
      "position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;" +
      // Window Controls Overlay (desktop PWA): the title bar strip is as off-limits as a notch.
      "padding-top:max(env(safe-area-inset-top,0px),env(titlebar-area-height,0px));padding-bottom:env(safe-area-inset-bottom,0px)";
    document.body.append(probe);
  }
  const cs = getComputedStyle(probe);
  safeTop.value = parseFloat(cs.paddingTop) || 0;
  safeBottom.value = parseFloat(cs.paddingBottom) || 0;
}

function measure(): void {
  const vv = window.visualViewport;
  const h = vv?.height ?? window.innerHeight;
  visualHeight.value = h;
  const off = vv ? window.innerHeight - (vv.offsetTop + vv.height) : 0;
  // Ignore sub-pixel noise and browser-chrome animations; a keyboard is well over 60 px.
  keyboardOffset.value = off > 60 ? Math.round(off) : 0;
  measureInsets();
}

let started = false;
/** Start tracking (idempotent). Called when the phone sheet mounts. */
export function startViewportTracking(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  measure();
  window.addEventListener("resize", measure);
  window.addEventListener("orientationchange", () => setTimeout(measure, 150));
  window.visualViewport?.addEventListener("resize", measure);
  window.visualViewport?.addEventListener("scroll", measure);
}
