// Toolbar quick toggle for the colour theme: system → light → dark (docs/DESIGN.md "Theme and accent").
import { t } from "./i18n";
import type { IconName } from "./Icon";
import { IconButton } from "./IconButton";
import { cycleTheme, nextThemeMode, themeMode } from "./theme";
import type { ThemeMode } from "../settings/schema";

const ICONS: Record<ThemeMode, IconName> = { system: "monitor", light: "sun", dark: "moon" };

export function themeModeLabel(m: ThemeMode): string {
  if (m === "light") return t("theme.light", "Light");
  if (m === "dark") return t("theme.dark", "Dark");
  return t("theme.system", "System");
}

export function ThemeToggle() {
  const mode = themeMode.value;
  const label = t("theme.toggle", "Theme: {mode} (switch to {next})", { mode: themeModeLabel(mode), next: themeModeLabel(nextThemeMode(mode)) });
  return <IconButton icon={ICONS[mode]} label={label} class="theme-toggle" data-testid="theme-toggle" data-mode={mode} onClick={cycleTheme} />;
}
