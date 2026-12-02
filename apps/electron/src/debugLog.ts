// Main-process debug log: an in-memory ring buffer plus <logDir>/shell.log (one JSON object per line), so a
// "Debug information" export can include what the shell did, also from the run before a crash.
// No Electron imports: unit-tested in plain Node. Logging never throws.
import { appendFile, mkdir, readFile, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { format } from "node:util";
import type { ShellLogEntry } from "./shellApi";

export type { ShellLogEntry };
type Level = ShellLogEntry["level"];

const MAX_ENTRIES = 2000;
const MAX_FILE_BYTES = 1024 * 1024;
const TAIL_LINES = 500;
const TAIL_BYTES = 512 * 1024;
const MAX_MSG = 8000;

let entries: ShellLogEntry[] = [];
let installed: { restore: () => void } | null = null;
let filePath: string | null = null;
let fileSize = 0;
let queue: Promise<void> = Promise.resolve();
let busy = false; // re-entrancy guard

/** Safety net: keys must never be logged in the first place, but strip anything that looks like one. */
export function redactSecrets(s: string): string {
  return s
    .replace(/\b(sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, "$1-[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]")
    .replace(/(x-api-key|api[-_]?key|authorization)(["']?\s*[:=]\s*["']?)(?!\[redacted\])[^\s"',;}]+/gi, "$1$2[redacted]")
    .replace(/([?&](?:key|api_key|apikey|access_token)=)[^&\s]+/gi, "$1[redacted]");
}

function push(e: ShellLogEntry): void {
  entries.push(e);
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
}

async function write(line: string): Promise<void> {
  if (!filePath) return;
  try {
    const bytes = Buffer.byteLength(line);
    if (fileSize + bytes > MAX_FILE_BYTES) {
      await rename(filePath, join(filePath, "..", "shell.old.log")).catch(() => {});
      fileSize = 0;
    }
    await appendFile(filePath, line);
    fileSize += bytes;
  } catch {
    /* logging must never break the app */
  }
}

/** Record one entry (buffer + file). */
export function shellLog(level: Level, msg: string): void {
  try {
    let text = redactSecrets(String(msg));
    if (text.length > MAX_MSG) text = `${text.slice(0, MAX_MSG)}... [truncated]`;
    const e: ShellLogEntry = { t: Date.now(), level, msg: text };
    push(e);
    if (filePath) {
      const line = `${JSON.stringify(e)}\n`;
      queue = queue.then(() => write(line)).catch(() => {});
    }
  } catch {
    /* ignore */
  }
}

/** Entries of this run (and the tail of the previous one), oldest first. */
export function shellLogEntries(): ShellLogEntry[] {
  return entries.slice();
}

/** Resolves when every queued file write has finished. */
export function flushShellLog(): Promise<void> {
  return queue;
}

function parseLines(text: string): ShellLogEntry[] {
  const out: ShellLogEntry[] = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      const o = JSON.parse(line) as Partial<ShellLogEntry>;
      if (typeof o.t === "number" && typeof o.msg === "string" && (o.level === "debug" || o.level === "info" || o.level === "warn" || o.level === "error"))
        out.push({ t: o.t, level: o.level, msg: o.msg });
    } catch {
      /* torn line (crash while writing) */
    }
  }
  return out;
}

async function loadTail(path: string): Promise<void> {
  try {
    fileSize = (await stat(path)).size;
    const buf = await readFile(path);
    const text = buf.subarray(Math.max(0, buf.length - TAIL_BYTES)).toString("utf8");
    const lines = text.split("\n");
    if (buf.length > TAIL_BYTES) lines.shift(); // first line may be cut
    const old = parseLines(lines.slice(-TAIL_LINES - 1).join("\n")).slice(-TAIL_LINES);
    entries = [...old, ...entries].slice(-MAX_ENTRIES); // entries logged during the load stay after the old ones
  } catch {
    /* no previous log */
  }
}

/**
 * Mirror console.log/info/warn/error/debug of the main process into the log (originals still run) and persist
 * to `<logDir>/shell.log`. Idempotent. Resolves once the previous run's tail is loaded.
 */
export async function installShellLogCapture(logDir: string): Promise<void> {
  if (installed) return;
  const originals: Partial<Record<keyof Console, (...a: unknown[]) => void>> = {};
  const levels: Record<string, Level> = { log: "info", info: "info", warn: "warn", error: "error", debug: "debug" };
  for (const [name, level] of Object.entries(levels)) {
    const key = name as "log";
    const orig = console[key].bind(console) as (...a: unknown[]) => void;
    originals[key] = console[key];
    console[key] = (...args: unknown[]) => {
      if (busy) return orig(...args);
      busy = true;
      try {
        orig(...args);
        shellLog(level, format(...args));
      } catch {
        /* ignore */
      } finally {
        busy = false;
      }
    };
  }
  installed = {
    restore: () => {
      for (const [name, fn] of Object.entries(originals)) (console as unknown as Record<string, unknown>)[name] = fn;
    },
  };
  try {
    await mkdir(logDir, { recursive: true });
    filePath = join(logDir, "shell.log");
    await loadTail(filePath);
  } catch {
    filePath = null;
  }
}

/** Test helper: undo the console wrapping and clear all state. */
export function resetShellLogForTests(): void {
  installed?.restore();
  installed = null;
  filePath = null;
  fileSize = 0;
  entries = [];
  queue = Promise.resolve();
  busy = false;
}
