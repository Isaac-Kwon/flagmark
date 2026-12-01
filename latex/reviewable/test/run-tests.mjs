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
//       nothing and the document builds;
//   (g) line granularity (`granularity=line', LuaLaTeX): the map says
//       "line" (other engines: "paragraph"), and the output line holding the
//       start/end of a quoted sentence has a line box whose range is within
//       +-1 of the sentence's source line; no .synctex file is written unless
//       the build asked for one;
//   (h) reviewable-attach (cases built with -synctex=1): the relativized
//       SyncTeX file is attached as `reviewable-synctex.gz' next to the map,
//       holds only relative project paths, and the PDF still has the same
//       pages and text (and passes `qpdf --check' when qpdf is installed);
//   (i) \reviewmark (`marks' cases, visible by design, so no layout
//       comparison): the marks appear in mode=review and not in mode=final;
//   (k) review comments (`comments' cases, option comments=<file>; visible by
//       design, so the twin is only used for the warnings): every comment with
//       a source position has its superscript label at the start of its
//       paragraph, on that paragraph's page (and a margin note there where a
//       margin can be used, none elsewhere); comments without a place have no
//       label; margin notes do not overlap; a long note ends with an ellipsis;
//       the list `Review comments' has every comment in order; with hyperref
//       labels and list entries link to each other; no map box covers comment
//       text (margin notes, list).  `restore' cases then check that the
//       sources are unchanged, remove the option, rebuild in place and compare
//       the layout with the twin (the document is as without the package).
// A case may have a `variant' (named <doc>+<variant>) with extra package
// options (`pkgOptions').  --only accepts <doc> (all variants) or
// <doc>+<variant>.
// Exit status is non-zero when a check fails.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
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
    synctex: true, // (h) reviewable-attach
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
    synctex: true, // reviewable-attach on a PDF written through l3pdfmanagement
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
  // --- L3: line granularity (LuaLaTeX; other engines keep paragraphs) -----
  {
    doc: "article",
    variant: "line",
    pkgOptions: "granularity=line",
    engines: ["lualatex", "pdflatex", "xelatex"],
    expectMap: true,
    lineQuotes: true, // (g) per-line check under LuaLaTeX
    noSynctexFile: true,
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
        file: "chapters/intro.tex",
        text: "veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea",
        start: "veniam, quis nostrud exercitation",
        end: "veniam, quis nostrud exercitation",
      },
      {
        file: "main.tex",
        text: "with \\noindent check that character protrusion is unchanged by the",
        start: "with \\verb|\\noindent| check",
        end: "with \\verb|\\noindent| check",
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
    // the user's own SyncTeX run: glue tags instead of glyph tags; the
    // .synctex.gz file must still be written
    doc: "article",
    variant: "line-synctex",
    pkgOptions: "granularity=line",
    engines: ["lualatex"],
    expectMap: true,
    synctex: true,
    lineQuotes: true,
    quotes: [
      {
        file: "chapters/intro.tex",
        text: "The quick reviewer quoted this sentence from the chapter file to test the source map.",
        start: "The quick reviewer quoted",
        end: "the source map.",
      },
    ],
    kinds: ["para", "math"],
  },
  {
    doc: "twocolumn",
    variant: "line",
    pkgOptions: "granularity=line",
    engines: ["lualatex"],
    expectMap: true,
    lineQuotes: true,
    quotes: [
      {
        file: "chapters/body.tex",
        text: "In the right column a reviewer quotes the sentence about the twin columns of the conference paper.",
        start: "In the right column a reviewer",
        end: "twin columns of the conference paper",
      },
      {
        file: "chapters/body.tex",
        text: "Paragraph 12 of the body.",
        start: "Paragraph 12 of the body.",
        end: "Paragraph 12 of the body.",
      },
    ],
    kinds: ["para", "math"],
  },
  {
    doc: "korean",
    variant: "line",
    pkgOptions: "granularity=line",
    engines: ["lualatex"],
    expectMap: true,
    lineQuotes: true,
    quotes: [
      {
        file: "chapters/ko.tex",
        text: "검토자가 인용한 한글 문장은 원본 줄 범위 안에 있어야 합니다.",
        start: "검토자가 인용한",
        end: "검토자가 인용한",
      },
      {
        file: "main.tex",
        text: "이 문서는 한글 조판을 시험합니다.",
        start: "이 문서는 한글 조판을",
        end: "이 문서는 한글 조판을",
      },
    ],
    kinds: ["para", "math"],
  },
  {
    // minipage, tabularx, multicol, margin notes, ToC, bibliography, ...
    doc: "stress",
    variant: "line",
    pkgOptions: "granularity=line",
    engines: ["lualatex"],
    expectMap: true,
    lineQuotes: true,
    maxBoxesOnPage: { 1: 1 },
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
  {
    doc: "protrusion",
    variant: "line",
    pkgOptions: "granularity=line",
    engines: ["lualatex"],
    expectMap: true,
    lineQuotes: true,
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
    // beamer ignores granularity=line (frame bodies are macro arguments)
    doc: "beamer",
    variant: "line",
    pkgOptions: "granularity=line",
    engines: ["lualatex"],
    expectMap: true,
    frame: true,
    kinds: ["frame"],
  },
  // --- L3: \reviewmark (visible by design: no layout comparison) ----------
  {
    doc: "reviewmark",
    engines: ["pdflatex", "xelatex", "lualatex"],
    expectMap: true,
    marks: { visible: ["a1b2c3", "d4e5f6", "0a0b0c", "f00ba4", "beef01", "cafe02"], margin: ["p1-l3-a1b2c3"] },
  },
  {
    doc: "reviewmark",
    variant: "final",
    pkgOptions: "mode=final",
    engines: ["pdflatex", "lualatex"],
    expectMap: false,
    expectInfo: /Package reviewable Info: mode=final/,
    marks: { hidden: ["a1b2c3", "d4e5f6", "p1-l3"] },
  },
  {
    doc: "reviewmark-beamer",
    engines: ["pdflatex", "xelatex", "lualatex"],
    expectMap: true,
    marks: { visible: ["a1b2c3", "d4e5f6"], hidden: ["p1-l3-a1b2c3"] },
  },
  // --- L4: review comments, option comments=<file> (visible by design) ----
  // items: label, anchor (start of the paragraph's text; none = no label),
  // margin (a margin note is expected), ellipsis (the note is cut), list
  // (text of the list entry).
  {
    doc: "comments-md",
    engines: ["pdflatex", "xelatex", "lualatex"],
    expectMap: true,
    restore: true,
    comments: {
      links: true,
      header: "main.pdf, J. Doe, M. Kwon",
      specials: true,
      items: [
        { label: "R1", list: "Page comment: the figures are too small overall." },
        { label: "R2", anchor: "This opening paragraph of the main file", margin: true, list: "A second paragraph of the same comment." },
        { label: "R3", anchor: "The first stacked paragraph is short.", margin: true, ellipsis: true, list: "including the last sentence. The last sentence ends here." },
        { label: "R4", anchor: "The second stacked paragraph is short too.", margin: true, list: "its note is pushed below the first one." },
        { label: "R5", anchor: "The third stacked paragraph closes the stack.", margin: true, list: "A comment on the third stacked paragraph." },
        { label: "R6", anchor: "The list item that a reviewer commented on.", margin: true, list: "A comment on a list item." },
        { label: "R7", anchor: "A paragraph inside a minipage", margin: true, list: "the label goes to the paragraph that holds the minipage." },
        { label: "R8", list: "A comment without a source position appears in the list only." },
        { label: "R9", anchor: "The paragraph on the second page is quoted", margin: true, list: "A comment on the paragraph on the second page." },
        { label: "R10", anchor: "A figure", margin: false, list: "it belongs to the paragraph of the figure body (label only)." },
        { label: "R11", anchor: "The closing paragraph of the main file", margin: true, list: "the comment goes to the next paragraph that begins after it." },
        { label: "R12", list: "A comment on a file that is not in the document is only listed." },
        { label: "R13", list: "A page comment on page three, written before page two in the file." },
      ],
    },
  },
  {
    doc: "comments-md",
    variant: "final",
    pkgOptions: "mode=final",
    engines: ["pdflatex", "lualatex"],
    expectMap: false,
    expectInfo: /Package reviewable Info: mode=final/,
    comments: { hidden: true },
  },
  {
    // line granularity: the lines of margin notes and of the list are not
    // recorded either
    doc: "comments-md",
    variant: "line",
    pkgOptions: "granularity=line",
    engines: ["lualatex"],
    expectMap: true,
    lineQuotes: true,
    comments: {
      links: true,
      items: [
        { label: "R2", anchor: "This opening paragraph of the main file", margin: true, list: "A second paragraph of the same comment." },
        { label: "R3", anchor: "The first stacked paragraph is short.", margin: true, ellipsis: true, list: "The last sentence ends here." },
      ],
      partial: true, // only these items are looked at
    },
  },
  {
    // a missing file: one warning, nothing drawn, the layout is unchanged
    doc: "comments-tex",
    variant: "missing",
    pkgOptions: "comments=no-such-file.md",
    engines: ["pdflatex", "lualatex"],
    expectMap: true,
    expectWarning: /Package reviewable Warning: Comments file `no-such-file\.md' not found/,
    comments: { hidden: true },
  },
  {
    doc: "comments-tex",
    engines: ["pdflatex", "xelatex", "lualatex"],
    expectMap: true,
    comments: {
      header: "my_paper.pdf, Jane Doe, Zoë Ünal",
      specials: true,
      items: [
        { label: "R1", list: "Overall: the introduction is long." },
        { label: "R2", anchor: "The main file has a paragraph", margin: true, list: "Second paragraph with accents: é ü ß Œ." },
        { label: "R3", anchor: "The chapter file has an underscore", margin: true, list: "A comment on the chapter file with the underscore in its name." },
        { label: "R4", anchor: "A second paragraph of the chapter", margin: true, list: "Zoë says: 50% of this is fine & the rest is ~ok." },
        { label: "R5", list: "An unplaced comment is only listed." },
      ],
    },
  },
  {
    doc: "comments-korean",
    engines: ["xelatex", "lualatex"], // kotex with UnBatang needs a Unicode engine
    expectMap: true,
    comments: {
      links: true,
      header: "보고서_최종.pdf, 홍길동, Jane Doe",
      specials: true,
      items: [
        { label: "R1", list: "전체적으로 그림이 너무 작습니다." },
        { label: "R2", anchor: "이 문서는 한글 리뷰 코멘트를", margin: true, list: "표현이 어색합니다. 더 짧게." },
        { label: "R3", anchor: "검토자가 인용한 한글 문장은", margin: true, list: "끝. 둘째 문단입니다." },
        { label: "R4", anchor: "두 번째 문단에도 특수문자가", margin: true, list: "값이 틀림, ±1.1 LSB." },
      ],
    },
  },
  {
    // the same comments from the review file (.md) instead
    doc: "comments-korean",
    variant: "md",
    pkgOptions: "comments=main.review.md",
    engines: ["xelatex", "lualatex"],
    expectMap: true,
    comments: {
      links: true,
      header: "보고서_최종.pdf, 홍길동, Jane Doe",
      specials: true,
      items: [
        { label: "R1", list: "전체적으로 그림이 너무 작습니다." },
        { label: "R2", anchor: "이 문서는 한글 리뷰 코멘트를", margin: true, list: "표현이 어색합니다. 더 짧게." },
        { label: "R3", anchor: "검토자가 인용한 한글 문장은", margin: true, list: "끝. 둘째 문단입니다." },
        { label: "R4", anchor: "두 번째 문단에도 특수문자가", margin: true, list: "값이 틀림, ±1.1 LSB." },
      ],
    },
  },
  {
    doc: "comments-twocolumn",
    engines: ["pdflatex", "xelatex", "lualatex"],
    expectMap: true,
    comments: {
      links: true,
      items: [
        { label: "R1", anchor: "The left column paragraph that a reviewer", margin: false, list: "A comment on the left column." },
        { label: "R2", anchor: "The right column paragraph that a reviewer", margin: false, list: "A comment on the right column." },
      ],
    },
  },
  {
    // beamer: comments in a frame go to its first paragraph (frame bodies are
    // macro arguments: every paragraph reports the \end{frame} line)
    doc: "comments-beamer",
    engines: ["pdflatex", "xelatex", "lualatex"],
    expectMap: true,
    comments: {
      links: true,
      items: [
        { label: "R1", anchor: "The first slide sentence", margin: false, list: "A comment on the first slide." },
        { label: "R2", list: "Page comment on the second slide." },
        { label: "R3", anchor: "The second slide has a list.", margin: false, list: "A comment on the item of the second slide." },
      ],
    },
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
// On GitHub Actions every failure is also printed as an annotation, so that it
// is visible on the run's summary page without access to the job log.
const GHA = Boolean(process.env.GITHUB_ACTIONS);
const ghaEscape = (s) => String(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
function record(name, ok, detail = "") {
  results.push({ name, ok, detail });
  const tag = ok ? "PASS" : "FAIL";
  console.log(`${tag}  ${name}${detail && (!ok || VERBOSE) ? `  -- ${detail}` : ""}`);
  if (!ok && GHA) {
    const doc = name.split(" ")[0];
    const title = `reviewable ${doc}`.replace(/[:,]/g, " ");
    console.log(`::error title=${ghaEscape(title)}::${ghaEscape(`${name}: ${detail}`.slice(0, 4000))}`);
  }
}

// Why a build failed: TeX errors with context, missing files, packages and fonts
// (from the log, else from latexmk's output).
function buildErrors(dir, out) {
  const logFile = path.join(dir, "main.log");
  const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, "latin1").replace(/\r/g, "") : "";
  const found = [];
  const lines = log.split("\n");
  const re = /^! |^\S+:\d+: |not found|could not find|cannot find|not loadable|fontspec error|luaotfload.*error/i;
  for (let i = 0; i < lines.length && found.length < 4; i++) {
    if (!re.test(lines[i])) continue;
    // the message and its continuation lines (`(fontspec) ...', `l.12 ...')
    let j = i + 1;
    while (j < lines.length && j < i + 8 && !/^\s*$/.test(lines[j]) && !re.test(lines[j])) j++;
    found.push(lines.slice(i, j).join(" ").replace(/\s+/g, " ").trim());
    i = j - 1;
  }
  if (!found.length) {
    const m = out.match(/^.*(?:error|not found).*$/gim);
    if (m) found.push(...m.slice(0, 4));
  }
  if (!found.length) found.push(out.trim().split("\n").slice(-8).join(" | "));
  return found.join(" || ");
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

