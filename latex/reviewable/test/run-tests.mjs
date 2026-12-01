#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Minjae Isaac Kwon
//
// Test runner for reviewable.sty (no dependencies; uses pdfjs-dist from the
// repository root when present).
//
//   node latex/reviewable/test/run-tests.mjs [--only <doc>[,<doc>]] [--engine <e>[,<e>]]
//                                             [--keep] [--jobs N] [--verbose]
//
// For every test document and engine it builds the document twice in a temp
// directory -- with the package and as a "twin" without it (the lines marked
// %REVIEWABLE are commented out) -- and checks:
//   (a) the build succeeds and converges, and the package causes no warnings;
//   (b) layout invariance: same page count and identical text item positions;
//   (c) the PDF carries the attachment `reviewable-map.json' and it validates;
//   (d) quoting: a known sentence of an \input chapter lies in a map box of
//       the right file whose line range contains the sentence's source lines;
//   (e) no absolute paths or user names in the map or the attachments;
//   (f) DVI mode and an old kernel (latexrelease rollback): the package does
//       nothing and the document builds.
// Exit status is non-zero when a check fails.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG_DIR = path.resolve(HERE, "..");
const STY = path.join(PKG_DIR, "reviewable.sty");
const DOCS = path.join(HERE, "docs");
const REPO_ROOT = path.resolve(PKG_DIR, "../..");

// ---------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------
const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const ONLY = opt("--only")?.split(",");
const ONLY_ENGINES = opt("--engine")?.split(",");
const KEEP = argv.includes("--keep");
const VERBOSE = argv.includes("--verbose");
const JOBS = Number(opt("--jobs") ?? Math.max(1, Math.min(4, os.cpus().length - 1)));

// ---------------------------------------------------------------------------
// Test matrix
// ---------------------------------------------------------------------------
const ENGINES = {
  pdflatex: { latexmk: "-pdf" },
  xelatex: { latexmk: "-xelatex" },
  lualatex: { latexmk: "-lualatex" },
};

/** quote: { file, start, end } -- `start`/`end` are words from the first/last
 *  source line of the sentence; `text` is what is searched in the PDF. */
