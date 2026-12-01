// A local stand-in for the web release host (WEB_UPDATE_URL): serves a fake web release derived from the
// embedded layer (new index.html meta + one extra file), signed with a throwaway ed25519 key generated here.
import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";

const EMBEDDED = resolve(import.meta.dirname, "../apps/electron/dist/web");

interface RFile {
  path: string;
  sha256: string;
  size: number;
  gz: number;
}

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const describe = (path: string, b: Buffer): RFile => ({ path, sha256: sha(b), size: b.length, gz: gzipSync(b).length });

export function embeddedManifest(): { version: string; build: string; files: RFile[]; [k: string]: unknown } {
  return JSON.parse(readFileSync(join(EMBEDDED, "release-manifest.json"), "utf8"));
}

export interface FakeRelease {
  version: string;
  build: string;
  id: string;
  manifest: Buffer;
  bodies: Map<string, Buffer>;
  /** Bytes a correct download must transfer (index.html + the extra file). */
  downloadBytes: number;
  indexSha: string;
}

export function makeRelease(opts: { version: string; minShell?: number; broken?: boolean }): FakeRelease {
  const base = embeddedManifest();
  const build = sha(Buffer.from(`${opts.version}:${Date.now()}:${Math.random()}`)).slice(0, 12);
  let html = readFileSync(join(EMBEDDED, "index.html"), "utf8")
    .replace(/(<meta name="app-version" content=")[^"]*(")/, `$1${opts.version}$2`)
    .replace(/(<meta name="app-build" content=")[^"]*(")/, `$1${build}$2`);
  // A release that cannot boot: its entry script does not exist.
  if (opts.broken) html = html.replace('src="/pdf-reviewer/assets/app-core.', 'src="/pdf-reviewer/assets/missing-app-core.');
  const index = Buffer.from(html);
  const extra = Buffer.from(`// e2e extra file ${build}\n${"x".repeat(5000)}\n`);
  const extraPath = `assets/e2e-extra.${build}.js`;
  const bodies = new Map([
    ["index.html", index],
    [extraPath, extra],
  ]);
  const files = [...base.files.filter((f) => f.path !== "index.html"), describe("index.html", index), describe(extraPath, extra)].sort((a, b) =>
    a.path < b.path ? -1 : 1,
  );
  const manifest = {
    app: "pdf-reviewer",
    channel: "web",
    version: opts.version,
    build,
    released: "2099-01-01",
    minShell: opts.minShell ?? 1,
    notes: [{ version: opts.version, en: `Test release ${opts.version}`, ko: `시험 릴리스 ${opts.version}` }],
    files,
  };
  return {
    version: opts.version,
    build,
    id: `${opts.version}+${build}`,
    manifest: Buffer.from(JSON.stringify(manifest, null, 1) + "\n"),
    bodies,
    downloadBytes: index.length + extra.length,
    indexSha: sha(index),
  };
}

export interface Host {
  url: string;
  /** Paths requested with ?pr-dl= (file downloads). */
  downloads: string[];
  release: FakeRelease | null;
  /** "good" signs the manifest, "bad" signs other bytes, "none" publishes no .sig. */
  signature: "good" | "bad" | "none";
  publicKey: string;
  close(): Promise<void>;
}

export async function startHost(): Promise<Host> {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pk: KeyObject = privateKey;
  const host: Host = {
    url: "",
    downloads: [],
    release: null,
    signature: "good",
    publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    close: () => new Promise((r) => server.close(() => r())),
  };
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    const rel = decodeURIComponent(u.pathname.replace(/^\/pdf-reviewer\//, ""));
    const r = host.release;
    const send = (status: number, body?: Buffer | string) => {
      res.writeHead(status, { "content-type": "application/octet-stream" });
      res.end(body);
    };
    if (!r) return send(404);
    if (rel === "release-manifest.json") return send(200, r.manifest);
    if (rel === "release-manifest.json.sig") {
      if (host.signature === "none") return send(404);
      const bytes = host.signature === "good" ? r.manifest : Buffer.from("something else");
      return send(200, sign(null, bytes, pk).toString("base64") + "\n");
    }
    if (u.searchParams.has("pr-dl")) host.downloads.push(rel);
    const body = r.bodies.get(rel);
    if (body) return send(200, body);
    try {
      return send(200, readFileSync(join(EMBEDDED, ...rel.split("/"))));
    } catch {
      return send(404);
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  host.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/pdf-reviewer/`;
  return host;
}
