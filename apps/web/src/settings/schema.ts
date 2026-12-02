// Settings JSON (localStorage `pdf-reviewer:settings`, §12.2): pure parse / merge / migrate helpers (no DOM).
// Other modules write their own keys into the same object (lang in app/i18n.ts, prettyEditor), so every
// write is a read-modify-write that keeps keys it does not know.
import { normalizeTags, type TagDef } from "../notes/tags";
import { DEFAULT_EMAIL_FORMAT, EMAIL_LINE_NUMBERS, normalizeEmailFormat, type EmailFormat, type EmailLineNumbers } from "@pdf-reviewer/core";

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
export const UI_STYLES = ["professional", "fancy", "minimal"] as const;
export type UiStyle = (typeof UI_STYLES)[number];
/** Stored ids from before the rename (Overleaf / macOS / Notion -> Professional / Fancy / Minimal). */
export const LEGACY_UI_STYLES: Record<string, UiStyle> = { overleaf: "professional", macos: "fancy", notion: "minimal" };

/** PDF view layout: continuous scrolling or one page (spread) at a time; single page, two pages (1-2, 3-4) or two pages with a separate cover (1, 2-3). */
export const PDF_SCROLL_MODES = ["continuous", "page"] as const;
export type PdfScrollMode = (typeof PDF_SCROLL_MODES)[number];
export const PDF_SPREAD_MODES = ["none", "odd", "even"] as const;
export type PdfSpreadMode = (typeof PDF_SPREAD_MODES)[number];

export interface Settings {
  reviewerName: string;
  /** UI language code as written by app/i18n.ts (null = follow the browser). */
  lang: string | null;
  prettyEditor: boolean;
  /** Full view (§8) opens Formatted (live-preview look) instead of raw Markdown. Independent of prettyEditor. */
  fullViewFormatted: boolean;
  /** Full view beside the per-page editor / in its own window scrolls along with the current page. */
  fullViewFollow: boolean;
  /** A Notes-only window (detached Notes, or main while the PDF is detached) shows the full view beside the editor. */
  notesFullViewSplit: boolean;
  /** The main window (desktop / iPad landscape, both panes here) shows three panes: PDF | page notes | full view. */
  threePane: boolean;
  /** null = device default (on, except small touch devices). */
  lineOverlay: boolean | null;
  monospace: boolean;
  /** Formatting toolbar (bold, italic, code, lists…) above the notes editor. */
  formatToolbar: boolean;
  /** Notes pane split in two: the overall comment (whole PDF) on top, the page notes below (notes/OverallPane.tsx). */
  overallPane: boolean;
  /** Height of the overall comment pane, in percent of the notes pane's editor area. */
  overallPaneSize: number;
  /** Tab key in the notes editor: 2 or 4 = insert/indent that many spaces, 0 = move focus (browser default). */
  tabIndent: 0 | 2 | 4;
  /** UI + editor font scale. */
  fontScale: number;
  /** Interface size: CSS zoom of the whole app except the PDF pages (app/zoom.ts). */
  uiScale: number;
  highContrast: boolean;
  pdfStorage: PdfStorageMode;
  onboardingDone: boolean;
  theme: ThemeMode;
  accent: Accent;
  uiStyle: UiStyle;
  pdfScroll: PdfScrollMode;
  pdfSpread: PdfSpreadMode;
  /**
   * Email version (notes/emailView.tsx): user-defined format; which line numbers (auto by default: printed in the
   * PDF where found, else PDF Reviewer's; or only printed, PDF Reviewer's, none; replaces the older boolean
   * `emailPrinted`, whose false means none); long quotes shortened; grouped by page.
   */
  emailFormat: EmailFormat;
  emailLines: EmailLineNumbers;
  emailShorten: boolean;
  emailGroupByPage: boolean;
  /** Email version: show the result as tagged parts (which template / field made which text). */
  emailShowParts: boolean;
  /** Review tags (notes/tags.ts): null = the built-in template for the UI language. */
  tags: TagDef[] | null;
  /** Draw review tags as chips / coloured text in Formatted mode and the formatted full view. */
  tagsEnabled: boolean;
  /** Tag buttons in the formatting toolbar (insert "[label] " at the cursor). */
  tagsInToolbar: boolean;
}

/** Bounds of overallPaneSize (percent). */
export const OVERALL_PANE_MIN = 10;
export const OVERALL_PANE_MAX = 80;

