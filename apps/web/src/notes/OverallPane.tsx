// Overall comment pane: the top half of the Notes pane when the split is on (setting `overallPane`). The overall
// comment is about the PDF as a whole; it is kept in the notes under OVERALL_NOTE (key 0), so it is stored, synced
// between windows, imported and exported with them (§4.2: written under the header line, before page 1).
// The bar under it is the divider (drag or Arrow Up / Down to resize) and labels the page notes below.
import { useEffect, useRef } from "preact/hooks";
import { t } from "../app/i18n";
import { Icon } from "../app/Icon";
import { IconButton } from "../app/IconButton";
import { isPhone } from "../mobile/device";
import { OVERALL_PANE_MAX, OVERALL_PANE_MIN } from "../settings/schema";
import { settings, updateSettings } from "../settings/store";
import { attachOverallEditor } from "./controller";
import { TextareaEditor } from "./editor";
import { handleTypingKey } from "./typingKeys";

/** The split can be used here: not in the phone layout (the Notes sheet is too short for two editors). */
export function overallPaneAvailable(): boolean {
  return !isPhone.value;
}

export function overallPaneShown(): boolean {
  return overallPaneAvailable() && settings.value.overallPane;
}

export function setOverallPane(on: boolean): void {
  updateSettings({ overallPane: on });
}

const clampSize = (pct: number) => Math.round(Math.min(OVERALL_PANE_MAX, Math.max(OVERALL_PANE_MIN, pct)));

export function OverallPane(props: { page: number }) {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const boxRef = useRef<HTMLElement>(null);
  const size = settings.value.overallPaneSize;
  const mono = settings.value.monospace;

  useEffect(() => {
    const ed = new TextareaEditor(taRef.current!);
    const offs = [ed.onKeyDown((e) => void handleTypingKey(e)), attachOverallEditor(ed)];
    return () => {
      offs.forEach((f) => f());
      ed.destroy();
    };
  }, []);

  /** Height in percent of the Notes pane for a divider at clientY. */
  const pctAt = (clientY: number): number | null => {
    const box = boxRef.current;
    const pane = box?.parentElement;
    if (!box || !pane) return null;
    const total = pane.getBoundingClientRect().height;
    if (total <= 0) return null;
    return ((clientY - box.getBoundingClientRect().top) / total) * 100;
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const pct = pctAt(ev.clientY);
      if (pct !== null) updateSettings({ overallPaneSize: clampSize(pct) });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const onDividerKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowUp" ? -5 : e.key === "ArrowDown" ? 5 : 0;
    if (!step) return;
    e.preventDefault();
    updateSettings({ overallPaneSize: clampSize(size + step) });
  };

  return (
    <>
      <section ref={boxRef} class="notes-overall" style={{ flexBasis: `${size}%` }} aria-label={t("overall.title", "Overall comment")} data-testid="notes-overall">
        <div class="notes-sub-head">
          <Icon name="file-text" />
          <span class="notes-sub-head__title">{t("overall.title", "Overall comment")}</span>
          <span class="notes-sub-head__hint">{t("overall.hint", "whole PDF")}</span>
          <span class="notes-spacer" />
          <IconButton icon="x" label={t("overall.hide", "Hide the overall comment pane")} onClick={() => setOverallPane(false)} />
        </div>
        <textarea
          ref={taRef}
          class={mono ? "notes-editor notes-editor--mono notes-overall__editor" : "notes-editor notes-overall__editor"}
          data-testid="notes-overall-editor"
          aria-label={t("overall.editorLabel", "Overall comment (about the whole PDF)")}
          spellcheck={false}
          placeholder={t(
            "overall.placeholder",
            "Comments about the PDF as a whole (Markdown).\nThey go at the top of the review, before page 1. Quotes always go to the page notes below.",
          )}
        />
      </section>
      <div
        class="notes-sub-head notes-divider"
        role="separator"
        aria-orientation="horizontal"
        aria-valuenow={size}
        aria-valuemin={OVERALL_PANE_MIN}
        aria-valuemax={OVERALL_PANE_MAX}
        aria-label={t("overall.resize", "Resize the overall comment pane")}
        title={t("overall.resize", "Resize the overall comment pane")}
        tabIndex={0}
        data-testid="notes-overall-divider"
        onPointerDown={onPointerDown}
        onKeyDown={onDividerKey}
      >
        <Icon name="note" />
        <span class="notes-sub-head__title">{t("overall.pageTitle", "Page {p}", { p: props.page })}</span>
        <span class="notes-divider__grip" aria-hidden="true" />
      </div>
    </>
  );
}
