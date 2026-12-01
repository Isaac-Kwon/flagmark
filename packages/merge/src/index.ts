export {
  planMerge, planRemove, planCommentsFile, formatCommentsFile, texEscape, formatReport, formatRemoveReport, findBlocks, formatBlock, SRC_WINDOW,
} from "./merge";
export type {
  SourceFile, FileSet, MergeOptions, MergePlan, MergeReport, PlacedItem, UnplacedItem, Candidate, FileEdit,
  RemovePlan, RemoveReport, FoundBlock, PlaceHow, CommentsFileOptions, CommentsFilePlan, CommentEntry,
} from "./merge";
export { normalizeTex, normalizeQuote, quoteNeedles, maskComments, WILD } from "./normalize";
export type { Norm } from "./normalize";
export { buildGraph, findIncludeRefs, resolveInclude, normPath, dirName, joinPath, relPath } from "./graph";
export type { Graph, Segment, IncludeRef } from "./graph";
export { unifiedDiff } from "./diff";
export { sha256Hex } from "./sha256";
export { formatMark } from "./merge";
export { loadsReviewable, scanContext, markAllowed, MARK_ENVS } from "./mark";
export type { TexContext } from "./mark";
export { relativizeSynctex, SOURCE_EXTENSIONS } from "./synctex";
export type { RelativizeOptions, RelativizeResult } from "./synctex";
export { PdfDocument, embedFile, decodeStream } from "./pdf";
export type { EmbedOptions, EmbedResult } from "./pdf";
export { attachSynctex, attachMain, SYNCTEX_ATTACHMENT } from "./attach";
export type { AttachResult } from "./attach";
