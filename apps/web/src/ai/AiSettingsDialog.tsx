// "AI settings" as its own modal (opened from Settings, the AI menu and the provider chooser). Stacks above Settings.
import { t } from "../app/i18n";
import { openDialog } from "../notes/dialog";
import { AiSettingsBody } from "./AiSettingsSection";
import "./quick/quick.css";

let opening = false;

export function openAiSettingsDialog(): void {
  if (opening) return; // already open: do not stack a second copy
  opening = true;
  void openDialog<boolean>(
    t("ai.set.title", "AI settings"),
    (close) => (
      <>
        <div class="dlg-body" data-testid="ai-settings-dialog">
          <AiSettingsBody />
        </div>
        <div class="dlg-actions">
          <button type="button" class="btn btn--primary" data-testid="ai-settings-close" data-autofocus="" onClick={() => close(true)}>
            {t("common.close", "Close")}
          </button>
        </div>
      </>
    ),
    { medium: true },
  ).finally(() => {
    opening = false;
  });
}
