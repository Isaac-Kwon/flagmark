// Shell constants. Dependency-free (unit-tested without Electron).

/**
 * Shell API level. A web release whose manifest `minShell` is higher is not applied (§12.0, §12.4).
 * Bump it when the preload API (src/shellApi.ts) gains something a web release may depend on.
 */
export const SHELL_API = 4; // 2: pdfReviewerShell.latex (§10.8) · 3: pdfReviewerShell.ai (docs/LLM.md) · 4: pdfReviewerShell.debug

/**
 * PERMANENT ORIGIN — never change APP_SCHEME, APP_HOST or BASE_PATH.
 * IndexedDB / localStorage (the user's notes) are keyed by origin, so `app://pdf-reviewer` must stay the same
 * across every shell and web release forever; changing it silently "loses" every note (§12.4, E1 item 9).
 * BASE_PATH equals the PWA's base so the very same web build runs in both (§12.1).
 */
export const APP_SCHEME = "app";
export const APP_HOST = "pdf-reviewer";
export const BASE_PATH = "/pdf-reviewer/";
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
export const APP_URL = `${APP_ORIGIN}${BASE_PATH}`;

/** GitHub repository whose Releases carry the shell installers (tags `v<semver>` only, §12.0). */
export const GITHUB_OWNER = "Isaac-Kwon";
export const GITHUB_REPO = "pdf-reviewer";
export const RELEASES_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;

export const DEFAULT_WEB_UPDATE_URL = "https://isaac-kwon.github.io/pdf-reviewer/";
