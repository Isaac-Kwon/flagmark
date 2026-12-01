// "Instructions and harness" part of the AI settings (docs/LLM.md A.7/A.8): the reviewer's own Ask instructions,
// exploration instructions, tool descriptions / availability and budgets. Only differences from the built-ins are stored.
import { lang, t } from "../app/i18n";
import { DEFAULT_ASK_SYSTEM, LANGUAGE_NAMES_EN } from "./tasks";
import { numPages } from "./docText";
import { docTools } from "./agent/docTools";
import { toolsText } from "./agent/transcript";
import type { Budget } from "./agent/types";
import type { AiAdapter } from "./config";
import {
  BUDGET_LIMITS,
  DEFAULT_BUDGETS,
  DEFAULT_EXPLORE_INSTRUCTIONS,
  MAX_TEMPLATE_CHARS,
  TEMPLATE_VARS,
  TOOL_NAMES,
  applyToolSettings,
  budgetFor,
  emptyHarness,
  exploreText,
  fillTemplate,
  harnessIsDefault,
  type HarnessSettings,
  type ToolName,
  type ToolOverride,
} from "./agent/harnessConfig";
import { harnessSettings, setHarness } from "./store";

const DUMMY_SRC = { numPages: () => 0, pageLines: async () => null, outline: async () => null };
const defaultSpecs = () => docTools(DUMMY_SRC).map((x) => x.spec);

/** Text equal to the default (ignoring trailing whitespace) or empty = not overridden. */
const norm = (text: string, def: string): string | null => {
  const v = text.replace(/\s+$/, "");
  return !v.trim() || v === def.replace(/\s+$/, "") ? null : v;
};

const vars = (names: readonly string[]) => names.map((n) => `{${n}}`).join(" ");

function TemplateField(props: {
  id: string;
  testid: string;
  label: string;
  hint: string;
  def: string;
  value: string | null;
  rows?: number;
  onSave: (v: string | null) => void;
}) {
  const { id, testid, label, hint, def, value, onSave } = props;
  return (
    <div class="ai-hn__field">
      <div class="ai-hn__head">
        <label class="set-label" for={id}>
          {label}
        </label>
        {value !== null && <span class="ai-hn__changed">{t("ai.harness.changed", "Changed")}</span>}
        {value !== null && (
          <button type="button" class="btn btn--sm" data-testid={`${testid}-reset`} onClick={() => onSave(null)}>
            {t("ai.harness.reset", "Reset")}
          </button>
        )}
      </div>
      <textarea
        id={id}
        class="field ai-hn__text"
        data-testid={testid}
        key={value ?? "default"}
        rows={props.rows ?? 6}
        maxLength={MAX_TEMPLATE_CHARS}
        spellcheck={false}
        defaultValue={value ?? def}
        onBlur={(e) => onSave(norm((e.currentTarget as HTMLTextAreaElement).value, def))}
      />
      <p class="set-hint">{hint}</p>
    </div>
  );
}

function setTool(h: HarnessSettings, name: ToolName, patch: Partial<ToolOverride>): HarnessSettings {
  const o: ToolOverride = { ...h.tools[name], ...patch };
  if (o.enabled !== false) delete o.enabled;
  if (!o.description) delete o.description;
  const tools = { ...h.tools };
  if (Object.keys(o).length) tools[name] = o;
  else delete tools[name];
  return { ...h, tools };
}

function setBudget(h: HarnessSettings, adapter: AiAdapter, field: keyof Budget, raw: string): HarnessSettings {
  const b = { ...h.budgets[adapter] };
  const n = Math.round(Number(raw));
  if (!raw.trim() || !Number.isFinite(n)) delete b[field];
  else {
    const { min, max } = BUDGET_LIMITS[field];
    const v = Math.min(max, Math.max(min, n));
    if (v === DEFAULT_BUDGETS[adapter][field]) delete b[field];
    else b[field] = v;
  }
  return { ...h, budgets: { ...h.budgets, [adapter]: b } };
}

