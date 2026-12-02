import { describe, expect, it } from "vitest";
import { activeFormats, applyFormat, continueList, formatForKey, inlineSpans, type FormatKind } from "../src/notes/mdFormat";

/** Apply `kind` to text with the selection marked by [ and ] (or a single | caret); returns the result marked the same way. */
function run(marked: string, kind: FormatKind): string {
  const caret = marked.indexOf("|");
  let text: string;
  let from: number;
  let to: number;
  if (caret >= 0) {
    text = marked.slice(0, caret) + marked.slice(caret + 1);
    from = to = caret;
  } else {
    from = marked.indexOf("[");
    to = marked.indexOf("]") - 1;
    text = marked.replace("[", "").replace("]", "");
  }
  const e = applyFormat(text, { from, to }, kind);
  if (!e) return marked;
  const out = text.slice(0, e.from) + e.insert + text.slice(e.to);
  if (e.selFrom === e.selTo) return out.slice(0, e.selFrom) + "|" + out.slice(e.selFrom);
  return out.slice(0, e.selFrom) + "[" + out.slice(e.selFrom, e.selTo) + "]" + out.slice(e.selTo);
}

describe("inline spans", () => {
  it("finds code, strike, bold and italic without confusing ** with *", () => {
    const kinds = (l: string) => inlineSpans(l).map((s) => [s.kind, l.slice(s.from, s.to)]);
    expect(kinds("a **b** *c* ~~d~~ `e`")).toEqual([
      ["bold", "**b**"],
      ["italic", "*c*"],
      ["strike", "~~d~~"],
      ["code", "`e`"],
    ]);
    expect(kinds("`**not bold**`")).toEqual([["code", "`**not bold**`"]]);
    expect(kinds("snake_case_name")).toEqual([]);
    expect(kinds("2 * 3 * 4")).toEqual([]);
  });
});

describe("applyFormat: inline", () => {
  it("wraps a selection and keeps the content selected", () => {
    expect(run("say [hello] there", "bold")).toBe("say **[hello]** there");
    expect(run("say [hello] there", "italic")).toBe("say *[hello]* there");
    expect(run("say [hello] there", "strike")).toBe("say ~~[hello]~~ there");
    expect(run("say [hello] there", "code")).toBe("say `[hello]` there");
  });

  it("leaves surrounding whitespace outside the delimiters", () => {
    expect(run("say[ hello ]there", "bold")).toBe("say **[hello]** there");
  });

  it("unwraps when the selection or caret is inside a span of that kind", () => {
    expect(run("say **[hello]** there", "bold")).toBe("say [hello] there");
    expect(run("say **he|llo** there", "bold")).toBe("say he|llo there");
    expect(run("say [**hello**] there", "bold")).toBe("say [hello] there");
    expect(run("say `co|de`", "code")).toBe("say co|de");
  });

  it("does not mistake bold for italic", () => {
    expect(run("**he|llo**", "italic")).toBe("***he|llo***");
    expect(run("***he|llo***", "italic")).not.toBe("***he|llo***");
  });

  it("a caret inside a word wraps the word; elsewhere it inserts an empty pair", () => {
    expect(run("say hel|lo there", "bold")).toBe("say **hel|lo** there");
    expect(run("say |", "bold")).toBe("say **|**");
    expect(run("say hello|", "italic")).toBe("say hello*|*");
    expect(run("|", "code")).toBe("`|`");
  });

  it("merges same-kind spans inside the selection", () => {
    expect(run("[a **b** c]", "bold")).toBe("**[a b c]**");
  });

  it("code containing backticks gets a longer fence with padding", () => {
    expect(run("[a`b]", "code")).toBe("`` [a`b] ``");
  });

  it("multi-line selections wrap each non-blank line, and unwrap when all have it", () => {
    expect(run("[one\n\ntwo]", "bold")).toBe("**[one**\n\n**two]**");
    expect(run("**[one**\n\n**two]**", "bold")).toBe("[one\n\ntwo]");
  });
});

