// Runtime package inventory (update modal "Package changes"): the npm packages a release ships, read from
// package-lock.json so the list is the exact installed versions, transitive dependencies included.
// Used by apps/web/vite.config.ts (web layer) and apps/electron/scripts/build.mjs (desktop shell).
// No dependencies, no network.
//
// Each entry is "name@version" (name may be scoped: "@scope/pkg@1.2.3"); the list is sorted and unique, so
// two versions of one package appear as two entries. Workspace links (packages/*) are walked but not listed.
// optionalDependencies and optional peers are skipped: they are platform/Node-only add-ons the bundles do not use.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Lockfile key of `dep` as Node would resolve it from the package at lockfile path `from` (node_modules walk). */
function resolveKey(packages, from, dep) {
  for (let dir = from; ; ) {
    const key = dir ? `${dir}/node_modules/${dep}` : `node_modules/${dep}`;
    if (packages[key]) return key;
    if (!dir) return null;
    const cut = dir.lastIndexOf("/");
    dir = cut < 0 ? "" : dir.slice(0, cut);
  }
}

const nameOfKey = (key) => key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);

/**
 * Packages reachable from `roots` (dependency names) of the workspace at lockfile path `workspace` ("apps/web").
 * `leaves` are listed but not walked (e.g. `electron`: its npm dependencies only download the runtime).
 * @param {{ packages: Record<string, any> }} lock parsed package-lock.json (lockfileVersion 2 or 3)
 * @param {string} workspace
 * @param {string[]} roots
 * @param {string[]} [leaves]
 * @returns {string[]}
 */
export function runtimePackages(lock, workspace, roots, leaves = []) {
  const packages = lock?.packages;
  if (!packages || typeof packages !== "object") throw new Error("package-lock.json has no `packages` (lockfileVersion >= 2 needed)");
  const out = new Set();
  const seen = new Set();
  const leafSet = new Set(leaves);
  const visit = (from, dep, required) => {
    let key = resolveKey(packages, from, dep);
    if (!key) {
      if (required) throw new Error(`package-inventory: ${dep} (needed by ${from || "root"}) is not in package-lock.json`);
      return;
    }
    let entry = packages[key];
    if (entry.link) {
      // Workspace package: continue from its folder, do not list it (it is this repository's own code).
      key = entry.resolved;
      entry = packages[key];
      if (!entry || seen.has(key)) return;
      seen.add(key);
      walk(key, entry);
      return;
    }
    if (typeof entry.version !== "string") throw new Error(`package-inventory: ${key} has no version`);
    out.add(`${entry.name ?? nameOfKey(key)}@${entry.version}`);
    if (seen.has(key) || leafSet.has(dep)) return;
    seen.add(key);
    walk(key, entry);
  };
  const walk = (key, entry) => {
    for (const d of Object.keys(entry.dependencies ?? {})) visit(key, d, true);
    const optionalPeer = entry.peerDependenciesMeta ?? {};
    for (const d of Object.keys(entry.peerDependencies ?? {})) if (!optionalPeer[d]?.optional) visit(key, d, false);
  };
  for (const r of roots) visit(workspace, r, true);
  return [...out].sort();
}

const LOCK = new URL("../package-lock.json", import.meta.url);
const readLock = (lockPath = LOCK) => JSON.parse(readFileSync(lockPath, "utf8"));

/** Web layer: apps/web `dependencies`, transitively (what the bundle, fonts and pdfjs/ files come from). */
export function webPackages(lockPath = LOCK) {
  const lock = readLock(lockPath);
  const ws = lock.packages?.["apps/web"];
  if (!ws) throw new Error("package-inventory: apps/web is not in package-lock.json");
  return runtimePackages(lock, "apps/web", Object.keys(ws.dependencies ?? {}));
}

/**
 * Desktop shell: the Electron runtime plus what scripts/build.mjs bundles into dist/main.js (electron-updater,
 * transitively). Both are devDependencies of apps/electron (electron-builder packs no node_modules).
 * `withUpdater: false` when electron-updater is not installed (the build then leaves it out).
 */
export function shellPackages({ withUpdater = true } = {}, lockPath = LOCK) {
  return runtimePackages(readLock(lockPath), "apps/electron", withUpdater ? ["electron", "electron-updater"] : ["electron"], ["electron"]);
}

// CLI: `node scripts/package-inventory.mjs [web|shell]` prints the list, one per line.
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  console.log((process.argv[2] === "shell" ? shellPackages() : webPackages()).join("\n"));
}
