import { emptyHarness } from "../src/ai/agent/harnessConfig";
import { describe, expect, it } from "vitest";
import {
  MAX_INPUT_CHARS,
  MIN_INPUT_CHARS,
  isLoopbackUrl,
  isValidBaseUrl,
  maskKey,
  normalizeBaseUrl,
  parseAiConfig,
  redactSecrets,
  serializeAiConfig,
  type AiConfig,
  type AiProvider,
} from "../src/ai/config";

const prov = (over: Partial<AiProvider> = {}): AiProvider => ({
  id: "p1",
  name: "Test",
  preset: "custom",
  adapter: "openai",
  baseUrl: "http://localhost:11434/v1",
  model: "m",
  apiKey: "sk-secret-123456",
  rememberKey: true,
  maxInputChars: 8000,
  ...over,
});

describe("parseAiConfig", () => {
  it("returns an empty config for null, invalid JSON and non-objects", () => {
    const empty = { providers: [], defaultId: null, quickAccess: { contextMenu: false, selection: false }, tasks: {}, translateTargets: [], explore: false, harness: emptyHarness() };
    expect(parseAiConfig(null)).toEqual(empty);
    expect(parseAiConfig("{nope")).toEqual(empty);
    expect(parseAiConfig("[1,2]")).toEqual(empty);
    expect(parseAiConfig('"x"')).toEqual(empty);
  });
  it("drops invalid entries and duplicate ids", () => {
    const json = JSON.stringify({
      providers: [{ id: "a", name: "A" }, null, 3, { id: "bad id!" }, { name: "no id" }, { id: "a", name: "dup" }, { id: "b" }],
      defaultId: "b",
    });
    const cfg = parseAiConfig(json);
    expect(cfg.providers.map((p) => p.id)).toEqual(["a", "b"]);
    expect(cfg.providers[0].name).toBe("A");
  });
  it("falls back to the first provider when defaultId is unknown or missing", () => {
    const providers = [{ id: "a" }, { id: "b" }];
    expect(parseAiConfig(JSON.stringify({ providers, defaultId: "zzz" })).defaultId).toBe("a");
    expect(parseAiConfig(JSON.stringify({ providers })).defaultId).toBe("a");
    expect(parseAiConfig(JSON.stringify({ providers, defaultId: "b" })).defaultId).toBe("b");
    expect(parseAiConfig(JSON.stringify({ providers: [], defaultId: "a" })).defaultId).toBeNull();
  });
  it("keeps an explicit null default (none: ask each time)", () => {
    const providers = [{ id: "a" }, { id: "b" }];
    expect(parseAiConfig(JSON.stringify({ providers, defaultId: null })).defaultId).toBeNull();
  });
  it("parses quickAccess; anything but true is off", () => {
    const providers = [{ id: "a" }];
    expect(parseAiConfig(JSON.stringify({ providers })).quickAccess).toEqual({ contextMenu: false, selection: false });
    expect(parseAiConfig(JSON.stringify({ providers, quickAccess: { contextMenu: true, selection: "yes" } })).quickAccess).toEqual({ contextMenu: true, selection: false });
    expect(parseAiConfig(JSON.stringify({ providers, quickAccess: 5 })).quickAccess).toEqual({ contextMenu: false, selection: false });
  });
  it("clamps maxInputChars and normalizes fields", () => {
    const cfg = parseAiConfig(
      JSON.stringify({
        providers: [
          { id: "lo", maxInputChars: 5 },
          { id: "hi", maxInputChars: 1e12 },
          { id: "ok", maxInputChars: 12345.6, baseUrl: " https://x.test/v1/// ", model: " m ", adapter: "anthropic", preset: "claude" },
          { id: "nan", preset: "ollama", maxInputChars: "big" },
        ],
      }),
    );
    const by = Object.fromEntries(cfg.providers.map((p) => [p.id, p]));
    expect(by.lo.maxInputChars).toBe(MIN_INPUT_CHARS);
    expect(by.hi.maxInputChars).toBe(MAX_INPUT_CHARS);
    expect(by.ok.maxInputChars).toBe(12346);
    expect(by.ok.baseUrl).toBe("https://x.test/v1");
    expect(by.ok.model).toBe("m");
    expect(by.ok.adapter).toBe("anthropic");
    expect(by.nan.maxInputChars).toBe(8000);
    expect(by.lo.rememberKey).toBe(true);
  });
});

describe("translate targets", () => {
  it("keeps known, distinct codes, at most two; round-trips", () => {
    const raw = { providers: [prov()], translateTargets: ["ko", "xx", "ko", 5, "en", "de"] };
    expect(parseAiConfig(JSON.stringify(raw)).translateTargets).toEqual(["ko", "en"]);
    expect(parseAiConfig(JSON.stringify({ providers: [prov()] })).translateTargets).toEqual([]);
    expect(parseAiConfig(JSON.stringify({ providers: [prov()], translateTargets: "ko" })).translateTargets).toEqual([]);
    const cfg = parseAiConfig(JSON.stringify(raw));
    expect(parseAiConfig(serializeAiConfig(cfg)).translateTargets).toEqual(["ko", "en"]);
  });
});

