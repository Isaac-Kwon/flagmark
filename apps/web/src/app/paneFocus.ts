// Ctrl+Alt+Left / Right (Ctrl+Option on macOS): move the keyboard focus to the pane on the left / right in this
// window — PDF, page notes editor, full view (three-pane layout or beside the notes). Panes are ordered by their
// position on screen, so the keys follow whatever layout is showing. No wrap-around at either end.
import { getEditor } from "../notes/controller";

interface Pane {
  root: HTMLElement;
  focus(): void;
}

const visible = (el: Element | null): el is HTMLElement => !!el && el instanceof HTMLElement && el.getClientRects().length > 0;

function panes(): Pane[] {
  const out: Pane[] = [];
  const pdf = document.querySelector(".prPdf");
  const pdfTarget = document.querySelector<HTMLElement>(".prPdf__container");
  if (visible(pdf) && pdfTarget) out.push({ root: pdf, focus: () => pdfTarget.focus() });
  const notes = document.querySelector(".notes");
  if (visible(notes)) out.push({ root: notes, focus: () => getEditor()?.focus() });
  // The full view as a pane (not the dialog): three-pane layout, beside the notes, or its own window.
  for (const fv of document.querySelectorAll(".fv:not(.fv--dialog)")) {
    if (!visible(fv)) continue;
    const target = fv.querySelector<HTMLElement>(".fv-raw, .fv-cm .cm-content");
    if (target) out.push({ root: fv, focus: () => target.focus() });
  }
  return out.sort((a, b) => a.root.getBoundingClientRect().left - b.root.getBoundingClientRect().left);
}

/** Focus the pane left (-1) or right (+1) of the focused one. Returns whether the focus moved. */
export function focusAdjacentPane(dir: -1 | 1): boolean {
  const list = panes();
  if (!list.length) return false;
  const active = document.activeElement;
  // Innermost pane holding the focus (the full view can sit inside the notes pane).
  let cur = -1;
  list.forEach((p, i) => {
    if (active && p.root.contains(active) && (cur < 0 || list[cur].root.contains(p.root))) cur = i;
  });
  const next = cur < 0 ? (dir > 0 ? 0 : list.length - 1) : cur + dir;
  if (next < 0 || next >= list.length || next === cur) return false;
  list[next].focus();
  return true;
}
