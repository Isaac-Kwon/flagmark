import { beforeEach, describe, expect, it, vi } from "vitest";

function stubStorage(initial: Record<string, string> = {}, opts: { failAbove?: number } = {}) {
  const m = new Map(Object.entries(initial));
  const st = {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => {
      if (opts.failAbove !== undefined && v.length > opts.failAbove) throw new Error("quota");
      m.set(k, v);
    },
    removeItem: (k: string) => void m.delete(k),
  };
  (globalThis as { localStorage?: unknown }).localStorage = st;
  return m;
}

async function fresh() {
  vi.resetModules();
  return await import("../src/debug/log");
}

beforeEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
  vi.useRealTimers();
});

describe("redact", () => {
  it("masks provider keys and bearer tokens", async () => {
    const { redact } = await fresh();
    expect(redact("key sk-ant-api03-abcdefghijklmnop end")).toBe("key sk-ant-*** end");
    expect(redact("sk-abcdefghijklmnopqrstuvwx")).toBe("sk-***");
    expect(redact("Authorization: Bearer abc.def-ghi123456")).toContain("Bearer ***");
  });
  it("masks key fields in JSON and query strings", async () => {
    const { redact } = await fresh();
    expect(redact('{"apiKey":"hunter2","x":1}')).toBe('{"apiKey":"***","x":1}');
    expect(redact('{"x-api-key": "abc"}')).toBe('{"x-api-key": "***"}');
    expect(redact("https://h/v1?api_key=abc123&a=b")).toBe("https://h/v1?api_key=***&a=b");
    expect(redact("token=" + "a".repeat(40))).toBe("token=***");
  });
  it("leaves ordinary text alone", async () => {
    const { redact } = await fresh();
    const s = "Loaded page 3 of 10, key=short, sk-learn is fine, token=abc";
    expect(redact(s)).toBe(s);
  });
});

describe("formatLog", () => {
  it("formats one line per entry with indented continuation", async () => {
    const { formatLog } = await fresh();
    const t = Date.UTC(2026, 11, 2, 10, 0, 0);
    const out = formatLog([
      { t, level: "warn", src: "console", win: "main", msg: "a\nb" },
      { t, level: "error", src: "app", win: "pdf", msg: "c" },
    ]);
    expect(out).toBe("2026-12-02T10:00:00.000Z WARN  [main] console: a\n  b\n2026-12-02T10:00:00.000Z ERROR [pdf] app: c\n");
    expect(formatLog([])).toBe("");
  });
});

