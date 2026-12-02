// Settings export (Settings ▸ Advanced ▸ Export settings): every setting as one JSON file. Pure (no DOM):
// unit tested in test/settings-backup.test.ts.
import type { AiConfig } from "../ai/config";
import type { Settings } from "./schema";

/** `format` marker of an exported settings file. */
export const SETTINGS_EXPORT_FORMAT = "pdf-reviewer-settings";
export const SETTINGS_EXPORT_VERSION = 1;

export interface SettingsExport {
  format: typeof SETTINGS_EXPORT_FORMAT;
  version: number;
  exportedAt: string;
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
export function buildSettingsExport(opts: { settings: Settings; ai: AiConfig; includeKeys: boolean; now?: Date }): SettingsExport {
  const keys = opts.includeKeys && hasApiKeys(opts.ai);
  return {
    format: SETTINGS_EXPORT_FORMAT,
    version: SETTINGS_EXPORT_VERSION,
    exportedAt: (opts.now ?? new Date()).toISOString(),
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
