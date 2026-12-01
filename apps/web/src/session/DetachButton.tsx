// Pane header controls for detachment (§5): ⧉ in the main window, "Attach" in a detached window, and
// "bring back" in the main window's remaining pane. Desktop only (§2.3): hidden on coarse/narrow screens.
import { t } from "../app/i18n";
import { attachFromDetached, detach, detachedPane, detachedStatus, requestAttach, windowRole } from "./index";
import type { PaneName } from "./protocol";
import { IconButton } from "../app/IconButton";
import "./session.css";

const menuProps = (on: boolean | undefined, label: string) => (on ? { role: "menuitem" as const, text: label } : {});
const paneLabel = (p: PaneName) => (p === "notes" ? t("detach.paneNotes", "Notes") : t("detach.panePdf", "PDF"));

/** `menuItem`: render as a menu item with visible text (PDF toolbar overflow menu); the attach button never moves. */
export function DetachButton({ pane, menuItem }: { pane: PaneName; menuItem?: boolean }) {
  if (windowRole.kind === "detached") {
    if (menuItem) return null;
    return (
      <IconButton
        icon="pop-in"
        class="detach-btn detach-btn--attach"
        label={t("detach.attach", "Attach")}
        text={t("detach.attach", "Attach")}
        title={t("detach.attachTitle", "Put this pane back into the main window")}
        onClick={attachFromDetached}
      />
    );
  }
  const out = detachedPane.value;
  if (out && out !== pane) {
    const label = t("detach.bringBack", "Bring back {pane}", { pane: paneLabel(out) });
    return (
      <IconButton icon="pop-in" class="detach-btn detach-btn--back" label={label} {...menuProps(menuItem, label)} onClick={requestAttach} />
    );
  }
  if (out) return null;
  const label =
    pane === "notes"
      ? t("detach.notes", "Open Notes in a separate window")
      : t("detach.pdf", "Open the PDF in a separate window");
  return (
    // window.open runs synchronously inside this click handler (popup blockers, §5).
    <IconButton icon="pop-out" class="detach-btn detach-btn--detach" label={label} {...menuProps(menuItem, label)} onClick={() => detach(pane)} />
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
        <button type="button" class="btn detach-btn" onClick={() => window.close()}>
          {t("common.close", "Close")}
        </button>
      )}
    </div>
  );
}
