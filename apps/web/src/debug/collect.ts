// Gathers the debug report from the live app. Never reads file names, note text or hashes.
import { buildCommit, buildInfo, webVersion } from "../about/About";
import { aiConfig } from "../ai/store";
import { doc, notes } from "../app/state";
import { electronShell } from "../platform/electron";
import { windowRole } from "../session/role";
import { settings } from "../settings/store";
import { synctexStatus } from "../synctex";
import { logEntries, logCounts, type LogEntry } from "./log";
import { buildDebugReport, type DebugReport } from "./report";
import { usageSnapshot } from "./usage";

async function collectEnv(): Promise<Record<string, unknown>> {
  const nav = navigator as any;
  const env: Record<string, unknown> = {
    userAgent: nav.userAgent,
    languages: Array.from(nav.languages ?? [nav.language]),
    hardwareConcurrency: nav.hardwareConcurrency ?? null,
    deviceMemory: nav.deviceMemory ?? null,
    online: nav.onLine,
    crossOriginIsolated: typeof crossOriginIsolated === "boolean" ? crossOriginIsolated : null,
    serviceWorkerController: !!nav.serviceWorker?.controller,
  };
  if (nav.userAgentData) {
    env.userAgentData = { brands: (nav.userAgentData.brands ?? []).map((b: any) => `${b.brand} ${b.version}`), platform: nav.userAgentData.platform ?? null, mobile: !!nav.userAgentData.mobile };
  }
  try {
    env.screen = { width: screen.width, height: screen.height };
    env.devicePixelRatio = window.devicePixelRatio;
    env.viewport = { width: window.innerWidth, height: window.innerHeight };
    env.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    env.standalone = window.matchMedia?.("(display-mode: standalone)").matches ?? null;
  } catch {
    /* ignore */
  }
  try {
    const est = await nav.storage?.estimate?.();
    if (est) env.storage = { usage: est.usage ?? null, quota: est.quota ?? null };
  } catch {
    /* ignore */
  }
  return env;
}

/** A short kind string for this window ("main", "detached-notes", "viewer", ...). */
function windowKind(): string {
  const r = windowRole as { kind: string; pane?: string };
  return r.kind === "detached" && r.pane ? `detached-${r.pane}` : r.kind;
}

export async function collectDebugReport(): Promise<DebugReport> {
  const d = doc.peek();
  const ai = aiConfig.peek();
  return buildDebugReport({
    now: new Date(),
    app: {
      webVersion: webVersion(),
      build: buildInfo(),
      commit: buildCommit(),
      shellVersion: electronShell?.shellVersion ?? null,
      shellApi: electronShell?.shellApi ?? null,
      os: electronShell?.platform.os ?? null,
    },
    env: await collectEnv(),
    windowKind: windowKind(),
    settings: settings.peek(),
    ai: {
      providers: ai.providers.map((p) => ({ name: p.name, preset: p.preset, adapter: p.adapter, baseUrl: p.baseUrl, model: p.model, apiKey: p.apiKey })),
    },
    document: d
      ? {
          open: true,
          pages: d.numPages,
          notedPages: [...notes.peek()].filter(([p, text]) => p >= 1 && text.trim() !== "").length,
          synctex: synctexStatus.peek() !== null,
        }
      : { open: false, pages: 0, notedPages: 0, synctex: false },
    usage: usageSnapshot(),
    log: logCounts(),
  });
}

/** Page log merged with the desktop shell's log (when available), oldest first. */
export async function collectLogs(): Promise<LogEntry[]> {
  const all = [...logEntries()];
  try {
    const shell = await electronShell?.debug?.shellLog();
    if (Array.isArray(shell)) for (const e of shell) all.push({ t: e.t, level: e.level, src: "shell", win: "shell", msg: e.msg });
  } catch {
    /* ignore: the shell log is optional */
  }
  return all.sort((a, b) => a.t - b.t);
}
