import { describe, expect, it } from "vitest";
import { AiError } from "../src/ai/client";
import { BUDGET_NOTE, DEFAULT_BUDGET, NO_TOOLS_NOTE, callKey, runAgent, validateInput } from "../src/ai/agent/loop";
import type {
  AgentStep,
  AgentTool,
  Budget,
  Conversation,
  Shown,
  ToolCall,
  ToolContext,
  ToolOutput,
  ToolResult,
  TurnOptions,
  TurnResult,
} from "../src/ai/agent/types";

// ---------------------------------------------------------------------------
// Fakes

type Scripted = TurnResult | Error | ((o: TurnOptions) => TurnResult | Promise<TurnResult>);

class FakeConv implements Conversation {
  readonly tools = [];
  turnOptions: TurnOptions[] = [];
  addCalls: { results: ToolResult[]; note?: string }[] = [];
  log: string[] = [];
  private queue: Scripted[];
  constructor(script: Scripted[]) {
    this.queue = script.slice();
  }
  async turn(o: TurnOptions): Promise<TurnResult> {
    this.turnOptions.push(o);
    this.log.push("turn");
    const next = this.queue.shift();
    if (next === undefined) throw new Error("script exhausted");
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next(o) : next;
  }
  addResults(results: ToolResult[], note?: string): void {
    this.log.push("add");
    this.addCalls.push({ results, note });
  }
  transcript(): string {
    return `T${this.turnOptions.length}/${this.addCalls.length}`;
  }
}

const turn = (p: Partial<TurnResult> & { calls?: ToolCall[] }): TurnResult => ({
  text: "",
  calls: [],
  stop: p.calls?.length ? "tool_use" : "end",
  model: "m1",
  usage: null,
  ...p,
});
const call = (id: string, name: string, input: unknown = {}): ToolCall => ({ id, name, input });
const answer = (text: string, extra: Partial<TurnResult> = {}) => turn({ text, ...extra });

const schema = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

interface FakeTool extends AgentTool {
  runs: { input: Record<string, unknown>; ctx: ToolContext }[];
}
function mkTool(name: string, sch: Record<string, unknown>, fn: (input: Record<string, unknown>, ctx: ToolContext) => ToolOutput | Promise<ToolOutput>): FakeTool {
  const runs: FakeTool["runs"] = [];
  return {
    spec: { name, description: name, schema: sch },
    runs,
    async run(input, ctx) {
      runs.push({ input, ctx });
      return fn(input, ctx);
    },
  };
}

const lines = (page: number, from: number, to: number): Shown => ({ page, from, to });

/** search({query}): 2 hits, shows p1 L1-5 (5 lines). */
const searchTool = () =>
  mkTool("search", schema({ query: { type: "string" } }), (i) => ({
    content: `found ${String(i.query)}`,
    hits: 2,
    shown: [lines(1, 1, 5)],
  }));
/** read({page, n}): shows lines of the requested size on that page. */
const readTool = () =>
  mkTool(
    "read",
    schema({ page: { type: "integer", minimum: 1 }, n: { type: "integer", minimum: 1 } }),
    (i) => ({ content: "text", shown: [lines(i.page as number, 1, i.n as number)] }),
  );

const lastResult = (c: FakeConv) => c.addCalls[c.addCalls.length - 1];

// ---------------------------------------------------------------------------

describe("answering", () => {
  it("answers on the first turn without calling tools", async () => {
    const conv = new FakeConv([answer("hello", { model: "mx" })]);
    const r = await runAgent({ conv, tools: [searchTool()] });
    expect(r).toMatchObject({ text: "hello", stop: "end", steps: [], shown: [], turns: 1, budgetHit: false, model: "mx" });
    expect(conv.addCalls).toHaveLength(0);
    expect(conv.turnOptions[0].allowTools).toBe(true);
  });

  it("answers after one tool turn", async () => {
    const conv = new FakeConv([turn({ calls: [call("a", "search", { query: "x" })] }), answer("done")]);
    const r = await runAgent({ conv, tools: [searchTool()] });
    expect(r.text).toBe("done");
    expect(r.turns).toBe(2);
    expect(r.steps).toHaveLength(1);
    expect(conv.addCalls).toHaveLength(1);
    expect(conv.addCalls[0].note).toBeUndefined();
  });

  it("answers after several tool turns; final text is the last turn's text, not earlier text", async () => {
    const conv = new FakeConv([
      turn({ text: "looking", calls: [call("a", "search", { query: "x" })] }),
      turn({ text: "still looking", calls: [call("b", "search", { query: "y" })] }),
      turn({ calls: [call("c", "search", { query: "z" })] }),
      answer("final", { model: "m2" }),
    ]);
    const r = await runAgent({ conv, tools: [searchTool()] });
    expect(r.text).toBe("final");
    expect(r.turns).toBe(4);
    expect(r.model).toBe("m2");
    expect(r.steps.map((s) => s.turn)).toEqual([1, 2, 3]);
    expect(conv.addCalls).toHaveLength(3);
  });

  it("empty or blank final text is a badResponse", async () => {
    for (const text of ["", "  \n "]) {
      const conv = new FakeConv([answer(text)]);
      await expect(runAgent({ conv, tools: [] })).rejects.toMatchObject({ kind: "badResponse" });
    }
  });

  it("max_tokens with no text and no calls is a badResponse", async () => {
    const conv = new FakeConv([answer("", { stop: "max_tokens" })]);
    await expect(runAgent({ conv, tools: [] })).rejects.toMatchObject({ kind: "badResponse", message: expect.stringContaining("cut off") });
  });

  it("max_tokens without calls but with text returns stop max_tokens", async () => {
    const conv = new FakeConv([answer("partial", { stop: "max_tokens" })]);
    const r = await runAgent({ conv, tools: [] });
    expect(r).toMatchObject({ text: "partial", stop: "max_tokens" });
  });

  it("stop 'other' with text is an ordinary end", async () => {
    const conv = new FakeConv([answer("x", { stop: "other" })]);
    expect((await runAgent({ conv, tools: [] })).stop).toBe("end");
  });

  it("uses the previous model name when a turn reports none", async () => {
    const conv = new FakeConv([turn({ calls: [call("a", "search", { query: "x" })], model: "first" }), answer("ok", { model: "" })]);
    const r = await runAgent({ conv, tools: [searchTool()] });
    expect(r.model).toBe("first");
  });
});

