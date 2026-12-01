// Shared pieces of the AI dialogs (docs/LLM.md A.4): provider picker, a run hook with streaming + cancel,
// error messages with setup hints, and the "what will be sent" preview.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { t } from "../app/i18n";
import { openDialog } from "../notes/dialog";
import { AiError, isAbort, mayBeCors, type AiErrorKind } from "./client";
import { isLoopbackUrl, type AiProvider, type AiTaskKind } from "./config";
import { aiConfig, providerById, providerUsable, setTaskSetting, taskProvider, usableProviders, withTaskModel } from "./store";
import { providerLabel } from "./jobs";
import { viaShell } from "./transport";
import "./ai.css";

export { providerLabel, providerUsable };

/** Opens AI settings (its own modal, AiSettingsDialog.tsx). */
export function openAiSettings(): void {
  void import("./AiSettingsDialog").then((m) => m.openAiSettingsDialog());
}

/** Name of a task for labels ("Polish comment"…). */
export function taskName(kind: AiTaskKind): string {
  switch (kind) {
    case "polish":
      return t("ai.task.polish", "Polish comment");
    case "ask":
      return t("ai.task.ask", "Ask about a quote");
    case "translate":
      return t("ai.task.translate", "Translate");
    case "check":
      return t("ai.task.check", "Check comments");
    case "draft":
      return t("ai.task.draft", "Suggest comments");
  }
}

/**
 * Provider choice of one AI task window: starts at the task's AI (its own provider and model, else the default),
 * or at none when it asks every time (the user then has to pick one before the task can run). Picking the
 * task's own provider keeps its model override.
 */
export function useProviderChoice(kind: AiTaskKind): [AiProvider | null, (id: string | null) => void] {
  const [id, setId] = useState<string | null>(() => taskProvider(kind)?.id ?? null);
  const p = providerById(id);
  return [providerUsable(p) ? withTaskModel(kind, p) : null, setId];
}

/**
 * Provider picker for an AI task window. Starts on "Choose…" when the task asks every time. Providers that are
 * not set up completely are listed but disabled. Labels show the model the task would use.
 */
export function ProviderSelect(props: { kind: AiTaskKind; value: AiProvider | null; onChange: (id: string | null) => void; disabled?: boolean }) {
  const cfg = aiConfig.value;
  if (!cfg.providers.length) return null;
  return (
    <label class="ai-provider">
      <span class="ai-provider__label">{t("ai.provider", "AI")}</span>
      <select
        class="field field--sm"
        data-testid="ai-provider"
        disabled={props.disabled}
        value={props.value?.id ?? ""}
        aria-invalid={!props.value}
        onChange={(e) => props.onChange((e.currentTarget as HTMLSelectElement).value || null)}
      >
        {!props.value && <option value="">{t("ai.provider.choose", "Choose an AI…")}</option>}
        {cfg.providers.map((p) => {
          const label = providerLabel(withTaskModel(props.kind, p));
          return (
            <option value={p.id} key={p.id} disabled={!providerUsable(p)}>
              {providerUsable(p) ? label : t("ai.provider.notReady", "{name} (not set up)", { name: label })}
            </option>
          );
        })}
      </select>
    </label>
  );
}

/**
 * Provider for a task started without a window of its own (Polish, the quick Ask presets, Suggest for a page):
 * the task's AI (own setting, else the default) when it can run, else a small dialog asks which to use (and can
 * remember the answer for that task). Null = cancelled or nothing usable (settings opened).
 */
export async function chooseProvider(kind: AiTaskKind, taskTitle: string): Promise<AiProvider | null> {
  const ready = taskProvider(kind);
  if (ready) return ready;
  if (!usableProviders.peek().length) {
    openAiSettings();
    return null;
  }
  const r = await openDialog<{ id: string; remember: boolean }>(
    t("ai.choose.title", "Which AI should do this?"),
    (close) => <ChooseProviderBody task={taskTitle} kind={kind} close={close} />,
    { medium: true },
  );
  const p = providerById(r?.id);
  if (!r || !providerUsable(p)) return null;
  if (r.remember) setTaskSetting(kind, { use: p.id, model: "" });
  return withTaskModel(kind, p);
}

