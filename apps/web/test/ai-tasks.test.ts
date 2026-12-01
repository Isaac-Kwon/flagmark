import { describe, expect, it } from "vitest";
import { chunkPages, cleanPlainAnswer, commentAt, formatPageText, locateQuote, parseJsonLoose, polishPrompt, quoteBlockAt, translatePrompt } from "../src/ai/tasks";
import { readOpenAiStream } from "../src/ai/client";

const NOTE = [
  "Page comment here.",
  "",
  "line 3-4",
  "```",
  "The results are",
  "significant.",
  "```",
  "",
  "Which test?",
  "Give p-values.",
  "",
  "line 9",
  "```",
  "Second quote",
  "```",
  "",
].join("\n");

describe("commentAt", () => {
  it("finds the page comment before the first quote", () => {
    const c = commentAt(NOTE, 3);
    expect(c.kind).toBe("page");
    expect(c.body).toBe("Page comment here.");
    expect(NOTE.slice(c.bodyFrom, c.bodyTo)).toBe(c.body);
  });

  it("finds the comment whose quote or body holds the cursor", () => {
    const inBody = commentAt(NOTE, NOTE.indexOf("Give p"));
    expect(inBody.kind).toBe("comment");
    expect(inBody.quote).toBe("The results are\nsignificant.");
    expect(inBody.lines).toEqual({ start: 3, end: 4 });
    expect(inBody.body).toBe("Which test?\nGive p-values.");
    const inQuote = commentAt(NOTE, NOTE.indexOf("significant"));
    expect(inQuote.body).toBe(inBody.body);
  });

  it("gives an empty range right after a quote without text", () => {
    const c = commentAt(NOTE, NOTE.indexOf("Second"));
    expect(c.quote).toBe("Second quote");
    expect(c.body).toBe("");
    expect(c.bodyFrom).toBe(c.bodyTo);
    expect(NOTE.slice(0, c.bodyFrom).endsWith("```")).toBe(true);
  });

  it("handles an empty note", () => {
    const c = commentAt("", 0);
    expect(c).toMatchObject({ kind: "page", body: "", bodyFrom: 0, bodyTo: 0 });
  });
});

describe("page text", () => {
  it("numbers lines and clamps the range", () => {
    expect(formatPageText(3, ["a", "b", "c"], 0, 2)).toBe("p.3\n1| a\n2| b");
  });

  it("chunks pages under the limit and splits long pages", () => {
    const pages = [
      { page: 1, lines: ["x".repeat(30), "y".repeat(30)] },
      { page: 2, lines: ["z".repeat(30)] },
    ];
    const big = chunkPages(pages, 10_000);
    expect(big).toHaveLength(1);
    const small = chunkPages(pages, 50);
    expect(small.length).toBeGreaterThanOrEqual(3);
    for (const c of small) expect(c.startsWith("p.")).toBe(true);
    expect(small.join("\n")).toContain("2| " + "y".repeat(30));
  });
});

describe("locateQuote", () => {
  const lines = ["The quick brown", "fox jumps over  the", "lazy dog."];
  it("finds a quote spanning lines with different whitespace", () => {
    expect(locateQuote(lines, "brown fox jumps over the lazy")).toEqual({ lines: { start: 1, end: 3 }, text: "The quick brown\nfox jumps over  the\nlazy dog." });
  });
  it("returns null when absent or too short", () => {
    expect(locateQuote(lines, "purple cat")).toBeNull();
    expect(locateQuote(lines, "fox")).toBeNull();
  });
});

