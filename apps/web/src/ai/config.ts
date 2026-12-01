// AI provider configuration (docs/LLM.md A.1–A.2): types, presets and the localStorage JSON (`pdf-reviewer:ai`).
// Pure (no DOM): unit tested in test/ai-config.test.ts.
import { emptyHarness, parseHarness, type HarnessSettings } from "./agent/harnessConfig";
import { translateLanguage } from "./languages";

export const AI_STORAGE_KEY = "pdf-reviewer:ai";

/** anthropic = Claude Messages API (official SDK); openai = any OpenAI-compatible /chat/completions server. */
export type AiAdapter = "anthropic" | "openai";

export type AiPresetId = "claude" | "ollama" | "localai" | "openai" | "custom";

export interface AiProvider {
  /** Stable id (also the key id in the Electron shell). */
  id: string;
  /** Shown name. */
  name: string;
  preset: AiPresetId;
  adapter: AiAdapter;
  /** Without a trailing slash. Anthropic: https://api.anthropic.com · OpenAI-compatible: …/v1 */
  baseUrl: string;
  model: string;
  /** API key (PWA). "" = none. In the Electron shell keys live in the main process and this stays "". */
  apiKey: string;
  /** Keep the key in localStorage (PWA). false: memory only, asked again after a reload. */
  rememberKey: boolean;
  /**
   * Upper bound for the text sent in one request (characters). Longer inputs are split (A.1 "로컬 모델의 문맥 길이").
   * Local models default low because their default context window is small.
   */
  maxInputChars: number;
}

/** Where AI actions are offered besides the AI menu and its shortcuts (both off by default). */
export interface AiQuickAccess {
  /** Right-click in the notes editor or on PDF text opens a menu with AI actions. */
  contextMenu: boolean;
  /** A small AI button appears next to selected text (PDF and notes). */
  selection: boolean;
}

/** The AI tasks that can each have their own provider / model (docs/LLM.md A.4). */
export type AiTaskKind = "polish" | "ask" | "translate" | "check" | "draft";
export const AI_TASK_KINDS: readonly AiTaskKind[] = ["polish", "ask", "translate", "check", "draft"];

/**
 * Which AI a task uses. use: "default" = the default AI (or ask when there is none), "ask" = ask every time,
 * otherwise a provider id. model: overrides that provider's model for this task ("" = the provider's own).
 */
export interface AiTaskSetting {
  use: string;
  model: string;
}

export const TASK_DEFAULT: AiTaskSetting = { use: "default", model: "" };

export interface AiConfig {
  providers: AiProvider[];
  /**
   * Id of the default provider, or null = none: every AI action then asks which provider to use, even when keys
   * are set (docs/LLM.md A.4).
   */
  defaultId: string | null;
  quickAccess: AiQuickAccess;
  /** Per-task choice of provider / model; missing tasks follow the default AI. */
  tasks: Partial<Record<AiTaskKind, AiTaskSetting>>;
  /** Preset Translate target languages (codes, at most MAX_TRANSLATE_TARGETS): one-click "Translate → …" items. */
  translateTargets: string[];
  /**
   * Ask / Explain may explore the document: search its text and read other pages through tools (docs/LLM.md A.7).
   * Off by default: what the AI reads is then decided by the model, not shown before sending.
   */
  explore: boolean;
  /** The reviewer's changes to the Ask / exploration instructions, tools and budgets (docs/LLM.md A.8). */
  harness: HarnessSettings;
}

export const MAX_TRANSLATE_TARGETS = 2;

/** Known, distinct language codes, at most MAX_TRANSLATE_TARGETS. */
export function cleanTranslateTargets(v: unknown): string[] {
  const out: string[] = [];
  for (const c of Array.isArray(v) ? v : []) {
    if (typeof c === "string" && translateLanguage(c) && !out.includes(c)) out.push(c);
    if (out.length === MAX_TRANSLATE_TARGETS) break;
  }
  return out;
}

export const NO_QUICK_ACCESS: AiQuickAccess = { contextMenu: false, selection: false };

export function emptyAiConfig(): AiConfig {
  return { providers: [], defaultId: null, quickAccess: { ...NO_QUICK_ACCESS }, tasks: {}, translateTargets: [], explore: false, harness: emptyHarness() };
}

export interface AiPreset {
  id: AiPresetId;
  name: string;
  adapter: AiAdapter;
  baseUrl: string;
  model: string;
  keyRequired: boolean;
  maxInputChars: number;
}

export const AI_PRESETS: readonly AiPreset[] = [
  { id: "claude", name: "Claude", adapter: "anthropic", baseUrl: "https://api.anthropic.com", model: "claude-opus-5-5", keyRequired: true, maxInputChars: 400_000 },
  { id: "ollama", name: "Ollama", adapter: "openai", baseUrl: "http://localhost:11434/v1", model: "", keyRequired: false, maxInputChars: 8_000 },
  { id: "localai", name: "LocalAI", adapter: "openai", baseUrl: "http://localhost:8080/v1", model: "", keyRequired: false, maxInputChars: 8_000 },
  { id: "openai", name: "OpenAI", adapter: "openai", baseUrl: "https://api.openai.com/v1", model: "", keyRequired: true, maxInputChars: 200_000 },
  { id: "custom", name: "OpenAI-compatible", adapter: "openai", baseUrl: "", model: "", keyRequired: false, maxInputChars: 8_000 },
];

