// Unit tests of the AI bridge's pure parts (aiCore.ts): URL scoping, header handling, id validation, registry.
import { describe, expect, it } from "vitest";
import { ProviderRegistry, buildHeaders, normalizeBaseUrl, sanitizeMessage, urlInScope, validProviderId, type Crypto, type ProviderRecord } from "../src/aiCore";
import { AI_KEY_PLACEHOLDER } from "../src/shellApi";

const fakeCrypto = (available = true): Crypto => ({
  available: () => available,
  encrypt: (s) => Buffer.from(`enc:${s}`).toString("base64"),
  decrypt: (b) => Buffer.from(b, "base64").toString().replace(/^enc:/, ""),
});

describe("urlInScope", () => {
  it("accepts urls below the base and rejects look-alike hosts", () => {
    expect(urlInScope("https://api.anthropic.com", "https://api.anthropic.com/v1/messages")).toBe(true);
    expect(urlInScope("https://api.anthropic.com", "https://api.anthropic.com")).toBe(true);
    expect(urlInScope("https://api.anthropic.com", "https://api.anthropic.com?x=1")).toBe(true);
    expect(urlInScope("https://api.anthropic.com", "https://api.anthropic.com.evil.com/v1/messages")).toBe(false);
    expect(urlInScope("https://api.anthropic.com", "https://api.anthropic.com@evil.com/v1")).toBe(false);
    expect(urlInScope("https://api.anthropic.com", "http://api.anthropic.com/v1")).toBe(false);
    expect(urlInScope("http://localhost:11434/v1", "http://localhost:11434/v1/models")).toBe(true);
    expect(urlInScope("http://localhost:11434/v1", "http://localhost:11434/v10/models")).toBe(false);
    expect(urlInScope("http://localhost:11434/v1", "http://localhost:11434/v1/../admin")).toBe(false);
    expect(urlInScope("https://a.com", "file:///etc/passwd")).toBe(false);
    expect(urlInScope("https://a.com", "not a url")).toBe(false);
  });
});

describe("normalizeBaseUrl / validProviderId", () => {
  it("normalizes http(s) urls and rejects others", () => {
    expect(normalizeBaseUrl("https://api.openai.com/v1/")).toBe("https://api.openai.com/v1");
    expect(normalizeBaseUrl("ftp://x")).toBeNull();
    expect(normalizeBaseUrl("https://u:p@x.com")).toBeNull();
    expect(normalizeBaseUrl(5)).toBeNull();
  });
  it("validates ids", () => {
    expect(validProviderId("claude-1_a")).toBe(true);
    for (const bad of ["", "a b", "a/b", "x".repeat(65), 3, null]) expect(validProviderId(bad)).toBe(false);
  });
});

describe("buildHeaders", () => {
  it("substitutes every placeholder and drops forbidden headers", () => {
    const r = buildHeaders({ "x-api-key": AI_KEY_PLACEHOLDER, Authorization: `Bearer ${AI_KEY_PLACEHOLDER}`, Host: "evil", Cookie: "a=b", Origin: "x", "Content-Length": "9", Connection: "close", "content-type": "application/json" }, "SECRET");
    expect(r).toEqual({ ok: true, headers: { "x-api-key": "SECRET", Authorization: "Bearer SECRET", "content-type": "application/json" } });
  });
  it("errors when the placeholder is used without a key, but not otherwise", () => {
    expect(buildHeaders({ a: AI_KEY_PLACEHOLDER }, undefined)).toEqual({ ok: false, error: "no key stored" });
    expect(buildHeaders({ a: "b" }, undefined)).toEqual({ ok: true, headers: { a: "b" } });
  });
  it("skips non-string values and bad names", () => {
    expect(buildHeaders({ a: 1, "b c": "x", d: "e" }, "k")).toEqual({ ok: true, headers: { d: "e" } });
  });
});

describe("sanitizeMessage", () => {
  it("hides the key", () => expect(sanitizeMessage("bad SECRET here SECRET", "SECRET")).toBe("bad *** here ***"));
});

describe("ProviderRegistry", () => {
  const make = (c = fakeCrypto(), initial: ProviderRecord[] = []) => {
    const saved: ProviderRecord[][] = [];
    return { r: new ProviderRegistry(c, (x) => saved.push(x), initial), saved };
  };

  it("stores an encrypted key, never plaintext", () => {
    const { r, saved } = make();
    expect(r.save({ id: "claude", baseUrl: "https://api.anthropic.com/", key: "SECRET" })).toEqual({ ok: true, hasKey: true, persisted: true });
    expect(JSON.stringify(saved)).not.toContain("SECRET");
    expect(r.key("claude")).toBe("SECRET");
    expect(r.baseUrl("claude")).toBe("https://api.anthropic.com");
    expect(r.keyed()).toEqual(["claude"]);
  });
  it("undefined keeps, null forgets", () => {
    const { r } = make();
    r.save({ id: "p", baseUrl: "http://localhost:11434/v1", key: "K" });
    expect(r.save({ id: "p", baseUrl: "http://localhost:11434/v1" })).toEqual({ ok: true, hasKey: true, persisted: true });
    expect(r.save({ id: "p", baseUrl: "http://localhost:11434/v1", key: null })).toEqual({ ok: true, hasKey: false, persisted: true });
    expect(r.key("p")).toBeUndefined();
    expect(r.keyed()).toEqual([]);
  });
  it("keeps the key in memory only without encryption", () => {
    const { r, saved } = make(fakeCrypto(false));
    expect(r.save({ id: "p", baseUrl: "https://x.com", key: "MEM" })).toEqual({ ok: true, hasKey: true, persisted: false });
    expect(JSON.stringify(saved)).not.toContain("MEM");
    expect(r.key("p")).toBe("MEM");
  });
  it("reloads persisted records and removes providers", () => {
    const a = make();
    a.r.save({ id: "p", baseUrl: "https://x.com", key: "K" });
    const b = make(fakeCrypto(), a.saved.at(-1));
    expect(b.r.key("p")).toBe("K");
    b.r.remove("p");
    expect(b.r.baseUrl("p")).toBeNull();
    expect(b.saved.at(-1)).toEqual([]);
  });
  it("rejects bad input", () => {
    const { r } = make();
    expect(r.save({ id: "a b", baseUrl: "https://x.com" }).ok).toBe(false);
    expect(r.save({ id: "a", baseUrl: "javascript:1" }).ok).toBe(false);
    expect(r.save({ id: "a", baseUrl: "https://x.com", key: 5 }).ok).toBe(false);
  });
});
