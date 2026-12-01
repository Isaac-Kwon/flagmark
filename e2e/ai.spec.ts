// AI features (docs/LLM.md A.5) against mocked providers: no real provider is ever called. The OpenAI-compatible
// server (Ollama preset, http://localhost:11434/v1) and the Claude Messages API are answered by page routes with the
// same SSE shapes the real servers send; CORS preflights are answered like a server that allows this origin.
import type { Page, Route } from "@playwright/test";
import { test, expect } from "./fixtures";
import { notesPageLabel, openFixture, openSettingsDialog, pdfPageInput, runMenu } from "./c1-helpers";

const ta = (page: Page) => page.locator("textarea.notes-editor");
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };

type Delta = { content?: string; reasoning_content?: string };

function openAiSse(text: string, deltas?: Delta[]): string {
  const parts: Delta[] = deltas ?? [{ content: text.slice(0, 5) }, { content: text.slice(5) }];
  return (
    parts.map((p) => `data: ${JSON.stringify({ model: "llama-test", choices: [{ delta: p }] })}\n\n`).join("") +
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
async function mockOllama(page: Page, answer: string, deltas?: Delta[]) {
  const bodies: any[] = [];
  await page.route("http://localhost:11434/v1/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (req.url().endsWith("/models")) return route.fulfill({ status: 200, headers: CORS, contentType: "application/json", body: JSON.stringify({ data: [{ id: "llama-test" }, { id: "qwen-test" }] }) });
    bodies.push(req.postDataJSON());
    return route.fulfill({ status: 200, headers: { ...CORS, "Content-Type": "text/event-stream" }, body: openAiSse(answer, deltas) });
  });
  return bodies;
}

/** Seed one provider before the app loads (skips the settings UI). */
async function seedProvider(page: Page, provider: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  // On the context so a popped-out AI panel window sees the same settings.
  await page.context().addInitScript(
    ([p, x]) => {
      if (!localStorage.getItem("pdf-reviewer:ai")) localStorage.setItem("pdf-reviewer:ai", JSON.stringify({ providers: [p], defaultId: (p as any).id, ...(x as object) }));
    },
    [provider, extra] as const,
  );
}

const menuItems = (page: Page) => page.locator(".menu [data-cmd]");
const job = (page: Page, kind?: string) => page.locator(kind ? `[data-testid="ai-job"][data-kind="${kind}"]` : '[data-testid="ai-job"]');

/** Result-strip rows (finished results that are not seen yet) shown under the notes while the dock is collapsed. */
const strip = (page: Page, kind?: string) => page.locator(kind ? `[data-testid="ai-strip-row"][data-kind="${kind}"]` : '[data-testid="ai-strip-row"]');
/** Open a job's card from its strip row (details button) and return the card. */
async function openCardFromStrip(page: Page, kind: string) {
  await strip(page, kind).getByTestId("ai-strip-details").click();
  await expect(page.getByTestId("ai-dock")).toHaveAttribute("data-state", "open");
  const card = job(page, kind);
  await expect(card.locator(".aip-card__toggle")).toHaveAttribute("aria-expanded", "true");
  return card;
}

const OLLAMA = { id: "ollama1", name: "Ollama", preset: "ollama", adapter: "openai", baseUrl: "http://localhost:11434/v1", model: "llama-test", apiKey: "", rememberKey: true, maxInputChars: 8000 };
const QUOTE = "the comparator offset is calibrated once";
const NOTE = "line 1\n```\nSome quoted text\n```\n\nwhich test??\n";

/** Fill the notes with a quote + comment and put the caret in the comment. */
async function writeComment(page: Page, note = NOTE) {
  await ta(page).fill(note);
  await ta(page).focus();
  await page.keyboard.press("Control+End");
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
  await expect(page.getByTestId("ai-dock")).toHaveCount(0);
  expect(external).toEqual([]);
});

test("Ollama set up in the AI settings modal (AI menu); the menu then lists the AI commands", async ({ page }) => {
  await mockOllama(page, "unused");
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "ai", "ai.setup");
  const dlg = page.getByTestId("ai-settings-dialog");
  await expect(dlg).toBeVisible();
  await dlg.getByTestId("ai-add-ollama").click();
  await page.getByTestId("ai-f-load").click();
  await expect(page.locator("#" + (await page.getByTestId("ai-f-model").getAttribute("list")) + " option")).toHaveCount(2);
  await page.getByTestId("ai-f-model").fill("llama-test");
  await page.getByTestId("ai-f-save").click();
  await expect(dlg.getByText("llama-test").first()).toBeVisible();
  // Quick access is off by default and can be switched on once a usable AI exists.
  await expect(dlg.getByTestId("ai-quick-context")).not.toBeChecked();
  await expect(dlg.getByTestId("ai-quick-context")).toBeEnabled();
  await dlg.getByTestId("ai-quick-context").check();
  await expect(dlg.getByTestId("ai-quick-context")).toBeChecked();
  await page.getByTestId("ai-settings-close").click();
  await expect(dlg).toBeHidden();

  await page.locator('.menubar-item[data-menu="ai"]').click();
  for (const id of ["ai.polish", "ai.ask", "ai.check", "ai.draft", "ai.panel", "ai.panelWindow", "ai.settings"]) await expect(page.locator(`.menu [data-cmd="${id}"]`)).toBeVisible();
  await expect(page.locator('.menu [data-cmd="ai.setup"]')).toHaveCount(0);
  await expect(page.locator('.menu [data-cmd="ai.panel"]')).toContainText("Show AI panel");
  await expect(page.locator('.menu [data-cmd="ai.panelWindow"]')).toContainText("Open AI panel in a separate window");
  await page.keyboard.press("Escape");
});

