// Settings ▸ Advanced ▸ Export / Import settings: every setting as one JSON file (format in ./backup.ts).
// Export: API keys go in only when the user ticks the box (shown only when a provider has a key in this page;
// the desktop app keeps keys in the system keychain, out of the page's reach, so they are never exported there).
// Import: replaces the settings and the AI configuration after a confirmation.
import { Fragment } from "preact";
import { useState } from "preact/hooks";
import { showStatus } from "../app/state";
import { LANGS, setLang, t, type Lang } from "../app/i18n";
import { choiceDialog } from "../notes/dialog";
import { chooseFiles } from "../storage/fileInput";
import { saveTextFile } from "../storage/saveText";
import { aiConfig, replaceAiConfig, shellAi } from "../ai/store";
import { settings, updateSettings } from "./store";
import { buildSettingsExport, hasApiKeys, parseSettingsFile, settingsExportFileName, settingsExportText } from "./backup";

/** Version of the running web app (the build writes it into a meta tag). */
function appVersion(): string | null {
  return document.querySelector<HTMLMetaElement>('meta[name="app-version"]')?.content || null;
}

/** Export every setting as JSON; API keys only with `includeKeys`. */
export async function exportSettings(includeKeys: boolean): Promise<void> {
  const now = new Date();
  const name = settingsExportFileName(now);
  const text = settingsExportText(buildSettingsExport({ settings: settings.peek(), ai: aiConfig.peek(), includeKeys, now, appVersion: appVersion() }));
  try {
    if (!(await saveTextFile(name, text, "application/json", ".json", "JSON"))) return;
  } catch (err) {
    showStatus(t("export.saveFailed", "Could not save the file: {msg}", { msg: String(err) }), "error");
    return;
  }
  showStatus(t("export.saved", "Saved {name}", { name }));
}

/** Field names as a short code list. */
function FieldList(props: { names: string[] }) {
  return (
    <>
      {props.names.map((n, i) => (
        <Fragment key={n}>
          {i > 0 && ", "}
          <code>{n}</code>
        </Fragment>
      ))}
    </>
  );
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
  const parsed = parseSettingsFile(text, { settings: settings.peek(), ai: aiConfig.peek() });
  if (!parsed.ok) {
    await importError(
      parsed.reason === "newer"
        ? t("settings.importNewer", "{name} was exported by a newer version of PDF Reviewer. Update the app, then import it again.", { name: file.name })
        : t("settings.importNotSettings", "{name} is not a PDF Reviewer settings file.", { name: file.name }),
    );
    return;
  }
  const providers = parsed.ai.providers;
  const { unknown, missing } = parsed.diff;
  const differs = unknown.length > 0 || missing.length > 0;
  const mine = appVersion();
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
        {differs && (
          <div class="set-import-diff" data-testid="import-diff">
            <p>
              <strong>
                {parsed.appVersion && mine && parsed.appVersion !== mine
                  ? t("settings.importDiffVersion", "This file was exported by version {file}; this is version {mine}. Some settings do not match:", {
                      file: parsed.appVersion,
                      mine,
                    })
                  : t("settings.importDiff", "This file comes from another version of PDF Reviewer. Some settings do not match:")}
              </strong>
            </p>
            {unknown.length > 0 && (
              <p data-testid="import-unknown">
                {t("settings.importUnknown", "In the file, but not in this version (ignored):")} <FieldList names={unknown} />
              </p>
            )}
            {missing.length > 0 && (
              <p data-testid="import-missing">
                {t("settings.importMissing", "In this version, but not in the file (kept as they are now):")} <FieldList names={missing} />
              </p>
            )}
          </div>
        )}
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
      differs
        ? { id: "import", label: t("settings.importAnyway", "Import anyway"), primary: true }
        : { id: "import", label: t("settings.importConfirm", "Import"), primary: true },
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
