// AI document exploration (docs/LLM.md A.7) against mocked providers: with the switch on, Ask / Explain runs a tool
// loop (search_text / read_lines / ...) and the card shows the steps and the verified / unverified citations.
// Same fake-provider approach as ai.spec.ts (page routes answering with the providers' SSE shapes); no real call.
import type { Page, Route } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openFixture, pdfPageInput, runMenu } from "./c1-helpers";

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

test("explore switch: off by default; turning it on is stored as explore: true", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "ai", "ai.settings");
  const sw = page.getByTestId("ai-explore");
  await expect(sw).not.toBeChecked();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:ai") ?? "{}").explore ?? false)).toBe(false);
  await sw.check();
  await expect(sw).toBeChecked();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:ai") ?? "{}").explore)).toBe(true);
  await sw.uncheck();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:ai") ?? "{}").explore)).toBe(false);
});

test("Claude: Explain runs a tool loop; the card lists the steps and marks seen / unseen citations", async ({ page }) => {
  await seedProvider(page, CLAUDE, { ...QUICK, explore: true });
  const bodies: any[] = [];
  await page.route("https://api.anthropic.com/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const body = req.postDataJSON();
    bodies.push(body);
    const sse = { ...CORS, "Content-Type": "text/event-stream" };
    if (bodies.length === 1) return route.fulfill({ status: 200, headers: sse, body: claudeToolUseSse("toolu_search_1", "search_text", { query: "Gamma target" }) });
    // The model cites a line the search result showed (page 2) and one it never saw (page 3, line 1).
    const shown = /p\.2 L(\d+)/.exec(JSON.stringify(body.messages));
    const line = shown ? shown[1] : "1";
    return route.fulfill({ status: 200, headers: sse, body: claudeTextSse(`The offset is fixed at start-up, see [p.2 L${line}], and later [p.3 L1].`) });
  });
  await openFixture(page, "en-lineno.pdf");
  await page.getByTestId("ai-dock-toggle").click();
  await explainQuote(page);
  const card = await openCard(page);

  expect(bodies).toHaveLength(2);
  // Request 1: tools declared strictly, auto tool choice.
  expect(bodies[0].tools.map((t: any) => t.name).sort()).toEqual(["find_label", "outline", "read_lines", "search_text"]);
  for (const t of bodies[0].tools) expect(t.strict).toBe(true);
  expect(bodies[0].tool_choice).toEqual({ type: "auto" });
  // Request 2: the assistant turn is echoed and the tool_result answers its id.
  const msgs = bodies[1].messages;
  expect(msgs).toHaveLength(3);
  expect(msgs[1].role).toBe("assistant");
  const echoed = msgs[1].content.find((b: any) => b.type === "tool_use");
  expect(echoed).toMatchObject({ id: "toolu_search_1", name: "search_text", input: { query: "Gamma target" } });
  expect(msgs[2].role).toBe("user");
  const result = msgs[2].content.find((b: any) => b.type === "tool_result");
  expect(result.tool_use_id).toBe("toolu_search_1");
  expect(String(result.content)).toMatch(/p\.2 L\d+: .*Gamma target/);
  expect(bodies[1].tools).toEqual(bodies[0].tools);
  expect(bodies[1].tool_choice).toEqual({ type: "auto" });

  // Card: steps, answer with one verified and one unverified citation.
  const steps = card.getByTestId("ai-ask-steps");
  await expect(steps).toBeVisible();
  await expect(steps).toContainText("Searched “Gamma target”");
  const cites = card.getByTestId("ai-cite");
  await expect(cites).toHaveCount(2);
  await expect(cites.nth(0)).toHaveAttribute("data-verified", "true");
  await expect(cites.nth(1)).toHaveAttribute("data-verified", "false");
  await expect(card.getByTestId("ai-ask-unverified")).toContainText("1");
  await expect(card.getByTestId("ai-ask-budget")).toHaveCount(0);

  // A verified citation goes to its page.
  await expect(pdfPageInput(page)).toHaveValue("1");
  await cites.nth(0).click();
  await expect(pdfPageInput(page)).toHaveValue("2");
});

test("OpenAI-compatible: a server that rejects tools gets a retry without them and the card says so", async ({ page, issues }) => {
  issues.allow.push(/Failed to load resource|status of 4|ERR_|net::/);
  await seedProvider(page, OLLAMA, { ...QUICK, explore: true });
  const bodies: any[] = [];
  await page.route("http://localhost:11434/v1/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (req.url().endsWith("/models")) return route.fulfill({ status: 200, headers: CORS, contentType: "application/json", body: JSON.stringify({ data: [{ id: "llama-test" }] }) });
    const body = req.postDataJSON();
    bodies.push(body);
    if (body.tools) return route.fulfill({ status: 400, headers: { ...CORS, "Content-Type": "application/json" }, body: JSON.stringify({ error: { message: "this model does not support tools" } }) });
    return route.fulfill({ status: 200, headers: { ...CORS, "Content-Type": "text/event-stream" }, body: openAiSse("It is calibrated at power-up only.") });
  });
  await openFixture(page, "en-lineno.pdf");
  await page.getByTestId("ai-dock-toggle").click();
  await explainQuote(page);
  const card = await openCard(page);
  expect(bodies).toHaveLength(2);
  expect(bodies[0].tools.length).toBeGreaterThan(0);
  expect(bodies[0].tool_choice).toBe("auto");
  expect(bodies[1].tools).toBeUndefined();
  await expect(card.getByTestId("ai-ask-explore-fallback")).toBeVisible();
  await expect(card.getByTestId("ai-ask-answer")).toHaveText("It is calibrated at power-up only.");
  await expect(card.getByTestId("ai-ask-steps")).toHaveCount(0);
});

test("explore off: the request has no tools and the card has no steps", async ({ page }) => {
  await seedProvider(page, CLAUDE, QUICK);
  const bodies: any[] = [];
  await page.route("https://api.anthropic.com/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    bodies.push(req.postDataJSON());
    return route.fulfill({ status: 200, headers: { ...CORS, "Content-Type": "text/event-stream" }, body: claudeTextSse("It is calibrated once at power-up.") });
  });
  await openFixture(page, "en-lineno.pdf");
  await page.getByTestId("ai-dock-toggle").click();
  await explainQuote(page);
  const card = await openCard(page);
  expect(bodies).toHaveLength(1);
  expect(bodies[0].tools).toBeUndefined();
  expect(bodies[0].tool_choice).toBeUndefined();
  await expect(card.getByTestId("ai-ask-answer")).toHaveText("It is calibrated once at power-up.");
  await expect(card.getByTestId("ai-ask-steps")).toHaveCount(0);
  await expect(card.getByTestId("ai-cite")).toHaveCount(0);
});

test("Ask dialog mentions that the AI may read other parts only when exploring is on", async ({ page }) => {
  await seedProvider(page, OLLAMA, { explore: true });
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "ai", "ai.ask");
  await expect(page.getByTestId("ai-ask-explore-note")).toBeVisible();
});