describe("answering every call", () => {
  it("one addResults per turn, in call order, ids matched", async () => {
    const conv = new FakeConv([
      turn({ calls: [call("c1", "search", { query: "a" }), call("c2", "nope", {}), call("c3", "search", { query: "b" }), call("c4", "search", {})] }),
      turn({ calls: [call("d1", "search", { query: "c" }), call("d2", "search", { query: "a" })] }),
      answer("ok"),
    ]);
    await runAgent({ conv, tools: [searchTool()] });
    expect(conv.addCalls).toHaveLength(2);
    expect(conv.addCalls[0].results.map((r) => r.id)).toEqual(["c1", "c2", "c3", "c4"]);
    expect(conv.addCalls[1].results.map((r) => r.id)).toEqual(["d1", "d2"]);
    expect(conv.addCalls[0].results.map((r) => r.isError)).toEqual([false, true, false, true]);
  });

  it("addResults happens between turns (turn, add, turn, add, turn)", async () => {
    const conv = new FakeConv([
      turn({ calls: [call("a", "search", { query: "x" })] }),
      turn({ calls: [call("b", "search", { query: "y" })] }),
      answer("ok"),
    ]);
    await runAgent({ conv, tools: [searchTool()] });
    expect(conv.log).toEqual(["turn", "add", "turn", "add", "turn"]);
  });

  it("an unknown tool is answered with an error listing the tools", async () => {
    const conv = new FakeConv([turn({ calls: [call("a", "missing", {})] }), answer("ok")]);
    const r = await runAgent({ conv, tools: [searchTool(), readTool()] });
    const res = conv.addCalls[0].results[0];
    expect(res).toMatchObject({ id: "a", isError: true });
    expect(res.content).toContain('Unknown tool "missing"');
    expect(res.content).toContain("search, read");
    expect(r.steps[0]).toMatchObject({ tool: "missing", isError: true, repeated: false });
    expect(r.steps[0].error).toBe(res.content);
  });

  it.each([
    ["missing argument", {}, 'Missing argument "page"'],
    ["wrong type", { page: "1", n: 2 }, '"page" must be an integer'],
    ["float for integer", { page: 1.5, n: 2 }, '"page" must be an integer'],
    ["extra key", { page: 1, n: 2, extra: true }, 'Unknown argument "extra"'],
    ["below minimum", { page: 0, n: 2 }, '"page" must be at least 1'],
    ["non-object input", "oops", "must be a JSON object"],
    ["array input", [1], "must be a JSON object"],
    ["null input", null, "must be a JSON object"],
  ])("invalid input (%s) gives an error result and an error step without running the tool", async (_n, input, msg) => {
    const tool = readTool();
    const conv = new FakeConv([turn({ calls: [call("a", "read", input)] }), answer("ok")]);
    const r = await runAgent({ conv, tools: [tool] });
    expect(tool.runs).toHaveLength(0);
    const res = conv.addCalls[0].results[0];
    expect(res).toMatchObject({ id: "a", isError: true });
    expect(res.content).toContain("Invalid arguments for read");
    expect(res.content).toContain(msg);
    expect(r.steps[0].isError).toBe(true);
    expect(r.steps[0].error).toContain(msg);
    expect(r.steps[0].input).toEqual(input && typeof input === "object" && !Array.isArray(input) ? input : {});
  });

  it("enum violation is an error", async () => {
    const tool = mkTool("mode", schema({ m: { type: "string", enum: ["a", "b"] } }), () => ({ content: "ok" }));
    const conv = new FakeConv([turn({ calls: [call("x", "mode", { m: "c" })] }), answer("ok")]);
    const r = await runAgent({ conv, tools: [tool] });
    expect(tool.runs).toHaveLength(0);
    expect(r.steps[0].error).toContain('must be one of "a", "b"');
  });

  it("extra calls beyond maxCallsPerTurn are answered with an error, others run", async () => {
    const tool = searchTool();
    const budget: Budget = { ...DEFAULT_BUDGET, maxCallsPerTurn: 2 };
    const conv = new FakeConv([
      turn({ calls: [call("1", "search", { query: "a" }), call("2", "search", { query: "b" }), call("3", "search", { query: "c" }), call("4", "nope")] }),
      answer("ok"),
    ]);
    const r = await runAgent({ conv, tools: [tool], budget });
    expect(tool.runs).toHaveLength(2);
    const res = conv.addCalls[0].results;
    expect(res.map((x) => x.id)).toEqual(["1", "2", "3", "4"]);
    expect(res.map((x) => x.isError)).toEqual([false, false, true, true]);
    expect(res[2].content).toContain("Too many tool calls");
    expect(res[3].content).toContain("Too many tool calls");
    expect(r.steps.map((s) => s.isError)).toEqual([false, false, true, true]);
  });

  it("an over-limit call is not remembered as seen", async () => {
    const tool = searchTool();
    const budget: Budget = { ...DEFAULT_BUDGET, maxCallsPerTurn: 1 };
    const conv = new FakeConv([
      turn({ calls: [call("1", "search", { query: "a" }), call("2", "search", { query: "b" })] }),
      turn({ calls: [call("3", "search", { query: "b" })] }),
      answer("ok"),
    ]);
    await runAgent({ conv, tools: [tool], budget });
    expect(tool.runs.map((r) => r.input.query)).toEqual(["a", "b"]);
    expect(conv.addCalls[1].results[0].isError).toBe(false);
  });
});

