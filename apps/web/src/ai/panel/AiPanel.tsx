// The AI panel (docs/LLM.md A.6): the list of AI jobs with their progress and results. Shared by the dock under
// the notes editor (this window's jobs, AiDock.tsx) and the AI panel window (every window's jobs,
// AiPanelWindow.tsx). Each card has the same chrome (title, status, provider, actions, reasoning, errors, usage,
// what was sent); the body comes from the job kind's view (jobView.ts).
//
// Order: running jobs first, then queued ones in the order they will run, then finished ones newest first. What
// is happening now stays at the top; a finished result moves below the work still in flight.
import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { t } from "../../app/i18n";
import { Icon } from "../../app/Icon";
import { IconButton } from "../../app/IconButton";
import { formatShortcut } from "../../menu/registry";
import { SHORTCUTS } from "../../menu/shortcuts";
import { isMac } from "../../notes/keys";
import { jobSummary, jobView, oneLine } from "../jobView";
import { isActive, lastEnqueued, type AiJob, type JobAction, type JobStatus } from "../jobs";
import { providerById } from "../store";
import { AiErrorView, UsageLine } from "../ui";
import { cardExpanded, focusedJob, setCardExpanded } from "./panelState";
import "./panel.css";

/** A finished card counts as looked at after it was on screen this long. */
const SEEN_DELAY_MS = 1200;

// ---- kind views, loaded on demand in owner windows (the panel window imports them up front) ----------

export const viewsRev = signal(0);
let viewsReq: Promise<unknown> | null = null;
/** Load every kind's panel view (./views); cards re-render when they arrive. */
export function ensureViews(): void {
  viewsReq ??= import("./views").then(
    () => void viewsRev.value++,
    () => void (viewsReq = null),
  );
}

// ---- pure helpers ------------------------------------------------------------------------------

export interface JobCountsLike {
  running: number;
  queued: number;
  unseen: number;
  failed: number;
  total: number;
}

export function countJobs(list: readonly AiJob[]): JobCountsLike {
  let running = 0;
  let queued = 0;
  let unseen = 0;
  let failed = 0;
  for (const j of list) {
    if (j.status === "running") running++;
    else if (j.status === "queued") queued++;
    else if (!j.seen) {
      unseen++;
      if (j.status === "error") failed++;
    }
  }
  return { running, queued, unseen, failed, total: list.length };
}

/** One line for the dock bar / panel header: "1 running · 2 queued · 3 new". */
export function summaryText(c: JobCountsLike): string {
  const parts: string[] = [];
  if (c.running) parts.push(t("ai.panel.running", "{n} running", { n: c.running }));
  if (c.queued) parts.push(t("ai.panel.queued", "{n} queued", { n: c.queued }));
  if (c.unseen) parts.push(c.unseen === 1 ? t("ai.panel.newOne", "1 new result") : t("ai.panel.new", "{n} new results", { n: c.unseen }));
  if (!parts.length) parts.push(c.total ? t("ai.panel.finished", "{n} finished", { n: c.total }) : t("ai.panel.none", "No tasks"));
  return parts.join(" · ");
}

function rank(j: AiJob): number {
  return j.status === "running" ? 0 : j.status === "queued" ? 1 : 2;
}

/** Running, then queued (queue order), then finished (newest first). */
export function sortJobs(list: readonly AiJob[]): AiJob[] {
  return [...list].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r) return r;
    if (rank(a) < 2) return a.createdAt - b.createdAt;
    return (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt);
  });
}

export interface JobGroup {
  key: string;
  /** Heading (document name); shown only when there is more than one group. */
  label: string;
  jobs: AiJob[];
}

