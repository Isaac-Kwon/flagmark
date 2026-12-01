// LaTeX sources of an open PDF (spec §10.4.1, desktop app only): find the main .tex file from the PDF's location,
// load the source graph for the in-app merge, and write the planned edits back.
//
// Everything here runs in the main process. The renderer never passes a path to read or write: it names a PDF by
// its sha256 (paths noted by the shell when the PDF was opened), gets a main file the shell found or the user chose
// in a native dialog, and writes only through a project token whose files the shell loaded itself.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { gunzipSync } from "node:zlib";
import { dirName, findIncludeRefs, normPath, resolveInclude } from "../../../packages/merge/src/graph";
import { PdfDocument } from "../../../packages/merge/src/pdf";
import type { LatexHow, LatexProjectData, LatexWriteEdit, LatexWriteResult } from "./shellApi";

/** How many folders above the PDF are searched (latexmk -outdir=build, out/, …). */
const UP_LEVELS = 2;
const SOURCE_RE = /\.(tex|ltx|latex)$/i;
const MAX_TEX = 8 * 1024 * 1024;
const MAX_FILES = 2000;

export interface MainCandidate {
  /** Absolute path of the main .tex file. */
  main: string;
  how: LatexHow;
}

// ---------------------------------------------------------------------------------------------------------
// Small fs helpers (never throw)

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function readSmall(p: string, max = MAX_TEX): Buffer | null {
  try {
    const st = statSync(p);
    if (!st.isFile() || st.size > max) return null;
    return readFileSync(p);
  } catch {
    return null;
  }
}

/** True when the file looks like a LaTeX main file (has \documentclass outside comments). */
export function looksLikeMain(p: string): boolean {
  const b = readSmall(p);
  if (!b) return false;
  const text = b.toString("utf8");
  return /^[^%\n]*\\documentclass\b/m.test(text);
}

/** `dir`, its parent, … (UP_LEVELS above), stopping at the filesystem root. */
function upDirs(dir: string): string[] {
  const out = [dir];
  let d = dir;
  for (let i = 0; i < UP_LEVELS; i++) {
    const p = dirname(d);
    if (p === d) break;
    out.push(p);
    d = p;
  }
  return out;
}

/** Strip the PDF extension: /a/b/paper.pdf -> /a/b/paper */
function stem(pdfPath: string): string {
  return pdfPath.slice(0, pdfPath.length - extname(pdfPath).length);
}

// ---------------------------------------------------------------------------------------------------------
// Signals

/** `Input:<tag>:<path>` lines of a SyncTeX text, in order (path as written). */
export function synctexInputs(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^Input:\d+:(.*?)\r?$/gm)) out.push(m[1]);
  return out;
}

function decodeSynctex(buf: Uint8Array): string | null {
  try {
    const raw = buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf) : Buffer.from(buf);
    const text = raw.toString("utf8");
    return /^SyncTeX Version:/.test(text) ? text : null;
  } catch {
    return null;
  }
}

/** The project's source paths relative to the main folder, main first when known. */
interface RelativeSources {
  sources: string[];
  /** The main file among them, when the signal says which one it is. */
  main?: string;
}

/**
 * Find a folder (the PDF's or one above it) in which every relative source exists; return its main file.
 * The main file is `rel.main` when given, else the first source that looks like a main file.
 */
function resolveRelative(pdfDir: string, rel: RelativeSources): string | null {
  const sources = rel.sources.filter((s) => SOURCE_RE.test(s) && !isAbsolute(s) && !s.split(/[\\/]/).includes(".."));
  if (!sources.length) return null;
  for (const root of upDirs(pdfDir)) {
    if (!sources.every((s) => isFile(join(root, s)))) continue;
    if (rel.main && isFile(join(root, rel.main))) return join(root, rel.main);
    const m = sources.find((s) => looksLikeMain(join(root, s)));
    if (m) return join(root, m);
  }
  return null;
}

