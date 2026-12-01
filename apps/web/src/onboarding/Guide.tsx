// First-run guide (§1): 3 steps, the `?` shortcut hint and, on iPhone/iPad, how to add the app to the Home Screen.
// Shown once as a card on the open screen (non-modal, so it never blocks "Open a PDF"); reopenable as a dialog.
import { useState } from "preact/hooks";
import { t } from "../app/i18n";
import { openDialog } from "../notes/dialog";
import { isIOSLike } from "../notes/keys";
import { settings, updateSettings } from "../settings/store";
import { Icon } from "../app/Icon";
import "../settings/settings.css";

function isStandalone(): boolean {
  return (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches;
}

export function GuideSteps() {
  const ios = isIOSLike() && !isStandalone();
  return (
    <>
      <ol class="guide-steps">
        <li>{t("guide.step1", "Open a PDF: pick a file or drop it on this page.")}</li>
        <li>{t("guide.step2", "Select text in the PDF and press Quote (Q) to put it in the notes of that page.")}</li>
        <li>{t("guide.step3", "Press Copy to paste the review into a chat, or Save to get a .md file.")}</li>
      </ol>
      <p class="dlg-note">{t("guide.keys", "Press ? to see all keyboard shortcuts.")}</p>
      {ios && (
        <p class="dlg-note" data-testid="guide-ios">
          {t(
            "guide.ios",
            "On iPhone and iPad: tap Share, then Add to Home Screen. Safari may delete the data of websites that are not installed after 7 days without use.",
          )}
        </p>
      )}
    </>
  );
}

/** Card on the open screen until the guide has been dismissed. Also asks for the reviewer name once. */
export function OnboardingCard() {
  const [name, setName] = useState(settings.peek().reviewerName);
  if (settings.value.onboardingDone) return null;
  const finish = (save: boolean) => updateSettings(save ? { reviewerName: name, onboardingDone: true } : { onboardingDone: true });
  return (
    <section class="card guide-card" aria-labelledby="guide-title" data-testid="guide-card">
      <h2 id="guide-title" class="guide-title">
        <Icon name="info" />
        {t("guide.title", "Quick start")}
      </h2>
      <GuideSteps />
      <div class="guide-name">
        <label for="guide-name">{t("guide.nameLabel", "Your name (optional, shown in the review header)")}</label>
        <input
          id="guide-name"
          class="field"
          type="text"
          data-testid="guide-name"
          autocomplete="name"
          value={name}
          onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)}
          onKeyDown={(e) => e.key === "Enter" && finish(true)}
        />
      </div>
      <div class="dlg-actions guide-actions">
        <button type="button" class="btn btn--ghost" data-testid="guide-skip" onClick={() => finish(false)}>
          {t("guide.skip", "Skip")}
        </button>
        <button type="button" class="btn btn--primary" data-testid="guide-done" onClick={() => finish(true)}>
          {t("guide.done", "Got it")}
        </button>
      </div>
    </section>
  );
}

export function openGuide(): Promise<null | true> {
  return openDialog<true>(t("guide.title", "Quick start"), (close) => (
    <>
      <div class="dlg-body">
        <GuideSteps />
      </div>
      <div class="dlg-actions">
        <button type="button" class="btn btn--primary" data-autofocus="" onClick={() => close(true)}>
          {t("common.close", "Close")}
        </button>
      </div>
    </>
  ));
}
