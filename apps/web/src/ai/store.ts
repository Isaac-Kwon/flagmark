// AI provider store (docs/LLM.md A.2). PWA: providers and keys in localStorage `pdf-reviewer:ai` (keys of providers
// with "remember" off stay in memory only). Electron shell with `pdfReviewerShell.ai`: the same JSON without keys;
// keys are handed to the main process (safeStorage) and requests go through it (transport.ts).
import { computed, signal } from "@preact/signals";
import { electronShell } from "../platform/electron";
import type { HarnessSettings } from "./agent/harnessConfig";
import {
  AI_STORAGE_KEY,
  cleanTranslateTargets,
  emptyAiConfig,
  normalizeBaseUrl,
  parseAiConfig,
  serializeAiConfig,
  type AiConfig,
  type AiProvider,
  type AiQuickAccess,
  type AiTaskKind,
  type AiTaskSetting,
} from "./config";

/** The shell's AI bridge, or null in a browser / older shell. */
export const shellAi = electronShell?.ai ?? null;

function readStored(): string | null {
  try {
    return localStorage.getItem(AI_STORAGE_KEY);
  } catch {
    return null;
  }
}

export const aiConfig = signal<AiConfig>(typeof localStorage === "undefined" ? emptyAiConfig() : parseAiConfig(readStored()));

/** Electron: ids of providers whose key the main process holds. */
const shellKeyed = signal<ReadonlySet<string>>(new Set());

/** At least one provider is configured: the AI menu shows its commands (A.4). */
export const aiConfigured = computed(() => aiConfig.value.providers.length > 0);

/** The default provider, or null when none is chosen ("ask each time") or none exists. */
export function defaultProvider(): AiProvider | null {
  const cfg = aiConfig.value;
  return cfg.providers.find((p) => p.id === cfg.defaultId) ?? null;
}

/** The provider can serve requests: address, model and (Claude) a key. */
export function providerUsable(p: AiProvider | null | undefined): p is AiProvider {
  return !!p && !!p.model && !!p.baseUrl && (p.adapter !== "anthropic" || hasKey(p));
}

/** Providers that can serve requests now. */
export const usableProviders = computed(() => aiConfig.value.providers.filter((p) => providerUsable(p)));

/**
 * Quick access (right-click menu / button at the selection) is offered: switched on in AI settings and at least
 * one provider can serve requests. Otherwise AI is reached through the AI menu and its shortcuts only.
 */
export const quickContextMenu = computed(() => aiConfig.value.quickAccess.contextMenu && usableProviders.value.length > 0);
export const quickSelection = computed(() => aiConfig.value.quickAccess.selection && usableProviders.value.length > 0);

export function providerById(id: string | null | undefined): AiProvider | null {
  return aiConfig.value.providers.find((p) => p.id === id) ?? null;
}

/** The provider has a key available for requests (stored, or typed in this session). */
export function hasKey(p: AiProvider): boolean {
  return shellAi ? shellKeyed.value.has(p.id) : p.apiKey.trim() !== "";
}

function persist(cfg: AiConfig): void {
  aiConfig.value = cfg;
  try {
    localStorage.setItem(AI_STORAGE_KEY, serializeAiConfig(cfg, !!shellAi));
  } catch {
    /* storage unavailable: this page only */
  }
}

export type SaveOutcome = { ok: true; keyPersisted: boolean } | { ok: false; detail: string };

/**
 * Add or replace a provider. `key`: string = set, null = forget, undefined = keep.
 * In the shell the key goes to the main process; in a browser it is stored with the provider.
 */
export async function saveProvider(p: AiProvider, key?: string | null): Promise<SaveOutcome> {
  const clean: AiProvider = { ...p, baseUrl: normalizeBaseUrl(p.baseUrl) };
  let keyPersisted = true;
  if (shellAi) {
    const r = await shellAi.saveProvider({ id: clean.id, baseUrl: clean.baseUrl, key: key === undefined ? undefined : key === null ? null : key.trim() });
    if (!r.ok) return { ok: false, detail: r.detail };
    keyPersisted = r.persisted;
    const next = new Set(shellKeyed.peek());
    if (r.hasKey) next.add(clean.id);
    else next.delete(clean.id);
    shellKeyed.value = next;
    clean.apiKey = "";
  } else {
    const prev = providerById(clean.id);
    clean.apiKey = key === undefined ? (prev?.apiKey ?? "") : key === null ? "" : key.trim();
    keyPersisted = clean.rememberKey;
  }
  const cfg = aiConfig.peek();
  const exists = cfg.providers.some((x) => x.id === clean.id);
  const providers = exists ? cfg.providers.map((x) => (x.id === clean.id ? clean : x)) : [...cfg.providers, clean];
  // The first provider becomes the default; later ones keep the user's choice (which may be "none").
  const defaultId = cfg.providers.length === 0 && !exists ? clean.id : cfg.defaultId && providers.some((x) => x.id === cfg.defaultId) ? cfg.defaultId : null;
  persist({ ...cfg, providers, defaultId });
  return { ok: true, keyPersisted };
}

export async function removeProvider(id: string): Promise<void> {
  if (shellAi) {
    await shellAi.removeProvider(id);
    const next = new Set(shellKeyed.peek());
    next.delete(id);
    shellKeyed.value = next;
  }
  const cfg = aiConfig.peek();
  const providers = cfg.providers.filter((p) => p.id !== id);
  // Tasks set to the removed provider follow the default AI again.
  const tasks = Object.fromEntries(Object.entries(cfg.tasks).filter(([, v]) => v?.use !== id));
  persist({ ...cfg, providers, defaultId: cfg.defaultId === id ? null : cfg.defaultId, tasks });
}

