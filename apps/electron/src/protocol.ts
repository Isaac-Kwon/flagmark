// app://pdf-reviewer/pdf-reviewer/… (spec §12.4 "웹 층 로드 방식"). The scheme is registered privileged before
// `ready` (standard + secure: a real, permanent origin with IndexedDB, crypto.subtle, module workers), and every
// request is answered from the served web layer's `path -> sha256 -> file` map. file:// is never used, and no
// service worker is ever registered for this origin (the scheme does not get `allowServiceWorkers`).
//
// THE ORIGIN `app://pdf-reviewer` IS PERMANENT: the user's notes live in IndexedDB keyed by it (see config.ts).
import { protocol } from "electron";
import { CSP } from "../../web/build/csp";
import { APP_SCHEME } from "./constants";
import { mimeType, resolveRequest } from "./routing";
import { CorruptBlob, type WebStore } from "./webStore";

/** Must run before app `ready`. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true },
    },
  ]);
}

function headers(contentType: string, extra: Record<string, string> = {}): Headers {
  return new Headers({
    "Content-Type": contentType,
    // Same policy as the <meta> CSP of the web build (§7.2), as a real header (§12.4).
    "Content-Security-Policy": CSP,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-cache",
    ...extra,
  });
}

export interface ProtocolHooks {
  /** A downloaded layer's index.html is being served to a window (boot watchdog). */
  onNavigation?(layerId: string, embedded: boolean): void;
  /** A downloaded blob failed its SHA-256 check. */
  onCorrupt?(layerId: string): void;
}

export function installProtocolHandler(store: WebStore, hooks: ProtocolHooks = {}): void {
  protocol.handle(APP_SCHEME, async (req) => {
    const r = resolveRequest(store, req.method, req.url, req.headers.get("sec-fetch-dest"));
    if (r.status === 301) return new Response(null, { status: 301, headers: { Location: r.location! } });
    if (r.status !== 200 || !r.file) return new Response(null, { status: r.status, headers: headers("text/plain; charset=utf-8") });
    try {
      const body = await store.read(r.file);
      if (r.navigation) hooks.onNavigation?.(r.file.layer.id, r.file.layer.embedded);
      return new Response(req.method === "HEAD" ? null : new Uint8Array(body), {
        status: 200,
        headers: headers(mimeType(r.file.path), { "Content-Length": String(body.byteLength) }),
      });
    } catch (err) {
      if (err instanceof CorruptBlob) hooks.onCorrupt?.(err.layerId);
      return new Response(null, { status: 500, headers: headers("text/plain; charset=utf-8") });
    }
  });
}