describe("repeated calls", () => {
  it("same args modulo key order / case / whitespace: pointer result, repeated step, tool not run again, not charged", async () => {
    const tool = mkTool("find", schema({ q: { type: "string" }, k: { type: "integer" } }), () => ({
      content: "result",
      shown: [lines(1, 1, 10)],
      hits: 3,
    }));
    const budget: Budget = { maxToolTurns: 8, maxLines: 25, maxCallsPerTurn: 6 };
    const conv = new FakeConv([
      turn({ calls: [call("a", "find", { q: "Foo Bar", k: 1 })] }),
      turn({ calls: [call("b", "find", { k: 1, q: "  foo bar " }), call("c", "find", { q: "FOO BAR", k: 1 })] }),
      answer("ok"),
    ]);
    const r = await runAgent({ conv, tools: [tool], budget });
    expect(tool.runs).toHaveLength(1);
    const second = conv.addCalls[1].results;
    expect(second).toHaveLength(2);
    for (const x of second) {
      expect(x.isError).toBe(false);
      expect(x.content).toContain("Same call as in turn 1");
    }
    expect(r.steps[1]).toMatchObject({ turn: 2, repeated: true, isError: false });
    expect(r.steps[2]).toMatchObject({ repeated: true });
    expect(r.steps[1].shown).toBeUndefined();
    // only the first run was charged and collected
    expect(r.shown).toEqual([lines(1, 1, 10)]);
  });

  it("different integer args are not a repeat", async () => {
    const tool = readTool();
    const conv = new FakeConv([turn({ calls: [call("a", "read", { page: 1, n: 2 }), call("b", "read", { page: 1, n: 3 })] }), answer("ok")]);
    await runAgent({ conv, tools: [tool] });
    expect(tool.runs).toHaveLength(2);
  });

  it("the pointer names the turn of the first answer", async () => {
    const tool = searchTool();
    const conv = new FakeConv([
      turn({ calls: [call("a", "search", { query: "x" })] }),
      turn({ calls: [call("b", "search", { query: "y" })] }),
      turn({ calls: [call("c", "search", { query: "x" })] }),
      answer("ok"),
    ]);
    await runAgent({ conv, tools: [tool] });
    expect(conv.addCalls[2].results[0].content).toContain("turn 1");
  });

  it("a call that errored earlier (tool returned isError) is not treated as repeated", async () => {
    let n = 0;
    const tool = mkTool("flaky", schema({ q: { type: "string" } }), () => (n++ === 0 ? { content: "bad", isError: true } : { content: "good" }));
    const conv = new FakeConv([turn({ calls: [call("a", "flaky", { q: "x" })] }), turn({ calls: [call("b", "flaky", { q: "x" })] }), answer("ok")]);
    const r = await runAgent({ conv, tools: [tool] });
    expect(tool.runs).toHaveLength(2);
    expect(r.steps[1]).toMatchObject({ repeated: false, isError: false });
    expect(conv.addCalls[1].results[0].content).toBe("good");
  });

  it("a call that failed validation or threw earlier is not treated as repeated", async () => {
    let n = 0;
    const tool = mkTool("t", schema({ q: { type: "string" } }), () => {
      if (n++ === 0) throw new Error("boom");
      return { content: "fine" };
    });
    const conv = new FakeConv([turn({ calls: [call("a", "t", { q: "x" })] }), turn({ calls: [call("b", "t", { q: "x" })] }), answer("ok")]);
    const r = await runAgent({ conv, tools: [tool] });
    expect(tool.runs).toHaveLength(2);
    expect(r.steps[1].repeated).toBe(false);
  });

  it("the same call twice in one turn: the second is a repeat of the first", async () => {
    const tool = searchTool();
    const conv = new FakeConv([turn({ calls: [call("a", "search", { query: "x" }), call("b", "search", { query: "x" })] }), answer("ok")]);
    const r = await runAgent({ conv, tools: [tool] });
    expect(tool.runs).toHaveLength(1);
    expect(r.steps.map((s) => s.repeated)).toEqual([false, true]);
  });
});

