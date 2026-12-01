// "AI per task" rows of the AI settings modal: each task can use its own provider and model (docs/LLM.md A.4).
import { useState } from "preact/hooks";
import { t } from "../app/i18n";
import { AI_TASK_KINDS, type AiTaskKind } from "./config";
import { listModels } from "./client";
import { providerLabel } from "./jobs";
import { aiConfig, defaultProvider, providerById, providerUsable, setTaskSetting, taskSetting } from "./store";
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
    </div>
  );
}
