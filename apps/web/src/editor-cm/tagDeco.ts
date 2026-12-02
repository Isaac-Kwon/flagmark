// Mark decorations for review tags (livePreview "tag" specs), shared by the Formatted editor and the full view.
// The colour arrives validated (notes/tags.ts tagCss: a preset value or "#rrggbb"), so it is safe in a style attribute.
import { Decoration } from "@codemirror/view";

const cache = new Map<string, Decoration>();

export function tagDeco(color: string, chip: boolean): Decoration {
  const k = `${color}|${chip ? 1 : 0}`;
  let d = cache.get(k);
  if (!d) {
    d = Decoration.mark({ class: chip ? "cm-md-tag cm-md-tag--chip" : "cm-md-tag", attributes: { style: `--tag-c: ${color}` } });
    cache.set(k, d);
  }
  return d;
}
