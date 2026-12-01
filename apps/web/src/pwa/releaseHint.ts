// Release hint for windows opened by this window (§12.3 "창 사이 버전 일치"). Dependency-free so session code can
// use it without import cycles.
//
// A window opened with window.open() is a new navigation, and the service worker would answer it with the
// release of the active pointer. That is not necessarily the release the opener runs (e.g. the opener was
// loaded from the network with a hard reload, or other windows have not switched yet). The opener therefore
// adds ?pr-rel=<its release id>; public/sw.js serves exactly that release (or the network when it does not
// have it). The page removes the parameter right after start, so a later reload follows the active pointer.

export const REL_PARAM = "pr-rel";
const RELOAD_KEY = "pdf-reviewer:release-reload";

function meta(name: string): string | null {
  if (typeof document === "undefined") return null;
  return document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content ?? null;
}

/** `${version}+${build}` of the running page; null in the dev server (no build id). */
export function runningReleaseId(): string | null {
  const version = meta("app-version");
  const build = meta("app-build");
  if (!version || !build || build.startsWith("__")) return null;
  return `${version}+${build}`;
}

/** `url` (relative or absolute) with the release hint of this page, or `url` unchanged in the dev server. */
export function withReleaseHint(url: string, id: string | null = runningReleaseId()): string {
  if (!id) return url;
  const u = new URL(url, location.href);
  u.searchParams.set(REL_PARAM, id);
  return u.origin === location.origin ? u.pathname + u.search + u.hash : u.href;
}

/** Drop the hint from the address bar (keeps every other parameter). Call once at start. */
export function stripReleaseHint(): void {
  if (typeof location === "undefined") return;
  const u = new URL(location.href);
  if (!u.searchParams.has(REL_PARAM)) return;
  const reached = u.searchParams.get(REL_PARAM);
  u.searchParams.delete(REL_PARAM);
  try {
    history.replaceState(history.state, "", u.pathname + u.search + u.hash);
  } catch {
    /* sandboxed */
  }
  // We arrived where a release reload wanted us: allow another one for a later mismatch.
  try {
    if (reached === runningReleaseId()) sessionStorage.removeItem(RELOAD_KEY);
  } catch {
    /* storage unavailable */
  }
}

/**
 * Reload this window into release `id` (a secondary window whose main window runs another release).
 * At most one attempt per target release and tab, so a worker that cannot serve it never causes a loop.
 * Returns false when nothing was done.
 */
export function reloadIntoRelease(id: string): boolean {
  if (!id || id === runningReleaseId()) return false;
  try {
    if (sessionStorage.getItem(RELOAD_KEY) === id) return false;
    sessionStorage.setItem(RELOAD_KEY, id);
  } catch {
    return false;
  }
  location.replace(withReleaseHint(location.href, id));
  return true;
}
