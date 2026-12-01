// Settings ▸ AI (docs/LLM.md A.1–A.3): provider list and an inline add/edit form.
import { useEffect, useRef, useState } from "preact/hooks";
import { t } from "../app/i18n";
import { choiceDialog } from "../notes/dialog";
import { AiError, listModels } from "./client";
import {
  AI_PRESETS,
  MAX_INPUT_CHARS,
  MIN_INPUT_CHARS,
  isLoopbackUrl,
  isValidBaseUrl,
  maskKey,
  normalizeBaseUrl,
  providerFromPreset,
  type AiPreset,
  type AiProvider,
} from "./config";
import { aiConfig, hasKey, removeProvider, saveProvider, setDefaultProvider, shellAi } from "./store";
import { AiErrorView, aiSettingsRequest } from "./ui";
import "./ai.css";

interface Draft {
  provider: AiProvider;
  isNew: boolean;
  /** Typed key; "" in edit mode = keep the stored one. */
  key: string;
  /** "Remove key" was pressed. */
  forgetKey: boolean;
}

type Probe = { kind: "ok"; n: number } | { kind: "error"; error: AiError } | { kind: "busy" } | null;

function toAiError(e: unknown): AiError {
  return e instanceof AiError ? e : new AiError("badResponse", String((e as Error)?.message ?? e));
}

function presetLabel(p: AiPreset): string {
  return p.id === "custom" ? t("ai.set.presetCustom", "OpenAI-compatible") : p.name;
}

function keyStatus(p: AiProvider): string {
  if (!hasKey(p)) return t("ai.set.noKey", "no key");
  return shellAi ? t("ai.set.keyStored", "key stored") : maskKey(p.apiKey);
}

