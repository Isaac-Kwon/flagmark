// Request routing of the app:// protocol (pure; unit-tested in apps/electron/test). See protocol.ts.
import { APP_HOST, APP_SCHEME, BASE_PATH, LEGACY_BASE_PATH } from "./constants";
import type { ResolvedFile, WebStore } from "./webStore";

const MIME: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  webmanifest: "application/manifest+json; charset=utf-8",
  wasm: "application/wasm",
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  webp: "image/webp",
  txt: "text/plain; charset=utf-8",
  md: "text/plain; charset=utf-8",
  ttf: "font/ttf",
  otf: "font/otf",
  woff: "font/woff",
  woff2: "font/woff2",
  pdf: "application/pdf",
};

export function mimeType(path: string): string {
  const ext = /\.([0-9a-z]+)$/i.exec(path)?.[1]?.toLowerCase() ?? "";
  return MIME[ext] ?? "application/octet-stream";
}

/**
 * The part of an app:// pathname after BASE_PATH, or null when it is outside the app. A layer built for
 * LEGACY_BASE_PATH asks for `/pdf-reviewer/<path>`: that prefix is dropped, so both kinds of build are served
 * from the same layer files.
 */
export function appPath(pathname: string): string | null {
  // "" is the bare origin as Node's URL parses it (Chromium's standard scheme gives "/").
  if (pathname === "" || pathname === LEGACY_BASE_PATH.slice(0, -1)) return "";
  if (pathname.startsWith(LEGACY_BASE_PATH)) return pathname.slice(LEGACY_BASE_PATH.length);
  return pathname.startsWith(BASE_PATH) ? pathname.slice(BASE_PATH.length) : null;
}

/**
 * Normalizes the part of a request path after BASE_PATH into a manifest path. Returns null for anything that
 * could escape the web layer or is ambiguous: encoded separators, "." / ".." segments, backslashes, NUL, drive
 * letters. "" (the base itself) and "dir/" stay as-is (navigation).
 */
export function normalizeRelPath(raw: string): string | null {
  const segs = raw.split("/");
  const out: string[] = [];
  for (let i = 0; i < segs.length; i++) {
    let s: string;
    try {
      s = decodeURIComponent(segs[i]);
    } catch {
      return null;
    }
    if (s === "") {
      if (i === segs.length - 1) break; // trailing slash
      return null; // "a//b"
    }
    if (s === "." || s === ".." || s.includes("/") || s.includes("\\") || s.includes(":") || /[\u0000-\u001f\u007f]/.test(s)) return null;
    out.push(s);
  }
  const joined = out.join("/");
  return raw.endsWith("/") && joined ? `${joined}/` : joined;
}

export interface ResolveResult {
  status: 200 | 301 | 400 | 404 | 405;
  file?: ResolvedFile;
  location?: string;
  navigation?: boolean;
}

/**
 * Maps a request to a layer file. Navigation-style requests (the base, "?pane=…", any extensionless path or
 * Sec-Fetch-Dest: document) get the served layer's index.html, like the PWA service worker (§12.3).
 * Other paths missing from the served layer fall back to any stored release (lazy chunks of a window that
 * still runs the previous release).
 */
export function resolveRequest(store: WebStore, method: string, urlStr: string, dest: string | null): ResolveResult {
  let url: URL;
  try {
    url = new URL(urlStr);
  } catch {
    return { status: 400 };
  }
  if (url.protocol !== `${APP_SCHEME}:` || url.host !== APP_HOST) return { status: 404 };
  if (method !== "GET" && method !== "HEAD") return { status: 405 };
  const path = appPath(url.pathname);
  if (path === null) return { status: 404 };
  const rel = normalizeRelPath(path);
  if (rel === null) return { status: 400 };
  const last = rel.split("/").pop() ?? "";
  const navigation = rel === "" || rel.endsWith("/") || dest === "document" || dest === "iframe" || !last.includes(".");
  if (navigation && (rel === "" || rel.endsWith("/") || !store.lookup(rel))) {
    const file = store.lookup("index.html");
    return file ? { status: 200, file, navigation: true } : { status: 404 };
  }
  const file = store.lookup(rel) ?? store.lookupAny(rel);
  return file ? { status: 200, file, navigation: rel === "index.html" } : { status: 404 };
}
