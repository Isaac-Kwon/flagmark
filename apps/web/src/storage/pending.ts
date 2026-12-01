// Synchronous safety net for unsaved notes (§7.1). IndexedDB writes are asynchronous and WebKit may drop
// one that is still in flight when the page unloads, so on pagehide / hidden the not-yet-committed pages
// are mirrored into localStorage (synchronous) and merged back when the document is opened again.
import type { HistoryEntry } from "@pdf-reviewer/core";
import type { StoredNotes } from "./types";

export const PENDING_PREFIX = "pdf-reviewer:pending:";
export const pendingKey = (sha256: string) => PENDING_PREFIX + sha256;

export interface PendingNotes {
  v: 1;
  /** Time the snapshot was taken (ms). Only merged when newer than the IndexedDB record. */
  t: number;
  /** True: `pages` is the complete record. False: only the changed pages ("" = note deleted). */
  full: boolean;
  pages: Record<number, string>;
  history: HistoryEntry[];
}

/** Write the snapshot synchronously. Returns false when localStorage is unavailable or full. */
export function writePending(sha256: string, p: PendingNotes): boolean {
  try {
    localStorage.setItem(pendingKey(sha256), JSON.stringify(p));
    return true;
  } catch {
    return false;
  }
}

export function clearPending(sha256: string): void {
  try {
    localStorage.removeItem(pendingKey(sha256));
  } catch {
    /* ignore */
  }
}

export function readPending(sha256: string): PendingNotes | null {
  try {
    const raw = localStorage.getItem(pendingKey(sha256));
    if (!raw) return null;
    const p = JSON.parse(raw) as PendingNotes;
    if (p?.v !== 1 || typeof p.t !== "number" || typeof p.pages !== "object" || !p.pages) return null;
    return { ...p, history: Array.isArray(p.history) ? p.history : [] };
  } catch {
    return null;
  }
}

/** Apply a pending snapshot over the stored record. Returns null when the stored record is newer (or equal). */
export function mergePending(stored: StoredNotes | null, p: PendingNotes): StoredNotes | null {
  if (stored && stored.updatedAt >= p.t) return null;
  const pages: Record<number, string> = p.full ? {} : { ...(stored?.pages ?? {}) };
  for (const [k, text] of Object.entries(p.pages)) {
    if (text.trim() === "") delete pages[Number(k)];
    else pages[Number(k)] = text;
  }
  return { pages, history: p.history, updatedAt: p.t };
}
