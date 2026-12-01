// iPhone / iPad in a browser tab: PDFs only load in the app added to the Home Screen, so the open screen shows
// these install steps in place of the Open button (see ./install).
import { t } from "../app/i18n";
import { Icon } from "../app/Icon";
import "../settings/settings.css";

export function InstallGate() {
  return (
    <section class="card open-card install-gate" aria-labelledby="install-title" data-testid="install-gate">
      <h2 id="install-title" class="guide-title">
        <Icon name="info" />
        {t("install.title", "Add PDF Reviewer to your Home Screen")}
      </h2>
      <p class="install-why">
        {t("install.why", "On iPhone and iPad, PDFs open only in the app added to the Home Screen, not in a browser tab.")}
      </p>
      <ol class="guide-steps">
        <li>{t("install.step1", "Tap Share (in Safari it may be in the ··· menu next to the address bar).")}</li>
        <li>{t("install.step2", "Choose Add to Home Screen, then Add.")}</li>
        <li>{t("install.step3", "Open PDF Reviewer from the Home Screen and open your PDF there.")}</li>
      </ol>
      <p class="open-privacy">
        <Icon name="shield" size="sm" />
        {t("open.privacy", "Your PDFs and notes never leave this device.")}
      </p>
    </section>
  );
}
