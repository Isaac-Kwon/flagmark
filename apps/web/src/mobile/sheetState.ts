// Phone notes-sheet snap state, kept in a CSS-free module so non-mobile code (notes/controller.ts) can read and
// set it without pulling mobile.css into the shared chunk ahead of pdf.css (that reordering broke the outline sheet).
import { signal } from "@preact/signals";

export type SheetSnap = "collapsed" | "half" | "full";

/** Current snap (shared so tests and other modules can read it). */
export const sheetSnap = signal<SheetSnap>("collapsed");