test("AI settings open from Settings > AI as a modal above Settings", async ({ page }) => {
  await mockOllama(page, "unused");
  await openFixture(page, "en-lineno.pdf");
  await openSettingsDialog(page);
  const settingsDlg = page.getByRole("dialog", { name: "Settings" });
  await expect(page.getByTestId("set-ai-state")).toHaveText("Not set up");
  await page.getByTestId("set-ai-open").click();
  const dlg = page.getByTestId("ai-settings-dialog");
  await expect(dlg).toBeVisible();
  await dlg.getByTestId("ai-add-ollama").click();
  await page.getByTestId("ai-f-model").fill("llama-test");
  await page.getByTestId("ai-f-save").click();
  await expect(page.getByTestId("ai-item-" + (await dlg.locator('[data-testid^="ai-item-"]').first().getAttribute("data-testid"))!.slice(8))).toBeVisible();
  await page.getByTestId("ai-settings-close").click();
  await expect(dlg).toBeHidden();
  // Settings is still open underneath and now reports the AI.
  await expect(settingsDlg).toBeVisible();
  await expect(page.getByTestId("set-ai-state")).toContainText("1 providers");
});

test("Polish queues a job; the result strip applies the suggestion to the comment in one undo step", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  const bodies = await mockOllama(page, "Please state which statistical test was used.");
  await openFixture(page, "en-lineno.pdf");
  await writeComment(page);
  await runMenu(page, "ai", "ai.polish");
  const row = strip(page, "polish");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("which test??");
  await expect(row).toContainText("Please state which statistical test was used.");
  await row.getByTestId("ai-sum-apply").click();
  await expect(ta(page)).toHaveValue("line 1\n```\nSome quoted text\n```\n\nPlease state which statistical test was used.\n");
  // Applied: the row goes away.
  await expect(strip(page)).toHaveCount(0);

  expect(bodies).toHaveLength(1);
  const user = bodies[0].messages.find((m: any) => m.role === "user").content as string;
  expect(user).toContain("<quote>\nSome quoted text\n</quote>");
  expect(user).toContain("<comment>\nwhich test??\n</comment>");
  expect(bodies[0].model).toBe("llama-test");
  expect(bodies[0].stream).toBe(true);

  await ta(page).focus();
  await page.keyboard.press("Control+Z");
  await expect(ta(page)).toHaveValue(NOTE);
});

test("Polish: the full card shows the request and applies an edited suggestion", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  await mockOllama(page, "Please state which statistical test was used.");
  await openFixture(page, "en-lineno.pdf");
  await writeComment(page);
  await runMenu(page, "ai", "ai.polish");
  await expect(strip(page, "polish")).toHaveCount(1);
  const card = await openCardFromStrip(page, "polish");
  await expect(card.getByTestId("ai-polish-before")).toHaveText("which test??");
  await expect(card).toHaveAttribute("data-status", "done");
  await expect(card.getByTestId("ai-job-sent")).toBeAttached();
  const after = card.locator('textarea[data-testid="ai-polish-after"]');
  await expect(after).toHaveValue("Please state which statistical test was used.");
  await after.fill("Which statistical test was used?");
  await card.getByTestId("ai-polish-apply").click();
  await expect(ta(page)).toHaveValue("line 1\n```\nSome quoted text\n```\n\nWhich statistical test was used?\n");
  await expect(card.getByTestId("ai-polish-apply")).toBeDisabled();
});

test("queuing a job leaves the dock collapsed and the new card collapsed", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  await mockOllama(page, "Which statistical test was used?");
  await openFixture(page, "en-lineno.pdf");
  await writeComment(page);
  await runMenu(page, "ai", "ai.polish");
  await expect(strip(page, "polish")).toHaveCount(1);
  const dock = page.getByTestId("ai-dock");
  await expect(dock).toHaveAttribute("data-state", "closed");
  await expect(page.getByTestId("ai-job")).toHaveCount(0);
  await page.getByTestId("ai-dock-toggle").click();
  await expect(dock).toHaveAttribute("data-state", "open");
  const card = job(page, "polish");
  await expect(card).toHaveCount(1);
  await expect(card.locator(".aip-card__toggle")).toHaveAttribute("aria-expanded", "false");
  await expect(card.locator('textarea[data-testid="ai-polish-after"]')).toBeHidden();
});

test("result strip: clicking the preview goes to the comment's page with the caret at the comment", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  await mockOllama(page, "Which statistical test was used?");
  await openFixture(page, "en-lineno.pdf");
  await writeComment(page);
  await runMenu(page, "ai", "ai.polish");
  await expect(strip(page, "polish")).toHaveCount(1);
  const label = (await notesPageLabel(page).innerText()).trim();
  // Leave page 1 for another page: the notes editor shows that page's (empty) notes.
  await pdfPageInput(page).fill("2");
  await pdfPageInput(page).press("Enter");
  await expect(notesPageLabel(page)).not.toHaveText(label);
  await expect(ta(page)).not.toHaveValue(NOTE);
  await strip(page, "polish").getByTestId("ai-strip-reveal").click();
  await expect(notesPageLabel(page)).toHaveText(label);
  await expect(ta(page)).toHaveValue(NOTE);
  await expect(ta(page)).toBeFocused();
  expect(await ta(page).evaluate((e: HTMLTextAreaElement) => e.selectionStart)).toBe(NOTE.indexOf("which test??"));
  // Revealing does not apply anything, and the row stays.
  await expect(strip(page, "polish")).toHaveCount(1);
});

test("result strip: dismissing removes the row but the job stays in the panel", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  await mockOllama(page, "Which statistical test was used?");
  await openFixture(page, "en-lineno.pdf");
  await writeComment(page);
  await runMenu(page, "ai", "ai.polish");
  await expect(strip(page, "polish")).toHaveCount(1);
  await strip(page, "polish").getByTestId("ai-strip-dismiss").click();
  await expect(strip(page)).toHaveCount(0);
  await expect(ta(page)).toHaveValue(NOTE);
  await page.getByTestId("ai-dock-toggle").click();
  await expect(page.getByTestId("ai-dock")).toHaveAttribute("data-state", "open");
  await expect(job(page, "polish")).toHaveCount(1);
  await expect(job(page, "polish")).toHaveAttribute("data-status", "done");
});

