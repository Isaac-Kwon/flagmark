import { describe, expect, it } from "vitest";
import { indentEdit } from "../src/notes/indent";

/** Apply the edit and return the new text with the selection. */
function run(text: string, from: number, to: number, size: 2 | 4, outdent = false) {
  const e = indentEdit(text, { from, to }, size, outdent);
  if (!e) return null;
  return { text: text.slice(0, e.from) + e.insert + text.slice(e.to), selFrom: e.selFrom, selTo: e.selTo };
}

describe("indentEdit", () => {
  it("inserts spaces at a caret on a plain line", () => {
    expect(run("hello", 2, 2, 2)).toEqual({ text: "he  llo", selFrom: 4, selTo: 4 });
    expect(run("hello", 2, 2, 4)).toEqual({ text: "he    llo", selFrom: 6, selTo: 6 });
  });

  it("inserts into an empty document", () => {
    expect(run("", 0, 0, 4)).toEqual({ text: "    ", selFrom: 4, selTo: 4 });
  });

  it("nests a list item by indenting the whole line, caret follows", () => {
    for (const marker of ["- ", "* ", "+ ", "1. ", "2) ", "- [ ] ", "- [x] ", "> "]) {
      const line = `${marker}item`;
      const caret = line.length - 2;
      const r = run(`a\n${line}\nb`, 2 + caret, 2 + caret, 2)!;
      expect(r.text).toBe(`a\n  ${line}\nb`);
      expect(r.selFrom).toBe(2 + caret + 2);
      expect(r.selTo).toBe(r.selFrom);
    }
    expect(run("- a", 3, 3, 4)!.text).toBe("    - a");
  });

  it("indents an already nested item further", () => {
    expect(run("  - a", 5, 5, 2)!.text).toBe("    - a");
  });

  it("caret at the start of a list line moves with the line", () => {
    expect(run("- a", 0, 0, 2)).toEqual({ text: "  - a", selFrom: 2, selTo: 2 });
  });

  it("indents every touched line of a multi-line selection and keeps the selection", () => {
    const text = "one\ntwo\n\nthree";
    const r = run(text, 1, 12, 2)!;
    expect(r.text).toBe("  one\n  two\n\n  three");
    // Start is inside "one" (shifted by its indent); end is after "thr" (shifted by three indents).
    expect(r.text.slice(r.selFrom, r.selTo)).toBe("ne\n  two\n\n  thr");
  });

  it("a selection ending at a line start does not touch that line", () => {
    const r = run("one\ntwo\nthree", 0, 8, 4)!;
    expect(r.text).toBe("    one\n    two\nthree");
  });

  it("indents a whole selected line, covering the new indent", () => {
    const r = run("foo\nbar", 0, 3, 2)!;
    expect(r.text).toBe("  foo\nbar");
    expect(r.selFrom).toBe(0);
    expect(r.selTo).toBe(5);
  });

  it("a selection of only empty lines changes nothing", () => {
    expect(run("a\n\n\nb", 2, 3, 2)).toBeNull();
  });

  it("outdents up to size spaces", () => {
    expect(run("    - a", 6, 6, 2, true)).toEqual({ text: "  - a", selFrom: 4, selTo: 4 });
    expect(run(" - a", 3, 3, 4, true)).toEqual({ text: "- a", selFrom: 2, selTo: 2 });
    expect(run("      x", 7, 7, 4, true)!.text).toBe("  x");
  });

  it("outdents a leading tab as one level", () => {
    expect(run("\t- a", 3, 3, 4, true)!.text).toBe("- a");
  });

  it("outdents every touched line", () => {
    const r = run("  a\n    b\nc\n  d", 0, 14, 2, true)!;
    expect(r.text).toBe("a\n  b\nc\nd");
  });

  it("returns null when there is nothing to outdent", () => {
    expect(run("abc", 1, 1, 2, true)).toBeNull();
    expect(run("a\nb", 0, 3, 4, true)).toBeNull();
  });

  it("keeps a caret inside the removed indent at the line start", () => {
    expect(run("    a", 1, 1, 4, true)).toEqual({ text: "a", selFrom: 0, selTo: 0 });
  });
});
