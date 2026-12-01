import { describe, expect, it } from "vitest";
import {
  BUDGET_LIMITS,
  DEFAULT_BUDGETS,
  DEFAULT_EXPLORE_INSTRUCTIONS,
  MAX_TEMPLATE_CHARS,
  TOOL_NAMES,
  applyToolSettings,
  budgetFor,
  emptyHarness,
  exploreText,
  fillTemplate,
  harnessIsDefault,
  parseHarness,
} from "../src/ai/agent/harnessConfig";
import { docTools } from "../src/ai/agent/docTools";
import { DEFAULT_BUDGET, LOCAL_BUDGET } from "../src/ai/agent/loop";
import { SentLog, toolsText } from "../src/ai/agent/transcript";
import type { AgentTool } from "../src/ai/agent/types";
import { emptyAiConfig, parseAiConfig, serializeAiConfig } from "../src/ai/config";
import { DEFAULT_ASK_SYSTEM, askPrompt } from "../src/ai/tasks";

describe("parseHarness", () => {
  it("returns the empty harness for non-objects", () => {
    for (const v of [null, undefined, 5, "x", true, [], [1]]) expect(parseHarness(v)).toEqual(emptyHarness());
  });

  it("keeps valid overrides", () => {
    const h = parseHarness({
      askSystem: "Be {language}",
      exploreInstructions: "Look at {pages}",
      tools: { search_text: { enabled: false, description: "Find stuff" } },
      budgets: { anthropic: { maxToolTurns: 3 }, openai: { maxLines: 100 } },
    });
    expect(h.askSystem).toBe("Be {language}");
    expect(h.exploreInstructions).toBe("Look at {pages}");
    expect(h.tools).toEqual({ search_text: { enabled: false, description: "Find stuff" } });
    expect(h.budgets).toEqual({ anthropic: { maxToolTurns: 3 }, openai: { maxLines: 100 } });
  });

  it("treats blank, whitespace and non-string text as null", () => {
    for (const v of ["", "   \n\t", 3, {}, null, ["a"]]) {
      const h = parseHarness({ askSystem: v, exploreInstructions: v });
      expect(h.askSystem).toBeNull();
      expect(h.exploreInstructions).toBeNull();
    }
  });

  it("cuts text over MAX_TEMPLATE_CHARS", () => {
    const h = parseHarness({ askSystem: "a".repeat(MAX_TEMPLATE_CHARS + 500), exploreInstructions: "b".repeat(MAX_TEMPLATE_CHARS) });
    expect(h.askSystem).toHaveLength(MAX_TEMPLATE_CHARS);
    expect(h.exploreInstructions).toHaveLength(MAX_TEMPLATE_CHARS);
  });

  it("drops unknown tool names and non-object tool entries", () => {
    const h = parseHarness({ tools: { bogus: { enabled: false }, outline: "x", find_label: null, read_lines: { enabled: false } } });
    expect(h.tools).toEqual({ read_lines: { enabled: false } });
    expect(parseHarness({ tools: [1] }).tools).toEqual({});
  });

  it("stores tool enabled only when false", () => {
    const h = parseHarness({ tools: { outline: { enabled: true }, search_text: { enabled: "no" }, find_label: { enabled: false } } });
    expect(h.tools).toEqual({ find_label: { enabled: false } });
  });

  it("cleans tool descriptions", () => {
    const h = parseHarness({ tools: { outline: { description: "  " }, search_text: { description: 5 }, find_label: { description: "ok" } } });
    expect(h.tools).toEqual({ find_label: { description: "ok" } });
    const long = parseHarness({ tools: { outline: { description: "x".repeat(MAX_TEMPLATE_CHARS + 1) } } });
    expect(long.tools.outline?.description).toHaveLength(MAX_TEMPLATE_CHARS);
  });

  it("keeps integer budgets within limits per adapter, drops the rest", () => {
    const L = BUDGET_LIMITS;
    const h = parseHarness({
      budgets: {
        anthropic: { maxToolTurns: L.maxToolTurns.min, maxLines: L.maxLines.max, maxCallsPerTurn: L.maxCallsPerTurn.max },
        openai: { maxToolTurns: L.maxToolTurns.max + 1, maxLines: L.maxLines.min - 1, maxCallsPerTurn: 2.5 },
      },
    });
    expect(h.budgets.anthropic).toEqual({ maxToolTurns: L.maxToolTurns.min, maxLines: L.maxLines.max, maxCallsPerTurn: L.maxCallsPerTurn.max });
    expect(h.budgets.openai).toEqual({});
  });

  it("drops wrong-typed and unknown budget fields", () => {
    const h = parseHarness({
      budgets: { anthropic: { maxToolTurns: "5", maxLines: NaN, maxCallsPerTurn: null, extra: 3 }, openai: { maxToolTurns: 4, other: 1 }, mistral: { maxToolTurns: 4 } },
    });
    expect(h.budgets.anthropic).toEqual({});
    expect(h.budgets.openai).toEqual({ maxToolTurns: 4 });
    expect(Object.keys(h.budgets).sort()).toEqual(["anthropic", "openai"]);
    expect(parseHarness({ budgets: "x" }).budgets).toEqual({ anthropic: {}, openai: {} });
  });
});

