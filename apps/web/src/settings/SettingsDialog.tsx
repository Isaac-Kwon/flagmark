// Settings dialog (§1, §7.1): reviewer name, language, font size, contrast, overlay, monospace, PDF storage mode.
import type { ComponentChildren } from "preact";
import { LANGS, lang, setLang, t, type Lang } from "../app/i18n";
import { choiceDialog, openDialog } from "../notes/dialog";
import { openGuide } from "../onboarding/Guide";
import { lineOverlayEnabled } from "../pdf/viewer";
import { pdfSpreadLabel } from "../pdf/menu";
import { notesStore, pdfCopies, pdfSource } from "../storage";
import { formatBytes } from "../pwa/manifest";
import { ACCENTS, FONT_SCALES, PDF_SPREAD_MODES, THEME_MODES, UI_SCALES, UI_STYLES, type Accent, type PdfSpreadMode, type PdfStorageMode } from "./schema";
import { uiStyleLabel } from "../app/uiStyle";
import { Icon, type IconName } from "../app/Icon";
import { themeModeLabel } from "../app/ThemeToggle";
import { settings, updateSettings } from "./store";
import { UpdatesSection, requestSettingsSection } from "./UpdatesSection";
import { TagsSection } from "./TagsSection";
import { prettySupported } from "../editor-cm/prefs";
import { coarsePointer } from "../mobile/device";
import { isPhone } from "../mobile/device";
import { aiConfig, defaultProvider } from "../ai/store";
import { openAiSettings } from "../ai/ui";
import { SettingsFileRows } from "./settingsFile";

// Language names are shown in their own language and are never translated.
export const LANG_NAMES: Record<Lang, string> = {
  en: "English",
  ko: "한국어",
  ja: "日本語",
  zh: "简体中文",
  de: "Deutsch",
  fr: "Français",
  it: "Italiano",
  es: "Español",
  pt: "Português",
};

const THEME_ICONS: Record<(typeof THEME_MODES)[number], IconName> = { system: "monitor", light: "sun", dark: "moon" };

function accentLabel(a: Accent): string {
  switch (a) {
    case "green":
      return t("theme.accent.green", "Green");
    case "purple":
      return t("theme.accent.purple", "Purple");
    case "orange":
      return t("theme.accent.orange", "Orange");
    case "rose":
      return t("theme.accent.rose", "Rose");
    case "gray":
      return t("theme.accent.gray", "Gray");
    default:
      return t("theme.accent.blue", "Blue");
  }
}

/** Theme (System / Light / Dark) and accent swatches; both apply immediately (app/theme.ts). */
function AppearanceRows() {
  const s = settings.value;
  return (
    <>
      <Row label={t("uiStyle.label", "Style")} labelId="set-style-label">
        <div class="style-tiles" role="radiogroup" aria-labelledby="set-style-label" data-testid="set-style">
          {UI_STYLES.map((id) => (
            <label class="style-tile" key={id}>
              <input type="radio" name="set-style" value={id} data-testid={`settings-style-${id}`} checked={s.uiStyle === id} onChange={() => updateSettings({ uiStyle: id })} />
              <span class="style-prev" data-prev={id} aria-hidden="true">
                <span class="style-prev__bar"><i /><i /><i /></span>
                <span class="style-prev__main">
                  <span class="style-prev__side" />
                  <span class="style-prev__doc"><b /><b /><b /></span>
                  <span class="style-prev__notes"><b /><b /><u /></span>
                </span>
              </span>
              <span class="style-tile__name">{uiStyleLabel(id)}</span>
            </label>
          ))}
        </div>
      </Row>
      <Row label={t("theme.label", "Theme")} labelId="set-theme-label">
        <div class="seg" role="radiogroup" aria-labelledby="set-theme-label" data-testid="set-theme">
          {THEME_MODES.map((m) => (
            <label class="seg-opt" key={m}>
              <input type="radio" name="set-theme" value={m} data-testid={`set-theme-${m}`} checked={s.theme === m} onChange={() => updateSettings({ theme: m })} />
              <Icon name={THEME_ICONS[m]} size="sm" />
              {themeModeLabel(m)}
            </label>
          ))}
        </div>
      </Row>
      <Row
        label={t("theme.accent", "Accent colour")}
        labelId="set-accent-label"
        hint={s.highContrast ? t("theme.accentContrast", "High contrast uses its own accent colour.") : undefined}
      >
        <div class="swatches" role="radiogroup" aria-labelledby="set-accent-label" data-testid="set-accent">
          {ACCENTS.map((a) => (
            <label class="swatch" data-swatch={a} key={a} title={accentLabel(a)}>
              <input type="radio" name="set-accent" value={a} aria-label={accentLabel(a)} data-testid={`set-accent-${a}`} checked={s.accent === a} onChange={() => updateSettings({ accent: a })} />
              <span class="swatch-dot" aria-hidden="true" />
            </label>
          ))}
        </div>
      </Row>
    </>
  );
}

