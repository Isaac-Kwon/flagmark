import { describe, expect, it } from "vitest";
import { answerInsertion, inlineSuggestionsFor, suggestionAt } from "../src/ai/inline/model";
import type { AiJob } from "../src/ai/jobs";
import { commentAt } from "../src/ai/tasks";

const labels = { change: "Change", answer: "Answer" };

function job(kind: "polish" | "ask" | "translate", data: Record<string, unknown>, extra: Partial<AiJob> = {}): AiJob {
  return {
    id: `${kind}-${Math.random().toString(36).slice(2, 7)}`,
    kind,
    owner: "w",
    docSha: "sha",
    docName: "d.pdf",
    title: "",
    subtitle: "",
    page: 1,
    providerId: "p",
    model: "m",
    providerLabel: "",
    providerHost: "",
    status: "done",
    progress: null,
    text: "",
    thinking: "",
    usage: null,
    error: null,
    sent: "",
    note: null,
    createdAt: 0,
    startedAt: null,
    finishedAt: null,
    seen: false,
    data,
    ...extra,
  };
}

describe("inline suggestions", () => {
  const note = ["Intro.", "", "which test??", "", "more"].join("\n");

  it("places a polish suggestion on its comment, also after the text moved", () => {
    const p = job("polish", { page: 1, from: 8, body: "which test??", result: "Which test was used?", applied: false });
    expect(inlineSuggestionsFor([p], 1, note, "sha", labels)).toEqual([
      { id: p.id, kind: "replace", from: 8, to: 20, text: "Which test was used?", label: "Change" },
    ]);
    expect(inlineSuggestionsFor([p], 1, "NEW " + note, "sha", labels)[0]).toMatchObject({ from: 12, to: 24 });
    expect(inlineSuggestionsFor([p], 1, "gone", "sha", labels)).toEqual([]);
  });

  it("skips applied, rejected, running, other pages and other documents", () => {
    const base = { page: 1, from: 8, body: "which test??", result: "x", applied: false };
    const list = [
      job("polish", { ...base, applied: true }),
      job("polish", { ...base, rejected: true }),
      job("polish", base, { status: "running" }),
      job("polish", { ...base, page: 2 }),
      job("polish", base, { docSha: "other" }),
    ];
    expect(inlineSuggestionsFor(list, 1, note, "sha", labels)).toEqual([]);
  });

  it("anchors an answer after the comment at the cursor, or at the end for PDF-selection asks", () => {
    const quoted = ["line 1", "```", "first quote", "```", "which test??", "", "line 9", "```", "second quote", "```", "last comment"].join("\n");
    const cursor = quoted.indexOf("which");
    const a = job("ask", { page: 1, cursor, result: "An answer.", inserted: false });
    const b = job("ask", { page: 1, cursor: null, result: "Other.", inserted: false });
    const got = inlineSuggestionsFor([b, a], 1, quoted, "sha", labels);
    const anchor = commentAt(quoted, cursor).bodyTo;
    expect(anchor).toBeLessThan(quoted.indexOf("line 9"));
    expect(got.map((s) => [s.id, s.kind, s.from])).toEqual([
      [a.id, "insert", anchor],
      [b.id, "insert", quoted.length],
    ]);
    expect(suggestionAt(got, anchor)?.id).toBe(a.id);
    expect(suggestionAt(got, 0)).toBeNull();
  });

  it("shows a note translation as a replacement and a quote translation as an insertion", () => {
    const quoted = ["```", "the quote", "```", "welche Methode?", "", "more"].join("\n");
    const from = quoted.indexOf("welche");
    const n = job("translate", { page: 1, what: "note", cursor: from, from, text: "welche Methode?", result: "Which method?", applied: false });
    const q = job("translate", { page: 1, what: "quote", cursor: from, from: 0, text: "the quote", result: "das Zitat", applied: false });
    const got = inlineSuggestionsFor([q, n], 1, quoted, "sha", { ...labels, translation: "Translation" });
    expect(got).toEqual([
      { id: n.id, kind: "replace", from, to: from + "welche Methode?".length, text: "Which method?", label: "Translation" },
      { id: q.id, kind: "insert", from: commentAt(quoted, from).bodyTo, to: commentAt(quoted, from).bodyTo, text: "das Zitat", label: "Translation" },
    ]);
    // A note translation whose text is gone is dropped; applied / rejected ones are not shown.
    expect(inlineSuggestionsFor([n], 1, "other", "sha", labels)).toEqual([]);
    expect(inlineSuggestionsFor([job("translate", { page: 1, what: "note", from, text: "welche Methode?", result: "x", applied: true })], 1, quoted, "sha", labels)).toEqual([]);
  });

  it("answer insertion spacing matches Add to note", () => {
    const nl = String.fromCharCode(10);
    expect(answerInsertion("a", 1, "X")).toBe(`${nl}${nl}X${nl}`);
    expect(answerInsertion(`a${nl}${nl}b`, 1, "X")).toBe(`${nl}${nl}X`);
    expect(answerInsertion("", 0, "X")).toBe(`X${nl}`);
  });
});
