// Generates apps/web/public/THIRD_PARTY_NOTICES.txt (spec §12.7): licenses of everything bundled into
// or served with the web app. npm license tools do not see the components inside pdfjs-dist, so those are
// listed explicitly from the files actually shipped in the package. No network, no dependencies.
import { existsSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Locate node_modules/<name> by walking up from apps/web (package.json is not always in "exports").
const pkgDir = (name) => {
  for (let d = join(root, "apps/web"); ; d = dirname(d)) {
    if (existsSync(join(d, "node_modules", name, "package.json"))) return join(d, "node_modules", name);
    if (dirname(d) === d) throw new Error(`package not found: ${name}`);
  }
};
const rd = (p) => readFileSync(p, "utf8").replace(/\r\n/g, "\n").trimEnd();
const BAR = "=".repeat(78);

const sections = [];
// Short list for the About dialog's "Open-source software used" table: { name, version, license }.
const oss = [];
const add = (title, meta, text) => sections.push(`${BAR}\n${title}\n${meta}\n${BAR}\n\n${text}\n`);

// 1. npm packages that end up in the production bundle (apps/web dependencies, transitively).
const npmPkgs = [
  "preact",
  "@preact/signals",
  "@preact/signals-core",
  // Pretty editor (§8.1, vendor-codemirror chunk) and its transitive dependencies.
  "@codemirror/state",
  "@codemirror/view",
  "@codemirror/commands",
  "@codemirror/language",
  "@lezer/common",
  "@lezer/highlight",
  "@lezer/lr",
  "@lezer/markdown",
  "@marijn/find-cluster-break",
  "style-mod",
  "w3c-keyname",
  "crelt",
];
for (const name of npmPkgs) {
  const dir = pkgDir(name);
  const pkg = JSON.parse(rd(join(dir, "package.json")));
  const licFile = readdirSync(dir).find((f) => /^licen[sc]e(\.|$)/i.test(f));
  if (!licFile) throw new Error(`no license file in ${name}`);
  add(`${name} ${pkg.version}`, `License: ${pkg.license} (bundled into the app JavaScript)`, rd(join(dir, licFile)));
  oss.push({ name, version: pkg.version, license: pkg.license });
}

// 1b. Pretendard UI font (woff2 files bundled as assets).
{
  const dir = pkgDir("pretendard");
  const pkg = JSON.parse(rd(join(dir, "package.json")));
  add(`Pretendard ${pkg.version}`, `License: ${pkg.license} (font files bundled as web assets)`, rd(join(dir, "dist", "LICENSE.txt")));
  oss.push({ name: "Pretendard", version: pkg.version, license: pkg.license });
}

// 2. pdfjs-dist: package plus the components inside it (served from /pdfjs/<version>/).
const pdfjs = pkgDir("pdfjs-dist");
const pj = JSON.parse(rd(join(pdfjs, "package.json")));
add(`pdf.js (pdfjs-dist ${pj.version})`, `License: ${pj.license} (Mozilla Foundation). Files: build/, web/, image_decoders/`, rd(join(pdfjs, "LICENSE")));
oss.push({ name: "pdf.js (pdfjs-dist)", version: pj.version, license: pj.license });
if (!existsSync(join(pdfjs, "NOTICE"))) {
  sections.push("(pdfjs-dist ships no NOTICE file; none is included.)\n");
}

// [dir, file, component, license name, short name, short license]. A missing file fails the build: do not guess.
const parts = [
  ["cmaps", "LICENSE", "cMaps (Adobe CMap resources, cmaps/)", "BSD-3-Clause (Adobe Systems Incorporated)", "Adobe CMap resources", "BSD-3-Clause"],
  ["standard_fonts", "LICENSE_FOXIT", "Standard fonts: Foxit fonts (standard_fonts/FoxitFixed*, FoxitSerif*, FoxitSans*, FoxitSymbol, FoxitDingbats)", "BSD-3-Clause (PDFium Authors)", "Foxit fonts", "BSD-3-Clause"],
  ["standard_fonts", "LICENSE_LIBERATION", "Standard fonts: Liberation fonts (standard_fonts/LiberationSans-*.ttf)", "Liberation Fonts License: GPL-2.0 with font exception (Red Hat, Inc.)", "Liberation fonts", "GPL-2.0 with font exception"],
  ["wasm", "LICENSE_OPENJPEG", "OpenJPEG JPEG 2000 decoder (wasm/openjpeg.wasm)", "BSD-2-Clause (UCL and contributors)", "OpenJPEG", "BSD-2-Clause"],
  ["wasm", "LICENSE_PDFJS_OPENJPEG", "pdf.js build of OpenJPEG (wasm/openjpeg.wasm glue)", "BSD-2-Clause (Mozilla Foundation)", "pdf.js build of OpenJPEG", "BSD-2-Clause"],
  ["wasm", "LICENSE_JBIG2", "JBIG2 decoder (wasm/jbig2.wasm)", "BSD-3-Clause (PDFium Authors)", "JBIG2 decoder (PDFium)", "BSD-3-Clause"],
  ["wasm", "LICENSE_PDFJS_JBIG2", "pdf.js build of the JBIG2 decoder", "Apache-2.0 (Mozilla Foundation)", "pdf.js build of the JBIG2 decoder", "Apache-2.0"],
  ["wasm", "LICENSE_QCMS", "qcms color management (wasm/qcms_bg.wasm)", "MIT (Mozilla Corporation, Marti Maria)", "qcms", "MIT"],
  ["wasm", "LICENSE_PDFJS_QCMS", "pdf.js build of qcms", "MIT", "pdf.js build of qcms", "MIT"],
  ["wasm", "LICENSE_QUICKJS", "QuickJS JavaScript engine (wasm/quickjs-eval.*; PDF scripting, disabled in this app)", "MIT (Fabrice Bellard, Charlie Gordon)", "QuickJS", "MIT"],
  ["wasm", "LICENSE_PDFJS_QUICKJS", "pdf.js build of QuickJS", "MIT (Mozilla Foundation)", "pdf.js build of QuickJS", "MIT"],
  ["iccs", "LICENSE", "ICC color profiles (iccs/CGATS001Compat-v2-micro.icc)", "CC0-1.0 (public domain dedication)", "ICC color profile", "CC0-1.0"],
];
const covered = new Set(parts.map(([d, f]) => `${d}/${f}`));
for (const [d, f, comp, lic, short, spdx] of parts) {
  add(comp, `License: ${lic}\nSource: pdfjs-dist ${pj.version}, ${d}/${f}`, rd(join(pdfjs, d, f)));
  oss.push({ name: short, version: "", license: spdx });
}
// Any other license file shipped in pdfjs-dist subdirectories that this script does not know yet.
for (const d of readdirSync(pdfjs, { withFileTypes: true }).filter((e) => e.isDirectory())) {
  for (const f of readdirSync(join(pdfjs, d.name))) {
    if (/^LICEN[SC]E/i.test(f) && !covered.has(`${d.name}/${f}`)) {
      add(`pdfjs-dist ${d.name}/${f}`, "License: see text (not classified by the generator script)", rd(join(pdfjs, d.name, f)));
      oss.push({ name: `pdfjs-dist ${d.name}/${f}`, version: "", license: "see THIRD_PARTY_NOTICES.txt" });
    }
  }
}

const header = `THIRD-PARTY NOTICES
PDF Reviewer is MIT licensed (Copyright (c) 2026 Minjae Isaac Kwon). It includes the third-party
software below. This file is generated by scripts/third-party-notices.mjs at build time.
`;
// `--oss-json`: print the short list as JSON on stdout (notices-plugin turns it into a module) and write nothing.
if (process.argv.includes("--oss-json")) {
  process.stdout.write(JSON.stringify(oss));
  process.exit(0);
}
const out = join(root, "apps/web/public/THIRD_PARTY_NOTICES.txt");
const text = header + "\n" + sections.join("\n") + "\n";
if (!existsSync(out) || readFileSync(out, "utf8") !== text) writeFileSync(out, text);
console.log(`THIRD_PARTY_NOTICES.txt: ${sections.length} sections`);
