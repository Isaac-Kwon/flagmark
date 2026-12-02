// Interface size from the keyboard and the View menu: Ctrl/Cmd+= larger, Ctrl/Cmd+- smaller, Ctrl/Cmd+0 back to
// 100% (Settings ▸ Appearance ▸ Interface size; app/theme.ts applies it). The keys replace the browser's page
// zoom, which the desktop app does not have (no native menu). Touch devices keep pinch zoom (the setting is off there).
import { t } from "./i18n";
import { showStatus } from "./state";
import { coarsePointer } from "../mobile/device";
import { isMac } from "../notes/keys";
import { UI_SCALES } from "../settings/schema";
import { stepScale, uiScaleKeyAction } from "./zoom";
import { settings, updateSettings } from "../settings/store";
import { MENU, registerCommand, registerMenuItems } from "../menu/registry";

/** Canonical shortcut specs (menu/registry formatShortcut). */
export const UI_SCALE_KEYS = { larger: "Mod+=", smaller: "Mod+-", reset: "Mod+0" } as const;

const available = () => !coarsePointer.value;

function setScale(next: number): void {
  if (!available()) return;
  if (next !== settings.peek().uiScale) updateSettings({ uiScale: next });
  showStatus(t("uiScale.status", "Interface size: {n}%", { n: Math.round(next * 100) }));
}

export const uiScaleLarger = () => setScale(stepScale(settings.peek().uiScale, 1));
export const uiScaleSmaller = () => setScale(stepScale(settings.peek().uiScale, -1));
export const uiScaleReset = () => setScale(1);

let started = false;
export function initUiScaleKeys(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const mac = isMac();
  // Capture phase: before editors and panes, and preventDefault stops the browser's own page zoom.
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.isComposing || !available()) return;
      const a = uiScaleKeyAction(e, mac);
      if (!a) return;
      e.preventDefault();
      e.stopPropagation();
      if (a === "larger") uiScaleLarger();
      else if (a === "smaller") uiScaleSmaller();
      else uiScaleReset();
    },
    true,
  );

  // View ▸ Interface size: larger / smaller / 100%, then the sizes as radio items.
  registerCommand({ id: "view.uiScale.larger", label: () => t("uiScale.larger", "Larger"), shortcut: UI_SCALE_KEYS.larger, run: uiScaleLarger });
  registerCommand({ id: "view.uiScale.smaller", label: () => t("uiScale.smaller", "Smaller"), shortcut: UI_SCALE_KEYS.smaller, run: uiScaleSmaller });
  registerCommand({ id: "view.uiScale.reset", label: () => t("uiScale.reset", "Actual size (100%)"), shortcut: UI_SCALE_KEYS.reset, run: uiScaleReset });
  for (const s of UI_SCALES) {
    registerCommand({
      id: `view.uiScale.${s}`,
      label: () => `${Math.round(s * 100)}%`,
      kind: "radio",
      checked: () => settings.value.uiScale === s,
      run: () => setScale(s),
    });
  }
  registerMenuItems("view.uiScale", ["view.uiScale.larger", "view.uiScale.smaller", "view.uiScale.reset", "-", ...UI_SCALES.map((s) => `view.uiScale.${s}`)]);
  registerMenuItems(MENU.view, [{ submenu: "view.uiScale", label: () => t("settings.uiScale", "Interface size"), visible: available }], { group: "appearance", order: 41 });
}

initUiScaleKeys();
