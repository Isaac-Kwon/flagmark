import { describe, expect, it } from "vitest";
import { isQuestionMark, keyName } from "../src/notes/keys";
import {
  adjacentPageWithNotes, conflictingPages, deleteNotes, hashMatches, mergeHistory, mergeImportedNotes, notesToRecord,
  outOfRangePages, recordToNotes, reviewerFromSettings,
} from "../src/notes/pure";

const k = (key: string, code: string, altKey = false, shiftKey = false) => ({ key, code, altKey, shiftKey });

describe("keyName", () => {
  it("prefers key", () => expect(keyName(k("s", "KeyS"))).toBe("s"));
  it("uses code for IME Process", () => expect(keyName(k("Process", "PageDown"))).toBe("PageDown"));
  it("uses code for non-Latin (Korean 2-set)", () => expect(keyName(k("ㄴ", "KeyS"))).toBe("s"));
  it("uses code for Alt (macOS special chars)", () => expect(keyName(k("ç", "KeyC", true))).toBe("c"));
  it("AZERTY a keeps key", () => expect(keyName(k("a", "KeyQ"))).toBe("a"));
  it("named keys", () => expect(keyName(k("PageUp", "PageUp"))).toBe("PageUp"));
  it("question mark", () => {
    expect(isQuestionMark(k("?", "Slash", false, true))).toBe(true);
    expect(isQuestionMark(k("Process", "Slash", false, true))).toBe(true);
    expect(isQuestionMark(k("/", "Slash"))).toBe(false);
  });
});

describe("pure helpers", () => {
  it("adjacent page with notes", () => {
    const s = [2, 5, 9, 30];
    expect(adjacentPageWithNotes(s, 5, 1, 10)).toBe(9);
    expect(adjacentPageWithNotes(s, 5, -1, 10)).toBe(2);
    expect(adjacentPageWithNotes(s, 9, 1, 10)).toBeNull();
    expect(adjacentPageWithNotes(s, 9, 1, 0)).toBe(30);
  });
  it("out of range", () => {
    const m = new Map([[3, "a"], [12, "b"], [15, "  "], [11, "c"]]);
    expect(outOfRangePages(m, 10)).toEqual([11, 12]);
    expect(outOfRangePages(m, 0)).toEqual([]);
  });
  it("import merge", () => {
    const cur = new Map([[1, "mine"], [2, "x"]]);
    const imp = new Map([[1, "theirs"], [3, "new"]]);
    expect(conflictingPages(cur, imp)).toEqual([1]);
    expect([...mergeImportedNotes(cur, imp, "append")]).toEqual([[1, "mine\n\ntheirs"], [2, "x"], [3, "new"]]);
    expect(mergeImportedNotes(cur, imp, "replace").get(1)).toBe("theirs");
  });
  it("history merge", () => {
    const a = { time: "t1", name: "A", hash8: "h" };
    const b = { time: "t2", name: null, hash8: "h" };
    expect(mergeHistory([], [a])).toEqual([a]);
    expect(mergeHistory([a, b], [a])).toEqual([a, b]);
  });
  it("hash match", () => {
    expect(hashMatches("a1b2c3d4", "a1b2c3d4ffff")).toBe(true);
    expect(hashMatches("deadbeef", "a1b2c3d4ffff")).toBe(false);
    expect(hashMatches(null, "x")).toBe(true);
  });
  it("record roundtrip drops blanks", () => {
    const r = notesToRecord(new Map([[1, "a"], [2, " "]]));
    expect(r).toEqual({ 1: "a" });
    expect(recordToNotes(r).get(1)).toBe("a");
  });
  it("reviewer from settings", () => {
    expect(reviewerFromSettings('{"reviewerName":" J. Doe "}')).toBe("J. Doe");
    expect(reviewerFromSettings("nope")).toBeNull();
    expect(reviewerFromSettings(null)).toBeNull();
  });
});

describe("deleteNotes", () => {
  const m = new Map([[0, "overall"], [1, "a"], [3, "c"], [99, "out of range"]]);
  it("removes only the given page", () => expect([...deleteNotes(m, "page", 3, 0)]).toEqual([[0, "overall"], [1, "a"], [99, "out of range"]]));
  it("removes every page but keeps the overall comment", () => expect([...deleteNotes(m, "pages", 3, 0)]).toEqual([[0, "overall"]]));
  it("removes everything", () => expect(deleteNotes(m, "everything", 3, 0).size).toBe(0));
  it("does not change the input", () => {
    deleteNotes(m, "everything", 1, 0);
    expect(m.size).toBe(4);
  });
});