test("a failed job shows a row with Try again", async ({ page, issues }) => {
  issues.allow.push(/Failed to load resource|status of 5|ERR_|net::/);
  await seedProvider(page, OLLAMA);
  await page.route("http://localhost:11434/**", (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    return route.fulfill({ status: 500, headers: { ...CORS, "Content-Type": "application/json" }, body: JSON.stringify({ error: { message: "model crashed" } }) });
  });
  await openFixture(page, "en-lineno.pdf");
  await writeComment(page);
  await runMenu(page, "ai", "ai.polish");
  const row = strip(page, "polish");
  await expect(row).toHaveCount(1, { timeout: 30_000 });
  await expect(row).toHaveClass(/is-failed/);
  const retry = row.getByTestId("ai-sum-retry");
  await expect(retry).toHaveText("Try again");
  // The provider recovers; Try again re-queues and the row becomes a normal result.
  await mockOllama(page, "Which statistical test was used?");
  await retry.click();
  await expect(strip(page, "polish").getByTestId("ai-sum-apply")).toBeVisible({ timeout: 30_000 });
  await expect(strip(page, "polish")).not.toHaveClass(/is-failed/);
});

test("collapsed card head in the open dock shows the summary and primary action; applying from there works", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  await mockOllama(page, "Please state which statistical test was used.");
  await openFixture(page, "en-lineno.pdf");
  await writeComment(page);
  await page.getByTestId("ai-dock-toggle").click();
  await runMenu(page, "ai", "ai.polish");
  const card = job(page, "polish");
  await expect(card).toHaveAttribute("data-status", "done");
  await expect(card.locator(".aip-card__toggle")).toHaveAttribute("aria-expanded", "false");
  await expect(card.locator(".aip-card__sub")).toContainText("which test??");
  await expect(card.locator(".aip-card__sub")).toContainText("Please state which statistical test was used.");
  // The strip is for the collapsed dock only.
  await expect(strip(page)).toHaveCount(0);
  await card.getByTestId("ai-sum-apply").click();
  await expect(ta(page)).toHaveValue("line 1\n```\nSome quoted text\n```\n\nPlease state which statistical test was used.\n");
  await expect(card.getByTestId("ai-sum-apply")).toHaveCount(0);
});

test("Polish with the keyboard shortcut (Alt+P) queues a job without any dialog", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  await mockOllama(page, "Which statistical test was used?");
  await openFixture(page, "en-lineno.pdf");
  await writeComment(page);
  await page.keyboard.press("Alt+P");
  await expect(strip(page, "polish")).toContainText("Which statistical test was used?");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Claude: Ask is composed in a dialog; the streamed answer lands in the panel and is added after the comment (strip one-click Add)", async ({ page }) => {
  await seedProvider(page, { id: "claude1", name: "Claude", preset: "claude", adapter: "anthropic", baseUrl: "https://api.anthropic.com", model: "claude-opus-5-5", apiKey: "sk-ant-test-1234567890", rememberKey: true, maxInputChars: 400000 });
  const seen: { url: string; headers: Record<string, string>; body: any }[] = [];
  await page.route("https://api.anthropic.com/**", async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    seen.push({ url: req.url(), headers: await req.allHeaders(), body: req.postDataJSON() });
    return route.fulfill({ status: 200, headers: { ...CORS, "Content-Type": "text/event-stream" }, body: claudeSse("It means the offset is set once.") });
  });
  await openFixture(page, "en-lineno.pdf");
  await writeComment(page, "line 2\n```\nThe offset is calibrated once.\n```\n\nReally?\n");
  await runMenu(page, "ai", "ai.ask");
  const dlg = page.getByTestId("ai-ask");
  await expect(dlg.locator(".ai-quote")).toHaveText("The offset is calibrated once.");
  await dlg.getByTestId("ai-ask-explain").click();
  await expect(dlg.getByTestId("ai-ask-question")).not.toHaveValue("");
  await page.getByTestId("ai-ask-send").click();
  // The compose dialog closes; the answer is in the panel.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const row = strip(page, "ask");
  await expect(row).toContainText("It means the offset is set once.");
  // The full answer is in the card.
  const card = await openCardFromStrip(page, "ask");
  await expect(card.getByTestId("ai-ask-answer")).toHaveText("It means the offset is set once.");
  await card.getByTestId("ai-ask-insert").click();
  await expect(ta(page)).toHaveValue("line 2\n```\nThe offset is calibrated once.\n```\n\nReally?\n\nIt means the offset is set once.\n");
  await expect(card.getByTestId("ai-ask-insert")).toBeDisabled();

  expect(seen).toHaveLength(1);
  // SDK 1.x sends the key as a bearer token (API version 2026-10-21).
  expect(seen[0].headers.authorization).toBe("Bearer sk-ant-test-1234567890");
  expect(seen[0].headers["anthropic-dangerous-direct-browser-access"]).toBe("true");
  expect(seen[0].body.model).toBe("claude-opus-5-5");
  expect(seen[0].body.fallbacks).toBe("default");
  expect(seen[0].body.output_config).toEqual({ effort: "medium" });
});

test("Ask: the result strip adds the answer to the note with one click", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  await mockOllama(page, "It means the offset is set once.");
  await openFixture(page, "en-lineno.pdf");
  await writeComment(page, "line 2\n```\nThe offset is calibrated once.\n```\n\nReally?\n");
  await runMenu(page, "ai", "ai.ask");
  await page.getByTestId("ai-ask-question").fill("What does this mean?");
  await page.getByTestId("ai-ask-send").click();
  const row = strip(page, "ask");
  await expect(row.getByTestId("ai-sum-insert")).toBeVisible();
  await row.getByTestId("ai-sum-insert").click();
  await expect(ta(page)).toHaveValue("line 2\n```\nThe offset is calibrated once.\n```\n\nReally?\n\nIt means the offset is set once.\n");
  await expect(strip(page)).toHaveCount(0);
});

