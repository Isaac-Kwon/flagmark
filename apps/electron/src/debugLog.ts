// Main-process debug log: an in-memory ring buffer plus <logDir>/shell.log (one JSON object per line), so a
// "Debug information" export can include what the shell did, also from the run before a crash.
// Off by default: nothing is recorded until recording is switched on (the web app pushes the setting, which is
// stored in <logDir>/config.json). No Electron imports: unit-tested in plain Node. Logging never throws.
import { appendFile, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { format } from "node:util";
import type { ShellLogEntry } from "./shellApi";

export type { ShellLogEntry };
export type ShellLogLevel = ShellLogEntry["level"];
type Level = ShellLogLevel;

/** Recording switch and the lowest level kept (severity: error > warn > info > debug). */
export interface ShellLogConfig {
  recording: boolean;
  level: ShellLogLevel;
}

const DEFAULT_CONFIG: ShellLogConfig = { recording: false, level: "info" };
const SEVERITY: Record<ShellLogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };
const CONFIG_FILE = "config.json";

const MAX_ENTRIES = 2000;
const MAX_FILE_BYTES = 1024 * 1024;
const TAIL_LINES = 500;
const TAIL_BYTES = 512 * 1024;
const MAX_MSG = 8000;

let entries: ShellLogEntry[] = [];
let installed: { restore: () => void } | null = null;
let installing: Promise<void> | null = null;
let filePath: string | null = null;
let logDir: string | null = null;
let fileSize = 0;
let queue: Promise<void> = Promise.resolve();
let busy = false; // re-entrancy guard
let config: ShellLogConfig = { ...DEFAULT_CONFIG };

/** Safety net: keys must never be logged in the first place, but strip anything that looks like one. */
export function redactSecrets(s: string): string {
  return s
    .replace(/\b(sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, "$1-[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]")
    .replace(/(x-api-key|api[-_]?key|authorization)(["']?\s*[:=]\s*["']?)(?!\[redacted\])[^\s"',;}]+/gi, "$1$2[redacted]")
    .replace(/([?&](?:key|api_key|apikey|access_token)=)[^&\s]+/gi, "$1[redacted]");
}

/** Coerce arbitrary input (IPC, config.json) to a valid config: unknown level -> "info", recording -> boolean. */
function sanitize(v: unknown): ShellLogConfig {
  const o = typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
  const level = Object.prototype.hasOwnProperty.call(SEVERITY, o.level as string) ? (o.level as ShellLogLevel) : DEFAULT_CONFIG.level;
  return { recording: o.recording === true, level };
}

/** The gate: recording is on and the entry is at least as severe as the configured level. */
function shouldRecord(level: Level): boolean {
  return config.recording && SEVERITY[level] >= SEVERITY[config.level];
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

/** Buffer + file, without the gate (callers check it). */
function emit(level: Level, msg: string): void {
  let text = redactSecrets(String(msg));
  if (text.length > MAX_MSG) text = `${text.slice(0, MAX_MSG)}... [truncated]`;
  const e: ShellLogEntry = { t: Date.now(), level, msg: text };
  push(e);
  if (filePath) {
    const line = `${JSON.stringify(e)}\n`;
    queue = queue.then(() => write(line)).catch(() => {});
  }
}

/** Record one entry (buffer + file) when the gate is open. */
export function shellLog(level: Level, msg: string): void {
  try {
    if (!shouldRecord(level)) return;
    emit(level, msg);
  } catch {
    /* ignore */
  }
}

/** Settings markers bypass the gate so that a start / stop is always visible in the log. */
function marker(msg: string): void {
  try {
    emit("info", msg);
  } catch {
    /* ignore */
  }
}

/** setShellLogConfig ran (possibly before installShellLogCapture finished reading config.json). */
let configFromPage = false;

/** Queue a write of config.json (ordered with the log writes; errors swallowed). */
function persistConfig(): void {
  const dir = logDir;
  if (!dir) return;
  const text = `${JSON.stringify(config)}\n`;
  queue = queue.then(() => writeFile(join(dir, CONFIG_FILE), text)).catch(() => {});
}

/** Current recording switch and level. */
export function shellLogConfig(): ShellLogConfig {
  return { ...config };
}

/**
 * Switch recording on or off and set the lowest level kept. Writes markers on start, stop and level change (only
 * when something actually changed), and persists the setting to <logDir>/config.json.
 */
export function setShellLogConfig(cfg: ShellLogConfig): void {
  try {
    const prev = config;
    const next = sanitize(cfg);
    configFromPage = true;
    if (prev.recording && !next.recording) marker("log recording stopped");
    config = next;
    if (!prev.recording && next.recording) marker(`log recording started (level: ${next.level})`);
    else if (prev.recording && next.recording && prev.level !== next.level) marker(`log level: ${next.level}`);
    persistConfig();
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
    entries = [...old, ...entries].slice(-MAX_ENTRIES);
  } catch {
    /* no previous log */
  }
}

/** Missing or invalid config.json: defaults (recording off). */
async function readConfig(dir: string): Promise<ShellLogConfig> {
  try {
    return sanitize(JSON.parse(await readFile(join(dir, CONFIG_FILE), "utf8")));
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

async function doInstall(dir: string): Promise<void> {
  try {
    await mkdir(dir, { recursive: true });
    logDir = dir;
    filePath = join(dir, "shell.log");
  } catch {
    logDir = null;
    filePath = null;
  }
  // The setting is read before any console call is captured, so the first lines already follow it. A setting the
  // page sent meanwhile (setShellLogConfig) wins over the file, and is written now that the folder exists.
  const stored = logDir ? await readConfig(dir) : { ...DEFAULT_CONFIG };
  if (configFromPage) persistConfig();
  else config = stored;
  if (filePath) await loadTail(filePath);

  const originals: Partial<Record<keyof Console, (...a: unknown[]) => void>> = {};
  const levels: Record<string, Level> = { log: "info", info: "info", warn: "warn", error: "error", debug: "debug" };
  for (const [name, level] of Object.entries(levels)) {
    const key = name as "log";
    const orig = console[key].bind(console) as (...a: unknown[]) => void;
    originals[key] = console[key];
    console[key] = (...args: unknown[]) => {
      // Gate first: when off, only the original runs (no formatting, no file write).
      if (busy || !shouldRecord(level)) return orig(...args);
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
}

/**
 * Mirror console.log/info/warn/error/debug of the main process into the log (originals still run) and persist
 * to `<logDir>/shell.log`, subject to the recording setting in `<logDir>/config.json`. Idempotent. Resolves once
 * the setting and the previous run's tail are loaded and the console is wrapped.
 */
export function installShellLogCapture(dir: string): Promise<void> {
  installing ??= doInstall(dir);
  return installing;
}

/** Test helper: undo the console wrapping and clear all state. */
export function resetShellLogForTests(): void {
  installed?.restore();
  installed = null;
  installing = null;
  filePath = null;
  logDir = null;
  fileSize = 0;
  entries = [];
  queue = Promise.resolve();
  busy = false;
  config = { ...DEFAULT_CONFIG };
  configFromPage = false;
}
