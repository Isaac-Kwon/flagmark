// About dialog (§1, §7.1, §12.2, §12.7): name, version, license, notices, privacy, shared-origin and store notes.
import { LANGS, lang, setLang, t, type Lang } from "../app/i18n";
import { BrandMark } from "../app/BrandMark";
import { Icon } from "../app/Icon";
import { openDialog } from "../notes/dialog";
import { electronShell } from "../platform/electron";
import { openGuide } from "../onboarding/Guide";
import { openSettings } from "../settings/SettingsDialog";
import { aiConfigured } from "../ai/store";
import { formatReleased } from "../pwa/manifest";
import ossList from "virtual:oss-list";

// Language names are shown in their own language and are never translated.
const LANG_NAMES: Record<Lang, string> = {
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

const NOTICES_URL = `${import.meta.env.BASE_URL}THIRD_PARTY_NOTICES.txt`;

const REPO_OWNER = "Isaac-Kwon";
const REPO_NAME = "pdf-reviewer";
/** GitHub issue chooser (bug report / feature request); used by the About dialog and Help > Report a problem. */
export const ISSUES_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}/issues/new/choose`;
const WEBSITE = "https://www.isaack.dev";
// GitHub star button (ghbtns.com, allowed by frame-src in build/csp.ts). No count: its count request
// (JSONP to api.github.com) is refused by GitHub, and leaving it out keeps the button to one request.
const STAR_BUTTON_URL = `https://ghbtns.com/github-btn.html?user=${REPO_OWNER}&repo=${REPO_NAME}&type=star&size=large`;

const metaContent = (name: string): string | null => {
  const v = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content;
  // Unstamped placeholders ("__…__") mean a dev server page.
  return v && !v.startsWith("__") ? v : null;
};

/** Web app version from <meta name="app-version"> (injected at build time, §12.3). */
export function webVersion(): string {
  return metaContent("app-version") || "dev";
}

/**
 * Build time and short build id from <meta name="app-released"> / <meta name="app-build">, e.g. "2026-12-01 14:03 · 3fa9c1e".
 * The build id is a content hash of the release files, not a git commit (see buildCommit).
 */
export function buildInfo(): string {
  const parts = [formatReleased(metaContent("app-released")), metaContent("app-build")?.slice(0, 7) ?? ""].filter(Boolean);
  return parts.length ? parts.join(" · ") : "dev";
}

/** Full git commit SHA of the build from <meta name="app-commit">, or null (dev server, or built outside git). */
export function buildCommit(): string | null {
  const v = metaContent("app-commit");
  return v && /^[0-9a-f]{40}$/.test(v) ? v : null;
}

export function openAbout(): Promise<null | true> {
  const commit = buildCommit();
  return openDialog<true>(
    t("about.title", "About PDF Reviewer"),
    (close) => (
      <>
        <div class="dlg-body about">
          <div class="about-hero">
            <BrandMark large />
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
            {navigator.onLine && (
              <iframe
                class="about-star"
                src={STAR_BUTTON_URL}
                title={t("about.star", "Star PDF Reviewer on GitHub")}
                data-testid="about-star"
                width="76"
                height="30"
                loading="lazy"
                referrerpolicy="no-referrer"
                sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
              />
            )}
          </div>
          <dl class="about-info" data-testid="about-info">
            <dt>{t("about.author", "Author")}</dt>
            <dd>Minjae Isaac Kwon</dd>
            <dt>{t("about.affiliation", "Affiliation")}</dt>
            <dd>Dipartimento di Fisica, Università degli Studi di Torino</dd>
            <dt>{t("about.website", "Website")}</dt>
            <dd>
              <a class="about-link" href={WEBSITE} target="_blank" rel="noopener noreferrer">
                {WEBSITE}
              </a>
            </dd>
            <dt>{t("about.licenseLabel", "License")}</dt>
            <dd>MIT · Copyright (c) 2026 Minjae Isaac Kwon</dd>
            <dt>{t("about.versionLabel", "Version")}</dt>
            <dd data-testid="about-info-version">
              {webVersion()}
              {electronShell && ` (${t("about.shellVersion", "Desktop app {v}", { v: electronShell.shellVersion })})`}
            </dd>
            <dt>{t("about.build", "Build")}</dt>
            <dd data-testid="about-build">{buildInfo()}</dd>
            {commit && (
              <>
                <dt>{t("about.commit", "Commit")}</dt>
                <dd data-testid="about-commit">
                  <a class="about-link" href={`https://github.com/${REPO_OWNER}/${REPO_NAME}/commit/${commit}`} target="_blank" rel="noopener noreferrer">
                    {commit.slice(0, 7)}
                  </a>
                </dd>
              </>
            )}
          </dl>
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
          <h3 class="about-h">{t("about.oss", "Open-source software used")}</h3>
          <div class="about-oss">
            <table data-testid="about-oss">
              <thead>
                <tr>
                  <th scope="col">{t("about.ossLibrary", "Library")}</th>
                  <th scope="col">{t("about.licenseLabel", "License")}</th>
                </tr>
              </thead>
              <tbody>
                {ossList.map((o) => (
                  <tr>
                    <td>
                      {o.name}
                      {o.version && <span class="about-oss-ver"> {o.version}</span>}
                    </td>
                    <td>{o.license}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            <a class="about-link" href={ISSUES_URL} target="_blank" rel="noopener noreferrer" data-testid="about-report-issue">
              {t("about.reportIssue", "Report a problem or request a feature on GitHub")}
            </a>
          </p>
          <p>
            <a class="about-link" href={NOTICES_URL} target="_blank" rel="noopener noreferrer">
              {t("about.notices", "Third-party notices (THIRD_PARTY_NOTICES.txt)")}
            </a>
          </p>
          <div class="about-privacy">
            <Icon name="shield" size="sm" />
            <p>{t("open.privacy", "Your PDFs and notes never leave this device.")}</p>
            {aiConfigured.value && <p>{t("open.privacyAi", "AI features send only the text you choose, directly to the AI provider you set up.")}</p>}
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
