// Finds the citations ("[p.5 L12]", "[p.5 L12-14]", "[p.5 L12; p.7 L3-4]", "[p.5]") in a model answer and checks each
// against the document ranges the tools actually showed the model (the evidence). Pure: unit tested in
// test/ai-agent-cite.test.ts. A citation is only a claim; "verified" means the cited lines were really read.
import type { Shown } from "./types";

export interface CitationRef {
  page: number;
  /** null for a page-only reference ("[p.5]"). */
  from: number | null;
  to: number | null;
  verified: boolean;
}

export interface Citation {
  /** Char offsets of the whole bracket (start inclusive, end exclusive) in the text. */
  start: number;
  end: number;
  refs: CitationRef[];
}

// One reference: "p.5", "p. 5", "p.5 L12", "p.5, L12", "p.5 L 12-14", "p.5 L12–L14".
const REF = /p\.?\s*(\d+)(?:\s*[,;]?\s*L\.?\s*(\d+)(?:\s*[-–—]\s*L?\s*(\d+))?)?/gi;
const BRACKET = /\[([^\[\]\n]{1,200})\]/g;
// Fenced blocks (also an unclosed one, to the end) and inline code spans.
const CODE = /```[\s\S]*?(?:```|$)|`[^`\n]*`/g;

function codeRanges(text: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const m of text.matchAll(CODE)) out.push([m.index!, m.index! + m[0].length]);
  return out;
}

/** True when every line in [from, to] of `page` lies inside the union of the evidence ranges. */
function covered(evidence: readonly Shown[], page: number, from: number, to: number): boolean {
  const rs = evidence.filter((e) => e.page === page).sort((a, b) => a.from - b.from);
  let next = from; // first line not yet known to be covered
  for (const r of rs) {
    if (r.from > next) break;
    if (r.to >= next) next = r.to + 1;
    if (next > to) return true;
  }
  return next > to;
}

function parseRefs(body: string, evidence: readonly Shown[], numPages: number): CitationRef[] | null {
  const refs: CitationRef[] = [];
  for (const m of body.matchAll(REF)) {
    const page = Number(m[1]);
    const from = m[2] !== undefined ? Number(m[2]) : null;
    const to = from === null ? null : m[3] !== undefined ? Number(m[3]) : from;
    let verified = page >= 1 && page <= numPages;
    if (verified) {
      if (from === null) verified = evidence.some((e) => e.page === page);
      else verified = from >= 1 && to! >= from && covered(evidence, page, from, to!);
    }
    refs.push({ page, from, to, verified });
  }
  if (!refs.length) return null;
  // Everything but the references must be separators, or this bracket is not a citation ("[see p.5 for details]").
  if (body.replace(REF, "").replace(/[\s,;]/g, "")) return null;
  return refs;
}

export function findCitations(text: string, evidence: readonly Shown[], numPages: number): Citation[] {
  const code = codeRanges(text);
  const out: Citation[] = [];
  for (const m of text.matchAll(BRACKET)) {
    const start = m.index!;
    if (code.some(([a, b]) => start >= a && start < b)) continue;
    const refs = parseRefs(m[1], evidence, numPages);
    if (refs) out.push({ start, end: start + m[0].length, refs });
  }
  return out;
}

/** Number of references and how many of them are not backed by evidence. */
export function citationStats(c: Citation[]): { total: number; unverified: number } {
  let total = 0;
  let unverified = 0;
  for (const cit of c) {
    for (const r of cit.refs) {
      total++;
      if (!r.verified) unverified++;
    }
  }
  return { total, unverified };
}
