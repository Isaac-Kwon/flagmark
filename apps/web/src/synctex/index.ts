// User-supplied .synctex.gz (§10.1, L1). Optional: without it nothing changes, and a file from another
// build is ignored silently (status note only, §10.0 / §10.6 L1 item 2).
//
// Flow: attachSynctex(file) -> gunzip (DecompressionStream; ignored when unavailable) -> parse ->
// wait until the PDF's line cache serves this document -> same-build check on sampled text lines ->
// keep for this document. quote.ts asks synctexSrcFor() for the `src` field of each quote.
import { effect, signal } from "@preact/signals";
import type { TextPos } from "@pdf-reviewer/core";
import { doc, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { getPageLines, lineCacheDoc, type PageLinesEntry } from "../pdf/lineCache";
import { parseSynctex, type SynctexData } from "./parse";
import { relativizeInputs } from "./paths";
import { selectionSegments, srcForSelection, verifySameBuild, type SampleLine, type SrcRange } from "./match";

export type SynctexState = "loading" | "active" | "mismatch";

/** SyncTeX status of the open document (null = none given). */
export const synctexStatus = signal<{ sha256: string; fileName: string; state: SynctexState } | null>(null);

interface Active {
  sha256: string;
  data: SynctexData;
  paths: Map<number, string | null>;
}

let active: Active | null = null;
let generation = 0;

/** `*.synctex.gz` (or an uncompressed `*.synctex`). */
export function isSynctexFile(f: { name: string }): boolean {
  return /\.synctex(\.gz)?$/i.test(f.name);
}

async function readText(file: Blob & { name: string }): Promise<string | null> {
  if (/\.gz$/i.test(file.name)) {
    if (typeof DecompressionStream === "undefined") return null; // no fallback bundled: ignore silently
    const stream = file.stream().pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).text();
  }
  return await file.text();
}

/** Resolves with the page count once the line cache serves `sha`, or null if another document took over. */
function whenLinesReady(sha: string): Promise<number | null> {
  return new Promise((resolve) => {
    let done = false;
    let dispose: (() => void) | null = null;
    const finish = (v: number | null) => {
      if (done) return;
      done = true;
      resolve(v);
      if (dispose) queueMicrotask(dispose);
    };
    dispose = effect(() => {
      const d = doc.value;
      const lc = lineCacheDoc.value;
      if (d?.sha256 !== sha) finish(null);
      else if (lc?.sha256 === sha && lc.numPages > 0) finish(lc.numPages);
    });
    if (done) dispose();
  });
}

const SAMPLE_PAGES = 8;
const SAMPLE_LINES = 80;

/** Text lines of up to SAMPLE_PAGES evenly spaced pages (non-blank lines only), thinned to SAMPLE_LINES. */
async function sampleLines(numPages: number): Promise<SampleLine[]> {
  const pages: number[] = [];
  if (numPages <= SAMPLE_PAGES) for (let p = 1; p <= numPages; p++) pages.push(p);
  else for (let i = 0; i < SAMPLE_PAGES; i++) pages.push(1 + Math.round((i * (numPages - 1)) / (SAMPLE_PAGES - 1)));
  const all: SampleLine[] = [];
  for (const page of [...new Set(pages)]) {
    const entry = await getPageLines(page);
    for (const l of entry.pageLines.lines) {
      if (l.text.trim() === "") continue;
      all.push({ page, y: l.y, x0: l.x0, x1: l.x1 });
    }
  }
  if (all.length <= SAMPLE_LINES) return all;
  const step = all.length / SAMPLE_LINES;
  return Array.from({ length: SAMPLE_LINES }, (_, i) => all[Math.floor(i * step)]);
}

function noteMismatch(): void {
  showStatus(t("synctex.mismatch", "synctex mismatch — not used"));
}

/**
 * Use `file` (a .synctex.gz) for the currently open document. Never throws and never opens a dialog:
 * anything that does not fit is ignored with a status note.
 */
export async function attachSynctex(file: File): Promise<void> {
  const d = doc.peek();
  if (!d) return;
  const sha = d.sha256;
  const gen = ++generation;
  if (active?.sha256 === sha) active = null;
  synctexStatus.value = { sha256: sha, fileName: file.name, state: "loading" };
  const stillMine = () => gen === generation && doc.peek()?.sha256 === sha;
  try {
    const text = await readText(file);
    if (text === null) {
      if (stillMine()) synctexStatus.value = null;
      return;
    }
    const data = parseSynctex(text);
    const numPages = await whenLinesReady(sha);
    if (numPages === null || !stillMine()) return;
    const samples = await sampleLines(numPages);
    if (!stillMine()) return;
    const res = verifySameBuild(data, numPages, samples);
    if (!res.ok) {
      synctexStatus.value = { sha256: sha, fileName: file.name, state: "mismatch" };
      noteMismatch();
      return;
    }
    active = { sha256: sha, data, paths: relativizeInputs(data.inputs) };
    synctexStatus.value = { sha256: sha, fileName: file.name, state: "active" };
    showStatus(t("synctex.loaded", "SyncTeX loaded: quotes include source positions ({name}).", { name: file.name }));
  } catch (err) {
    // Corrupt / foreign file: same treatment as a mismatch (no error dialog, §10.6 L1 item 2).
    console.warn("[synctex] ignored", err);
    if (!stillMine()) return;
    synctexStatus.value = { sha256: sha, fileName: file.name, state: "mismatch" };
    noteMismatch();
  }
}

/**
 * `src` for a quote of the text range start..end on `page` (§10.3 first bullet), or undefined when no
 * verified SyncTeX is loaded for the open document or nothing usable overlaps.
 */
export function synctexSrcFor(page: number, entry: PageLinesEntry, start: TextPos, end: TextPos): SrcRange | undefined {
  const a = active;
  if (!a || doc.peek()?.sha256 !== a.sha256) return undefined;
  try {
    return srcForSelection(a.data, page, selectionSegments(entry.items, entry.viewport, start, end), a.paths) ?? undefined;
  } catch (err) {
    console.warn("[synctex] lookup failed", err);
    return undefined;
  }
}

// Forget the SyncTeX data when another document replaces this one.
if (typeof window !== "undefined") {
  doc.subscribe((d) => {
    if (active && d?.sha256 !== active.sha256) active = null;
    const st = synctexStatus.peek();
    if (st && d?.sha256 !== st.sha256) synctexStatus.value = null;
  });
}

/**
 * Drag & drop (§10.1): a .synctex.gz dropped together with a PDF is attached to the document that drop
 * opens in this window; dropped alone it is attached to the open document. Returns false when there is
 * no document to attach it to (the caller then shows its usual "drop a PDF" hint).
 */
export function attachSynctexOnDrop(file: File, withPdf: boolean): boolean {
  if (!withPdf) {
    if (!doc.peek()) return false;
    void attachSynctex(file);
    return true;
  }
  // A PDF dropped while another document is open opens in a new window (§5): nothing to attach here.
  if (doc.peek()) return true;
  let stop: (() => void) | null = null;
  const timer = setTimeout(() => stop?.(), 120_000);
  stop = doc.subscribe((d) => {
    if (!d) return;
    clearTimeout(timer);
    queueMicrotask(() => stop?.());
    void attachSynctex(file);
  });
  return true;
}
