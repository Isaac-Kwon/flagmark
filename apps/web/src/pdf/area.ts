// Area selection (§4.6): pure percent math + quote builder. The drawing UI is areaLayer.tsx.
import { computeItemBoxes, extractItemsText, itemsInBox } from "@pdf-reviewer/core";
import { actions, type QuoteRequest } from "../app/actions";
import { setCurrentPage, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { getPageLines, type PageLinesEntry } from "./lineCache";

export type AreaPercent = [number, number, number, number];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Remove float noise (0.3 * 100 = 30.000000000000004) before floor/ceil. */
const snap = (v: number) => Math.round(v * 1e6) / 1e6;

/**
 * Drag rectangle -> percent box. Inputs are in the same unit (e.g. CSS px) relative to the page's top-left
 * corner; `width`/`height` are the page size in that unit. Integers, rounded outward (floor for x0/y0, ceil
 * for x1/y1), clamped to 0..100, origin top-left. The two drag corners may come in any order.
 */
export function boxToPercent(ax: number, ay: number, bx: number, by: number, width: number, height: number): AreaPercent {
  const px = (v: number, size: number) => clamp((v / size) * 100, 0, 100);
  const x0 = px(Math.min(ax, bx), width);
  const x1 = px(Math.max(ax, bx), width);
  const y0 = px(Math.min(ay, by), height);
  const y1 = px(Math.max(ay, by), height);
  return [Math.floor(snap(x0)), Math.floor(snap(y0)), Math.ceil(snap(x1)), Math.ceil(snap(y1))];
}

/** Percent box -> viewport coords at scale 1 (page rotation already applied by the viewport). */
export function percentToViewport(area: AreaPercent, width: number, height: number) {
  return {
    x0: (area[0] / 100) * width,
    y0: (area[1] / 100) * height,
    x1: (area[2] / 100) * width,
    y1: (area[3] / 100) * height,
  };
}

/** Build the quote for a box on a page whose line model is known (entry null = no text / unavailable). */
export function buildAreaQuote(page: number, area: AreaPercent, entry: PageLinesEntry | null): QuoteRequest {
  if (!entry || !entry.hasText) return { page, area, text: "" };
  const vp = percentToViewport(area, entry.viewport.width, entry.viewport.height);
  const selected = itemsInBox(computeItemBoxes(entry.items, entry.viewport), vp);
  const q = extractItemsText(entry.items, entry.pageLines, selected);
  if (q.text === "") return { page, area, text: "" };
  return { page, area, lines: q.lines, text: q.text };
}

/** Quote the box drawn on `page` and insert it into that page's notes. */
export async function quoteArea(page: number, area: AreaPercent): Promise<QuoteRequest> {
  let entry: PageLinesEntry | null = null;
  try {
    entry = await getPageLines(page);
  } catch (e) {
    console.error("[pdf] area quote: no line model", e);
    showStatus(t("pdf.area.failed", "Could not read the text of this area; inserted the area only."), "error");
  }
  const q = buildAreaQuote(page, area, entry);
  actions.insertQuote(q);
  setCurrentPage(page, "quote");
  return q;
}
