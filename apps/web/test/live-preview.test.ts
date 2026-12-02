import { describe, expect, it } from "vitest";
import { computeLivePreview, lineAt, lineStarts, quoteCards } from "../src/editor-cm/livePreview";

const NOTE = [
  "# Title", // 0
  "", // 1
  "Some **bold** and *em* and `code`.", // 2
  "", // 3
  "line 30-32 · src ch07.tex:140-147", // 4
  "```", // 5
  "quoted text", // 6
  "second line", // 7
  "```", // 8
  "comment here", // 9
  "", // 10
  "- item", // 11
  "1. first", // 12
  "", // 13
  "line 5", // 14
  "```", // 15
  "a",
  "```",
  "```latex",
  "\\alpha",
  "```", // 20
].join("\n");

const starts = lineStarts(NOTE);
const at = (line: number, col = 0) => starts[line] + col;
const hidden = (lp: ReturnType<typeof computeLivePreview>) =>
  lp.inline.filter((s) => s.type === "hide").map((s) => NOTE.slice((s as { from: number }).from, (s as { to: number }).to));

describe("line helpers", () => {
  it("lineAt", () => {
    expect(lineAt(starts, 0)).toBe(0);
    expect(lineAt(starts, at(4, 3))).toBe(4);
    expect(lineAt(starts, NOTE.length)).toBe(20);
  });
});

describe("quote cards from parseNote", () => {
  it("one card per quote block, latex fence included", () => {
    const cards = quoteCards(NOTE);
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatchObject({ headLine: 4, endLine: 8, text: "quoted text\nsecond line", from: at(4) });
    expect(NOTE.slice(cards[0].from, cards[0].to)).toBe("line 30-32 · src ch07.tex:140-147\n```\nquoted text\nsecond line\n```");
    expect(cards[0].head.line).toEqual({ start: 30, end: 32 });
    expect(cards[0].head.src).toEqual({ path: "ch07.tex", start: 140, end: 147 });
    expect(cards[1]).toMatchObject({ headLine: 14, endLine: 20, text: "a", latex: "\\alpha" });
    expect(cards[1].to).toBe(NOTE.length);
  });

  it("a head line without a fence right after is plain text", () => {
    expect(quoteCards("line 5\n\n```\nx\n```")).toHaveLength(0);
  });
});

describe("computeLivePreview", () => {
  it("renders everything without a selection", () => {
    const lp = computeLivePreview(NOTE, []);
    expect(lp.cards).toHaveLength(2);
    expect(lp.inline).toContainEqual({ type: "line", at: 0, cls: "cm-md-h1" });
    expect(hidden(lp)).toEqual(["# ", "**", "**", "*", "*", "`", "`"]);
    expect(lp.inline).toContainEqual({ type: "mark", from: at(2, 5), to: at(2, 13), cls: "cm-md-strong" });
    expect(lp.inline).toContainEqual({ type: "bullet", from: at(11), to: at(11, 1) });
    expect(lp.inline).toContainEqual({ type: "mark", from: at(12), to: at(12, 2), cls: "cm-md-olmark" });
  });

  it("semi-WYSIWYG: only the element under the cursor shows its markers", () => {
    // Caret in plain text of the line: every element on it stays rendered.
    const plain = computeLivePreview(NOTE, [{ from: at(2, 3), to: at(2, 3) }]);
    expect(hidden(plain)).toEqual(["# ", "**", "**", "*", "*", "`", "`"]);
    // Caret inside **bold**: that span is raw, *em* and `code` stay rendered.
    const inBold = computeLivePreview(NOTE, [{ from: at(2, 8), to: at(2, 8) }]);
    expect(hidden(inBold)).toEqual(["# ", "*", "*", "`", "`"]);
    expect(inBold.inline.some((s) => s.type === "mark" && s.cls === "cm-md-strong")).toBe(false);
    // Right after the closing delimiter still counts (typing continues the span).
    const after = computeLivePreview(NOTE, [{ from: at(2, 13), to: at(2, 13) }]);
    expect(hidden(after)).toEqual(["# ", "*", "*", "`", "`"]);
    expect(plain.cards).toHaveLength(2);
  });

  it("a heading shows its marker while the cursor is on its line", () => {
    const lp = computeLivePreview(NOTE, [{ from: at(0, 4), to: at(0, 4) }]);
    expect(hidden(lp)[0]).toBe("**");
    expect(lp.inline.some((s) => s.type === "line" && s.cls === "cm-md-h1")).toBe(false);
  });

  it("a list marker is raw only while the cursor touches it", () => {
    const near = computeLivePreview(NOTE, [{ from: at(11, 2), to: at(11, 2) }]);
    expect(near.inline.some((s) => s.type === "bullet")).toBe(false);
    const far = computeLivePreview(NOTE, [{ from: at(11, 5), to: at(11, 5) }]);
    expect(far.inline).toContainEqual({ type: "bullet", from: at(11), to: at(11, 1) });
  });

  it("task items render as checkboxes; checked ones get the done style", () => {
    const text = "- [ ] open\n- [x] done\n1. [ ] numbered";
    const lp = computeLivePreview(text, []);
    expect(lp.inline).toContainEqual({ type: "task", from: 0, to: 6, checked: false });
    expect(lp.inline).toContainEqual({ type: "task", from: 11, to: 17, checked: true });
    expect(lp.inline).toContainEqual({ type: "mark", from: 17, to: 21, cls: "cm-md-task-done" });
    // Ordered item: the number stays, only the box is replaced.
    expect(lp.inline).toContainEqual({ type: "task", from: 25, to: 29, checked: false });
    expect(lp.inline.some((s) => s.type === "bullet")).toBe(false);
    // A caret touching the marker / box shows the raw Markdown of that item only.
    const raw = computeLivePreview(text, [{ from: 3, to: 3 }]);
    expect(raw.inline.filter((s) => s.type === "task")).toHaveLength(2);
  });

  it("renders ~~strikethrough~~", () => {
    const lp = computeLivePreview("a ~~gone~~ b", []);
    expect(lp.inline).toContainEqual({ type: "mark", from: 2, to: 10, cls: "cm-md-strike" });
    expect(lp.inline.filter((s) => s.type === "hide")).toHaveLength(2);
  });

  it("a cursor inside (or at the edge of) a quote block expands that card only", () => {
    for (const pos of [at(4), at(6, 2), at(8, 3)]) {
      const lp = computeLivePreview(NOTE, [{ from: pos, to: pos }]);
      expect(lp.cards.map((c) => c.headLine)).toEqual([14]);
    }
    const after = computeLivePreview(NOTE, [{ from: at(9), to: at(9) }]);
    expect(after.cards).toHaveLength(2);
  });

  it("never decorates inside fences or quote blocks", () => {
    const text = "line 1\n```\n**not bold** # x\n```\n\n```\n*no*\n```";
    const lp = computeLivePreview(text, []);
    // No Markdown styling inside fences; the plain fence only gets the code-view decorations.
    const codeView = (s: (typeof lp.inline)[number]) =>
      (s.type === "line" && s.cls.startsWith("cm-md-codeblock")) || (s.type === "hide" && text.slice(s.from, s.to) === "```");
    expect(lp.inline.filter((s) => !codeView(s))).toEqual([]);
    expect(lp.inline.filter((s) => s.type === "line")).toHaveLength(3);
    expect(lp.cards).toHaveLength(1);
  });

  it("closing ATX sequence is hidden with its leading space", () => {
    const lp = computeLivePreview("## Head ##\n", []);
    expect(lp.inline.filter((s) => s.type === "hide").map((s) => "## Head ##".slice((s as { from: number }).from, (s as { to: number }).to))).toEqual(["## ", " ##"]);
  });


  it("plain fenced code renders as a code view; quote fences stay cards", () => {
    const F = "`".repeat(3);
    const text = ["Intro", "", F + "ts", "const a = 1;", F, "", "line 3", F, "quoted", F, ""].join("\n");
    const lp = computeLivePreview(text, []);
    const lines = lp.inline.filter((s) => s.type === "line").map((s) => (s as { cls: string }).cls);
    expect(lines).toEqual([
      "cm-md-codeblock cm-md-codeblock-first",
      "cm-md-codeblock",
      "cm-md-codeblock cm-md-codeblock-last",
    ]);
    const hidden = lp.inline
      .filter((s) => s.type === "hide")
      .map((s) => text.slice((s as { from: number }).from, (s as { to: number }).to));
    expect(hidden).toEqual([F, F]);
    expect(lp.inline.some((s) => s.type === "mark" && (s as { cls: string }).cls === "cm-md-codeinfo")).toBe(true);
    expect(lp.cards).toHaveLength(1);
  });

  it("fences stay visible while the cursor is inside the code block", () => {
    const F = "`".repeat(3);
    const text = [F, "x", F, ""].join("\n");
    const lp = computeLivePreview(text, [{ from: 5, to: 5 }]);
    expect(lp.inline.filter((s) => s.type === "hide")).toEqual([]);
    expect(lp.inline.filter((s) => s.type === "line")).toHaveLength(3);
  });
});

