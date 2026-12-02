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

const CFG = "pdf-reviewer:debug-log-config";
const REC = JSON.stringify({ recording: true, level: "debug", since: 1 });

/** Start recording and drop the start marker so tests see only their own entries. */
function on(m: Awaited<ReturnType<typeof fresh>>, level: "error" | "warn" | "info" | "debug" = "debug") {
  m.startLogRecording(level);
  m.clearLog();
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
      on(m);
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
      on(m);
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
    on(m);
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
      on(m);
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
  it("merges with other windows, sorts by time and trims to MAX_PERSISTED", async () => {
    const other = Array.from({ length: 5200 }, (_, i) => ({ t: 1000 + i, level: "info", src: "app", win: "pdf", msg: `o${i}` }));
    const store = stubStorage({ "pdf-reviewer:debug-log": JSON.stringify(other), [CFG]: REC });
    const m = await fresh();
    m.logEvent("warn", "app", "mine");
    expect(m.logEntries().at(-1)!.msg).toBe("mine"); // pending visible before flush
    m.flushLog();
    const saved = JSON.parse(store.get("pdf-reviewer:debug-log")!);
    expect(saved).toHaveLength(m.MAX_PERSISTED);
    expect(saved.at(-1).msg).toBe("mine");
    expect(saved[0].msg).toBe("o201");
    expect(m.logEntries()).toHaveLength(m.MAX_PERSISTED);
  });
  it("flushes on a debounce timer", async () => {
    vi.useFakeTimers();
    const store = stubStorage({ [CFG]: REC });
    const m = await fresh();
    m.logEvent("info", "app", "a");
    expect(store.has("pdf-reviewer:debug-log")).toBe(false);
    vi.advanceTimersByTime(2100);
    expect(JSON.parse(store.get("pdf-reviewer:debug-log")!)).toHaveLength(1);
  });
  it("survives corrupt storage and quota errors", async () => {
    const store = stubStorage({ "pdf-reviewer:debug-log": "not json", [CFG]: REC });
    const m = await fresh();
    m.logEvent("info", "app", "a");
    expect(() => m.flushLog()).not.toThrow();
    expect(JSON.parse(store.get("pdf-reviewer:debug-log")!)).toHaveLength(1);
    stubStorage({}, { failAbove: 50 });
    for (let i = 0; i < 6; i++) m.logEvent("info", "app", "entry " + i);
    expect(() => m.flushLog()).not.toThrow();
  });
  it("clearLog empties everything", async () => {
    const store = stubStorage({ [CFG]: REC });
    const m = await fresh();
    m.logEvent("info", "app", "a");
    m.flushLog();
    m.clearLog();
    expect(m.logEntries()).toEqual([]);
    expect(store.has("pdf-reviewer:debug-log")).toBe(false);
  });
});

