// Document lifecycle: open (picker / drop / launchQueue), hash, restore, Web Lock, global wiring (§5, §7.1).
import { batch } from "@preact/signals";
import { DEFAULT_REVIEW_ID } from "@pdf-reviewer/core";
import { actions, registerActions } from "../app/actions";
import { currentPage, dirtySinceExport, doc, history, notes, notesReadOnly, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { attachLocator, notesStore, pdfCopies, pdfSource, requestPersistentStorage } from "../storage";
import { handlePdfLink } from "../storage/pdfLink";
import { settings, updateSettings } from "../settings/store";
import "../settings/apply";
import type { PdfHandle } from "../storage";
import { insertQuote } from "./controller";
import { copyOutput, importReview, saveOutput } from "./exporting";
import { installKeyboard } from "./keyboardShortcuts";
import { flush, initPersistence } from "./persistence";
import { recordToNotes } from "./pure";
import { attachSynctexOnDrop, isSynctexFile } from "../synctex";
import { openInNewWindow } from "../session/newWindow";

let opening = false;
let heldSha: string | null = null;
let releaseLock: (() => void) | null = null;

async function sha256Hex(blob: Blob): Promise<string> {
  if (!crypto?.subtle) throw new Error(t("open.noCrypto", "This page needs HTTPS or localhost (crypto.subtle is unavailable)."));
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Try to take the per-document lock. Resolves false when another tab holds it (§5). */
function acquireDocLock(sha256: string): Promise<boolean> {
  if (heldSha === sha256) return Promise.resolve(true);
  releaseLock?.();
  releaseLock = null;
  heldSha = null;
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    void navigator.locks.request(`pdf-reviewer:doc-${sha256}`, { ifAvailable: true }, (lock) => {
      if (!lock) {
        resolve(false);
        return;
      }
      heldSha = sha256;
      resolve(true);
      // Hold the lock until the document is closed/replaced or the tab goes away.
      return new Promise<void>((release) => {
        releaseLock = release;
      });
    });
  });
}

export async function openHandle(handle: PdfHandle): Promise<void> {
  if (opening) return;
  opening = true;
  try {
    const blob = await handle.getBlob();
    const sha256 = await sha256Hex(blob);
    await installDocument({ blob, fileName: handle.fileName, sha256 });
    // "Path and notes only" (7.1): remember where the file is (File System Access handle) instead of its bytes.
    if (settings.peek().pdfStorage === "handle" && handle.locator) {
      await notesStore.putLocator(sha256, handle.locator).catch((e) => console.error(e));
    }
  } catch (err) {
    console.error(err);
    showStatus(t("open.failed", "Could not open the file: {msg}", { msg: String((err as Error)?.message ?? err) }), "error");
  } finally {
    opening = false;
  }
}

/**
 * Make `d` this window's document: flush the previous one, take the Web Lock, restore notes from IndexedDB.
 * `patch` runs inside the same batch after the restore (used when a reloaded main window takes the
 * document back from its detached window, §5). Callers handle errors.
 */
export async function installDocument(
  d: { blob: Blob; fileName: string; sha256: string; sessionId?: string },
  patch?: () => void,
): Promise<void> {
  const { blob, fileName, sha256 } = d;
  await flush();
  const writable = await acquireDocLock(sha256);
  const stored = await notesStore.loadNotes(sha256, DEFAULT_REVIEW_ID).catch((e) => {
    console.error(e);
    return null;
  });
  const meta = await notesStore.getDocMeta(sha256).catch(() => null);
  batch(() => {
    notes.value = recordToNotes(stored?.pages);
    history.value = stored?.history ?? [];
    dirtySinceExport.value = !!meta?.unexported && Object.keys(stored?.pages ?? {}).length > 0;
    notesReadOnly.value = !writable;
    currentPage.value = { page: Math.max(1, meta?.lastPage ?? 1), source: "notes" };
    doc.value = { sessionId: d.sessionId ?? crypto.randomUUID(), fileName, sha256, blob, numPages: 0 };
    patch?.();
  });
  if (!settings.peek().onboardingDone) updateSettings({ onboardingDone: true });
  // "Keep a copy" (7.1): store the bytes on this device so the recent list can reopen it without the file.
  if (settings.peek().pdfStorage === "copy" && writable) {
    void pdfCopies
      .sizes()
      .then((sizes) => (sha256 in sizes ? true : pdfCopies.put(sha256, blob)))
      .catch((e) => console.error("pdf-reviewer: could not store a PDF copy", e));
  }
  if (!writable) {
    showStatus(t("open.lockedElsewhere", "This PDF is already open in another tab. Notes are read-only here."), "error");
  }
}

