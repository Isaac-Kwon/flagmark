// "AI per task" rows of the AI settings modal: each task can use its own provider and model (docs/LLM.md A.4).
import { useState } from "preact/hooks";
import { t } from "../app/i18n";
import { AI_TASK_KINDS, MAX_TRANSLATE_TARGETS, type AiTaskKind } from "./config";
import { TRANSLATE_LANGUAGES } from "./languages";
import { listModels } from "./client";
import { providerLabel } from "./jobs";
import { AiHarnessSettings } from "./AiHarnessSettings";
import { aiConfig, defaultProvider, exploreEnabled, providerById, providerUsable, setExplore, setTaskSetting, setTranslateTargets, taskSetting, translateTargets } from "./store";
import { taskName } from "./ui";
import "./aiTasks.css";

function TaskRow(props: { kind: AiTaskKind }) {
  const { kind } = props;
  const cfg = aiConfig.value;
  const s = taskSetting(kind);
  const chosen = s.use === "default" || s.use === "ask" ? null : providerById(s.use);
  const def = defaultProvider();
  const [models, setModels] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load(): Promise<void> {
    if (!chosen) return;
    setBusy(true);
    setErr(null);
    try {
      setModels(await listModels(chosen));
    } catch (e) {
      setErr(String((e as Error)?.message ?? e).slice(0, 80));
    } finally {
      setBusy(false);
    }
  }

  const saveModel = (v: string) => setTaskSetting(kind, { use: s.use, model: v.trim() });
  const listId = `ai-task-models-${kind}`;
  return (
    <li class="ai-task" data-testid={`ai-task-row-${kind}`}>
      <span class="ai-task__name">{taskName(kind)}</span>
      <select
        class="field field--sm ai-task__select"
        data-testid={`ai-task-${kind}`}
        aria-label={taskName(kind)}
        value={s.use}
        onChange={(e) => {
          setModels([]);
          setErr(null);
          setTaskSetting(kind, { use: (e.currentTarget as HTMLSelectElement).value, model: "" });
        }}
      >
        <option value="default">
          {def ? t("ai.set.taskDefault", "Default AI ({name})", { name: providerLabel(def) }) : t("ai.set.taskDefaultNone", "Default AI (none – ask)")}
        </option>
        <option value="ask">{t("ai.set.taskAsk", "Ask each time")}</option>
        {cfg.providers.map((p) => (
          <option value={p.id} key={p.id} disabled={!providerUsable(p)}>
            {providerUsable(p) ? providerLabel(p) : t("ai.provider.notReady", "{name} (not set up)", { name: providerLabel(p) })}
          </option>
        ))}
      </select>
      <span class="ai-task__model">
        <input
          class="field field--sm"
          type="text"
          key={`${kind}-${s.use}`}
          data-testid={`ai-task-model-${kind}`}
          aria-label={t("ai.set.taskModel", "Model for {task}", { task: taskName(kind) })}
          list={listId}
          autocomplete="off"
          spellcheck={false}
          disabled={!chosen}
          placeholder={chosen?.model ?? ""}
          defaultValue={s.model}
          onChange={(e) => saveModel((e.currentTarget as HTMLInputElement).value)}
        />
        <datalist id={listId}>
          {models.map((m) => (
            <option value={m} key={m} />
          ))}
        </datalist>
        <button type="button" class="btn btn--sm" data-testid={`ai-task-load-${kind}`} disabled={!chosen || busy} onClick={() => void load()}>
          {t("ai.set.loadModels", "Load models")}
        </button>
      </span>
      {err && (
        <span class="ai-error ai-task__err" role="alert" data-testid={`ai-task-error-${kind}`}>
          {err}
        </span>
      )}
    </li>
  );
}

/**
 * Preset Translate targets (up to two): each becomes a one-click "Translate → <language>" item in the AI menu and
 * the right-click menus, and comes first in the Translate window's language lists (the rest under "(Other)").
 */
function TranslateTargets() {
  const cur = translateTargets.value;
  const set = (i: number, code: string) => {
    const next = [...cur];
    if (code) next[i] = code;
    else next.splice(i, 1);
    setTranslateTargets(next.filter(Boolean));
  };
  // The second picker appears once the first is set.
  const slots = Math.min(MAX_TRANSLATE_TARGETS, cur.length + 1);
  return (
    <div class="ai-trt" role="group" aria-labelledby="ai-trt-h" data-testid="ai-translate-targets">
      <p class="set-label" id="ai-trt-h">
        {t("ai.set.trTargets", "Translation languages")}
      </p>
      <p class="set-hint">{t("ai.set.trTargetsHint", "Up to two languages to translate into with one click (Translate → …). Others stay in the Translate window under “(Other)”.")}</p>
      <div class="ai-trt__row">
        {Array.from({ length: slots }, (_, i) => (
          <select
            key={i}
            class="field field--sm"
            data-testid={`ai-translate-target-${i + 1}`}
            aria-label={t("ai.set.trTarget", "Translation language {n}", { n: i + 1 })}
            value={cur[i] ?? ""}
            onChange={(e) => set(i, (e.currentTarget as HTMLSelectElement).value)}
          >
            <option value="">{t("ai.set.trTargetNone", "None")}</option>
            {TRANSLATE_LANGUAGES.map((l) => (
              <option value={l.code} key={l.code} disabled={cur.includes(l.code) && cur[i] !== l.code}>
                {l.native}
              </option>
            ))}
          </select>
        ))}
      </div>
    </div>
  );
}

/**
 * Document exploration (docs/LLM.md A.7), off by default: Ask / Explain may search the PDF's text and read other
 * pages through tools. What the AI reads is then chosen by the model, so it is listed on the task card instead of
 * being shown before sending.
 */
function Explore() {
  return (
    <div class="ai-explore" data-testid="ai-explore-setting">
      <div class="ai-row">
        <input
          id="ai-explore"
          class="switch"
          type="checkbox"
          role="switch"
          data-testid="ai-explore"
          checked={exploreEnabled.value}
          onChange={(e) => setExplore((e.currentTarget as HTMLInputElement).checked)}
        />
        <label for="ai-explore">{t("ai.set.explore", "Let Ask and Explain look through the document")}</label>
      </div>
      <p class="set-hint">
        {t(
          "ai.set.exploreHint",
          "The AI may search the PDF text and read other pages (definitions, equations, figures, earlier sections) before it answers. The parts it reads are sent to the AI and listed on the task card. Works best with Claude; some local models do not support it, and then the AI answers from the page around the quote.",
        )}
      </p>
    </div>
  );
}

export function AiTaskSettings() {
  if (!aiConfig.value.providers.length) return null;
  return (
    <div class="ai-tasks" data-testid="ai-tasks">
      <p class="set-label">{t("ai.set.tasksHeading", "AI per task")}</p>
      <p class="set-hint">{t("ai.set.tasksHint", "Each task can use its own AI and model; by default it follows the default AI.")}</p>
      <ul class="ai-tasks__list">
        {AI_TASK_KINDS.map((k) => (
          <TaskRow kind={k} key={k} />
        ))}
      </ul>
      <TranslateTargets />
      <Explore />
      <AiHarnessSettings />
    </div>
  );
}