/** Main file from a SyncTeX text: the first input (tag 1) is the main file. */
function fromSynctexText(text: string, pdfDir: string): string | null {
  const inputs = synctexInputs(text).map((p) => p.replace(/\\/g, "/"));
  if (!inputs.length) return null;
  const first = inputs[0];
  // An absolute path from this machine's build: use it directly when it still exists.
  if (isAbsolute(first) || /^[A-Za-z]:\//.test(first)) {
    if (SOURCE_RE.test(first) && isFile(first)) return resolve(first);
    // Built elsewhere (or moved): try the paths relative to the main file's folder.
    const mainDir = dirName(normPath(first));
    const rel = inputs
      .map((p) => normPath(p))
      .filter((p) => p.startsWith(mainDir + "/"))
      .map((p) => p.slice(mainDir.length + 1));
    return resolveRelative(pdfDir, { sources: rel, main: rel[0] });
  }
  // Relative inputs (reviewable-attach output, or TeX run from the project folder).
  const rel = inputs.map((p) => normPath(p));
  return resolveRelative(pdfDir, { sources: rel, main: rel[0] });
}

/** latexmk -recorder: `<stem>.fls` lists PWD and every INPUT. */
function fromFls(pdfPath: string): string | null {
  const b = readSmall(stem(pdfPath) + ".fls");
  if (!b) return null;
  const text = b.toString("utf8");
  const pwd = /^PWD (.*?)\r?$/m.exec(text)?.[1];
  for (const m of text.matchAll(/^INPUT (.*?)\r?$/gm)) {
    const p = m[1];
    if (!SOURCE_RE.test(p)) continue;
    const abs = isAbsolute(p) ? p : pwd ? join(pwd, p) : join(dirname(pdfPath), p);
    if (isFile(abs) && looksLikeMain(abs)) return resolve(abs);
    return null; // the first source input is the main file; anything else is not a reliable signal
  }
  return null;
}

/** Attachments written by reviewable.sty / reviewable-attach. */
function embedded(pdf: Uint8Array): { map?: { sources?: unknown; doc?: unknown }; synctex?: string } {
  const out: { map?: { sources?: unknown; doc?: unknown }; synctex?: string } = {};
  try {
    const doc = new PdfDocument(pdf);
    for (const e of doc.embeddedFiles()) {
      if (e.key === "reviewable-map.json" && !out.map) {
        const c = doc.embeddedContent(e.valueText);
        if (c) out.map = JSON.parse(Buffer.from(c).toString("utf8"));
      } else if (e.key === "reviewable-synctex.gz" && !out.synctex) {
        const c = doc.embeddedContent(e.valueText);
        const t = c && decodeSynctex(c);
        if (t) out.synctex = t;
      }
    }
  } catch {
    /* not parseable: no embedded signals */
  }
  return out;
}

/**
 * Find the main .tex file of the PDF at `pdfPath`. Order: remembered choice, SyncTeX next to the PDF, latexmk's
 * .fls, embedded SyncTeX, embedded source map, `<pdf name>.tex`, the only main-looking .tex in the PDF's folder.
 * `pdfBytes` (optional) avoids reading the PDF again.
 */
export function detectMain(pdfPath: string, opts: { remembered?: string | null; pdfBytes?: Uint8Array } = {}): MainCandidate | null {
  const pdfDir = dirname(pdfPath);
  if (opts.remembered && isFile(opts.remembered)) return { main: opts.remembered, how: "remembered" };

  for (const ext of [".synctex.gz", ".synctex"]) {
    const b = readSmall(stem(pdfPath) + ext, 256 * 1024 * 1024);
    const t = b && decodeSynctex(b);
    const m = t && fromSynctexText(t, pdfDir);
    if (m) return { main: m, how: "synctex" };
  }

  const fls = fromFls(pdfPath);
  if (fls) return { main: fls, how: "fls" };

  const bytes = opts.pdfBytes ?? readSmall(pdfPath, 1024 * 1024 * 1024);
  if (bytes) {
    const e = embedded(bytes);
    const fromEmbedded = e.synctex ? fromSynctexText(e.synctex, pdfDir) : null;
    if (fromEmbedded) return { main: fromEmbedded, how: "synctex" };
    const sources = Array.isArray(e.map?.sources) ? (e.map!.sources as unknown[]).filter((s): s is string => typeof s === "string") : [];
    const docName = typeof e.map?.doc === "string" ? `${e.map.doc}.tex` : undefined;
    const fromMap = sources.length ? resolveRelative(pdfDir, { sources, main: docName && sources.includes(docName) ? docName : undefined }) : null;
    if (fromMap) return { main: fromMap, how: "map" };
  }

  const name = basename(stem(pdfPath)) + ".tex";
  for (const d of upDirs(pdfDir)) {
    const p = join(d, name);
    if (isFile(p) && looksLikeMain(p)) return { main: p, how: "name" };
  }

  try {
    const mains = readdirSync(pdfDir)
      .filter((n) => SOURCE_RE.test(n))
      .map((n) => join(pdfDir, n))
      .filter((p) => isFile(p) && looksLikeMain(p));
    if (mains.length === 1) return { main: mains[0], how: "single" };
  } catch {
    /* unreadable folder */
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------
// Loading and writing

/** Decode keeping the BOM; invalid UTF-8 falls back to latin1 and marks the file read-only (like the CLI). */
function decode(buf: Buffer): { text: string; writable: boolean } {
  try {
    return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buf), writable: true };
  } catch {
    return { text: new TextDecoder("latin1").decode(buf), writable: false };
  }
}

