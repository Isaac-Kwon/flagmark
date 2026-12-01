// State of the AI dock under the notes editor (docs/LLM.md A.6): open/collapsed and its height, kept in
// localStorage `pdf-reviewer:ai-dock`; plus which job cards are expanded (this page load only).
// DOM-light and loaded eagerly (ai/menu.ts imports it for "Show AI panel" and Alt+I).
import { effect, signal } from "@preact/signals";
import { isAiPanelWindow, openAiPanelWindow, panelWindowOpen } from "../bridge";
import { isActive, lastEnqueued, type AiJob } from "../jobs";

export const DOCK_STORAGE_KEY = "pdf-reviewer:ai-dock";
/** Height of the expanded dock body in CSS px (the bar above it is not included). */
export const DOCK_MIN_HEIGHT = 96;
export const DOCK_DEFAULT_HEIGHT = 260;
/** Room the notes editor keeps above an expanded dock. */
export const EDITOR_MIN_HEIGHT = 120;

interface Stored {
  open: boolean;
  height: number;
}

function read(): Stored {
  const d: Stored = { open: false, height: DOCK_DEFAULT_HEIGHT };
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(DOCK_STORAGE_KEY);
    if (!raw) return d;
    const v = JSON.parse(raw) as Partial<Stored>;
    return {
      open: typeof v.open === "boolean" ? v.open : d.open,
      height: typeof v.height === "number" && Number.isFinite(v.height) ? Math.max(DOCK_MIN_HEIGHT, Math.round(v.height)) : d.height,
    };
  } catch {
    return d;
  }
}

const initial = read();
export const dockOpen = signal<boolean>(initial.open);
export const dockHeight = signal<number>(initial.height);

function persist(): void {
  try {
    localStorage.setItem(DOCK_STORAGE_KEY, JSON.stringify({ open: dockOpen.peek(), height: dockHeight.peek() }));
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

/** The AI panel is showing in this window (expanded dock) or in its own window. */
export function aiPanelShown(): boolean {
  return panelWindowOpen.value || dockOpen.value;
}

/**
 * "Show AI panel" (AI menu, Alt+I): toggles the dock. While the panel has its own window, that window is
 * brought to the front instead (window.open by name; the browser may reload it, which loses nothing).
 */
export function toggleAiPanel(): void {
  if (panelWindowOpen.peek()) return openAiPanelWindow();
  setDockOpen(!dockOpen.peek());
}

// ---- expanded job cards ------------------------------------------------------------------------

/** Explicit expand / collapse choices of the user, by job id (survive the dock collapsing). */
const expandedChoice = signal<ReadonlyMap<string, boolean>>(new Map());

/** A card is expanded by default while its job runs, when its result is new, or right after it was queued. */
export function cardExpanded(job: Pick<AiJob, "id" | "status" | "seen">): boolean {
  const c = expandedChoice.value.get(job.id);
  if (c !== undefined) return c;
  return isActive(job) || !job.seen || lastEnqueued.value === job.id;
}

export function setCardExpanded(id: string, expanded: boolean): void {
  const next = new Map(expandedChoice.peek());
  next.set(id, expanded);
  expandedChoice.value = next;
}

// ---- auto-expand -------------------------------------------------------------------------------

// A job queued in this window opens the dock (unless the panel has its own window, which shows it anyway).
if (!isAiPanelWindow) {
  let prev = lastEnqueued.peek();
  effect(() => {
    const id = lastEnqueued.value;
    if (id && id !== prev && !panelWindowOpen.peek()) setDockOpen(true);
    prev = id;
  });
}
