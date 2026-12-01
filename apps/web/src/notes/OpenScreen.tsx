// Open / drop screen shown while no document is open (§1, §7.1): lives in the PDF side of the empty
// two-pane shell. OpenScreenBar fills that side's toolbar (brand + app actions).
import { useState } from "preact/hooks";
import { t } from "../app/i18n";
import { Icon } from "../app/Icon";
import { IconButton } from "../app/IconButton";
import { ThemeToggle } from "../app/ThemeToggle";
import { openAbout } from "../about/About";
import { DialogHost } from "./dialog";
import { openShortcutsDialog } from "./keyboardShortcuts";
import { pickAndOpen } from "./lifecycle";
import { OnboardingCard } from "../onboarding/Guide";
import { RecentList } from "../recent/RecentList";
import { openSettings } from "../settings/SettingsDialog";
import { UpdateButton } from "../pwa/UpdateButton";
import "./notes.css";

/** Toolbar content of the empty PDF pane. */
export function OpenScreenBar() {
  return (
    <>
      <h1 class="brand">
        <span class="brand-mark" aria-hidden="true">
          <Icon name="quote" />
        </span>
        PDF Reviewer
      </h1>
      <span class="tb-spacer" />
      <div class="tb-group open-bar-actions">
        <UpdateButton compact />
        <ThemeToggle />
        <IconButton icon="keyboard" label={t("open.shortcuts", "Keyboard shortcuts (?)")} onClick={openShortcutsDialog} />
        <IconButton icon="sliders" label={t("settings.button", "Settings")} data-testid="open-settings" onClick={() => void openSettings()} />
        <IconButton icon="info" label={t("about.button", "About")} onClick={() => void openAbout()} />
      </div>
    </>
  );
}

export function OpenScreen() {
  const [over, setOver] = useState(false);
  return (
    <main class="open">
      <section class="card open-card">
        <button
          type="button"
          class={over ? "open-drop open-drop--over" : "open-drop"}
          onClick={() => void pickAndOpen()}
          onDragEnter={() => setOver(true)}
          onDragLeave={() => setOver(false)}
          onDrop={() => setOver(false)}
        >
          <span class="open-drop-icon" aria-hidden="true">
            <Icon name="file-up" size="lg" />
          </span>
          <span class="open-drop-main">{t("open.button", "Open a PDF")}</span>
          <span class="open-drop-sub">{t("open.drop", "or drop a PDF file anywhere on this page")}</span>
        </button>
        <p class="open-privacy">
          <Icon name="shield" size="sm" />
          {t("open.privacy", "Your PDFs and notes never leave this device.")}
        </p>
      </section>
      <OnboardingCard />
      <RecentList />
      <DialogHost />
    </main>
  );
}
