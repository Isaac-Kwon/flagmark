// The one typed settings store over localStorage `pdf-reviewer:settings` (§12.2). Components read
// `settings.value.<field>` (reactive) and write through `updateSettings`.
import { signal } from "@preact/signals";
import {
  DEFAULT_SETTINGS,
  LEGACY_MONO_KEY,
  SETTINGS_KEY,
  mergeIntoRaw,
  migrateLegacy,
  normalizeSettings,
  parseRaw,
  reviewerOrNull,
  type Settings,
} from "./schema";

export type { Settings, PdfStorageMode, ThemeMode, Accent } from "./schema";

function readRaw(): string | null {
  try {
    return localStorage.getItem(SETTINGS_KEY);
  } catch {
    return null;
  }
}

function load(): Settings {
  let json = readRaw();
  try {
    const migrated = migrateLegacy(json, localStorage.getItem(LEGACY_MONO_KEY));
    if (migrated !== null) {
      localStorage.setItem(SETTINGS_KEY, migrated);
      json = migrated;
    }
    if (localStorage.getItem(LEGACY_MONO_KEY) !== null) localStorage.removeItem(LEGACY_MONO_KEY);
  } catch {
    /* storage unavailable: defaults */
  }
  return normalizeSettings(parseRaw(json));
}

export const settings = signal<Settings>(typeof localStorage === "undefined" ? { ...DEFAULT_SETTINGS } : load());

/** Persist a partial update (merge-safe) and publish it. */
export function updateSettings(patch: Partial<Settings>): void {
  let json: string;
  try {
    json = mergeIntoRaw(readRaw(), patch);
    localStorage.setItem(SETTINGS_KEY, json);
  } catch {
    // Storage unavailable: keep the choice for this page only.
    settings.value = { ...settings.peek(), ...patch } as Settings;
    return;
  }
  settings.value = normalizeSettings(parseRaw(json));
}

/** Reviewer name as used by the exporter (null when blank). */
export function reviewerName(): string | null {
  return reviewerOrNull(settings.peek().reviewerName);
}

if (typeof window !== "undefined") {
  // Another tab/window changed the settings.
  window.addEventListener("storage", (e) => {
    if (e.key === SETTINGS_KEY || e.key === null) settings.value = normalizeSettings(parseRaw(readRaw()));
  });
}