describe("serializeAiConfig", () => {
  const cfg: AiConfig = {
    providers: [prov({ id: "a" }), prov({ id: "b", rememberKey: false })],
    defaultId: "a",
    quickAccess: { contextMenu: true, selection: false },
    tasks: {},
    translateTargets: ["ko"],
    explore: false,
    harness: emptyHarness(),
  };
  it("keeps keys only of providers that are remembered", () => {
    const out = JSON.parse(serializeAiConfig(cfg));
    expect(out.providers[0].apiKey).toBe("sk-secret-123456");
    expect(out.providers[1].apiKey).toBe("");
    expect(out.defaultId).toBe("a");
    expect(out.quickAccess).toEqual({ contextMenu: true, selection: false });
  });
  it("stores a null default as null", () => {
    expect(JSON.parse(serializeAiConfig({ ...cfg, defaultId: null })).defaultId).toBeNull();
    expect(parseAiConfig(serializeAiConfig({ ...cfg, defaultId: null })).defaultId).toBeNull();
  });
  it("drops every key when they live elsewhere", () => {
    const out = JSON.parse(serializeAiConfig(cfg, true));
    expect(out.providers.every((p: AiProvider) => p.apiKey === "")).toBe(true);
  });
  it("round-trips through parseAiConfig", () => {
    const c: AiConfig = {
      providers: [prov()],
      defaultId: "p1",
      quickAccess: { contextMenu: true, selection: true },
      tasks: { polish: { use: "p1", model: "small-model" }, check: { use: "ask", model: "" } },
      translateTargets: ["ko", "en"],
      explore: true,
      harness: emptyHarness(),
    };
    expect(parseAiConfig(serializeAiConfig(c))).toEqual(c);
  });
  it("document exploration is off unless stored as true", () => {
    expect(parseAiConfig(JSON.stringify({ providers: [prov()] })).explore).toBe(false);
    expect(parseAiConfig(JSON.stringify({ providers: [prov()], explore: "yes" })).explore).toBe(false);
    expect(parseAiConfig(JSON.stringify({ providers: [prov()], explore: true })).explore).toBe(true);
  });
  it("per-task settings: unknown providers fall back to the default, models only with a provider", () => {
    const raw = {
      providers: [prov()],
      defaultId: "p1",
      tasks: { polish: { use: "gone", model: "x" }, ask: { use: "ask", model: "y" }, draft: { use: "p1", model: " m2 " }, bogus: { use: "p1" } },
    };
    expect(parseAiConfig(JSON.stringify(raw)).tasks).toEqual({ ask: { use: "ask", model: "" }, draft: { use: "p1", model: "m2" } });
    expect(parseAiConfig(JSON.stringify({ providers: [prov()] })).tasks).toEqual({});
  });
});

describe("base URL helpers", () => {
  it("validates http(s) addresses", () => {
    expect(isValidBaseUrl("https://api.openai.com/v1")).toBe(true);
    expect(isValidBaseUrl(" http://localhost:11434/v1/ ")).toBe(true);
    expect(isValidBaseUrl("")).toBe(false);
    expect(isValidBaseUrl("localhost:11434")).toBe(false);
    expect(isValidBaseUrl("ftp://example.com")).toBe(false);
    expect(isValidBaseUrl("not a url")).toBe(false);
  });
  it("detects loopback hosts", () => {
    expect(isLoopbackUrl("http://localhost:8080/v1")).toBe(true);
    expect(isLoopbackUrl("http://127.0.0.1:1234")).toBe(true);
    expect(isLoopbackUrl("http://[::1]:1234/v1")).toBe(false); // not reachable: CSP lists localhost and 127.0.0.1 only
    expect(isLoopbackUrl("http://192.168.0.5:11434/v1")).toBe(false);
    expect(isLoopbackUrl("https://example.com")).toBe(false);
    expect(isLoopbackUrl("garbage")).toBe(false);
  });
  it("normalizes by trimming and dropping trailing slashes", () => {
    expect(normalizeBaseUrl("  https://a.test/v1//  ")).toBe("https://a.test/v1");
    expect(normalizeBaseUrl("https://a.test")).toBe("https://a.test");
  });
});

describe("maskKey and redactSecrets", () => {
  it("masks keys for display", () => {
    expect(maskKey("")).toBe("");
    expect(maskKey("   ")).toBe("");
    expect(maskKey("short")).toBe("…rt");
    expect(maskKey("sk-ant-abcdefghijklmnop")).toBe("sk-ant…mnop");
    expect(maskKey("sk-ant-abcdefghijklmnop")).not.toContain("abcdefgh");
  });
  it("redacts secrets from messages, ignoring very short ones", () => {
    expect(redactSecrets("bad key sk-secret-123456 and sk-secret-123456", ["sk-secret-123456"])).toBe("bad key *** and ***");
    expect(redactSecrets("abc", ["abc", ""])).toBe("abc");
    expect(redactSecrets("nothing here", ["sk-secret-123456"])).toBe("nothing here");
  });
});