function ChooseProviderBody(props: { task: string; kind: AiTaskKind; close: (r: { id: string; remember: boolean } | null) => void }) {
  const list = usableProviders.value;
  const [id, setId] = useState<string>(list[0]?.id ?? "");
  const [remember, setRemember] = useState(false);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        props.close(id ? { id, remember } : null);
      }}
    >
      <div class="dlg-body" data-testid="ai-choose">
        <p>{t("ai.choose.msg2", "Choose the AI for “{task}”.", { task: props.task })}</p>
        <div class="ai-choose" role="radiogroup">
          {list.map((p, i) => (
            <label class="ai-choose__item" key={p.id}>
              <input type="radio" name="ai-choose" value={p.id} checked={id === p.id} data-autofocus={i === 0 ? "" : undefined} onChange={() => setId(p.id)} />
              <span>
                <strong>{p.name}</strong>
                {p.model ? ` · ${p.model}` : ""}
              </span>
            </label>
          ))}
        </div>
        <label class="ai-choose__remember">
          <input type="checkbox" data-testid="ai-choose-remember" checked={remember} onChange={(e) => setRemember((e.currentTarget as HTMLInputElement).checked)} />{" "}
          {t("ai.choose.remember", "Always use it for “{task}”", { task: taskName(props.kind) })}
        </label>
        <p class="ai-note">
          {t("ai.choose.hint2", "You can set the AI for each task in the AI settings.")}{" "}
          <button type="button" class="btn btn--link" onClick={openAiSettings}>
            {t("ai.menu.settings", "AI settings…")}
          </button>
        </p>
      </div>
      <div class="dlg-actions">
        <button type="button" class="btn" onClick={() => props.close(null)}>
          {t("common.cancel", "Cancel")}
        </button>
        <button type="submit" class="btn btn--primary" data-testid="ai-choose-run" disabled={!id}>
          {t("ai.choose.run", "Run")}
        </button>
      </div>
    </form>
  );
}

export interface RunState {
  running: boolean;
  /** Streamed text so far (plain-text tasks). */
  text: string;
  error: AiError | null;
  usage: { model: string; input: number; output: number } | null;
  /** Progress line for multi-request tasks ("Part 2 of 5"). */
  progress: string | null;
}

const idle: RunState = { running: false, text: "", error: null, usage: null, progress: null };

export interface RunControls {
  signal: AbortSignal;
  onText: (text: string) => void;
  setProgress: (p: string | null) => void;
  addUsage: (u: { model: string; input: number; output: number } | null) => void;
}

/** Runs one AI task at a time; cancels it when the dialog unmounts. */
export function useAiRun() {
  const [state, setState] = useState<RunState>(idle);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);

  async function run<T>(task: (c: RunControls) => Promise<T>): Promise<T | null> {
    ctrl.current?.abort();
    const ac = new AbortController();
    ctrl.current = ac;
    setState({ ...idle, running: true });
    const live = () => ctrl.current === ac;
    try {
      const out = await task({
        signal: ac.signal,
        onText: (text) => live() && setState((s) => ({ ...s, text })),
        setProgress: (progress) => live() && setState((s) => ({ ...s, progress })),
        addUsage: (u) =>
          u &&
          live() &&
          setState((s) => ({
            ...s,
            usage: s.usage ? { model: u.model, input: s.usage.input + u.input, output: s.usage.output + u.output } : u,
          })),
      });
      if (live()) setState((s) => ({ ...s, running: false, progress: null }));
      return out;
    } catch (e) {
      if (live()) {
        const err = e instanceof AiError ? e : isAbort(e) ? new AiError("aborted", "Cancelled") : new AiError("badResponse", String((e as Error)?.message ?? e));
        setState((s) => ({ ...s, running: false, progress: null, error: err }));
      }
      return null;
    } finally {
      if (live()) ctrl.current = null;
    }
  }

  return {
    state,
    run,
    cancel: () => ctrl.current?.abort(),
    reset: () => setState(idle),
  };
}

/**
 * Human message for an AI error, with setup hints where they help. Takes an AiError or its plain-JSON form (a job's
 * error, jobs.ts JobError); `provider` may be null (the AI panel window may not know it): no network hints then.
 */