const CASES = [
  {
    doc: "article",
    engines: ["pdflatex", "xelatex", "lualatex"],
    expectMap: true,
    sources: ["main.tex", "chapters/intro.tex", "chapters/appendix.tex"],
    quotes: [
      {
        file: "chapters/intro.tex",
        text: "The quick reviewer quoted this sentence from the chapter file to test the source map.",
        start: "The quick reviewer quoted",
        end: "the source map.",
      },
      {
        file: "chapters/intro.tex",
        text: "its range must still cover this closing sentence.",
        start: "its range must still cover",
        end: "its range must still cover",
      },
      {
        file: "chapters/appendix.tex",
        text: "The appendix sentence for the include test is quoted from here.",
        start: "The appendix sentence",
        end: "The appendix sentence",
      },
    ],
    kinds: ["para", "math"],
  },
  {
    doc: "twocolumn",
    engines: ["pdflatex", "xelatex", "lualatex"],
    expectMap: true,
    quotes: [
      {
        file: "chapters/body.tex",
        text: "In the right column a reviewer quotes the sentence about the twin columns of the conference paper.",
        start: "In the right column a reviewer",
        end: "twin columns of the conference paper",
      },
    ],
    kinds: ["para", "math"],
  },
  {
    doc: "beamer",
    engines: ["pdflatex", "xelatex", "lualatex"],
    expectMap: true,
    frame: true,
    quotes: [
      {
        file: "chapters/slides.tex",
        text: "The presenter shows the reviewable slide sentence on this frame.",
        start: "The presenter shows",
        end: "The presenter shows",
      },
    ],
    kinds: ["frame"],
  },
  {
    doc: "korean",
    engines: ["xelatex", "lualatex"], // kotex with UnBatang needs a Unicode engine
    expectMap: true,
    quotes: [
      {
        file: "chapters/ko.tex",
        text: "검토자가 인용한 한글 문장은 원본 줄 범위 안에 있어야 합니다.",
        start: "검토자가 인용한",
        end: "검토자가 인용한",
      },
    ],
    kinds: ["para", "math"],
  },
  {
    // T1 fonts + microtype: character protrusion is active with all engines
    // (XeTeX then uses \vadjust markers).
    doc: "protrusion",
    engines: ["pdflatex", "xelatex", "lualatex"],
    expectMap: true,
    quotes: [
      {
        file: "chapters/part.tex",
        text: "“This protruding sentence is quoted from the chapter file,” says the reviewer.",
        start: "This protruding sentence",
        end: "reviewer.",
      },
    ],
    kinds: ["para", "math"],
  },
  {
    // report, twoside, ToC, bibliography, theorem, margin note, minipage,
    // tabularx, multicol, lists, alignments, plain $$, headers with a \parbox
    doc: "stress",
    engines: ["pdflatex", "xelatex", "lualatex"],
    expectMap: true,
    maxBoxesOnPage: { 1: 1 }, // page 1: only the "Contents" heading, no .toc lines
    quotes: [
      {
        file: "chapters/stress.tex",
        text: "the stress sentence of the theorem is quoted from here.",
        start: "sentence of the theorem is quoted",
        end: "sentence of the theorem is quoted",
      },
    ],
    kinds: ["para", "math"],
  },
  { doc: "classfinal", engines: ["pdflatex", "xelatex", "lualatex"], expectMap: true },
  {
    doc: "modefinal",
    engines: ["pdflatex", "xelatex", "lualatex"],
    expectMap: false,
    expectInfo: /Package reviewable Info: mode=final/,
  },
  {
    doc: "oldkernel",
    engines: ["pdflatex"],
    expectMap: false,
    expectInfo: /Package reviewable Info: LaTeX kernel older than 2021-06-01/,
  },
  {
    doc: "pdfmanagement",
    engines: ["pdflatex", "xelatex", "lualatex"],
    expectMap: true,
    sources: ["main.tex", "chapters/part.tex"],
    quotes: [
      {
        file: "chapters/part.tex",
        text: "This chapter sentence is quoted from a document with PDF management.",
        start: "This chapter sentence",
        end: "This chapter sentence",
      },
    ],
  },
];
// DVI mode: the package must do nothing (no PDF to inspect).
const DVI_CASES = [
  { doc: "dvi", cmd: "latex" },
  { doc: "dvi", cmd: "dvilualatex" },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const results = [];
function record(name, ok, detail = "") {
  results.push({ name, ok, detail });
  const tag = ok ? "PASS" : "FAIL";
  console.log(`${tag}  ${name}${detail && (!ok || VERBOSE) ? `  -- ${detail}` : ""}`);
}

function haveCommand(cmd) {
  const r = spawnSync(cmd, ["--version"], { encoding: "utf8" });
  return r.status === 0;
}

function run(cmd, args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env: process.env });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => resolve({ code, out }));
  });
}

function copyDir(src, dst, transform) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d, transform);
    else if (transform && /\.tex$/.test(e.name)) fs.writeFileSync(d, transform(fs.readFileSync(s, "utf8")));
    else fs.copyFileSync(s, d);
  }
}

// Twin: every line marked %REVIEWABLE is commented out.
const stripPackage = (src) =>
  src
    .split("\n")
    .map((l) => (/%REVIEWABLE\s*$/.test(l) ? "%" + l : l))
    .join("\n");

async function latexmk(dir, engine) {
  const args = [
    ENGINES[engine].latexmk,
    "-norc",
    "-interaction=nonstopmode",
    "-halt-on-error",
    "-file-line-error",
    "main.tex",
  ];
  const first = await run("latexmk", args, dir);
  // A second call must find nothing to do (convergence).
  const second = first.code === 0 ? await run("latexmk", args, dir) : { code: -1, out: "" };
  return { first, second };
}

function logWarnings(dir) {
  const log = path.join(dir, "main.log");
  if (!fs.existsSync(log)) return [];
  const text = fs.readFileSync(log, "latin1").replace(/\r/g, "");
  // join continuation lines of warnings
  const lines = text.split("\n");
  const warns = [];
  for (let i = 0; i < lines.length; i++) {
    if (/Warning/.test(lines[i])) {
      let w = lines[i];
      while (i + 1 < lines.length && /^\(\w[\w-]*\)\s/.test(lines[i + 1])) w += " " + lines[++i].trim();
      warns.push(w.replace(/on input line \d+/g, "on input line N").replace(/\s+/g, " ").trim());
    }
  }
  return warns;
}

