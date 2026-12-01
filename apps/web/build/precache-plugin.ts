import type { Plugin } from "vite";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";

export interface PrecacheEntry {
  path: string; // relative to the base path, forward slashes
  sha256: string;
  size: number;
  gz: number;
}

export const PRECACHE_MANIFEST = "precache-manifest.json";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/**
 * After the bundle and public/ are written, lists every file in dist (including all of pdfjs/<version>/)
 * into precache-manifest.json and stamps a build id into sw.js so that each content change yields a
 * byte-different service worker. The manifest is the seed of release-manifest.json (C2).
 */
export function precachePlugin(): Plugin {
  let outDir = "";
  return {
    name: "pdf-reviewer:precache",
    apply: "build",
    configResolved(cfg) {
      outDir = resolve(cfg.root, cfg.build.outDir);
    },
    closeBundle: {
      order: "post",
      handler() {
        const skip = new Set(["sw.js", PRECACHE_MANIFEST]);
        const files = walk(outDir)
          .map((f) => relative(outDir, f).split("\\").join("/"))
          .filter((f) => !skip.has(f) && !f.endsWith(".map"))
          .sort();
        const entries: PrecacheEntry[] = files.map((path) => {
          const buf = readFileSync(join(outDir, path));
          return {
            path,
            sha256: createHash("sha256").update(buf).digest("hex"),
            size: buf.length,
            gz: gzipSync(buf).length,
          };
        });
        const buildId = createHash("sha256")
          .update(entries.map((e) => `${e.path}:${e.sha256}`).join("\n"))
          .digest("hex")
          .slice(0, 16);
        writeFileSync(join(outDir, PRECACHE_MANIFEST), JSON.stringify({ buildId, files: entries }, null, 1) + "\n");
        const swPath = join(outDir, "sw.js");
        const sw = readFileSync(swPath, "utf8");
        if (!sw.includes("__BUILD_ID__")) throw new Error("dist/sw.js lacks the __BUILD_ID__ placeholder");
        writeFileSync(swPath, sw.replaceAll("__BUILD_ID__", buildId));
      },
    },
  };
}
