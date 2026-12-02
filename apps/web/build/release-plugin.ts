import type { Plugin } from "vite";
import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, sign } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";

/** One file of a web release (spec §12.3). `path` is relative to the base path, forward slashes. */
export interface ReleaseFile {
  path: string;
  sha256: string;
  size: number;
  /** gzip size, used for the "~X MB transferred (compressed)" estimate. */
  gz: number;
}

/** Bilingual release note for one version (apps/web/release-notes.json, newest first). */
export interface ReleaseNote {
  version: string;
  date?: string;
  en: string;
  ko: string;
}

export interface ReleaseManifest {
  app: "pdf-reviewer";
  channel: "web";
  version: string;
  /** Content id of this build (hash of every file except index.html). Distinguishes redeploys of one version. */
  build: string;
  /** Deploy (build) time: ISO timestamp with minutes and timezone. Identifies a redeploy together with `build`. */
  released: string;
  /** Full git commit SHA the build came from (GITHUB_SHA in CI, else `git rev-parse HEAD`); absent when unknown. */
  commit?: string;
  /** Lowest Electron shell API that can run this web layer (§12.4). */
  minShell: number;
  notes: ReleaseNote[];
  /** npm packages this release ships, "name@version", sorted (scripts/package-inventory.mjs). */
  packages?: string[];
  files: ReleaseFile[];
}

export const RELEASE_MANIFEST = "release-manifest.json";
/** Replaced in dist/index.html by the build id once every other file is final. */
export const BUILD_PLACEHOLDER = "__APP_BUILD__";
/** Replaced in dist/index.html by the deploy (build) time, `<meta name="app-released">`. */
export const RELEASED_PLACEHOLDER = "__APP_RELEASED__";
/** Replaced in dist/index.html by the git commit SHA, `<meta name="app-commit">` ("" when unknown). */
export const COMMIT_PLACEHOLDER = "__APP_COMMIT__";

const SHA_RE = /^[0-9a-f]{40}$/;

/**
 * Git commit the build came from: GITHUB_SHA (Actions), else `git rev-parse HEAD`, else "".
 * Informational only: the update system keys on `build` (content hash), so a commit that changes no
 * output file does not show up as an update.
 */
export function gitCommit(env = process.env.GITHUB_SHA, cwd = process.cwd()): string {
  const fromEnv = env?.trim().toLowerCase();
  if (fromEnv && SHA_RE.test(fromEnv)) return fromEnv;
  try {
    const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return SHA_RE.test(sha) ? sha : "";
  } catch {
    return "";
  }
}

/** Build time as an ISO timestamp with minutes and timezone ("2026-12-01T05:03Z"); RELEASE_DATE overrides it. */
export function releasedStamp(now = new Date(), env = process.env.RELEASE_DATE): string {
  return env?.trim() || `${now.toISOString().slice(0, 16)}Z`;
}
/** Shell API level a release needs: 5 = the shell serves web layers built for the site root ("/"). */
export const MIN_SHELL = 5;
const MAX_NOTES = 10;
/** Never listed: the manifest itself, its signature, the retired C1 precache list, dotfiles, source maps. */
const SKIP = new Set([RELEASE_MANIFEST, `${RELEASE_MANIFEST}.sig`, "precache-manifest.json"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

export function describeFile(path: string, buf: Buffer): ReleaseFile {
  return {
    path,
    sha256: createHash("sha256").update(buf).digest("hex"),
    size: buf.length,
    gz: gzipSync(buf, { level: 9 }).length,
  };
}

/** Reads apps/web/release-notes.json (newest first) and keeps the latest MAX_NOTES entries. */
export function readReleaseNotes(file: string): ReleaseNote[] {
  if (!existsSync(file)) return [];
  const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
  if (!Array.isArray(raw)) throw new Error(`${file}: expected an array of {version, en, ko}`);
  return raw.slice(0, MAX_NOTES).map((n, i) => {
    if (!n || typeof n.version !== "string" || typeof n.en !== "string" || typeof n.ko !== "string")
      throw new Error(`${file}[${i}]: each note needs string "version", "en" and "ko"`);
    return { version: n.version, ...(typeof n.date === "string" ? { date: n.date } : {}), en: n.en, ko: n.ko };
  });
}

/** Ed25519 signature (base64) of the exact manifest bytes. Key: PEM PKCS#8, or base64 of the DER. */
export function signManifest(bytes: Buffer, key: string): string {
  const k = key.includes("-----BEGIN")
    ? createPrivateKey(key)
    : createPrivateKey({ key: Buffer.from(key.trim(), "base64"), format: "der", type: "pkcs8" });
  if (k.asymmetricKeyType !== "ed25519") throw new Error("WEB_SIGNING_KEY must be an ed25519 private key");
  return sign(null, bytes, k).toString("base64");
}

/**
 * After the bundle and public/ are written: hashes every dist file (including all of pdfjs/<version>/,
 * index.html and sw.js), stamps the build id into index.html and writes release-manifest.json
 * (+ release-manifest.json.sig when WEB_SIGNING_KEY is set). Spec §12.3.
 */
export function releasePlugin(opts: { version: string; notesFile: string; packages?: string[] }): Plugin {
  let outDir = "";
  return {
    name: "pdf-reviewer:release-manifest",
    apply: "build",
    configResolved(cfg) {
      outDir = resolve(cfg.root, cfg.build.outDir);
    },
    closeBundle: {
      order: "post",
      handler() {
        const paths = walk(outDir)
          .map((f) => relative(outDir, f).split("\\").join("/"))
          .filter((p) => !SKIP.has(p) && !p.endsWith(".map") && !p.split("/").some((s) => s.startsWith(".")))
          .sort();
        if (!paths.includes("index.html") || !paths.includes("sw.js")) throw new Error("dist lacks index.html or sw.js");
        const others = paths.filter((p) => p !== "index.html").map((p) => describeFile(p, readFileSync(join(outDir, p))));
        const build = createHash("sha256")
          .update(others.map((f) => `${f.path}:${f.sha256}`).join("\n"))
          .digest("hex")
          .slice(0, 12);
        const indexPath = join(outDir, "index.html");
        const html = readFileSync(indexPath, "utf8");
        if (!html.includes(BUILD_PLACEHOLDER)) throw new Error(`dist/index.html lacks the ${BUILD_PLACEHOLDER} placeholder`);
        // Deploy time and commit go only into index.html and the manifest, never into bundled JS (hash stability).
        const released = releasedStamp();
        const commit = gitCommit(process.env.GITHUB_SHA, outDir);
        writeFileSync(
          indexPath,
          html.replaceAll(BUILD_PLACEHOLDER, build).replaceAll(RELEASED_PLACEHOLDER, released).replaceAll(COMMIT_PLACEHOLDER, commit),
        );
        const files = [...others, describeFile("index.html", readFileSync(indexPath))].sort((a, b) =>
          a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
        );
        const notes = readReleaseNotes(opts.notesFile);
        const manifest: ReleaseManifest = {
          app: "pdf-reviewer",
          channel: "web",
          version: opts.version,
          build,
          released,
          ...(commit ? { commit } : {}),
          minShell: MIN_SHELL,
          notes,
          ...(opts.packages ? { packages: opts.packages } : {}),
          files,
        };
        const bytes = Buffer.from(JSON.stringify(manifest, null, 1) + "\n");
        writeFileSync(join(outDir, RELEASE_MANIFEST), bytes);
        const key = process.env.WEB_SIGNING_KEY;
        if (key) writeFileSync(join(outDir, `${RELEASE_MANIFEST}.sig`), signManifest(bytes, key) + "\n");
      },
    },
  };
}
