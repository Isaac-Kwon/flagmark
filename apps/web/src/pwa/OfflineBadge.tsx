import { offlineStatus } from "./status";
import { t } from "../app/i18n";

/**
 * Small status text: "Preparing offline 42%" -> "Ready offline". Renders nothing when unsupported/idle.
 * Floating (default): bottom-right corner of the PDF pane, clear of every control (app/app.css). `inline`: part of
 * the Notes footer flow in windows without a PDF pane, so it can never cover the footer buttons.
 */
export function OfflineBadge({ inline = false }: { inline?: boolean }) {
  const s = offlineStatus.value;
  if (s.state === "unsupported") return null;
  const text =
    s.state === "preparing"
      ? t("pwa.preparing", "Preparing offline {percent}%", { percent: s.percent })
      : s.state === "ready"
        ? t("pwa.ready", "Ready offline")
        : t("pwa.error", "Offline unavailable");
  return (
    <span class={inline ? "offline-badge offline-badge--inline" : "offline-badge"} data-state={s.state} role="status" aria-live="polite">
      {text}
    </span>
  );
}
