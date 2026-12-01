// User-editable AI harness (docs/LLM.md A.8): the settings UI stores only changes, and Ask / Explain requests use them.
// Same fake-provider approach as ai-explore.spec.ts (helpers copied from there); no real call.
import type { Page, Route } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openFixture, runMenu } from "./c1-helpers";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const QUOTE = "the comparator offset is calibrated once";
const CLAUDE = { id: "claude1", name: "Claude", preset: "claude", adapter: "anthropic", baseUrl: "https://api.anthropic.com", model: "claude-opus-5-5", apiKey: "sk-ant-test-1234567890", rememberKey: true, maxInputChars: 400000 };
const OLLAMA = { id: "ollama1", name: "Ollama", preset: "ollama", adapter: "openai", baseUrl: "http://localhost:11434/v1", model: "llama-test", apiKey: "", rememberKey: true, maxInputChars: 8000 };

const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
const msgStart = (model: string) => ev("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 21, output_tokens: 1 } } });

function claudeToolUseSse(id: string, name: string, input: object, model = "claude-opus-5-5"): string {
  const json = JSON.stringify(input);
  return [
    msgStart(model),
    ev("content_block_start", { index: 0, content_block: { type: "tool_use", id, name, input: {} } }),
    ev("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: json.slice(0, 6) } }),
    ev("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: json.slice(6) } }),
    ev("content_block_stop", { index: 0 }),
    ev("message_delta", { delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 9 } }),
    ev("message_stop", {}),
  ].join("");
}

function claudeTextSse(text: string, model = "claude-opus-5-5"): string {
  return [
    msgStart(model),
    ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } }),
    ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: text.slice(0, 10) } }),
    ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: text.slice(10) } }),
    ev("content_block_stop", { index: 0 }),
    ev("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 7 } }),
    ev("message_stop", {}),
  ].join("");
}