test("Translate: the comment's Markdown is translated between the chosen languages and replaces the text; the languages are remembered", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  const bodies = await mockOllama(page, "Which **statistical** test was used?");
  await openFixture(page, "en-lineno.pdf");
  await writeComment(page, "line 2\n```\nThe offset is calibrated once.\n```\n\n어떤 **통계** 검정을 썼나요?\n");
  await runMenu(page, "ai", "ai.translate");
  const dlg = page.getByTestId("ai-translate");
  // The comment text (Markdown) is the default; the quote can be chosen instead.
  await expect(dlg.getByTestId("ai-tr-what-note")).toBeChecked();
  await expect(dlg.getByTestId("ai-tr-what-quote")).not.toBeChecked();
  await expect(dlg.getByTestId("ai-tr-source")).toHaveText("어떤 **통계** 검정을 썼나요?");
  await dlg.getByTestId("ai-tr-from").selectOption("ko");
  await dlg.getByTestId("ai-tr-to").selectOption("en");
  await page.getByTestId("ai-tr-run").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const row = strip(page, "translate");
  await expect(row).toContainText("한국어 → English");
  await row.getByTestId("ai-sum-apply").click();
  await expect(ta(page)).toHaveValue("line 2\n```\nThe offset is calibrated once.\n```\n\nWhich **statistical** test was used?\n");
  await expect(strip(page)).toHaveCount(0);

  expect(bodies).toHaveLength(1);
  expect(JSON.stringify(bodies[0])).toContain("from Korean into English");
  expect(JSON.stringify(bodies[0])).toContain("Markdown");
  const user = bodies[0].messages.find((m: any) => m.role === "user").content as string;
  expect(user).toContain("<text>\n어떤 **통계** 검정을 썼나요?\n</text>");

  // Reopened: the note direction is remembered; switching to the quote uses its own (default: detect → UI language).
  await ta(page).focus();
  await runMenu(page, "ai", "ai.translate");
  await expect(dlg.getByTestId("ai-tr-from")).toHaveValue("ko");
  await expect(dlg.getByTestId("ai-tr-to")).toHaveValue("en");
  await dlg.getByTestId("ai-tr-what-quote").check();
  await expect(dlg.getByTestId("ai-tr-from")).toHaveValue("auto");
  await expect(dlg.getByTestId("ai-tr-source")).toHaveText("The offset is calibrated once.");
  // Swapping needs a known source language.
  await expect(dlg.getByTestId("ai-tr-swap")).toBeDisabled();
});

test("Translate: preset target languages (AI settings) give one-click items; other languages sit under '(Other)'", async ({ page }) => {
  await seedProvider(page, OLLAMA, { quickAccess: { contextMenu: true, selection: false } });
  const bodies = await mockOllama(page, "어떤 통계 검정을 썼나요?");
  await openFixture(page, "en-lineno.pdf");

  // Set two targets in AI settings; a code can be chosen only once.
  await runMenu(page, "ai", "ai.settings");
  await page.getByTestId("ai-translate-target-1").selectOption("ko");
  await page.getByTestId("ai-translate-target-2").selectOption("en");
  await expect(page.getByTestId("ai-translate-target-2").locator('option[value="ko"]')).toBeDisabled();
  await page.getByTestId("ai-settings-close").click();
  await expect(page.getByTestId("ai-settings-dialog")).toBeHidden();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:ai") ?? "{}").translateTargets)).toEqual(["ko", "en"]);

  // AI menu: one item per target, then the window for other languages.
  await page.locator('.menubar-item[data-menu="ai"]').click();
  await expect(page.locator('.menu [data-cmd="ai.translateTo1"]')).toContainText("한국어");
  await expect(page.locator('.menu [data-cmd="ai.translateTo2"]')).toContainText("English");
  await expect(page.locator('.menu [data-cmd="ai.translate"]')).toContainText("(other)");
  await page.keyboard.press("Escape");

  // Right-click on the comment text: "Translate → 한국어" runs right away on the comment (source detected).
  await writeComment(page, "line 2\n```\nThe offset is calibrated once.\n```\n\nWhich statistical test was used?\n");
  const lastLine = await ta(page).evaluate((el) => {
    const cs = getComputedStyle(el);
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
    return parseFloat(cs.paddingTop) + lh * 5 + lh / 2 - el.scrollTop;
  });
  await ta(page).click({ button: "right", position: { x: 40, y: lastLine } });
  const menu = page.getByTestId("ai-quick-menu");
  await expect(menu.locator('[data-testid="ai-quick-item"][data-action="translate-to"]')).toHaveCount(2);
  await expect(menu.locator('[data-testid="ai-quick-item"][data-action="translate"]')).toContainText("(other)");
  await menu.locator('[data-testid="ai-quick-item"][data-action="translate-to"]').first().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const row = strip(page, "translate");
  await expect(row).toContainText("→ 한국어");
  await row.getByTestId("ai-sum-apply").click();
  await expect(ta(page)).toHaveValue("line 2\n```\nThe offset is calibrated once.\n```\n\n어떤 통계 검정을 썼나요?\n");
  expect(JSON.stringify(bodies[0])).toContain("into Korean (detect its language)");
  expect(JSON.stringify(bodies[0])).toContain("<text>\\nWhich statistical test was used?\\n</text>");

  // The window lists the targets first and every other language under "(Other)".
  await runMenu(page, "ai", "ai.translate");
  const to = page.getByTestId("ai-tr-to");
  await expect(to.locator("> option")).toHaveText(["한국어", "English"]);
  await expect(to.locator("optgroup")).toHaveAttribute("label", "(Other)");
  await expect(to.locator('optgroup option[value="de"]')).toHaveCount(1);
});

