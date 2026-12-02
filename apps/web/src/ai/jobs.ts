// AI job queue (docs/LLM.md A.6). Every AI task (polish, ask, check, draft) runs as a job: it is queued, runs in
// the background (one at a time per provider), streams its progress into the job, and keeps its result until the
// user applies or removes it. The AI panel (dock under the notes editor, or its own window: bridge.ts) lists the
// jobs; nothing reaches the notes without a click there.
//
// Jobs live in the window that started them (its "owner"): that window has the editor and the PDF text the task
// needs. Job objects are plain JSON (no class instances, no functions) so the panel window can mirror them over a
// BroadcastChannel and send actions back.
//
// Kinds register a JobKindDef (runner + actions) when their module loads; their panel views are registered
// separately (jobView.ts) so the panel window can show every kind without loading the runners (and pdf.js).
import { computed, signal } from "@preact/signals";
import { AiError, isAbort, type AiErrorKind } from "./client";
import type { AiProvider } from "./config";
import { providerById, providerUsable } from "./store";
import { logEvent, redact } from "../debug/log";

export type JobKind = "polish" | "ask" | "translate" | "check" | "draft";
export type JobStatus = "queued" | "running" | "done" | "error" | "cancelled";

export interface JobError {
  kind: AiErrorKind;
  message: string;
}

export interface JobUsage {
  model: string;
  input: number;
  output: number;
}

/** Short feedback on the job card after an action ("Added to page 3", "The note changed…"). */
export interface JobNote {
  kind: "info" | "error";
  text: string;
}

export interface AiJob<D = unknown> {
  id: string;
  kind: JobKind;
  /** Id of the window that runs the job and applies its results (bridge.ts windowId). */
  owner: string;
  /** Document the job belongs to; results are applied only while it is open in the owner window. */
  docSha: string | null;
  docName: string;
  /** Card title ("Polish comment") and one line of context ("p. 3 · “quoted text…”"), in the UI language. */
  title: string;
  subtitle: string;
  /** Page the job is about (Go to page), if any. */
  page: number | null;
  providerId: string;
  /** Model the job runs on (a task may override its provider's model, docs/LLM.md A.4). */
  model: string;
  /** "Claude · claude-opus-5-5" */
  providerLabel: string;
  /** Host the text is sent to (shown with the "what was sent" preview). */
  providerHost: string;
  status: JobStatus;
  /** Progress line while running ("Part 2 of 5…"). */
  progress: string | null;
  /** Streamed plain text so far (plain-text kinds). */
  text: string;
  /**
   * The model's reasoning as far as the provider shows it (Claude: a summary; local reasoning models: their
   * <think> text). Shown collapsed in the panel; never written to notes.
   */
  thinking: string;
  usage: JobUsage | null;
  error: JobError | null;
  /** What goes to the provider (system + first request), for the preview. */
  sent: string;
  note: JobNote | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  /** The finished result has been looked at (clears the "new" mark). */
  seen: boolean;
  /** Kind-specific, JSON-serializable: the task input, its results and per-row state. */
  data: D;
}

export type JobAction =
  | { type: "cancel" }
  | { type: "retry" }
  | { type: "remove" }
  | { type: "seen" }
  | { type: "goto"; page: number }
  /** Kind-specific action handled by JobKindDef.act in the owner window ("apply", "insert", "add", "dismiss"…). */
  | { type: "do"; name: string; args?: unknown };

export interface RunCtl<D> {
  readonly provider: AiProvider;
  readonly signal: AbortSignal;
  /** Current data of the job. */
  data(): D;
  patchData(fn: (d: D) => D): void;
  setText(text: string): void;
  /** Reasoning so far (pass ChatRequest.onThinking = ctl.setThinking). */
  setThinking(text: string): void;
  setProgress(progress: string | null): void;
  /** Adds the tokens of one request to the job's total. */
  addUsage(u: JobUsage | null): void;
  setSent(text: string): void;
}

export interface ActCtx<D> {
  job: AiJob<D>;
  patchData(fn: (d: D) => D): void;
  setNote(note: JobNote | null): void;
  /** The result has been used (applied / inserted): it no longer waits for the user. */
  markSeen(): void;
}

export interface JobKindDef<D> {
  kind: JobKind;
  /** Runs the task. Resolve = done; throw AiError = error; an abort (ctl.signal) = cancelled. */
  run(ctl: RunCtl<D>): Promise<void>;
  /** Data for a fresh run (Try again): results cleared, input kept. Default: unchanged. */
  reset?(data: D): D;
  /** Kind-specific actions, in the owner window. Called only while the job's document is open there. */
  act?(ctx: ActCtx<D>, name: string, args: unknown): void | Promise<void>;
}

/** What the queue needs from the app; set by the app integration (host.ts), defaults for unit tests. */
export const jobHost = {
  windowId: "local",
  docSha: (): string | null => null,
  docName: (): string => "",
  goto: (_page: number): void => {},
  /** Localized message for an action on a job whose document is no longer open here. */
  docGoneText: (): string => "The document of this task is no longer open.",
};