describe("harness in AiConfig", () => {
  it("round-trips a non-default harness", () => {
    const cfg = emptyAiConfig();
    cfg.harness = parseHarness({
      askSystem: "Custom {language}",
      exploreInstructions: "Explore {pages} {tools}",
      tools: { search_text: { enabled: false }, outline: { description: "Shows outline" } },
      budgets: { anthropic: { maxToolTurns: 2 }, openai: { maxLines: 50, maxCallsPerTurn: 1 } },
    });
    expect(harnessIsDefault(cfg.harness)).toBe(false);
    const back = parseAiConfig(serializeAiConfig(cfg));
    expect(back.harness).toEqual(cfg.harness);
  });

  it("parses a stored config without harness to the empty harness", () => {
    const stored = JSON.parse(serializeAiConfig(emptyAiConfig()));
    delete stored.harness;
    expect(parseAiConfig(JSON.stringify(stored)).harness).toEqual(emptyHarness());
    expect(parseAiConfig(null).harness).toEqual(emptyHarness());
  });
});

describe("harnessIsDefault / budgetFor / budgets", () => {
  it("detects the default harness", () => {
    expect(harnessIsDefault(emptyHarness())).toBe(true);
    expect(harnessIsDefault({ ...emptyHarness(), askSystem: "x" })).toBe(false);
    expect(harnessIsDefault({ ...emptyHarness(), exploreInstructions: "x" })).toBe(false);
    expect(harnessIsDefault({ ...emptyHarness(), tools: { outline: { enabled: false } } })).toBe(false);
    const a = emptyHarness();
    a.budgets.anthropic = { maxLines: 100 };
    expect(harnessIsDefault(a)).toBe(false);
    const o = emptyHarness();
    o.budgets.openai = { maxLines: 100 };
    expect(harnessIsDefault(o)).toBe(false);
  });

  it("budgetFor merges overrides over the defaults per adapter", () => {
    const h = emptyHarness();
    expect(budgetFor(h, "anthropic")).toEqual(DEFAULT_BUDGETS.anthropic);
    expect(budgetFor(h, "openai")).toEqual(DEFAULT_BUDGETS.openai);
    h.budgets.openai = { maxLines: 77 };
    expect(budgetFor(h, "openai")).toEqual({ ...DEFAULT_BUDGETS.openai, maxLines: 77 });
    expect(budgetFor(h, "anthropic")).toEqual(DEFAULT_BUDGETS.anthropic);
  });

  it("loop budgets derive from DEFAULT_BUDGETS", () => {
    expect(DEFAULT_BUDGET).toEqual(DEFAULT_BUDGETS.anthropic);
    expect(LOCAL_BUDGET).toEqual(DEFAULT_BUDGETS.openai);
  });
});