test("Translate: a PDF selection (quick menu) is translated into the chosen language and added to the note with its quote", async ({ page }) => {
  await seedProvider(page, OLLAMA, { quickAccess: { contextMenu: false, selection: true } });
  const bodies = await mockOllama(page, "비교기 오프셋은 한 번 보정된다");
  await openFixture(page, "en-lineno.pdf");
  await selectInPdf(page, QUOTE);
  await page.getByTestId("ai-quick-pdf-btn").click();
  await page.locator('[data-testid="ai-quick-item"][data-action="translate"]').click();
  const dlg = page.getByTestId("ai-translate");
  // Only the PDF text: no choice of what to translate.
  await expect(dlg.getByTestId("ai-tr-what-note")).toHaveCount(0);
  await dlg.getByTestId("ai-tr-to").selectOption("ko");
  await page.getByTestId("ai-tr-run").click();
  const row = strip(page, "translate");
  await expect(row).toContainText("→ 한국어");
  await row.getByTestId("ai-sum-apply").click();
  const note = await ta(page).inputValue();
  expect(note).toMatch(/^line \d+(-\d+)?\n```\n[^`]*comparator offset is calibrated once[^`]*\n```\n\n비교기 오프셋은 한 번 보정된다\n$/);
  expect(JSON.stringify(bodies[0])).toContain("into Korean (detect its language)");
  expect(JSON.stringify(bodies[0])).toContain("line breaks and hyphenation");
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

test("Suggest review comments: options dialog, then quotes checked against the page show in the panel and are added as quote blocks", async ({ page }) => {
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
  await page.getByTestId("ai-draft-run").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(strip(page, "draft")).toHaveCount(1);
  const card = await openCardFromStrip(page, "draft");
  await expect(card.getByTestId("ai-draft-item")).toHaveCount(1);
  await expect(card.getByTestId("ai-draft-dropped")).toBeVisible();
  await card.getByTestId("ai-draft-add").click();
  const note = await ta(page).inputValue();
  expect(note).toMatch(/^line \d+(-\d+)?\n```\n[^`]*comparator offset is calibrated once[^`]*\n```\n\nSay how often it is recalibrated\.\n$/);
});

test("Suggest: a suggestion can be dismissed without touching the notes", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  await mockOllama(page, JSON.stringify({ comments: [{ page: 1, quote: QUOTE, comment: "Say how often it is recalibrated.", aspect: "consistency" }] }));
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "ai", "ai.draft");
  await page.getByTestId("ai-draft-run").click();
  await expect(strip(page, "draft")).toHaveCount(1);
  const card = await openCardFromStrip(page, "draft");
  await expect(card.getByTestId("ai-draft-item")).toHaveCount(1);
  await card.getByTestId("ai-draft-dismiss").click();
  await expect(card.getByTestId("ai-draft-item")).toHaveCount(0);
  expect(await ta(page).inputValue()).not.toContain("recalibrated");
});

test("Check comments against this PDF: options dialog, verdict in the panel, added after the comment", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  const bodies = await mockOllama(page, JSON.stringify({ results: [{ id: "p1-c0", verdict: "not_addressed", reason: "The sentence is unchanged.", evidence: QUOTE }] }));
  await openFixture(page, "en-lineno.pdf");
  await ta(page).fill(`line 3\n\`\`\`\n${QUOTE}\n\`\`\`\n\nHow often?\n`);
  await ta(page).blur();
  await runMenu(page, "ai", "ai.check");
  await page.getByTestId("ai-check-run").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(strip(page, "check")).toHaveCount(1);
  const card = await openCardFromStrip(page, "check");
  await expect(card.getByTestId("ai-check-item")).toHaveCount(1);
  await expect(card.getByTestId("ai-check-item")).toContainText("Not addressed");
  await card.getByTestId("ai-check-add").click();
  await expect(ta(page)).toHaveValue(`line 3\n\`\`\`\n${QUOTE}\n\`\`\`\n\nHow often?\n\n**Not addressed** — The sentence is unchanged.\n`);
  const user = bodies[0].messages.find((m: any) => m.role === "user").content as string;
  expect(user).toContain("How often?");
});

test("no default AI: Polish asks which AI to use; dialogs start on 'Choose an AI…'", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  const bodies = await mockOllama(page, "Which test was used?");
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "ai", "ai.settings");
  const set = page.getByTestId("ai-settings-dialog");
  await expect(page.getByTestId("ai-default-ollama1")).toBeChecked();
  await page.getByTestId("ai-default-none").check();
  await expect(page.getByTestId("ai-default-none")).toBeChecked();
  await page.getByTestId("ai-settings-close").click();
  await expect(set).toBeHidden();

  await writeComment(page);
  await runMenu(page, "ai", "ai.polish");
  const choose = page.getByTestId("ai-choose");
  await expect(choose).toBeVisible();
  expect(bodies).toHaveLength(0);
  await page.getByTestId("ai-choose-run").click();
  await expect(strip(page, "polish")).toContainText("Which test was used?");

  // A dialog with a provider selector starts unselected, and its action stays disabled until one is chosen.
  await runMenu(page, "ai", "ai.ask");
  await expect(page.getByTestId("ai-provider")).toHaveValue("");
  await page.getByTestId("ai-ask-question").fill("What does this mean?");
  await expect(page.getByTestId("ai-ask-send")).toBeDisabled();
  await page.getByTestId("ai-provider").selectOption("ollama1");
  await expect(page.getByTestId("ai-ask-send")).toBeEnabled();
});

test("reasoning (reasoning_content and a <think> block) is shown collapsed and never reaches the answer or the notes", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  await mockOllama(page, "unused", [
    { reasoning_content: "Let me think about the test. " },
    { reasoning_content: "It is probably a t-test." },
    { content: "<think>second thoughts" },
    { content: " here</think>" },
    { content: "Please name the statistical test." },
  ]);
  await openFixture(page, "en-lineno.pdf");
  await writeComment(page);
  await runMenu(page, "ai", "ai.polish");
  await expect(strip(page, "polish")).toHaveCount(1);
  const card = await openCardFromStrip(page, "polish");
  await expect(card).toHaveAttribute("data-status", "done");
  const thinking = card.getByTestId("ai-job-thinking");
  await expect(thinking).toBeAttached();
  await expect(thinking).not.toHaveAttribute("open", "");
  await thinking.locator("summary").click();
  await expect(thinking).toContainText("Model reasoning");
  await expect(thinking).toContainText("probably a t-test");
  const after = card.locator('textarea[data-testid="ai-polish-after"]');
  await expect(after).toHaveValue("Please name the statistical test.");
  await card.getByTestId("ai-polish-apply").click();
  const note = await ta(page).inputValue();
  expect(note).toContain("Please name the statistical test.");
  expect(note).not.toMatch(/think|t-test|second thoughts/);
});

test("a leading <think> block alone (no reasoning_content) is split off the answer", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  await mockOllama(page, "<think>weighing options</think>Name the test used.");
  await openFixture(page, "en-lineno.pdf");
  await writeComment(page);
  await runMenu(page, "ai", "ai.polish");
  await expect(strip(page, "polish")).toHaveCount(1);
  const card = await openCardFromStrip(page, "polish");
  await expect(card.locator('textarea[data-testid="ai-polish-after"]')).toHaveValue("Name the test used.");
  await expect(card.getByTestId("ai-job-thinking")).toContainText("weighing options");
});

