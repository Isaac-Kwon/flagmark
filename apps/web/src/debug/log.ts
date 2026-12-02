// Debug log: a small ring buffer fed by console.*, window errors and logEvent(), persisted in localStorage so
// it survives reloads and is shared by every window of the app. Redacted at capture time. Node-safe (unit tests).
// Recording is OFF by default: the user starts/stops it and picks a verbosity threshold (logConfig, persisted and
// synced across windows). Everything is gated on levelEnabled() before any formatting work is done.
import { signal, type Signal } from "@preact/signals";
import { windowRole } from "../session/role";

export type LogLevel = "debug" | "info" | "warn" | "error";
export interface LogEntry {
  /** Epoch ms. */
  t: number;
  level: LogLevel;
  /** "console" | "error" | "rejection" | "app" | "shell". */
  src: string;
  /** Window kind that wrote it ("main", "pdf", "notes", ...). */
  win: string;
  msg: string;
}

export const LOG_KEY = "pdf-reviewer:debug-log";
export const LOG_CONFIG_KEY = "pdf-reviewer:debug-log-config";
/** Least to most verbose. */
export const LOG_LEVELS: readonly LogLevel[] = ["error", "warn", "info", "debug"];
export interface LogConfig {
  recording: boolean;
  /** Threshold: entries at or above this severity are recorded ("warn" records warn + error). */
  level: LogLevel;
  /** Epoch ms when recording started, null when stopped. */
  since: number | null;
}
// Verbose recording (input trace) produces a line per click / key / scroll: keep enough for a session.
// ~5000 lines of ≤ ~200 bytes ≈ 1 MB of localStorage (quota errors drop the oldest half).
export const MAX_PERSISTED = 5000;
const MAX_MEMORY = 5000;
const MAX_MSG = 4000;
const FLUSH_MS = 2000;

/** Bumped on every change so a dialog can re-render. */
export const logVersion = signal(0);

/** Entries not yet written to storage (or all of this window's entries when there is no storage). */
let pending: LogEntry[] = [];
/** Everything this window wrote, used when storage is unavailable. */
let mine: LogEntry[] = [];
let installed = false;
let busy = false;
let timer: ReturnType<typeof setTimeout> | null = null;

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

// ---- config -------------------------------------------------------------------------------------------------

const DEFAULT_CONFIG: LogConfig = { recording: false, level: "info", since: null };

