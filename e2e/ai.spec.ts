// AI features (docs/LLM.md A.5) against mocked providers: no real provider is ever called. The OpenAI-compatible
// server (Ollama preset, http://localhost:11434/v1) and the Claude Messages API are answered by page routes with the
// same SSE shapes the real servers send; CORS preflights are answered like a server that allows this origin.
import type { Page, Route } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openFixture, runMenu } from "./c1-helpers";

const ta = (page: Page) => page.locator("textarea.notes-editor");
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };

function openAiSse(text: string): string {
  const parts = [text.slice(0, 5), text.slice(5)];
  return (
    parts.map((p) => `data: ${JSON.stringify({ model: "llama-test", choices: [{ delta: { content: p } }] })}\n\n`).join("") +
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 3 } })}\n\n` +
    "data: [DONE]\n\n"
  );
}

function claudeSse(text: string, model = "claude-opus-5-5"): string {
  const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  return [
    ev("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 21, output_tokens: 1 } } }),
    ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } }),
    ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: text.slice(0, 4) } }),
    ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: text.slice(4) } }),
    ev("content_block_stop", { index: 0 }),
    ev("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 7 } }),
    ev("message_stop", {}),
  ].join("");
}

/** Mock Ollama (OpenAI-compatible). Returns the chat request bodies received. */
async function mockOllama(page: Page, answer: string) {
  const bodies: any[] = [];
  await page.route("http://localhost:11434/v1/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (req.url().endsWith("/models")) return route.fulfill({ status: 200, headers: CORS, contentType: "application/json", body: JSON.stringify({ data: [{ id: "llama-test" }, { id: "qwen-test" }] }) });
    bodies.push(req.postDataJSON());
    return route.fulfill({ status: 200, headers: { ...CORS, "Content-Type": "text/event-stream" }, body: openAiSse(answer) });
  });
  return bodies;
}

/** Seed one provider before the app loads (skips the settings UI). */
async function seedProvider(page: Page, provider: Record<string, unknown>) {
  await page.addInitScript((p) => {
    if (!localStorage.getItem("pdf-reviewer:ai")) localStorage.setItem("pdf-reviewer:ai", JSON.stringify({ providers: [p], defaultId: p.id }));
  }, provider);
}

const menuItems = (page: Page) => page.locator(".menu [data-cmd]");

test("without a provider the AI menu only offers setup and nothing is sent anywhere", async ({ page }) => {
  const external: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    const app = u.protocol === "data:" || u.protocol === "blob:" || (u.hostname === "localhost" && u.port === "4173");
    if (!app) external.push(r.url());
  });
  await openFixture(page, "en-lineno.pdf");
  await page.locator('.menubar-item[data-menu="ai"]').click();
  await expect(menuItems(page)).toHaveCount(1);
  await expect(page.locator('.menu [data-cmd="ai.setup"]')).toBeVisible();
  await page.keyboard.press("Escape");
  expect(external).toEqual([]);
});

test("Ollama set up in Settings; Polish comment replaces only the comment, one undo restores it", async ({ page }) => {
  const bodies = await mockOllama(page, "Please state which statistical test was used.");
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "ai", "ai.setup");
  const section = page.getByTestId("set-ai");
  await expect(section).toBeVisible();
  await section.getByTestId("ai-add-ollama").click();
  await page.getByTestId("ai-f-load").click();
  await expect(page.locator("#" + (await page.getByTestId("ai-f-model").getAttribute("list")) + " option")).toHaveCount(2);
  await page.getByTestId("ai-f-model").fill("llama-test");
  await page.getByTestId("ai-f-save").click();
  await expect(section.getByText("llama-test").first()).toBeVisible();
  const settingsDlg = page.getByRole("dialog", { name: "Settings" });
  await settingsDlg.getByRole("button", { name: "Close", exact: true }).last().click();
  await expect(settingsDlg).toBeHidden();

  const original = "line 1\n```\nSome quoted text\n```\n\nwhich test??\n";
  await ta(page).fill(original);
  await ta(page).focus();
  await page.keyboard.press("Control+End");
  await runMenu(page, "ai", "ai.polish");
  const dlg = page.getByTestId("ai-polish");
  await expect(dlg.getByTestId("ai-polish-before")).toHaveText("which test??");
  // Streams into a read-only box, then becomes an editable textarea with the answer.
  await expect(dlg.locator('textarea[data-testid="ai-polish-after"]')).toHaveValue("Please state which statistical test was used.");
  await expect(dlg.getByTestId("ai-usage")).toContainText("12");
  await page.getByTestId("ai-polish-apply").click();
  await expect(ta(page)).toHaveValue("line 1\n```\nSome quoted text\n```\n\nPlease state which statistical test was used.\n");

  // The request carried the quote and the comment, with the page text as context.
  expect(bodies).toHaveLength(1);
  const user = bodies[0].messages.find((m: any) => m.role === "user").content as string;
  expect(user).toContain("<quote>\nSome quoted text\n</quote>");
  expect(user).toContain("<comment>\nwhich test??\n</comment>");
  expect(bodies[0].model).toBe("llama-test");
  expect(bodies[0].stream).toBe(true);

  await ta(page).focus();
  await page.keyboard.press("Control+Z");
  await expect(ta(page)).toHaveValue(original);
});

test("Claude: Ask about the quote streams the answer and adds it after the comment", async ({ page }) => {
  await seedProvider(page, { id: "claude1", name: "Claude", preset: "claude", adapter: "anthropic", baseUrl: "https://api.anthropic.com", model: "claude-opus-5-5", apiKey: "sk-ant-test-1234567890", rememberKey: true, maxInputChars: 400000 });
  const seen: { url: string; headers: Record<string, string>; body: any }[] = [];
  await page.route("https://api.anthropic.com/**", async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    seen.push({ url: req.url(), headers: await req.allHeaders(), body: req.postDataJSON() });
    return route.fulfill({ status: 200, headers: { ...CORS, "Content-Type": "text/event-stream" }, body: claudeSse("It means the offset is set once.") });
  });
  await openFixture(page, "en-lineno.pdf");
  await ta(page).fill("line 2\n```\nThe offset is calibrated once.\n```\n\nReally?\n");
  await ta(page).focus();
  await page.keyboard.press("Control+End");
  await runMenu(page, "ai", "ai.ask");
  const dlg = page.getByTestId("ai-ask");
  await expect(dlg.locator(".ai-quote")).toHaveText("The offset is calibrated once.");
  await dlg.getByTestId("ai-ask-explain").click();
  await page.getByTestId("ai-ask-send").click();
  await expect(dlg.getByTestId("ai-ask-answer")).toHaveText("It means the offset is set once.");
  await page.getByTestId("ai-ask-insert").click();
  await expect(ta(page)).toHaveValue("line 2\n```\nThe offset is calibrated once.\n```\n\nReally?\n\nIt means the offset is set once.\n");

  expect(seen).toHaveLength(1);
  // SDK 1.x sends the key as a bearer token (API version 2026-10-21).
  expect(seen[0].headers.authorization).toBe("Bearer sk-ant-test-1234567890");
  expect(seen[0].headers["anthropic-dangerous-direct-browser-access"]).toBe("true");
  expect(seen[0].body.model).toBe("claude-opus-5-5");
  expect(seen[0].body.fallbacks).toBe("default");
  expect(seen[0].body.output_config).toEqual({ effort: "medium" });
});

test("unreachable local server: the connection test shows the CORS / local-network setup hint", async ({ page, issues }) => {
  issues.allow.push(/Failed to load resource|ERR_FAILED|net::/);
  await page.route("http://localhost:11434/**", (r) => r.abort("failed"));
  await page.goto("./");
  await runMenu(page, "ai", "ai.setup");
  await page.getByTestId("ai-add-ollama").click();
  await page.getByTestId("ai-f-test").click();
  const hint = page.getByTestId("ai-cors-hint");
  await expect(hint).toBeVisible();
  await expect(hint).toContainText("OLLAMA_ORIGINS=http://localhost:4173");
});

const OLLAMA = { id: "ollama1", name: "Ollama", preset: "ollama", adapter: "openai", baseUrl: "http://localhost:11434/v1", model: "llama-test", apiKey: "", rememberKey: true, maxInputChars: 8000 };
const QUOTE = "the comparator offset is calibrated once";

test("Suggest review comments: quotes are checked against the page, added as quote blocks", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  await mockOllama(
    page,
    JSON.stringify({
      comments: [
        { page: 1, quote: QUOTE, comment: "Say how often it is recalibrated.", aspect: "consistency" },
        { page: 1, quote: "this sentence is nowhere in the document", comment: "Invented.", aspect: "typo" },
      ],
    }),
  );
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "ai", "ai.draft");
  const dlg = page.getByTestId("ai-draft");
  await page.getByTestId("ai-draft-run").click();
  await expect(dlg.getByTestId("ai-draft-item")).toHaveCount(1);
  await expect(dlg.getByTestId("ai-draft-dropped")).toBeVisible();
  await dlg.getByTestId("ai-draft-add").click();
  await page.keyboard.press("Escape");
  const note = await ta(page).inputValue();
  expect(note).toMatch(/^line \d+(-\d+)?\n```\n[^`]*comparator offset is calibrated once[^`]*\n```\n\nSay how often it is recalibrated\.\n$/);
});

test("Check comments against this PDF: verdict added after the comment", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  const bodies = await mockOllama(page, JSON.stringify({ results: [{ id: "p1-c0", verdict: "not_addressed", reason: "The sentence is unchanged.", evidence: QUOTE }] }));
  await openFixture(page, "en-lineno.pdf");
  await ta(page).fill(`line 3\n\`\`\`\n${QUOTE}\n\`\`\`\n\nHow often?\n`);
  await ta(page).blur();
  await runMenu(page, "ai", "ai.check");
  const dlg = page.getByTestId("ai-check");
  await page.getByTestId("ai-check-run").click();
  await expect(dlg.getByTestId("ai-check-item")).toHaveCount(1);
  await expect(dlg.getByTestId("ai-check-item")).toContainText("Not addressed");
  await dlg.getByTestId("ai-check-add").click();
  await page.keyboard.press("Escape");
  await expect(ta(page)).toHaveValue(`line 3\n\`\`\`\n${QUOTE}\n\`\`\`\n\nHow often?\n\n**Not addressed** — The sentence is unchanged.\n`);
  const user = bodies[0].messages.find((m: any) => m.role === "user").content as string;
  expect(user).toContain("How often?");
});