// Extra package options for a variant.
const addOptions = (opts) => (src) =>
  opts
    ? src
        .replace(/\\usepackage\{reviewable\}/g, `\\usepackage[${opts}]{reviewable}`)
        .replace(/\\usepackage\[([^\]]*)\]\{reviewable\}/g, (m, o) => (o.includes(opts) ? m : `\\usepackage[${o},${opts}]{reviewable}`))
    : src;

const caseName = (c) => (c.variant ? `${c.doc}+${c.variant}` : c.doc);

async function latexmk(dir, engine, { synctex = false } = {}) {
  const args = [
    ENGINES[engine].latexmk,
    "-norc",
    "-interaction=nonstopmode",
    "-halt-on-error",
    "-file-line-error",
    ...(synctex ? ["-synctex=1"] : []),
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
      const links = (await page.getAnnotations())
        .filter((a) => a.subtype === "Link" && typeof a.dest === "string")
        .map((a) => ({ dest: a.dest, rect: a.rect }));
      pages.push({ n, items: tc.items.filter((it) => typeof it.str === "string"), links });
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
  const name = `${caseName(c)}/${engine}`;
  const base = path.join(tmpRoot, `${caseName(c)}-${engine}`);
  const pkgDir = path.join(base, "pkg");
  const twinDir = path.join(base, "twin");
  copyDir(path.join(DOCS, c.doc), pkgDir, addOptions(c.pkgOptions));
  fs.copyFileSync(STY, path.join(pkgDir, "reviewable.sty"));
  // \reviewmark changes the output by design: no twin
  const twinWanted = !c.marks;
  if (twinWanted) copyDir(path.join(DOCS, c.doc), twinDir, stripPackage);

  const [pb, tb] = await Promise.all([
    latexmk(pkgDir, engine, { synctex: c.synctex }),
    twinWanted ? latexmk(twinDir, engine, { synctex: c.synctex }) : null,
  ]);
  // (a) build, convergence, warnings
  if (pb.first.code !== 0 || (tb && tb.first.code !== 0)) {
    const bad = pb.first.code !== 0 ? pb.first : tb.first;
    const errLine = (bad.out.match(/^.*:\d+: .*$/m) || bad.out.match(/^! .*$/m) || [""])[0];
    record(`${name} (a) build`, false, `${pb.first.code !== 0 ? "package" : "twin"} build failed: ${errLine}`);
    return;
  }
  const converged = !/Run number \d+ of rule/.test(pb.second.out);
  const pkgWarn = logWarnings(pkgDir);
  const twinWarn = new Set(tb ? logWarnings(twinDir) : []);
  const expected = c.expectWarning ? pkgWarn.filter((w) => c.expectWarning.test(w)) : [];
  const extra = (tb ? pkgWarn.filter((w) => !twinWarn.has(w) || /reviewable/i.test(w)) : pkgWarn.filter((w) => /reviewable/i.test(w))).filter(
    (w) => !expected.includes(w),
  );
  const info = fs.readFileSync(path.join(pkgDir, "main.log"), "latin1");
  record(
    `${name} (a) build/converge/no warnings`,
    converged && extra.length === 0 && (!c.expectInfo || c.expectInfo.test(info)) && (!c.expectWarning || expected.length === 1),
    !converged
      ? "latexmk did not converge"
      : extra.length
        ? `package-only warnings: ${extra.slice(0, 3).join(" | ")}`
        : c.expectInfo && !c.expectInfo.test(info)
          ? `missing info line ${c.expectInfo}`
          : c.expectWarning && expected.length !== 1
            ? `${expected.length} warnings ${c.expectWarning} (want 1)`
            : "",
  );

  const pdf = await readPdf(path.join(pkgDir, "main.pdf"));
  // (b) layout (review comments change it on purpose: see `restore' below)
  const commentsShown = Boolean(c.comments) && !c.comments.hidden;
  if (tb && !commentsShown) {
    const twin = await readPdf(path.join(twinDir, "main.pdf"));
    const diff = compareLayout(pdf, twin);
    record(`${name} (b) layout invariance`, diff === null, diff ?? `${pdf.numPages} pages`);
  }
  // (i) marks
  if (c.marks) {
    const text = norm(pdf.pages.map((p) => p.items.map((it) => it.str).join(" ")).join(" "));
    const missing = (c.marks.visible ?? []).filter((s) => !text.includes(norm(s)));
    const present = (c.marks.hidden ?? []).filter((s) => text.includes(norm(s)));
    const margin = (c.marks.margin ?? []).filter((s) => !text.includes(norm(s)));
    record(
      `${name} (i) review marks`,
      missing.length === 0 && present.length === 0 && margin.length === 0,
      [missing.length ? `missing ${missing}` : "", present.length ? `unexpected ${present}` : "", margin.length ? `no margin note ${margin}` : ""]
        .filter(Boolean)
        .join("; "),
    );
  }
  // (k) review comments
  const commentText = c.comments ? commentsCheck(name, pdf, c.comments) : null;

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
  if (commentText) {
    // comment text (margin notes, the list) is never recorded in the map
    const hit = commentText.filter((t) => map.boxes.some((b) => b.page === t.page && overlaps(itemBox(t.it), b)));
    record(
      `${name} (k) comment text not in the map`,
      hit.length === 0,
      hit.length ? `map boxes cover ${hit.slice(0, 3).map((t) => `p${t.page} "${t.it.str}"`).join(", ")}` : `${commentText.length} items`,
    );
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

  // (g) line granularity
  const lineMode = Boolean(c.lineQuotes) && engine === "lualatex";
  if (c.pkgOptions?.includes("granularity=line")) {
    const want = lineMode ? "line" : "paragraph";
    const synctexFile = fs.existsSync(path.join(pkgDir, "main.synctex.gz"));
    record(
      `${name} (g) granularity "${want}"`,
      map.granularity === want && synctexFile === Boolean(c.synctex),
      map.granularity !== want
        ? `map says ${map.granularity}`
        : synctexFile !== Boolean(c.synctex)
          ? `main.synctex.gz ${synctexFile ? "written although not requested" : "missing"}`
          : "",
    );
  }

  // (d) quoting (paragraph: the range covers the sentence; line: +-1)
  for (const q of c.quotes ?? []) {
    const found = findQuote(pdf.pages, q.text);
    if (!found) {
      record(`${name} (d) quote "${q.start}"`, false, "sentence not found in the PDF text");
      continue;
    }
    const l0 = sourceLine(pkgDir, q.file, q.start);
    const l1 = sourceLine(pkgDir, q.file, q.end);
    const boxes = map.boxes.filter((b) => b.page === found.page && b.file === q.file);
    const first = found.items[0];
    const last = found.items[found.items.length - 1];
    if (lineMode) {
      // the line box on the item's baseline: a tight range within +-1 of the
      // sentence's source line
      const lineBox = (it) => {
        const [, , , , e, f] = it.transform;
        const x1 = e + (it.width || 0);
        return boxes.find((b) => b.kind === "para" && b.y0 - 0.5 <= f && f <= b.y1 + 0.5 && e < b.x1 && x1 > b.x0);
      };
      const near = (b, line) => Boolean(b) && b.line1 - b.line0 <= 3 && b.line0 - 1 <= line && line <= b.line1 + 1;
      const b0 = lineBox(first);
      const b1 = lineBox(last);
      record(
        `${name} (d) line quote "${q.start}"`,
        l0 > 0 && l1 > 0 && near(b0, l0) && near(b1, l1),
        `page ${found.page}, source lines ${l0}-${l1}, line boxes ${b0 ? `${b0.line0}-${b0.line1}` : "none"} / ${b1 ? `${b1.line0}-${b1.line1}` : "none"}`,
      );
      continue;
    }
    const covers = (it, line) => boxes.some((b) => overlaps(itemBox(it), b) && b.line0 <= line && line <= b.line1);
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
  const rawTwin = tb ? fs.readFileSync(path.join(twinDir, "main.pdf")).toString("latin1") : "";
  const leakPdf = tb ? needles.filter((n) => n.length > 3 && rawPkg.includes(n) && !rawTwin.includes(n)) : [];
  record(
    `${name} (e) no absolute paths / user names`,
    leakMap.length === 0 && leakPdf.length === 0,
    [...leakMap, ...leakPdf].map((n) => JSON.stringify(n)).join(", "),
  );

  // (h) reviewable-attach
  if (c.synctex) await attachCheck(name, pkgDir, pdf, mapText, needles);

  // (k) without the option the document is as before (sources untouched)
  if (c.restore) await restoreCheck(name, c, engine, pkgDir, twinDir);
}

// ---------------------------------------------------------------------------
// (k) review comments
// ---------------------------------------------------------------------------
const fontSize = (it) => Math.hypot(it.transform[0], it.transform[1]) || it.height || 10;
const SMALL = 8; // labels and margin notes are \tiny; body text is larger
const hasLabel = (it, label) => it.str.trim().split(/[\s,]+/).includes(label);

/** Checks the drawing of the comments; returns the comment text items (margin
 *  notes and the list) for the map check. */
function commentsCheck(name, pdf, spec) {
  const errs = [];
  const all = pdf.pages.flatMap((pg) => pg.items.filter((it) => it.str.trim()).map((it) => ({ page: pg.n, it })));
  const smallLabels = (label) => all.filter(({ it }) => fontSize(it) < SMALL && hasLabel(it, label));
  // right edge of the body text on a page (items in body size)
  const textRight = (n) =>
    Math.max(0, ...pdf.pages[n - 1].items.filter((it) => it.str.trim() && fontSize(it) >= SMALL).map((it) => it.transform[4] + it.width));
  const headingAt = (() => {
    for (const pg of pdf.pages) {
      const i = pg.items.findIndex((it) => /^Review comments/.test(it.str.trim()));
      if (i >= 0) return { page: pg.n, index: i };
    }
    return null;
  })();
  if (spec.hidden) {
    const labels = all.filter(({ it }) => fontSize(it) < SMALL && /^R\d+/.test(it.str.trim()));
    record(
      `${name} (k) no comments drawn`,
      !headingAt && labels.length === 0,
      headingAt ? "list present" : labels.length ? `labels ${labels.map(({ it }) => it.str)}` : "",
    );
    return null;
  }
  // margin items: small text right of the body text
  const margin = all.filter(({ page, it }) => fontSize(it) < SMALL && it.transform[4] > textRight(page) - 0.5);
  for (const item of spec.items) {
    const labels = smallLabels(item.label);
    if (!item.anchor) {
      if (labels.length) errs.push(`${item.label}: unexpected label on page ${labels[0].page}`);
      continue;
    }
    const found = findQuote(pdf.pages, item.anchor);
    if (!found) {
      errs.push(`${item.label}: paragraph "${item.anchor}" not found`);
      continue;
    }
    const first = found.items[0];
    const [, , , , fx, fy] = first.transform;
    const sup = labels.find(
      ({ page, it }) => page === found.page && Math.abs(it.transform[5] - fy) < 9 && it.transform[4] <= fx + 1 && it.transform[4] > fx - 40,
    );
    if (!sup) {
      errs.push(
        `${item.label}: no label at "${item.anchor}" (page ${found.page}); labels at ${labels.map(({ page, it }) => `p${page} ${it.transform[4].toFixed(0)},${it.transform[5].toFixed(0)}`).join(" ") || "none"}`,
      );
      continue;
    }
    const elsewhere = labels.filter(({ page }) => page !== found.page);
    if (elsewhere.length) errs.push(`${item.label}: label also on page ${elsewhere[0].page}`);
    const notes = labels.filter(({ page, it }) => page === found.page && it.transform[4] > textRight(page) - 0.5);
    if (item.margin && notes.length === 0) errs.push(`${item.label}: no margin note on page ${found.page}`);
    if (!item.margin && notes.length) errs.push(`${item.label}: unexpected margin note`);
    if (item.ellipsis) {
      const top = notes[0]?.it.transform[5] ?? 0;
      const cut = margin.some(({ page, it }) => page === found.page && it.transform[5] <= top && /…|\.\.\./.test(norm(it.str)));
      if (!cut) errs.push(`${item.label}: margin note not cut with an ellipsis`);
    }
    if (spec.links) {
      const n = item.label.slice(1);
      const pg = pdf.pages[found.page - 1];
      if (!pg.links.some((l) => l.dest === `reviewable.l.${n}`)) errs.push(`${item.label}: label not linked to the list`);
      if (!pdf.pages.some((p) => p.links.some((l) => l.dest === `reviewable.a.${n}`))) errs.push(`${item.label}: list entry not linked to the label`);
    }
  }
  // margin notes do not overlap
  const box = ({ it }) => itemBox(it);
  for (let i = 0; i < margin.length; i++)
    for (let j = i + 1; j < margin.length; j++) {
      if (margin[i].page !== margin[j].page) continue;
      const a = box(margin[i]);
      const b = box(margin[j]);
      // (items on one baseline belong to one line: the accents of OT1 fonts
      // are items of their own whose pdf.js boxes overlap the letter)
      if (Math.abs(margin[i].it.transform[5] - margin[j].it.transform[5]) < 0.5) continue;
      if (a.x0 < b.x1 - 0.5 && a.x1 > b.x0 + 0.5 && a.y0 < b.y1 - 0.5 && a.y1 > b.y0 + 0.5)
        errs.push(`margin notes overlap on page ${margin[i].page}: "${margin[i].it.str}" / "${margin[j].it.str}"`);
    }
  // the list
  let listItems = [];
  if (!headingAt) errs.push("no list `Review comments'");
  else {
    listItems = all.filter(
      ({ page, it }) =>
        page > headingAt.page || (page === headingAt.page && pdf.pages[page - 1].items.indexOf(it) > headingAt.index),
    );
    const text = norm(listItems.map(({ it }) => it.str).join(""));
    const order = listItems.filter(({ it }) => fontSize(it) >= SMALL && /^R\d+$/.test(it.str.trim())).map(({ it }) => it.str.trim());
    const want = spec.items.map((i) => i.label);
    if (!spec.partial && order.join(",") !== want.join(",")) errs.push(`list labels ${order.join(",")} (want ${want.join(",")})`);
    for (const item of spec.items) if (!text.includes(norm(item.list))) errs.push(`${item.label}: list lacks "${item.list}"`);
    if (spec.header && !text.includes(norm(spec.header))) errs.push(`list header lacks "${spec.header}"`);
    // TeX special characters print literally (not looked for: ^ and ~,
    // accents in OT1 fonts, and _, a rule in OT1 fonts)
    if (spec.specials) {
      const miss = ["\\", "{", "}", "$", "&", "#", "%", "<", ">", "|"].filter((ch) => !text.includes(ch));
      if (miss.length) errs.push(`list lacks the special characters ${miss.join(" ")}`);
    }
  }
  record(`${name} (k) review comments`, errs.length === 0, errs.slice(0, 6).join("; ") || `${spec.items.length} comments`);
  return [...margin, ...listItems];
}

/** Sources unchanged; without the option the layout is the twin's. */
async function restoreCheck(name, c, engine, pkgDir, twinDir) {
  const errs = [];
  const transform = addOptions(c.pkgOptions);
  const walk = (dir, rel = "") =>
    fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(dir, path.join(rel, e.name)) : [path.join(rel, e.name)],
    );
  for (const f of walk(path.join(DOCS, c.doc))) {
    const orig = fs.readFileSync(path.join(DOCS, c.doc, f));
    const want = /\.tex$/.test(f) ? Buffer.from(transform(orig.toString("utf8"))) : orig;
    if (!want.equals(fs.readFileSync(path.join(pkgDir, f)))) errs.push(`${f} changed by the build`);
  }
  // remove the option and rebuild in place (the aux files of the comments
  // build are still there)
  const main = path.join(pkgDir, "main.tex");
  fs.writeFileSync(
    main,
    fs
      .readFileSync(main, "utf8")
      .replace(/comments=[^,\]]*,?/g, "")
      .replace(/,\]/g, "]")
      .replace(/\\usepackage\[\]/g, "\\usepackage"),
  );
  const b = await latexmk(pkgDir, engine, { synctex: c.synctex });
  if (b.first.code !== 0) errs.push(`rebuild failed: ${buildErrors(pkgDir, b.first.out)}`);
  else {
    if (/Run number \d+ of rule/.test(b.second.out)) errs.push("rebuild did not converge");
    const diff = compareLayout(await readPdf(path.join(pkgDir, "main.pdf")), await readPdf(path.join(twinDir, "main.pdf")));
    if (diff) errs.push(diff);
  }
  record(`${name} (k) option removed: sources unchanged, layout as without the package`, errs.length === 0, errs.join("; "));
}