export const FONT_SCALES = [0.9, 1, 1.15, 1.3, 1.5] as const;
export const UI_SCALES = [0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;

export const DEFAULT_SETTINGS: Settings = {
  reviewerName: "",
  lang: null,
  prettyEditor: false,
  fullViewFormatted: true,
  fullViewFollow: true,
  notesFullViewSplit: true,
  threePane: false,
  lineOverlay: null,
  monospace: false,
  formatToolbar: true,
  overallPane: false,
  overallPaneSize: 30,
  tabIndent: 2,
  fontScale: 1,
  uiScale: 1,
  highContrast: false,
  pdfStorage: "copy",
  onboardingDone: false,
  theme: "system",
  accent: "blue",
  uiStyle: "professional",
  pdfScroll: "continuous",
  pdfSpread: "none",
  emailFormat: DEFAULT_EMAIL_FORMAT,
  emailLines: "auto",
  emailShorten: true,
  emailGroupByPage: false,
  emailShowParts: false,
  tags: null,
  tagsEnabled: true,
  tagsInToolbar: true,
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

function normalizeUiStyle(v: unknown, def: UiStyle): UiStyle {
  if ((UI_STYLES as readonly unknown[]).includes(v)) return v as UiStyle;
  return typeof v === "string" && Object.hasOwn(LEGACY_UI_STYLES, v) ? LEGACY_UI_STYLES[v] : def;
}

/** Typed settings from a raw object: unknown or invalid values fall back to the defaults. */
export function normalizeSettings(raw: Record<string, unknown>): Settings {
  const d = DEFAULT_SETTINGS;
  const bool = (v: unknown, def: boolean) => (typeof v === "boolean" ? v : def);
  const scale = typeof raw.fontScale === "number" && raw.fontScale >= 0.8 && raw.fontScale <= 2 ? raw.fontScale : d.fontScale;
  const uiScale = typeof raw.uiScale === "number" && raw.uiScale >= 0.8 && raw.uiScale <= 2 ? raw.uiScale : d.uiScale;
  return {
    reviewerName: typeof raw.reviewerName === "string" ? raw.reviewerName : d.reviewerName,
    lang: typeof raw.lang === "string" ? raw.lang : null,
    prettyEditor: bool(raw.prettyEditor, d.prettyEditor),
    fullViewFormatted: bool(raw.fullViewFormatted, d.fullViewFormatted),
    fullViewFollow: bool(raw.fullViewFollow, d.fullViewFollow),
    notesFullViewSplit: bool(raw.notesFullViewSplit, d.notesFullViewSplit),
    threePane: bool(raw.threePane, d.threePane),
    lineOverlay: typeof raw.lineOverlay === "boolean" ? raw.lineOverlay : null,
    monospace: bool(raw.monospace, d.monospace),
    formatToolbar: bool(raw.formatToolbar, d.formatToolbar),
    overallPane: bool(raw.overallPane, d.overallPane),
    overallPaneSize:
      typeof raw.overallPaneSize === "number" && raw.overallPaneSize >= OVERALL_PANE_MIN && raw.overallPaneSize <= OVERALL_PANE_MAX
        ? raw.overallPaneSize
        : d.overallPaneSize,
    tabIndent: raw.tabIndent === 0 || raw.tabIndent === 2 || raw.tabIndent === 4 ? raw.tabIndent : d.tabIndent,
    fontScale: scale,
    uiScale,
    highContrast: bool(raw.highContrast, d.highContrast),
    pdfStorage: raw.pdfStorage === "session" || raw.pdfStorage === "handle" ? raw.pdfStorage : "copy",
    onboardingDone: bool(raw.onboardingDone, d.onboardingDone),
    theme: (THEME_MODES as readonly unknown[]).includes(raw.theme) ? (raw.theme as ThemeMode) : d.theme,
    accent: (ACCENTS as readonly unknown[]).includes(raw.accent) ? (raw.accent as Accent) : d.accent,
    uiStyle: normalizeUiStyle(raw.uiStyle, d.uiStyle),
    pdfScroll: (PDF_SCROLL_MODES as readonly unknown[]).includes(raw.pdfScroll) ? (raw.pdfScroll as PdfScrollMode) : d.pdfScroll,
    pdfSpread: (PDF_SPREAD_MODES as readonly unknown[]).includes(raw.pdfSpread) ? (raw.pdfSpread as PdfSpreadMode) : d.pdfSpread,
    emailFormat: normalizeEmailFormat(raw.emailFormat),
    emailLines: (EMAIL_LINE_NUMBERS as readonly unknown[]).includes(raw.emailLines)
      ? (raw.emailLines as EmailLineNumbers)
      : raw.emailPrinted === false
        ? "none"
        : d.emailLines,
    emailShorten: bool(raw.emailShorten, d.emailShorten),
    emailGroupByPage: bool(raw.emailGroupByPage, d.emailGroupByPage),
    emailShowParts: bool(raw.emailShowParts, d.emailShowParts),
    tags: normalizeTags(raw.tags),
    tagsEnabled: bool(raw.tagsEnabled, d.tagsEnabled),
    tagsInToolbar: bool(raw.tagsInToolbar, d.tagsInToolbar),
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