describe("applyFormat: lines", () => {
  it("toggles a heading", () => {
    expect(run("Ti|tle", "heading")).toBe("## Ti|tle");
    expect(run("## Ti|tle", "heading")).toBe("Ti|tle");
    expect(run("# Ti|tle", "heading")).toBe("Ti|tle");
  });

  it("toggles bullets and numbers on every selected line, skipping blank lines", () => {
    expect(run("[a\nb\n\nc]", "bullet")).toBe("- [a\n- b\n\n- c]");
    expect(run("- [a\n- b]", "bullet")).toBe("[a\nb]");
    expect(run("[a\nb\nc]", "numbered")).toBe("1. [a\n2. b\n3. c]");
    expect(run("- [a\n- b]", "numbered")).toBe("1. [a\n2. b]");
  });

  it("an empty line gets the prefix with the caret after it", () => {
    expect(run("|", "bullet")).toBe("- |");
  });
});

describe("protected lines (§4.3)", () => {
  const F = "```";
  it("never touches quote heads or fenced lines", () => {
    expect(run(`line 12\n${F}\nquo|ted\n${F}`, "bold")).toBe(`line 12\n${F}\nquo|ted\n${F}`);
    expect(run(`line |12\n${F}\nquoted\n${F}`, "heading")).toBe(`line |12\n${F}\nquoted\n${F}`);
    // A selection over a quote and a comment only formats the comment.
    expect(run(`[line 12\n${F}\nq\n${F}\nnote]`, "bullet")).toBe(`[line 12\n${F}\nq\n${F}\n- note]`);
  });
});

describe("activeFormats", () => {
  const act = (marked: string) => {
    const c = marked.indexOf("|");
    return [...activeFormats(marked.replace("|", ""), { from: c, to: c })].sort();
  };
  it("reports inline spans around the caret and the line prefix", () => {
    expect(act("- a **b|c** d")).toEqual(["bold", "bullet"]);
    expect(act("## *x|*")).toEqual(["heading", "italic"]);
    expect(act("**bc**|")).toEqual([]);
    expect(act("plain|")).toEqual([]);
  });
});

describe("formatForKey", () => {
  const k = (key: string, code: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }>) => ({
    key,
    code,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...mods,
  });
  it("maps Mod+B / I / E, Mod+Shift+X / 7 / 8", () => {
    expect(formatForKey(k("b", "KeyB", { ctrlKey: true }), false)).toBe("bold");
    expect(formatForKey(k("b", "KeyB", { metaKey: true }), true)).toBe("bold");
    expect(formatForKey(k("b", "KeyB", { ctrlKey: true }), true)).toBe(null);
    expect(formatForKey(k("i", "KeyI", { ctrlKey: true }), false)).toBe("italic");
    expect(formatForKey(k("e", "KeyE", { ctrlKey: true }), false)).toBe("code");
    expect(formatForKey(k("X", "KeyX", { ctrlKey: true, shiftKey: true }), false)).toBe("strike");
    expect(formatForKey(k("*", "Digit8", { ctrlKey: true, shiftKey: true }), false)).toBe("bullet");
    expect(formatForKey(k("&", "Digit7", { ctrlKey: true, shiftKey: true }), false)).toBe("numbered");
    expect(formatForKey(k("E", "KeyE", { ctrlKey: true, shiftKey: true }), false)).toBe(null);
    expect(formatForKey(k("b", "KeyB", { ctrlKey: true, altKey: true }), false)).toBe(null);
  });
  it("falls back to event.code under an IME", () => {
    expect(formatForKey(k("ㅠ", "KeyB", { ctrlKey: true }), false)).toBe("bold");
    expect(formatForKey(k("Process", "KeyI", { ctrlKey: true }), false)).toBe("italic");
  });
});

