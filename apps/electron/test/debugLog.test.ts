// Main-process debug log: ring buffer, file rotation, tail loading, redaction, console capture, opt-in recording.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  flushShellLog,
  installShellLogCapture,
  redactSecrets,
  resetShellLogForTests,
  setShellLogConfig,
  shellLog,
  shellLogConfig,
  shellLogEntries,
  type ShellLogLevel,
} from "../src/debugLog";

let dir: string;
beforeEach(() => {
  resetShellLogForTests();
  dir = mkdtempSync(join(tmpdir(), "pdfr-log-"));
});
afterEach(async () => {
  // Let queued writes finish first: on Windows, removing the folder under an open write fails (ENOTEMPTY).
  await flushShellLog();
  resetShellLogForTests();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
});

/** Recording on, as a previous session left it: config.json is read by the install. */
async function startRecording(level: ShellLogLevel = "debug"): Promise<void> {
  writeFileSync(join(dir, "config.json"), JSON.stringify({ recording: true, level }));
  await installShellLogCapture(dir);
}

const pairs = () => shellLogEntries().map((x) => [x.level, x.msg]);

describe("shell debug log", () => {
  it("keeps the newest 2000 entries, oldest first", async () => {
    await startRecording();
    for (let i = 0; i < 2100; i++) shellLog("info", `m${i}`);
    const e = shellLogEntries();
    expect(e).toHaveLength(2000);
    expect(e[0].msg).toBe("m100");
    expect(e[1999].msg).toBe("m2099");
  });

  it("redacts keys and tokens", async () => {
    expect(redactSecrets("key sk-ant-abcdef123456 here")).not.toContain("abcdef123456");
    expect(redactSecrets("Authorization: Bearer abc.def-1234567890")).not.toContain("1234567890");
    expect(redactSecrets('{"x-api-key":"SECRETVALUE99"}')).not.toContain("SECRETVALUE99");
    expect(redactSecrets("https://x.test/v1?key=SECRETVALUE99&a=1")).toBe("https://x.test/v1?key=[redacted]&a=1");
    await startRecording();
    shellLog("error", "failed with sk-proj-ZZZZZZZZZZZZ");
    expect(shellLogEntries()[0].msg).not.toContain("ZZZZZZZZZZZZ");
  });

  it("captures console calls (originals still run) and writes shell.log", async () => {
    await startRecording();
    await installShellLogCapture(dir); // idempotent
    console.warn("hello %s", "world");
    console.error("boom");
    await flushShellLog();
    const e = shellLogEntries();
    expect(e.map((x) => [x.level, x.msg])).toEqual([
      ["warn", "hello world"],
      ["error", "boom"],
    ]);
    const lines = readFileSync(join(dir, "shell.log"), "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]).msg).toBe("hello world");
  });

  it("does not recurse when formatting triggers console again", async () => {
    await startRecording();
    // util.format calls toString() inside the capture; its own console.log must not be captured again.
    const evil = { toString: () => (console.log("nested"), "evil") };
    expect(() => console.error("%s", evil)).not.toThrow();
    const msgs = shellLogEntries().map((x) => x.msg);
    expect(msgs).toContain("evil");
    expect(msgs).not.toContain("nested");
  });

  it("rotates to shell.old.log above 1 MB", async () => {
    await startRecording();
    const big = "x".repeat(7000);
    for (let i = 0; i < 160; i++) shellLog("info", `${i} ${big}`);
    await flushShellLog();
    expect(existsSync(join(dir, "shell.old.log"))).toBe(true);
    expect(readFileSync(join(dir, "shell.log")).length).toBeLessThanOrEqual(1024 * 1024);
    expect(readFileSync(join(dir, "shell.log"), "utf8")).toContain("159 ");
  });

  it("loads the tail of the previous run, skipping torn lines", async () => {
    const lines: string[] = [];
    for (let i = 0; i < 700; i++) lines.push(JSON.stringify({ t: i, level: "info", msg: `old${i}` }));
    writeFileSync(join(dir, "shell.log"), `${lines.join("\n")}\n{"t":1,"lev`);
    await startRecording();
    const e = shellLogEntries();
    expect(e).toHaveLength(500);
    expect(e[0].msg).toBe("old200");
    expect(e[499].msg).toBe("old699");
    shellLog("info", "new");
    expect(shellLogEntries().at(-1)?.msg).toBe("new");
  });

  it("is off by default: nothing reaches the buffer or shell.log, the console still runs", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await installShellLogCapture(dir);
    console.warn("quiet");
    shellLog("error", "also quiet");
    await flushShellLog();
    expect(warn).toHaveBeenCalledWith("quiet");
    expect(shellLogEntries()).toEqual([]);
    expect(existsSync(join(dir, "shell.log"))).toBe(false);
    expect(shellLogConfig()).toEqual({ recording: false, level: "info" });
  });

  it("keeps only entries at or above the chosen level", async () => {
    await startRecording("warn");
    shellLog("debug", "d");
    shellLog("info", "i");
    shellLog("warn", "w");
    shellLog("error", "e");
    expect(pairs()).toEqual([
      ["warn", "w"],
      ["error", "e"],
    ]);
  });

  it("persists the setting to config.json and reads it back on install", async () => {
    await installShellLogCapture(dir);
    setShellLogConfig({ recording: true, level: "warn" });
    await flushShellLog();
    expect(JSON.parse(readFileSync(join(dir, "config.json"), "utf8"))).toEqual({ recording: true, level: "warn" });
    resetShellLogForTests();
    await installShellLogCapture(dir);
    expect(shellLogConfig()).toEqual({ recording: true, level: "warn" });
  });

  it("falls back to defaults for an invalid config.json", async () => {
    writeFileSync(join(dir, "config.json"), "{not json");
    await installShellLogCapture(dir);
    expect(shellLogConfig()).toEqual({ recording: false, level: "info" });
    resetShellLogForTests();
    writeFileSync(join(dir, "config.json"), JSON.stringify({ recording: true, level: "loud" }));
    await installShellLogCapture(dir);
    expect(shellLogConfig()).toEqual({ recording: true, level: "info" });
  });

  it("writes markers on start, level change and stop, only when something changed", () => {
    setShellLogConfig({ recording: true, level: "error" });
    expect(pairs()).toEqual([["info", "log recording started (level: error)"]]);
    setShellLogConfig({ recording: true, level: "error" }); // unchanged: no marker
    expect(pairs()).toHaveLength(1);
    setShellLogConfig({ recording: true, level: "warn" });
    shellLog("warn", "kept");
    shellLog("info", "dropped");
    setShellLogConfig({ recording: false, level: "warn" });
    shellLog("error", "after stop");
    setShellLogConfig({ recording: false, level: "debug" }); // off and only the level changed: no marker
    expect(pairs()).toEqual([
      ["info", "log recording started (level: error)"],
      ["info", "log level: warn"],
      ["warn", "kept"],
      ["info", "log recording stopped"],
    ]);
  });

  it("a setting the page sends during start-up wins over config.json and is saved", async () => {
    writeFileSync(join(dir, "config.json"), JSON.stringify({ recording: false, level: "info" }));
    const install = installShellLogCapture(dir); // still reading config.json
    setShellLogConfig({ recording: true, level: "warn" });
    await install;
    await flushShellLog();
    expect(shellLogConfig()).toEqual({ recording: true, level: "warn" });
    expect(JSON.parse(readFileSync(join(dir, "config.json"), "utf8"))).toEqual({ recording: true, level: "warn" });
  });
});
