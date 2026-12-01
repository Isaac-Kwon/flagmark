// Built-in top-level menus (§2.1). Tools that arrive later add their own with registerMenu({ id, label, order })
// using an order between Go (40) and Help (90), and contribute entries with registerMenuItems(id, …).
import { t } from "../app/i18n";
import { MENU, registerMenu } from "./registry";

let done = false;
export function registerCoreMenus(): void {
  if (done) return;
  done = true;
  registerMenu({ id: MENU.file, label: () => t("menu.file", "File"), order: 10 });
  registerMenu({ id: MENU.edit, label: () => t("menu.edit", "Edit"), order: 20 });
  registerMenu({ id: MENU.view, label: () => t("menu.view", "View"), order: 30 });
  registerMenu({ id: MENU.go, label: () => t("menu.go", "Go"), order: 40 });
  registerMenu({ id: MENU.help, label: () => t("menu.help", "Help"), order: 90 });
}

registerCoreMenus();
