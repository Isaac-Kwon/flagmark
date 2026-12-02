// Build/test configuration read at runtime (constants: ./constants.ts).
import { app } from "electron";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parsePackageList } from "../../web/src/pwa/packages";
import { DEFAULT_WEB_UPDATE_URL } from "./constants";
import { WEB_SIGNING_KEYS, type WebSigningKey } from "./keys";

export * from "./constants";

/** Written by scripts/build.mjs next to main.js. */
interface BuildInfo {
  webUpdateUrl?: string;
  /** macOS build was signed + notarized (electron-updater cannot update an unsigned mac app). */
  macSigned?: boolean;
  /** npm packages this shell ships, "name@version" (scripts/package-inventory.mjs shellPackages()). */
  packages?: string[];
}

let buildInfo: BuildInfo | null = null;
function info(): BuildInfo {
  if (!buildInfo) {
    try {
      buildInfo = JSON.parse(readFileSync(join(__dirname, "build-info.json"), "utf8")) as BuildInfo;
    } catch {
      buildInfo = {};
    }
  }
  return buildInfo;
}

/** Test/dev overrides are honoured only when running unpackaged (`electron apps/electron`). */
export const devMode = (): boolean => !app.isPackaged;

function isAllowedUpdateUrl(u: string): boolean {
  try {
    const url = new URL(u);
    if (!url.pathname.endsWith("/")) return false;
    if (url.protocol === "https:") return true;
    // Plain http only for a local test server.
    return url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost");
  } catch {
    return false;
  }
}

/** Host of the web layer (`WEB_UPDATE_URL` build setting, default the GitHub Pages site), ending with "/". */
export function webUpdateUrl(): string {
  const env = process.env.PDF_REVIEWER_WEB_UPDATE_URL;
  if (env && isAllowedUpdateUrl(env)) return env;
  const built = info().webUpdateUrl;
  if (built && isAllowedUpdateUrl(built)) return built;
  return DEFAULT_WEB_UPDATE_URL;
}

/**
 * Accepted web-signing keys. Unpackaged test runs may add throwaway keys with PDF_REVIEWER_TEST_PUBKEYS
 * (comma-separated base64 SPKI); a packaged app never reads that variable.
 */
export function webSigningKeys(): readonly WebSigningKey[] {
  const extra = devMode() ? (process.env.PDF_REVIEWER_TEST_PUBKEYS ?? "").split(",").filter(Boolean) : [];
  return [...WEB_SIGNING_KEYS, ...extra.map((spki, i) => ({ id: `test-${i}`, spki: spki.trim() }))];
}

export const macSigned = (): boolean => info().macSigned === true;

/** npm packages of this shell build (update modal "Package changes"); null for builds without the list. */
export const shellPackageList = (): string[] | null => parsePackageList(info().packages);

/** Fallback watchdog for a downloaded web layer that never says "booted" (§12.3 step 6, §12.4). */
export function bootTimeoutMs(): number {
  const env = Number(process.env.PDF_REVIEWER_BOOT_TIMEOUT_MS);
  return devMode() && Number.isFinite(env) && env > 0 ? env : 15_000;
}

/** Directory of the web layer embedded in this shell (release-manifest.json + files by path). */
export function embeddedWebDir(): string {
  return app.isPackaged ? join(process.resourcesPath, "web") : join(__dirname, "web");
}
