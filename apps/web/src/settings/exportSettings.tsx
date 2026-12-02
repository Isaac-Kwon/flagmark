// Settings ▸ Advanced ▸ Export settings: save every setting as JSON. When an AI provider has an API key, a dialog
// asks whether the keys go into the file (they would be stored there as plain text).
import { showStatus } from "../app/state";
import { t } from "../app/i18n";
import { choiceDialog } from "../notes/dialog";
import { isIOSLike } from "../notes/keys";
import { aiConfig, shellAi } from "../ai/store";
import { settings } from "./store";
import { buildSettingsExport, hasApiKeys, settingsExportFileName, settingsExportText } from "./backup";

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Save `text` as `name`: save dialog where supported, share sheet on iOS, else a download. False = cancelled. */
async function saveJson(name: string, text: string): Promise<boolean> {
  const w = window as any;
  if (typeof w.showSaveFilePicker === "function") {
    try {
      const handle = await w.showSaveFilePicker({ suggestedName: name, types: [{ description: "JSON", accept: { "application/json": [".json"] } }] });
      const writable = await handle.createWritable();
      await writable.write(text);
      await writable.close();
      return true;
    } catch (err) {
      if (isAbort(err)) return false;
      // E.g. the user activation expired while the key dialog was open: fall back to a download.
    }
  } else if (isIOSLike() && typeof navigator.canShare === "function") {
    const file = new File([text], name, { type: "application/json" });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return true;
      } catch (err) {
        if (isAbort(err)) return false;
      }
    }
  }
  download(name, text);
  return true;
}

/** Export every setting as JSON; asks first about API keys when any provider has one. */
export async function exportSettings(): Promise<void> {
  const ai = aiConfig.peek();
  let includeKeys = false;
  if (hasApiKeys(ai)) {
    const choice = await choiceDialog({
      title: t("settings.exportKeysTitle", "Include API keys?"),
      message: (
        <>
          <p>{t("settings.exportKeys", "Some AI providers have an API key. Include the keys in the exported file?")}</p>
          <p class="set-hint">
            {t("settings.exportKeysWarn", "The keys are written to the file as plain text. Anyone who gets the file can use them, so keep it private.")}
          </p>
        </>
      ),
      buttons: [
        { id: "cancel", label: t("common.cancel", "Cancel") },
        { id: "with", label: t("settings.exportWithKeys", "Include keys") },
        { id: "without", label: t("settings.exportWithoutKeys", "Without keys"), primary: true },
      ],
    });
    if (choice === null || choice === "cancel") return;
    includeKeys = choice === "with";
  }
  const now = new Date();
  const name = settingsExportFileName(now);
  const text = settingsExportText(buildSettingsExport({ settings: settings.peek(), ai, includeKeys, now }));
  try {
    if (!(await saveJson(name, text))) return;
  } catch (err) {
    showStatus(t("export.saveFailed", "Could not save the file: {msg}", { msg: String(err) }), "error");
    return;
  }
  // Desktop app: keys live in the system keychain, out of the page's reach.
  showStatus(
    shellAi && ai.providers.length > 0
      ? t("settings.exportedNoShellKeys", "Saved {name}. API keys kept by the desktop app are not included.", { name })
      : t("export.saved", "Saved {name}", { name }),
  );
}