/** Jobs of this window, oldest first. */
export const jobs = signal<AiJob[]>([]);
/** Id of the job enqueued last (the panel opens and scrolls to it). */
export const lastEnqueued = signal<string | null>(null);

export const jobCounts = computed(() => {
  let running = 0;
  let queued = 0;
  let unseen = 0;
  let failed = 0;
  for (const j of jobs.value) {
    if (j.status === "running") running++;
    else if (j.status === "queued") queued++;
    else if (!j.seen) {
      unseen++;
      if (j.status === "error") failed++;
    }
  }
  return { running, queued, unseen, failed, total: jobs.value.length };
});

/** Finished jobs kept; older finished ones are dropped when new jobs come in. */
export const MAX_FINISHED_JOBS = 40;

const defs = new Map<JobKind, JobKindDef<any>>();
const controllers = new Map<string, AbortController>();
let seq = 0;

export function registerJobKind<D>(def: JobKindDef<D>): void {
  defs.set(def.kind, def);
}

export function jobById(id: string): AiJob | undefined {
  return jobs.peek().find((j) => j.id === id);
}

export function isActive(j: Pick<AiJob, "status">): boolean {
  return j.status === "queued" || j.status === "running";
}

function patch(id: string, fn: (j: AiJob) => AiJob): void {
  let changed = false;
  const next = jobs.peek().map((j) => {
    if (j.id !== id) return j;
    changed = true;
    return fn(j);
  });
  if (changed) jobs.value = next;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function providerLabel(p: AiProvider): string {
  return p.model ? `${p.name} · ${p.model}` : p.name;
}

export interface EnqueueSpec<D> {
  kind: JobKind;
  title: string;
  subtitle: string;
  page: number | null;
  provider: AiProvider;
  data: D;
  /** Known up front (polish, ask); multi-request kinds set it while running. */
  sent?: string;
}

/** Queue a job; it starts as soon as its provider is free. Returns the job id. */
export function enqueue<D>(spec: EnqueueSpec<D>): string {
  const id = `j${Date.now().toString(36)}${(seq++).toString(36)}`;
  const job: AiJob<D> = {
    id,
    kind: spec.kind,
    owner: jobHost.windowId,
    docSha: jobHost.docSha(),
    docName: jobHost.docName(),
    title: spec.title,
    subtitle: spec.subtitle,
    page: spec.page,
    providerId: spec.provider.id,
    model: spec.provider.model,
    providerLabel: providerLabel(spec.provider),
    providerHost: hostOf(spec.provider.baseUrl),
    status: "queued",
    progress: null,
    text: "",
    thinking: "",
    usage: null,
    error: null,
    sent: spec.sent ?? "",
    note: null,
    createdAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    seen: false,
    data: spec.data,
  };
  jobs.value = prune([...jobs.peek(), job as AiJob]);
  lastEnqueued.value = id;
  pump();
  return id;
}

/** Drop the oldest finished jobs beyond MAX_FINISHED_JOBS. */
function prune(list: AiJob[]): AiJob[] {
  const finished = list.filter((j) => !isActive(j));
  if (finished.length <= MAX_FINISHED_JOBS) return list;
  const drop = new Set(finished.slice(0, finished.length - MAX_FINISHED_JOBS).map((j) => j.id));
  return list.filter((j) => !drop.has(j.id));
}

/** Start queued jobs whose provider is idle (one running job per provider, in queue order). */
function pump(): void {
  const busy = new Set(jobs.peek().filter((j) => j.status === "running").map((j) => j.providerId));
  for (const j of jobs.peek()) {
    if (j.status !== "queued" || busy.has(j.providerId)) continue;
    busy.add(j.providerId);
    void start(j.id);
  }
}

function toJobError(e: unknown): JobError {
  if (e instanceof AiError) return { kind: e.kind, message: e.message };
  return { kind: "badResponse", message: String((e as Error)?.message ?? e) };
}

async function start(id: string): Promise<void> {
  const job = jobById(id);
  if (!job || job.status !== "queued") return;
  const def = defs.get(job.kind);
  const stored = providerById(job.providerId);
  // The job's own model (task override) on the provider's current address and key.
  const provider = stored && job.model ? { ...stored, model: job.model } : stored;
  if (!def || !providerUsable(provider)) {
    patch(id, (j) => ({
      ...j,
      status: "error",
      finishedAt: Date.now(),
      error: def ? { kind: "config", message: "provider not set up" } : { kind: "badResponse", message: `unknown task ${job.kind}` },
    }));
    pump();
    return;
  }
  const ac = new AbortController();
  controllers.set(id, ac);
  const t0 = Date.now();
  logEvent("info", "ai", `job ${job.kind} start (preset ${provider?.preset}, adapter ${provider?.adapter}, model ${job.model})`);
  const logEnd = (status: string, extra = "") => {
    const u = jobById(id)?.usage;
    logEvent("info", "ai", `job ${job.kind} ${status} in ${Date.now() - t0} ms${u ? `, tokens in ${u.input} out ${u.output}` : ""}${extra}`);
  };
  patch(id, (j) => ({ ...j, status: "running", startedAt: Date.now(), progress: null, text: "", thinking: "", error: null, usage: null, note: null }));
  const live = () => controllers.get(id) === ac && !ac.signal.aborted;
  const ctl: RunCtl<unknown> = {
    provider,
    signal: ac.signal,
    data: () => jobById(id)?.data,
    patchData: (fn) => live() && patch(id, (j) => ({ ...j, data: fn(j.data) })),
    setText: (text) => live() && patch(id, (j) => ({ ...j, text })),
    setThinking: (thinking) => live() && patch(id, (j) => ({ ...j, thinking })),
    setProgress: (progress) => live() && patch(id, (j) => ({ ...j, progress })),
    addUsage: (u) =>
      u &&
      live() &&
      patch(id, (j) => ({ ...j, usage: j.usage ? { model: u.model, input: j.usage.input + u.input, output: j.usage.output + u.output } : u })),
    setSent: (sent) => live() && patch(id, (j) => ({ ...j, sent })),
  };
  try {
    await def.run(ctl);
    if (controllers.get(id) === ac) {
      logEnd(ac.signal.aborted ? "cancelled" : "done");
      patch(id, (j) =>
        ac.signal.aborted
          ? { ...j, status: "cancelled", progress: null, finishedAt: Date.now() }
          : { ...j, status: "done", progress: null, finishedAt: Date.now() },
      );
    }
  } catch (e) {
    if (controllers.get(id) === ac) {
      const aborted = ac.signal.aborted || isAbort(e);
      // Provider error bodies can echo input text: redact and cap the message.
      const je = toJobError(e);
      if (aborted) logEnd("cancelled");
      else logEnd("failed", `, ${je.kind}: ${redact(je.message).slice(0, 200)}`);
      patch(id, (j) => ({ ...j, status: aborted ? "cancelled" : "error", progress: null, finishedAt: Date.now(), error: aborted ? null : toJobError(e) }));
    }
  } finally {
    if (controllers.get(id) === ac) controllers.delete(id);
    pump();
  }
}

export function cancelJob(id: string): void {
  const job = jobById(id);
  if (!job) return;
  if (job.status === "queued") patch(id, (j) => ({ ...j, status: "cancelled", finishedAt: Date.now() }));
  else controllers.get(id)?.abort();
}

export function retryJob(id: string): void {
  const job = jobById(id);
  if (!job || isActive(job)) return;
  const def = defs.get(job.kind);
  patch(id, (j) => ({
    ...j,
    status: "queued",
    progress: null,
    text: "",
    thinking: "",
    usage: null,
    error: null,
    note: null,
    startedAt: null,
    finishedAt: null,
    seen: false,
    data: def?.reset ? def.reset(j.data) : j.data,
  }));
  pump();
}

export function removeJob(id: string): void {
  controllers.get(id)?.abort();
  controllers.delete(id);
  jobs.value = jobs.peek().filter((j) => j.id !== id);
  pump();
}

/** Remove every finished job (Clear finished). */
export function clearFinished(): void {
  jobs.value = jobs.peek().filter((j) => isActive(j));
}

/** Run an action on a job of this window (the panel window's actions arrive here through bridge.ts). */
export async function dispatchLocal(id: string, action: JobAction): Promise<void> {
  const job = jobById(id);
  if (!job) return;
  switch (action.type) {
    case "cancel":
      return cancelJob(id);
    case "retry":
      return retryJob(id);
    case "remove":
      return removeJob(id);
    case "seen":
      if (!job.seen) patch(id, (j) => ({ ...j, seen: true }));
      return;
    case "goto":
      if (job.docSha !== jobHost.docSha()) return setNote(id, { kind: "error", text: jobHost.docGoneText() });
      jobHost.goto(action.page);
      return;
    case "do": {
      const def = defs.get(job.kind);
      if (!def?.act) return;
      if (job.docSha !== jobHost.docSha()) return setNote(id, { kind: "error", text: jobHost.docGoneText() });
      try {
        await def.act(
          {
            job,
            patchData: (fn) => patch(id, (j) => ({ ...j, data: fn(j.data) })),
            setNote: (note) => setNote(id, note),
            markSeen: () => patch(id, (j) => ({ ...j, seen: true })),
          },
          action.name,
          action.args,
        );
      } catch (e) {
        setNote(id, { kind: "error", text: String((e as Error)?.message ?? e) });
      }
      return;
    }
  }
}

function setNote(id: string, note: JobNote | null): void {
  patch(id, (j) => ({ ...j, note }));
}

/** Unit tests only. */
export function _resetJobsForTests(): void {
  for (const c of controllers.values()) c.abort();
  controllers.clear();
  jobs.value = [];
  lastEnqueued.value = null;
  defs.clear();
}
