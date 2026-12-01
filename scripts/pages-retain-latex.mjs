#!/usr/bin/env node
// Keep every published reviewable.sty archive on GitHub Pages (spec §12.6).
//
// deploy-pages replaces the whole site, so each Pages artifact must contain all archives. The caller has
// already built the current version into <dist>/latex/ (node latex/reviewable/build-zip.mjs --out <dist>/latex:
// reviewable-<version>.zip and latest.zip). This script downloads <live>latex/index.json, fetches every listed
// reviewable-<version>.zip that is not in <dist>/latex yet (SHA-256 verified when index.json has one) and writes
// the merged <dist>/latex/index.json: { latest, versions: [{ version, file, sha256, size }] }, newest first.
//
// `latest.zip` is the archive of the highest version (semver), which may be a retained one: publishing an
// older sty tag never moves latest backwards. Network problems never fail the deploy (unless --strict).
//
// Usage: node scripts/pages-retain-latex.mjs --dist apps/web/dist --live https://<owner>.github.io/pdf-reviewer/ [--strict]
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const dist = resolve(arg("dist", "apps/web/dist"));
let live = arg("live", process.env.PAGES_URL || "https://isaac-kwon.github.io/pdf-reviewer/");
if (!live.endsWith("/")) live += "/";
const strict = process.argv.includes("--strict");
const dir = join(dist, "latex");
const FILE_RE = /^reviewable-(\d+\.\d+\.\d+)\.zip$/;
const sha = (b) => createHash("sha256").update(b).digest("hex");
const cmp = (a, b) => {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

async function get(url, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { "cache-control": "no-cache" }, redirect: "follow", signal: AbortSignal.timeout(30000) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
  throw last;
}

async function main() {
  mkdirSync(dir, { recursive: true });
  const current = readdirSync(dir).filter((f) => FILE_RE.test(f));
  if (!current.length) {
    console.error(`pages-retain-latex: no reviewable-<version>.zip in ${dir} (run build-zip.mjs --out first)`);
    return 1;
  }
  let failures = 0;
  let listed = [];
  try {
    const buf = await get(`${live}latex/index.json?t=${Date.now()}`);
    if (buf) listed = JSON.parse(buf.toString("utf8")).versions ?? [];
    else console.log("pages-retain-latex: no latex/index.json on the live site (first publish?)");
  } catch (e) {
    console.warn(`pages-retain-latex: cannot read the live index: ${e.message}`);
    failures++;
  }
  for (const v of listed) {
    const m = typeof v?.file === "string" && FILE_RE.exec(v.file);
    if (!m || m[1] !== v.version || existsSync(join(dir, v.file))) continue;
    try {
      const buf = await get(`${live}latex/${v.file}`);
      if (!buf) throw new Error("404 on the live site");
      if (v.sha256 && sha(buf) !== v.sha256) throw new Error("SHA-256 mismatch");
      writeFileSync(join(dir, v.file), buf);
      console.log(`pages-retain-latex: retained ${v.file}`);
    } catch (e) {
      console.warn(`pages-retain-latex: ${v.file}: ${e.message}`);
      failures++;
    }
  }
  const versions = readdirSync(dir)
    .map((f) => FILE_RE.exec(f))
    .filter(Boolean)
    .map((m) => m[1])
    .sort((a, b) => cmp(b, a))
    .map((version) => {
      const file = `reviewable-${version}.zip`;
      const buf = readFileSync(join(dir, file));
      return { version, file, sha256: sha(buf), size: buf.length };
    });
  copyFileSync(join(dir, versions[0].file), join(dir, "latest.zip"));
  writeFileSync(join(dir, "index.json"), JSON.stringify({ latest: versions[0].version, versions }, null, 2) + "\n");
  console.log(`pages-retain-latex: latex/ holds ${versions.map((v) => v.version).join(", ")}; latest = ${versions[0].version}`);
  return strict && failures ? 1 : 0;
}
main().then(
  (c) => process.exit(c),
  (e) => {
    console.error(`pages-retain-latex: ${e.message}`);
    process.exit(strict ? 1 : 0);
  },
);
