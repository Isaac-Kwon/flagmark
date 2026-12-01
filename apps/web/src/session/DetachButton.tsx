// Pane header controls for detachment (§5): ⧉ in the main window, "Attach" in a detached window, and
// "bring back" in the main window's remaining pane. Desktop only (§2.3): hidden on coarse/narrow screens.
import { t } from "../app/i18n";
import { attachFromDetached, detach, detachedPane, detachedStatus, requestAttach, windowRole } from "./index";
import type { PaneName } from "./protocol";
import "./session.css";

const paneLabel = (p: PaneName) => (p === "notes" ? t("detach.paneNotes", "Notes") : t("detach.panePdf", "PDF"));

export function DetachButton({ pane }: { pane: PaneName }) {
  if (windowRole.kind === "detached") {
    return (
      <button
        type="button"
        class="detach-btn detach-btn--attach"
        title={t("detach.attachTitle", "Put this pane back into the main window")}
        onClick={attachFromDetached}
      >
        ⧈ {t("detach.attach", "Attach")}
      </button>
    );
  }
  const out = detachedPane.value;
  if (out && out !== pane) {
    const label = t("detach.bringBack", "Bring back {pane}", { pane: paneLabel(out) });
    return (
      <button type="button" class="detach-btn detach-btn--back" title={label} aria-label={label} onClick={requestAttach}>
        ⧈
      </button>
    );
  }
  if (out) return null;
  const label =
    pane === "notes"
      ? t("detach.notes", "Open Notes in a separate window")
      : t("detach.pdf", "Open the PDF in a separate window");
  return (
    // window.open runs synchronously inside this click handler (popup blockers, §5).
    <button type="button" class="detach-btn detach-btn--detach" title={label} aria-label={label} onClick={() => detach(pane)}>
      ⧉
    </button>
  );
}

/** Shown in a detached window until the main window has sent the document. */
export function DetachedWaiting() {
  const lost = detachedStatus.value === "lost";
  return (
    <div class="detach-wait" role="status">
      <p>
        {lost
          ? t("detach.lost", "The main window is not available. Close this window and open the PDF again.")
          : t("detach.connecting", "Connecting to the main window…")}
      </p>
      {lost && (
        <button type="button" class="detach-btn" onClick={() => window.close()}>
          {t("common.close", "Close")}
        </button>
      )}
    </div>
  );
}
