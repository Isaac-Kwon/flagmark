import { describe, expect, it } from "vitest";
import { docTools, parseLabel, type DocSource, type OutlineEntry } from "../src/ai/agent/docTools";
import { validateInput } from "../src/ai/agent/loop";
import type { AgentTool, ToolContext } from "../src/ai/agent/types";

const PAGES: string[][] = [
  [
    "A Study of Exploration",
    "We study the explo-",
    "ration of large state spaces. The ﬁnal method",
    "is described in Section 4.2 and Figure 2.",
  ],
  [
    "2 Method",
    "Our objective is the expected return",
    "J(theta) = E[R(tau)]                                  (3)",
    "where theta are the policy parameters and tau a trajectory.",
    "Figure 2: Overview of the proposed method.",
    "Table 1: Hyperparameters.",
  ],
  [
    "4 Experiments",
    "4.2 Results",
    "As shown in Fig. 2, the method converges quickly. Equation (3) is optimized with Adam.",
    ...Array.from({ length: 40 }, (_, i) => `filler line ${i + 1} about nothing in particular`),
  ],
];

function source(over: Partial<DocSource> = {}): DocSource & { calls: number[] } {
  const calls: number[] = [];
  const outline: OutlineEntry[] = [
    { title: "Introduction", page: 1, depth: 0 },
    { title: "Method", page: 2, depth: 0 },
    { title: "Results", page: 3, depth: 1 },
    { title: "Appendix", page: null, depth: 0 },
  ];
  return {
    calls,
    numPages: () => PAGES.length,
    pageLines: async (p) => {
      calls.push(p);
      return PAGES[p - 1] ?? null;
    },
    outline: async () => outline,
    ...over,
  };
}

const ctx = (linesLeft = 1000): ToolContext => ({ linesLeft });
const tool = (tools: AgentTool[], name: string) => tools.find((t) => t.spec.name === name)!;

describe("tool specs", () => {
  const tools = docTools(source());
  it("has the four tools with strict schemas", () => {
    expect(tools.map((t) => t.spec.name)).toEqual(["search_text", "read_lines", "outline", "find_label"]);
    for (const t of tools) {
      const s = t.spec.schema as { type: string; additionalProperties: boolean; properties: object; required: string[] };
      expect(s.type).toBe("object");
      expect(s.additionalProperties).toBe(false);
      expect(s.required.sort()).toEqual(Object.keys(s.properties).sort());
    }
  });
  it("validateInput accepts valid and rejects invalid input", () => {
    const read = tool(tools, "read_lines").spec.schema;
    expect(validateInput(read, { page: 1, from: 1, to: 3 })).toBeNull();
    expect(validateInput(read, { page: 0, from: 1, to: 3 })).toMatch(/at least 1/);
    expect(validateInput(read, { page: 1, from: 1.5, to: 3 })).toMatch(/integer/);
    expect(validateInput(read, { page: 1, from: 1 })).toMatch(/Missing/);
    expect(validateInput(tool(tools, "search_text").spec.schema, { query: 3 })).toMatch(/string/);
    expect(validateInput(tool(tools, "search_text").spec.schema, { query: "x", extra: 1 })).toMatch(/Unknown/);
    expect(validateInput(tool(tools, "outline").spec.schema, {})).toBeNull();
    expect(validateInput(tool(tools, "find_label").spec.schema, { label: "Eq. 3" })).toBeNull();
  });
});