describe("capture", () => {
  it("wraps console, still calls the original, redacts and formats args", async () => {
    const calls: unknown[][] = [];
    const orig = globalThis.console;
    const nop = (..._a: unknown[]) => {};
    const fake = { debug: nop, log: (...a: unknown[]) => void calls.push(a), info: nop, warn: nop, error: nop };
    (globalThis as { console: unknown }).console = fake;
    try {
      const m = await fresh();
      m.installLogCapture();
      m.installLogCapture(); // idempotent
      const wrapped = fake.log;
      m.installLogCapture();
      expect(fake.log).toBe(wrapped);
      const cyc: Record<string, unknown> = { a: 1, big: 5n };
      cyc.self = cyc;
      fake.log("hi", cyc, "sk-ant-secretsecretsecret");
      fake.error(new Error("boom"));
      expect(calls).toHaveLength(1);
      const e = m.logEntries();
      expect(e).toHaveLength(2);
      expect(e[0]).toMatchObject({ level: "info", src: "console" });
      expect(e[0].msg).toContain("[Circular]");
      expect(e[0].msg).toContain("5n");
      expect(e[0].msg).not.toContain("secretsecret");
      expect(e[1]).toMatchObject({ level: "error" });
      expect(e[1].msg.startsWith("Error: boom")).toBe(true);
      expect(m.logCounts()).toEqual({ total: 2, error: 1, warn: 0 });
    } finally {
      (globalThis as { console: unknown }).console = orig;
    }
  });
  it("does not recurse when logging triggers console", async () => {
    const orig = globalThis.console;
    const nop = (..._a: unknown[]) => {};
    const fake = { debug: nop, log: nop, info: nop, warn: nop, error: nop };
    (globalThis as { console: unknown }).console = fake;
    try {
      const m = await fresh();
      const origLog = fake.log;
      fake.log = () => fake.log("again"); // would loop if unguarded
      m.installLogCapture();
      expect(origLog).toBeDefined();
      // Simulate a subscriber that logs when the log changes.
      m.logVersion.subscribe(() => fake.warn("from subscriber"));
      m.logEvent("info", "app", "x");
      expect(m.logEntries().filter((e) => e.msg === "x")).toHaveLength(1);
    } finally {
      (globalThis as { console: unknown }).console = orig;
    }
  });
  it("truncates long messages", async () => {
    const m = await fresh();
    m.logEvent("info", "app", "x".repeat(10000));
    expect(m.logEntries()[0].msg.length).toBeLessThanOrEqual(4001);
  });
  it("summarizes binary data and gives up on huge objects", async () => {
    const orig = globalThis.console;
    const nop = (..._a: unknown[]) => {};
    const fake = { debug: nop, log: nop, info: nop, warn: nop, error: nop };
    (globalThis as { console: unknown }).console = fake;
    try {
      const m = await fresh();
      m.installLogCapture();
      fake.log({ bytes: new Uint8Array(5_000_000), buf: new ArrayBuffer(8) });
      fake.log({ rows: Array.from({ length: 100_000 }, (_, i) => ({ i })) });
      const [a, b] = m.logEntries();
      expect(a.msg).toContain("[Uint8Array 5000000 bytes]");
      expect(a.msg).toContain("[ArrayBuffer 8 bytes]");
      expect(b.msg).toBe("[object Object]");
    } finally {
      (globalThis as { console: unknown }).console = orig;
    }
  });
});

describe("persistence", () => {
  it("merges with other windows, sorts by time and trims to 1000", async () => {
    const other = Array.from({ length: 1200 }, (_, i) => ({ t: 1000 + i, level: "info", src: "app", win: "pdf", msg: `o${i}` }));
    const store = stubStorage({ "pdf-reviewer:debug-log": JSON.stringify(other) });
    const m = await fresh();
    m.logEvent("warn", "app", "mine");
    expect(m.logEntries().at(-1)!.msg).toBe("mine"); // pending visible before flush
    m.flushLog();
    const saved = JSON.parse(store.get("pdf-reviewer:debug-log")!);
    expect(saved).toHaveLength(1000);
    expect(saved.at(-1).msg).toBe("mine");
    expect(saved[0].msg).toBe("o201");
    expect(m.logEntries()).toHaveLength(1000);
  });
  it("flushes on a debounce timer", async () => {
    vi.useFakeTimers();
    const store = stubStorage();
    const m = await fresh();
    m.logEvent("info", "app", "a");
    expect(store.has("pdf-reviewer:debug-log")).toBe(false);
    vi.advanceTimersByTime(1100);
    expect(JSON.parse(store.get("pdf-reviewer:debug-log")!)).toHaveLength(1);
  });
  it("survives corrupt storage and quota errors", async () => {
    const store = stubStorage({ "pdf-reviewer:debug-log": "not json" });
    const m = await fresh();
    m.logEvent("info", "app", "a");
    expect(() => m.flushLog()).not.toThrow();
    expect(JSON.parse(store.get("pdf-reviewer:debug-log")!)).toHaveLength(1);
    stubStorage({}, { failAbove: 50 });
    for (let i = 0; i < 6; i++) m.logEvent("info", "app", "entry " + i);
    expect(() => m.flushLog()).not.toThrow();
  });
  it("clearLog empties everything", async () => {
    const store = stubStorage();
    const m = await fresh();
    m.logEvent("info", "app", "a");
    m.flushLog();
    m.clearLog();
    expect(m.logEntries()).toEqual([]);
    expect(store.has("pdf-reviewer:debug-log")).toBe(false);
  });
});
