// i18n: UI strings via t(key, fallbackEnglish); other languages are lazy JSON chunks in ../i18n (scripts/i18n-extract.mjs).
// Output format is a fixed contract and must NEVER use t() (§1).
import { signal } from "@preact/signals";

// UI languages (spec §1). Docs stay en/ko only; this list is for UI strings only.
export const LANGS = ["en", "ko", "ja", "zh", "de", "fr", "it", "es", "pt"] as const;
export type Lang = (typeof LANGS)[number];

const SETTINGS_KEY = "pdf-reviewer:settings";

function isLang(v: unknown): v is Lang {
  return typeof v === "string" && (LANGS as readonly string[]).includes(v);
}

function storedLang(): Lang | null {
  try {
    const v = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null")?.lang;
    return isLang(v) ? v : null;
  } catch {
    return null;
  }
}

function detectLang(): Lang {
  const stored = storedLang();
  if (stored) return stored;
  for (const l of navigator.languages ?? [navigator.language]) {
    const base = l?.toLowerCase().split("-")[0];
    if (isLang(base)) return base;
  }
  return "en";
}

/** Persist the language choice, merging into the settings JSON (other fields such as reviewerName are kept). */
function persistLang(l: Lang): void {
  try {
    let obj: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) obj = parsed;
    } catch {
      /* corrupt settings: start fresh */
    }
    obj.lang = l;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(obj));
  } catch {
    /* storage unavailable: the choice just won't persist */
  }
}

// One lazily imported JSON chunk per language (Vite emits a hashed file for each). English is the
// fallback embedded in t() calls, so en.json is never loaded at runtime.
const loaders: Record<Exclude<Lang, "en">, () => Promise<{ default: Record<string, string> }>> = {
  ko: () => import("../i18n/ko.json"),
  ja: () => import("../i18n/ja.json"),
  zh: () => import("../i18n/zh.json"),
  de: () => import("../i18n/de.json"),
  fr: () => import("../i18n/fr.json"),
  it: () => import("../i18n/it.json"),
  es: () => import("../i18n/es.json"),
  pt: () => import("../i18n/pt.json"),
};

function applyHtmlLang(l: Lang): void {
  if (typeof document !== "undefined") document.documentElement.lang = l;
}

export const lang = signal<Lang>(detectLang());
/** Bumped whenever a dictionary is (re)registered, so t() callers re-render once strings arrive. */
const dictVersion = signal(0);

const dicts: Partial<Record<Lang, Record<string, string>>> = {};

export function registerStrings(l: Lang, strings: Record<string, string>): void {
  dicts[l] = { ...(dicts[l] ?? {}), ...strings };
  dictVersion.value++;
}

/** Load a language's strings (no-op for English or when already loaded). Failures fall back to English. */
export async function loadLang(l: Lang): Promise<void> {
  if (l === "en" || dicts[l]) return;
  try {
    registerStrings(l, (await loaders[l]()).default);
  } catch {
    /* offline and chunk not cached: keep English */
  }
}

/** Switch UI language: load strings first, then switch (no flash of English), persist, set <html lang>. */
export async function setLang(l: Lang): Promise<void> {
  await loadLang(l);
  lang.value = l;
  applyHtmlLang(l);
  persistLang(l);
}

// Initial language: load its chunk in the background; components re-render when it arrives.
applyHtmlLang(lang.value);
void loadLang(lang.value);

/** Translate. `vars` replaces {name} placeholders. Reading lang/dictVersion makes components re-render on change. */
export function t(key: string, fallback: string, vars?: Record<string, string | number>): string {
  void dictVersion.value;
  let s = dicts[lang.value]?.[key] ?? fallback;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  else uiStrings.add(s.trim());
  return s;
}

/**
 * Every UI string t() has returned without placeholders (so no file name, note or PDF text can be in it). The
 * debug input trace (debug/trace.ts) uses visible text as a label only when it is one of these.
 */
const uiStrings = new Set<string>();

/** `text` is a UI string of this app (see uiStrings). */
export function isUiString(text: string): boolean {
  return uiStrings.has(text.trim());
}
