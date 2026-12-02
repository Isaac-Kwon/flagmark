// Pre-filled GitHub bug report link (Help > Report a problem; the About link opens the template chooser). Only non-private facts about the
// app and device go in: never file names, note text, PDF hashes, settings values or AI provider info.
import { lang } from "../app/i18n";
import { electronShell } from "../platform/electron";

const REPO = "Isaac-Kwon/pdf-reviewer";
const MAX_UA = 400;
const MAX_URL = 6000;

// Reads the build-stamped <meta> tags itself (About.tsx pulls in the whole dialog/PDF stack, which this module
// must not, to stay node-testable). Unstamped "__…__" placeholders mean a dev server page.
const meta = (name: string): string | null => {
  const v = typeof document !== "undefined" ? document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content : undefined;
  return v && !v.startsWith("__") ? v : null;
};

type UaData = { platform?: string; brands?: { brand: string; version: string }[] };

/** Non-private environment facts for the bug report form's `environment` field. */
export function issueEnvironment(): Record<string, unknown> {
  const nav = (typeof navigator !== "undefined" ? navigator : {}) as Navigator & { standalone?: boolean; userAgentData?: UaData };
  const standalone =
    (typeof matchMedia === "function" && matchMedia("(display-mode: standalone)").matches) || nav.standalone === true;
  const env: Record<string, unknown> = {
    app: electronShell ? "desktop" : standalone ? "pwa" : "browser",
    webVersion: meta("app-version") || "dev",
    built: meta("app-released"),
    build: meta("app-build")?.slice(0, 7) ?? null,
    commit: (/^[0-9a-f]{40}$/.test(meta("app-commit") ?? "") ? meta("app-commit")!.slice(0, 7) : null),
  };
  if (electronShell) {
    env.shellVersion = electronShell.shellVersion;
    env.shellOs = electronShell.platform.os;
  }
  env.userAgent = String(nav.userAgent ?? "").slice(0, MAX_UA);
  const uad = nav.userAgentData;
  if (uad) {
    env.uaPlatform = uad.platform ?? null;
    env.uaBrands = (uad.brands ?? []).map((b) => `${b.brand} ${b.version}`);
  }
  env.language = lang.value;
  if (typeof screen !== "undefined") env.screen = `${screen.width}x${screen.height}`;
  if (typeof devicePixelRatio === "number") env.devicePixelRatio = devicePixelRatio;
  return env;
}

/** Bug report form URL with the `environment` field pre-filled with pretty-printed JSON. */
export function bugReportUrl(env: Record<string, unknown> = issueEnvironment()): string {
  const build = (e: Record<string, unknown>) => {
    const q = new URLSearchParams({ template: "bug_report.yml", environment: JSON.stringify(e, null, 2) });
    return `https://github.com/${REPO}/issues/new?${q.toString()}`;
  };
  let url = build(env);
  if (url.length > MAX_URL && typeof env.userAgent === "string") {
    url = build({ ...env, userAgent: env.userAgent.slice(0, 100) });
  }
  return url;
}
