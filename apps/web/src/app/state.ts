// Central app state (Preact signals). Shared contract between the PDF pane and the Notes pane.
// Keep this file small; feature modules own their own internal state.
import { signal, computed } from "@preact/signals";
import type { HistoryEntry } from "@pdf-reviewer/core";

export type PageSource = "notes" | "pdf-scroll" | "pdf-nav" | "quote";

/** The document currently open in this window session (§5). */
export interface OpenDoc {
  /** Random id created when the document is opened; used for BroadcastChannel naming (§5). */
  sessionId: string;
  fileName: string;
  /** Full lowercase SHA-256 hex of the PDF bytes. */
  sha256: string;
  /** PDF bytes (kept in memory; storage policy §7.1). */
  blob: Blob;
  /** Set by the PDF pane once pdf.js has loaded the document; 0 until then. */
  numPages: number;
}

/** Currently open document, or null (shows the open/drop screen). */
export const doc = signal<OpenDoc | null>(null);

/** Single "current page" state with origin tag (§5). 1-based. */
export const currentPage = signal<{ page: number; source: PageSource }>({ page: 1, source: "notes" });

export function setCurrentPage(page: number, source: PageSource): void {
  const n = doc.value?.numPages || Infinity;
  const p = Math.max(1, Math.min(Math.trunc(page), n));
  if (currentPage.value.page === p && currentPage.value.source === source) return;
  currentPage.value = { page: p, source };
}

/** Page notes for the open document (page -> markdown). Replace the Map to trigger updates. */
export const notes = signal<Map<number, string>>(new Map());

/** Export history carried for the open document (§4.2). */
export const history = signal<HistoryEntry[]>([]);

/** True when notes changed since the last export (copy/save) (§4.7). */
export const dirtySinceExport = signal(false);

/** Pages that have non-blank notes (for PDF pane dot markers, §8). */
export const pagesWithNotes = computed(() => {
  const s = new Set<number>();
  // Key 0 is the overall comment (OVERALL_NOTE), not a page.
  for (const [p, t] of notes.value) if (p >= 1 && t.trim() !== "") s.add(p);
  return s;
});

/** True while the Notes editor has focus (PDF scroll-follow is suppressed, §6). */
export const notesEditorFocused = signal(false);

/** Page the PDF viewport is centered on while following is suppressed (badge "PDF is viewing 14p"). */
export const pdfViewingPage = signal<number | null>(null);

/** Notes read-only (second tab with the same PDF, §5). */
export const notesReadOnly = signal(false);

/** Transient status / toast message. */
export const statusMessage = signal<{ text: string; kind: "info" | "error" } | null>(null);

let statusTimer: ReturnType<typeof setTimeout> | undefined;
/** Show a toast; info messages auto-hide after 4 s, errors after 8 s. */
export function showStatus(text: string, kind: "info" | "error" = "info"): void {
  statusMessage.value = { text, kind };
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => (statusMessage.value = null), kind === "error" ? 8000 : 4000);
}
