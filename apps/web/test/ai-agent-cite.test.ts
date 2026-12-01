import { describe, expect, it } from "vitest";
import { citationStats, findCitations } from "../src/ai/agent/cite";
import type { Shown } from "../src/ai/agent/types";

const ev: Shown[] = [
  { page: 5, from: 10, to: 14 },
  { page: 5, from: 15, to: 20 },
  { page: 7, from: 3, to: 4 },
];

describe("findCitations", () => {
  it("parses single lines, ranges and page-only", () => {
    const text = "A [p.5 L12] B [p.5 L12-14] C [p.7]";
    const c = findCitations(text, ev, 10);
    expect(c).toHaveLength(3);
    expect(c[0].refs).toEqual([{ page: 5, from: 12, to: 12, verified: true }]);
    expect(c[1].refs).toEqual([{ page: 5, from: 12, to: 14, verified: true }]);
    expect(c[2].refs).toEqual([{ page: 7, from: null, to: null, verified: true }]);
    expect(text.slice(c[0].start, c[0].end)).toBe("[p.5 L12]");
  });
  it("accepts format variants", () => {
    for (const s of ["[p. 5 L 12]", "[p.5, L12]", "[P.5 L12–14]", "[p.5 L12-L14]"]) {
      const c = findCitations(s, ev, 10);
      expect(c, s).toHaveLength(1);
      expect(c[0].refs[0].page).toBe(5);
      expect(c[0].refs[0].from).toBe(12);
    }
    expect(findCitations("[p.5 L12–14]", ev, 10)[0].refs[0].to).toBe(14);
  });
  it("handles several refs in one bracket", () => {
    const c = findCitations("[p.5 L12; p.7 L3-4, p.7 L9]", ev, 10);
    expect(c).toHaveLength(1);
    expect(c[0].refs.map((r) => r.verified)).toEqual([true, true, false]);
  });
  it("verifies against combined evidence ranges only", () => {
    const refs = (s: string) => findCitations(s, ev, 10)[0].refs[0].verified;
    expect(refs("[p.5 L14-16]")).toBe(true); // spans two ranges
    expect(refs("[p.5 L9-11]")).toBe(false);
    expect(refs("[p.5 L21]")).toBe(false);
    expect(refs("[p.6 L1]")).toBe(false);
    expect(refs("[p.6]")).toBe(false);
    expect(refs("[p.5 L14-12]")).toBe(false);
  });
  it("rejects pages beyond the document", () => {
    const c = findCitations("[p.5 L12]", ev, 4);
    expect(c[0].refs[0].verified).toBe(false);
  });
  it("ignores brackets that are not citations and code", () => {
    const text = "[see p.5 for details] [1] `[p.5 L12]` and\n```\n[p.5 L12]\n```\n[p.5 L12]";
    const c = findCitations(text, ev, 10);
    expect(c).toHaveLength(1);
    expect(c[0].start).toBe(text.lastIndexOf("[p.5 L12]"));
  });
  it("computes stats", () => {
    const c = findCitations("[p.5 L12] [p.5 L30; p.7]", ev, 10);
    expect(citationStats(c)).toEqual({ total: 3, unverified: 1 });
    expect(citationStats([])).toEqual({ total: 0, unverified: 0 });
  });
});
