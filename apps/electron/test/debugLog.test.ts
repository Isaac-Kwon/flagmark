// Main-process debug log: ring buffer, file rotation, tail loading, redaction, console capture.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { flushShellLog, installShellLogCapture, redactSecrets, resetShellLogForTests, shellLog, shellLogEntries } from "../src/debugLog";

let dir: string;
beforeEach(() => {
  resetShellLogForTests();
  dir = mkdtempSync(join(tmpdir(), "pdfr-log-"));
});
afterEach(() => {
  resetShellLogForTests();
  rmSync(dir, { recursive: true, force: true });
});

describe("shell debug log", () => {
  it("keeps the newest 2000 entries, oldest first", () => {
    for (let i = 0; i < 2100; i++) shellLog("info", `m${i}`);
    const e = shellLogEntries();
    expect(e).toHaveLength(2000);
    expect(e[0].msg).toBe("m100");
    expect(e[1999].msg).toBe("m2099");
  });

  it("redacts keys and tokens", () => {
    expect(redactSecrets("key sk-ant-abcdef123456 here")).not.toContain("abcdef123456");
    expect(redactSecrets("Authorization: Bearer abc.def-1234567890")).not.toContain("1234567890");
    expect(redactSecrets('{"x-api-key":"SECRETVALUE99"}')).not.toContain("SECRETVALUE99");
    expect(redactSecrets("https://x.test/v1?key=SECRETVALUE99&a=1")).toBe("https://x.test/v1?key=[redacted]&a=1");
    shellLog("error", "failed with sk-proj-ZZZZZZZZZZZZ");
    expect(shellLogEntries()[0].msg).not.toContain("ZZZZZZZZZZZZ");
  });

  it("captures console calls (originals still run) and writes shell.log", async () => {
    await installShellLogCapture(dir);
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
    await installShellLogCapture(dir);
    // util.format calls toString() inside the capture; its own console.log must not be captured again.
    const evil = { toString: () => (console.log("nested"), "evil") };
    expect(() => console.error("%s", evil)).not.toThrow();
    const msgs = shellLogEntries().map((x) => x.msg);
    expect(msgs).toContain("evil");
    expect(msgs).not.toContain("nested");
  });

  it("rotates to shell.old.log above 1 MB", async () => {
    await installShellLogCapture(dir);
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
    await installShellLogCapture(dir);
    const e = shellLogEntries();
    expect(e).toHaveLength(500);
    expect(e[0].msg).toBe("old200");
    expect(e[499].msg).toBe("old699");
    shellLog("info", "new");
    expect(shellLogEntries().at(-1)?.msg).toBe("new");
  });
});
