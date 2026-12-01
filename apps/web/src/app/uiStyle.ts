// UI style (overleaf | macos | notion; docs/DESIGN.md "UI styles"): labels + setter shared by the Settings dialog
// and the menubar's View > UI style submenu. The style itself is applied to <html data-style> by app/theme.ts.
import { UI_STYLES, type UiStyle } from "../settings/schema";
import { settings, updateSettings } from "../settings/store";
import { t } from "./i18n";

export { UI_STYLES };
export type { UiStyle };

export function uiStyleLabel(id: UiStyle): string {
  switch (id) {
    case "macos":
      return t("uiStyle.macos", "macOS");
    case "notion":
      return t("uiStyle.notion", "Notion minimal");
    default:
      return t("uiStyle.overleaf", "Overleaf");
  }
}

export const currentUiStyle = (): UiStyle => settings.value.uiStyle;
export const setUiStyle = (id: UiStyle): void => updateSettings({ uiStyle: id });
