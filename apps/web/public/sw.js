// PDF Reviewer service worker (C1: simple offline precache; the content-addressed update system is C2).
// Served at <base>/sw.js and registered with scope <base>. Never touches anything outside its scope.
// BUILD_ID is stamped at build time so a changed build produces a byte-different worker.
const BUILD_ID = "__BUILD_ID__";

// Only this cache is ever read, written or deleted. Never use caches.match() (origin-wide)
// and never delete caches we do not own: sibling apps share the origin (spec 12.2).
// "pdf-reviewer-runtime" is reserved for later stages (C1 does not write to it).
const ASSETS = "pdf-reviewer-assets";

const SCOPE = self.registration.scope; // e.g. https://host/pdf-reviewer/
const SCOPE_PATH = new URL(SCOPE).pathname;
const INDEX_URL = new URL("index.html", SCOPE).href;
const MANIFEST_URL = new URL("precache-manifest.json", SCOPE).href;
// Files whose URL is not content-addressed: always refetched on install.
const MUTABLE = /^(index\.html|manifest\.webmanifest|icons\/)/;

async function broadcast(msg) {
  for (const c of await self.clients.matchAll({ includeUncontrolled: true })) c.postMessage(msg);
}

async function precache() {
  const res = await fetch(MANIFEST_URL, { cache: "no-store" });
  if (!res.ok) throw new Error("precache manifest: " + res.status);
  const { files } = await res.json();
  const cache = await caches.open(ASSETS);
  let done = 0;
  const total = files.length;
  const queue = files.slice();
  const tick = () => broadcast({ type: "pdf-reviewer:precache-progress", done, total, buildId: BUILD_ID });
  await tick();
  async function worker() {
    for (let f; (f = queue.shift()); ) {
      const url = new URL(f.path, SCOPE).href;
      // Non-mutable files are named by hash (assets/) or version (pdfjs/<version>/): reuse when cached.
      if (MUTABLE.test(f.path) || !(await cache.match(url))) {
        const r = await fetch(url, { cache: "reload" });
        if (!r.ok) throw new Error(url + ": " + r.status);
        await cache.put(url, r);
      }
      done++;
      if (done % 8 === 0 || done === total) await tick();
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  // The scope root URL maps to the shell as well.
  const shell = await cache.match(INDEX_URL);
  if (!shell) throw new Error("index.html missing from precache manifest");
  await cache.put(SCOPE, shell.clone());
  // Keep the path list so activate can prune entries no longer part of this build.
  await cache.put(
    MANIFEST_URL,
    new Response(JSON.stringify(files.map((f) => f.path)), { headers: { "content-type": "application/json" } }),
  );
}

self.addEventListener("install", (e) => {
  // No skipWaiting: a new worker activates on the next load (the update UI arrives in C2).
  e.waitUntil(precache());
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      // Prune only our own cache: entries that the newest manifest no longer lists.
      const cache = await caches.open(ASSETS);
      const m = await cache.match(MANIFEST_URL);
      if (!m) return;
      const keep = new Set((await m.json()).map((p) => new URL(p, SCOPE).href));
      keep.add(MANIFEST_URL);
      keep.add(SCOPE);
      for (const req of await cache.keys()) if (!keep.has(req.url)) await cache.delete(req);
    })(),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE_PATH)) return;
  if (url.href === MANIFEST_URL) return; // internal bookkeeping copy is never served

  if (req.mode === "navigate") {
    // Any navigation inside the scope gets the cached shell (query/fragment ignored); miss -> network.
    e.respondWith(caches.open(ASSETS).then(async (c) => (await c.match(INDEX_URL, { ignoreVary: true })) ?? fetch(req)));
    return;
  }
  if (req.headers.has("range")) return; // let the network answer partial requests
  e.respondWith(caches.open(ASSETS).then(async (c) => (await c.match(req.url, { ignoreSearch: true, ignoreVary: true })) ?? fetch(req)));
});
