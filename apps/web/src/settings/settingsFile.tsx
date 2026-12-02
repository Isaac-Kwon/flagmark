// Settings ▸ Advanced ▸ Export / Import settings: every setting as one JSON file (format in ./backup.ts).
// Export: API keys go in only when the user ticks the box (shown only when a provider has a key in this page;
// the desktop app keeps keys in the system keychain, out of the page's reach, so they are never exported there).
// Import: replaces the settings and the AI configuration after a confirmation.
import { useState } from "preact/hooks";
import { showStatus } from "../app/state";
import { LANGS, setLang, t, type Lang } from "../app/i18n";
import { choiceDialog } from "../notes/dialog";
import { isIOSLike } from "../notes/keys";
import { chooseFiles } from "../storage/fileInput";
import { electronShell } from "../platform/electron";
import { aiConfig, replaceAiConfig, shellAi } from "../ai/store";
import { settings, updateSettings } from "./store";
import { buildSettingsExport, hasApiKeys, parseSettingsFile, settingsExportFileName, settingsExportText } from "./backup";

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

/** Save `text` as `name`. False = the user cancelled. Throws when writing the chosen file fails. */
async function saveJson(name: string, text: string): Promise<boolean> {
  // Desktop app: a download opens the native Save dialog. (The page's save picker cannot write there, and falling
  // back to a download after it would show a second dialog.)
  if (electronShell) {
    download(name, text);
    return true;
  }
  const w = window as any;
  if (typeof w.showSaveFilePicker === "function") {
    let handle: any;
    try {
      handle = await w.showSaveFilePicker({ suggestedName: name, types: [{ description: "JSON", accept: { "application/json": [".json"] } }] });
    } catch (err) {
      if (isAbort(err)) return false;
      // The picker did not open (e.g. no user activation): download instead.
      download(name, text);
      return true;
    }
    const writable = await handle.createWritable();
    await writable.write(text);
    await writable.close();
    return true;
  }
  if (isIOSLike() && typeof navigator.canShare === "function") {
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

/** Export every setting as JSON; API keys only with `includeKeys`. */
export async function exportSettings(includeKeys: boolean): Promise<void> {
  const now = new Date();
  const name = settingsExportFileName(now);
  const text = settingsExportText(buildSettingsExport({ settings: settings.peek(), ai: aiConfig.peek(), includeKeys, now }));
  try {
    if (!(await saveJson(name, text))) return;
  } catch (err) {
    showStatus(t("export.saveFailed", "Could not save the file: {msg}", { msg: String(err) }), "error");
    return;
  }
  showStatus(t("export.saved", "Saved {name}", { name }));
}

function importError(message: string): Promise<unknown> {
  return choiceDialog({
    title: t("settings.importFailedTitle", "Cannot import settings"),
    message: <p>{message}</p>,
    buttons: [{ id: "ok", label: t("common.close", "Close"), primary: true }],
  });
}

/** Pick a settings file and, after a confirmation, replace the settings and the AI configuration with it. */
export async function importSettings(): Promise<void> {
  const [file] = await chooseFiles({ accept: ".json,application/json" });
  if (!file) return;
  let text: string;
  try {
    text = await file.text();
  } catch (err) {
    await importError(String(err));
    return;
  }
  const parsed = parseSettingsFile(text);
  if (!parsed.ok) {
    await importError(
      parsed.reason === "newer"
        ? t("settings.importNewer", "{name} was exported by a newer version of PDF Reviewer. Update the app, then import it again.", { name: file.name })
        : t("settings.importNotSettings", "{name} is not a PDF Reviewer settings file.", { name: file.name }),
    );
    return;
  }
  const providers = parsed.ai.providers;
  const when = parsed.exportedAt && !Number.isNaN(Date.parse(parsed.exportedAt)) ? new Date(parsed.exportedAt).toLocaleString() : null;
  const choice = await choiceDialog({
    title: t("settings.importTitle", "Import settings?"),
    message: (
      <>
        <p>
          {when
            ? t("settings.importReplaceWhen", "Your current settings are replaced by the ones in {name} (exported {when}).", { name: file.name, when })
            : t("settings.importReplace", "Your current settings are replaced by the ones in {name}.", { name: file.name })}
        </p>
        <p>
          {providers.length === 0
            ? t("settings.importNoAi", "The file has no AI providers: AI providers set up here are removed.")
            : t("settings.importAi", "AI providers: {names}.", { names: providers.map((p) => p.name).join(", ") })}
        </p>
        {providers.length > 0 && (
          <p class="set-hint">
            {parsed.keysIncluded
              ? shellAi
                ? t("settings.importKeysDesktop", "The file contains API keys. They are stored in the system keychain.")
                : t("settings.importKeys", "The file contains API keys. They are stored in this browser.")
              : t("settings.importNoKeys", "The file has no API keys. Providers you already have here keep their keys; others need a key.")}
          </p>
        )}
      </>
    ),
    buttons: [
      { id: "cancel", label: t("common.cancel", "Cancel") },
      { id: "import", label: t("settings.importConfirm", "Import"), primary: true },
    ],
  });
  if (choice !== "import") return;
  updateSettings({ ...parsed.settings });
  const l = parsed.settings.lang;
  if (l && (LANGS as readonly string[]).includes(l)) await setLang(l as Lang);
  const failed = await replaceAiConfig(parsed.ai);
  showStatus(
    failed.length
      ? t("settings.importedAiFailed", "Settings imported. These AI providers could not be saved: {names}", { names: failed.join(", ") })
      : t("settings.imported", "Settings imported from {name}", { name: file.name }),
    failed.length ? "error" : "info",
  );
}

/** The Export and Import rows of Settings ▸ Advanced. */
export function SettingsFileRows() {
  const [includeKeys, setIncludeKeys] = useState(false);
  // Desktop app: keys are in the system keychain, so there is nothing to offer.
  const keysHere = !shellAi && hasApiKeys(aiConfig.value);
  const withKeys = keysHere && includeKeys;
  return (
    <>
      <div class="set-row">
        <div class="set-text">
          <span class="set-label">{t("settings.export", "Export settings")}</span>
          <p class="set-hint">
            {shellAi
              ? t("settings.exportAboutDesktop", "Saves every setting, including AI providers and review tags, as a JSON file. API keys are not included: the desktop app keeps them in the system keychain.")
              : t("settings.exportAbout", "Saves every setting, including AI providers and review tags, as a JSON file.")}
            {withKeys && (
              <>
                {" "}
                {t("settings.exportKeysWarn", "The keys are written to the file as plain text. Anyone who gets the file can use them, so keep it private.")}
              </>
            )}
          </p>
        </div>
        <div class="set-control set-control--stack">
          {keysHere && (
            <label class="set-check">
              <input type="checkbox" data-testid="set-export-keys" checked={includeKeys} onChange={(e) => setIncludeKeys((e.currentTarget as HTMLInputElement).checked)} />
              {t("settings.exportIncludeKeys", "Include API keys")}
            </label>
          )}
          <button type="button" class="btn" data-testid="set-export" onClick={() => void exportSettings(withKeys)}>
            {t("settings.exportButton", "Export as JSON…")}
          </button>
        </div>
      </div>
      <div class="set-row">
        <div class="set-text">
          <span class="set-label">{t("settings.import", "Import settings")}</span>
          <p class="set-hint">{t("settings.importHint", "Replaces every setting with the ones in an exported JSON file.")}</p>
        </div>
        <div class="set-control">
          <button type="button" class="btn" data-testid="set-import" onClick={() => void importSettings()}>
            {t("settings.importButton", "Import from JSON…")}
          </button>
        </div>
      </div>
    </>
  );
}