describe("tool failures", () => {
  it("a throwing tool gives an error result and the loop continues", async () => {
    const bad = mkTool("bad", schema({}), () => {
      throw new Error("kaboom");
    });
    const good = searchTool();
    const conv = new FakeConv([turn({ calls: [call("a", "bad", {}), call("b", "search", { query: "x" })] }), answer("ok")]);
    const r = await runAgent({ conv, tools: [bad, good] });
    expect(r.text).toBe("ok");
    const res = conv.addCalls[0].results;
    expect(res[0]).toMatchObject({ id: "a", isError: true });
    expect(res[0].content).toContain("bad failed: kaboom");
    expect(res[1].isError).toBe(false);
    expect(r.steps[0]).toMatchObject({ isError: true, error: res[0].content });
  });

  it("a tool rejecting with a non-Error is stringified", async () => {
    const bad = mkTool("bad", schema({}), () => Promise.reject("plain"));
    const conv = new FakeConv([turn({ calls: [call("a", "bad", {})] }), answer("ok")]);
    await runAgent({ conv, tools: [bad] });
    expect(conv.addCalls[0].results[0].content).toContain("bad failed: plain");
  });

  it("a tool's own isError result is passed on with a truncated step error", async () => {
    const long = "e".repeat(500);
    const tool = mkTool("t", schema({}), () => ({ content: long, isError: true, hits: 0 }));
    const conv = new FakeConv([turn({ calls: [call("a", "t", {})] }), answer("ok")]);
    const r = await runAgent({ conv, tools: [tool] });
    expect(conv.addCalls[0].results[0]).toEqual({ id: "a", content: long, isError: true });
    expect(r.steps[0].error).toHaveLength(200);
    expect(r.steps[0].hits).toBe(0);
  });

  it("an abort during a tool that throws becomes an aborted AiError", async () => {
    const ac = new AbortController();
    const tool = mkTool("t", schema({}), () => {
      ac.abort();
      throw new Error("fetch aborted");
    });
    const conv = new FakeConv([turn({ calls: [call("a", "t", {})] }), answer("ok")]);
    await expect(runAgent({ conv, tools: [tool], signal: ac.signal })).rejects.toMatchObject({ kind: "aborted" });
  });

  it("success steps carry hits and shown; plain results carry neither", async () => {
    const plain = mkTool("plain", schema({}), () => ({ content: "x" }));
    const conv = new FakeConv([turn({ calls: [call("a", "search", { query: "q" }), call("b", "plain", {})] }), answer("ok")]);
    const r = await runAgent({ conv, tools: [searchTool(), plain] });
    expect(r.steps[0]).toMatchObject({ turn: 1, tool: "search", input: { query: "q" }, isError: false, repeated: false, hits: 2, shown: [lines(1, 1, 5)] });
    expect(r.steps[0].error).toBeUndefined();
    expect("hits" in r.steps[1]).toBe(false);
    expect("shown" in r.steps[1]).toBe(false);
  });
});

