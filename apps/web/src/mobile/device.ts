// Device classes (§2.2/§2.3). Decided by viewport width and input type, never by user agent.
//   phone   = width < 768
//   tablet  = coarse pointer and width >= 768
//   desktop = everything else
// Everything is a signal so layouts and feature gates react to resize / rotation.
import { computed, signal } from "@preact/signals";

export type DeviceClass = "phone" | "tablet" | "desktop";

export const PHONE_MAX_WIDTH = 767;
/** Coarse-pointer viewports shorter than this are phones in landscape (no iPad is this short). */
export const PHONE_LANDSCAPE_MAX_HEIGHT = 500;

const coarseQuery = typeof matchMedia === "function" ? matchMedia("(pointer: coarse)") : null;

/** Layout viewport size in CSS pixels. */
export const viewportWidth = signal(typeof window === "undefined" ? 1280 : window.innerWidth);
export const viewportHeight = signal(typeof window === "undefined" ? 800 : window.innerHeight);
/** `(pointer: coarse)` matches (touch-first device). */
export const coarsePointer = signal(coarseQuery?.matches ?? false);

export const deviceClass = computed<DeviceClass>(() => {
  if (viewportWidth.value <= PHONE_MAX_WIDTH) return "phone";
  // A phone held in landscape (e.g. 844x390) is still a phone: the two-pane split would be unusably short.
  if (coarsePointer.value && viewportHeight.value < PHONE_LANDSCAPE_MAX_HEIGHT) return "phone";
  return coarsePointer.value ? "tablet" : "desktop";
});

/** True below 768 CSS px wide: bottom Notes sheet layout, reduced feature set (§2.3). */
export const isPhone = computed(() => deviceClass.value === "phone");
/** Coarse pointer and >= 768 px wide (iPad): desktop-like split, no pane detach. */
export const isTablet = computed(() => deviceClass.value === "tablet");
/** Phone or tablet: no pane detach, touch affordances. */
export const isMobile = computed(() => deviceClass.value !== "desktop");
/** Taller than wide (tablet portrait stacks the panes). */
export const isPortrait = computed(() => viewportHeight.value > viewportWidth.value);

function measure(): void {
  viewportWidth.value = window.innerWidth;
  viewportHeight.value = window.innerHeight;
  coarsePointer.value = coarseQuery?.matches ?? false;
}

if (typeof window !== "undefined") {
  window.addEventListener("resize", measure);
  window.addEventListener("orientationchange", measure);
  coarseQuery?.addEventListener?.("change", measure);
  const sync = () => {
    document.documentElement.dataset.device = deviceClass.value;
  };
  sync();
  deviceClass.subscribe(sync);
}
