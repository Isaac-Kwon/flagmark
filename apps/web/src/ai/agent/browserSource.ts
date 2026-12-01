// The open PDF as a DocSource for the exploration tools: the app's own line-numbered text (§4.4) and the PDF's
// outline, read in the window that owns the job (docs/LLM.md A.7).
import { documentOutline, numPages, pageLines } from "../docText";
import type { DocSource } from "./docTools";

export const browserDocSource: DocSource = { numPages, pageLines, outline: documentOutline };