function openAiSse(text: string): string {
  return (
    [{ content: text.slice(0, 5) }, { content: text.slice(5) }].map((p) => `data: ${JSON.stringify({ model: "llama-test", choices: [{ delta: p }] })}\n\n`).join("") +
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 3 } })}\n\n` +
    "data: [DONE]\n\n"
  );
}

async function seedProvider(page: Page, provider: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  await page.context().addInitScript(
    ([p, x]) => {
      if (!localStorage.getItem("pdf-reviewer:ai")) localStorage.setItem("pdf-reviewer:ai", JSON.stringify({ providers: [p], defaultId: (p as any).id, ...(x as object) }));
    },
    [provider, extra] as const,
  );
}

/** Select text-layer characters on page 1 covering `sentence` (whitespace-insensitive). */
async function selectInPdf(page: Page, sentence: string) {
  const ok = await page.evaluate((target) => {
    const want = target.replace(/\s+/g, "");
    const layer = document.querySelector('.page[data-page-number="1"] .textLayer');
    if (!layer) return false;
    const map: { node: Text; offset: number }[] = [];
    for (const sp of layer.querySelectorAll<HTMLElement>("[data-pr-item]")) {
      const walker = document.createTreeWalker(sp, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
        for (let i = 0; i < n.data.length; i++) if (!/\s/.test(n.data[i])) map.push({ node: n, offset: i });
      }
    }
    const flat = map.map((m) => m.node.data[m.offset]).join("");
    const at = flat.indexOf(want);
    if (at < 0) return false;
    const a = map[at];
    const b = map[at + want.length - 1];
    const r = document.createRange();
    r.setStart(a.node, a.offset);
    r.setEnd(b.node, b.offset + 1);
    const sel = getSelection()!;
    sel.removeAllRanges();
    sel.addRange(r);
    return true;
  }, sentence);
  expect(ok).toBe(true);
}

/** Select the quote in the PDF and queue "Explain" from the quick-access menu (no dialog). */
async function explainQuote(page: Page) {
  await selectInPdf(page, QUOTE);
  await page.getByTestId("ai-quick-pdf-btn").click();
  await page.locator('[data-testid="ai-quick-item"][data-action="explain"]').click();
  await expect(page.getByRole("dialog")).toHaveCount(0); // preset questions are queued right away
}

const QUICK = { quickAccess: { contextMenu: false, selection: true } };
const cardOf = (page: Page) => page.locator('[data-testid="ai-job"][data-kind="ask"]');

/** Open the AI dock and expand the ask card. */
async function openCard(page: Page) {
  const dock = page.getByTestId("ai-dock");
  if ((await dock.getAttribute("data-state")) !== "open") await page.getByTestId("ai-dock-toggle").click();
  const card = cardOf(page);
  await expect(card).toHaveAttribute("data-status", "done", { timeout: 30_000 });
  const toggle = card.locator(".aip-card__toggle");
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  return card;
}

const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:ai") ?? "{}"));
const harnessOf = async (page: Page) => (await stored(page)).harness ?? {};

test("settings: edit instructions, tools and budgets; stored as differences; reset", async ({ page }) => {
  await seedProvider(page, OLLAMA, { explore: true });
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "ai", "ai.settings");
  await page.getByTestId("ai-harness").locator("> summary").click();
  const ask = page.getByTestId("ai-harness-ask");
  await expect(ask).toBeVisible();
  const def = await ask.inputValue();
  expect(def).toContain("{language}");
  const harness = page.getByTestId("ai-harness");
  await expect(page.getByTestId("ai-harness-ask-reset")).toHaveCount(0);

  // Ask text: fill + blur is stored; Changed / Reset appear; Reset restores the default and null.
  await ask.fill("MARK-ASK reply in {language}.");
  await ask.blur();
  await expect.poll(async () => (await harnessOf(page)).askSystem).toBe("MARK-ASK reply in {language}.");
  await expect(page.getByTestId("ai-harness-ask-reset")).toBeVisible();
  await expect(harness.locator(".ai-hn__changed").first()).toBeVisible();
  await page.getByTestId("ai-harness-ask-reset").click();
  await expect.poll(async () => (await harnessOf(page)).askSystem ?? null).toBeNull();
  await expect(ask).toHaveValue(def);
  await expect(page.getByTestId("ai-harness-ask-reset")).toHaveCount(0);

  // Edit again, plus a tool description, a disabled tool and budgets.
  await ask.fill("MARK-ASK reply in {language}.");
  await ask.blur();
  const desc = page.getByTestId("ai-harness-tool-desc-search_text");
  await desc.fill("Custom search description");
  await desc.blur();
  await expect.poll(async () => (await harnessOf(page)).tools?.search_text).toEqual({ description: "Custom search description" });
  await expect(page.getByTestId("ai-harness-tool-reset-search_text")).toBeVisible();
  const sw = page.getByTestId("ai-harness-tool-find_label");
  await expect(sw).toBeChecked();
  await sw.uncheck();
  await expect.poll(async () => (await harnessOf(page)).tools?.find_label).toEqual({ enabled: false });

  const turns = page.getByTestId("ai-harness-budget-anthropic-maxToolTurns");
  await turns.fill("3");
  await turns.blur(); // onChange is the native change event (commit on blur / Enter)
  await expect.poll(async () => (await harnessOf(page)).budgets?.anthropic?.maxToolTurns).toBe(3);
  await turns.fill("99");
  await turns.blur();
  await expect.poll(async () => (await harnessOf(page)).budgets?.anthropic?.maxToolTurns).toBe(20);
  await turns.fill("3");
  await turns.blur();
  await expect(page.getByTestId("ai-harness-budgets-reset")).toBeVisible();

  // Preview shows the edited Ask text and omits the disabled tool.
  await page.getByTestId("ai-harness-preview").locator("> summary").click();
  const preview = page.getByTestId("ai-harness-preview").locator("pre");
  await expect(preview).toContainText("MARK-ASK reply in English.");
  await expect(preview).toContainText("search_text");
  await expect(preview).toContainText("Custom search description");
  await expect(preview).not.toContainText("[tool find_label]"); // other tools' texts may still mention it
  await expect(preview).toContainText("[tool read_lines]");

  // Reset all.
  const resetAll = page.getByTestId("ai-harness-reset-all");
  await expect(resetAll).toBeEnabled();
  await resetAll.click();
  await expect(resetAll).toBeDisabled();
  const h = await harnessOf(page);
  expect(h.askSystem ?? null).toBeNull();
  expect(h.exploreInstructions ?? null).toBeNull();
  expect(Object.keys(h.tools ?? {})).toHaveLength(0);
  expect(Object.keys(h.budgets?.anthropic ?? {})).toHaveLength(0);
  expect(Object.keys(h.budgets?.openai ?? {})).toHaveLength(0);
  await expect(ask).toHaveValue(def);
  await expect(page.getByTestId("ai-harness-tool-find_label")).toBeChecked();
});

test("Claude + explore: requests use the custom instructions, tools and budget", async ({ page }) => {
  const harness = {
    askSystem: "MARK-ASK answer in {language}.",
    exploreInstructions: "MARK-EXPLORE tools: {tools}.",
    tools: { find_label: { enabled: false }, search_text: { description: "Custom search description" } },
    budgets: { anthropic: { maxToolTurns: 1 }, openai: {} },
  };
  await seedProvider(page, CLAUDE, { ...QUICK, explore: true, harness });
  const bodies: any[] = [];
  await page.route("https://api.anthropic.com/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    bodies.push(req.postDataJSON());
    const sse = { ...CORS, "Content-Type": "text/event-stream" };
    if (bodies.length === 1) return route.fulfill({ status: 200, headers: sse, body: claudeToolUseSse("toolu_s1", "search_text", { query: "Gamma target" }) });
    return route.fulfill({ status: 200, headers: sse, body: claudeTextSse("Fixed at start-up.") });
  });
  await openFixture(page, "en-lineno.pdf");
  await page.getByTestId("ai-dock-toggle").click();
  await explainQuote(page);
  const card = await openCard(page);

  expect(bodies).toHaveLength(2);
  const sys = (b: any) => (typeof b.system === "string" ? b.system : JSON.stringify(b.system));
  for (const b of bodies) {
    const s = sys(b);
    expect(s).toContain("MARK-ASK answer in English.");
    expect(s).toContain("MARK-EXPLORE tools: search_text, read_lines, outline.");
    expect(s).not.toContain("{language}");
    expect(s).not.toContain("{tools}");
    expect(b.tools.map((t: any) => t.name).sort()).toEqual(["outline", "read_lines", "search_text"]);
    expect(b.tools.find((t: any) => t.name === "search_text").description).toBe("Custom search description");
  }
  expect(bodies[0].tool_choice).toEqual({ type: "auto" });
  expect(bodies[1].tool_choice).toEqual({ type: "none" });
  const last = bodies[1].messages[bodies[1].messages.length - 1];
  expect(last.role).toBe("user");
  expect(JSON.stringify(last.content)).toContain("reading budget");
  await expect(card.getByTestId("ai-ask-budget")).toBeVisible();
});

test("explore off with custom Ask instructions: single request, custom system, no tools", async ({ page }) => {
  await seedProvider(page, CLAUDE, { ...QUICK, harness: { askSystem: "MARK-ASK-ONLY in {language}." } });
  const bodies: any[] = [];
  await page.route("https://api.anthropic.com/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    bodies.push(req.postDataJSON());
    return route.fulfill({ status: 200, headers: { ...CORS, "Content-Type": "text/event-stream" }, body: claudeTextSse("It is calibrated once.") });
  });
  await openFixture(page, "en-lineno.pdf");
  await page.getByTestId("ai-dock-toggle").click();
  await explainQuote(page);
  await openCard(page);
  expect(bodies).toHaveLength(1);
  const s = typeof bodies[0].system === "string" ? bodies[0].system : JSON.stringify(bodies[0].system);
  expect(s).toContain("MARK-ASK-ONLY in English.");
  expect(s).not.toContain("{language}");
  expect(bodies[0].tools).toBeUndefined();
  expect(bodies[0].tool_choice).toBeUndefined();
});