async function changeStorage(next: PdfStorageMode): Promise<void> {
  const prev = settings.peek().pdfStorage;
  if (next === prev) return;
  updateSettings({ pdfStorage: next });
  if (prev === "handle") await notesStore.clearLocators().catch(() => {});
  if (prev === "copy") {
    const sizes = await pdfCopies.sizes();
    const n = Object.keys(sizes).length;
    if (n === 0) return;
    const total = Object.values(sizes).reduce((a, b) => a + b, 0);
    const choice = await choiceDialog({
      title: t("settings.deleteCopiesTitle", "Delete stored PDF copies?"),
      message: (
        <p>
          {t("settings.deleteCopies", "{n} PDF copies ({size}) are stored on this device. Delete them? Your notes are kept.", {
            n,
            size: formatBytes(total),
          })}
        </p>
      ),
      buttons: [
        { id: "delete", label: t("settings.deleteCopiesYes", "Delete copies") },
        { id: "keep", label: t("settings.deleteCopiesNo", "Keep them"), primary: true },
      ],
    });
    if (choice === "delete") await pdfCopies.clear();
  }
}

/** One settings row: label (+ hint) on the left, control on the right. */
function Row(props: { label: ComponentChildren; labelFor?: string; labelId?: string; hint?: ComponentChildren; children: ComponentChildren }) {
  return (
    <div class="set-row">
      <div class="set-text">
        {props.labelFor ? (
          <label for={props.labelFor}>{props.label}</label>
        ) : (
          <span class="set-label" id={props.labelId}>
            {props.label}
          </span>
        )}
        {props.hint ? <p class="set-hint">{props.hint}</p> : null}
      </div>
      <div class="set-control">{props.children}</div>
    </div>
  );
}

/** Short AI section: state in one line and a button to the AI settings modal. */
function AiSection() {
  const cfg = aiConfig.value;
  const n = cfg.providers.length;
  const def = defaultProvider();
  const state =
    n === 0
      ? t("settings.ai.none", "Not set up")
      : def
        ? t("settings.ai.state", "{n} providers · default: {name}", { n, name: def.name })
        : t("settings.ai.stateNoDefault", "{n} providers · no default (ask each time)", { n });
  return (
    <section class="set-section" aria-labelledby="set-h-ai" data-testid="set-ai">
      <h3 class="set-heading" id="set-h-ai">
        {t("settings.ai", "AI")}
      </h3>
      <p class="set-hint set-hint--block" data-testid="set-ai-state">
        {state}
      </p>
      <p>
        <button type="button" class="btn" data-testid="set-ai-open" onClick={() => openAiSettings()}>
          {t("settings.ai.open", "AI settings…")}
        </button>
      </p>
    </section>
  );
}

function Section(props: { title: string; id: string; children: ComponentChildren }) {
  return (
    <section class="set-section" aria-labelledby={props.id}>
      <h3 class="set-heading" id={props.id}>
        {props.title}
      </h3>
      {props.children}
    </section>
  );
}

