// Settings export / import (Settings ▸ Advanced): every setting as one JSON file. Pure (no DOM):
// unit tested in test/settings-backup.test.ts.
import { emptyAiConfig, parseAiConfig, type AiConfig } from "../ai/config";
import { DEFAULT_SETTINGS, normalizeSettings, type Settings } from "./schema";

/** `format` marker of an exported settings file. */
export const SETTINGS_EXPORT_FORMAT = "pdf-reviewer-settings";
export const SETTINGS_EXPORT_VERSION = 1;

export interface SettingsExport {
  format: typeof SETTINGS_EXPORT_FORMAT;
  version: number;
  exportedAt: string;
  /** App version that wrote the file (absent in files from 0.15–0.24). */
  appVersion?: string;
  /** True when the AI providers carry their API keys; false = every `apiKey` is "". */
  apiKeysIncluded: boolean;
  settings: Settings;
  ai: AiConfig;
}

/** At least one AI provider has a non-blank API key (the export then asks whether to include keys). */
export function hasApiKeys(ai: AiConfig): boolean {
  return ai.providers.some((p) => p.apiKey.trim() !== "");
}

/** The export object. Without `includeKeys` every provider's key is blanked. */
export function buildSettingsExport(opts: { settings: Settings; ai: AiConfig; includeKeys: boolean; now?: Date; appVersion?: string | null }): SettingsExport {
  const keys = opts.includeKeys && hasApiKeys(opts.ai);
  return {
    format: SETTINGS_EXPORT_FORMAT,
    version: SETTINGS_EXPORT_VERSION,
    exportedAt: (opts.now ?? new Date()).toISOString(),
    ...(opts.appVersion ? { appVersion: opts.appVersion } : {}),
    apiKeysIncluded: keys,
    settings: structuredClone(opts.settings),
    ai: {
      ...structuredClone(opts.ai),
      providers: opts.ai.providers.map((p) => ({ ...structuredClone(p), apiKey: keys ? p.apiKey.trim() : "" })),
    },
  };
}

/** Pretty-printed JSON text of the export. */
export function settingsExportText(exp: SettingsExport): string {
  return JSON.stringify(exp, null, 2) + "\n";
}

/** File name: pdf-reviewer-settings-YYYY-MM-DD.json (local date). */
export function settingsExportFileName(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `pdf-reviewer-settings-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.json`;
}

/** Field names that differ between a file and this version. AI fields carry an "ai." prefix. */
export interface SettingsFileDiff {
  /** In the file but unknown to this version: ignored. */
  unknown: string[];
  /** Known to this version but not in the file: the current value is kept. */
  missing: string[];
}

export type ParsedSettingsFile =
  | {
      ok: true;
      /** The file's settings over the current ones (fields the file lacks keep their current value). */
      settings: Settings;
      ai: AiConfig;
      /** The file's providers carry API keys. */
      keysIncluded: boolean;
      exportedAt: string | null;
      appVersion: string | null;
      diff: SettingsFileDiff;
    }
  /** json = not JSON · format = not a PDF Reviewer settings file · newer = written by a newer version of the format. */
  | { ok: false; reason: "json" | "format" | "newer" };

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function diffFields(file: Record<string, unknown>, known: readonly string[], prefix: string, diff: SettingsFileDiff): void {
  for (const k of Object.keys(file)) if (!known.includes(k)) diff.unknown.push(prefix + k);
  for (const k of known) if (!Object.hasOwn(file, k)) diff.missing.push(prefix + k);
}

/**
 * Read an exported settings file against the current settings. Fields the file lacks keep their current value;
 * fields this version does not know are ignored; both are listed in `diff`. Invalid values fall back to the
 * defaults, field by field.
 */
export function parseSettingsFile(text: string, current: { settings: Settings; ai: AiConfig }): ParsedSettingsFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return { ok: false, reason: "json" };
  }
  if (!isObject(raw) || raw.format !== SETTINGS_EXPORT_FORMAT || typeof raw.version !== "number") return { ok: false, reason: "format" };
  if (raw.version > SETTINGS_EXPORT_VERSION) return { ok: false, reason: "newer" };
  const fileSettings = isObject(raw.settings) ? raw.settings : {};
  const fileAi = isObject(raw.ai) ? raw.ai : {};
  const diff: SettingsFileDiff = { unknown: [], missing: [] };
  diffFields(fileSettings, Object.keys(DEFAULT_SETTINGS), "", diff);
  diffFields(fileAi, Object.keys(emptyAiConfig()), "ai.", diff);
  const ai = parseAiConfig(JSON.stringify({ ...current.ai, ...fileAi }));
  return {
    ok: true,
    settings: normalizeSettings({ ...current.settings, ...fileSettings }),
    ai,
    keysIncluded: Array.isArray(fileAi.providers) && hasApiKeys(parseAiConfig(JSON.stringify({ providers: fileAi.providers }))),
    exportedAt: typeof raw.exportedAt === "string" ? raw.exportedAt : null,
    appVersion: typeof raw.appVersion === "string" ? raw.appVersion : null,
    diff,
  };
}