describe("recording config", () => {
  it("is off by default and records nothing without formatting", async () => {
    const orig = globalThis.console;
    const nop = (..._a: unknown[]) => {};
    const calls: unknown[][] = [];
    const fake = { debug: nop, log: (...a: unknown[]) => void calls.push(a), info: nop, warn: nop, error: nop };
    (globalThis as { console: unknown }).console = fake;
    try {
      const m = await fresh();
      expect(m.logConfig.value).toEqual({ recording: false, level: "info", since: null });
      m.installLogCapture();
      let touched = 0;
      const spy = {
        toJSON() {
          touched++;
          return 1;
        },
        get boom(): string {
          touched++;
          throw new Error("formatted");
        },
      };
      const err = { get stack() { touched++; return "s"; }, name: "E", message: "m" };
      fake.log(spy, err);
      fake.error(spy);
      m.logEvent("error", "app", "nope");
      expect(calls).toHaveLength(1); // original still called
      expect(touched).toBe(0);
      expect(m.logEntries()).toEqual([]);
    } finally {
      (globalThis as { console: unknown }).console = orig;
    }
  });
  it("filters by threshold for each level", async () => {
    const expected = {
      error: ["error"],
      warn: ["error", "warn"],
      info: ["error", "warn", "info"],
      debug: ["error", "warn", "info", "debug"],
    } as const;
    for (const th of m_levels()) {
      const m = await fresh();
      on(m, th);
      for (const l of ["debug", "info", "warn", "error"] as const) m.logEvent(l, "app", l);
      expect(m.logEntries().map((e) => e.msg).sort()).toEqual([...expected[th]].sort());
      expect(m.levelEnabled("error")).toBe(true);
      expect(m.levelEnabled("debug")).toBe(th === "debug");
    }
  });
  it("writes markers on start, level change and stop, bypassing the gate", async () => {
    const store = stubStorage();
    const m = await fresh();
    m.startLogRecording("error");
    m.setLogLevel("debug");
    m.stopLogRecording();
    expect(m.logConfig.value).toEqual({ recording: false, level: "debug", since: null });
    expect(m.logEntries().map((e) => [e.src, e.level, e.msg])).toEqual([
      ["app", "info", "log recording started (level: error)"],
      ["app", "info", "log level: debug"],
      ["app", "info", "log recording stopped"],
    ]);
    // Stopping flushed and kept the entries.
    expect(JSON.parse(store.get("pdf-reviewer:debug-log")!)).toHaveLength(3);
    m.logEvent("error", "app", "after stop");
    expect(m.logEntries()).toHaveLength(3);
  });
  it("persists config and falls back to defaults on invalid stored config", async () => {
    const store = stubStorage();
    const m = await fresh();
    m.startLogRecording("warn");
    const saved = JSON.parse(store.get(CFG)!);
    expect(saved).toMatchObject({ recording: true, level: "warn" });
    expect(typeof saved.since).toBe("number");
    const m2 = await fresh(); // "reload"
    expect(m2.logConfig.value).toEqual(saved);
    expect(m2.levelEnabled("warn")).toBe(true);
    expect(m2.levelEnabled("info")).toBe(false);
    for (const bad of ["not json", '{"recording":true,"level":"loud"}', "null", "[]"]) {
      stubStorage({ [CFG]: bad });
      const m3 = await fresh();
      expect(m3.logConfig.value.level).toBe("info");
      expect(m3.logConfig.value.recording).toBe(bad.includes('"recording":true'));
    }
    stubStorage({ [CFG]: "not json" });
    expect((await fresh()).logConfig.value).toEqual({ recording: false, level: "info", since: null });
  });
  it("follows config changes made in another window via storage events", async () => {
    stubStorage();
    const handlers: Record<string, (ev: unknown) => void> = {};
    (globalThis as { window?: unknown }).window = { addEventListener: (n: string, h: (ev: unknown) => void) => void (handlers[n] = h) };
    try {
      const m = await fresh();
      const v = m.logVersion.value;
      handlers.storage({ key: "other", newValue: REC });
      expect(m.logConfig.value.recording).toBe(false);
      handlers.storage({ key: CFG, newValue: JSON.stringify({ recording: true, level: "warn", since: 5 }) });
      expect(m.logConfig.value).toEqual({ recording: true, level: "warn", since: 5 });
      expect(m.logVersion.value).toBeGreaterThan(v);
      handlers.storage({ key: CFG, newValue: null });
      expect(m.logConfig.value.recording).toBe(false);
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
  });
});

function m_levels() {
  return ["error", "warn", "info", "debug"] as const;
}

describe("effects", () => {
  it("logging inside an effect does not subscribe it to the log (no feedback loop)", async () => {
    stubStorage({ [CFG]: REC });
    const m = await fresh();
    const { effect, signal } = await import("@preact/signals");
    const page = signal(1);
    let runs = 0;
    const stop = effect(() => {
      runs++;
      if (m.levelEnabled("debug")) m.logEvent("debug", "app", `page ${page.value}`);
    });
    expect(runs).toBe(1);
    m.logEvent("info", "app", "unrelated entry");
    m.setLogLevel("warn");
    m.setLogLevel("debug");
    expect(runs).toBe(1);
    page.value = 2;
    expect(runs).toBe(2);
    expect(m.logEntries().filter((e) => e.msg.startsWith("page "))).toHaveLength(2);
    stop();
  });
  it("starting at the debug level still runs info effects (environment snapshot)", async () => {
    stubStorage();
    const m = await fresh();
    const { effect, signal } = await import("@preact/signals");
    const page = signal(5);
    // Like debug/appTrace.ts and PdfPane's zoom log: a debug-level trace inside an effect.
    const stopTrace = effect(() => {
      const p = page.value;
      if (m.levelEnabled("debug")) m.logEvent("debug", "app", `page ${p}`);
    });
    // Like debug/snapshot.ts: an info entry when recording starts.
    let was = false;
    const stopSnap = effect(() => {
      const rec = m.logConfig.value.recording;
      if (rec && !was) m.logEvent("info", "env", "recording started: environment");
      was = rec;
    });
    m.startLogRecording("debug");
    const msgs = m.logEntries().map((e) => `${e.level} ${e.msg}`);
    expect(msgs).toContain("info log recording started (level: debug)");
    expect(msgs).toContain("info recording started: environment");
    expect(msgs.filter((x) => x === "debug page 5").length).toBeLessThanOrEqual(1);
    stopTrace();
    stopSnap();
  });
});
