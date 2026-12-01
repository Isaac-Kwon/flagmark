// Host of the update modal (§12.3), the "update known" attention flag and the menubar's "Update"
// button. Checking runs in the background (pwa/updates.ts: start, focus, hourly) and from Settings ▸ Updates
// (settings/UpdatesSection.tsx); a found update shows the button at the right end of the menubar plus a small dot
// on the Settings entry points and the Help menu. The button and Alt+U open the modal.
import { computed, signal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { t } from "../app/i18n";
import { Icon } from "../app/Icon";
import { summarize, type UpdateLayer, type UpdatePhase, type UpdateProvider } from "./provider";
import { openUpdateModal, updateModalChecked, updateModalOpen, updateProvider } from "./updates";
// In the main bundle, not a lazy chunk: the modal is needed exactly when this page's release is outdated, and its
// chunk can be gone from the server by then (Pages keeps two releases; a page loaded from the network before the
// service worker cached its release has no cached copy). The import then failed silently and the Update button,
// or Settings ▸ Updates ▸ Update, did nothing until the app was restarted.
import { UpdateModal } from "./UpdateModal";
import "./pwa.css";

/** Phases in which a newer release is known (badge / dot / Alt+U). */
export const ATTENTION_PHASES: readonly UpdatePhase[] = ["available", "downloading", "ready", "applying", "error"];

/** A newer release is known (found by a background or manual check): small dot on Settings and Help. */
export const updateAttention = computed(() => {
  if (!updateProvider.running) return false;
  const phase = summarize(updateProvider.layers.value).phase;
  return phase !== "error" && ATTENTION_PHASES.includes(phase);
});

/** Text of the buttons that open the update modal (menubar, Settings ▸ Updates). */
export function updateActionText(layers: UpdateLayer[]): string {
  const s = summarize(layers);
  if (s.phase === "downloading") return t("update.badgeProgress", "Updating {percent}%", { percent: s.percent ?? 0 });
  // A shell that cannot update itself only opens the GitHub Release page: nothing to reload.
  if ((s.phase === "ready" || s.phase === "applying") && !s.downloadPage)
    return s.readyElsewhere ? t("update.badgeReadyElsewhere", "New version ready") : t("update.badgeReady", "Reload to update");
  return t("update.badge", "Update");
}

/** Right end of the menubar: shown while a newer release is known; opens the update modal. */
export function MenubarUpdateButton({ short = false }: { short?: boolean }) {
  if (!updateAttention.value) return null;
  const layers = updateProvider.layers.value;
  const full = updateActionText(layers);
  const phase = summarize(layers).phase;
  // Phone bar: keep it short unless the progress is the news.
  const text = short && phase !== "downloading" ? t("update.badge", "Update") : full;
  return (
    <button
      type="button"
      class="menubar-update"
      data-testid="menubar-update"
      data-phase={phase}
      title={`${full} (Alt+U)`}
      aria-keyshortcuts="Alt+U"
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => openUpdateModal()}
    >
      <Icon name="download" size="sm" />
      <span>{text}</span>
    </button>
  );
}

/** Only the first mounted host renders the modal (a window may mount more than one). */
const hosts = signal<number[]>([]);
let nextHost = 1;

export function UpdateModalHost() {
  const [hostId] = useState(() => nextHost++);
  useEffect(() => {
    hosts.value = [...hosts.peek(), hostId];
    return () => void (hosts.value = hosts.peek().filter((h) => h !== hostId));
  }, [hostId]);
  if (hosts.value[0] !== hostId || !updateModalOpen.value) return null;
  return <UpdateModal provider={updateProvider} checked={updateModalChecked.value} onClose={() => (updateModalOpen.value = false)} />;
}
