// PDF Reviewer service worker (C2: content-addressed storage + versioned pointer, spec §12.3).
// Registered at <base>sw.js with scope <base>. Never touches anything outside its scope.
//
// Storage (names are prefixed because the origin is shared with sibling apps, §12.2):
//   Cache "pdf-reviewer-assets": file bodies keyed by content, URL <scope>__blob/<sha256>. Stored once.
//   IndexedDB "pdf-reviewer-app": store "versions" {id, version, build, files: {path -> {sha256, size, gz}}, ...},
//   store "meta" (active / previous / pending / rolledBack), store "stash" (page-side PDF stash, §7.1).
// This file is small and version-agnostic: an app update normally does not change it, and a newer worker must
// keep serving records written by older app versions. The page-side mirror is src/pwa/appdb.ts.
// Rules: only caches.open(ASSETS) (never caches.match()), and never delete caches we do not own.

const ASSETS = "pdf-reviewer-assets";
const DB_NAME = "pdf-reviewer-app";
const DB_VERSION = 1;
const SCOPE = self.registration.scope; // e.g. https://host/ (the base path)
const SCOPE_PATH = new URL(SCOPE).pathname;
const BLOB_PREFIX = SCOPE + "__blob/";
const MANIFEST = "release-manifest.json";
const BOOT_TIMEOUT_MS = 15000;
// A pending switch older than this without a "booted" signal is rolled back on the next navigation.
const STALE_PENDING_MS = 60000;
const MSG = "pdf-reviewer:";
// Release hint on navigations of windows opened by another window (src/pwa/releaseHint.ts).
const REL_PARAM = "pr-rel";

// ---------- IndexedDB ----------
let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, DB_VERSION);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains("versions")) d.createObjectStore("versions", { keyPath: "id" });
        if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta");
        if (!d.objectStoreNames.contains("stash")) d.createObjectStore("stash");
      };
      r.onsuccess = () => {
        const d = r.result;
        d.onversionchange = () => {
          d.close();
          dbp = null;
        };
        resolve(d);
      };
      r.onerror = () => {
        dbp = null;
        reject(r.error);
      };
    });
  }
  return dbp;
}
const req = (r) =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
/** Runs fn(tx) in one transaction and resolves with its result once the transaction committed. */
async function inTx(stores, mode, fn) {
  const t = (await db()).transaction(stores, mode);
  const done = new Promise((resolve, reject) => {
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error("transaction aborted"));
  });
  const result = await fn(t);
  await done;
  return result;
}
const getMeta = (key) => inTx("meta", "readonly", (t) => req(t.objectStore("meta").get(key)));

// ---------- in-memory view of the version records ----------
let statep = null;
/** {active, recs: Map<id, record>}. Records are immutable apart from flags, so caching them is safe. */
function loadState() {
  const p = inTx(["meta", "versions"], "readonly", async (t) => {
    const meta = t.objectStore("meta");
    const [active, pending, all] = await Promise.all([
      req(meta.get("active")),
      req(meta.get("pending")),
      req(t.objectStore("versions").getAll()),
    ]);
    return { active: active || null, pending: pending || null, recs: new Map(all.map((r) => [r.id, r])) };
  });
  statep = p;
  p.catch(() => {
    if (statep === p) statep = null;
  });
  return p;
}
const getState = () => statep || loadState();

/** clientId -> release id the page reported ("hello"); used for lazy chunks and cleanup. */
const clientVersions = new Map();

function lookup(state, path, clientId) {
  const own = clientId && state.recs.get(clientVersions.get(clientId));
  for (const rec of [own, state.recs.get(state.active)]) {
    if (rec && rec.files[path]) return rec.files[path];
  }
  // Hashed chunk of another (older or newer) version, e.g. a lazy chunk of a window on the previous version.
  for (const rec of state.recs.values()) if (rec.files[path]) return rec.files[path];
  return null;
}

async function fromBlob(entry) {
  if (!entry) return null;
  const cache = await caches.open(ASSETS);
  return (await cache.match(BLOB_PREFIX + entry.sha256)) || null;
}

// ---------- downloads (first install; later updates are downloaded by the page) ----------
async function sha256Hex(buf) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
  let s = "";
  for (const b of d) s += b.toString(16).padStart(2, "0");
  return s;
}
const fileUrl = (path) => SCOPE + path.split("/").map(encodeURIComponent).join("/");

