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
