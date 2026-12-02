// Document lifecycle: open (picker / drop / launchQueue), hash, restore, Web Lock, global wiring (§5, §7.1).
import { batch, effect } from "@preact/signals";
import { DEFAULT_REVIEW_ID } from "@pdf-reviewer/core";
import { actions, registerActions } from "../app/actions";
import { currentPage, dirtySinceExport, doc, history, notes, notesEditorFocused, notesReadOnly, pdfViewingPage, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { logEvent } from "../debug/log";
import { attachLocator, notesStore, pdfCopies, pdfSource, requestPersistentStorage } from "../storage";
import { handlePdfLink } from "../storage/pdfLink";
import { settings, updateSettings } from "../settings/store";
import "../settings/apply";
import type { PdfHandle, PickOptions } from "../storage";
import { insertQuote } from "./controller";
import { copyOutput, importReview, saveOutput } from "./exporting";
import { installKeyboard } from "./keyboardShortcuts";
import { flush, initPersistence } from "./persistence";
import { recordToNotes } from "./pure";
import { attachSynctex } from "../synctex";
import { isStateOwner } from "../session/role";
import { openInNewWindow } from "../session/newWindow";
import { classifyFiles, isPdfFile } from "./dropFiles";
import { electronShell } from "../platform/electron";
import { recordUsage } from "../debug/usage";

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
  // A document replacing another one in this window (§5): the old one's debounced note writes are flushed first.
  const replacing = !!doc.peek() && !patch;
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
  // Debug log / usage counter: size and state only, never the file name or hash.
  recordUsage("doc.open");
  logEvent("info", "app", `document opened (${blob.size} bytes, ${notes.peek().size} noted pages${writable ? "" : ", read-only"})`);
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
  } else if (replacing) {
    showStatus(t("open.opened", "Opened {name}", { name: fileName }));
  }
}

/**
 * File ▸ Close PDF: flush pending note writes, release the Web Lock and return to the open screen. Nothing stored is
 * deleted (reopening the PDF brings the notes back). The PDF viewer unmounts with the document (pdf.js is destroyed
 * there); SyncTeX, search and the session's pane / full-view windows react to `doc` becoming null.
 */
export async function closeDocument(): Promise<void> {
  const d = doc.peek();
  if (!d || !isStateOwner()) return;
  const hadUnexported = dirtySinceExport.peek();
  await flush();
  if (doc.peek() !== d) return; // another document took over while flushing
  logEvent("info", "app", "document closed");
  releaseLock?.();
  releaseLock = null;
  heldSha = null;
  batch(() => {
    doc.value = null;
    notes.value = new Map();
    history.value = [];
    dirtySinceExport.value = false;
    notesReadOnly.value = false;
    notesEditorFocused.value = false;
    pdfViewingPage.value = null;
    currentPage.value = { page: 1, source: "notes" };
  });
  if (hadUnexported) showStatus(t("close.keptNotes", "Closed {name}. Notes are kept.", { name: d.fileName }));
}

/**
 * Open a PDF in this window. Another open PDF is replaced (§5): its notes are already persisted per sha256, so
 * installDocument() only has to flush pending writes and swap the document. The same PDF again is a fresh load
 * (notes come back from storage), which also covers "the file changed on disk but is identical" without a special case.
 */
export async function openFile(file: File): Promise<void> {
  if (!isPdfFile(file)) {
    showStatus(t("open.notPdf", "{name} is not a PDF file.", { name: file.name }), "error");
    return;
  }
  await openHandle(pdfSource.fromFile(file));
}

/** Resolves once the PDF of the current document is parsed (numPages known); false on timeout or when replaced. */
function whenPdfReady(timeoutMs = 120_000): Promise<boolean> {
  const sid = doc.peek()?.sessionId;
  return new Promise((resolve) => {
    let stop: (() => void) | null = null;
    const timer = setTimeout(() => finish(false), timeoutMs);
    const finish = (v: boolean) => {
      clearTimeout(timer);
      resolve(v);
      queueMicrotask(() => stop?.());
    };
    stop = effect(() => {
      const d = doc.value;
      if (!d || d.sessionId !== sid) finish(false);
      else if (d.numPages > 0) finish(true);
    });
  });
}

