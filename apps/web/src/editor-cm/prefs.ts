// "Pretty mode" preference (§8.1): user toggle, default off, stored as `prettyEditor` in the shared settings
// store (localStorage `pdf-reviewer:settings`, merge-safe writes, synced across windows by the store).
// Not offered on iPhone-class devices (§2.3). No CodeMirror import here: this module is eagerly loaded.
import { settings, updateSettings } from "../settings/store";
import { isSmallTouchDevice } from "../pdf/pdfjs";

/** iPhone-class device (coarse pointer + small screen): plain textarea only (§2.3). */
export const prettySupported = typeof window !== "undefined" && !isSmallTouchDevice();

/** Effective mode (reactive). */
export function prettyEditorOn(): boolean {
  return prettySupported && settings.value.prettyEditor;
}

export function setPrettyEditor(on: boolean): void {
  updateSettings({ prettyEditor: on });
}