// ---------------------------------------------------------------------------
// (h) reviewable-attach (packages/merge; its bundle is built on demand)
// ---------------------------------------------------------------------------
const MERGE_DIR = path.join(REPO_ROOT, "packages", "merge");
const ATTACH_BIN = path.join(MERGE_DIR, "bin", "reviewable-attach.js");
let attachReady = null;
function ensureAttach() {
  attachReady ??= (async () => {
    if (!fs.existsSync(path.join(MERGE_DIR, "dist", "attach-bin.js"))) {
      const r = await run(process.execPath, [path.join(MERGE_DIR, "scripts", "build.mjs")], MERGE_DIR);
      if (r.code !== 0) return `cannot build packages/merge: ${r.out.slice(0, 300)}`;
    }
    return fs.existsSync(ATTACH_BIN) ? null : "bin/reviewable-attach.js missing";
  })();
  return attachReady;
}
const HAVE_QPDF = spawnSync("qpdf", ["--version"], { encoding: "utf8" }).status === 0;

async function attachCheck(name, dir, before, mapText, needles) {
  const why = await ensureAttach();
  if (why) {
    record(`${name} (h) reviewable-attach`, false, why);
    return;
  }
  const pdfFile = path.join(dir, "main.pdf");
  const r = await run(process.execPath, [ATTACH_BIN, "main.pdf"], dir);
  if (r.code !== 0) {
    record(`${name} (h) reviewable-attach`, false, `exit ${r.code}: ${r.out.trim().slice(0, 300)}`);
    return;
  }
  // a second run finds the same content and leaves the file alone
  const size1 = fs.statSync(pdfFile).size;
  const again = await run(process.execPath, [ATTACH_BIN, "main.pdf"], dir);
  const idempotent = again.code === 0 && fs.statSync(pdfFile).size === size1;
  const after = await readPdf(pdfFile);
  const errs = [];
  if (!idempotent) errs.push(`second run changed the file (exit ${again.code}: ${again.out.trim().slice(0, 200)})`);
  const map = after.attachments["reviewable-map.json"];
  if (!map || new TextDecoder().decode(map.content) !== mapText) errs.push("reviewable-map.json lost or changed");
  const st = after.attachments["reviewable-synctex.gz"];
  let synctex = "";
  if (!st) errs.push(`no reviewable-synctex.gz (attachments: ${Object.keys(after.attachments)})`);
  else {
    try {
      synctex = zlib.gunzipSync(Buffer.from(st.content)).toString("utf8");
    } catch (e) {
      errs.push(`reviewable-synctex.gz is not gzip: ${e.message}`);
    }
  }
  if (synctex) {
    const inputs = [...synctex.matchAll(/^Input:(\d+):(.*)$/gm)].map((m) => m[2]);
    if (!inputs.includes("main.tex")) errs.push(`no Input line for main.tex (have ${inputs.slice(0, 5)})`);
    const bad = inputs.filter((p) => /^([a-z]:|\/|\\)|\.\.|^\.\/|\.(aux|toc|bbl|out|cls|sty|def|cfg|fd|clo)$/i.test(p));
    if (bad.length) errs.push(`non-project inputs kept: ${bad.slice(0, 3)}`);
    const leak = needles.filter((n) => synctex.includes(n));
    if (leak.length) errs.push(`absolute paths / user names: ${leak.map((n) => JSON.stringify(n))}`);
    if (!/^Content:$/m.test(synctex) || !/^Postamble:$/m.test(synctex)) errs.push("synctex structure damaged");
  }
  if (after.numPages !== before.numPages) errs.push(`page count ${after.numPages} vs ${before.numPages}`);
  else {
    for (let p = 0; p < after.pages.length; p++) {
      const sig = (pg) => pg.items.map((it) => it.str + "@" + it.transform.map(r2).join(",")).join("|");
      if (sig(after.pages[p]) !== sig(before.pages[p])) {
        errs.push(`page ${p + 1} text differs after attaching`);
        break;
      }
    }
  }
  if (HAVE_QPDF) {
    const q = await run("qpdf", ["--check", "main.pdf"], dir);
    if (q.code !== 0) errs.push(`qpdf --check: ${q.out.trim().split("\n").slice(-3).join(" / ")}`);
  }
  record(`${name} (h) reviewable-attach`, errs.length === 0, errs.join("; ") || (HAVE_QPDF ? "qpdf ok" : "qpdf not installed"));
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
    if (ONLY && !ONLY.includes(c.doc) && !ONLY.includes(caseName(c))) continue;
    for (const e of c.engines) {
      if (ONLY_ENGINES && !ONLY_ENGINES.includes(e)) continue;
      tasks.push(() =>
        runCase(c, e, tmpRoot).catch((err) => record(`${caseName(c)}/${e}`, false, err.stack || String(err))),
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
