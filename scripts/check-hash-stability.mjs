#!/usr/bin/env node
// Hash stability check (spec §12.3): build the web app twice, the second time with a one-line app-code
// change (PDF_REVIEWER_HASH_PROBE, injected into src/main.tsx by vite.config.ts), and verify that the
// vendor-* chunks and every pdfjs/ file keep their path and SHA-256. An app-only release must not make
// users download pdf.js or vendor code again.
//
// Usage: node scripts/check-hash-stability.mjs [--keep]
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const web = join(root, "apps", "web");
const work = mkdtempSync(join(tmpdir(), "pdf-reviewer-hash-"));
const keep = process.argv.includes("--keep");
const viteBin = join(root, "node_modules", "vite", "bin", "vite.js");

function build(outDir, probe) {
  const env = { ...process.env };
  delete env.PDF_REVIEWER_HASH_PROBE;
  if (probe) env.PDF_REVIEWER_HASH_PROBE = probe;
  const r = spawnSync(process.execPath, [viteBin, "build", "--outDir", outDir, "--emptyOutDir", "--logLevel", "warn"], {
    cwd: web,
    env,
    stdio: "inherit",
  });
  if (r.status !== 0) throw new Error(`vite build failed (${outDir})`);
  return JSON.parse(readFileSync(join(outDir, "release-manifest.json"), "utf8"));
}

const stable = (p) => /^assets\/vendor[-.]/.test(p) || p.startsWith("pdfjs/");
const pick = (m) => new Map(m.files.filter((f) => stable(f.path)).map((f) => [f.path, f.sha256]));

let failed = false;
try {
  const a = build(join(work, "a"), null);
  const b = build(join(work, "b"), `probe-${Date.now()}`);
  const sa = pick(a);
  const sb = pick(b);
  const problems = [];
  for (const [p, h] of sa) if (sb.get(p) !== h) problems.push(`changed or missing in the probe build: ${p}`);
  for (const p of sb.keys()) if (!sa.has(p)) problems.push(`new in the probe build: ${p}`);
  const core = (m) => m.files.find((f) => /^assets\/app-core\./.test(f.path))?.sha256;
  if (core(a) === core(b)) problems.push("the probe did not change app-core (the check would prove nothing)");
  if (![...sa.keys()].some((p) => p.startsWith("assets/vendor"))) problems.push("no vendor-* chunk found");
  if (![...sa.keys()].some((p) => p.startsWith("pdfjs/"))) problems.push("no pdfjs/ files found");

  const changed = b.files.filter((f) => a.files.find((g) => g.path === f.path)?.sha256 !== f.sha256);
  const bytes = changed.reduce((n, f) => n + f.size, 0);
  console.log(`hash stability: ${sa.size} vendor/pdfjs files compared; probe build changes ${changed.length} files (${bytes} bytes):`);
  for (const f of changed) console.log(`  ${f.path}`);
  if (problems.length) {
    failed = true;
    console.error("hash stability check FAILED:\n  " + problems.join("\n  "));
  } else {
    console.log("hash stability check passed");
  }
} finally {
  if (!keep) rmSync(work, { recursive: true, force: true });
  else console.log(`builds kept in ${work}`);
}
process.exit(failed ? 1 : 0);
