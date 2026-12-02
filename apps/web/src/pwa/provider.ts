// Update provider contract (§12.3, §12.4). The update button and modal only talk to this interface:
// the PWA implementation (./pwaProvider.ts) has one "web" layer; the Electron shell (E1-E2) will provide
// a "web" layer and a "shell" layer, each shown as its own row with sizes and a progress bar.
import type { ReadonlySignal } from "@preact/signals";
import type { DownloadProgress } from "./download";
import type { ReleaseNote, UpdateSizes } from "./manifest";
import type { PackageDiff } from "./packages";

export type UpdatePhase =
  /** Nothing known yet (no check finished). */
  | "idle"
  | "checking"
  | "uptodate"
  /** A newer release exists; nothing (or only part) downloaded. */
  | "available"
  | "downloading"
  /** Downloaded (or already active in another window): the final action (reload / restart) is next. */
  | "ready"
  | "applying"
  | "error";

export interface UpdateLayer {
  id: "web" | "shell";
  /** Version strings for display ("0.2.0", or "0.2.0 · abc1234 · 2026-12-01 14:03" for a redeploy of the same version). */
  current: string;
  next: string | null;
  /** Full identity for Settings ▸ Updates: "0.2.0 · f4d4d03 · 2026-12-01 14:03" (version · build · deploy time). */
  currentDetail?: string;
  nextDetail?: string | null;
  phase: UpdatePhase;
  /** Release notes of every skipped version, newest first. */
  notes: ReleaseNote[];
  /**
   * npm package changes from the running release to `next` (empty: none). Null when either side's list is
   * unknown (a release built before package lists existed, or the shell's list could not be fetched).
   */
  packages: PackageDiff | null;
  /** Null while unknown (computed when the modal opens). */
  sizes: UpdateSizes | null;
  progress: DownloadProgress | null;
  error: string | null;
  /** True when another window already switched to `next`; only this window's reload is missing. */
  readyElsewhere: boolean;
  /** Label of the last step: web layer reloads, the shell restarts (or opens a download page). */
  finalAction: "reload" | "restart" | "open-download-page";
}

export interface UpdateProvider {
  /** One entry per updatable layer. */
  readonly layers: ReadonlySignal<UpdateLayer[]>;
  /** Time (ms) the last check started; 0 before the first one. */
  readonly lastCheck: number;
  /** Fetch the latest release info. `manual` surfaces errors (menu "Check for updates"). */
  check(opts?: { manual?: boolean }): Promise<void>;
  /** Compute sizes / notes for the modal (may read storage). */
  refreshDetails(): Promise<void>;
  /** Download the missing parts of `layer`. */
  download(layer: UpdateLayer["id"]): Promise<void>;
  cancel(layer: UpdateLayer["id"]): void;
  /** Final step: reload (web) or restart (shell). */
  apply(layer: UpdateLayer["id"]): Promise<void>;
}

/** Summary state for the header button. */
export function summarize(layers: UpdateLayer[]): {
  phase: UpdatePhase;
  percent: number | null;
  readyElsewhere: boolean;
  /** The leading layer's next step only opens a download page (nothing to reload or restart here). */
  downloadPage: boolean;
} {
  const rank: UpdatePhase[] = ["applying", "ready", "downloading", "error", "available", "checking", "uptodate", "idle"];
  const withUpdate = layers.filter((l) => l.next);
  let best: UpdateLayer | undefined;
  for (const l of withUpdate) if (!best || rank.indexOf(l.phase) < rank.indexOf(best.phase)) best = l;
  if (!best)
    return { phase: layers.some((l) => l.phase === "checking") ? "checking" : "idle", percent: null, readyElsewhere: false, downloadPage: false };
  const p = best.progress;
  return {
    phase: best.phase,
    percent: best.phase === "downloading" && p ? (p.total ? Math.floor((100 * p.bytes) / p.total) : 0) : null,
    readyElsewhere: best.readyElsewhere,
    downloadPage: best.finalAction === "open-download-page",
  };
}
