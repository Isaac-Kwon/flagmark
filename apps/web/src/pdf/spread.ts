// Two-page spreads as page arithmetic, shared by the PDF viewer and the Notes page navigation (§6).
import type { PdfSpreadMode } from "../settings/schema";
import { settings } from "../settings/store";
import { isPhone } from "../mobile/device";

/** Spread mode in effect: the iPhone layout is always single page (§2.3), whatever the setting says. */
export function effectivePdfSpread(): PdfSpreadMode {
  return isPhone.value ? "none" : settings.value.pdfSpread;
}

/** First page of the row (spread) that contains `page`. "odd": 1-2, 3-4…; "even": 1, 2-3, 4-5… */
export function spreadRowStart(page: number, mode: PdfSpreadMode): number {
  if (mode === "none") return page;
  if (mode === "odd") return page % 2 === 1 ? page : page - 1;
  return page === 1 ? 1 : page % 2 === 0 ? page : page - 1;
}

/** Last page of the row (spread) that contains `page`; `pagesCount` 0 means unknown. */
export function spreadRowEnd(page: number, mode: PdfSpreadMode, pagesCount: number): number {
  if (mode === "none") return page;
  const start = spreadRowStart(page, mode);
  if (mode === "even" && start === 1) return 1;
  return pagesCount > 0 ? Math.min(start + 1, pagesCount) : start + 1;
}

/**
 * First page of the next (`delta` 1) or previous (-1) spread from `page`, clamped to the document;
 * in single-page mode simply page ± 1.
 */
export function stepSpread(page: number, delta: 1 | -1, mode: PdfSpreadMode, pagesCount: number): number {
  const raw = delta > 0 ? spreadRowEnd(page, mode, pagesCount) + 1 : spreadRowStart(page, mode) - 1;
  const max = pagesCount > 0 ? pagesCount : Infinity;
  return spreadRowStart(Math.max(1, Math.min(raw, max)), mode);
}
