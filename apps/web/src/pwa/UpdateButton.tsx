// Host of the lazily loaded update modal (§12.3) and the "update known" attention flag. There is no update button in
// the bars: checking lives in Settings ▸ Updates (settings/UpdatesSection.tsx); a found update shows only a small dot
// on the Settings entry points and the menubar's Help menu. Alt+U opens the modal (pwa/updates.ts).
import { computed, signal } from "@preact/signals";
import type { ComponentType } from "preact";
import { useEffect, useState } from "preact/hooks";
import { summarize, type UpdatePhase, type UpdateProvider } from "./provider";
import { updateModalOpen, updateProvider } from "./updates";
import "./pwa.css";

type ModalProps = { provider: UpdateProvider; onClose: () => void };
const modalComponent = signal<ComponentType<ModalProps> | null>(null);
let loading: Promise<void> | null = null;
function loadModal(): void {
  // Feature chunk (§12.3 file split table): only fetched when the modal is first opened.
  loading ??= import("./UpdateModal").then((m) => void (modalComponent.value = m.UpdateModal)).catch(() => void (loading = null));
}

/** Phases in which a newer release is known (badge / dot / Alt+U). */
export const ATTENTION_PHASES: readonly UpdatePhase[] = ["available", "downloading", "ready", "applying", "error"];

/** A newer release is known (found by a background or manual check): small dot on Settings and Help. */
export const updateAttention = computed(() => {
  if (!updateProvider.running) return false;
  const phase = summarize(updateProvider.layers.value).phase;
  return phase !== "error" && ATTENTION_PHASES.includes(phase);
});

/** Only the first mounted host renders the modal (a window may mount more than one). */
const hosts = signal<number[]>([]);
let nextHost = 1;

export function UpdateModalHost() {
  const [hostId] = useState(() => nextHost++);
  useEffect(() => {
    hosts.value = [...hosts.peek(), hostId];
    return () => void (hosts.value = hosts.peek().filter((h) => h !== hostId));
  }, [hostId]);
  const open = updateModalOpen.value;
  if (open) loadModal();
  const Modal = modalComponent.value;
  if (hosts.value[0] !== hostId || !open || !Modal) return null;
  return <Modal provider={updateProvider} onClose={() => (updateModalOpen.value = false)} />;
}
