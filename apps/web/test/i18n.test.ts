// Every language file must have exactly the keys of en.json, with the same {placeholders} per key.
// Local check only: skipped in CI (owner decision 2026-12-05). A missing or stale translation falls back to the
// English text at runtime, so it must not turn CI red; run `npm test` / `npm run i18n:check` before committing.
import { describe, expect, it } from "vitest";
import en from "../src/i18n/en.json";
import ko from "../src/i18n/ko.json";
import ja from "../src/i18n/ja.json";
import zh from "../src/i18n/zh.json";
import de from "../src/i18n/de.json";
import fr from "../src/i18n/fr.json";
import it_ from "../src/i18n/it.json";
import es from "../src/i18n/es.json";
import pt from "../src/i18n/pt.json";

const langs: Record<string, Record<string, string>> = { ko, ja, zh, de, fr, it: it_, es, pt };
const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe.skipIf(!!process.env.CI)("i18n dictionaries", () => {
  for (const [lang, dict] of Object.entries(langs)) {
    it(`${lang} has exactly the keys of en.json`, () => {
      expect(Object.keys(dict).sort()).toEqual(Object.keys(en).sort());
    });
    it(`${lang} keeps the placeholders of every key`, () => {
      const bad = Object.entries(en as Record<string, string>)
        .filter(([k, v]) => JSON.stringify(placeholders(dict[k] ?? "")) !== JSON.stringify(placeholders(v)))
        .map(([k]) => k);
      expect(bad).toEqual([]);
    });
    it(`${lang} has no empty strings`, () => {
      expect(Object.values(dict).filter((v) => !v.trim())).toEqual([]);
    });
  }
});