test("the dock collapses and expands, and remembers it across a reload", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  await mockOllama(page, "Which test?");
  await openFixture(page, "en-lineno.pdf");
  const dock = page.getByTestId("ai-dock");
  await expect(dock).toHaveAttribute("data-state", "closed");
  await page.getByTestId("ai-dock-toggle").click();
  await expect(dock).toHaveAttribute("data-state", "open");
  await expect(page.getByTestId("ai-panel-empty")).toBeVisible();
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("pdf-reviewer:ai-dock"))) ?? "{}").open).toBe(true);

  await page.reload();
  await openFixture(page, "en-lineno.pdf", { goto: false });
  await expect(page.getByTestId("ai-dock")).toHaveAttribute("data-state", "open");
  await page.getByTestId("ai-dock-toggle").click();
  await expect(page.getByTestId("ai-dock")).toHaveAttribute("data-state", "closed");

  await page.reload();
  await openFixture(page, "en-lineno.pdf", { goto: false });
  await expect(page.getByTestId("ai-dock")).toHaveAttribute("data-state", "closed");
  // "Show AI panel" in the menu toggles it too.
  await runMenu(page, "ai", "ai.panel");
  await expect(page.getByTestId("ai-dock")).toHaveAttribute("data-state", "open");
});

test("quick access off: right-click in the notes shows no app menu; on: the menu offers Polish, which queues a job", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  await mockOllama(page, "Which statistical test was used?");
  await openFixture(page, "en-lineno.pdf");
  await writeComment(page);
  await ta(page).click({ button: "right" });
  await expect(page.getByTestId("ai-quick-menu")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await runMenu(page, "ai", "ai.settings");
  await page.getByTestId("ai-quick-context").check();
  await page.getByTestId("ai-settings-close").click();
  await expect(page.getByTestId("ai-settings-dialog")).toBeHidden();

  // y of the middle of 0-based textarea line `i`.
  const lineY = (i: number) =>
    ta(page).evaluate((el, n) => {
      const cs = getComputedStyle(el);
      const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
      return parseFloat(cs.paddingTop) + lh * n + lh / 2 - el.scrollTop;
    }, i);
  const menu = page.getByTestId("ai-quick-menu");
  const item = (action: string) => menu.locator(`[data-testid="ai-quick-item"][data-action="${action}"]`);

  // On the quote (line 3, "Some quoted text"): quote actions only.
  await ta(page).click({ button: "right", position: { x: 40, y: await lineY(2) } });
  await expect(menu).toBeVisible();
  await expect(item("ask")).toBeVisible();
  await expect(item("explain")).toBeVisible();
  await expect(item("translate")).toContainText("quote");
  await expect(item("polish")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  // On the comment text (line 6, "which test??"): actions on the Markdown, no quote actions.
  await ta(page).click({ button: "right", position: { x: 40, y: await lineY(5) } });
  await expect(menu).toBeVisible();
  await expect(item("ask")).toHaveCount(0);
  await expect(item("explain")).toHaveCount(0);
  await expect(item("translate")).toContainText("comment");
  await item("polish").click();
  await expect(menu).toBeHidden();
  await expect(strip(page, "polish")).toHaveCount(1);
  await expect(strip(page, "polish")).toContainText("Which statistical test was used?");
});

test("quick access: the AI button next to a PDF selection appears only when its switch is on", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  await mockOllama(page, "unused");
  await openFixture(page, "en-lineno.pdf");
  await selectInPdf(page, QUOTE);
  await expect(page.locator(".prQuoteBtn").first()).toBeVisible();
  await expect(page.getByTestId("ai-quick-pdf-btn")).toHaveCount(0);

  await runMenu(page, "ai", "ai.settings");
  await page.getByTestId("ai-quick-selection").check();
  await page.getByTestId("ai-settings-close").click();
  await expect(page.getByTestId("ai-settings-dialog")).toBeHidden();
  await selectInPdf(page, QUOTE);
  const btn = page.getByTestId("ai-quick-pdf-btn");
  await expect(btn).toBeVisible();
  await btn.click();
  await expect(page.getByTestId("ai-quick-menu")).toBeVisible();
  await expect(page.locator('[data-testid="ai-quick-item"][data-action="explain"]')).toBeVisible();
});

test("quick access: the AI button next to a selection in the Markdown notes opens the menu (and stays away while it is open)", async ({ page }) => {
  await seedProvider(page, OLLAMA, { quickAccess: { contextMenu: false, selection: true } });
  await mockOllama(page, "Which statistical test was used?");
  await openFixture(page, "en-lineno.pdf");
  await writeComment(page);
  // Select the comment line ("which test??"; the note ends with a newline) with the keyboard, as a drag would.
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Home");
  const btn = page.getByTestId("ai-quick-notes-btn");
  await expect(btn).toBeVisible();
  // A real pointer press on the button: it must not vanish before its click (regression).
  await btn.click();
  const menu = page.getByTestId("ai-quick-menu");
  await expect(menu).toBeVisible();
  await expect(btn).toHaveCount(0);
  await menu.locator('[data-testid="ai-quick-item"][data-action="polish"]').click();
  await expect(menu).toBeHidden();
  await expect(strip(page, "polish")).toHaveCount(1);
});

