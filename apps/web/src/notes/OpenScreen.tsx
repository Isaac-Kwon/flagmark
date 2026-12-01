// Open / drop screen shown while no document is open (§1, §7.1): lives in the PDF side of the empty
// two-pane shell. OpenScreenBar fills that side's toolbar: the brand and the app actions (theme, shortcuts,
// settings, about, updates) moved to the menubar (menu/MenuBar.tsx), so only the pane label is left.
import { useState } from "preact/hooks";
import { t } from "../app/i18n";
import { Icon } from "../app/Icon";
import { DialogHost } from "./dialog";
import { pickAndOpen } from "./lifecycle";
import { OnboardingCard } from "../onboarding/Guide";
import { InstallGate } from "../onboarding/InstallGate";
import { needsHomeScreenInstall } from "../onboarding/install";
import { RecentList } from "../recent/RecentList";
import "./notes.css";

/** Toolbar content of the empty PDF pane. */
export function OpenScreenBar() {
  return (
    <span class="pane-bar-label">
      <Icon name="file" />
      {t("detach.panePdf", "PDF")}
    </span>
  );
}

export function OpenScreen() {
  const [over, setOver] = useState(false);
  if (needsHomeScreenInstall()) {
    return (
      <main class="open">
        <InstallGate />
        <DialogHost />
      </main>
    );
  }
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
