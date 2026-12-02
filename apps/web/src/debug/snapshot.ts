// Environment snapshot for the debug log (info level): written when recording starts and on every page load
// while recording, so a saved log alone says which version, window, screen and settings the actions ran in.
// Imported by main.tsx after the app modules (it reads the settings store and the About helpers).
import { effect } from "@preact/signals";
import { buildCommit, buildInfo, webVersion } from "../about/About";
import { lang } from "../app/i18n";
import { electronShell } from "../platform/electron";
import { windowRole } from "../session/role";
import { settings } from "../settings/store";
import { logConfig, logEvent } from "./log";
import { FREE_TEXT_SETTINGS, maskStrings } from "./mask";

function windowKind(): string {
  const r = windowRole as { kind: string; pane?: string };
  return r.kind === "detached" && r.pane ? `detached-${r.pane}` : r.kind;
}

/** One-line environment description (no document data). */
export function environmentLine(): string {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string; mobile?: boolean } };
  const parts = [
    `web ${webVersion()} (${buildInfo()}${buildCommit() ? ` ${buildCommit()!.slice(0, 7)}` : ""})`,
    electronShell ? `desktop ${electronShell.shellVersion} api ${electronShell.shellApi} ${electronShell.platform.os}` : "browser",
    `window ${windowKind()}`,
    `viewport ${innerWidth}x${innerHeight} dpr=${devicePixelRatio} screen ${screen.width}x${screen.height}`,
    `ui ${lang.peek()} / ${navigator.languages?.join(",") || navigator.language}`,
    `tz ${Intl.DateTimeFormat().resolvedOptions().timeZone}`,
    `standalone=${matchMedia?.("(display-mode: standalone)").matches ?? false} online=${navigator.onLine}`,
    nav.userAgentData?.platform ? `platform ${nav.userAgentData.platform}${nav.userAgentData.mobile ? " mobile" : ""}` : "",
    `ua ${navigator.userAgent}`,
  ];
  return parts.filter(Boolean).join(" · ");
}

/** The settings object for the log: free-text settings masked. API keys are not settings (AI store). */
export function settingsForLog(s: object): Record<string, unknown> {
  const out: Record<string, unknown> = { ...s };
  for (const k of FREE_TEXT_SETTINGS) if (k in out) out[k] = maskStrings(out[k]);
  return out;
}

function snapshot(reason: string): void {
  try {
    logEvent("info", "env", `${reason}: ${environmentLine()}`);
    logEvent("info", "env", `settings ${JSON.stringify(settingsForLog(settings.peek()))}`);
  } catch {
    /* never break start-up for the debug log */
  }
}

let wasRecording: boolean | null = null;
effect(() => {
  const rec = logConfig.value.recording;
  // First run: page load while recording. Later: the user started recording (in this or another window).
  if (rec && wasRecording !== true) snapshot(wasRecording === null ? "page load" : "recording started");
  wasRecording = rec;
});