// ---------------------------------------------------------------------------
// pdf.js
// ---------------------------------------------------------------------------
let pdfjs = null;
async function loadPdfjs() {
  if (pdfjs) return pdfjs;
  const candidates = [
    path.join(REPO_ROOT, "node_modules", "pdfjs-dist"),
    path.join(process.cwd(), "node_modules", "pdfjs-dist"),
  ];
  for (const dir of candidates) {
    const entry = path.join(dir, "legacy", "build", "pdf.mjs");
    if (fs.existsSync(entry)) {
      const mod = await import(pathToFileURL(entry).href);
      pdfjs = { mod, dir };
      return pdfjs;
    }
  }
  throw new Error("pdfjs-dist not found (run npm install at the repository root)");
}

async function readPdf(file) {
  const { mod, dir } = await loadPdfjs();
  const task = mod.getDocument({
    data: new Uint8Array(fs.readFileSync(file)),
    standardFontDataUrl: dir + "/standard_fonts/",
    cMapUrl: dir + "/cmaps/",
    cMapPacked: true,
    verbosity: 0,
  });
  const doc = await task.promise;
  try {
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      pages.push({ n, items: tc.items.filter((it) => typeof it.str === "string") });
      page.cleanup();
    }
    // pdf.js >= 6 returns a Map without contents (getAttachmentContent(key));
    // older versions return a plain object with `content`.
    const raw = await doc.getAttachments();
    const attachments = {};
    const entries = raw instanceof Map ? [...raw.entries()] : Object.entries(raw ?? {});
    for (const [key, a] of entries) {
      const content = a.content ?? (doc.getAttachmentContent ? await doc.getAttachmentContent(key) : null);
      attachments[key] = { ...a, content: content ?? new Uint8Array() };
    }
    return { numPages: doc.numPages, pages, attachments };
  } finally {
    await task.destroy();
  }
}

const r2 = (v) => (Math.round(v * 100) / 100).toFixed(2);

