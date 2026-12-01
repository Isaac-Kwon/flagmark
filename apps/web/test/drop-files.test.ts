import { describe, expect, it } from "vitest";
import { classifyFiles } from "../src/notes/dropFiles";

const f = (name: string, type = "") => ({ name, type });

describe("classifyFiles", () => {
  it("finds pdf, synctex and review regardless of order", () => {
    const a = [f("a.pdf", "application/pdf"), f("a.synctex.gz"), f("a.review.md")];
    for (const files of [a, [...a].reverse(), [a[1], a[2], a[0]]]) {
      const c = classifyFiles(files);
      expect(c.pdf?.name).toBe("a.pdf");
      expect(c.synctex?.name).toBe("a.synctex.gz");
      expect(c.review?.name).toBe("a.review.md");
      expect(c.other).toEqual([]);
    }
  });
  it("accepts uncompressed .synctex, detects pdf by type or extension, keeps the rest", () => {
    const c = classifyFiles([f("x.SYNCTEX"), f("blob", "application/pdf"), f("y.PDF"), f("z.png")]);
    expect(c.synctex?.name).toBe("x.SYNCTEX");
    expect(c.pdf?.name).toBe("blob");
    expect(c.other.map((o) => o.name)).toEqual(["z.png"]);
  });
  it("does not mistake a plain .gz for synctex", () => {
    expect(classifyFiles([f("a.gz")]).synctex).toBeUndefined();
  });
});
