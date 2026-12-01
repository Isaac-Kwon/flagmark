// Header "Update" badge button (§12.3 step 2) and host of the lazily loaded update modal.
// With no update known it renders a small "Check for updates" button (the menu item of §12.3 step 1).
import { signal } from "@preact/signals";
import type { ComponentType } from "preact";
import { useEffect, useState } from "preact/hooks";
import { t } from "../app/i18n";
import { summarize, type UpdateProvider } from "./provider";
import { checkForUpdates, openUpdateModal, updateModalOpen, updateProvider } from "./updates";
import { Icon } from "../app/Icon";
import { IconButton } from "../app/IconButton";
import "./pwa.css";

type ModalProps = { provider: UpdateProvider; onClose: () => void };
const modalComponent = signal<ComponentType<ModalProps> | null>(null);
let loading: Promise<void> | null = null;
function loadModal(): void {
  // Feature chunk (§12.3 file split table): only fetched when the modal is first opened.
  loading ??= import("./UpdateModal").then((m) => void (modalComponent.value = m.UpdateModal)).catch(() => void (loading = null));
}

/** Only the first mounted button hosts the modal (a window may render more than one button). */
const hosts = signal<number[]>([]);
let nextHost = 1;

export function UpdateButton(props: { compact?: boolean }) {
  const [hostId] = useState(() => nextHost++);
  useEffect(() => {
    hosts.value = [...hosts.peek(), hostId];
    return () => void (hosts.value = hosts.peek().filter((h) => h !== hostId));
  }, [hostId]);

  const layers = updateProvider.layers.value;
  const s = summarize(layers);
  const open = updateModalOpen.value;
  if (open) loadModal();
  const Modal = modalComponent.value;
  const isHost = hosts.value[0] === hostId;
  const modal = isHost && open && Modal ? <Modal provider={updateProvider} onClose={() => (updateModalOpen.value = false)} /> : null;

  if (!updateProvider.running) return null; // dev server

  let text: string | null = null;
  if (s.phase === "available" || s.phase === "error") text = t("update.badge", "Update");
  else if (s.phase === "downloading") text = t("update.badgeProgress", "Updating {percent}%", { percent: s.percent ?? 0 });
  else if (s.phase === "ready" || s.phase === "applying")
    text = s.readyElsewhere ? t("update.badgeReadyElsewhere", "New version ready") : t("update.badgeReady", "Reload to update");

  return (
    <>
      {text ? (
        <button
          type="button"
          class="btn update-btn"
          data-testid="update-button"
          data-phase={s.phase}
          title={t("update.badgeTitle", "A new version is available (Alt+U)")}
          onClick={openUpdateModal}
        >
          <Icon name={s.phase === "error" ? "alert" : "download"} size="sm" />
          {text}
        </button>
      ) : props.compact ? (
        <IconButton icon="refresh" class="update-check" data-testid="update-check" label={t("update.check", "Check for updates")} onClick={() => void checkForUpdates()} />
      ) : (
        <button type="button" class="open-link update-check" data-testid="update-check" onClick={() => void checkForUpdates()}>
          {t("update.check", "Check for updates")}
        </button>
      )}
      {modal}
    </>
  );
}