describe("budgets", () => {
  it("maxToolTurns reached: BUDGET_NOTE with the last results, next turn withholds tools, budgetHit", async () => {
    const budget: Budget = { maxToolTurns: 2, maxLines: 1000, maxCallsPerTurn: 6 };
    const conv = new FakeConv([
      turn({ calls: [call("a", "search", { query: "1" })] }),
      turn({ calls: [call("b", "search", { query: "2" })] }),
      answer("forced"),
    ]);
    const r = await runAgent({ conv, tools: [searchTool()], budget });
    expect(conv.addCalls[0].note).toBeUndefined();
    expect(conv.addCalls[1].note).toBe(BUDGET_NOTE);
    expect(conv.addCalls[1].results[0].id).toBe("b");
    expect(conv.turnOptions.map((o) => o.allowTools)).toEqual([true, true, false]);
    expect(r.budgetHit).toBe(true);
    expect(r.text).toBe("forced");
  });

  it("maxToolTurns 0 withholds tools from the first turn", async () => {
    const conv = new FakeConv([answer("direct")]);
    const r = await runAgent({ conv, tools: [searchTool()], budget: { maxToolTurns: 0, maxLines: 10, maxCallsPerTurn: 1 } });
    expect(conv.turnOptions[0].allowTools).toBe(false);
    expect(r.text).toBe("direct");
    expect(r.budgetHit).toBe(false);
  });

  it("lines budget by shown line counts: exhausting it triggers the note", async () => {
    const budget: Budget = { maxToolTurns: 8, maxLines: 10, maxCallsPerTurn: 6 };
    const conv = new FakeConv([
      turn({ calls: [call("a", "read", { page: 1, n: 6 })] }),
      turn({ calls: [call("b", "read", { page: 2, n: 4 })] }),
      answer("ok"),
    ]);
    const r = await runAgent({ conv, tools: [readTool()], budget });
    expect(conv.addCalls[0].note).toBeUndefined();
    expect(conv.addCalls[1].note).toBe(BUDGET_NOTE);
    expect(conv.turnOptions.map((o) => o.allowTools)).toEqual([true, true, false]);
    expect(r.budgetHit).toBe(true);
  });

  it("explicit cost overrides shown line counts", async () => {
    const tool = mkTool("t", schema({}), () => ({ content: "x", cost: 50, shown: [lines(1, 1, 1)] }));
    const conv = new FakeConv([turn({ calls: [call("a", "t", {})] }), answer("ok")]);
    const r = await runAgent({ conv, tools: [tool], budget: { maxToolTurns: 8, maxLines: 40, maxCallsPerTurn: 6 } });
    expect(conv.addCalls[0].note).toBe(BUDGET_NOTE);
    expect(r.budgetHit).toBe(true);
  });

  it("cost 0 charges nothing even with shown lines", async () => {
    const tool = mkTool("t", schema({ i: { type: "integer" } }), () => ({ content: "x", cost: 0, shown: [lines(1, 1, 100)] }));
    const conv = new FakeConv([turn({ calls: [call("a", "t", { i: 1 })] }), answer("ok")]);
    const r = await runAgent({ conv, tools: [tool], budget: { maxToolTurns: 8, maxLines: 10, maxCallsPerTurn: 6 } });
    expect(r.budgetHit).toBe(false);
    expect(conv.addCalls[0].note).toBeUndefined();
  });

  it("ctx.linesLeft decreases by what earlier calls cost (also within one turn) and never goes below 0", async () => {
    const seen: number[] = [];
    const tool = mkTool("t", schema({ i: { type: "integer" } }), (_i, ctx) => {
      seen.push(ctx.linesLeft);
      return { content: "x", cost: 7 };
    });
    const conv = new FakeConv([
      turn({ calls: [call("a", "t", { i: 1 }), call("b", "t", { i: 2 })] }),
      turn({ calls: [call("c", "t", { i: 3 })] }),
      answer("ok"),
    ]);
    await runAgent({ conv, tools: [tool], budget: { maxToolTurns: 8, maxLines: 20, maxCallsPerTurn: 6 } });
    expect(seen).toEqual([20, 13, 6]);

    const seen2: number[] = [];
    const tool2 = mkTool("t", schema({ i: { type: "integer" } }), (_i, ctx) => {
      seen2.push(ctx.linesLeft);
      return { content: "x", cost: 30 };
    });
    const conv2 = new FakeConv([turn({ calls: [call("a", "t", { i: 1 }), call("b", "t", { i: 2 })] }), answer("ok")]);
    await runAgent({ conv: conv2, tools: [tool2], budget: { maxToolTurns: 8, maxLines: 20, maxCallsPerTurn: 6 } });
    expect(seen2).toEqual([20, 0]);
  });

  it("ctx.linesLeft starts at DEFAULT_BUDGET.maxLines and ctx.signal is passed", async () => {
    const ac = new AbortController();
    const tool = searchTool();
    const conv = new FakeConv([turn({ calls: [call("a", "search", { query: "x" })] }), answer("ok")]);
    await runAgent({ conv, tools: [tool], signal: ac.signal });
    expect(tool.runs[0].ctx.linesLeft).toBe(DEFAULT_BUDGET.maxLines);
    expect(tool.runs[0].ctx.signal).toBe(ac.signal);
  });

  it("errored tool results are still charged to the lines budget", async () => {
    const tool = mkTool("t", schema({}), () => ({ content: "e", isError: true, cost: 100 }));
    const conv = new FakeConv([turn({ calls: [call("a", "t", {})] }), answer("ok")]);
    const r = await runAgent({ conv, tools: [tool], budget: { maxToolTurns: 8, maxLines: 50, maxCallsPerTurn: 6 } });
    expect(r.budgetHit).toBe(true);
  });

  it("a budget hit carries the note even when the last results are errors", async () => {
    const budget: Budget = { maxToolTurns: 1, maxLines: 100, maxCallsPerTurn: 6 };
    const conv = new FakeConv([turn({ calls: [call("a", "nope")] }), answer("ok")]);
    await runAgent({ conv, tools: [], budget });
    expect(conv.addCalls[0]).toMatchObject({ note: BUDGET_NOTE });
    expect(conv.addCalls[0].results[0].isError).toBe(true);
  });
});

describe("tools withheld but called anyway", () => {
  const budget: Budget = { maxToolTurns: 1, maxLines: 100, maxCallsPerTurn: 6 };
  const first = () => turn({ calls: [call("a", "search", { query: "x" })] });

  it("with text: that text is the answer; calls are not run or answered", async () => {
    const tool = searchTool();
    const conv = new FakeConv([first(), turn({ text: "the answer", calls: [call("b", "search", { query: "y" })] })]);
    const r = await runAgent({ conv, tools: [tool], budget });
    expect(r).toMatchObject({ text: "the answer", stop: "end", turns: 2, budgetHit: true });
    expect(tool.runs).toHaveLength(1);
    expect(conv.addCalls).toHaveLength(1);
  });

  it("without text: NO_TOOLS_NOTE results (one per call, errors) then one more turn", async () => {
    const conv = new FakeConv([
      first(),
      turn({ calls: [call("b", "search", { query: "y" }), call("c", "search", { query: "z" })] }),
      answer("finally"),
    ]);
    const tool = searchTool();
    const r = await runAgent({ conv, tools: [tool], budget });
    expect(r.text).toBe("finally");
    expect(r.turns).toBe(3);
    expect(tool.runs).toHaveLength(1);
    expect(conv.addCalls).toHaveLength(2);
    expect(conv.addCalls[1].note).toBe(NO_TOOLS_NOTE);
    expect(conv.addCalls[1].results).toEqual([
      { id: "b", content: NO_TOOLS_NOTE, isError: true },
      { id: "c", content: NO_TOOLS_NOTE, isError: true },
    ]);
    expect(conv.turnOptions.map((o) => o.allowTools)).toEqual([true, false, false]);
    expect(r.steps).toHaveLength(1);
  });

  it("twice without text: AiError badResponse", async () => {
    const conv = new FakeConv([first(), turn({ calls: [call("b", "search", { query: "y" })] }), turn({ calls: [call("c", "search", { query: "z" })] })]);
    await expect(runAgent({ conv, tools: [searchTool()], budget })).rejects.toMatchObject({ kind: "badResponse" });
  });

  it("whitespace-only text counts as no text", async () => {
    const conv = new FakeConv([first(), turn({ text: "  \n", calls: [call("b", "search", { query: "y" })] }), answer("later")]);
    const r = await runAgent({ conv, tools: [searchTool()], budget });
    expect(r.text).toBe("later");
  });

  it("works when tools were withheld from the start (maxToolTurns 0)", async () => {
    const conv = new FakeConv([turn({ text: "answer anyway", calls: [call("a", "search", { query: "x" })] })]);
    const r = await runAgent({ conv, tools: [searchTool()], budget: { ...budget, maxToolTurns: 0 } });
    expect(r.text).toBe("answer anyway");
    expect(conv.addCalls).toHaveLength(0);
  });
});

