import { describe, expect, it } from "vitest";
import { emptyAiConfig, presetById, providerFromPreset, type AiConfig } from "../src/ai/config";
import { DEFAULT_SETTINGS } from "../src/settings/schema";
import { SETTINGS_EXPORT_FORMAT, buildSettingsExport, hasApiKeys, parseSettingsFile, settingsExportFileName, settingsExportText } from "../src/settings/backup";

function aiWithKeys(...keys: string[]): AiConfig {
  const cfg = emptyAiConfig();
  cfg.providers = keys.map((k, i) => ({ ...providerFromPreset(presetById("claude"), `p${i}`), apiKey: k }));
  cfg.defaultId = cfg.providers[0]?.id ?? null;
  return cfg;
}

describe("settings export", () => {
  it("hasApiKeys ignores blank and whitespace keys", () => {
    expect(hasApiKeys(emptyAiConfig())).toBe(false);
    expect(hasApiKeys(aiWithKeys("", "  "))).toBe(false);
    expect(hasApiKeys(aiWithKeys("", "sk-ant-123"))).toBe(true);
  });

  it("blanks every key unless asked to include them", () => {
    const ai = aiWithKeys("sk-ant-secret", "");
    const exp = buildSettingsExport({ settings: DEFAULT_SETTINGS, ai, includeKeys: false });
    expect(exp.apiKeysIncluded).toBe(false);
    expect(exp.ai.providers.map((p) => p.apiKey)).toEqual(["", ""]);
    expect(settingsExportText(exp)).not.toContain("sk-ant-secret");
    // The live config is not touched.
    expect(ai.providers[0].apiKey).toBe("sk-ant-secret");
  });

  it("includes trimmed keys when asked", () => {
    const exp = buildSettingsExport({ settings: DEFAULT_SETTINGS, ai: aiWithKeys(" sk-ant-secret ", ""), includeKeys: true });
    expect(exp.apiKeysIncluded).toBe(true);
    expect(exp.ai.providers.map((p) => p.apiKey)).toEqual(["sk-ant-secret", ""]);
  });

  it("reports no keys included when there are none to include", () => {
    expect(buildSettingsExport({ settings: DEFAULT_SETTINGS, ai: emptyAiConfig(), includeKeys: true }).apiKeysIncluded).toBe(false);
  });

  it("carries every setting and the AI configuration, as round-trippable JSON", () => {
    const settings = { ...DEFAULT_SETTINGS, reviewerName: "R", theme: "dark" as const, tags: [] };
    const ai = aiWithKeys("k1");
    ai.explore = true;
    const now = new Date(2026, 11, 2, 9, 5);
    const exp = buildSettingsExport({ settings, ai, includeKeys: false, now });
    const parsed = JSON.parse(settingsExportText(exp));
    expect(parsed.format).toBe(SETTINGS_EXPORT_FORMAT);
    expect(parsed.version).toBe(1);
    expect(parsed.exportedAt).toBe(now.toISOString());
    expect(parsed.settings).toEqual(settings);
    expect(Object.keys(parsed.settings).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());
    expect(parsed.ai.explore).toBe(true);
    expect(parsed.ai.defaultId).toBe("p0");
    expect(parsed.ai.providers[0].model).toBe(ai.providers[0].model);
  });

  it("names the file after the local date", () => {
    expect(settingsExportFileName(new Date(2026, 0, 5, 23, 59))).toBe("pdf-reviewer-settings-2026-01-05.json");
  });
});

describe("settings import", () => {
  const current = () => ({ settings: { ...DEFAULT_SETTINGS, reviewerName: "Current", fontScale: 1.3 }, ai: aiWithKeys("sk-current") });

  it("reads back what export wrote, with no differences", () => {
    const settings = { ...DEFAULT_SETTINGS, reviewerName: "R", theme: "dark" as const, lang: "ko", tabIndent: 4 as const };
    const ai = aiWithKeys("sk-ant-secret");
    ai.explore = true;
    const now = new Date(2026, 11, 2);
    for (const includeKeys of [false, true]) {
      const r = parseSettingsFile(settingsExportText(buildSettingsExport({ settings, ai, includeKeys, now, appVersion: "0.25.0" })), current());
      if (!r.ok) throw new Error(r.reason);
      expect(r.settings).toEqual(settings);
      expect(r.ai.explore).toBe(true);
      expect(r.ai.defaultId).toBe("p0");
      expect(r.keysIncluded).toBe(includeKeys);
      expect(r.ai.providers[0].apiKey).toBe(includeKeys ? "sk-ant-secret" : "");
      expect(r.exportedAt).toBe(now.toISOString());
      expect(r.appVersion).toBe("0.25.0");
      expect(r.diff).toEqual({ unknown: [], missing: [] });
    }
  });

  it("lists fields this version does not know and fields the file lacks; missing ones keep the current value", () => {
    const exp = buildSettingsExport({ settings: { ...DEFAULT_SETTINGS, reviewerName: "From file" }, ai: aiWithKeys(""), includeKeys: false });
    const file = JSON.parse(settingsExportText(exp));
    delete file.settings.fontScale;
    delete file.settings.tabIndent;
    file.settings.futureThing = true;
    delete file.ai.harness;
    file.ai.futureAi = 1;
    const cur = current();
    cur.ai.explore = true;
    const r = parseSettingsFile(JSON.stringify(file), cur);
    if (!r.ok) throw new Error(r.reason);
    expect(r.diff.unknown).toEqual(["futureThing", "ai.futureAi"]);
    expect(r.diff.missing).toEqual(["tabIndent", "fontScale", "ai.harness"]);
    expect(r.settings.reviewerName).toBe("From file");
    expect(r.settings.fontScale).toBe(1.3);
    expect(r.ai.harness).toEqual(cur.ai.harness);
    expect(r.ai.explore).toBe(false);
    expect(r.appVersion).toBeNull();
  });

  it("tolerates a BOM; invalid values fall back to the defaults", () => {
    const text = String.fromCharCode(0xfeff) + JSON.stringify({ format: SETTINGS_EXPORT_FORMAT, version: 1, settings: { fontScale: 99, theme: "dark" }, ai: { providers: [] } });
    const r = parseSettingsFile(text, current());
    if (!r.ok) throw new Error(r.reason);
    expect(r.settings.fontScale).toBe(DEFAULT_SETTINGS.fontScale);
    expect(r.settings.theme).toBe("dark");
    expect(r.settings.reviewerName).toBe("Current");
    expect(r.ai.providers).toEqual([]);
    expect(r.keysIncluded).toBe(false);
  });

  it("a file without providers keeps the current ones and reports no keys", () => {
    const r = parseSettingsFile(JSON.stringify({ format: SETTINGS_EXPORT_FORMAT, version: 1, settings: {} }), current());
    if (!r.ok) throw new Error(r.reason);
    expect(r.ai.providers.map((p) => p.apiKey)).toEqual(["sk-current"]);
    expect(r.keysIncluded).toBe(false);
    expect(r.diff.missing).toContain("ai.providers");
  });

  it("rejects other files and newer formats", () => {
    const c = current();
    expect(parseSettingsFile("{nope", c)).toEqual({ ok: false, reason: "json" });
    expect(parseSettingsFile("[]", c)).toEqual({ ok: false, reason: "format" });
    expect(parseSettingsFile(JSON.stringify({ reviewerName: "x" }), c)).toEqual({ ok: false, reason: "format" });
    expect(parseSettingsFile(JSON.stringify({ format: SETTINGS_EXPORT_FORMAT, version: 2 }), c)).toEqual({ ok: false, reason: "newer" });
  });
});
