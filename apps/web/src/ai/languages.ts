// Languages offered by AI Translate (source / target). Tiny and import-free: the AI panel window and the prompts
// (tasks.ts) both use it. Names in their own language are shown as is and never translated.

export interface TranslateLanguage {
  code: string;
  /** English name, used inside prompts. */
  en: string;
  /** Name in its own language, shown in the UI. */
  native: string;
}

export const TRANSLATE_LANGUAGES: readonly TranslateLanguage[] = [
  { code: "en", en: "English", native: "English" },
  { code: "ko", en: "Korean", native: "한국어" },
  { code: "ja", en: "Japanese", native: "日本語" },
  { code: "zh", en: "Simplified Chinese", native: "简体中文" },
  { code: "zh-TW", en: "Traditional Chinese", native: "繁體中文" },
  { code: "de", en: "German", native: "Deutsch" },
  { code: "fr", en: "French", native: "Français" },
  { code: "it", en: "Italian", native: "Italiano" },
  { code: "es", en: "Spanish", native: "Español" },
  { code: "pt", en: "Portuguese", native: "Português" },
  { code: "ru", en: "Russian", native: "Русский" },
  { code: "vi", en: "Vietnamese", native: "Tiếng Việt" },
];

/** Source language "detect it". */
export const AUTO_LANGUAGE = "auto";

export function translateLanguage(code: string): TranslateLanguage | null {
  return TRANSLATE_LANGUAGES.find((l) => l.code === code) ?? null;
}