function compareLayout(a, b) {
  if (a.numPages !== b.numPages) return `page count ${a.numPages} vs ${b.numPages} (twin)`;
  for (let p = 0; p < a.pages.length; p++) {
    // Positions (text matrix) only.  Item strings may differ (pdfLaTeX output
    // with the package has ToUnicode maps for ligatures), and pdf.js derives
    // an item's width partly from what follows it in the content stream (the
    // position markers make pdfTeX flush its text state at a paragraph's
    // end), so the width of a paragraph's last item is not a layout property.
    const sig = (it) => it.transform.map(r2).join(",");
    const ia = a.pages[p].items.filter((it) => it.str.trim() !== "").map(sig);
    const ib = b.pages[p].items.filter((it) => it.str.trim() !== "").map(sig);
    const n = Math.max(ia.length, ib.length);
    for (let i = 0; i < n; i++) {
      if (ia[i] !== ib[i]) {
        const sa = a.pages[p].items.filter((it) => it.str.trim() !== "")[i]?.str;
        const sb = b.pages[p].items.filter((it) => it.str.trim() !== "")[i]?.str;
        return `page ${p + 1} item ${i}: ${ia[i]} "${sa}" vs ${ib[i]} "${sb}" (twin)`;
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Map schema (docs/INITIAL_PROMPT.md §10.2)
// ---------------------------------------------------------------------------
function validateMap(m, { sources } = {}) {
  const errs = [];
  const isNum = (v) => typeof v === "number" && Number.isFinite(v);
  const isInt = (v) => Number.isInteger(v);
  if (!m || typeof m !== "object" || Array.isArray(m)) return ["not an object"];
  const allowed = new Set(["reviewable", "doc", "version", "granularity", "boxes", "sources"]);
  for (const k of Object.keys(m)) if (!allowed.has(k)) errs.push(`unknown key ${k}`);
  if (m.reviewable !== 1) errs.push("reviewable != 1");
  if (typeof m.doc !== "string" || !m.doc) errs.push("doc missing");
  if ("version" in m && typeof m.version !== "string") errs.push("version not a string");
  if (!["paragraph", "line"].includes(m.granularity)) errs.push("bad granularity");
  if (!Array.isArray(m.boxes)) errs.push("boxes not an array");
  else
    m.boxes.forEach((b, i) => {
      const where = `boxes[${i}]`;
      if (!isInt(b.page) || b.page < 1) errs.push(`${where}.page`);
      for (const k of ["x0", "y0", "x1", "y1"]) if (!isNum(b[k])) errs.push(`${where}.${k}`);
      if (!(b.x0 <= b.x1 && b.y0 <= b.y1)) errs.push(`${where} inverted`);
      if (typeof b.file !== "string" || !/\.(tex|ltx|latex)$/i.test(b.file)) errs.push(`${where}.file ${b.file}`);
      if (/^([a-z]:|\/|\\)/i.test(b.file ?? "")) errs.push(`${where}.file absolute`);
      if (!isInt(b.line0) || !isInt(b.line1) || b.line0 < 1 || b.line1 < b.line0) errs.push(`${where}.lines`);
      if (!["para", "math", "frame"].includes(b.kind)) errs.push(`${where}.kind`);
      const extra = Object.keys(b).filter((k) => !["page", "x0", "y0", "x1", "y1", "file", "line0", "line1", "kind"].includes(k));
      if (extra.length) errs.push(`${where} extra keys ${extra}`);
    });
  if ("sources" in m) {
    if (!Array.isArray(m.sources) || m.sources.some((s) => typeof s !== "string")) errs.push("sources");
  }
  if (sources) {
    for (const s of sources) if (!m.sources?.includes(s)) errs.push(`sources lacks ${s}`);
  }
  return errs;
}

// ---------------------------------------------------------------------------
// Quoting check
// ---------------------------------------------------------------------------
const norm = (s) => s.normalize("NFKC").replace(/\s+/g, "");

function findQuote(pages, text) {
  const target = norm(text);
  for (const pg of pages) {
    let flat = "";
    const owner = [];
    pg.items.forEach((it, i) => {
      for (const ch of norm(it.str)) {
        flat += ch;
        owner.push(i);
      }
    });
    const at = flat.indexOf(target);
    if (at >= 0) {
      const idx = [...new Set(owner.slice(at, at + target.length))];
      return { page: pg.n, items: idx.map((i) => pg.items[i]) };
    }
  }
  return null;
}

function itemBox(it) {
  const [a, b, , , e, f] = it.transform;
  const size = Math.hypot(a, b) || it.height || 10;
  return { x0: e, x1: e + (it.width || 0), y0: f - 0.2 * size, y1: f + 0.8 * size };
}
const overlaps = (r, b) => r.x0 < b.x1 && r.x1 > b.x0 && r.y0 < b.y1 && r.y1 > b.y0;

function sourceLine(dir, file, words) {
  const lines = fs.readFileSync(path.join(dir, file), "utf8").split(/\r?\n/);
  const i = lines.findIndex((l) => l.includes(words));
  return i >= 0 ? i + 1 : -1;
}

// ---------------------------------------------------------------------------
// Privacy check
// ---------------------------------------------------------------------------
function privacyNeedles(tmp) {
  const user = (() => {
    try {
      return os.userInfo().username;
    } catch {
      return "";
    }
  })();
  const home = os.homedir();
  const needles = new Set(["C:", "c:", "/Users/", "\\Users\\", "/home/"]);
  for (const v of [user, home, tmp, home.replace(/\\/g, "/"), tmp.replace(/\\/g, "/")]) if (v && v.length > 2) needles.add(v);
  return [...needles];
}

// ---------------------------------------------------------------------------
// One case
// ---------------------------------------------------------------------------
async function runCase(c, engine, tmpRoot) {
  const name = `${c.doc}/${engine}`;
  const base = path.join(tmpRoot, `${c.doc}-${engine}`);
  const pkgDir = path.join(base, "pkg");
  const twinDir = path.join(base, "twin");
  copyDir(path.join(DOCS, c.doc), pkgDir);
  fs.copyFileSync(STY, path.join(pkgDir, "reviewable.sty"));
  copyDir(path.join(DOCS, c.doc), twinDir, stripPackage);

  const [pb, tb] = await Promise.all([latexmk(pkgDir, engine), latexmk(twinDir, engine)]);
  // (a) build, convergence, warnings
  if (pb.first.code !== 0 || tb.first.code !== 0) {
    const bad = pb.first.code !== 0 ? pb.first : tb.first;
    const errLine = (bad.out.match(/^.*:\d+: .*$/m) || bad.out.match(/^! .*$/m) || [""])[0];
    record(`${name} (a) build`, false, `${pb.first.code !== 0 ? "package" : "twin"} build failed: ${errLine}`);
    return;
  }
  const converged = !/Run number \d+ of rule/.test(pb.second.out);
  const pkgWarn = logWarnings(pkgDir);
  const twinWarn = new Set(logWarnings(twinDir));
  const extra = pkgWarn.filter((w) => !twinWarn.has(w) || /reviewable/i.test(w));
  const info = fs.readFileSync(path.join(pkgDir, "main.log"), "latin1");
  record(
    `${name} (a) build/converge/no warnings`,
    converged && extra.length === 0 && (!c.expectInfo || c.expectInfo.test(info)),
    !converged
      ? "latexmk did not converge"
      : extra.length
        ? `package-only warnings: ${extra.slice(0, 3).join(" | ")}`
        : c.expectInfo && !c.expectInfo.test(info)
          ? `missing info line ${c.expectInfo}`
          : "",
  );

  const pdf = await readPdf(path.join(pkgDir, "main.pdf"));
  const twin = await readPdf(path.join(twinDir, "main.pdf"));
  // (b) layout
  const diff = compareLayout(pdf, twin);
  record(`${name} (b) layout invariance`, diff === null, diff ?? `${pdf.numPages} pages`);

  // (c) attachment
  const att = pdf.attachments["reviewable-map.json"];
  if (!c.expectMap) {
    record(`${name} (c) no attachment`, !att && Object.keys(pdf.attachments).length === 0, Object.keys(pdf.attachments).join(","));
    return;
  }
  if (!att) {
    record(`${name} (c) attachment`, false, `attachments: ${Object.keys(pdf.attachments).join(",") || "none"}`);
    return;
  }
  const mapText = new TextDecoder("utf-8").decode(att.content);
  let map;
  try {
    map = JSON.parse(mapText);
  } catch (e) {
    record(`${name} (c) attachment`, false, `invalid JSON: ${e.message}`);
    return;
  }
  const errs = validateMap(map, { sources: c.sources });
  const onDisk = fs.readFileSync(path.join(pkgDir, "main-reviewable-map.json"), "utf8");
  const kindsOk = (c.kinds ?? []).every((k) => map.boxes.some((b) => b.kind === k));
  record(
    `${name} (c) attachment + schema`,
    errs.length === 0 && map.boxes.length > 0 && onDisk === mapText && kindsOk,
    errs.length
      ? errs.slice(0, 5).join("; ")
      : onDisk !== mapText
        ? "attached map differs from the map on disk (not converged)"
        : !kindsOk
          ? `missing kinds (have ${[...new Set(map.boxes.map((b) => b.kind))]})`
          : `${map.boxes.length} boxes`,
  );
  if (c.sources) {
    const missing = c.sources.filter((s) => !pdf.attachments[s]);
    const same = c.sources.every(
      (s) => !pdf.attachments[s] || Buffer.from(pdf.attachments[s].content).equals(fs.readFileSync(path.join(pkgDir, s))),
    );
    record(`${name} (c) source=embed attachments`, missing.length === 0 && same, missing.length ? `missing ${missing}` : "");
  }
  if (c.maxBoxesOnPage) {
    // e.g. a table of contents (read from the generated .toc) must not be mapped
    const over = Object.entries(c.maxBoxesOnPage).filter(
      ([p, n]) => map.boxes.filter((b) => b.page === Number(p)).length > n,
    );
    record(
      `${name} (c) generated files not mapped`,
      over.length === 0,
      over.map(([p, n]) => `page ${p}: more than ${n} boxes`).join(", "),
    );
  }

  // (d) quoting
  for (const q of c.quotes ?? []) {
    const found = findQuote(pdf.pages, q.text);
    if (!found) {
      record(`${name} (d) quote "${q.start}"`, false, "sentence not found in the PDF text");
      continue;
    }
    const l0 = sourceLine(pkgDir, q.file, q.start);
    const l1 = sourceLine(pkgDir, q.file, q.end);
    const boxes = map.boxes.filter((b) => b.page === found.page && b.file === q.file);
    const covers = (it, line) => boxes.some((b) => overlaps(itemBox(it), b) && b.line0 <= line && line <= b.line1);
    const first = found.items[0];
    const last = found.items[found.items.length - 1];
    const ok = l0 > 0 && l1 > 0 && covers(first, l0) && covers(last, l1);
    record(
      `${name} (d) quote "${q.start}"`,
      ok,
      `page ${found.page}, source lines ${l0}-${l1}, candidate boxes ${boxes
        .map((b) => `[${b.line0}-${b.line1} ${b.x0},${b.y0},${b.x1},${b.y1}]`)
        .join(" ")}, first item at ${JSON.stringify(itemBox(first))}`,
    );
  }

  // (e) privacy: map + attachment names and contents; whole PDF vs twin
  const needles = privacyNeedles(tmpRoot);
  const hay = [mapText, ...Object.keys(pdf.attachments)];
  for (const [k, v] of Object.entries(pdf.attachments)) if (k !== "reviewable-map.json") hay.push(new TextDecoder().decode(v.content));
  const leakMap = needles.filter((n) => hay.some((h) => h.includes(n)));
  const rawPkg = fs.readFileSync(path.join(pkgDir, "main.pdf")).toString("latin1");
  const rawTwin = fs.readFileSync(path.join(twinDir, "main.pdf")).toString("latin1");
  const leakPdf = needles.filter((n) => n.length > 3 && rawPkg.includes(n) && !rawTwin.includes(n));
  record(
    `${name} (e) no absolute paths / user names`,
    leakMap.length === 0 && leakPdf.length === 0,
    [...leakMap, ...leakPdf].map((n) => JSON.stringify(n)).join(", "),
  );
}

async function runDviCase(c, tmpRoot) {
  const name = `${c.doc}/${c.cmd} (f) DVI mode`;
  if (!haveCommand(c.cmd)) {
    record(name, true, "skipped: command not available");
    return;
  }
  const dir = path.join(tmpRoot, `${c.doc}-${c.cmd}`);
  copyDir(path.join(DOCS, c.doc), dir);
  fs.copyFileSync(STY, path.join(dir, "reviewable.sty"));
  const r1 = await run(c.cmd, ["-interaction=nonstopmode", "-halt-on-error", "main.tex"], dir);
  const r2 = await run(c.cmd, ["-interaction=nonstopmode", "-halt-on-error", "main.tex"], dir);
  const log = fs.existsSync(path.join(dir, "main.log")) ? fs.readFileSync(path.join(dir, "main.log"), "latin1") : "";
  const ok =
    r1.code === 0 &&
    r2.code === 0 &&
    fs.existsSync(path.join(dir, "main.dvi")) &&
    /Package reviewable Info: DVI mode/.test(log) &&
    !/reviewable Warning/.test(log) &&
    !fs.existsSync(path.join(dir, "main-reviewable-map.json"));
  record(name, ok, ok ? "" : `exit ${r1.code}/${r2.code}; ${(log.match(/^! .*$/m) || [""])[0]}`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function pool(tasks, n) {
  const queue = [...tasks];
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (queue.length) await queue.shift()();
    }),
  );
}

async function main() {
  if (!haveCommand("latexmk")) {
    console.error("latexmk not found on PATH");
    process.exit(2);
  }
  await loadPdfjs();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "reviewable-test-"));
  console.log(`reviewable.sty tests in ${tmpRoot}`);
  const tasks = [];
  for (const c of CASES) {
    if (ONLY && !ONLY.includes(c.doc)) continue;
    for (const e of c.engines) {
      if (ONLY_ENGINES && !ONLY_ENGINES.includes(e)) continue;
      tasks.push(() =>
        runCase(c, e, tmpRoot).catch((err) => record(`${c.doc}/${e}`, false, err.stack || String(err))),
      );
    }
  }
  for (const c of DVI_CASES) {
    if (ONLY && !ONLY.includes(c.doc)) continue;
    tasks.push(() => runDviCase(c, tmpRoot).catch((err) => record(`${c.doc}/${c.cmd}`, false, String(err))));
  }
  await pool(tasks, JOBS);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    console.log("Failed:");
    for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
  }
  if (!KEEP && failed.length === 0) fs.rmSync(tmpRoot, { recursive: true, force: true });
  else console.log(`(build directories kept in ${tmpRoot})`);
  process.exit(failed.length ? 1 : 0);
}

main();