async function putBlob(cache, sha, buf, type) {
  await cache.put(
    BLOB_PREFIX + sha,
    new Response(buf, { headers: { "content-type": type || "application/octet-stream", "content-length": String(buf.byteLength) } }),
  );
}

/** Fetch one file and verify its SHA-256; one retry, then give up (spec §12.3 step 4). */
async function fetchVerified(path, f) {
  let last;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      // "pr-dl" makes this request bypass our own fetch handler and any HTTP cache.
      const res = await fetch(fileUrl(path) + "?pr-dl=" + f.sha256, { cache: "no-store" });
      if (!res.ok) throw new Error(path + ": HTTP " + res.status);
      const buf = await res.arrayBuffer();
      if ((await sha256Hex(buf)) !== f.sha256) throw new Error(path + ": SHA-256 mismatch");
      return { buf, type: res.headers.get("content-type") };
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

async function broadcast(msg) {
  for (const c of await self.clients.matchAll({ includeUncontrolled: true, type: "window" })) c.postMessage(msg);
}

const releaseId = (m) => m.version + "+" + m.build;
function recordOf(m) {
  const files = {};
  for (const f of m.files) files[f.path] = { sha256: f.sha256, size: f.size, gz: f.gz };
  return {
    id: releaseId(m),
    version: m.version,
    build: m.build,
    released: m.released,
    notes: m.notes || [],
    files,
    createdAt: Date.now(),
    complete: false,
  };
}

/** First visit (or migration from the C1 layout): download every file of the live release, then point at it. */
async function firstInstall() {
  const res = await fetch(SCOPE + MANIFEST + "?t=" + Date.now(), { cache: "no-store" });
  if (!res.ok) throw new Error(MANIFEST + ": HTTP " + res.status);
  const m = await res.json();
  if (m.app !== "pdf-reviewer" || !Array.isArray(m.files)) throw new Error("bad " + MANIFEST);
  const rec = recordOf(m);
  // Write the (incomplete) record first so that a concurrent cleanup keeps its blobs.
  await inTx("versions", "readwrite", (t) => t.objectStore("versions").put(rec));
  const cache = await caches.open(ASSETS);
  const unique = new Map();
  for (const f of m.files) unique.set(f.sha256, f);
  const todo = [];
  for (const f of unique.values()) {
    if (await cache.match(BLOB_PREFIX + f.sha256)) continue;
    // C1 stored files under their own URL in this same cache: reuse them when the content matches.
    const legacy = await cache.match(fileUrl(f.path));
    if (legacy) {
      const buf = await legacy.arrayBuffer();
      if ((await sha256Hex(buf)) === f.sha256) {
        await putBlob(cache, f.sha256, buf, legacy.headers.get("content-type"));
        continue;
      }
    }
    todo.push(f);
  }
  const total = todo.reduce((n, f) => n + f.size, 0);
  let done = 0;
  let lastTick = 0;
  const tick = (force) => {
    const now = Date.now();
    if (!force && now - lastTick < 150) return;
    lastTick = now;
    void broadcast({ type: MSG + "precache-progress", done, total: Math.max(total, 1) });
  };
  tick(true);
  const queue = todo.slice();
  async function worker() {
    for (let f; (f = queue.shift()); ) {
      const { buf, type } = await fetchVerified(f.path, f);
      await putBlob(cache, f.sha256, buf, type);
      done += f.size;
      tick(false);
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  done = total;
  tick(true);
  const now = Date.now();
  await inTx(["versions", "meta"], "readwrite", async (t) => {
    rec.complete = true;
    rec.activatedAt = now;
    rec.booted = true; // the page that triggered the install is already running this release (from the network)
    t.objectStore("versions").put(rec);
    const meta = t.objectStore("meta");
    // Another worker/page may have created a pointer meanwhile; never overwrite it.
    if (!(await req(meta.get("active")))) meta.put(rec.id, "active");
  });
}

self.addEventListener("install", (e) => {
  e.waitUntil(
    (async () => {
      const active = await getMeta("active");
      if (active) {
        // A changed sw.js of an update: nothing to download (the page downloads updates on user request).
        // The new worker waits until the page sends "skip-waiting" when the user reloads into the new version.
        return;
      }
      await firstInstall();
    })(),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      // Remove the C1 layout (entries keyed by file URL); only __blob/ entries are used from now on.
      const cache = await caches.open(ASSETS);
      for (const r of await cache.keys()) if (!r.url.startsWith(BLOB_PREFIX)) await cache.delete(r);
      await loadState();
    })(),
  );
});

// ---------- boot check and rollback (spec §12.3 step 6) ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const watched = new Set(); // clients navigated while a switch was pending

async function rollback(pendingId) {
  const rolled = await inTx(["meta", "versions"], "readwrite", async (t) => {
    const meta = t.objectStore("meta");
    const versions = t.objectStore("versions");
    const pending = await req(meta.get("pending"));
    if (!pending || pending.id !== pendingId) return null;
    const rec = await req(versions.get(pending.id));
    meta.delete("pending");
    if (rec && rec.booted) return null;
    if (rec) {
      rec.failed = true;
      versions.put(rec);
    }
    meta.put(pending.previous, "active");
    meta.delete("previous");
    const info = { from: pending.id, to: pending.previous, at: Date.now() };
    meta.put(info, "rolledBack");
    return info;
  });
  if (!rolled) return null;
  await loadState();
  return rolled;
}

async function reloadWatched(info) {
  const ids = [...watched];
  watched.clear();
  for (const c of await self.clients.matchAll({ type: "window" })) {
    // Clients that never said hello on the failed release are the ones that did not boot.
    const reported = clientVersions.get(c.id);
    if (ids.includes(c.id) || (!reported && ids.length === 0) || reported === info.from) {
      try {
        await c.navigate(c.url);
      } catch {
        /* not controlled by us */
      }
    }
  }
  await broadcast({ type: MSG + "rolled-back", from: info.from, to: info.to });
}

async function bootWatch(pending) {
  await sleep(Math.max(0, pending.at + BOOT_TIMEOUT_MS - Date.now()) + 500);
  const info = await rollback(pending.id).catch(() => null);
  if (info) await reloadWatched(info);
}

// ---------- cleanup (spec §12.3 step 6) ----------
let cleaning = null;
async function askClientVersions() {
  const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const c of list) c.postMessage({ type: MSG + "version-query" });
  await sleep(1000); // replies arrive as "hello" messages
  const live = new Set(list.map((c) => c.id));
  for (const id of [...clientVersions.keys()]) if (!live.has(id)) clientVersions.delete(id);
  return new Set([...clientVersions.values()]);
}

