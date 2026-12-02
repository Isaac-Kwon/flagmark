// Caret geometry of a plain <textarea> (shared by the quick-access button and the inline suggestion box).
import { layoutRect } from "../../app/zoom";
const MIRROR_PROPS = [
  "boxSizing", "width", "overflowX", "overflowY", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
  "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "fontStyle", "fontVariant", "fontWeight", "fontStretch",
  "fontSize", "lineHeight", "fontFamily", "textAlign", "textTransform", "textIndent", "letterSpacing", "wordSpacing", "tabSize",
] as const;

/** Layout-px coordinates (app/zoom.ts) of character offset `pos` in a textarea (mirror-div technique). */
export function textareaCaretRect(ta: HTMLTextAreaElement, pos: number): { x: number; y: number; h: number } {
  const cs = getComputedStyle(ta);
  const div = document.createElement("div");
  for (const p of MIRROR_PROPS) (div.style as unknown as Record<string, string>)[p] = cs[p];
  div.style.position = "absolute";
  div.style.visibility = "hidden";
  div.style.whiteSpace = "pre-wrap";
  div.style.overflowWrap = "break-word";
  div.style.top = "0";
  div.style.left = "-9999px";
  div.textContent = ta.value.slice(0, pos);
  const mark = document.createElement("span");
  mark.textContent = ta.value.slice(pos) || ".";
  div.appendChild(mark);
  document.body.appendChild(div);
  const lh = Number.parseFloat(cs.lineHeight) || Number.parseFloat(cs.fontSize) * 1.4 || 18;
  const x0 = mark.offsetLeft;
  const y0 = mark.offsetTop;
  div.remove();
  const r = layoutRect(ta);
  return { x: r.left + x0 - ta.scrollLeft, y: r.top + y0 - ta.scrollTop, h: lh };
}
