// State of the AI panel in a pane window (docs/LLM.md A.6): where it sits (a dock under the notes editor, a
// sidebar at the far right of the window, or only in its own window), shown/hidden, the dock's height and the sidebar's width, kept in
// localStorage `pdf-reviewer:ai-dock`; plus which job cards are expanded (this page load only).
// DOM-light and loaded eagerly (ai/menu.ts imports it for "Show AI panel" and Alt+I).
import { computed, effect, signal } from "@preact/signals";
import { isPhone, isPortrait, isTablet } from "../../mobile/device";
import { closeAiPanelWindow, isAiPanelWindow, openAiPanelWindow, panelWindowOpen, setDockBackHandler } from "../bridge";
import { lastEnqueued, type AiJob } from "../jobs";

export const DOCK_STORAGE_KEY = "pdf-reviewer:ai-dock";
/** Height of the expanded dock body in CSS px (the bar above it is not included). */
export const DOCK_MIN_HEIGHT = 96;
export const DOCK_DEFAULT_HEIGHT = 260;
/** Room the notes editor keeps above an expanded dock. */
export const EDITOR_MIN_HEIGHT = 120;
/** Width of the right sidebar in CSS px (resize handle included); at most SIDE_MAX_SHARE of the window. */
export const SIDE_MIN_WIDTH = 260;
export const SIDE_DEFAULT_WIDTH = 360;
export const SIDE_MAX_SHARE = 0.5;

/**
 * Where the AI panel sits in a pane window: under the notes editor, a sidebar at the right of the window, or
 * "window": never in the editor window at all, only in the separate AI panel window (opened by "Show AI panel"
 * and by every new AI task).
 */
export type AiPanelPlace = "bottom" | "side" | "window";

export interface DockState {
  /** The panel is showing (expanded dock, or visible sidebar). */
  open: boolean;
  height: number;
  place: AiPanelPlace;
  width: number;
}

