// Open / drop screen shown while no document is open (§1, §7.1).
import { useState } from "preact/hooks";
import { t } from "../app/i18n";
import { openAbout } from "../about/About";
import { DialogHost } from "./dialog";
import { openShortcutsDialog } from "./keyboardShortcuts";
import { pickAndOpen } from "./lifecycle";
import { OnboardingCard } from "../onboarding/Guide";
import { RecentList } from "../recent/RecentList";
import { openSettings } from "../settings/SettingsDialog";
import { UpdateButton } from "../pwa/UpdateButton";
import "./notes.css";

export function OpenScreen() {
  const [over, setOver] = useState(false);
  return (
    <main class="open">
      <h1 class="open-title">PDF Reviewer</h1>
      <p class="open-privacy">{t("open.privacy", "Your PDFs and notes never leave this device.")}</p>
      <button
        type="button"
        class={over ? "open-drop open-drop--over" : "open-drop"}
        onClick={() => void pickAndOpen()}
        onDragEnter={() => setOver(true)}
        onDragLeave={() => setOver(false)}
        onDrop={() => setOver(false)}
      >
        <span class="open-drop-main">{t("open.button", "Open a PDF")}</span>
        <span class="open-drop-sub">{t("open.drop", "or drop a PDF file anywhere on this page")}</span>
      </button>
      <OnboardingCard />
      <RecentList />
      <button type="button" class="open-link" onClick={openShortcutsDialog}>
        {t("open.shortcuts", "Keyboard shortcuts (?)")}
      </button>
      <button type="button" class="open-link" data-testid="open-settings" onClick={() => void openSettings()}>
        {"⚙ "}
        {t("settings.button", "Settings")}
      </button>
      <button type="button" class="open-link" onClick={() => void openAbout()}>
        {t("about.button", "About")}
      </button>
      <UpdateButton />
      <DialogHost />
    </main>
  );
}