describe("stops and errors", () => {
  it("refusal stop is an AiError refusal (with or without text)", async () => {
    for (const text of ["", "I can't"]) {
      const conv = new FakeConv([answer(text, { stop: "refusal" })]);
      const p = runAgent({ conv, tools: [] });
      await expect(p).rejects.toBeInstanceOf(AiError);
      await expect(p).rejects.toMatchObject({ kind: "refusal" });
    }
  });

  it("refusal wins over calls in the same turn", async () => {
    const tool = searchTool();
    const conv = new FakeConv([turn({ calls: [call("a", "search", { query: "x" })], stop: "refusal" })]);
    await expect(runAgent({ conv, tools: [tool] })).rejects.toMatchObject({ kind: "refusal" });
    expect(tool.runs).toHaveLength(0);
  });

  it("max_tokens with calls is a badResponse and runs nothing", async () => {
    const tool = searchTool();
    const conv = new FakeConv([turn({ calls: [call("a", "search", { query: "x" })], stop: "max_tokens", text: "some text" })]);
    await expect(runAgent({ conv, tools: [tool] })).rejects.toMatchObject({ kind: "badResponse", message: expect.stringContaining("cut off") });
    expect(tool.runs).toHaveLength(0);
    expect(conv.addCalls).toHaveLength(0);
  });

  it("max_tokens with calls while tools are withheld is also an error (checked before the withheld path)", async () => {
    const conv = new FakeConv([turn({ calls: [call("a", "search", { query: "x" })], stop: "max_tokens", text: "t" })]);
    await expect(runAgent({ conv, tools: [searchTool()], budget: { maxToolTurns: 0, maxLines: 1, maxCallsPerTurn: 1 } })).rejects.toMatchObject({
      kind: "badResponse",
    });
  });

  it("an AiError thrown by conv.turn passes through unchanged", async () => {
    const err = new AiError("network", "offline", 0);
    const conv = new FakeConv([err]);
    await expect(runAgent({ conv, tools: [] })).rejects.toBe(err);
  });

  it("a non-AiError thrown by conv.turn becomes AiError badResponse with its message", async () => {
    const conv = new FakeConv([new TypeError("weird")]);
    const p = runAgent({ conv, tools: [] });
    await expect(p).rejects.toBeInstanceOf(AiError);
    await expect(p).rejects.toMatchObject({ kind: "badResponse", message: "weird" });
  });

  it("a non-Error thrown by conv.turn is stringified", async () => {
    const conv = new FakeConv([() => Promise.reject("str")]);
    await expect(runAgent({ conv, tools: [] })).rejects.toMatchObject({ kind: "badResponse", message: "str" });
  });
});

describe("abort", () => {
  it("before the first turn: aborted, conv never called", async () => {
    const ac = new AbortController();
    ac.abort();
    const conv = new FakeConv([answer("x")]);
    await expect(runAgent({ conv, tools: [], signal: ac.signal })).rejects.toMatchObject({ kind: "aborted" });
    expect(conv.turnOptions).toHaveLength(0);
  });

  it("between turns: after the tool results are added, before the next turn", async () => {
    const ac = new AbortController();
    const tool = mkTool("t", schema({}), () => {
      ac.abort();
      return { content: "ok" };
    });
    const conv = new FakeConv([turn({ calls: [call("a", "t", {})] }), answer("never")]);
    await expect(runAgent({ conv, tools: [tool], signal: ac.signal })).rejects.toMatchObject({ kind: "aborted" });
    expect(conv.turnOptions).toHaveLength(1);
  });

  it("between calls: remaining calls are not run", async () => {
    const ac = new AbortController();
    const first = mkTool("first", schema({}), () => {
      ac.abort();
      return { content: "ok" };
    });
    const second = mkTool("second", schema({}), () => ({ content: "ok" }));
    const conv = new FakeConv([turn({ calls: [call("a", "first", {}), call("b", "second", {})] })]);
    await expect(runAgent({ conv, tools: [first, second], signal: ac.signal })).rejects.toMatchObject({ kind: "aborted" });
    expect(second.runs).toHaveLength(0);
    expect(conv.addCalls).toHaveLength(0);
  });

  it("the signal is passed to conv.turn", async () => {
    const ac = new AbortController();
    const conv = new FakeConv([answer("x")]);
    await runAgent({ conv, tools: [], signal: ac.signal });
    expect(conv.turnOptions[0].signal).toBe(ac.signal);
  });
});

