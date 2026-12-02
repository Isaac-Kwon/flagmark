// AI panel in its own window (docs/LLM.md A.6). The panel window (?view=ai) shows the jobs of every app window of
// this browser profile and sends actions back; the jobs keep running in the window that owns them.
//
// BroadcastChannel "pdf-reviewer:ai", messages { ns: "pdf-reviewer-ai", ...msg }:
//   panel->all   panel-hello {fresh}   boot (fresh: true), then every HEARTBEAT_MS as a heartbeat
//   panel->all   panel-bye              pagehide of the panel window
//   panel->all   dock                   "Back to the notes pane": owners show their dock again; the window closes
//   owner->all   who                    owner boot: an open panel window answers with panel-hello {fresh: true}
//   owner->panel close                  the panel left "separate window only" for this window: the window closes
//   owner->panel jobs {owner, docName, jobs}   the owner's job list (on panel-hello fresh, then on every change)
//   owner->panel gone {owner}            pagehide of an owner window
//   panel->owner act {to, jobId, action} an action on a job (jobs.ts dispatchLocal)
import { effect, signal } from "@preact/signals";
import { windowRole } from "../session/role";
import { aiPanelUrl } from "../session/protocol";
import { withReleaseHint } from "../pwa/releaseHint";
import { dispatchLocal, jobHost, jobs, type AiJob, type JobAction } from "./jobs";

const CHANNEL = "pdf-reviewer:ai";
const NS = "pdf-reviewer-ai";
const HEARTBEAT_MS = 3000;
const LOST_MS = 10_000;
const BROADCAST_THROTTLE_MS = 120;

type Msg =
  | { type: "panel-hello"; fresh: boolean }
  | { type: "panel-bye" }
  | { type: "dock" }
  | { type: "who" }
  | { type: "close" }
  | { type: "jobs"; owner: string; docName: string; jobs: AiJob[] }
  | { type: "gone"; owner: string }
  | { type: "act"; to: string; jobId: string; action: JobAction };

/** Id of this page load; owner id of the jobs this window runs. */
export const windowId: string = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `w${Math.random().toString(36).slice(2)}`;

/** This window is the AI panel window. */
export const isAiPanelWindow = windowRole.kind === "ai";

/** Owner windows: an AI panel window is open (the dock under the notes then stays hidden). */
export const panelWindowOpen = signal(false);

/** Panel window: the jobs of every owner window. */
export const remoteJobs = signal<ReadonlyMap<string, { docName: string; jobs: AiJob[] }>>(new Map());

let channel: BroadcastChannel | null = null;
let lastHello = 0;

function post(msg: Msg): void {
  try {
    channel?.postMessage({ ns: NS, ...msg });
  } catch {
    /* closed channel or uncloneable data: the next change sends again */
  }
}

/** Run an action on a job: here when this window owns it, else in its owner window. */
export function actOn(job: Pick<AiJob, "id" | "owner">, action: JobAction): void {
  if (job.owner === windowId || job.owner === jobHost.windowId) void dispatchLocal(job.id, action);
  else post({ type: "act", to: job.owner, jobId: job.id, action });
}

/** Owner window: the panel window this window opened (closed directly; it may not have loaded yet). */
let openedPanel: Window | null = null;

/** Owner window: open (or focus) the AI panel window. */
export function openAiPanelWindow(): void {
  const w = window.open(withReleaseHint(aiPanelUrl(import.meta.env.BASE_URL)), "pdf-reviewer-ai", "popup,width=460,height=820");
  if (w) openedPanel = w;
  try {
    w?.focus();
  } catch {
    /* ignore */
  }
}

/** Owner window: close the AI panel window (the panel moved back into the app windows). */
export function closeAiPanelWindow(): void {
  // A panel window opened by another app window closes on the message; the one this window opened may not
  // listen yet (still loading), so it is closed directly too.
  post({ type: "close" });
  try {
    if (openedPanel && !openedPanel.closed) openedPanel.close();
  } catch {
    /* ignore */
  }
  openedPanel = null;
  panelWindowOpen.value = false;
}

let onDockBack: (() => void) | null = null;
/** Owner window: what else to do when the panel window asks to go back under the notes (panelState.ts). */
export function setDockBackHandler(fn: () => void): void {
  onDockBack = fn;
}

/** Panel window: put the panel back under the notes and close this window. */
export function dockBack(): void {
  post({ type: "dock" });
  window.close();
}

// ---------------------------------------------------------------------------------------------

let pendingBroadcast: ReturnType<typeof setTimeout> | undefined;
function broadcastJobs(): void {
  if (pendingBroadcast) return;
  pendingBroadcast = setTimeout(() => {
    pendingBroadcast = undefined;
    if (panelWindowOpen.peek()) post({ type: "jobs", owner: windowId, docName: jobHost.docName(), jobs: jobs.peek() });
  }, BROADCAST_THROTTLE_MS);
}

function onOwnerMessage(m: Msg): void {
  switch (m.type) {
    case "panel-hello": {
      lastHello = Date.now();
      const was = panelWindowOpen.peek();
      panelWindowOpen.value = true;
      if (m.fresh || !was) post({ type: "jobs", owner: windowId, docName: jobHost.docName(), jobs: jobs.peek() });
      return;
    }
    case "panel-bye":
      panelWindowOpen.value = false;
      return;
    case "dock":
      panelWindowOpen.value = false;
      onDockBack?.();
      return;
    case "act":
      if (m.to === windowId) void dispatchLocal(m.jobId, m.action);
      return;
  }
}

function onPanelMessage(m: Msg): void {
  switch (m.type) {
    case "who":
      post({ type: "panel-hello", fresh: true });
      return;
    case "close":
      window.close();
      return;
    case "jobs": {
      const next = new Map(remoteJobs.peek());
      next.set(m.owner, { docName: m.docName, jobs: m.jobs });
      remoteJobs.value = next;
      return;
    }
    case "gone": {
      if (!remoteJobs.peek().has(m.owner)) return;
      const next = new Map(remoteJobs.peek());
      next.delete(m.owner);
      remoteJobs.value = next;
      return;
    }
  }
}

let started = false;
/** Called once at startup in every window (ai/host.ts). */
export function initAiBridge(): void {
  if (!isAiPanelWindow) jobHost.windowId = windowId;
  if (started || typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  started = true;
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (e: MessageEvent) => {
    const d = e.data as { ns?: unknown } & Msg;
    if (!d || d.ns !== NS) return;
    if (isAiPanelWindow) onPanelMessage(d);
    else onOwnerMessage(d);
  };
  if (isAiPanelWindow) {
    post({ type: "panel-hello", fresh: true });
    setInterval(() => post({ type: "panel-hello", fresh: false }), HEARTBEAT_MS);
    window.addEventListener("pagehide", () => post({ type: "panel-bye" }));
    return;
  }
  post({ type: "who" });
  effect(() => {
    jobs.value;
    broadcastJobs();
  });
  effect(() => {
    if (panelWindowOpen.value) broadcastJobs();
  });
  // A panel window that vanished without pagehide (crash, killed process): show the dock again.
  setInterval(() => {
    if (panelWindowOpen.peek() && Date.now() - lastHello > LOST_MS) panelWindowOpen.value = false;
  }, HEARTBEAT_MS);
  window.addEventListener("pagehide", () => post({ type: "gone", owner: windowId }));
}