export interface LoadedProject {
  data: Omit<LatexProjectData, "token">;
  /** Relative key -> absolute path, for writing. Only files inside the main folder are listed. */
  writable: Map<string, string>;
}

/** Posix path of `abs` relative to `root` ("../x.tex" above it); null on another drive. */
function relKey(root: string, abs: string): string | null {
  const r = relative(root, abs);
  if (r === "" || isAbsolute(r)) return null;
  return r.split(sep).join("/");
}

const insideRoot = (key: string) => !key.split("/").includes("..");

/**
 * Load the main file and every file reachable through \input / \include / \subfile / \import. Files outside the
 * main file's folder are searched but never written (writable: false).
 */
export async function loadProject(mainAbs: string): Promise<LoadedProject> {
  const root = dirname(resolve(mainAbs));
  const mainKey = normPath(resolve(mainAbs));
  const texts = new Map<string, { text: string; writable: boolean }>();
  const tryLoad = (key: string): boolean => {
    if (texts.has(key)) return true;
    if (texts.size >= MAX_FILES) return false;
    const b = readSmall(key);
    if (!b) return false;
    texts.set(key, decode(b));
    return true;
  };
  if (!tryLoad(mainKey)) throw new Error(`cannot read ${mainAbs}`);
  const queue = [mainKey];
  while (queue.length) {
    const f = queue.shift()!;
    const text = texts.get(f)!.text.replace(/^﻿/, "");
    for (const ref of findIncludeRefs(text)) {
      const had = new Set(texts.keys());
      const target = resolveInclude(ref, f, dirName(mainKey), tryLoad);
      if (target && !had.has(target)) queue.push(target);
    }
  }
  const files: LatexProjectData["files"] = [];
  const writable = new Map<string, string>();
  for (const [abs, f] of texts) {
    const native = resolve(abs);
    const k = relKey(root, native);
    if (k === null) continue; // another drive: cannot be named relative to the main file
    // Outside the project folder: searched (so that its includes resolve), never written.
    const canWrite = f.writable && insideRoot(k);
    files.push({ key: k, text: f.text, writable: canWrite });
    if (canWrite) writable.set(k, native);
  }
  const git = await gitState(root);
  return { data: { root, main: basename(mainKey), files, git }, writable };
}