async function cleanup() {
  const inUse = await askClientVersions();
  const keepShas = await inTx(["meta", "versions"], "readwrite", async (t) => {
    const meta = t.objectStore("meta");
    const versions = t.objectStore("versions");
    const [active, previous, pending] = await Promise.all([req(meta.get("active")), req(meta.get("previous")), req(meta.get("pending"))]);
    const all = await req(versions.getAll());
    const activeRec = all.find((r) => r.id === active);
    // Only after the active release booted, and never while a switch is still being verified.
    if (!activeRec || !activeRec.booted || pending) return null;
    const keep = new Set([active, previous, ...inUse]);
    const shas = new Set();
    for (const r of all) {
      // Never-activated records newer than the active one are pending updates (possibly partial): keep.
      const stale = !!r.activatedAt || (r.createdAt || 0) < (activeRec.activatedAt || 0);
      if (!keep.has(r.id) && stale) {
        versions.delete(r.id);
        continue;
      }
      for (const f of Object.values(r.files)) shas.add(f.sha256);
    }
    return shas;
  });
  if (!keepShas) return;
  const cache = await caches.open(ASSETS);
  for (const r of await cache.keys()) {
    const sha = r.url.startsWith(BLOB_PREFIX) ? r.url.slice(BLOB_PREFIX.length) : null;
    if (!sha || !keepShas.has(sha)) await cache.delete(r);
  }
  await loadState();
}
let cleanAgain = false;
/** Runs cleanup; a request during a run schedules one more run afterwards (its view may be stale). */
function scheduleCleanup() {
  if (cleaning) {
    cleanAgain = true;
    return cleaning;
  }
  const run = async () => {
    do {
      cleanAgain = false;
      // Never let one stuck run block every later cleanup.
      await Promise.race([cleanup().catch(() => {}), sleep(30000)]);
    } while (cleanAgain);
  };
  cleaning = run().finally(() => (cleaning = null));
  return cleaning;
}