export function AiSettingsSection() {
  const cfg = aiConfig.value;
  const root = useRef<HTMLElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [probe, setProbe] = useState<Probe>(null);
  const [models, setModels] = useState<string[]>([]);
  const [urlError, setUrlError] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (aiSettingsRequest.value) {
      root.current?.scrollIntoView?.({ block: "start" });
      aiSettingsRequest.value = false;
    }
  }, []);

  function open(d: Draft): void {
    setDraft(d);
    setProbe(null);
    setModels([]);
    setUrlError(false);
    setSaveError(null);
  }
  const addPreset = (preset: AiPreset) => open({ provider: providerFromPreset(preset), isNew: true, key: "", forgetKey: false });
  const edit = (p: AiProvider) => open({ provider: { ...p }, isNew: false, key: "", forgetKey: false });
  const patch = (changes: Partial<AiProvider>) => setDraft((d) => (d ? { ...d, provider: { ...d.provider, ...changes } } : d));

  async function onRemove(p: AiProvider): Promise<void> {
    const choice = await choiceDialog({
      title: t("ai.set.removeTitle", "Remove this provider?"),
      message: <p>{t("ai.set.removeMsg", "Remove {name} and its API key from this device?", { name: p.name })}</p>,
      buttons: [
        { id: "remove", label: t("ai.set.remove", "Remove") },
        { id: "keep", label: t("common.cancel", "Cancel"), primary: true },
      ],
    });
    if (choice !== "remove") return;
    await removeProvider(p.id);
    if (draft?.provider.id === p.id) setDraft(null);
  }

  /** The key to send: typed one, else (browser) the stored one unless it was removed. */
  function effectiveKey(d: Draft): string {
    if (d.key.trim()) return d.key.trim();
    return d.forgetKey ? "" : d.provider.apiKey;
  }

  /** Provider as the form describes it (key included in the browser only). */
  function formProvider(d: Draft): AiProvider {
    return { ...d.provider, baseUrl: normalizeBaseUrl(d.provider.baseUrl), apiKey: shellAi ? "" : effectiveKey(d) };
  }

  function keyArg(d: Draft): string | null | undefined {
    if (d.key.trim()) return d.key.trim();
    return d.forgetKey ? null : undefined;
  }

  /** Persist the draft (shared by Save and, in the shell, the connection test). */
  async function persist(d: Draft): Promise<boolean> {
    const p = formProvider(d);
    p.maxInputChars = Math.min(MAX_INPUT_CHARS, Math.max(MIN_INPUT_CHARS, Math.round(p.maxInputChars) || MIN_INPUT_CHARS));
    p.name = p.name.trim() || presetLabel(AI_PRESETS.find((x) => x.id === p.preset) ?? AI_PRESETS[AI_PRESETS.length - 1]);
    p.model = p.model.trim();
    const r = await saveProvider(p, keyArg(d));
    if (!r.ok) {
      setSaveError(r.detail);
      return false;
    }
    setSaveError(null);
    // After saving in the shell the key lives in the main process: the form no longer holds it.
    setDraft({ provider: p, isNew: false, key: "", forgetKey: false });
    return true;
  }

  function checkUrl(d: Draft): boolean {
    const ok = isValidBaseUrl(d.provider.baseUrl);
    setUrlError(!ok);
    return ok;
  }

  async function runProbe(d: Draft, thenModels: boolean): Promise<void> {
    if (!checkUrl(d)) return;
    setProbe({ kind: "busy" });
    try {
      let target = formProvider(d);
      if (shellAi) {
        // The shell holds the key: it has to be saved before the main process can use it.
        if (!(await persist(d))) {
          setProbe(null);
          return;
        }
        target = { ...target };
      }
      const ids = await listModels(target);
      if (thenModels) setModels(ids);
      setProbe({ kind: "ok", n: ids.length });
    } catch (e) {
      setProbe({ kind: "error", error: toAiError(e) });
    }
  }

  async function onSave(): Promise<void> {
    if (!draft || !checkUrl(draft)) return;
    setSaving(true);
    try {
      if (await persist(draft)) setDraft(null);
    } finally {
      setSaving(false);
    }
  }

  const keyExists = (d: Draft) => (shellAi ? hasKey(d.provider) : d.provider.apiKey.trim() !== "") && !d.forgetKey;
  const plainHttpRemote = (d: Draft) => {
    if (shellAi) return false;
    const u = normalizeBaseUrl(d.provider.baseUrl);
    return u.startsWith("http://") && isValidBaseUrl(u) && !isLoopbackUrl(u);
  };

  return (
    <section class="set-section" aria-labelledby="set-h-ai" data-testid="set-ai" ref={root}>
      <h3 class="set-heading" id="set-h-ai">
        {t("settings.ai", "AI")}
      </h3>
      <p class="set-hint set-hint--block">
        {t("ai.set.intro", "Optional. Use your own API key or a local model (Ollama, LocalAI). Text you choose to send goes directly from this device to that provider; there is no app server.")}
      </p>
      <p class="set-hint set-hint--block" data-testid="ai-key-note">
        {shellAi
          ? t("ai.set.keyShell", "API keys are encrypted with the system keychain and never reach this page.")
          : t("ai.set.keyWarning", "API keys are stored in this browser and can be read by other apps on the same domain. Use a key with a spending limit.")}
      </p>

      {cfg.providers.length > 0 && (
        <ul class="ai-set-list" role="radiogroup" aria-label={t("ai.set.providers", "AI providers")}>
          {cfg.providers.map((p) => (
            <li class="ai-set-item" key={p.id} data-testid={`ai-item-${p.id}`}>
              <label class="ai-set-item__default">
                <input
                  type="radio"
                  name="ai-default"
                  data-testid={`ai-default-${p.id}`}
                  checked={cfg.defaultId === p.id}
                  onChange={() => setDefaultProvider(p.id)}
                />{" "}
                {t("ai.set.default", "Default")}
                <span class="sr-only"> {p.name}</span>
              </label>
              <div class="ai-set-item__name">
                <strong>{p.name}</strong>
                {p.model ? ` · ${p.model}` : ""}
                <small>{p.baseUrl}</small>
              </div>
              <span class="ai-badge" data-testid={`ai-keystatus-${p.id}`}>
                {keyStatus(p)}
              </span>
              <button type="button" class="btn btn--sm" data-testid={`ai-edit-${p.id}`} onClick={() => edit(p)}>
                {t("ai.set.edit", "Edit")}
              </button>
              <button type="button" class="btn btn--sm btn--danger" data-testid={`ai-remove-${p.id}`} onClick={() => void onRemove(p)}>
                {t("ai.set.remove", "Remove")}
              </button>
            </li>
          ))}
        </ul>
      )}

      {!draft && (
        <div>
          <p class="set-label">{t("ai.set.add", "Add provider")}</p>
          <div class="ai-presets">
            {AI_PRESETS.map((p) => (
              <button type="button" class="btn btn--sm" key={p.id} data-testid={`ai-add-${p.id}`} onClick={() => addPreset(p)}>
                {presetLabel(p)}
              </button>
            ))}
          </div>
        </div>
      )}

      {draft && (
        <form
          class="ai-set-form"
          data-testid="ai-form"
          onSubmit={(e) => {
            e.preventDefault();
            void onSave();
          }}
        >
          <label for="ai-f-name">
            {t("ai.set.name", "Name")}
            <input id="ai-f-name" class="field" type="text" data-testid="ai-f-name" value={draft.provider.name} onInput={(e) => patch({ name: (e.currentTarget as HTMLInputElement).value })} />
          </label>
          <label for="ai-f-url">
            {t("ai.set.url", "Base URL")}
            <input
              id="ai-f-url"
              class="field"
              type="url"
              data-testid="ai-f-url"
              aria-invalid={urlError}
              aria-describedby={urlError ? "ai-f-url-err" : undefined}
              autocomplete="off"
              spellcheck={false}
              value={draft.provider.baseUrl}
              onInput={(e) => {
                patch({ baseUrl: (e.currentTarget as HTMLInputElement).value });
                setUrlError(false);
              }}
            />
          </label>
          {urlError && (
            <p class="ai-error" id="ai-f-url-err" role="alert" data-testid="ai-f-url-error">
              {t("ai.set.urlInvalid", "Enter a full address starting with http:// or https://.")}
            </p>
          )}
          {plainHttpRemote(draft) && (
            <p class="ai-note" data-testid="ai-plain-http">
              {t("ai.hint.plainHttp", "This page can reach plain http:// servers only on this computer (localhost). Use an https:// address, or the desktop app.")}
            </p>
          )}
          <label for="ai-f-key">
            {t("ai.set.key", "API key")}
            <input
              id="ai-f-key"
              class="field"
              type="password"
              data-testid="ai-f-key"
              autocomplete="off"
              spellcheck={false}
              placeholder={!draft.isNew && keyExists(draft) ? (shellAi ? t("ai.set.keyStored", "key stored") : maskKey(draft.provider.apiKey)) : ""}
              value={draft.key}
              onInput={(e) => setDraft({ ...draft, key: (e.currentTarget as HTMLInputElement).value, forgetKey: false })}
            />
          </label>
          {!draft.isNew && keyExists(draft) && (
            <div class="ai-row">
              <span class="set-hint">{t("ai.set.keyKeep", "Leave empty to keep the current key.")}</span>
              <button type="button" class="btn btn--sm" data-testid="ai-f-forget" onClick={() => setDraft({ ...draft, key: "", forgetKey: true })}>
                {t("ai.set.removeKey", "Remove key")}
              </button>
            </div>
          )}
          {draft.forgetKey && <p class="ai-note">{t("ai.set.keyWillRemove", "The key will be removed when you save.")}</p>}
          {!shellAi && (
            <div class="ai-row">
              <input
                id="ai-f-remember"
                class="switch"
                type="checkbox"
                role="switch"
                data-testid="ai-f-remember"
                checked={draft.provider.rememberKey}
                onChange={(e) => patch({ rememberKey: (e.currentTarget as HTMLInputElement).checked })}
              />
              <label for="ai-f-remember">{t("ai.set.remember", "Remember the key on this device")}</label>
            </div>
          )}
          <label for="ai-f-model">
            {t("ai.set.model", "Model")}
            <input
              id="ai-f-model"
              class="field"
              type="text"
              data-testid="ai-f-model"
              list="ai-f-models"
              autocomplete="off"
              spellcheck={false}
              value={draft.provider.model}
              onInput={(e) => patch({ model: (e.currentTarget as HTMLInputElement).value })}
            />
          </label>
          <datalist id="ai-f-models">
            {models.map((m) => (
              <option value={m} key={m} />
            ))}
          </datalist>
          <label for="ai-f-max">
            {t("ai.set.maxChars", "Max characters per request")}
            <input
              id="ai-f-max"
              class="field"
              type="number"
              data-testid="ai-f-max"
              min={MIN_INPUT_CHARS}
              max={MAX_INPUT_CHARS}
              step={1000}
              value={draft.provider.maxInputChars}
              onInput={(e) => patch({ maxInputChars: Number((e.currentTarget as HTMLInputElement).value) })}
            />
          </label>
          <p class="set-hint">{t("ai.set.maxCharsHint", "Longer texts are split into several requests. Local models often have a small context window.")}</p>

          <div class="ai-row">
            <button type="button" class="btn btn--sm" data-testid="ai-f-test" disabled={probe?.kind === "busy"} onClick={() => void runProbe(draft, false)}>
              {t("ai.set.test", "Test connection")}
            </button>
            <button type="button" class="btn btn--sm" data-testid="ai-f-load" disabled={probe?.kind === "busy"} onClick={() => void runProbe(draft, true)}>
              {t("ai.set.loadModels", "Load models")}
            </button>
            <span role="status" aria-live="polite">
              {probe?.kind === "busy" && <span class="ai-note">{t("ai.working", "Working…")}</span>}
              {probe?.kind === "ok" && (
                <span class="ai-ok" data-testid="ai-f-result">
                  {t("ai.set.connected", "Connected · {n} models", { n: probe.n })}
                </span>
              )}
            </span>
          </div>
          {probe?.kind === "error" && <AiErrorView error={probe.error} provider={formProvider(draft)} />}
          {saveError && (
            <p class="ai-error" role="alert" data-testid="ai-f-save-error">
              {saveError}
            </p>
          )}

          <div class="ai-row">
            <button type="submit" class="btn btn--primary" data-testid="ai-f-save" disabled={saving}>
              {t("common.save", "Save")}
            </button>
            <button type="button" class="btn" data-testid="ai-f-cancel" onClick={() => setDraft(null)}>
              {t("common.cancel", "Cancel")}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