describe("search_text", () => {
  const run = (q: string, c = ctx(), opts?: Parameters<typeof docTools>[1], src = source()) =>
    tool(docTools(src, opts), "search_text").run({ query: q }, c);

  it("finds hits case-insensitively, through ligatures, with shown/cost/hits", async () => {
    const r = await run("FINAL METHOD");
    expect(r.isError).toBeUndefined();
    expect(r.content).toBe("p.1 L3: ration of large state spaces. The ﬁnal method");
    expect(r.hits).toBe(1);
    expect(r.shown).toEqual([{ page: 1, from: 3, to: 3 }]);
    expect(r.cost).toBe(1);
  });
  it("matches across a hyphenated line break and a plain wrap, reporting the first line", async () => {
    const hy = await run("exploration of large");
    expect(hy.content).toContain("p.1 L2: We study the explo-");
    const wrap = await run("method is described");
    expect(wrap.content).toContain("p.1 L3:");
    expect(wrap.shown).toEqual([{ page: 1, from: 3, to: 3 }]);
  });
  it("sorts hits, caps at maxHits and reports the rest", async () => {
    const r = await run("filler line", ctx(), { maxHits: 3 });
    expect(r.content.split("\n")).toHaveLength(4);
    expect(r.content).toContain("… and 37 more matches; use a more specific query.");
    expect(r.hits).toBe(40);
    expect(r.cost).toBe(3);
    expect(r.shown![0]).toEqual({ page: 3, from: 4, to: 4 });
  });
  it("shortens long lines around the match", async () => {
    const long = "x ".repeat(300) + "needle" + " y".repeat(300);
    const src = source({ numPages: () => 1, pageLines: async () => [long] });
    const r = await run("needle", ctx(), undefined, src);
    const text = r.content.replace(/^p\.1 L1: /, "");
    expect(text.length).toBeLessThanOrEqual(202);
    expect(text).toContain("needle");
    expect(text.startsWith("…") && text.endsWith("…")).toBe(true);
  });
  it("no hits is not an error", async () => {
    const r = await run("zebra");
    expect(r.isError).toBeUndefined();
    expect(r.content).toContain('No matches for "zebra"');
    expect(r.hits).toBe(0);
    expect(r.shown).toBeUndefined();
  });
  it("empty query and exhausted budget are errors", async () => {
    expect((await run("   ")).isError).toBe(true);
    const b = await run("method", ctx(0));
    expect(b.isError).toBe(true);
    expect(b.content).toContain("reading budget is used up");
  });
  it("limits hits to the lines left", async () => {
    const r = await run("filler line", ctx(2));
    expect(r.cost).toBe(2);
    expect(r.shown).toHaveLength(2);
  });
  it("caches page lines and respects abort", async () => {
    const src = source();
    const tools = docTools(src);
    await tool(tools, "search_text").run({ query: "method" }, ctx());
    await tool(tools, "search_text").run({ query: "figure" }, ctx());
    expect(src.calls).toEqual([1, 2, 3]);
    const ac = new AbortController();
    ac.abort();
    await expect(tool(docTools(source()), "search_text").run({ query: "a" }, { linesLeft: 10, signal: ac.signal })).rejects.toThrow();
  });
});

describe("read_lines", () => {
  const run = (input: Record<string, unknown>, c = ctx(), opts?: Parameters<typeof docTools>[1]) =>
    tool(docTools(source(), opts), "read_lines").run(input, c);

  it("returns formatted lines, shown and cost", async () => {
    const r = await run({ page: 2, from: 2, to: 3 });
    expect(r.content).toBe("p.2\n2| Our objective is the expected return\n3| J(theta) = E[R(tau)]                                  (3)");
    expect(r.shown).toEqual([{ page: 2, from: 2, to: 3 }]);
    expect(r.cost).toBe(2);
  });
  it("clamps to the page end", async () => {
    const r = await run({ page: 1, from: 3, to: 99 });
    expect(r.shown).toEqual([{ page: 1, from: 3, to: 4 }]);
  });
  it("errors for bad page, line and range", async () => {
    expect((await run({ page: 40, from: 1, to: 2 })).content).toBe("Page 40 does not exist; the document has 3 pages.");
    const a = await run({ page: 1, from: 9, to: 12 });
    expect(a).toMatchObject({ isError: true, content: "Page 1 has 4 lines." });
    expect((await run({ page: 1, from: 3, to: 2 })).isError).toBe(true);
    const none = tool(docTools(source({ pageLines: async () => null })), "read_lines");
    expect((await none.run({ page: 1, from: 1, to: 2 }, ctx())).content).toMatch(/not available/);
  });
  it("cuts at maxReadLines and says how to continue", async () => {
    const r = await run({ page: 3, from: 1, to: 43 }, ctx(), { maxReadLines: 10 });
    expect(r.cost).toBe(10);
    expect(r.shown).toEqual([{ page: 3, from: 1, to: 10 }]);
    expect(r.content).toContain("(cut at line 10; call read_lines with from=11 to continue)");
  });
  it("cuts to the lines left and errors when none are left", async () => {
    const r = await run({ page: 3, from: 1, to: 30 }, ctx(5));
    expect(r.cost).toBe(5);
    expect(r.content).toContain("cut at line 5");
    const b = await run({ page: 3, from: 1, to: 3 }, ctx(0));
    expect(b.isError).toBe(true);
  });
});