// ---------- messages from pages ----------
self.addEventListener("message", (e) => {
  const d = e.data || {};
  const port = e.ports && e.ports[0];
  const reply = (msg) => port && port.postMessage(msg);
  const from = e.source && e.source.id;
  switch (d.type) {
    case MSG + "hello":
      if (from && d.id) clientVersions.set(from, d.id);
      reply({ ok: true });
      break;
    case MSG + "invalidate":
      e.waitUntil(loadState().then(() => reply({ ok: true }), () => reply({ ok: false })));
      break;
    case MSG + "skip-waiting":
      e.waitUntil(self.skipWaiting().then(() => reply({ ok: true })));
      break;
    case MSG + "booted":
      if (from && d.id) clientVersions.set(from, d.id);
      e.waitUntil(
        loadState()
          .then((s) => (s.active === d.id ? scheduleCleanup() : undefined))
          .catch(() => {})
          .then(() => reply({ ok: true })),
      );
      break;
  }
});

// ---------- fetch ----------
function isDocumentPath(rel) {
  const last = rel.slice(rel.lastIndexOf("/") + 1);
  return last === "" || /\.html?$/i.test(last) || !last.includes(".");
}

async function serveNavigation(e, rel) {
  let state = await loadState(); // fresh pointer on every navigation
  let pending = state.pending;
  if (pending && pending.id === state.active) {
    const rec = state.recs.get(pending.id);
    if (rec && rec.booted) {
      // booted already; the page clears "pending" itself
    } else if (Date.now() - pending.at > STALE_PENDING_MS) {
      const info = await rollback(pending.id).catch(() => null);
      if (info) void broadcast({ type: MSG + "rolled-back", from: info.from, to: info.to });
      state = await getState();
    } else {
      if (e.resultingClientId) watched.add(e.resultingClientId);
      e.waitUntil(bootWatch(pending));
    }
  }
  // A window opened by another window carries the opener's release (?pr-rel=, src/pwa/releaseHint.ts): serve
  // that one, so main and its popups always run the same release. A release we do not have (the opener was
  // loaded from the network, e.g. after a hard reload) comes from the network, revalidated so that the HTTP
  // cache cannot hand back an older index.html.
  const hint = new URL(e.request.url).searchParams.get(REL_PARAM);
  const hinted = hint ? state.recs.get(hint) : null;
  const usable = hinted && hinted.complete && !hinted.failed ? hinted : null;
  if (hint && hint !== state.active && !usable) {
    try {
      return await fetch(e.request.url, { cache: "no-cache", credentials: "same-origin" });
    } catch {
      /* offline: the active release below is better than an error page */
    }
  }
  const rec = usable || state.recs.get(state.active);
  // A real file of the release (e.g. THIRD_PARTY_NOTICES.txt opened in a tab) is served as itself.
  const entry = rec && (rec.files[rel] && !isDocumentPath(rel) ? rec.files[rel] : isDocumentPath(rel) ? rec.files["index.html"] : null);
  const hit = await fromBlob(entry);
  if (hit) {
    // Lazy chunks of the new page resolve against the release it was given, before it says hello.
    if (e.resultingClientId) clientVersions.set(e.resultingClientId, rec.id);
    return hit;
  }
  return fetch(e.request);
}

async function serveAsset(e, rel) {
  try {
    const hit = await fromBlob(lookup(await getState(), rel, e.clientId));
    if (hit) return hit;
  } catch {
    /* storage unavailable: fall through to the network */
  }
  return fetch(e.request);
}

self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET") return;
  const url = new URL(r.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE_PATH)) return;
  // Update downloads, the release manifest and partial requests always go to the network untouched.
  if (url.searchParams.has("pr-dl") || r.headers.has("range")) return;
  let rel;
  try {
    rel = decodeURIComponent(url.pathname.slice(SCOPE_PATH.length));
  } catch {
    return;
  }
  if (rel === MANIFEST || rel === MANIFEST + ".sig" || rel.startsWith("__blob/") || rel === "sw.js") return;
  if (r.mode === "navigate") {
    e.respondWith(serveNavigation(e, rel).catch(() => fetch(r)));
    return;
  }
  e.respondWith(serveAsset(e, rel));
});