export function presetById(id: AiPresetId): AiPreset {
  return AI_PRESETS.find((p) => p.id === id) ?? AI_PRESETS[AI_PRESETS.length - 1];
}

export const MIN_INPUT_CHARS = 2_000;
export const MAX_INPUT_CHARS = 2_000_000;

export function newProviderId(): string {
  const rnd = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().replace(/-/g, "") : Math.random().toString(36).slice(2);
  return `p${rnd.slice(0, 15)}`;
}

/** A new provider filled from a preset. */
export function providerFromPreset(preset: AiPreset, id: string = newProviderId()): AiProvider {
  return {
    id,
    name: preset.name,
    preset: preset.id,
    adapter: preset.adapter,
    baseUrl: preset.baseUrl,
    model: preset.model,
    apiKey: "",
    rememberKey: true,
    maxInputChars: preset.maxInputChars,
  };
}

/** Trim and drop trailing slashes. */
export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

/** http(s) URL check for the base URL field. */
export function isValidBaseUrl(url: string): boolean {
  try {
    const u = new URL(normalizeBaseUrl(url));
    return (u.protocol === "https:" || u.protocol === "http:") && !!u.host;
  } catch {
    return false;
  }
}

/** True for http://localhost / 127.0.0.1 (the only plain-http hosts a PWA may reach, A.3). */
export function isLoopbackUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.hostname === "localhost" || u.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

const PRESET_IDS: readonly AiPresetId[] = ["claude", "ollama", "localai", "openai", "custom"];

function parseProvider(v: unknown): AiProvider | null {
  if (!isObject(v)) return null;
  if (typeof v.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(v.id)) return null;
  const preset = PRESET_IDS.includes(v.preset as AiPresetId) ? (v.preset as AiPresetId) : "custom";
  const adapter: AiAdapter = v.adapter === "anthropic" ? "anthropic" : "openai";
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  const max = typeof v.maxInputChars === "number" && Number.isFinite(v.maxInputChars) ? v.maxInputChars : presetById(preset).maxInputChars;
  return {
    id: v.id,
    name: str(v.name) || presetById(preset).name,
    preset,
    adapter,
    baseUrl: normalizeBaseUrl(str(v.baseUrl)),
    model: str(v.model).trim(),
    apiKey: str(v.apiKey),
    rememberKey: v.rememberKey !== false,
    maxInputChars: Math.min(MAX_INPUT_CHARS, Math.max(MIN_INPUT_CHARS, Math.round(max))),
  };
}

/** Parse the stored JSON; invalid entries are dropped. */
export function parseAiConfig(json: string | null): AiConfig {
  if (!json) return emptyAiConfig();
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return emptyAiConfig();
  }
  if (!isObject(raw)) return emptyAiConfig();
  const seen = new Set<string>();
  const providers: AiProvider[] = [];
  for (const p of Array.isArray(raw.providers) ? raw.providers : []) {
    const parsed = parseProvider(p);
    if (parsed && !seen.has(parsed.id)) {
      seen.add(parsed.id);
      providers.push(parsed);
    }
  }
  // An explicit null means "no default, ask each time". A missing or stale id (older data) falls back to the first.
  const defaultId =
    typeof raw.defaultId === "string" && seen.has(raw.defaultId) ? raw.defaultId : raw.defaultId === null && "defaultId" in raw ? null : (providers[0]?.id ?? null);
  const qa = isObject(raw.quickAccess) ? raw.quickAccess : {};
  const quickAccess: AiQuickAccess = { contextMenu: qa.contextMenu === true, selection: qa.selection === true };
  const tasks: Partial<Record<AiTaskKind, AiTaskSetting>> = {};
  const rawTasks = isObject(raw.tasks) ? raw.tasks : {};
  for (const k of AI_TASK_KINDS) {
    const v = rawTasks[k];
    if (!isObject(v)) continue;
    const use = v.use === "ask" ? "ask" : typeof v.use === "string" && seen.has(v.use) ? v.use : "default";
    const model = typeof v.model === "string" && use !== "default" && use !== "ask" ? v.model.trim() : "";
    if (use !== "default") tasks[k] = { use, model };
  }
  return { providers, defaultId, quickAccess, tasks, translateTargets: cleanTranslateTargets(raw.translateTargets), explore: raw.explore === true, harness: parseHarness(raw.harness) };
}

/**
 * JSON to store. Keys of providers with rememberKey=false are left out (they live in memory only), and so are
 * all keys when `keysElsewhere` (the Electron shell keeps them).
 */
export function serializeAiConfig(cfg: AiConfig, keysElsewhere = false): string {
  return JSON.stringify({
    providers: cfg.providers.map((p) => ({ ...p, apiKey: keysElsewhere || !p.rememberKey ? "" : p.apiKey })),
    defaultId: cfg.defaultId,
    quickAccess: cfg.quickAccess,
    tasks: cfg.tasks,
    translateTargets: cfg.translateTargets,
    explore: cfg.explore,
    harness: cfg.harness,
  });
}

/** Mask a key for display: "sk-ant-…abcd". */
export function maskKey(key: string): string {
  const k = key.trim();
  if (!k) return "";
  if (k.length <= 10) return "…" + k.slice(-2);
  return `${k.slice(0, 6)}…${k.slice(-4)}`;
}

/** Remove any occurrence of the given secrets from a message (errors shown or logged, A.2). */
export function redactSecrets(message: string, secrets: readonly string[]): string {
  let out = message;
  for (const s of secrets) {
    if (s && s.length >= 6) out = out.split(s).join("***");
  }
  return out;
}