describe("tools", () => {
  const dummy = { numPages: () => 0, pageLines: async () => null, outline: async () => null };

  it("TOOL_NAMES matches the names docTools returns", () => {
    const names = docTools(dummy).map((t) => t.spec.name);
    expect([...names].sort()).toEqual([...TOOL_NAMES].sort());
  });

  it("applyToolSettings removes disabled tools and replaces descriptions without mutating", () => {
    const tools = docTools(dummy);
    const originalDescs = tools.map((t) => t.spec.description);
    const h = emptyHarness();
    h.tools = { search_text: { enabled: false }, outline: { description: "My outline" } };
    const out = applyToolSettings(tools, h);
    expect(out.map((t) => t.spec.name)).not.toContain("search_text");
    expect(out).toHaveLength(tools.length - 1);
    const o = out.find((t) => t.spec.name === "outline") as AgentTool;
    const orig = tools.find((t) => t.spec.name === "outline") as AgentTool;
    expect(o.spec.description).toBe("My outline");
    expect(o.spec.schema).toBe(orig.spec.schema);
    expect(o.run).toBe(orig.run);
    expect(tools.map((t) => t.spec.description)).toEqual(originalDescs);
    expect(orig.spec.description).not.toBe("My outline");
  });

  it("applyToolSettings with the empty harness keeps every tool", () => {
    const tools = docTools(dummy);
    expect(applyToolSettings(tools, emptyHarness())).toEqual(tools);
  });
});

describe("fillTemplate / exploreText", () => {
  it("replaces known placeholders everywhere", () => {
    expect(fillTemplate("{a} and {a} and {b}", { a: "x", b: 2 })).toBe("x and x and 2");
  });

  it("leaves unknown placeholders and JSON-like braces alone", () => {
    expect(fillTemplate('{x} {"k": {a}} {}', { a: "1" })).toBe('{x} {"k": 1} {}');
  });

  it("exploreText fills the default template", () => {
    const t = exploreText(emptyHarness(), { pages: 12, maxLines: 300, tools: ["search_text", "outline"] });
    expect(t).toContain("({pages} pages)".replace("{pages}", "12"));
    expect(t).toContain("search_text, outline.");
    expect(t).toContain("about 300 lines");
    expect(t).not.toMatch(/\{(pages|maxLines|tools)\}/);
    expect(DEFAULT_EXPLORE_INSTRUCTIONS).toContain("{tools}");
  });

  it("exploreText uses a custom template", () => {
    const h = { ...emptyHarness(), exploreInstructions: "{pages}p/{maxLines}/{tools}/{pages}" };
    expect(exploreText(h, { pages: 3, maxLines: 40, tools: ["a", "b", "c"] })).toBe("3p/40/a, b, c/3");
  });
});

describe("askPrompt system template", () => {
  const input = { quote: "Q", context: "1: c", question: "Why?", uiLanguage: "Korean" };

  it("default template gives the previous system prompt", () => {
    expect(askPrompt(input).system).toBe(
      "You help a reviewer who is reading a document (a PDF) and writing review notes.\nAnswer the reviewer's question about the quoted text and the page around it. Base the answer on the given text; say so when the text does not settle it.\nAnswer in the language of the question (the reviewer's interface language is Korean).\nBe concise. Plain text or simple Markdown; no preface.",
    );
    expect(askPrompt(input, DEFAULT_ASK_SYSTEM).system).toBe(askPrompt(input).system);
  });

  it("fills a custom template with {language} twice; user part unchanged", () => {
    const custom = askPrompt(input, "Reply in {language}. Really {language}.");
    expect(custom.system).toBe("Reply in Korean. Really Korean.");
    expect(custom.user).toBe(askPrompt(input).user);
  });
});

describe("toolsText / SentLog", () => {
  const specs = docTools({ numPages: () => 0, pageLines: async () => null, outline: async () => null }).map((t) => t.spec);

  it("lists tools between system and user", () => {
    const text = new SentLog("SYS", "USR", specs).text();
    const iSys = text.indexOf("SYS");
    const iTool = text.indexOf(`[tool ${specs[0].name}]`);
    const iUsr = text.indexOf("USR");
    expect(iSys).toBeGreaterThanOrEqual(0);
    expect(iTool).toBeGreaterThan(iSys);
    expect(iUsr).toBeGreaterThan(iTool);
    expect(text).toContain(toolsText(specs).split("\n")[0]);
  });

  it("omits the tool section when there are no tools", () => {
    expect(new SentLog("SYS", "USR").text()).toBe("SYS\n\n---\n\nUSR");
    expect(new SentLog("SYS", "USR", []).text()).not.toContain("[tool ");
  });
});
