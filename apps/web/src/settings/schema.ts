// Settings JSON (localStorage `pdf-reviewer:settings`, §12.2): pure parse / merge / migrate helpers (no DOM).
// Other modules write their own keys into the same object (lang in app/i18n.ts, prettyEditor), so every
// write is a read-modify-write that keeps keys it does not know.

export const SETTINGS_KEY = "pdf-reviewer:settings";
/** Pre-settings-store key of the Notes "Mono" toggle; migrated into `monospace`. */
export const LEGACY_MONO_KEY = "pdf-reviewer:notes-monospace";

/** copy = keep a copy of the PDF on this device (default); session = memory only; handle = location only (§7.1). */
export type PdfStorageMode = "copy" | "session" | "handle";

/** Colour theme (docs/DESIGN.md): system follows prefers-color-scheme. Applied as <html data-theme>. */
export const THEME_MODES = ["system", "light", "dark"] as const;
export type ThemeMode = (typeof THEME_MODES)[number];
/** Accent presets, applied as <html data-accent>. High contrast overrides the accent. */
export const ACCENTS = ["blue", "green", "purple", "orange", "rose", "gray"] as const;
export type Accent = (typeof ACCENTS)[number];

/** UI style (docs/DESIGN.md "UI styles"): independent of theme / accent / contrast. Applied as <html data-style>. */
export const UI_STYLES = ["overleaf", "macos", "notion"] as const;
export type UiStyle = (typeof UI_STYLES)[number];

export interface Settings {
  reviewerName: string;
  /** UI language code as written by app/i18n.ts (null = follow the browser). */
  lang: string | null;
  prettyEditor: boolean;
  /** null = device default (on, except small touch devices). */
  lineOverlay: boolean | null;
  monospace: boolean;
  /** UI + editor font scale. */
  fontScale: number;
  highContrast: boolean;
  pdfStorage: PdfStorageMode;
  onboardingDone: boolean;
  theme: ThemeMode;
  accent: Accent;
  uiStyle: UiStyle;
}

export const FONT_SCALES = [0.9, 1, 1.15, 1.3, 1.5] as const;

export const DEFAULT_SETTINGS: Settings = {
  reviewerName: "",
  lang: null,
  prettyEditor: false,
  lineOverlay: null,
  monospace: false,
  fontScale: 1,
  highContrast: false,
  pdfStorage: "copy",
  onboardingDone: false,
  theme: "system",
  accent: "blue",
  uiStyle: "overleaf",
};

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** The raw settings object; {} when missing or corrupt. */
export function parseRaw(json: string | null): Record<string, unknown> {
  if (!json) return {};
  try {
    const v = JSON.parse(json);
    return isObject(v) ? v : {};
  } catch {
    return {};
  }
}

/** Typed settings from a raw object: unknown or invalid values fall back to the defaults. */
export function normalizeSettings(raw: Record<string, unknown>): Settings {
  const d = DEFAULT_SETTINGS;
  const bool = (v: unknown, def: boolean) => (typeof v === "boolean" ? v : def);
  const scale = typeof raw.fontScale === "number" && raw.fontScale >= 0.8 && raw.fontScale <= 2 ? raw.fontScale : d.fontScale;
  return {
    reviewerName: typeof raw.reviewerName === "string" ? raw.reviewerName : d.reviewerName,
    lang: typeof raw.lang === "string" ? raw.lang : null,
    prettyEditor: bool(raw.prettyEditor, d.prettyEditor),
    lineOverlay: typeof raw.lineOverlay === "boolean" ? raw.lineOverlay : null,
    monospace: bool(raw.monospace, d.monospace),
    fontScale: scale,
    highContrast: bool(raw.highContrast, d.highContrast),
    pdfStorage: raw.pdfStorage === "session" || raw.pdfStorage === "handle" ? raw.pdfStorage : "copy",
    onboardingDone: bool(raw.onboardingDone, d.onboardingDone),
    theme: (THEME_MODES as readonly unknown[]).includes(raw.theme) ? (raw.theme as ThemeMode) : d.theme,
    accent: (ACCENTS as readonly unknown[]).includes(raw.accent) ? (raw.accent as Accent) : d.accent,
    uiStyle: (UI_STYLES as readonly unknown[]).includes(raw.uiStyle) ? (raw.uiStyle as UiStyle) : d.uiStyle,
  };
}

/** Merge `patch` into the raw JSON text, keeping unknown keys. Returns the new JSON text. */
export function mergeIntoRaw(json: string | null, patch: Partial<Settings>): string {
  const obj = parseRaw(json);
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v === null) delete obj[k];
    else obj[k] = v;
  }
  return JSON.stringify(obj);
}

/** Fold the legacy scattered keys into the settings JSON. Returns the new JSON text, or null when nothing changed. */
export function migrateLegacy(json: string | null, legacyMono: string | null): string | null {
  if (legacyMono === null) return null;
  const raw = parseRaw(json);
  if (typeof raw.monospace === "boolean") return null;
  return mergeIntoRaw(json, { monospace: legacyMono === "1" });
}

/** Reviewer name for the export header and file name: trimmed, or null when blank (§4.7). */
export function reviewerOrNull(name: string): string | null {
  const v = name.trim();
  return v ? v : null;
}