describe("continueList (Enter on a list item)", () => {
  const enter = (marked: string) => {
    const c = marked.indexOf("|");
    const text = marked.slice(0, c) + marked.slice(c + 1);
    const e = continueList(text, { from: c, to: c });
    if (!e) return null;
    const out = text.slice(0, e.from) + e.insert + text.slice(e.to);
    return out.slice(0, e.selFrom) + "|" + out.slice(e.selFrom);
  };
  it("continues bullets and numbers", () => {
    expect(enter("- one|")).toBe("- one\n- |");
    expect(enter("* one|")).toBe("* one\n* |");
    expect(enter("  - nested|")).toBe("  - nested\n  - |");
    expect(enter("3. three|")).toBe("3. three\n4. |");
    expect(enter("1) a|")).toBe("1) a\n2) |");
    expect(enter("- [x] done|")).toBe("- [x] done\n- [ ] |");
  });
  it("splits the item at the caret", () => {
    expect(enter("- ab|cd")).toBe("- ab\n- |cd");
  });
  it("renumbers the following items", () => {
    expect(enter("1. a|\n2. b\n3. c\n\ntext")).toBe("1. a\n2. |\n3. b\n4. c\n\ntext");
  });
  it("an empty item ends the list", () => {
    expect(enter("- one\n- |")).toBe("- one\n|");
    expect(enter("1. a\n2. |")).toBe("1. a\n|");
  });
  it("leaves plain lines, the marker area and protected lines alone", () => {
    expect(enter("plain|")).toBe(null);
    expect(enter("|- one")).toBe(null);
    expect(enter("```\n- in code|\n```")).toBe(null);
  });
});

describe("task lists", () => {
  it("toggles a checklist prefix, replacing a bullet", () => {
    expect(run("buy |milk", "task")).toBe("- [ ] buy |milk");
    expect(run("- [ ] buy |milk", "task")).toBe("buy |milk");
    expect(run("- buy |milk", "task")).toBe("- [ ] buy |milk");
    expect(run("- [x] buy |milk", "bullet")).toBe("- buy |milk");
  });
  it("check flips the boxes of the selected items", () => {
    expect(run("- [ ] a|", "check")).toBe("- [x] a|");
    expect(run("- [x] a|", "check")).toBe("- [ ] a|");
    // Selection markers would clash with the boxes' brackets: select everything directly.
    const flip = (t: string) => {
      const e = applyFormat(t, { from: 0, to: t.length }, "check")!;
      return t.slice(0, e.from) + e.insert + t.slice(e.to);
    };
    expect(flip("- [x] a\n- [ ] b")).toBe("- [x] a\n- [x] b");
    expect(flip("- [x] a\n- [X] b")).toBe("- [ ] a\n- [ ] b");
    expect(run("- plain|", "check")).toBe("- plain|");
  });
  it("reports the task format and maps Mod+Shift+9 / Mod+Enter", () => {
    expect([...activeFormats("- [ ] x", { from: 7, to: 7 })]).toEqual(["task"]);
    const ev = { ctrlKey: true, metaKey: false, altKey: false };
    expect(formatForKey({ ...ev, key: "(", code: "Digit9", shiftKey: true }, false)).toBe("task");
    expect(formatForKey({ ...ev, key: "Enter", code: "Enter", shiftKey: false }, false)).toBe("check");
  });
});

describe("quote format", () => {
  it("toggles a > prefix over several lines", () => {
    const on = run("[one\ntwo]", "quote");
    expect(on).toBe("> [one\n> two]");
    expect(run(on, "quote")).toBe("[one\ntwo]");
  });

  it("continues > and | lines and ends on an empty marker", () => {
    const cont = (text: string, at: number) => {
      const e = continueList(text, { from: at, to: at })!;
      return text.slice(0, e.from) + e.insert + text.slice(e.to);
    };
    expect(cont("> hi", 4)).toBe("> hi\n> ");
    expect(cont("| hi", 4)).toBe("| hi\n| ");
    expect(cont("> ", 2)).toBe("");
    expect(cont("a\n| ", 4)).toBe("a\n");
    expect(continueList("| a | b |", { from: 9, to: 9 })).toBeNull();
  });

  it("maps Mod+Shift+. to quote", () => {
    expect(formatForKey({ key: ">", code: "Period", ctrlKey: true, metaKey: false, altKey: false, shiftKey: true }, false)).toBe("quote");
  });
});
