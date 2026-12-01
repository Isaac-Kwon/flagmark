import { describe, expect, it } from "vitest";
import { answerInsertion, inlineSuggestionsFor, suggestionAt } from "../src/ai/inline/model";
import type { AiJob } from "../src/ai/jobs";
import { commentAt } from "../src/ai/tasks";

const labels = { change: "Change", answer: "Answer" };

function job(kind: "polish" | "ask", data: Record<string, unknown>, extra: Partial<AiJob> = {}): AiJob {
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

  it("answer insertion spacing matches Add to note", () => {
    const nl = String.fromCharCode(10);
    expect(answerInsertion("a", 1, "X")).toBe(`${nl}${nl}X${nl}`);
    expect(answerInsertion(`a${nl}${nl}b`, 1, "X")).toBe(`${nl}${nl}X`);
    expect(answerInsertion("", 0, "X")).toBe(`X${nl}`);
  });
});