function parseConfig(raw: unknown): LogConfig {
  try {
    const o = (typeof raw === "string" ? JSON.parse(raw) : raw) as Partial<LogConfig> | null;
    if (!o || typeof o !== "object") return { ...DEFAULT_CONFIG };
    const level = LOG_LEVELS.includes(o.level as LogLevel) ? (o.level as LogLevel) : DEFAULT_CONFIG.level;
    const recording = o.recording === true;
    const since = recording && typeof o.since === "number" && Number.isFinite(o.since) ? o.since : null;
    return { recording, level, since };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function readConfig(): LogConfig {
  try {
    const raw = storage()?.getItem(LOG_CONFIG_KEY);
    return raw ? parseConfig(raw) : { ...DEFAULT_CONFIG };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

/** Current recording state; read from storage at import, kept in sync with other windows. */
export const logConfig: Signal<LogConfig> = signal(readConfig());

// Signal access in this module never subscribes the caller: logEvent / levelEnabled are called from inside effects
// (page and zoom traces), and a tracked read there (or `logVersion.value++`, a read plus a write) would make the
// effect depend on the log and re-run itself on every entry it writes (a cycle, ~100 duplicate lines).
function bumpVersion(): void {
  logVersion.value = logVersion.peek() + 1;
}

function setConfig(next: LogConfig): void {
  logConfig.value = next;
  try {
    storage()?.setItem(LOG_CONFIG_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  bumpVersion();
}

/** True when recording is on and `level` is within the chosen threshold. Cheap; call before any formatting. */
export function levelEnabled(level: LogLevel): boolean {
  const c = logConfig.peek();
  return c.recording && LOG_LEVELS.indexOf(level) <= LOG_LEVELS.indexOf(c.level);
}

function winKind(): string {
  try {
    return String(windowRole.kind).slice(0, 12);
  } catch {
    return "main";
  }
}

// ---- redaction ----------------------------------------------------------------------------------------------

/** Mask secrets. Conservative: only well-known shapes, so ordinary text is left alone. */
export function redact(text: string): string {
  return text
    // Anthropic / OpenAI style keys.
    .replace(/\bsk-ant-[A-Za-z0-9_-]{8,}/g, "sk-ant-***")
    .replace(/\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}/g, "sk-***")
    // Google API keys.
    .replace(/\bAIza[0-9A-Za-z_-]{30,}/g, "AIza***")
    // Authorization headers.
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer ***")
    // JSON: "apiKey": "value", "x-api-key": "value", "authorization": "value".
    .replace(/(["'](?:x-api-key|api[_-]?key|authorization|access[_-]?token|secret)["']\s*:\s*)(["'])[^"']*\2/gi, "$1$2***$2")
    // Query strings / key=value: api keys always, generic key/token only when the value looks like a long token.
    .replace(/\b((?:x-api-key|api[_-]?key|apikey)\s*[=:]\s*)[^\s&"',;]+/gi, "$1***")
    .replace(/\b((?:key|token|secret|access_token|auth)\s*=\s*)[A-Za-z0-9+/_=-]{32,}/gi, "$1***");
}

// ---- formatting ---------------------------------------------------------------------------------------------

function safeStringify(v: unknown): string {
  const seen = new WeakSet<object>();
  // Big objects (e.g. a parsed document passed to console.log) stop after ~MAX_MSG visited values' worth of work.
  let budget = MAX_MSG;
  try {
    const s = JSON.stringify(v, (_k, val: unknown) => {
      if (--budget < 0) throw new Error("too large");
      if (typeof val === "bigint") return `${val}n`;
      // Binary data (PDF bytes) is summarized, never serialized element by element.
      if (val instanceof ArrayBuffer) return `[ArrayBuffer ${val.byteLength} bytes]`;
      if (ArrayBuffer.isView(val)) return `[${val.constructor.name} ${val.byteLength} bytes]`;
      if (typeof Blob !== "undefined" && val instanceof Blob) return `[Blob ${val.size} bytes]`;
      if (typeof val === "function") return `[Function ${(val as { name?: string }).name || "anonymous"}]`;
      if (typeof val === "symbol") return String(val);
      if (val && typeof val === "object") {
        const o = val as { nodeType?: unknown; nodeName?: unknown };
        if (typeof o.nodeType === "number" && typeof o.nodeName === "string") return `<${o.nodeName.toLowerCase()}>`;
        if (val instanceof Error) return `${val.name}: ${val.message}`;
        if (seen.has(val)) return "[Circular]";
        seen.add(val);
      }
      return val;
    });
    return s === undefined ? String(v) : s;
  } catch {
    return Object.prototype.toString.call(v);
  }
}

function formatArg(a: unknown): string {
  if (typeof a === "string") return a;
  if (a instanceof Error) {
    const head = `${a.name}: ${a.message}`;
    return a.stack ? (a.stack.startsWith(head) ? a.stack : `${head}\n${a.stack}`) : head;
  }
  if (a === undefined) return "undefined";
  if (typeof a === "object" && a !== null) {
    const o = a as { nodeType?: unknown; nodeName?: unknown };
    if (typeof o.nodeType === "number" && typeof o.nodeName === "string") return `<${o.nodeName.toLowerCase()}>`;
  }
  return safeStringify(a);
}

// ---- storage ------------------------------------------------------------------------------------------------

function isEntry(e: unknown): e is LogEntry {
  const o = e as LogEntry | null;
  return !!o && typeof o.t === "number" && typeof o.msg === "string" && typeof o.level === "string";
}

function readPersisted(): LogEntry[] {
  const st = storage();
  if (!st) return [];
  try {
    const raw = st.getItem(LOG_KEY);
    const arr: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter(isEntry) : [];
  } catch {
    return [];
  }
}

function writePersisted(list: LogEntry[]): void {
  const st = storage();
  if (!st) return;
  let l = list;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      st.setItem(LOG_KEY, JSON.stringify(l));
      return;
    } catch {
      l = l.slice(Math.floor(l.length / 2)); // quota: drop the oldest half, retry once
    }
  }
}

function merge(a: LogEntry[], b: LogEntry[]): LogEntry[] {
  return [...a, ...b].sort((x, y) => x.t - y.t); // stable: ties keep insertion order
}

/** Write unflushed entries to storage (read-merge-append-trim). */
export function flushLog(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (!storage() || pending.length === 0) return;
  const out = merge(readPersisted(), pending).slice(-MAX_PERSISTED);
  pending = [];
  writePersisted(out);
}

function schedule(): void {
  if (timer || !storage()) return;
  timer = setTimeout(() => {
    timer = null;
    flushLog();
  }, FLUSH_MS);
  (timer as { unref?: () => void }).unref?.();
}

// ---- public API ---------------------------------------------------------------------------------------------

function push(level: LogLevel, src: string, raw: string): void {
  let msg = redact(raw);
  if (msg.length > MAX_MSG) msg = msg.slice(0, MAX_MSG) + "…";
  const e: LogEntry = { t: Date.now(), level, src, win: winKind(), msg };
  pending.push(e);
  mine.push(e);
  if (pending.length > MAX_MEMORY) pending = pending.slice(-MAX_MEMORY);
  if (mine.length > MAX_MEMORY) mine = mine.slice(-MAX_MEMORY);
  bumpVersion();
  schedule();
}

/** Record an app-level event. Never throws. */
export function logEvent(level: LogLevel, src: string, msg: string): void {
  if (busy || !levelEnabled(level)) return;
  busy = true;
  try {
    push(level, src, String(msg));
  } catch {
    /* never throw from logging */
  } finally {
    busy = false;
  }
}

/** Marker entry (src "app"): written regardless of the threshold so the saved log shows where recording changes. */
function marker(msg: string): void {
  if (busy) return;
  busy = true;
  try {
    push("info", "app", msg);
  } catch {
    /* never throw from logging */
  } finally {
    busy = false;
  }
}

/** Start recording (optionally choosing the level; unchanged if omitted). */
export function startLogRecording(level?: LogLevel): void {
  const cur = logConfig.peek();
  const lv = level && LOG_LEVELS.includes(level) ? level : cur.level;
  if (cur.recording) {
    setLogLevel(lv);
    return;
  }
  setConfig({ recording: true, level: lv, since: Date.now() });
  marker(`log recording started (level: ${lv})`);
}

/** Stop recording; the entries stay so the user can save them. */
export function stopLogRecording(): void {
  const cur = logConfig.peek();
  if (!cur.recording) return;
  marker("log recording stopped");
  setConfig({ ...cur, recording: false, since: null });
  flushLog();
}

export function setLogLevel(level: LogLevel): void {
  const cur = logConfig.peek();
  if (!LOG_LEVELS.includes(level) || cur.level === level) return;
  if (cur.recording) marker(`log level: ${level}`);
  setConfig({ ...cur, level });
}

/** All entries, oldest first (earlier page loads and other windows included). */
export function logEntries(): LogEntry[] {
  try {
    if (!storage()) return [...mine];
    return merge(readPersisted(), pending).slice(-MAX_PERSISTED);
  } catch {
    return [...mine];
  }
}

export function clearLog(): void {
  pending = [];
  mine = [];
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  try {
    storage()?.removeItem(LOG_KEY);
  } catch {
    /* ignore */
  }
  bumpVersion();
}

export function formatLog(entries: LogEntry[]): string {
  const lines = entries.map((e) => {
    const [first, ...rest] = e.msg.split("\n");
    const head = `${new Date(e.t).toISOString()} ${e.level.toUpperCase().padEnd(5)} [${e.win}] ${e.src}: ${first}`;
    return [head, ...rest.map((l) => `  ${l}`)].join("\n");
  });
  return lines.length ? lines.join("\n") + "\n" : "";
}

export function logCounts(): { total: number; error: number; warn: number } {
  const all = logEntries();
  return { total: all.length, error: all.filter((e) => e.level === "error").length, warn: all.filter((e) => e.level === "warn").length };
}

/** Hook console.*, window "error" and "unhandledrejection". Idempotent. */
export function installLogCapture(): void {
  if (installed) return;
  installed = true;
  try {
    const c = globalThis.console as unknown as Record<string, (...a: unknown[]) => void> | undefined;
    const levels: [string, LogLevel][] = [["debug", "debug"], ["log", "info"], ["info", "info"], ["warn", "warn"], ["error", "error"]];
    if (c) {
      for (const [name, level] of levels) {
        const orig = c[name];
        if (typeof orig !== "function") continue;
        c[name] = function (this: unknown, ...args: unknown[]) {
          try {
            orig.apply(c, args);
          } catch {
            /* ignore */
          }
          if (busy || !levelEnabled(level)) return;
          busy = true;
          try {
            push(level, "console", args.map(formatArg).join(" "));
          } catch {
            /* ignore */
          } finally {
            busy = false;
          }
        };
      }
    }
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("error", (ev: ErrorEvent) => {
        const where = ev.filename ? ` (${ev.filename.replace(/^.*\//, "")}:${ev.lineno}:${ev.colno})` : "";
        const stack = ev.error instanceof Error && ev.error.stack ? `\n${ev.error.stack}` : "";
        logEvent("error", "error", `${ev.message || "Error"}${where}${stack}`);
      });
      window.addEventListener("unhandledrejection", (ev: PromiseRejectionEvent) => {
        logEvent("error", "rejection", formatArg(ev.reason));
      });
      window.addEventListener("pagehide", () => {
        try {
          flushLog();
        } catch {
          /* ignore */
        }
      });
    }
  } catch {
    /* never throw */
  }
}

// Another window started/stopped/changed recording: follow it (no write-back, the key is already stored).
try {
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("storage", (ev: StorageEvent) => {
      if (ev.key !== null && ev.key !== LOG_CONFIG_KEY) return;
      logConfig.value = parseConfig(ev.key === null ? null : ev.newValue);
      bumpVersion();
    });
  }
} catch {
  /* never throw */
}