describe("answers", () => {
  it("parses JSON from fenced or chatty answers", () => {
    expect(parseJsonLoose('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonLoose('Here:\n```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(parseJsonLoose('Sure! {"a":3} hope it helps')).toEqual({ a: 3 });
    expect(parseJsonLoose("nothing")).toBeNull();
  });
  it("strips wrappers around plain answers", () => {
    expect(cleanPlainAnswer("```\nHello\n```")).toBe("Hello");
    expect(cleanPlainAnswer("<comment>Hi</comment>")).toBe("Hi");
    expect(cleanPlainAnswer('"Quoted"')).toBe("Quoted");
    expect(cleanPlainAnswer("  plain  ")).toBe("plain");
  });
  it("builds the polish prompt with quote and context", () => {
    const p = polishPrompt({ quote: "Q", body: "B", context: "p.1\n1| x" });
    expect(p.user).toContain("<quote>\nQ\n</quote>");
    expect(p.user).toContain("<comment>\nB\n</comment>");
    expect(p.system).toContain("Keep the language");
  });
});

describe("quoteBlockAt", () => {
  const at = (s: string) => NOTE.indexOf(s);
  it("finds the quote block holding the caret: head line, fences and quote text", () => {
    for (const off of [at("line 3-4"), at("```"), at("results"), at("significant.") + 3]) {
      expect(quoteBlockAt(NOTE, off)).toEqual({ quote: "The results are\nsignificant.", lines: { start: 3, end: 4 }, selected: null });
    }
    expect(quoteBlockAt(NOTE, at("Second"))?.quote).toBe("Second quote");
  });

  it("is null in comment text, the page comment, and for selections reaching outside the block", () => {
    expect(quoteBlockAt(NOTE, at("Which test?"))).toBeNull();
    expect(quoteBlockAt(NOTE, at("Page comment"))).toBeNull();
    expect(quoteBlockAt(NOTE, at("results"), at("Which") + 5)).toBeNull();
  });

  it("reports the selected part of the quote text", () => {
    expect(quoteBlockAt(NOTE, at("results"), at("results") + 7)?.selected).toBe("results");
    // Whole quote lines selected up to the start of the closing fence line.
    expect(quoteBlockAt(NOTE, at("The results"), at("significant.") + "significant.\n".length)?.selected).toBe("The results are\nsignificant.");
    // A selection that includes the head or a fence is the block, not a part of its text.
    expect(quoteBlockAt(NOTE, at("line 3-4"), at("results"))?.selected).toBeNull();
  });
});

describe("translatePrompt", () => {
  it("names the languages, or asks to detect the source", () => {
    const p = translatePrompt({ text: "안녕", what: "note", from: "ko", to: "en", context: null });
    expect(p.system).toContain("from Korean into English");
    expect(p.user).toBe("Text to translate:\n<text>\n안녕\n</text>");
    expect(translatePrompt({ text: "x", what: "quote", from: "auto", to: "zh-TW", context: null }).system).toContain("into Traditional Chinese (detect its language)");
  });

  it("keeps Markdown and quote blocks for notes; joins layout breaks for PDF quotes", () => {
    const note = translatePrompt({ text: "x", what: "note", from: "auto", to: "en", context: null }).system;
    expect(note).toContain("Markdown");
    expect(note).toContain("copy them unchanged");
    const quote = translatePrompt({ text: "x", what: "quote", from: "auto", to: "ko", context: "p.1\n1| x" });
    expect(quote.system).toContain("line breaks and hyphenation");
    expect(quote.system).not.toContain("Markdown");
    expect(quote.user).toContain("<context>\np.1\n1| x\n</context>");
  });

  it("cleans <text> / <translation> wrappers", () => {
    expect(cleanPlainAnswer("<translation>\nHallo\n</translation>")).toBe("Hallo");
    expect(cleanPlainAnswer("<text>Hallo</text>")).toBe("Hallo");
  });
});

describe("OpenAI SSE stream", () => {
  function sse(chunks: string[]): ReadableStream<Uint8Array> {
    const enc = new TextEncoder();
    return new ReadableStream({
      start(c) {
        for (const ch of chunks) c.enqueue(enc.encode(ch));
        c.close();
      },
    });
  }
  it("collects deltas across split chunks and stops at [DONE]", async () => {
    const seen: string[] = [];
    const r = await readOpenAiStream(
      sse([
        'data: {"model":"m1","choices":[{"delta":{"content":"Hel"}}]}\n\nda',
        'ta: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}]}\n\n',
        'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2}}\n\n',
        "data: [DONE]\n\n",
        'data: {"choices":[{"delta":{"content":"ignored"}}]}\n\n',
      ]),
      (t) => seen.push(t),
    );
    expect(r).toEqual({ text: "Hello", finish: "stop", model: "m1", usage: { input: 5, output: 2 }, reasoning: "" });
    expect(seen).toEqual(["Hel", "Hello"]);
  });
  it("separates reasoning deltas and a leading <think> block from the answer", async () => {
    const thoughts: string[] = [];
    const a = await readOpenAiStream(
      sse([
        'data: {"choices":[{"delta":{"reasoning_content":"Let me "}}]}\n\n',
        'data: {"choices":[{"delta":{"reasoning_content":"think."}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"Answer"}}]}\n\n',
      ]),
      undefined,
      (t) => thoughts.push(t),
    );
    expect(a.text).toBe("Answer");
    expect(a.reasoning).toBe("Let me think.");
    expect(thoughts.at(-1)).toBe("Let me think.");
    const b = await readOpenAiStream(
      sse([
        'data: {"choices":[{"delta":{"content":"<think>hmm"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":" ok</think>\\n\\n{\\"a\\":1}"}}]}\n\n',
      ]),
    );
    expect(b.text).toBe('{"a":1}');
    expect(b.reasoning).toBe("hmm ok");
  });
  it("throws on an error event", async () => {
    await expect(readOpenAiStream(sse(['data: {"error":{"message":"model not found"}}\n\n']))).rejects.toThrow("model not found");
  });
});
