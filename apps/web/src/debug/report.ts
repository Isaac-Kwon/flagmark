// Debug information export (Help ▸ Debug information): the usage report. Pure (no DOM): the caller passes
// everything in. Never includes file names, note text, document hashes or API keys.
import type { UsageSnapshot } from "./usage";

export const DEBUG_REPORT_FORMAT = "pdf-reviewer-debug";
export const DEBUG_REPORT_VERSION = 1;

export interface DebugReportInput {
  now: Date;
  app: { webVersion: string; build: string; commit: string | null; shellVersion: string | null; shellApi: number | null; os: string | null };
  env: Record<string, unknown>;
  windowKind: string;
  settings: unknown;
  ai: { providers: { name: string; preset: string; adapter: string; baseUrl: string; model: string; apiKey: string }[] } | null;
  document: { open: boolean; pages: number; notedPages: number; synctex: boolean } | null;
  usage: UsageSnapshot;
  log: { total: number; error: number; warn: number };
}

export interface DebugReport {
  format: typeof DEBUG_REPORT_FORMAT;
  version: number;
  generatedAt: string;
  app: DebugReportInput["app"];
  env: Record<string, unknown>;
  windowKind: string;
  settings: unknown;
  ai: { providers: { name: string; preset: string; adapter: string; baseUrl: string; model: string; hasKey: boolean }[] } | null;
  document: DebugReportInput["document"];
  usage: UsageSnapshot;
  log: DebugReportInput["log"];
}

/** Scheme + host (+ port) only: no path, query or credentials. Unparseable input yields "". */
export function originOnly(url: string): string {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : "";
  } catch {
    return "";
  }
}

export function buildDebugReport(input: DebugReportInput): DebugReport {
  return {
    format: DEBUG_REPORT_FORMAT,
    version: DEBUG_REPORT_VERSION,
    generatedAt: input.now.toISOString(),
    app: { ...input.app },
    env: structuredClone(input.env),
    windowKind: input.windowKind,
    settings: structuredClone(input.settings),
    ai: input.ai
      ? {
          providers: input.ai.providers.map((p) => ({
            name: p.name,
            preset: p.preset,
            adapter: p.adapter,
            baseUrl: originOnly(p.baseUrl),
            model: p.model,
            hasKey: p.apiKey.trim() !== "",
          })),
        }
      : null,
    document: input.document ? { ...input.document } : null,
    usage: { since: input.usage.since, counts: { ...input.usage.counts }, recent: input.usage.recent.map((r) => ({ ...r })) },
    log: { ...input.log },
  };
}

export function debugReportText(r: DebugReport): string {
  return JSON.stringify(r, null, 2) + "\n";
}

/** pdf-reviewer-debug-usage-YYYY-MM-DD-HHmm.json / pdf-reviewer-debug-log-YYYY-MM-DD-HHmm.txt (local time). */
export function debugFileName(kind: "usage" | "log", now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}`;
  return `pdf-reviewer-debug-${kind}-${stamp}.${kind === "usage" ? "json" : "txt"}`;
}
