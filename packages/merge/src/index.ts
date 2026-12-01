export { planMerge, planRemove, formatReport, formatRemoveReport, findBlocks, formatBlock, SRC_WINDOW } from "./merge";
export type {
  SourceFile, FileSet, MergeOptions, MergePlan, MergeReport, PlacedItem, UnplacedItem, Candidate, FileEdit,
  RemovePlan, RemoveReport, FoundBlock, PlaceHow,
} from "./merge";
export { normalizeTex, normalizeQuote, quoteNeedles, maskComments, WILD } from "./normalize";
export type { Norm } from "./normalize";
export { buildGraph, findIncludeRefs, resolveInclude, normPath, dirName, joinPath, relPath } from "./graph";
export type { Graph, Segment, IncludeRef } from "./graph";
export { unifiedDiff } from "./diff";
export { sha256Hex } from "./sha256";