const BUDGET_ROWS: { field: keyof Budget; label: () => string }[] = [
  { field: "maxToolTurns", label: () => t("ai.harness.bTurns", "Tool turns") },
  { field: "maxLines", label: () => t("ai.harness.bLines", "Lines read in total") },
  { field: "maxCallsPerTurn", label: () => t("ai.harness.bCalls", "Calls per turn") },
];
const ADAPTER_COLS: { adapter: AiAdapter; label: () => string }[] = [
  { adapter: "anthropic", label: () => t("ai.harness.colClaude", "Claude") },
  { adapter: "openai", label: () => t("ai.harness.colLocal", "Local and other (OpenAI-compatible)") },
];

export function AiHarnessSettings() {
  const h = harnessSettings.value;
  const specs = defaultSpecs();
  const update = (fn: (h: HarnessSettings) => HarnessSettings) => setHarness(fn);

  // Preview: the prompt as Ask would send it with exploration on (example values).
  const pages = numPages() || 12;
  const effective = applyToolSettings(docTools(DUMMY_SRC), h).map((x) => x.spec);
  const language = LANGUAGE_NAMES_EN[lang.value] ?? "English";
  const preview = [
    fillTemplate(h.askSystem ?? DEFAULT_ASK_SYSTEM, { language }),
    "",
    effective.length ? exploreText(h, { pages, maxLines: budgetFor(h, "anthropic").maxLines, tools: effective.map((x) => x.name) }) : "",
    effective.length ? "" : null,
    effective.length ? toolsText(effective) : "",
  ]
    .filter((x) => x !== null)
    .join("\n")
    .trimEnd();

  return (
    <details class="ai-hn" data-testid="ai-harness">
      <summary>{t("ai.harness.title", "Instructions and harness")}</summary>
      <p class="set-hint">
        {t("ai.harness.intro", "Advanced. The instructions, tools and limits the AI gets for Ask and Explain. Only what you change is saved; the rest follows the app’s defaults.")}
      </p>

      <TemplateField
        id="ai-hn-ask"
        testid="ai-harness-ask"
        label={t("ai.harness.ask", "Ask instructions")}
        hint={t("ai.harness.askHint", "Used for Ask and Explain, with or without exploration. Placeholders: {vars}. {language} is the interface language’s English name.", { vars: vars(TEMPLATE_VARS.askSystem) })}
        def={DEFAULT_ASK_SYSTEM}
        value={h.askSystem}
        rows={5}
        onSave={(v) => update((s) => ({ ...s, askSystem: v }))}
      />

      <TemplateField
        id="ai-hn-explore"
        testid="ai-harness-explore"
        label={t("ai.harness.explore", "Exploration instructions")}
        hint={t(
          "ai.harness.exploreHint",
          "Added when the AI may look through the document. Placeholders: {vars}. Citations are checked in the form [p.5 L12]; keep that format so citation links and checks keep working.",
          { vars: vars(TEMPLATE_VARS.exploreInstructions) },
        )}
        def={DEFAULT_EXPLORE_INSTRUCTIONS}
        value={h.exploreInstructions}
        rows={9}
        onSave={(v) => update((s) => ({ ...s, exploreInstructions: v }))}
      />

      <div class="ai-hn__field" role="group" aria-labelledby="ai-hn-tools-h">
        <p class="set-label" id="ai-hn-tools-h">
          {t("ai.harness.tools", "Tools")}
        </p>
        <p class="set-hint">{t("ai.harness.toolsHint", "Which tools the AI may use, and how each is described to it. When every tool is off, Ask answers without exploring.")}</p>
        <ul class="ai-hn__tools">
          {TOOL_NAMES.map((name) => {
            const spec = specs.find((x) => x.name === name);
            const o = h.tools[name];
            return (
              <li class="ai-hn__tool" key={name}>
                <div class="ai-hn__head">
                  <input
                    id={`ai-hn-tool-${name}`}
                    class="switch"
                    type="checkbox"
                    role="switch"
                    data-testid={`ai-harness-tool-${name}`}
                    checked={o?.enabled !== false}
                    onChange={(e) => update((s) => setTool(s, name, { enabled: (e.currentTarget as HTMLInputElement).checked ? undefined : false }))}
                  />
                  <label for={`ai-hn-tool-${name}`} class="ai-hn__name">
                    {name}
                  </label>
                  {o?.description && <span class="ai-hn__changed">{t("ai.harness.changed", "Changed")}</span>}
                  {o?.description && (
                    <button type="button" class="btn btn--sm" data-testid={`ai-harness-tool-reset-${name}`} onClick={() => update((s) => setTool(s, name, { description: undefined }))}>
                      {t("ai.harness.reset", "Reset")}
                    </button>
                  )}
                </div>
                <textarea
                  class="field ai-hn__text"
                  data-testid={`ai-harness-tool-desc-${name}`}
                  aria-label={t("ai.harness.toolDesc", "Description of {name}", { name })}
                  key={o?.description ?? "default"}
                  rows={3}
                  maxLength={MAX_TEMPLATE_CHARS}
                  spellcheck={false}
                  defaultValue={o?.description ?? spec?.description ?? ""}
                  onBlur={(e) => update((s) => setTool(s, name, { description: norm((e.currentTarget as HTMLTextAreaElement).value, spec?.description ?? "") ?? undefined }))}
                />
                <details class="ai-hn__schema">
                  <summary>{t("ai.harness.schema", "Arguments")}</summary>
                  <pre class="ai-hn__pre">{JSON.stringify(spec?.schema ?? {}, null, 2)}</pre>
                </details>
              </li>
            );
          })}
        </ul>
      </div>

      <div class="ai-hn__field" role="group" aria-labelledby="ai-hn-budgets-h">
        <div class="ai-hn__head">
          <p class="set-label" id="ai-hn-budgets-h">
            {t("ai.harness.budgets", "Budgets")}
          </p>
          {(Object.keys(h.budgets.anthropic).length > 0 || Object.keys(h.budgets.openai).length > 0) && (
            <button type="button" class="btn btn--sm" data-testid="ai-harness-budgets-reset" onClick={() => update((s) => ({ ...s, budgets: emptyHarness().budgets }))}>
              {t("ai.harness.reset", "Reset")}
            </button>
          )}
        </div>
        <p class="set-hint">{t("ai.harness.budgetsHint", "Limits for one exploring answer. Leave a field empty for the default (shown in grey).")}</p>
        <table class="ai-hn__budgets">
          <thead>
            <tr>
              <th scope="col">
                <span class="sr-only">{t("ai.harness.budgets", "Budgets")}</span>
              </th>
              {ADAPTER_COLS.map((c) => (
                <th scope="col" key={c.adapter}>
                  {c.label()}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {BUDGET_ROWS.map((r) => (
              <tr key={r.field}>
                <th scope="row">{r.label()}</th>
                {ADAPTER_COLS.map((c) => (
                  <td key={c.adapter}>
                    <input
                      class="field field--sm"
                      type="number"
                      inputMode="numeric"
                      data-testid={`ai-harness-budget-${c.adapter}-${r.field}`}
                      aria-label={`${r.label()} – ${c.label()}`}
                      key={String(h.budgets[c.adapter][r.field] ?? "")}
                      min={BUDGET_LIMITS[r.field].min}
                      max={BUDGET_LIMITS[r.field].max}
                      step={1}
                      placeholder={String(DEFAULT_BUDGETS[c.adapter][r.field])}
                      defaultValue={h.budgets[c.adapter][r.field] ?? ""}
                      onChange={(e) => update((s) => setBudget(s, c.adapter, r.field, (e.currentTarget as HTMLInputElement).value))}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <details class="ai-hn__preview" data-testid="ai-harness-preview">
        <summary>{t("ai.harness.preview", "What the AI gets")}</summary>
        <p class="set-hint">{t("ai.harness.previewHint", "An example with exploration on: the Ask instructions, the exploration instructions and the tools, as sent. The question and the page text follow.")}</p>
        <pre class="ai-hn__pre" tabIndex={0} aria-label={t("ai.harness.previewLabel", "Example of the instructions sent to the AI")}>
          {preview}
        </pre>
      </details>

      <button type="button" class="btn btn--sm" data-testid="ai-harness-reset-all" disabled={harnessIsDefault(h)} onClick={() => update(() => emptyHarness())}>
        {t("ai.harness.resetAll", "Reset all to defaults")}
      </button>
    </details>
  );
}
