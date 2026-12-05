// Shell constants. Dependency-free (unit-tested without Electron).

/**
 * Shell API level. A web release whose manifest `minShell` is higher is not applied (§12.0, §12.4).
 * Bump it when the preload API (src/shellApi.ts) gains something a web release may depend on.
 */
// 2: pdfReviewerShell.latex (§10.8) · 3: pdfReviewerShell.ai (docs/LLM.md) · 4: pdfReviewerShell.debug
// 5: serves web layers built for the site root (BASE_PATH "/")
export const SHELL_API = 5;

/**
 * PERMANENT ORIGIN — do not change APP_SCHEME or APP_HOST again.
 * IndexedDB / localStorage (the user's notes and settings) are keyed by origin, so a change hides everything the
 * previous origin stored (§12.4, E1 item 9). It changed once, on purpose, from `app://pdf-reviewer` to
 * `app://flagmark` in shell 0.8.0 (owner decision after the rename; desktop notes were not migrated).
 * BASE_PATH equals the PWA's base so the very same web build runs in both (§12.1). The path is not part of the
 * origin: it moved from /pdf-reviewer/ to / when the site moved to its own host (shell API 5).
 */
export const APP_SCHEME = "app";
export const APP_HOST = "flagmark";
export const BASE_PATH = "/";
/** Base of web releases built before shell API 5. Stored layers may still be such a release: its requests
 *  (`/pdf-reviewer/assets/…`, `/pdf-reviewer/?pane=…`) are served as if made under BASE_PATH. */
export const LEGACY_BASE_PATH = "/pdf-reviewer/";
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
export const APP_URL = `${APP_ORIGIN}${BASE_PATH}`;

/**
 * PERMANENT — the profile folder under the OS app-data directory (Chromium's IndexedDB / localStorage live in
 * it). It is the pre-rename product name "PDF Reviewer"; main.ts pins it so renaming productName (now
 * "Flagmark") never moves the user's notes. The appId (dev.isaack.pdfreviewer) stays for the same reason:
 * installers upgrade in place instead of installing a second app.
 */
export const USER_DATA_DIR = "PDF Reviewer";

/** GitHub repository whose Releases carry the shell installers (tags `v<semver>` only, §12.0). */
export const GITHUB_OWNER = "Isaac-Kwon";
export const GITHUB_REPO = "flagmark";
export const RELEASES_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;

export const DEFAULT_WEB_UPDATE_URL = "https://flagmark.isaack.dev/";
