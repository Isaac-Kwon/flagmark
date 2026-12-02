// Usage counters (command ids, events) for the debug report. Counts only: no file names, no text, no hashes.
// Persisted in localStorage and merged on write because several windows may count at once. Node-safe.

export const USAGE_KEY = "pdf-reviewer:debug-usage";
const RECENT_MAX = 50;
const FLUSH_MS = 1000;
const MAX_IDS = 500;

export interface UsageSnapshot {
  /** ISO time counting started. */
  since: string;
  counts: Record<string, number>;
  /** Last 50 ids of this page load, oldest first. */
  recent: { t: number; id: string }[];
}

let deltas: Record<string, number> = {};
let recent: { t: number; id: string }[] = [];
let startedAt = new Date().toISOString();
let timer: ReturnType<typeof setTimeout> | null = null;

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Replace any run of >= 16 hex chars (e.g. a sha256) with "*" so no document hash is stored. */
export function normalizeUsageId(id: string): string {
  return id.replace(/[0-9a-fA-F]{16,}/g, "*").slice(0, 120);
}

function readStored(): { since: string; counts: Record<string, number> } | null {
  const st = storage();
  if (!st) return null;
  try {
    const raw = st.getItem(USAGE_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as { since?: unknown; counts?: unknown };
    if (!o || typeof o.since !== "string" || !o.counts || typeof o.counts !== "object") return null;
    const counts: Record<string, number> = {};
    for (const [k, v] of Object.entries(o.counts as Record<string, unknown>)) if (typeof v === "number" && v > 0) counts[k] = v;
    return { since: o.since, counts };
  } catch {
    return null;
  }
}

function addInto(base: Record<string, number>, add: Record<string, number>): Record<string, number> {
  const out = { ...base };
  for (const [k, v] of Object.entries(add)) out[k] = (out[k] ?? 0) + v;
  return out;
}

export function flushUsage(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  const st = storage();
  if (!st || Object.keys(deltas).length === 0) return;
  const stored = readStored();
  const since = stored?.since ?? startedAt;
  const counts = addInto(stored?.counts ?? {}, deltas);
  deltas = {};
  try {
    st.setItem(USAGE_KEY, JSON.stringify({ since, counts }));
  } catch {
    /* quota: ignore */
  }
}

export function recordUsage(id: string): void {
  try {
    const n = normalizeUsageId(String(id));
    if (!n) return;
    const known = { ...(readStored()?.counts ?? {}), ...deltas };
    if (!(n in known) && Object.keys(known).length >= MAX_IDS) return; // bound the id set
    deltas[n] = (deltas[n] ?? 0) + 1;
    recent.push({ t: Date.now(), id: n });
    if (recent.length > RECENT_MAX) recent = recent.slice(-RECENT_MAX);
    if (!timer && storage()) {
      timer = setTimeout(() => {
        timer = null;
        flushUsage();
      }, FLUSH_MS);
      (timer as { unref?: () => void }).unref?.();
    }
  } catch {
    /* never throw */
  }
}

export function usageSnapshot(): UsageSnapshot {
  const stored = readStored();
  return { since: stored?.since ?? startedAt, counts: addInto(stored?.counts ?? {}, deltas), recent: [...recent] };
}

export function resetUsage(): void {
  deltas = {};
  recent = [];
  startedAt = new Date().toISOString();
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  try {
    storage()?.removeItem(USAGE_KEY);
  } catch {
    /* ignore */
  }
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("pagehide", () => flushUsage());
}