/**
 * Open a set of files together (drop, picker, OS launch, detached window): the PDF replaces the open document,
 * then its .synctex.gz is attached and a review .md imported to that new document (§10.1, §4.8). Order of `files`
 * does not matter. Without a PDF, a SyncTeX file / review goes to the document already open.
 */
export async function openFiles(files: readonly File[]): Promise<void> {
  const c = classifyFiles(files);
  if (c.pdf) {
    // Desktop app: the shell remembers where the PDF is on disk to find its LaTeX sources (§10.8).
    electronShell?.latex?.notePdf(c.pdf);
    await openFile(c.pdf);
    const d = doc.peek();
    if (!d || d.fileName !== c.pdf.name) return; // failed or superseded
    if (c.synctex || c.review) {
      if (!(await whenPdfReady())) return;
      if (c.synctex) void attachSynctex(c.synctex);
      if (c.review) await actions.importReview(c.review);
    }
    return;
  }
  if (!doc.peek() || (!c.synctex && !c.review)) {
    showStatus(t("open.dropPdf", "Drop a PDF file."), "error");
    return;
  }
  if (c.synctex) void attachSynctex(c.synctex);
  if (c.review) await actions.importReview(c.review);
}

/** Show the file picker (must run inside a user gesture). */
export async function pickAndOpen(opts?: PickOptions): Promise<void> {
  await openPdfFromMenu(opts);
}

/**
 * File ▸ Open PDF… (must run inside the user gesture). The chosen PDF replaces the open one; a .synctex.gz
 * selected with it is attached to it. `opts.startIn` opens the picker in a stored file's folder.
 */
export async function openPdfFromMenu(opts?: PickOptions): Promise<void> {
  const handles = await pdfSource.pickMany(opts);
  if (handles.length === 0) return;
  const files: File[] = [];
  for (const h of handles) {
    const blob = await h.getBlob();
    const file = blob instanceof File ? blob : new File([blob], h.fileName, { type: /\.pdf$/i.test(h.fileName) ? "application/pdf" : "" });
    if (h.locator && isPdfFile(file)) attachLocator(file, h.locator);
    files.push(file);
  }
  await actions.openFiles(files);
}

/** File ▸ Open PDF in new window…: the chosen PDF gets its own window and session; this window keeps its document (§5). */
export async function pickFileInNewWindow(): Promise<void> {
  const h = await pdfSource.pick();
  if (!h) return;
  const blob = await h.getBlob();
  const file = blob instanceof File ? blob : new File([blob], h.fileName, { type: "application/pdf" });
  if (h.locator) attachLocator(file, h.locator);
  electronShell?.latex?.notePdf(file);
  openInNewWindow(file);
}

function onDrop(e: DragEvent): void {
  const files = e.dataTransfer?.files;
  e.preventDefault();
  if (!files || files.length === 0) return;
  const list = [...files];
  const pdf = classifyFiles(list).pdf;
  if (pdf) {
    // The handle must be requested synchronously inside the drop event.
    const item = settings.peek().pdfStorage === "handle"
      ? [...(e.dataTransfer?.items ?? [])].find((i) => i.kind === "file" && i.type === "application/pdf")
      : undefined;
    const getHandle = (item as unknown as { getAsFileSystemHandle?: () => Promise<unknown> } | undefined)?.getAsFileSystemHandle?.();
    if (getHandle) {
      void getHandle.then((h) => h && attachLocator(pdf, h)).catch(() => {}).finally(() => void actions.openFiles(list));
      return;
    }
  }
  void actions.openFiles(list);
}

let started = false;
export function initLifecycle(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  registerActions({ insertQuote, openFile, openFiles, copyOutput, saveOutput, importReview });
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
      if (!params.files?.length) return;
      const files: File[] = [];
      for (const h of params.files) {
        const file = await h.getFile();
        attachLocator(file, h);
        files.push(file);
      }
      await actions.openFiles(files);
    });
  }
  // #pdf=<URL> links (7.2): host confirmation first.
  void handlePdfLink();
}

initLifecycle();