describe("free quotes (> and |)", () => {
  const lines = (lp: ReturnType<typeof computeLivePreview>, text: string) =>
    lp.inline.flatMap((s) => (s.type === "line" && s.cls.startsWith("cm-md-quote") ? [[lineAt(lineStarts(text), s.at), s.cls] as const] : []));
  const hides = (lp: ReturnType<typeof computeLivePreview>, text: string) =>
    lp.inline.flatMap((s) => (s.type === "hide" ? [text.slice(s.from, s.to)] : []));

  it("decorates every line of a > blockquote and hides the markers", () => {
    const text = "intro\n\n> one\n> two **b**\n\nafter";
    const lp = computeLivePreview(text, []);
    expect(lines(lp, text)).toEqual([
      [2, "cm-md-quote cm-md-quote-first"],
      [3, "cm-md-quote cm-md-quote-last"],
    ]);
    expect(hides(lp, text)).toEqual(["> ", "> ", "**", "**"]);
  });

  it("keeps the marker on the cursor line", () => {
    const text = "> one\n> two";
    const lp = computeLivePreview(text, [{ from: 8, to: 8 }]);
    expect(hides(lp, text)).toEqual(["> "]);
    expect(lines(lp, text)).toHaveLength(2);
  });

  it("hides nested markers", () => {
    const text = "> > deep";
    expect(hides(computeLivePreview(text, []), text)).toEqual(["> ", "> "]);
  });

  it("treats '| text' lines as one quote block but not table rows", () => {
    const text = "| a\n| b\n\n| x | y |";
    const lp = computeLivePreview(text, []);
    expect(lines(lp, text)).toEqual([
      [0, "cm-md-quote cm-md-quote-first"],
      [1, "cm-md-quote cm-md-quote-last"],
    ]);
    expect(hides(lp, text)).toEqual(["| ", "| "]);
  });

  it("ignores > and | inside fenced code", () => {
    const text = "```\n> no\n| no\n```";
    expect(lines(computeLivePreview(text, []), text)).toEqual([]);
  });

  it("leaves PDF quote cards untouched", () => {
    const lp = computeLivePreview(NOTE, []);
    expect(lp.inline.filter((s) => s.type === "line" && s.cls.startsWith("cm-md-quote"))).toEqual([]);
    expect(lp.cards).toHaveLength(2);
  });
});
