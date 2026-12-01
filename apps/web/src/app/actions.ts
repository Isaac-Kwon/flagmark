// Cross-pane action registry. Panes register implementations at mount time so that
// the PDF pane and the Notes pane never import each other directly.
import type { LineRange } from "@pdf-reviewer/core";

export interface QuoteRequest {
  page: number;
  lines?: LineRange;
  area?: [number, number, number, number];
  src?: { path: string; start: number; end: number };
  text: string;
  latex?: string;
}

export interface Actions {
  /** Insert a quote into the notes of `q.page` (Notes pane implements, §4.5). */
  insertQuote(q: QuoteRequest): void;
  /** Open a PDF file chosen by the user (document lifecycle implements). */
  openFile(file: File): Promise<void>;
  /** Open a drop / selection: the PDF replaces the open one, a .synctex.gz and a review .md go to it (§5, §10.1). */
  openFiles(files: readonly File[]): Promise<void>;
  /** Copy the full review output to the clipboard (§4.7). */
  copyOutput(): Promise<void>;
  /** Save the review .md (§4.7). */
  saveOutput(): Promise<void>;
  /** Import a review .md (§4.7). */
  importReview(file: File): Promise<void>;
  /** Focus the PDF find input. */
  focusFind(): void;
  /** Ask for a page number and go there (Alt+G). */
  promptGotoPage(): void;
}

const notImpl = (name: string) => () => {
  console.warn(`action ${name} not registered`);
  return Promise.resolve();
};

export const actions: Actions = {
  insertQuote: notImpl("insertQuote"),
  openFile: notImpl("openFile"),
  openFiles: notImpl("openFiles"),
  copyOutput: notImpl("copyOutput"),
  saveOutput: notImpl("saveOutput"),
  importReview: notImpl("importReview"),
  focusFind: notImpl("focusFind"),
  promptGotoPage: notImpl("promptGotoPage"),
};

export function registerActions(partial: Partial<Actions>): void {
  Object.assign(actions, partial);
}