function isPdf(f: File): boolean {
  return f.type === "application/pdf" || /\.pdf$/i.test(f.name);
}

export async function openFile(file: File): Promise<void> {
  if (!isPdf(file)) {
    showStatus(t("open.notPdf", "{name} is not a PDF file.", { name: file.name }), "error");
    return;
  }
  // §5: another PDF never replaces the open one; it gets its own window and session. Runs synchronously
  // up to window.open so a user gesture (if any) still counts.
  if (doc.peek()) {
    openInNewWindow(file);
    return;
  }
  await openHandle(pdfSource.fromFile(file));
}

/** Show the file picker (must run inside a user gesture). */
export async function pickAndOpen(): Promise<void> {
  const h = await pdfSource.pick();
  if (h) await openHandle(h);
}

/**
 * File ▸ Open PDF… (must run inside the user gesture). Without a document this window opens it; otherwise the
 * chosen PDF opens in a new window like a drop does (§5).
 */
export async function openPdfFromMenu(): Promise<void> {
  if (!doc.peek()) return pickAndOpen();
  const h = await pdfSource.pick();
  if (!h) return;
  const blob = await h.getBlob();
  const file = blob instanceof File ? blob : new File([blob], h.fileName, { type: "application/pdf" });
  if (h.locator) attachLocator(file, h.locator);
  await actions.openFile(file);
}

function onDrop(e: DragEvent): void {
  const files = e.dataTransfer?.files;
  e.preventDefault();
  if (!files || files.length === 0) return;
  const pdf = [...files].find(isPdf);
  // Optional .synctex.gz (§10.1) dropped with the PDF or after it.
  const stx = [...files].find(isSynctexFile);
  if (stx && attachSynctexOnDrop(stx, !!pdf) && !pdf) return;
  if (pdf) {
    // The handle must be requested synchronously inside the drop event.
    const item = settings.peek().pdfStorage === "handle"
      ? [...(e.dataTransfer?.items ?? [])].find((i) => i.kind === "file" && i.type === "application/pdf")
      : undefined;
    const getHandle = (item as unknown as { getAsFileSystemHandle?: () => Promise<unknown> } | undefined)?.getAsFileSystemHandle?.();
    if (getHandle) {
      void getHandle.then((h) => h && attachLocator(pdf, h)).catch(() => {}).finally(() => void actions.openFile(pdf));
    } else {
      void actions.openFile(pdf);
    }
    return;
  }
  const md = [...files].find((f) => /\.(md|markdown|txt)$/i.test(f.name));
  if (md && doc.peek()) void actions.importReview(md);
  else showStatus(t("open.dropPdf", "Drop a PDF file."), "error");
}

let started = false;
export function initLifecycle(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  registerActions({ insertQuote, openFile, copyOutput, saveOutput, importReview });
  initPersistence();
  requestPersistentStorage();
  installKeyboard();

  // Drag & drop anywhere (the default would navigate to the file).
  window.addEventListener("dragover", (e) => {
    if (e.dataTransfer?.types?.includes("Files")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    }
  });
  window.addEventListener("drop", onDrop);

  // PWA file_handlers: PDFs opened from the OS.
  const lq = (window as any).launchQueue;
  if (lq?.setConsumer) {
    lq.setConsumer(async (params: { files?: Array<{ getFile(): Promise<File> }> }) => {
      const h = params.files?.[0];
      if (!h) return;
      const file = await h.getFile();
      attachLocator(file, h);
      await actions.openFile(file);
    });
  }
  // #pdf=<URL> links (7.2): host confirmation first.
  void handlePdfLink();
}

initLifecycle();
