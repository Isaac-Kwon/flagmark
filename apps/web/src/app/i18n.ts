// Minimal i18n (full ko/en support lands in C3). All UI strings go through t(key, fallbackEnglish).
// Output format is a fixed contract and must NEVER use t() (§1).
import { signal } from "@preact/signals";

// UI languages (spec §1). Docs stay en/ko only; this list is for UI strings only.
export const LANGS = ["en", "ko", "ja", "de", "fr", "it"] as const;
export type Lang = (typeof LANGS)[number];

function detectLang(): Lang {
  for (const l of navigator.languages ?? [navigator.language]) {
    const base = l?.toLowerCase().split("-")[0];
    if ((LANGS as readonly string[]).includes(base)) return base as Lang;
  }
  return "en";
}
export const lang = signal<Lang>(detectLang());

const dicts: Partial<Record<Lang, Record<string, string>>> = {};

export function registerStrings(l: Lang, strings: Record<string, string>): void {
  dicts[l] = { ...(dicts[l] ?? {}), ...strings };
}

/** Translate. `vars` replaces {name} placeholders. Reading lang.value makes components re-render on change. */
export function t(key: string, fallback: string, vars?: Record<string, string | number>): string {
  let s = dicts[lang.value]?.[key] ?? fallback;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}