test("AI panel window: mirrors the jobs (collapsed cards show summary + primary), acts on them from there, and the dock shows a notice meanwhile", async ({ page, context }) => {
  await seedProvider(page, OLLAMA);
  await mockOllama(page, "Please state which statistical test was used.");
  await openFixture(page, "en-lineno.pdf");
  await writeComment(page);
  await runMenu(page, "ai", "ai.polish");
  await expect(strip(page, "polish")).toHaveCount(1);
  await page.getByTestId("ai-dock-toggle").click();
  await expect(job(page, "polish")).toHaveAttribute("data-status", "done");

  const popupPromise = context.waitForEvent("page");
  await page.getByTestId("ai-panel-popout").click();
  const win = await popupPromise;
  await win.waitForLoadState();
  await expect(win).toHaveURL(/view=ai/);
  await expect(win.getByTestId("ai-panel-window")).toBeVisible();
  const mirrored = win.locator('[data-testid="ai-job"][data-kind="polish"]');
  await expect(mirrored).toHaveCount(1, { timeout: 15_000 });
  // Collapsed card: one-line summary and the primary action in the head.
  await expect(mirrored.locator(".aip-card__toggle")).toHaveAttribute("aria-expanded", "false");
  await expect(mirrored.locator(".aip-card__sub")).toContainText("Please state which statistical test was used.");
  await expect(mirrored.getByTestId("ai-sum-apply")).toBeVisible();

  // The main window's dock only says the panel is elsewhere (plus the strip row for the unseen result).
  const dock = page.getByTestId("ai-dock");
  await expect(dock).toHaveAttribute("data-state", "window");
  await expect(dock).toContainText("The AI panel is open in a separate window.");
  await expect(page.getByTestId("ai-job")).toHaveCount(0);

  // The full card opens on demand.
  await mirrored.locator(".aip-card__toggle").click();
  await expect(mirrored.locator('textarea[data-testid="ai-polish-after"]')).toHaveValue("Please state which statistical test was used.");
  await mirrored.locator(".aip-card__toggle").click();

  // Apply from the panel window: the note in the main window changes.
  await mirrored.getByTestId("ai-sum-apply").click();
  await expect(ta(page)).toHaveValue("line 1\n```\nSome quoted text\n```\n\nPlease state which statistical test was used.\n");
  await expect(mirrored.getByTestId("ai-sum-apply")).toHaveCount(0);
  await expect(strip(page)).toHaveCount(0);

  // "Back to the notes pane" closes the window and restores the dock with the job.
  await win.getByTestId("ai-panel-dockback").click();
  await expect(dock).not.toHaveAttribute("data-state", "window", { timeout: 15_000 });
  await expect(job(page, "polish")).toHaveCount(1);
});

test("markdown editor: floating change suggestion accept / reject", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  await mockOllama(page, "Polished.");
  await page.setViewportSize({ width: 1280, height: 1500 }); // all three comments visible in the textarea
  await openFixture(page, "en-lineno.pdf");
  const q = (n: number) => `line ${n}\n\`\`\`\nQuote ${n}\n\`\`\`\n\n`;
  const note = `${q(1)}first ??\n\n${q(2)}second ??\n\n${q(3)}third ??\n`;
  await ta(page).fill(note);
  const caretAt = async (needle: string) => {
    await ta(page).evaluate((el: HTMLTextAreaElement, at: number) => {
      el.focus();
      el.setSelectionRange(at, at);
    }, note.indexOf(needle) + needle.length);
  };
  for (const [i, needle] of ["first ??", "second ??", "third ??"].entries()) {
    await caretAt(needle);
    await runMenu(page, "ai", "ai.polish");
    await expect(strip(page, "polish")).toHaveCount(i + 1);
  }
  const box = page.getByTestId("ai-inline-box");
  const after = (a: string, b: string, c: string) => `${q(1)}${a}\n\n${q(2)}${b}\n\n${q(3)}${c}\n`;

  // Caret in the first comment: its box shows the suggestion; the other two are gutter markers.
  await caretAt("first ??");
  await expect(box).toBeVisible();
  await expect(box).toContainText("Polished.");
  await expect(box).toContainText("first ??");
  await expect(page.getByTestId("ai-inline-marker")).toHaveCount(2);

  // A marker moves the caret into its comment and opens that box; Esc rejects it, the note stays.
  const firstId = await box.getAttribute("data-id");
  await page.getByTestId("ai-inline-marker").last().click();
  await expect(box).not.toHaveAttribute("data-id", firstId!);
  await expect(ta(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(ta(page)).toHaveValue(note);
  await expect(strip(page)).toHaveCount(2);

  // Alt+Enter accepts the second one.
  await caretAt("second ??");
  await expect(box).toBeVisible();
  await page.keyboard.press("Alt+Enter");
  await expect(ta(page)).toHaveValue(after("first ??", "Polished.", "third ??"));

  // The button accepts the first one; one Ctrl+Z restores it.
  await caretAt("first ??");
  await expect(box).toBeVisible();
  await page.getByTestId("ai-inline-accept").click();
  await expect(ta(page)).toHaveValue(after("Polished.", "Polished.", "third ??"));
  await expect(strip(page)).toHaveCount(0);
  await ta(page).focus();
  await page.keyboard.press("Control+Z");
  await expect(ta(page)).toHaveValue(after("first ??", "Polished.", "third ??"));
});

test("formatted editor: inline change suggestion accept / reject", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  // One answer per request, in order.
  const answers = ["Polished A.", "Polished B.", "Polished C."];
  await page.route("http://localhost:11434/v1/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (req.url().endsWith("/models")) return route.fulfill({ status: 200, headers: CORS, contentType: "application/json", body: JSON.stringify({ data: [{ id: "llama-test" }] }) });
    return route.fulfill({ status: 200, headers: { ...CORS, "Content-Type": "text/event-stream" }, body: openAiSse(answers.shift() ?? "?") });
  });
  await openFixture(page, "en-lineno.pdf");
  const note = (a: string, b: string) => `line 1\n\`\`\`\nSome quoted text\n\`\`\`\n\n${a}\n\nline 2\n\`\`\`\nOther quoted text\n\`\`\`\n\n${b}\n`;
  await ta(page).fill(note("which test??", "why so??"));
  await page.getByTestId("notes-pretty").click();
  const cmContent = page.locator(".notes-cm .cm-content");
  await expect(cmContent).toBeVisible({ timeout: 10_000 });
  const sug = page.getByTestId("ai-cm-suggestion");
  const caretIn = async (text: string) => {
    await cmContent.locator(".cm-line", { hasText: text }).click({ position: { x: 24, y: 6 } });
    await page.keyboard.press("End");
  };

  // Polish the first comment; the suggestion shows under it (original struck through) and the button accepts it.
  await caretIn("which test??");
  await page.keyboard.press("Alt+P");
  await expect(sug).toHaveCount(1);
  await expect(sug).toContainText("Polished A.");
  await expect(sug).toHaveAttribute("role", "group");
  await expect(cmContent.locator(".cm-ai-sug-del")).toHaveText("which test??");
  await sug.getByTestId("ai-inline-accept").click();
  await expect(sug).toHaveCount(0);
  await expect(cmContent).toContainText("Polished A.");
  await expect(cmContent).not.toContainText("which test??");

  // The second one: the caret is in it, so Alt+Enter accepts; one Ctrl+Z undoes just that.
  await caretIn("why so??");
  await page.keyboard.press("Alt+P");
  await expect(sug).toHaveCount(1);
  await expect(sug).toContainText("Polished B.");
  await expect(sug).toHaveClass(/cm-ai-sug--active/);
  await page.keyboard.press("Alt+Enter");
  await expect(sug).toHaveCount(0);
  await expect(cmContent).toContainText("Polished B.");
  await page.keyboard.press("Control+Z");
  await expect(cmContent).toContainText("why so??");
  await expect(cmContent).toContainText("Polished A.");
  await expect(cmContent).not.toContainText("Polished B.");

  // A third suggestion is rejected with Esc: it goes away and the note stays as it is.
  await caretIn("why so??");
  await page.keyboard.press("Alt+P");
  await expect(sug).toContainText("Polished C.");
  await page.keyboard.press("Escape");
  await expect(sug).toHaveCount(0);
  await expect(cmContent).toContainText("why so??");

  // Decorations only: the note text is exactly the accepted change.
  await page.getByTestId("notes-pretty").click();
  await expect(ta(page)).toHaveValue(note("Polished A.", "why so??"));
});

