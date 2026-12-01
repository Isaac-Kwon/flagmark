// Settings dialog (§1, §7.1): reviewer name, language, font size, contrast, overlay, monospace, PDF storage mode.
import { LANGS, lang, setLang, t, type Lang } from "../app/i18n";
import { choiceDialog, openDialog } from "../notes/dialog";
import { openGuide } from "../onboarding/Guide";
import { lineOverlayEnabled } from "../pdf/viewer";
import { notesStore, pdfCopies, pdfSource } from "../storage";
import { formatBytes } from "../pwa/manifest";
import { ACCENTS, FONT_SCALES, THEME_MODES, type Accent, type PdfStorageMode } from "./schema";
import { Icon, type IconName } from "../app/Icon";
import { themeModeLabel } from "../app/ThemeToggle";
import { settings, updateSettings } from "./store";

// Language names are shown in their own language and are never translated.
export const LANG_NAMES: Record<Lang, string> = {
  en: "English",
  ko: "한국어",
  ja: "日本語",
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
      <div class="set-row">
        <span class="set-label" id="set-theme-label">
          {t("theme.label", "Theme")}
        </span>
        <div class="seg" role="radiogroup" aria-labelledby="set-theme-label" data-testid="set-theme">
          {THEME_MODES.map((m) => (
            <label class="seg-opt" key={m}>
              <input type="radio" name="set-theme" value={m} data-testid={`set-theme-${m}`} checked={s.theme === m} onChange={() => updateSettings({ theme: m })} />
              <Icon name={THEME_ICONS[m]} size="sm" />
              {themeModeLabel(m)}
            </label>
          ))}
        </div>
      </div>
      <div class="set-row">
        <span class="set-label" id="set-accent-label">
          {t("theme.accent", "Accent colour")}
        </span>
        <div class="swatches" role="radiogroup" aria-labelledby="set-accent-label" data-testid="set-accent">
          {ACCENTS.map((a) => (
            <label class="swatch" data-swatch={a} key={a} title={accentLabel(a)}>
              <input type="radio" name="set-accent" value={a} aria-label={accentLabel(a)} data-testid={`set-accent-${a}`} checked={s.accent === a} onChange={() => updateSettings({ accent: a })} />
              <span class="swatch-dot" aria-hidden="true" />
            </label>
          ))}
        </div>
        {s.highContrast && <p class="set-hint">{t("theme.accentContrast", "High contrast uses its own accent colour.")}</p>}
      </div>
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

function SettingsBody(props: { close: () => void }) {
  const s = settings.value;
  const handleOk = pdfSource.canPersistLocation;
  const overlay = s.lineOverlay ?? lineOverlayEnabled.value;
  return (
    <>
      <div class="dlg-body set-form">
        <div class="set-row">
          <label for="set-name">{t("settings.name", "Reviewer name")}</label>
          <input
            id="set-name"
            type="text"
            data-testid="set-name"
            data-autofocus=""
            autocomplete="name"
            value={s.reviewerName}
            onInput={(e) => updateSettings({ reviewerName: (e.currentTarget as HTMLInputElement).value })}
          />
          <p class="set-hint">{t("settings.nameHint", "Written in the review header and the saved file name. Leave empty to omit it.")}</p>
        </div>
        <div class="set-row">
          <label for="set-lang">{t("about.language", "Language")}</label>
          <select id="set-lang" data-testid="set-lang" value={lang.value} onChange={(e) => void setLang((e.currentTarget as HTMLSelectElement).value as Lang)}>
            {LANGS.map((l) => (
              <option value={l}>{LANG_NAMES[l]}</option>
            ))}
          </select>
        </div>
        <AppearanceRows />
        <div class="set-row">
          <label for="set-scale">{t("settings.fontSize", "Font size")}</label>
          <select
            id="set-scale"
            data-testid="set-scale"
            value={String(s.fontScale)}
            onChange={(e) => updateSettings({ fontScale: Number((e.currentTarget as HTMLSelectElement).value) })}
          >
            {FONT_SCALES.map((f) => (
              <option value={String(f)}>{Math.round(f * 100)}%</option>
            ))}
          </select>
        </div>
        <label class="set-check">
          <input type="checkbox" data-testid="set-contrast" checked={s.highContrast} onChange={(e) => updateSettings({ highContrast: (e.currentTarget as HTMLInputElement).checked })} />
          {t("settings.contrast", "High contrast")}
        </label>
        <label class="set-check">
          <input type="checkbox" data-testid="set-overlay" checked={overlay} onChange={(e) => (lineOverlayEnabled.value = (e.currentTarget as HTMLInputElement).checked)} />
          {t("settings.overlay", "Show line numbers on the PDF")}
        </label>
        <label class="set-check">
          <input type="checkbox" data-testid="set-mono" checked={s.monospace} onChange={(e) => updateSettings({ monospace: (e.currentTarget as HTMLInputElement).checked })} />
          {t("settings.mono", "Monospace font in Notes")}
        </label>
        <div class="set-row set-group">
          <label for="set-storage">{t("settings.storage", "PDF storage")}</label>
          <select id="set-storage" data-testid="set-storage" value={s.pdfStorage} onChange={(e) => void changeStorage((e.currentTarget as HTMLSelectElement).value as PdfStorageMode)}>
            <option value="copy">{t("settings.storageCopy", "Keep a copy on this device (default)")}</option>
            <option value="session">{t("settings.storageSession", "Session only")}</option>
            <option value="handle" disabled={!handleOk}>
              {t("settings.storageHandle", "Path and notes only")}
            </option>
          </select>
          <p class="set-hint">
            {s.pdfStorage === "copy" &&
              t("settings.storageCopyHint", "A copy of each PDF is kept on this device only (never uploaded). Reopen it from the recent documents list without picking the file again.")}
            {s.pdfStorage === "session" &&
              t("settings.storageSessionHint", "The PDF stays in memory only. After closing or reloading, pick the file again; your notes are restored by its checksum.")}
            {s.pdfStorage === "handle" &&
              t("settings.storageHandleHint", "Only the file location is stored. In Chromium one click re-grants access when you reopen it.")}
          </p>
          {!handleOk && (
            <p class="set-hint">
              {t("settings.handleUnavailable", "Path and notes only is not available in this browser (Safari, Firefox and iOS cannot store a file location). Use a copy or pick the file again.")}
            </p>
          )}
        </div>
        <p>
          <button type="button" class="btn" onClick={() => openGuide()}>
            {t("settings.showGuide", "Show the quick guide")}
          </button>
        </p>
      </div>
      <div class="dlg-actions">
        <button type="button" class="btn btn--primary" onClick={props.close}>
          {t("common.close", "Close")}
        </button>
      </div>
    </>
  );
}

export function openSettings(): Promise<null | true> {
  return openDialog<true>(t("settings.title", "Settings"), (close) => <SettingsBody close={() => close(true)} />);
}