describe("callbacks", () => {
  it("onSteps: a new array each time, growing one step per call", async () => {
    const snaps: AgentStep[][] = [];
    const conv = new FakeConv([
      turn({ calls: [call("a", "search", { query: "x" }), call("b", "nope")] }),
      turn({ calls: [call("c", "search", { query: "y" })] }),
      answer("ok"),
    ]);
    const r = await runAgent({ conv, tools: [searchTool()], onSteps: (s) => snaps.push(s) });
    expect(snaps.map((s) => s.length)).toEqual([1, 2, 3]);
    expect(new Set(snaps).size).toBe(3);
    expect(snaps.every((s) => s !== r.steps)).toBe(true);
    expect(snaps[0][0].tool).toBe("search");
    // earlier snapshots are not mutated by later pushes
    expect(snaps[0]).toHaveLength(1);
    expect(r.steps).toHaveLength(3);
  });

  it("onUsage per turn with the turn's model; skipped when usage is null", async () => {
    const calls: [unknown, string][] = [];
    const conv = new FakeConv([
      turn({ calls: [call("a", "search", { query: "x" })], usage: { input: 10, output: 2 }, model: "ma" }),
      turn({ calls: [call("b", "search", { query: "y" })], usage: null, model: "mb" }),
      answer("ok", { usage: { input: 30, output: 4, cacheRead: 5 }, model: "mc" }),
    ]);
    await runAgent({ conv, tools: [searchTool()], onUsage: (u, m) => calls.push([u, m]) });
    expect(calls).toEqual([
      [{ input: 10, output: 2 }, "ma"],
      [{ input: 30, output: 4, cacheRead: 5 }, "mc"],
    ]);
  });

  it("onSent gets the transcript after every turn, including the answering one", async () => {
    const sent: string[] = [];
    const conv = new FakeConv([turn({ calls: [call("a", "search", { query: "x" })] }), answer("ok")]);
    await runAgent({ conv, tools: [searchTool()], onSent: (t) => sent.push(t) });
    // transcript() is read right after turn(): 1 turn, 0 results; then 2 turns, 1 result
    expect(sent).toEqual(["T1/0", "T2/1"]);
  });

  it("onSent is called even for a turn that ends in an error", async () => {
    const sent: string[] = [];
    const conv = new FakeConv([answer("", { stop: "refusal" })]);
    await expect(runAgent({ conv, tools: [], onSent: (t) => sent.push(t) })).rejects.toBeInstanceOf(AiError);
    expect(sent).toHaveLength(1);
  });

  it("onText is passed through to the turn and reset to '' after a tool turn only", async () => {
    const texts: string[] = [];
    const onText = (t: string) => texts.push(t);
    const conv = new FakeConv([
      (o) => {
        o.onText?.("Let me");
        o.onText?.("Let me look");
        return turn({ text: "Let me look", calls: [call("a", "search", { query: "x" })] });
      },
      (o) => {
        o.onText?.("The answer");
        return answer("The answer");
      },
    ]);
    await runAgent({ conv, tools: [searchTool()], onText });
    expect(texts).toEqual(["Let me", "Let me look", "", "The answer"]);
    expect(conv.turnOptions[0].onText).toBe(onText);
  });

  it("onThinking is not passed to the turn when the caller has none", async () => {
    const conv = new FakeConv([answer("x")]);
    await runAgent({ conv, tools: [] });
    expect(conv.turnOptions[0].onThinking).toBeUndefined();
  });

  it("onThinking accumulates across turns: earlier thinking and pre-call text stay in front", async () => {
    const seen: string[] = [];
    const conv = new FakeConv([
      (o) => {
        o.onThinking?.("t1a");
        o.onThinking?.("t1a t1b");
        return turn({ text: "pre1", calls: [call("a", "search", { query: "x" })] });
      },
      (o) => {
        o.onThinking?.("t2");
        return turn({ calls: [call("b", "search", { query: "y" })] });
      },
      (o) => {
        o.onThinking?.("t3");
        return answer("final");
      },
    ]);
    await runAgent({ conv, tools: [searchTool()], onThinking: (t) => seen.push(t) });
    expect(seen).toEqual([
      "t1a",
      "t1a t1b",
      // after turn 1's tool calls: thinking + pre-call text
      "t1a t1b\n\npre1",
      "t1a t1b\n\npre1\n\nt2",
      "t1a t1b\n\npre1\n\nt2",
      "t1a t1b\n\npre1\n\nt2\n\nt3",
    ]);
  });

  it("onThinking: no extra call after a tool turn with neither thinking nor text", async () => {
    const seen: string[] = [];
    const conv = new FakeConv([turn({ calls: [call("a", "search", { query: "x" })] }), answer("ok")]);
    await runAgent({ conv, tools: [searchTool()], onThinking: (t) => seen.push(t) });
    expect(seen).toEqual([]);
  });

  it("the final answer's text is not added to the thinking", async () => {
    const seen: string[] = [];
    const conv = new FakeConv([(o) => (o.onThinking?.("why"), answer("the answer"))]);
    await runAgent({ conv, tools: [], onThinking: (t) => seen.push(t) });
    expect(seen).toEqual(["why"]);
  });
});