function run(cmd: string, args: string[], cwd: string): Promise<string | null> {
  return new Promise((res) => {
    execFile(cmd, args, { cwd, timeout: 10_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => res(err ? null : String(stdout)));
  });
}

async function gitState(dir: string): Promise<LatexProjectData["git"]> {
  const inside = await run("git", ["rev-parse", "--is-inside-work-tree"], dir);
  if (inside?.trim() !== "true") return { repo: false, dirty: [] };
  const status = await run("git", ["status", "--porcelain"], dir);
  const dirty = (status ?? "")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .slice(0, 50);
  return { repo: true, dirty };
}

/**
 * Write planned edits. Every file must belong to the loaded project and still have exactly the text it was
 * planned from (otherwise nothing is written: the user edited it meanwhile). Outside git, `<file>.bak` keeps the
 * original. All files are checked before the first write.
 */
export function writeEdits(project: LoadedProject, edits: LatexWriteEdit[]): LatexWriteResult {
  const targets: { abs: string; e: LatexWriteEdit }[] = [];
  for (const e of edits) {
    const abs = project.writable.get(String(e.key));
    if (!abs || typeof e.original !== "string" || typeof e.updated !== "string") return { ok: false, code: "forbidden", detail: String(e.key) };
    const b = readSmall(abs);
    if (!b || decode(b).text !== e.original) return { ok: false, code: "changed", detail: String(e.key) };
    targets.push({ abs, e });
  }
  const backup = !project.data.git.repo;
  try {
    for (const { abs, e } of targets) {
      if (backup) writeFileSync(abs + ".bak", Buffer.from(e.original, "utf8"));
      writeFileSync(abs, Buffer.from(e.updated, "utf8"));
    }
  } catch (err) {
    return { ok: false, code: "io", detail: String((err as Error)?.message ?? err) };
  }
  return { ok: true, written: targets.length, backups: backup };
}

/** First line of every comments file the app writes (§10.7); only such files are ever replaced. */
export const COMMENTS_HEADER = "% reviewable comments";

/** A comments file name: a plain `<name>.tex` next to the main file, not one of the project's sources. */
function commentsTarget(project: LoadedProject, name: string): string | null {
  if (typeof name !== "string" || !/^[^\\/:*?"<>|\u0000-\u001f]+\.tex$/i.test(name) || name.startsWith(".")) return null;
  if (project.data.files.some((f) => f.key.toLowerCase() === name.toLowerCase())) return null;
  return join(project.data.root, name);
}

export function readCommentsFile(project: LoadedProject, name: string): string | null {
  const abs = commentsTarget(project, name);
  const b = abs ? readSmall(abs) : null;
  return b ? b.toString("utf8") : null;
}

/**
 * Create or replace the comments file. `original` must be its current text (null = it must not exist), and an
 * existing file is only replaced when it starts with COMMENTS_HEADER (a file the user wrote is never overwritten).
 */
export function writeCommentsFile(project: LoadedProject, name: string, text: string, original: string | null): LatexWriteResult {
  const abs = commentsTarget(project, name);
  if (!abs || typeof text !== "string" || !text.startsWith(COMMENTS_HEADER)) return { ok: false, code: "forbidden", detail: String(name) };
  const current = existsSync(abs) ? readSmall(abs) : null;
  if (existsSync(abs) && !current) return { ok: false, code: "forbidden", detail: name };
  const now = current ? current.toString("utf8") : null;
  if (now !== original) return { ok: false, code: "changed", detail: name };
  if (now !== null && !now.startsWith(COMMENTS_HEADER)) return { ok: false, code: "forbidden", detail: name };
  try {
    writeFileSync(abs, Buffer.from(text, "utf8"));
  } catch (err) {
    return { ok: false, code: "io", detail: String((err as Error)?.message ?? err) };
  }
  return { ok: true, written: 1, backups: false };
}

/** Remembered main files per PDF path (`<userData>/latex-projects.json`). */
export class LatexMemory {
  private map: Record<string, string> = {};
  constructor(private readonly file: string) {
    try {
      const j = JSON.parse(readFileSync(file, "utf8"));
      if (j && typeof j === "object") this.map = j;
    } catch {
      /* none yet */
    }
  }
  /** A PDF path (case-folded where the file system is), or a `sha256:<hex>` key for PDFs without a known path. */
  private static key(pdfPath: string): string {
    if (pdfPath.startsWith("sha256:")) return pdfPath;
    const n = normPath(resolve(pdfPath));
    return process.platform === "win32" || process.platform === "darwin" ? n.toLowerCase() : n;
  }
  get(pdfPath: string): string | null {
    return this.map[LatexMemory.key(pdfPath)] ?? null;
  }
  set(pdfPath: string, main: string): void {
    this.map[LatexMemory.key(pdfPath)] = main;
    try {
      writeFileSync(this.file, JSON.stringify(this.map, null, 1));
    } catch {
      /* best effort */
    }
  }
}