export function AiErrorView(props: { error: { kind: AiErrorKind; message: string }; provider: AiProvider | null }) {
  const { error: e, provider: p } = props;
  if (e.kind === "aborted") return <p class="ai-note" data-testid="ai-cancelled">{t("ai.cancelled", "Cancelled.")}</p>;
  let msg: ComponentChildren;
  switch (e.kind) {
    case "config":
      msg = (
        <>
          {t("ai.err.config", "This provider is not set up completely (address, model or API key).")}{" "}
          <button type="button" class="btn btn--link" onClick={openAiSettings}>
            {t("ai.openSettings", "Open AI settings")}
          </button>
        </>
      );
      break;
    case "auth":
      msg = t("ai.err.auth", "The server rejected the API key ({detail}).", { detail: e.message });
      break;
    case "refusal":
      msg = t("ai.err.refusal", "The model declined this request.");
      break;
    case "http":
      msg = t("ai.err.http", "The server returned an error: {detail}", { detail: e.message });
      break;
    case "badResponse":
      msg = t("ai.err.bad", "Unexpected answer: {detail}", { detail: e.message });
      break;
    default:
      msg = t("ai.err.network", "Could not reach the server ({detail}).", { detail: e.message });
  }
  return (
    <div class="ai-error" role="alert" data-testid="ai-error">
      <p>{msg}</p>
      {p && mayBeCors(e instanceof AiError ? e : new AiError(e.kind, e.message), p) && <NetworkHints provider={p} />}
    </div>
  );
}

/** Browser-only reasons a local server is unreachable (A.3). */
export function NetworkHints(props: { provider: AiProvider }) {
  const origin = typeof location !== "undefined" ? location.origin : "";
  const p = props.provider;
  let plainHttpRemote = false;
  try {
    plainHttpRemote = new URL(p.baseUrl).protocol === "http:" && !isLoopbackUrl(p.baseUrl);
  } catch {
    /* invalid URL: the config check reports it */
  }
  if (viaShell) return null;
  return (
    <div class="ai-hints" data-testid="ai-cors-hint">
      {plainHttpRemote ? (
        <p>{t("ai.hint.plainHttp", "This page can reach plain http:// servers only on this computer (localhost). Use an https:// address, or the desktop app.")}</p>
      ) : (
        <>
          <p>{t("ai.hint.cors", "A local server has to allow this page's address. Start it with:")}</p>
          <pre class="ai-pre">{`# Ollama\nOLLAMA_ORIGINS=${origin}\n\n# LocalAI\nCORS=true\nCORS_ALLOW_ORIGINS=${origin}`}</pre>
          <p>{t("ai.hint.lna", "The browser may also ask whether this site may access devices on your local network: allow it.")}</p>
        </>
      )}
    </div>
  );
}

export function UsageLine(props: { usage: RunState["usage"] }) {
  const u = props.usage;
  if (!u) return null;
  return (
    <p class="ai-usage" data-testid="ai-usage">
      {t("ai.usage", "{model} · {input} input / {output} output tokens", { model: u.model, input: u.input.toLocaleString(), output: u.output.toLocaleString() })}
    </p>
  );
}

/** Collapsed view of exactly what goes to the provider. */
export function SentPreview(props: { provider: AiProvider | null; text: string }) {
  let host = "";
  try {
    host = props.provider ? new URL(props.provider.baseUrl).host : "";
  } catch {
    host = props.provider?.baseUrl ?? "";
  }
  return (
    <details class="ai-sent" data-testid="ai-sent">
      <summary>{t("ai.sent", "What will be sent to {host}", { host: host || "?" })}</summary>
      <pre class="ai-pre">{props.text}</pre>
    </details>
  );
}

/** Running indicator with a Cancel button. */
export function RunningLine(props: { state: RunState; cancel: () => void }) {
  if (!props.state.running) return null;
  return (
    <div class="ai-running" data-testid="ai-running">
      <span class="ai-spinner" aria-hidden="true" />
      <span>{props.state.progress ?? t("ai.working", "Working…")}</span>
      <button type="button" class="btn btn--sm" data-testid="ai-cancel" onClick={props.cancel}>
        {t("common.cancel", "Cancel")}
      </button>
    </div>
  );
}

/** Shown in a task window when no provider can run it (none set up, or the chosen one is incomplete). */
export function NeedsProvider() {
  if (usableProviders.value.length) return null;
  const cfg = aiConfig.value;
  return (
    <div class="ai-error" data-testid="ai-needs-provider">
      <p>
        {cfg.providers.length
          ? t("ai.needsKey2", "None of your AI providers is set up completely (address, model and, for Claude, an API key).")
          : t("ai.needsProvider", "No AI provider is set up yet.")}
      </p>
      <button type="button" class="btn" onClick={openAiSettings}>
        {t("ai.openSettings", "Open AI settings")}
      </button>
    </div>
  );
}