describe("outline", () => {
  it("lists entries with indentation and the page count", async () => {
    const r = await tool(docTools(source()), "outline").run({}, ctx());
    expect(r.content).toBe("The document has 3 pages.\np.1  Introduction\np.2  Method\n  p.3  Results\nAppendix");
    expect(r.cost).toBe(0);
    expect(r.shown).toBeUndefined();
  });
  it("is not an error without an outline", async () => {
    const r = await tool(docTools(source({ outline: async () => null })), "outline").run({}, ctx(0));
    expect(r.isError).toBeUndefined();
    expect(r.content).toBe("The document has 3 pages.\nThis PDF has no outline. Use search_text to find section headings.");
  });
  it("caps at 200 entries", async () => {
    const many = Array.from({ length: 250 }, (_, i) => ({ title: `S${i}`, page: 1, depth: 0 }));
    const r = await tool(docTools(source({ outline: async () => many })), "outline").run({}, ctx());
    expect(r.content.split("\n")).toHaveLength(202);
    expect(r.content).toContain("… 50 more");
  });
});

describe("find_label", () => {
  const run = (label: string, c = ctx()) => tool(docTools(source()), "find_label").run({ label }, c);

  it("parses label forms", () => {
    expect(parseLabel("(3)")).toEqual({ kind: "equation", num: "3" });
    expect(parseLabel("Eq. 3")).toEqual({ kind: "equation", num: "3" });
    expect(parseLabel("Equation (3)")).toEqual({ kind: "equation", num: "3" });
    expect(parseLabel("Fig. 2")).toEqual({ kind: "figure", num: "2" });
    expect(parseLabel("§4.2")).toEqual({ kind: "section", num: "4.2" });
    expect(parseLabel("Thm. 1")).toEqual({ kind: "theorem", num: "1" });
    expect(parseLabel("Appendix A")).toEqual({ kind: "appendix", num: "A" });
    expect(parseLabel("the intro")).toBeNull();
  });
  it("finds a figure caption with context, then mentions", async () => {
    const r = await run("Fig. 2");
    expect(r.isError).toBeUndefined();
    expect(r.content).toContain("Likely definition (p.2 L5)");
    expect(r.content).toContain("p.2\n3| J(theta)");
    expect(r.content).toContain("5| Figure 2: Overview of the proposed method.");
    expect(r.content).toContain("Other mentions:");
    expect(r.content).toContain("p.1 L4: is described in Section 4.2 and Figure 2.");
    expect(r.content).toContain("p.3 L3: As shown in Fig. 2");
    expect(r.hits).toBe(3);
    expect(r.shown).toContainEqual({ page: 2, from: 3, to: 6 });
    expect(r.cost).toBe(4 + 2);
  });
  it("finds an equation by its number at the line end", async () => {
    const r = await run("Eq. 3");
    expect(r.content).toContain("Likely definition (p.2 L3)");
    expect(r.content).toContain("p.3 L3: As shown in Fig. 2, the method converges quickly. Equation (3)");
  });
  it("finds a section heading", async () => {
    const r = await run("Section 4.2");
    expect(r.content).toContain("Likely definition (p.3 L2)");
    expect(r.content).toContain("p.1 L4:");
  });
  it("does not confuse Figure 2 with Figure 21", async () => {
    const src = source({ numPages: () => 1, pageLines: async () => ["Figure 21: other", "Figure 2: this"] });
    const r = await tool(docTools(src), "find_label").run({ label: "Figure 2" }, ctx());
    expect(r.hits).toBe(1);
    expect(r.content).toContain("Likely definition (p.1 L2)");
  });
  it("errors on unparseable labels, is quiet when nothing is found", async () => {
    const bad = await run("the intro");
    expect(bad.isError).toBe(true);
    expect(bad.content).toContain("search_text");
    const none = await run("Theorem 9");
    expect(none.isError).toBeUndefined();
    expect(none.content).toContain("Nothing found");
    expect(none.hits).toBe(0);
  });
  it("cuts to the reading budget", async () => {
    expect((await run("Fig. 2", ctx(0))).isError).toBe(true);
    const r = await run("Fig. 2", ctx(5));
    expect(r.cost).toBeLessThanOrEqual(5);
    expect(r.content).toContain("output cut");
    const total = r.shown!.reduce((n, s) => n + s.to - s.from + 1, 0);
    expect(total).toBe(r.cost);
  });
  it("limits definitions to 5 and mentions to 10", async () => {
    const lines = [
      ...Array.from({ length: 8 }, (_, i) => `Table 1: caption ${i}`),
      ...Array.from({ length: 15 }, (_, i) => `see Table 1 in part ${i}`),
    ];
    const src = source({ numPages: () => 1, pageLines: async () => lines });
    const r = await tool(docTools(src), "find_label").run({ label: "Table 1" }, ctx(1000));
    expect(r.content.match(/Likely definition/g)).toHaveLength(5);
    expect(r.content.match(/^p\.1 L\d+: see/gm)).toHaveLength(10);
    expect(r.hits).toBe(23);
  });
});