/** Set the default provider; null = none ("ask each time"). */
export function setDefaultProvider(id: string | null): void {
  const cfg = aiConfig.peek();
  if (id === null || cfg.providers.some((p) => p.id === id)) persist({ ...cfg, defaultId: id });
}

/** The setting of one task (follows the default AI when not set). */
export function taskSetting(kind: AiTaskKind): AiTaskSetting {
  return aiConfig.value.tasks[kind] ?? { use: "default", model: "" };
}

/** Set (or with use "default", clear) a task's provider / model. */
export function setTaskSetting(kind: AiTaskKind, setting: AiTaskSetting): void {
  const cfg = aiConfig.peek();
  const tasks = { ...cfg.tasks };
  if (setting.use === "default") delete tasks[kind];
  else tasks[kind] = { use: setting.use, model: setting.use === "ask" ? "" : setting.model.trim() };
  persist({ ...cfg, tasks });
}

/** `p` with the task's model override applied when the task is set to that provider. */
export function withTaskModel(kind: AiTaskKind, p: AiProvider): AiProvider {
  const s = taskSetting(kind);
  return s.use === p.id && s.model ? { ...p, model: s.model } : p;
}

/**
 * The AI a task runs on without asking: its own provider (with its model), else the default AI. Null = ask (set
 * to "ask", no default, or the chosen provider is not set up completely).
 */
export function taskProvider(kind: AiTaskKind): AiProvider | null {
  const s = taskSetting(kind);
  if (s.use === "ask") return null;
  const p = s.use === "default" ? defaultProvider() : providerById(s.use);
  return providerUsable(p) ? withTaskModel(kind, p) : null;
}

/** Preset Translate targets (cleaned: known codes, distinct, at most two). */
export const translateTargets = computed(() => aiConfig.value.translateTargets);

export function setTranslateTargets(codes: readonly string[]): void {
  persist({ ...aiConfig.peek(), translateTargets: cleanTranslateTargets(codes) });
}

/** Ask / Explain may search and read the document through tools (docs/LLM.md A.7). */
export const exploreEnabled = computed(() => aiConfig.value.explore);

export function setExplore(on: boolean): void {
  persist({ ...aiConfig.peek(), explore: on });
}

/** The reviewer's harness settings (instructions, tools, budgets; docs/LLM.md A.8). */
export const harnessSettings = computed(() => aiConfig.value.harness);

export function setHarness(fn: (h: HarnessSettings) => HarnessSettings): void {
  const cfg = aiConfig.peek();
  persist({ ...cfg, harness: fn(cfg.harness) });
}

export function setQuickAccess(changes: Partial<AiQuickAccess>): void {
  const cfg = aiConfig.peek();
  persist({ ...cfg, quickAccess: { ...cfg.quickAccess, ...changes } });
}

/**
 * Replace the whole AI configuration (Settings ▸ Advanced ▸ Import settings). A provider without a key in `next`
 * keeps the key it already has here (same id). Shell: keys go to the main process; providers not in `next` are
 * removed there. Returns the names of providers the shell refused.
 */
export async function replaceAiConfig(next: AiConfig): Promise<string[]> {
  const prev = aiConfig.peek();
  const prevKeys = new Map(prev.providers.map((p) => [p.id, p.apiKey]));
  const ids = new Set(next.providers.map((p) => p.id));
  const failed: string[] = [];
  const providers: AiProvider[] = [];
  for (const src of next.providers) {
    const p: AiProvider = { ...src, baseUrl: normalizeBaseUrl(src.baseUrl) };
    const fileKey = p.apiKey.trim();
    if (shellAi) {
      try {
        const r = await shellAi.saveProvider({ id: p.id, baseUrl: p.baseUrl, key: fileKey ? fileKey : undefined });
        if (!r.ok) failed.push(p.name);
      } catch {
        failed.push(p.name);
      }
      p.apiKey = "";
    } else {
      p.apiKey = fileKey || (prevKeys.get(p.id) ?? "");
    }
    providers.push(p);
  }
  if (shellAi) {
    for (const p of prev.providers) if (!ids.has(p.id)) await shellAi.removeProvider(p.id).catch(() => {});
  }
  persist({ ...next, providers, defaultId: next.defaultId !== null && ids.has(next.defaultId) ? next.defaultId : null });
  if (shellAi) await refreshShellKeys();
  return failed;
}

/** Every key this page knows (to redact them from error messages). */
export function knownSecrets(): string[] {
  return aiConfig.peek().providers.map((p) => p.apiKey).filter(Boolean);
}

if (typeof window !== "undefined") {
  // Another window changed the providers: take its list, keeping keys typed in this window but not stored.
  window.addEventListener("storage", (e) => {
    if (e.key !== AI_STORAGE_KEY && e.key !== null) return;
    const mine = new Map(aiConfig.peek().providers.map((p) => [p.id, p.apiKey]));
    const next = parseAiConfig(readStored());
    aiConfig.value = { ...next, providers: next.providers.map((p) => (p.apiKey ? p : { ...p, apiKey: mine.get(p.id) ?? "" })) };
    if (shellAi) void refreshShellKeys();
  });
  if (shellAi) {
    // Re-register every endpoint (key kept) so the main process knows them, then learn which have keys.
    void (async () => {
      for (const p of aiConfig.peek().providers) {
        try {
          await shellAi.saveProvider({ id: p.id, baseUrl: p.baseUrl });
        } catch {
          /* ignore: shown as "no key" */
        }
      }
      await refreshShellKeys();
    })();
  }
}

async function refreshShellKeys(): Promise<void> {
  if (!shellAi) return;
  try {
    shellKeyed.value = new Set(await shellAi.keyedProviders());
  } catch {
    shellKeyed.value = new Set();
  }
}
