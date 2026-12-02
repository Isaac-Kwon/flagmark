// Package changes between the running release and an update (update modal, "Package changes"). Lists come from
// scripts/package-inventory.mjs: sorted "name@version" strings of the npm packages a release ships, transitive
// dependencies included. The web layer's own list is compiled in (__APP_PACKAGES__); the new release's list is
// in its signed release-manifest.json (web) or in the GitHub Release asset shell-packages.json (shell).
// Pure: also imported by the Electron main process (manifestCheck.ts, shellUpdater.ts).

export interface PackageChange {
  name: string;
  /** Versions in the running release (empty: newly added). */
  from: string[];
  /** Versions in the update (empty: removed). */
  to: string[];
}

/** Sorted by name. Empty when nothing changed; null in UpdateLayer when either list is unknown. */
export type PackageDiff = PackageChange[];

const MAX_ENTRIES = 5000;
const ENTRY_RE = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*@[\w.+-]+$/i;

/** Valid package list (from a manifest or IPC), or null. Drops nothing silently: one bad entry rejects the list. */
export function parsePackageList(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > MAX_ENTRIES) return null;
  return v.every((e) => typeof e === "string" && e.length <= 214 && ENTRY_RE.test(e)) ? (v as string[]) : null;
}

function split(entry: string): [string, string] {
  const at = entry.lastIndexOf("@");
  return [entry.slice(0, at), entry.slice(at + 1)];
}

function group(list: string[]): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const e of list) {
    const [name, version] = split(e);
    const vs = m.get(name);
    if (!vs) m.set(name, [version]);
    else if (!vs.includes(version)) vs.push(version);
  }
  for (const vs of m.values()) vs.sort();
  return m;
}

/** Added, removed and re-versioned packages from `current` to `next`; null when either list is unknown. */
export function diffPackages(current: string[] | null | undefined, next: string[] | null | undefined): PackageDiff | null {
  if (!current || !next) return null;
  const a = group(current);
  const b = group(next);
  const out: PackageChange[] = [];
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    const from = a.get(name) ?? [];
    const to = b.get(name) ?? [];
    if (from.join(" ") !== to.join(" ")) out.push({ name, from, to });
  }
  return out.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
}
