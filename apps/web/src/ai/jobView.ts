// Panel views of AI jobs, one per kind (docs/LLM.md A.6). Kept apart from the runners (jobs.ts JobKindDef) so the
// AI panel window, which only mirrors jobs, can show every kind without loading pdf.js or the notes editor.
// Each kind's view module (kinds/<kind>View.tsx) calls registerJobView on import; panel/views.ts imports them all.
import type { ComponentType } from "preact";
import type { AiJob, JobAction, JobKind } from "./jobs";

export interface JobViewProps<D = unknown> {
  job: AiJob<D>;
  /** Sends an action to the job's owner window (or runs it here when this window owns the job). */
  act: (action: JobAction) => void;
  /** The job runs in another window (this is the AI panel window). */
  remote: boolean;
}

const views = new Map<JobKind, ComponentType<JobViewProps<any>>>();

export function registerJobView<D>(kind: JobKind, view: ComponentType<JobViewProps<D>>): void {
  views.set(kind, view as ComponentType<JobViewProps<any>>);
}

export function jobView(kind: JobKind): ComponentType<JobViewProps<any>> | undefined {
  return views.get(kind);
}

/**
 * One line about a finished job that still wants the user (the "result strip" under the notes editor and the
 * collapsed card head): what it is, a preview, and the one-click action. Null = nothing waiting (applied,
 * inserted, nothing found).
 */
export interface JobSummary {
  /** Short tag: "Change suggestion", "Answer"… */
  label: string;
  /** One-line preview. */
  text: string;
  /** Full text for the tooltip. */
  title?: string;
  /** The primary one-click action (Apply, Add to note…); absent = open the card. */
  primary?: { label: string; action: JobAction; testid?: string };
  /** Clicking the preview: go to the original place (a kind action). Absent = open the card. */
  reveal?: JobAction;
  /** The strip's put-away button; default: mark seen. Polish / ask reject the suggestion (also gone from the editor). */
  dismiss?: JobAction;
}

const summaries = new Map<JobKind, (job: AiJob<any>) => JobSummary | null>();

export function registerJobSummary<D>(kind: JobKind, fn: (job: AiJob<D>) => JobSummary | null): void {
  summaries.set(kind, fn as (job: AiJob<any>) => JobSummary | null);
}

/** Summary of a finished job (done only); null while running, after errors, or when nothing waits. */
export function jobSummary(job: AiJob): JobSummary | null {
  if (job.status !== "done") return null;
  return summaries.get(job.kind)?.(job) ?? null;
}

/** One line of text: whitespace collapsed, cut at `max` characters. */
export function oneLine(s: string, max = 80): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > max ? one.slice(0, max - 1) + "…" : one;
}