const DEFAULTS: DockState = { open: false, height: DOCK_DEFAULT_HEIGHT, place: "bottom", width: SIDE_DEFAULT_WIDTH };

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Parse the stored state; older entries ({open, height}) and junk fall back to the defaults field by field. */
export function parseDockState(raw: string | null): DockState {
  if (!raw) return { ...DEFAULTS };
  try {
    const v = JSON.parse(raw) as Partial<Record<keyof DockState, unknown>> | null;
    if (!v || typeof v !== "object") return { ...DEFAULTS };
    return {
      open: typeof v.open === "boolean" ? v.open : DEFAULTS.open,
      height: finite(v.height) ? Math.max(DOCK_MIN_HEIGHT, Math.round(v.height)) : DEFAULTS.height,
      place: v.place === "side" || v.place === "window" ? v.place : "bottom",
      width: finite(v.width) ? Math.max(SIDE_MIN_WIDTH, Math.round(v.width)) : DEFAULTS.width,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function read(): DockState {
  try {
    return parseDockState(typeof localStorage === "undefined" ? null : localStorage.getItem(DOCK_STORAGE_KEY));
  } catch {
    return { ...DEFAULTS };
  }
}

const initial = read();
export const dockOpen = signal<boolean>(initial.open);
export const dockHeight = signal<number>(initial.height);
/** The chosen placement (kept even where it cannot apply; see panelPlace). */
export const dockPlace = signal<AiPanelPlace>(initial.place);
export const sideWidth = signal<number>(initial.width);

function persist(): void {
  try {
    localStorage.setItem(
      DOCK_STORAGE_KEY,
      JSON.stringify({ open: dockOpen.peek(), height: dockHeight.peek(), place: dockPlace.peek(), width: sideWidth.peek() }),
    );
  } catch {
    /* storage unavailable: this page only */
  }
}

export function setDockOpen(open: boolean): void {
  if (dockOpen.peek() === open) return;
  dockOpen.value = open;
  persist();
}

/** Set and store the dock height (a drag previews through dockHeight.value and stores once at the end). */
export function setDockHeight(h: number): void {
  dockHeight.value = Math.max(DOCK_MIN_HEIGHT, Math.round(h));
  persist();
}

/** A right sidebar fits here: not on phones, not in the iPad portrait stacked layout (the dock is used there). */
export const sideAllowed = computed(() => !isPhone.value && !(isTablet.value && isPortrait.value));

/** A separate AI panel window can open here (not on phones: no pop-up windows there, the dock is used). */
export const windowAllowed = computed(() => !isPhone.value);

/** Where the panel actually sits in this window. */
export const panelPlace = computed<AiPanelPlace>(() => {
  const place = dockPlace.value;
  if (place === "window") return windowAllowed.value ? "window" : "bottom";
  return place === "side" && sideAllowed.value ? "side" : "bottom";
});

/** The panel is never shown in this window: only in the separate AI panel window. */
const windowOnly = (): boolean => panelPlace.peek() === "window";

/** Move the AI panel (AI menu, AI settings, the panel's own header) and show it there. */
export function setPanelPlace(place: AiPanelPlace): void {
  const was = dockPlace.peek();
  dockPlace.value = place;
  // "Separate window only" opens that window now (this runs from a click, so the pop-up is allowed).
  if (place === "window") {
    if (windowAllowed.peek()) openAiPanelWindow();
  } else {
    // Leaving "separate window only": the panel moves into this window, so the window it had closes (as with
    // "Back to the notes pane" there).
    if (was === "window" && !isAiPanelWindow) closeAiPanelWindow();
    dockOpen.value = true;
  }
  persist();
}

/** Widest the sidebar may be in this window. */
export function sideMaxWidth(): number {
  const w = typeof window === "undefined" ? 1280 : window.innerWidth;
  return Math.max(SIDE_MIN_WIDTH, Math.round(w * SIDE_MAX_SHARE));
}

/** Set and store the sidebar width (a drag previews through sideWidth.value and stores once at the end). */
export function setSideWidth(w: number): void {
  sideWidth.value = Math.max(SIDE_MIN_WIDTH, Math.round(w));
  persist();
}

/** The AI panel is showing in this window (expanded dock or sidebar) or in its own window. */
export function aiPanelShown(): boolean {
  if (panelPlace.value === "window") return panelWindowOpen.value;
  return panelWindowOpen.value || dockOpen.value;
}

/**
 * "Show AI panel" (AI menu, Alt+I): toggles the dock or the sidebar. While the panel has its own window (or may
 * only show there), that window is opened or brought to the front instead (window.open by name; the browser may
 * reload it, which loses nothing).
 */
export function toggleAiPanel(): void {
  if (panelWindowOpen.peek() || windowOnly()) return openAiPanelWindow();
  setDockOpen(!dockOpen.peek());
}

// ---- "separate window only" ----------------------------------------------------------------------

if (typeof window !== "undefined" && !isAiPanelWindow) {
  // A new AI task opens the panel window when the panel may only show there and that window is closed: nothing
  // in the editor window would show the task otherwise. Tasks start from a click or a dialog's button, so the
  // pop-up is allowed; if the browser blocks it anyway, "Show AI panel" (Alt+I) opens it.
  let seen = lastEnqueued.peek();
  effect(() => {
    const id = lastEnqueued.value;
    if (!id || id === seen) return;
    seen = id;
    if (windowOnly() && !panelWindowOpen.peek()) openAiPanelWindow();
  });
  // "Back to the notes pane" in the panel window leaves "separate window only": the dock opens under the notes.
  setDockBackHandler(() => {
    if (dockPlace.peek() !== "window") return;
    dockPlace.value = "bottom";
    dockOpen.value = true;
    persist();
  });
  // Every app window of this profile follows a placement chosen in another one (one stored setting).
  window.addEventListener("storage", (e) => {
    if (e.key === DOCK_STORAGE_KEY) dockPlace.value = parseDockState(e.newValue).place;
  });
}

// ---- expanded job cards ------------------------------------------------------------------------

/** Explicit expand / collapse choices of the user, by job id (survive the dock collapsing). */
const expandedChoice = signal<ReadonlyMap<string, boolean>>(new Map());

/** Cards start collapsed: the head shows status and a one-line result; details open on demand. */
export function cardExpanded(job: Pick<AiJob, "id">): boolean {
  return expandedChoice.value.get(job.id) ?? false;
}

export function setCardExpanded(id: string, expanded: boolean): void {
  const next = new Map(expandedChoice.peek());
  next.set(id, expanded);
  expandedChoice.value = next;
}

/** Job whose card the panel should scroll to (set by openJobCard). */
export const focusedJob = signal<string | null>(null);

/** Open the dock or sidebar (or the panel window) with this job's card expanded and in view (in this window). */
export function openJobCard(id: string): void {
  setCardExpanded(id, true);
  focusedJob.value = id;
  if (panelWindowOpen.peek() || windowOnly()) openAiPanelWindow();
  else setDockOpen(true);
}
