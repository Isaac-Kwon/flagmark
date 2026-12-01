// About dialog (§1, §7.1, §12.2, §12.7): name, version, license, notices, privacy, shared-origin and store notes.
import { LANGS, lang, setLang, t, type Lang } from "../app/i18n";
import { Icon } from "../app/Icon";
import { openDialog } from "../notes/dialog";
import { electronShell } from "../platform/electron";
import { openGuide } from "../onboarding/Guide";
import { openSettings } from "../settings/SettingsDialog";

// Language names are shown in their own language and are never translated.
const LANG_NAMES: Record<Lang, string> = {
  en: "English",
  ko: "한국어",
  ja: "日本語",
  de: "Deutsch",
  fr: "Français",
  it: "Italiano",
  es: "Español",
  pt: "Português",
};

const NOTICES_URL = `${import.meta.env.BASE_URL}THIRD_PARTY_NOTICES.txt`;

/** Web app version from <meta name="app-version"> (injected at build time, §12.3). */
export function webVersion(): string {
  return document.querySelector<HTMLMetaElement>('meta[name="app-version"]')?.content || "dev";
}

export function openAbout(): Promise<null | true> {
  return openDialog<true>(
    t("about.title", "About PDF Reviewer"),
    (close) => (
      <>
        <div class="dlg-body about">
          <div class="about-hero">
            <span class="brand-mark brand-mark--lg" aria-hidden="true">
              <Icon name="quote" />
            </span>
            <div>
              <p class="about-name">PDF Reviewer</p>
              <p class="about-ver">
                <span data-testid="about-version">{t("about.version", "Web version {v}", { v: webVersion() })}</span>
                {electronShell && (
                  <>
                    {" · "}
                    <span data-testid="about-shell-version">{t("about.shellVersion", "Desktop app {v}", { v: electronShell.shellVersion })}</span>
                  </>
                )}
              </p>
            </div>
          </div>
          <div class="about-rows">
            <div class="about-row">
              <label for="about-lang">{t("about.language", "Language")}</label>
              <select id="about-lang" class="field" data-testid="lang-select" value={lang.value} onChange={(e) => void setLang((e.currentTarget as HTMLSelectElement).value as Lang)}>
                {LANGS.map((l) => (
                  <option value={l}>{LANG_NAMES[l]}</option>
                ))}
              </select>
            </div>
            <div class="about-row about-row--btns">
              <button type="button" class="btn" onClick={() => void openSettings()}>
                <Icon name="sliders" size="sm" />
                {t("settings.title", "Settings")}
              </button>
              <button type="button" class="btn" onClick={() => void openGuide()}>
                <Icon name="info" size="sm" />
                {t("settings.showGuide", "Show the quick guide")}
              </button>
            </div>
          </div>
          <p>{t("about.license", "License: MIT. Copyright (c) 2026 Minjae Isaac Kwon")}</p>
          <p>
            <a class="about-link" href={NOTICES_URL} target="_blank" rel="noopener noreferrer">
              {t("about.notices", "Third-party notices (THIRD_PARTY_NOTICES.txt)")}
            </a>
          </p>
          <div class="about-privacy">
            <Icon name="shield" size="sm" />
            <p>{t("open.privacy", "Your PDFs and notes never leave this device.")}</p>
          </div>
          <p class="dlg-note">
            {t(
              "about.sameOrigin",
              "Apps on the same domain are not isolated from each other: they can share this browser's storage. Deleting site data for the domain also deletes these notes.",
            )}
          </p>
          <p class="dlg-note">
            {t(
              "about.stores",
              "Notes in the web app (PWA) and in the desktop app are separate stores. To move notes between them, export a .md file and import it.",
            )}
          </p>
        </div>
        <div class="dlg-actions">
          <button type="button" class="btn btn--primary" data-autofocus="" onClick={() => close(true)}>
            {t("common.close", "Close")}
          </button>
        </div>
      </>
    ),
    { medium: true },
  );
}