describe("result", () => {
  it("shown collects all evidence across calls and turns in order; repeats and errors add none", async () => {
    const conv = new FakeConv([
      turn({ calls: [call("a", "read", { page: 1, n: 3 }), call("b", "search", { query: "q" }), call("c", "read", { page: 1, n: 3 }), call("d", "read", { page: 0, n: 1 })] }),
      turn({ calls: [call("e", "read", { page: 4, n: 2 })] }),
      answer("ok"),
    ]);
    const r = await runAgent({ conv, tools: [readTool(), searchTool()] });
    expect(r.shown).toEqual([lines(1, 1, 3), lines(1, 1, 5), lines(4, 1, 2)]);
  });

  it("a tool result with several shown ranges contributes all of them", async () => {
    const tool = mkTool("multi", schema({}), () => ({ content: "x", shown: [lines(1, 1, 2), lines(2, 3, 4)] }));
    const conv = new FakeConv([turn({ calls: [call("a", "multi", {})] }), answer("ok")]);
    const r = await runAgent({ conv, tools: [tool] });
    expect(r.shown).toEqual([lines(1, 1, 2), lines(2, 3, 4)]);
    expect(r.steps[0].shown).toEqual([lines(1, 1, 2), lines(2, 3, 4)]);
  });

  it("turns counts model turns, including a NO_TOOLS retry", async () => {
    const conv = new FakeConv([turn({ calls: [call("a", "search", { query: "x" })] }), answer("ok")]);
    expect((await runAgent({ conv, tools: [searchTool()] })).turns).toBe(2);
  });

  it("uses DEFAULT_BUDGET when none is given: 8 tool turns allowed, 9th call turn is withheld", async () => {
    const script: Scripted[] = [];
    for (let i = 0; i < 8; i++) script.push(turn({ calls: [call(`c${i}`, "search", { query: `q${i}` })] }));
    script.push(answer("ok"));
    const conv = new FakeConv(script);
    const r = await runAgent({ conv, tools: [searchTool()] });
    expect(r.budgetHit).toBe(true);
    expect(conv.addCalls[7].note).toBe(BUDGET_NOTE);
    expect(conv.addCalls[6].note).toBeUndefined();
    expect(conv.turnOptions[8].allowTools).toBe(false);
  });
});

describe("validateInput", () => {
  const sch = schema({
    s: { type: "string" },
    i: { type: "integer", minimum: 1, maximum: 10 },
    n: { type: "number" },
    b: { type: "boolean" },
    e: { type: "string", enum: ["x", "y"] },
  }, []);

  it("accepts a fitting object, including an empty one when nothing is required", () => {
    expect(validateInput(sch, {})).toBeNull();
    expect(validateInput(sch, { s: "a", i: 5, n: 1.5, b: false, e: "y" })).toBeNull();
    expect(validateInput(schema({}), {})).toBeNull();
  });

  it("rejects non-objects", () => {
    for (const v of [null, undefined, 1, "s", [], [{}]]) expect(validateInput(sch, v)).toBe("Arguments must be a JSON object.");
  });

  it("reports the first missing required argument", () => {
    const s = schema({ a: { type: "string" }, b: { type: "string" } });
    expect(validateInput(s, { b: "x" })).toBe('Missing argument "a".');
    expect(validateInput(s, { a: "x" })).toBe('Missing argument "b".');
  });

  it("rejects unknown arguments and lists the known ones", () => {
    expect(validateInput(sch, { zzz: 1 })).toBe('Unknown argument "zzz". Arguments: s, i, n, b, e.');
    expect(validateInput(schema({}), { a: 1 })).toBe('Unknown argument "a". Arguments: none.');
  });

  it("checks types", () => {
    expect(validateInput(sch, { s: 1 })).toBe('"s" must be a string.');
    expect(validateInput(sch, { i: "1" })).toBe('"i" must be an integer.');
    expect(validateInput(sch, { i: 2.5 })).toBe('"i" must be an integer.');
    expect(validateInput(sch, { n: "1" })).toBe('"n" must be a number.');
    expect(validateInput(sch, { n: Infinity })).toBe('"n" must be a number.');
    expect(validateInput(sch, { n: NaN })).toBe('"n" must be a number.');
    expect(validateInput(sch, { b: "true" })).toBe('"b" must be true or false.');
  });

  it("checks enum, minimum and maximum", () => {
    expect(validateInput(sch, { e: "z" })).toBe('"e" must be one of "x", "y".');
    expect(validateInput(sch, { i: 0 })).toBe('"i" must be at least 1.');
    expect(validateInput(sch, { i: 11 })).toBe('"i" must be at most 10.');
    expect(validateInput(sch, { i: 1 })).toBeNull();
    expect(validateInput(sch, { i: 10 })).toBeNull();
  });

  it("a schema without properties/required accepts only the empty object", () => {
    expect(validateInput({}, {})).toBeNull();
    expect(validateInput({}, { a: 1 })).toContain("Unknown argument");
  });
});

describe("callKey", () => {
  it("ignores key order, string case and surrounding whitespace", () => {
    expect(callKey("t", { a: "Foo", b: 1 })).toBe(callKey("t", { b: 1, a: "  foo\n" }));
  });

  it("differs by tool name, by value, and by inner whitespace", () => {
    expect(callKey("t", { a: "x" })).not.toBe(callKey("u", { a: "x" }));
    expect(callKey("t", { a: "x" })).not.toBe(callKey("t", { a: "y" }));
    expect(callKey("t", { a: "x y" })).not.toBe(callKey("t", { a: "x  y" }));
    expect(callKey("t", { a: 1 })).not.toBe(callKey("t", { a: 2 }));
  });

  it("does not conflate a number with the same-looking string", () => {
    expect(callKey("t", { a: 1 })).not.toBe(callKey("t", { a: "1" }));
  });

  it("does not conflate different key sets", () => {
    expect(callKey("t", { a: 1 })).not.toBe(callKey("t", { a: 1, b: 1 }));
    expect(callKey("t", {})).toBe(callKey("t", {}));
  });
});

