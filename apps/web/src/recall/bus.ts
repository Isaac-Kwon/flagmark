// Recall routing (§8.1). Card -> PDF requests are handled by the window that shows the PDF pane, PDF -> card
// requests by the window that shows the Notes pane. With a detached pane those are different windows; the
// session layer then forwards the request over the session channel (protocol.ts "recall").
// Recall data is never stored: requests carry what the sender parsed from the current note text.
import type { LineRange } from "@pdf-reviewer/core";

export type RecallMsg =
  /** Notes -> PDF: show `page`, highlight the quote's items within its line range (or area). */
  | { kind: "highlight"; page: number; lines?: LineRange; area?: [number, number, number, number]; text: string }
  /** PDF -> Notes: show `page` and scroll to the quote block whose head line is `headLine` (0-based). */
  | { kind: "reveal"; page: number; headLine: number; head: string };

type Handler<K extends RecallMsg["kind"]> = (m: Extract<RecallMsg, { kind: K }>) => void;

const handlers: { highlight: Handler<"highlight"> | null; reveal: Handler<"reveal"> | null } = {
  highlight: null,
  reveal: null,
};

/**
 * Set by the session layer: forwards `m` to the other window when this window does not show the pane that
 * handles it. Returns true when forwarded.
 */
let forward: ((m: RecallMsg) => boolean) | null = null;

export function setRecallForwarder(fn: ((m: RecallMsg) => boolean) | null): void {
  forward = fn;
}

/** Register the local handler for one kind (returns an unregister function). */
export function onRecall<K extends RecallMsg["kind"]>(kind: K, fn: Handler<K>): () => void {
  (handlers as Record<string, unknown>)[kind] = fn;
  return () => {
    if ((handlers as Record<string, unknown>)[kind] === fn) (handlers as Record<string, unknown>)[kind] = null;
  };
}

/** Deliver a request in this window (also used by the session layer for forwarded requests). */
export function deliverRecall(m: RecallMsg): void {
  const h = handlers[m.kind] as ((m: RecallMsg) => void) | null;
  h?.(m);
}

/** Send a recall request to whichever window can handle it. */
export function sendRecall(m: RecallMsg): void {
  if (forward?.(m)) return;
  deliverRecall(m);
}
