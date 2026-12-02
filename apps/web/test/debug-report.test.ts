import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildDebugReport, debugFileName, debugReportText, DEBUG_REPORT_FORMAT, type DebugReportInput } from "../src/debug/report";
import { normalizeUsageId } from "../src/debug/usage";

const input = (): DebugReportInput => ({
  now: new Date(Date.UTC(2026, 11, 2, 10, 0, 0)),
  app: { webVersion: "0.18.0", build: "b", commit: null, shellVersion: null, shellApi: null, os: "win" },
  env: { ua: "x" },
  windowKind: "main",
  settings: { theme: "dark" },
  ai: {
    providers: [
      { name: "A", preset: "anthropic", adapter: "anthropic", baseUrl: "https://api.example.com/v1/secret?token=zzz", model: "m", apiKey: "sk-ant-TOPSECRET" },
      { name: "B", preset: "custom", adapter: "openai", baseUrl: "not a url", model: "m2", apiKey: "  " },
    ],
  },
  document: { open: true, pages: 3, notedPages: 1, synctex: false },
  usage: { since: "2026-12-01T00:00:00.000Z", counts: { "file.open": 2 }, recent: [{ t: 1, id: "file.open" }] },
  log: { total: 3, error: 1, warn: 1 },
});

describe("buildDebugReport", () => {
  it("drops api keys, adds hasKey, reduces baseUrl to origin", () => {
    const r = buildDebugReport(input());
    const text = debugReportText(r);
    expect(text).not.toContain("TOPSECRET");
    expect(text).not.toContain("apiKey");
    expect(text).not.toContain("/v1/secret");
    expect(r.ai!.providers.map((p) => p.hasKey)).toEqual([true, false]);
    expect(r.ai!.providers[0].baseUrl).toBe("https://api.example.com");
    expect(r.ai!.providers[1].baseUrl).toBe("");
    expect(r.format).toBe(DEBUG_REPORT_FORMAT);
    expect(r.generatedAt).toBe("2026-12-02T10:00:00.000Z");
    expect(text.endsWith("}\n")).toBe(true);
  });
  it("handles null ai/document and carries only counts for the document", () => {
    const i = input();
    i.ai = null;
    i.document = null;
    const r = buildDebugReport(i);
    expect(r.ai).toBeNull();
    expect(r.document).toBeNull();
    expect(Object.keys(buildDebugReport(input()).document!).sort()).toEqual(["notedPages", "open", "pages", "synctex"]);
  });
});

describe("normalizeUsageId", () => {
  it("masks hex runs of 16+ chars", () => {
    const h = "a".repeat(64);
    expect(normalizeUsageId(`file.recent.${h}`)).toBe("file.recent.*");
    expect(normalizeUsageId("file.open")).toBe("file.open");
    expect(normalizeUsageId("abcdef0123456789")).toBe("*");
    expect(normalizeUsageId("deadbeef")).toBe("deadbeef");
  });
});

describe("usage counters", () => {
  beforeEach(() => {
    vi.resetModules();
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });
  it("counts, normalizes, merges with stored counts and resets", async () => {
    const m = new Map<string, string>([["pdf-reviewer:debug-usage", JSON.stringify({ since: "2026-01-01T00:00:00.000Z", counts: { a: 2 } })]]);
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    };
    const u = await import("../src/debug/usage");
    u.recordUsage("a");
    u.recordUsage("doc." + "f".repeat(64));
    const s = u.usageSnapshot();
    expect(s.since).toBe("2026-01-01T00:00:00.000Z");
    expect(s.counts).toEqual({ a: 3, "doc.*": 1 });
    expect(s.recent.map((r) => r.id)).toEqual(["a", "doc.*"]);
    u.flushUsage();
    expect(JSON.parse(m.get("pdf-reviewer:debug-usage")!).counts.a).toBe(3);
    u.resetUsage();
    expect(u.usageSnapshot().counts).toEqual({});
    expect(m.has("pdf-reviewer:debug-usage")).toBe(false);
  });
});

describe("debugFileName", () => {
  it("uses local time and the right extension", () => {
    const d = new Date(2026, 11, 2, 9, 5);
    expect(debugFileName("usage", d)).toBe("pdf-reviewer-debug-usage-2026-12-02-0905.json");
    expect(debugFileName("log", d)).toBe("pdf-reviewer-debug-log-2026-12-02-0905.txt");
  });
});
