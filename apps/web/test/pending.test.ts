import { describe, expect, it } from "vitest";
import { mergePending } from "../src/storage/pending";

const p = (t: number, pages: Record<number, string>, full = false) => ({ v: 1 as const, t, full, pages, history: [] });

describe("mergePending", () => {
  it("ignores a snapshot that is not newer", () => {
    expect(mergePending({ pages: { 1: "a" }, history: [], updatedAt: 10 }, p(10, { 1: "b" }))).toBeNull();
  });
  it("overlays changed pages and deletes blanks", () => {
    const m = mergePending({ pages: { 1: "a", 2: "x" }, history: [], updatedAt: 5 }, p(9, { 1: "b", 2: "" }));
    expect(m?.pages).toEqual({ 1: "b" });
    expect(m?.updatedAt).toBe(9);
  });
  it("full snapshot replaces everything; works without a stored record", () => {
    expect(mergePending({ pages: { 3: "z" }, history: [], updatedAt: 1 }, p(2, { 1: "a" }, true))?.pages).toEqual({ 1: "a" });
    expect(mergePending(null, p(2, { 4: "q" }))?.pages).toEqual({ 4: "q" });
  });
});
