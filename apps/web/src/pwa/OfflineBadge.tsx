import { offlineStatus } from "./status";
import { t } from "../app/i18n";

/** Small status text: "Preparing offline 42%" -> "Ready offline". Renders nothing when unsupported/idle. */
export function OfflineBadge() {
  const s = offlineStatus.value;
  if (s.state === "unsupported") return null;
  const text =
    s.state === "preparing"
      ? t("pwa.preparing", "Preparing offline {percent}%", { percent: s.percent })
      : s.state === "ready"
        ? t("pwa.ready", "Ready offline")
        : t("pwa.error", "Offline unavailable");
  return (
    <span class="offline-badge" data-state={s.state} role="status" aria-live="polite">
      {text}
    </span>
  );
}