/** Group sorted jobs by owner window + document, groups in the order of their first job. */
export function groupJobs(sorted: readonly AiJob[]): JobGroup[] {
  const groups = new Map<string, JobGroup>();
  for (const j of sorted) {
    const key = `${j.owner}\n${j.docName}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, label: j.docName, jobs: [] }));
    g.jobs.push(j);
  }
  return [...groups.values()];
}

function statusLabel(s: JobStatus): string {
  switch (s) {
    case "queued":
      return t("ai.job.queued", "Queued");
    case "running":
      return t("ai.job.running", "Running");
    case "done":
      return t("ai.job.done", "Done");
    case "error":
      return t("ai.job.failed", "Failed");
    case "cancelled":
      return t("ai.job.cancelled", "Cancelled");
  }
}

// ---- panel -------------------------------------------------------------------------------------

export interface AiPanelProps {
  /** Every job to show (this window's in the dock; all windows' in the panel window). */
  jobs: readonly AiJob[];
  act: (job: AiJob, action: JobAction) => void;
  /** The jobs run in other windows (AI panel window). */
  remote: boolean;
  /** Dock: scroll to the job queued last. */
  followEnqueued?: boolean;
  /** Empty state: mention the Alt+I toggle (dock only). */
  dockHints?: boolean;
}

/** The job list with its empty state and a polite live region for status changes. */
export function AiPanel(props: AiPanelProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const sorted = sortJobs(props.jobs);
  const groups = groupJobs(sorted);
  const announce = useStatusAnnouncer(props.jobs);

  // Scroll to a card opened from the result strip, else (dock) to the job queued last.
  const followId = focusedJob.value ?? (props.followEnqueued ? lastEnqueued.value : null);
  useEffect(() => {
    if (!followId) return;
    const raf = requestAnimationFrame(() => {
      listRef.current?.querySelector(`[data-job-id="${followId.replace(/["\\]/g, "")}"]`)?.scrollIntoView?.({ block: "nearest" });
    });
    return () => cancelAnimationFrame(raf);
  }, [followId]);

  return (
    <div class="aip" data-testid="ai-panel" ref={listRef}>
      <p class="sr-only" aria-live="polite" role="status">
        {announce}
      </p>
      {sorted.length === 0 ? (
        <EmptyState dockHints={!!props.dockHints} />
      ) : (
        groups.map((g) => (
          <section class="aip-group" key={g.key} aria-label={groups.length > 1 ? g.label || t("ai.panel.noDoc", "No document") : undefined}>
            {groups.length > 1 && (
              <h3 class="aip-group__head" title={g.label}>
                <Icon name="file" size="sm" />
                <span>{g.label || t("ai.panel.noDoc", "No document")}</span>
              </h3>
            )}
            <ul class="aip-list" role="list">
              {g.jobs.map((j) => (
                <JobCard key={j.id} job={j} act={(a) => props.act(j, a)} remote={props.remote} />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

/** Announces status changes ("Polish comment: Done"), never the streamed text. */
function useStatusAnnouncer(list: readonly AiJob[]): string {
  const prev = useRef<Map<string, JobStatus> | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    const before = prev.current;
    const now = new Map(list.map((j) => [j.id, j.status] as const));
    prev.current = now;
    if (!before) return;
    const lines: string[] = [];
    for (const j of list) if (before.get(j.id) !== j.status) lines.push(`${j.title}: ${statusLabel(j.status)}`);
    if (lines.length) setMsg(lines.join(". "));
  }, [list]);
  return msg;
}

function EmptyState(props: { dockHints: boolean }) {
  const mac = isMac();
  const k = (s: string) => formatShortcut(s, mac);
  return (
    <div class="aip-empty" data-testid="ai-panel-empty">
      <p>{t("ai.panel.empty", "AI tasks you start appear here. They run in the background while you keep working; results wait here until you use or remove them.")}</p>
      <ul class="aip-empty__keys">
        <li>
          <kbd>{k(SHORTCUTS.aiPolish)}</kbd> {t("ai.panel.keyPolish", "Polish the comment at the cursor")}
        </li>
        <li>
          <kbd>{k(SHORTCUTS.aiAsk)}</kbd> {t("ai.panel.keyAsk", "Ask about a quote")}
        </li>
        {props.dockHints && (
          <li>
            <kbd>{k(SHORTCUTS.aiPanel)}</kbd> {t("ai.panel.keyToggle", "Show or hide this panel")}
          </li>
        )}
      </ul>
      <p class="aip-empty__more">{t("ai.panel.emptyMenu", "More tasks are in the AI menu.")}</p>
    </div>
  );
}

// ---- one job -------------------------------------------------------------------------------------

function JobCard(props: { job: AiJob; act: (a: JobAction) => void; remote: boolean }) {
  const { job, act, remote } = props;
  const ref = useRef<HTMLLIElement>(null);
  const expanded = cardExpanded(job);
  const active = isActive(job);
  const fresh = !active && !job.seen;
  void viewsRev.value;
  const View = jobView(job.kind);
  const bodyId = `aip-body-${job.id}`;

  // A finished result counts as seen once its expanded card has been on screen for a moment.
  useEffect(() => {
    if (!fresh || !expanded) return;
    const el = ref.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (typeof document === "undefined" || document.visibilityState !== "hidden") act({ type: "seen" });
      }, SEEN_DELAY_MS);
    };
    if (typeof IntersectionObserver === "undefined") {
      arm();
      return () => clearTimeout(timer);
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) arm();
        else clearTimeout(timer);
      },
      { threshold: 0.25 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      clearTimeout(timer);
    };
  }, [fresh, expanded]);

  const toggle = () => {
    setCardExpanded(job.id, !expanded);
    // Folding a new result away counts as having looked at it.
    if (expanded && fresh) act({ type: "seen" });
  };

  const provider = providerById(job.providerId);
  // Collapsed head: progress while running, the one-line result and its one-click action when done.
  const summary = expanded ? null : jobSummary(job);
  const subline =
    job.status === "running"
      ? (job.progress ?? (job.text ? oneLine(job.text.slice(-120), 80) : t("ai.working", "Working…")))
      : summary
        ? `${summary.label}: ${summary.text}`
        : job.status === "error" && job.error
          ? oneLine(job.error.message, 80)
          : job.subtitle;
  return (
    <li
      ref={ref}
      class={`aip-card aip-card--${job.status}${fresh ? " is-new" : ""}`}
      data-testid="ai-job"
      data-job-id={job.id}
      data-status={job.status}
      data-kind={job.kind}
    >
      <div class="aip-card__head">
        <button type="button" class="aip-card__toggle" aria-expanded={expanded} aria-controls={bodyId} onClick={toggle}>
          <Icon name={expanded ? "chevron-down" : "chevron-right"} size="sm" />
          <span class="aip-card__titles">
            <span class="aip-card__title">
              {fresh && <span class="aip-dot" aria-hidden="true" />}
              {job.title}
            </span>
            {subline && (
              <span class="aip-card__sub" title={summary?.title ?? job.subtitle}>
                {subline}
              </span>
            )}
          </span>
        </button>
        {summary?.primary ? (
          <button
            type="button"
            class="btn btn--primary btn--sm aip-card__primary"
            data-testid={summary.primary.testid ?? "ai-job-primary"}
            onClick={() => act(summary.primary!.action)}
          >
            {summary.primary.label}
          </button>
        ) : (
          <StatusChip status={job.status} />
        )}
        <span class="aip-card__acts">
          {job.page !== null && (
            <IconButton
              icon="locate"
              size="sm"
              data-testid="ai-job-goto"
              label={t("ai.job.goto", "Go to page {p}", { p: job.page })}
              onClick={() => act({ type: "goto", page: job.page as number })}
            />
          )}
          {active ? (
            <button type="button" class="btn btn--ghost btn--sm" data-testid="ai-job-cancel" onClick={() => act({ type: "cancel" })}>
              {t("common.cancel", "Cancel")}
            </button>
          ) : (
            <>
              <IconButton icon="refresh" size="sm" data-testid="ai-job-retry" label={t("ai.job.retry", "Try again")} onClick={() => act({ type: "retry" })} />
              <IconButton icon="trash" size="sm" data-testid="ai-job-remove" label={t("ai.job.remove", "Remove")} onClick={() => act({ type: "remove" })} />
            </>
          )}
        </span>
      </div>
      {expanded && (
        <div class="aip-card__body" id={bodyId}>
          {job.status === "running" && (
            <div class="ai-running aip-progress">
              <span class="ai-spinner" aria-hidden="true" />
              <span>{job.progress ?? t("ai.working", "Working…")}</span>
            </div>
          )}
          {job.status === "queued" && <p class="ai-note aip-progress">{t("ai.job.waiting", "Waits until {provider} is free.", { provider: job.providerLabel })}</p>}
          {job.note && (
            <p class={job.note.kind === "error" ? "aip-note aip-note--error" : "aip-note"} role={job.note.kind === "error" ? "alert" : undefined} data-testid="ai-job-note">
              {job.note.text}
            </p>
          )}
          {job.status === "error" && job.error && <AiErrorView error={job.error} provider={provider} />}
          {job.status === "cancelled" && <p class="ai-note">{t("ai.cancelled", "Cancelled.")}</p>}
          {View ? <View job={job} act={act} remote={remote} /> : job.text ? <div class="ai-output">{job.text}</div> : null}
          {job.thinking && (
            <details class="aip-think" data-testid="ai-job-thinking">
              <summary>
                {t("ai.job.thinking", "Model reasoning")}
                {job.status === "running" && <span class="ai-spinner aip-think__spin" aria-hidden="true" />}
              </summary>
              <p class="aip-think__note">{t("ai.job.thinkingNote", "As far as the provider shows it (Claude shows a summary). Never added to your notes.")}</p>
              <pre class="ai-pre aip-think__text">{job.thinking}</pre>
            </details>
          )}
          <div class="aip-card__meta">
            <span class="aip-card__provider" title={job.providerHost}>
              {job.providerLabel}
            </span>
            <UsageLine usage={job.usage} />
          </div>
          {job.sent && (
            <details class="ai-sent aip-sent" data-testid="ai-job-sent">
              <summary>{t("ai.job.sent", "What was sent to {host}", { host: job.providerHost || "?" })}</summary>
              <pre class="ai-pre">{job.sent}</pre>
            </details>
          )}
        </div>
      )}
    </li>
  );
}

function StatusChip(props: { status: JobStatus }) {
  const s = props.status;
  const tone = s === "done" ? " aip-status--good" : s === "error" ? " aip-status--bad" : s === "running" ? " aip-status--run" : "";
  return (
    <span class={`aip-status${tone}`} data-testid="ai-job-status">
      {s === "running" && <span class="ai-spinner aip-status__spin" aria-hidden="true" />}
      {statusLabel(s)}
    </span>
  );
}
