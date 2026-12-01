#!/usr/bin/env node
// Keep the previous web release's files on GitHub Pages (spec §12.3, §12.6 adapted to `actions/deploy-pages`).
//
// deploy-pages replaces the whole site, so files of the release that is live right now would disappear and
// windows still running it could no longer load their lazy chunks. Before uploading the Pages artifact this
// script downloads the live site's release-manifest.json and copies every file it lists that the new build
// (dist) does not contain into dist, verifying SHA-256. The site therefore always holds the files of the
// latest two releases: the new one and the one that was live. Older releases are pruned implicitly because
// only the live manifest's files are carried over.
//
// Robust by design: an empty site / 404 (first deploy), a live C1 build (precache-manifest.json, no
// release-manifest.json) and network errors never fail the deploy; they only reduce what is retained.
//
// Usage: node scripts/pages-retain.mjs --dist apps/web/dist --live https://<owner>.github.io/pdf-reviewer/
//        [--strict]  exit 1 when a listed file cannot be retained
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const dist = resolve(arg("dist", "apps/web/dist"));
let live = arg("live", process.env.PAGES_URL || "https://isaac-kwon.github.io/pdf-reviewer/");
if (!live.endsWith("/")) live += "/";
const strict = process.argv.includes("--strict");
// Never carried over: these always come from the new build.
const MUTABLE = new Set(["index.html", "sw.js", "manifest.webmanifest", "release-manifest.json", "release-manifest.json.sig", "precache-manifest.json"]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
      await sleep(500 * (i + 1));
    }
  }
  throw last;
}

async function liveManifest() {
  const bust = `?t=${Date.now()}`;
  for (const name of ["release-manifest.json", "precache-manifest.json"]) {
    let buf;
    try {
      buf = await get(live + name + bust);
    } catch (e) {
      console.warn(`pages-retain: cannot fetch ${name}: ${e.message}`);
      continue;
    }
    if (!buf) continue;
    try {
      const m = JSON.parse(buf.toString("utf8"));
      if (Array.isArray(m.files)) return { name, version: m.version ?? m.buildId ?? "C1", files: m.files };
    } catch {
      console.warn(`pages-retain: ${name} is not JSON (site not deployed yet?)`);
    }
  }
  return null;
}

function safeTarget(path) {
  if (typeof path !== "string" || !path || path.startsWith("/") || path.split("/").some((s) => s === ".." || s === "" || s.startsWith("."))) return null;
  const target = resolve(dist, ...path.split("/"));
  return target.startsWith(dist + sep) ? target : null;
}

if (!existsSync(join(dist, "index.html"))) {
  // A misconfigured path is a real error, unlike anything about the live site.
  console.error(`pages-retain: ${dist} does not look like a build (no index.html)`);
  process.exit(1);
}

async function main() {
  const m = await liveManifest();
  if (!m) {
    console.log(`pages-retain: no release manifest at ${live} (first deploy?) - nothing to retain`);
    return 0;
  }
  const todo = m.files.filter((f) => !MUTABLE.has(f.path) && !existsSync(join(dist, ...String(f.path).split("/"))));
  console.log(`pages-retain: live ${m.name} (version ${m.version}) lists ${m.files.length} files; ${todo.length} are not in the new build`);
  let kept = 0;
  let bytes = 0;
  const failures = [];
  const queue = todo.slice();
  async function worker() {
    for (let f; (f = queue.shift()); ) {
      const target = safeTarget(f.path);
      if (!target) {
        failures.push(`${f.path}: unsafe path`);
        continue;
      }
      try {
        const buf = await get(live + f.path.split("/").map(encodeURIComponent).join("/"));
        if (!buf) throw new Error("404 on the live site");
        if (f.sha256 && createHash("sha256").update(buf).digest("hex") !== f.sha256) throw new Error("SHA-256 mismatch");
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, buf);
        kept++;
        bytes += buf.length;
      } catch (e) {
        failures.push(`${f.path}: ${e.message}`);
      }
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));
  console.log(`pages-retain: retained ${kept} files (${(bytes / 1048576).toFixed(2)} MB) from version ${m.version}`);
  if (failures.length) {
    console.warn(`pages-retain: ${failures.length} files could not be retained:\n  ${failures.slice(0, 50).join("\n  ")}`);
    if (strict) return 1;
  }
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(`pages-retain: ${e.message}`);
    process.exit(strict ? 1 : 0);
  },
);