function SettingsBody(props: { close: () => void }) {
  const s = settings.value;
  const handleOk = pdfSource.canPersistLocation;
  const overlay = s.lineOverlay ?? lineOverlayEnabled.value;
  const storageHint =
    s.pdfStorage === "copy"
      ? t("settings.storageCopyHint", "A copy of each PDF is kept on this device only (never uploaded). Reopen it from the recent documents list without picking the file again.")
      : s.pdfStorage === "session"
        ? t("settings.storageSessionHint", "The PDF stays in memory only. After closing or reloading, pick the file again; your notes are restored by its checksum.")
        : t("settings.storageHandleHint", "Only the file location is stored. In Chromium one click re-grants access when you reopen it.");
  return (
    <>
      <div class="dlg-body set-form">
        <Section title={t("settings.general", "General")} id="set-h-general">
          <Row label={t("settings.name", "Reviewer name")} labelFor="set-name" hint={t("settings.nameHint", "Written in the review header and the saved file name. Leave empty to omit it.")}>
            <input
              id="set-name"
              class="field"
              type="text"
              data-testid="set-name"
              data-autofocus=""
              autocomplete="name"
              value={s.reviewerName}
              onInput={(e) => updateSettings({ reviewerName: (e.currentTarget as HTMLInputElement).value })}
            />
          </Row>
          <Row label={t("about.language", "Language")} labelFor="set-lang">
            <select id="set-lang" class="field" data-testid="set-lang" value={lang.value} onChange={(e) => void setLang((e.currentTarget as HTMLSelectElement).value as Lang)}>
              {LANGS.map((l) => (
                <option value={l}>{LANG_NAMES[l]}</option>
              ))}
            </select>
          </Row>
        </Section>

        <Section title={t("settings.appearance", "Appearance")} id="set-h-appearance">
          <AppearanceRows />
          {/* Touch devices zoom with pinch / the system text size instead (app/theme.ts). */}
          {!coarsePointer.value && (
            <Row
              label={t("settings.uiScale", "Interface size")}
              labelFor="set-ui-scale"
              hint={t("settings.uiScaleHint", "Enlarges the whole app: menus, toolbars, buttons and text. The PDF keeps its own zoom.")}
            >
              <select
                id="set-ui-scale"
                class="field"
                data-testid="set-ui-scale"
                value={String(s.uiScale)}
                onChange={(e) => updateSettings({ uiScale: Number((e.currentTarget as HTMLSelectElement).value) })}
              >
                {UI_SCALES.map((f) => (
                  <option value={String(f)}>{Math.round(f * 100)}%</option>
                ))}
              </select>
            </Row>
          )}
          <Row label={t("settings.fontSize", "Font size")} labelFor="set-scale">
            <select
              id="set-scale"
              class="field"
              data-testid="set-scale"
              value={String(s.fontScale)}
              onChange={(e) => updateSettings({ fontScale: Number((e.currentTarget as HTMLSelectElement).value) })}
            >
              {FONT_SCALES.map((f) => (
                <option value={String(f)}>{Math.round(f * 100)}%</option>
              ))}
            </select>
          </Row>
          <Row label={t("settings.contrast", "High contrast")} labelFor="set-contrast">
            <input id="set-contrast" class="switch" type="checkbox" role="switch" data-testid="set-contrast" checked={s.highContrast} onChange={(e) => updateSettings({ highContrast: (e.currentTarget as HTMLInputElement).checked })} />
          </Row>
        </Section>

        <Section title={t("settings.editor", "Editor")} id="set-h-editor">
          <Row label={t("settings.overlay", "Show line numbers on the PDF")} labelFor="set-overlay">
            <input id="set-overlay" class="switch" type="checkbox" role="switch" data-testid="set-overlay" checked={overlay} onChange={(e) => (lineOverlayEnabled.value = (e.currentTarget as HTMLInputElement).checked)} />
          </Row>
          <Row label={t("settings.pdfScroll", "Continuous scroll in the PDF")} labelFor="set-pdf-scroll" hint={t("settings.pdfScrollHint", "Off shows one page at a time: scroll past the end of a page, or press PageDown, to turn it.")}>
            <input
              id="set-pdf-scroll"
              class="switch"
              type="checkbox"
              role="switch"
              data-testid="set-pdf-scroll"
              checked={s.pdfScroll === "continuous"}
              onChange={(e) => updateSettings({ pdfScroll: (e.currentTarget as HTMLInputElement).checked ? "continuous" : "page" })}
            />
          </Row>
          {!isPhone.value && (
            <Row label={t("settings.pdfSpread", "PDF page layout")} labelFor="set-pdf-spread">
              <select
                id="set-pdf-spread"
                class="field"
                data-testid="set-pdf-spread"
                value={s.pdfSpread}
                onChange={(e) => updateSettings({ pdfSpread: (e.currentTarget as HTMLSelectElement).value as PdfSpreadMode })}
              >
                {PDF_SPREAD_MODES.map((m) => (
                  <option value={m}>{pdfSpreadLabel(m)}</option>
                ))}
              </select>
            </Row>
          )}
          <Row label={t("settings.mono", "Monospace font in Notes")} labelFor="set-mono">
            <input id="set-mono" class="switch" type="checkbox" role="switch" data-testid="set-mono" checked={s.monospace} onChange={(e) => updateSettings({ monospace: (e.currentTarget as HTMLInputElement).checked })} />
          </Row>
          <Row label={t("settings.formatToolbar", "Formatting toolbar above the notes")} labelFor="set-fmt-toolbar">
            <input
              id="set-fmt-toolbar"
              class="switch"
              type="checkbox"
              role="switch"
              data-testid="set-fmt-toolbar"
              checked={s.formatToolbar}
              onChange={(e) => updateSettings({ formatToolbar: (e.currentTarget as HTMLInputElement).checked })}
            />
          </Row>
          {!isPhone.value && (
            <Row
              label={t("settings.overallPane", "Overall comment pane above the page notes")}
              labelFor="set-overall-pane"
              hint={t("settings.overallPaneHint", "Splits Notes in two: comments about the whole PDF on top, the current page's notes below. The overall comment is exported at the top of the review either way.")}
            >
              <input
                id="set-overall-pane"
                class="switch"
                type="checkbox"
                role="switch"
                data-testid="set-overall-pane"
                checked={s.overallPane}
                onChange={(e) => updateSettings({ overallPane: (e.currentTarget as HTMLInputElement).checked })}
              />
            </Row>
          )}
          <Row
            label={t("settings.tabIndent", "Tab key")}
            labelFor="set-tab-indent"
            hint={t("settings.tabIndentHint", "Press Esc, then Tab, to move focus out of the editor.")}
          >
            <select
              id="set-tab-indent"
              class="field"
              data-testid="set-tab-indent"
              value={String(s.tabIndent)}
              onChange={(e) => updateSettings({ tabIndent: Number((e.currentTarget as HTMLSelectElement).value) as 0 | 2 | 4 })}
            >
              <option value="2">{t("settings.tabIndent2", "Insert 2 spaces")}</option>
              <option value="4">{t("settings.tabIndent4", "Insert 4 spaces")}</option>
              <option value="0">{t("settings.tabIndentFocus", "Move focus to the next control")}</option>
            </select>
          </Row>
          {/* Full view (§8): its own default mode, independent of the per-page editor's switch. */}
          <Row
            label={t("settings.fullViewMode", "Full view opens in")}
            labelFor="set-fullview-mode"
            hint={prettySupported ? undefined : t("settings.fullViewMobile", "Not supported on mobile: the full view shows Markdown.")}
          >
            <select
              id="set-fullview-mode"
              class="field"
              data-testid="set-fullview-mode"
              disabled={!prettySupported}
              value={prettySupported && s.fullViewFormatted ? "formatted" : "markdown"}
              onChange={(e) => updateSettings({ fullViewFormatted: (e.currentTarget as HTMLSelectElement).value === "formatted" })}
            >
              <option value="formatted">{t("notes.modeFormatted", "Formatted")}</option>
              <option value="markdown">{t("notes.modeMarkdown", "Markdown")}</option>
            </select>
          </Row>
          {!coarsePointer.value && (
            <Row
              label={t("settings.fullViewSplit", "Full view beside notes")}
              labelFor="set-fullview-split"
              hint={t("settings.fullViewSplitHint", "When Notes has a window to itself (a separate Notes window, or the PDF is in its own window), show the full view next to the page editor.")}
            >
              <input
                id="set-fullview-split"
                class="switch"
                type="checkbox"
                role="switch"
                data-testid="set-fullview-split"
                checked={s.notesFullViewSplit}
                onChange={(e) => updateSettings({ notesFullViewSplit: (e.currentTarget as HTMLInputElement).checked })}
              />
            </Row>
          )}
        </Section>

        <TagsSection />

        <Section title={t("settings.storage", "PDF storage")} id="set-h-storage">
          <Row label={t("settings.storageMode", "Where to keep PDFs")} labelFor="set-storage" hint={storageHint}>
            <select id="set-storage" class="field" data-testid="set-storage" value={s.pdfStorage} onChange={(e) => void changeStorage((e.currentTarget as HTMLSelectElement).value as PdfStorageMode)}>
              <option value="copy">{t("settings.storageCopy", "Keep a copy on this device (default)")}</option>
              <option value="session">{t("settings.storageSession", "Session only")}</option>
              <option value="handle" disabled={!handleOk}>
                {t("settings.storageHandle", "Path and notes only")}
              </option>
            </select>
          </Row>
          {!handleOk && (
            <p class="set-hint set-hint--block">
              {t("settings.handleUnavailable", "Path and notes only is not available in this browser (Safari, Firefox and iOS cannot store a file location). Use a copy or pick the file again.")}
            </p>
          )}
        </Section>

        <AiSection />

        <UpdatesSection close={props.close} />

        <Section title={t("settings.advanced", "Advanced")} id="set-h-advanced">
          <Row label={t("settings.guide", "Quick guide")}>
            <button type="button" class="btn" onClick={() => openGuide()}>
              {t("settings.showGuide", "Show the quick guide")}
            </button>
          </Row>
          <SettingsFileRows />
        </Section>
      </div>
      <div class="dlg-actions">
        <button type="button" class="btn btn--primary" onClick={props.close}>
          {t("common.close", "Close")}
        </button>
      </div>
    </>
  );
}

/** `section` scrolls to Settings ▸ Updates / Tags. */
export function openSettings(opts: { section?: "updates" | "tags" } = {}): Promise<null | true> {
  if (opts.section) requestSettingsSection(opts.section);
  return openDialog<true>(t("settings.title", "Settings"), (close) => <SettingsBody close={() => close(true)} />, { medium: true });
}