// ---- AI per task: each task can use its own AI and model ----

const OLLAMA_B = { id: "ollamab", name: "Tiny box", preset: "ollama", adapter: "openai", baseUrl: "http://localhost:11435/v1", model: "big-model", apiKey: "", rememberKey: true, maxInputChars: 8000 };

/** Seed two providers (the first is the default). */
async function seedTwoProviders(page: Page) {
  await page.context().addInitScript(
    ([a, b]) => {
      if (!localStorage.getItem("pdf-reviewer:ai")) localStorage.setItem("pdf-reviewer:ai", JSON.stringify({ providers: [a, b], defaultId: (a as any).id }));
    },
    [OLLAMA, OLLAMA_B] as const,
  );
}

/** Mock the second Ollama-compatible server. Returns its chat request bodies. */
async function mockOllamaB(page: Page, answer: string) {
  const bodies: any[] = [];
  await page.route("http://localhost:11435/v1/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (req.url().endsWith("/models")) return route.fulfill({ status: 200, headers: CORS, contentType: "application/json", body: JSON.stringify({ data: [{ id: "tiny-model" }] }) });
    bodies.push(req.postDataJSON());
    return route.fulfill({ status: 200, headers: { ...CORS, "Content-Type": "text/event-stream" }, body: openAiSse(answer) });
  });
  return bodies;
}

test("AI per task: Polish uses its own provider and model, Ask follows the default AI", async ({ page }) => {
  await seedTwoProviders(page);
  const a = await mockOllama(page, "Answer from the default AI.");
  const b = await mockOllamaB(page, "Polished by the tiny model.");
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "ai", "ai.settings");
  const set = page.getByTestId("ai-settings-dialog");
  await expect(set.getByTestId("ai-task-polish")).toHaveValue("default");
  await expect(set.getByTestId("ai-task-model-polish")).toBeDisabled();
  await set.getByTestId("ai-task-polish").selectOption("ollamab");
  const model = set.getByTestId("ai-task-model-polish");
  await expect(model).toBeEnabled();
  await expect(model).toHaveAttribute("placeholder", "big-model");
  await set.getByTestId("ai-task-load-polish").click();
  await expect(page.locator("#ai-task-models-polish option")).toHaveCount(1);
  await model.fill("tiny-model");
  await model.press("Tab");
  await expect(set.getByTestId("ai-task-ask")).toHaveValue("default");
  await page.getByTestId("ai-settings-close").click();
  await expect(set).toBeHidden();

  await writeComment(page);
  await page.keyboard.press("Alt+P");
  const row = strip(page, "polish");
  await expect(row).toContainText("Polished by the tiny model.");
  expect(b).toHaveLength(1);
  expect(b[0].model).toBe("tiny-model");
  expect(a).toHaveLength(0);
  const card = await openCardFromStrip(page, "polish");
  await expect(card).toContainText("Tiny box · tiny-model");

  await runMenu(page, "ai", "ai.ask");
  await page.getByTestId("ai-ask-question").fill("What does this mean?");
  await expect(page.getByTestId("ai-provider")).toHaveValue("ollama1");
  await page.getByTestId("ai-ask-send").click();
  await expect.poll(() => a.length).toBe(1);
  expect(a[0].model).toBe("llama-test");
  expect(b).toHaveLength(1);
});

test("AI per task: 'Always use it' in the chooser saves the task's AI, so the next run asks nothing", async ({ page }) => {
  await seedProvider(page, OLLAMA);
  const bodies = await mockOllama(page, "Which test was used?");
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "ai", "ai.settings");
  await page.getByTestId("ai-default-none").check();
  await page.getByTestId("ai-settings-close").click();

  await writeComment(page);
  await runMenu(page, "ai", "ai.polish");
  await expect(page.getByTestId("ai-choose")).toBeVisible();
  await page.getByTestId("ai-choose-remember").check();
  await page.getByTestId("ai-choose-run").click();
  await expect.poll(() => bodies.length).toBe(1);

  await runMenu(page, "ai", "ai.polish");
  await expect.poll(() => bodies.length).toBe(2);
  await expect(page.getByTestId("ai-choose")).toHaveCount(0);

  await runMenu(page, "ai", "ai.settings");
  await expect(page.getByTestId("ai-task-polish")).toHaveValue("ollama1");
  await expect(page.getByTestId("ai-task-ask")).toHaveValue("default");
});

test("AI per task: removing the provider a task used sets that task back to the default AI", async ({ page }) => {
  await seedTwoProviders(page);
  await mockOllama(page, "unused");
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "ai", "ai.settings");
  const set = page.getByTestId("ai-settings-dialog");
  await set.getByTestId("ai-task-polish").selectOption("ollamab");
  await expect(set.getByTestId("ai-task-polish")).toHaveValue("ollamab");
  await set.getByTestId("ai-remove-ollamab").click();
  await page.getByRole("dialog").last().getByRole("button", { name: "Remove" }).click();
  await expect(set.getByTestId("ai-item-ollamab")).toHaveCount(0);
  await expect(set.getByTestId("ai-task-polish")).toHaveValue("default");
});
