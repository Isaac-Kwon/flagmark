// AI panel placed at the right (docs/LLM.md A.6): a sidebar right of every pane, hidden/shown with Alt+I,
// placement and width remembered, result strip only while the sidebar is hidden. The provider is a mocked
// OpenAI-compatible server (Ollama preset); nothing real is called.
import type { Page, Route } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openFixture, runMenu } from "./c1-helpers";

const ta = (page: Page) => page.locator("textarea.notes-editor");
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };

function openAiSse(text: string): string {
  return (
    [text.slice(0, 5), text.slice(5)].map((c) => `data: ${JSON.stringify({ model: "llama-test", choices: [{ delta: { content: c } }] })}\n\n`).join("") +
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 3 } })}\n\n` +
    "data: [DONE]\n\n"
  );
}

async function mockOllama(page: Page, answer: string) {
  await page.route("http://localhost:11434/v1/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (req.url().endsWith("/models")) return route.fulfill({ status: 200, headers: CORS, contentType: "application/json", body: JSON.stringify({ data: [{ id: "llama-test" }] }) });
    return route.fulfill({ status: 200, headers: { ...CORS, "Content-Type": "text/event-stream" }, body: openAiSse(answer) });
  });
}

const OLLAMA = { id: "ollama1", name: "Ollama", preset: "ollama", adapter: "openai", baseUrl: "http://localhost:11434/v1", model: "llama-test", apiKey: "", rememberKey: true, maxInputChars: 8000 };

async function seedProvider(page: Page) {
  await page.context().addInitScript((p) => {
    if (!localStorage.getItem("pdf-reviewer:ai")) localStorage.setItem("pdf-reviewer:ai", JSON.stringify({ providers: [p], defaultId: (p as any).id }));
  }, OLLAMA);
}

const NOTE = "line 1\n```\nSome quoted text\n```\n\nwhich test??\n";
const sidebar = (page: Page) => page.getByTestId("ai-sidebar");
const dock = (page: Page) => page.getByTestId("ai-dock");
const strip = (page: Page) => page.locator('[data-testid="ai-strip-row"][data-kind="polish"]');
const stored = async (page: Page) => JSON.parse((await page.evaluate(() => localStorage.getItem("pdf-reviewer:ai-dock"))) ?? "{}");

async function box(page: Page, selector: string) {
  const b = await page.locator(selector).boundingBox();
  expect(b).not.toBeNull();
  return b!;
}

test.beforeEach(async ({ page }) => {
  await seedProvider(page);
  await mockOllama(page, "Which statistical test was used?");
});

test("the AI menu moves the panel to a right sidebar; Alt+I hides and shows it; placement and width persist", async ({ page }) => {
  await openFixture(page, "en-lineno.pdf");
  await expect(dock(page)).toHaveAttribute("data-state", "closed");
  await expect(sidebar(page)).toHaveCount(0);

  await page.locator('.menubar-item[data-menu="ai"]').click();
  await expect(page.locator('.menu [data-cmd="ai.panelPlace.bottom"]')).toHaveAttribute("aria-checked", "true");
  await page.locator('.menu [data-cmd="ai.panelPlace.side"]').click();

  // The sidebar is shown, right of the notes pane, from below the menubar to the bottom; no dock bar remains.
  await expect(sidebar(page)).toBeVisible();
  await expect(dock(page)).toHaveCount(0);
  await expect(page.getByTestId("ai-panel-empty")).toBeVisible();
  const notes = await box(page, ".pane--notes");
  const side = await box(page, '[data-testid="ai-sidebar"]');
  const menubar = await box(page, ".menubar");
  const vw = page.viewportSize()!.width;
  expect(side.x).toBeGreaterThanOrEqual(notes.x + notes.width - 1);
  expect(Math.abs(side.x + side.width - vw)).toBeLessThanOrEqual(1);
  expect(Math.abs(side.y - (menubar.y + menubar.height))).toBeLessThanOrEqual(1);
  expect(Math.abs(side.y + side.height - page.viewportSize()!.height)).toBeLessThanOrEqual(1);
  await expect(page.getByRole("complementary", { name: "AI tasks" })).toBeVisible();
  const handle = page.getByTestId("ai-sidebar-resize");
  await expect(handle).toHaveAttribute("role", "separator");
  await expect(handle).toHaveAttribute("aria-orientation", "vertical");

  // Wider by keyboard (left arrow = divider to the left) and by dragging the left edge.
  const w0 = side.width;
  await handle.focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await box(page, '[data-testid="ai-sidebar"]')).width).toBeCloseTo(w0 + 32, 0);
  const h = await handle.boundingBox();
  await page.mouse.move(h!.x + h!.width / 2, h!.y + h!.height / 2);
  await page.mouse.down();
  await page.mouse.move(h!.x + h!.width / 2 - 60, h!.y + h!.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await box(page, '[data-testid="ai-sidebar"]')).width).toBeCloseTo(w0 + 92, 0);
  // Never more than half the window.
  await handle.focus();
  await page.keyboard.press("End");
  await expect.poll(async () => (await box(page, '[data-testid="ai-sidebar"]')).width).toBeCloseTo(vw / 2, 0);
  await page.keyboard.press("Home");
  await expect.poll(async () => (await box(page, '[data-testid="ai-sidebar"]')).width).toBeCloseTo(260, 0);
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await stored(page)).width).toBe(340);

  // Alt+I hides it (no space taken: the panes reach the window edge again) and shows it again.
  await ta(page).focus();
  await page.keyboard.press("Alt+I");
  await expect(sidebar(page)).toHaveCount(0);
  const notesFull = await box(page, ".pane--notes");
  expect(Math.abs(notesFull.x + notesFull.width - vw)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Alt+I");
  await expect(sidebar(page)).toBeVisible();

  expect(await stored(page)).toMatchObject({ place: "side", open: true, width: 340 });
  await page.reload();
  await openFixture(page, "en-lineno.pdf", { goto: false });
  await expect(sidebar(page)).toBeVisible();
  expect((await box(page, '[data-testid="ai-sidebar"]')).width).toBeCloseTo(340, 0);
  await expect(dock(page)).toHaveCount(0);

  // The header button puts it back under the notes, expanded.
  await page.getByTestId("ai-panel-place-bottom").click();
  await expect(sidebar(page)).toHaveCount(0);
  await expect(dock(page)).toHaveAttribute("data-state", "open");
  const notes2 = await box(page, ".pane--notes");
  const dockBox = await box(page, '[data-testid="ai-dock"]');
  expect(dockBox.x).toBeGreaterThanOrEqual(notes2.x - 1);
  expect(dockBox.x + dockBox.width).toBeLessThanOrEqual(notes2.x + notes2.width + 1);
  expect(dockBox.y).toBeGreaterThan((await box(page, "textarea.notes-editor")).y);
  expect(await stored(page)).toMatchObject({ place: "bottom" });

  // And the dock's header button moves it to the right again.
  await page.getByTestId("ai-panel-place-side").click();
  await expect(sidebar(page)).toBeVisible();
});

test("a polish job's card shows in the sidebar; the result strip shows only while the sidebar is hidden", async ({ page }) => {
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "ai", "ai.panelPlace.side");
  await expect(sidebar(page)).toBeVisible();

  await ta(page).fill(NOTE);
  await ta(page).focus();
  await page.keyboard.press("Control+End");
  await runMenu(page, "ai", "ai.polish");
  const card = sidebar(page).locator('[data-testid="ai-job"][data-kind="polish"]');
  await expect(card).toHaveAttribute("data-status", "done");
  await expect(strip(page)).toHaveCount(0);

  // Hidden: the result comes back in the strip under the notes editor.
  await ta(page).focus();
  await page.keyboard.press("Alt+I");
  await expect(sidebar(page)).toHaveCount(0);
  await expect(strip(page)).toHaveCount(1);
  const notes = await box(page, ".pane--notes");
  const row = await box(page, '[data-testid="ai-strip-row"]');
  expect(row.x).toBeGreaterThanOrEqual(notes.x - 1);
  expect(row.y).toBeGreaterThan((await box(page, "textarea.notes-editor")).y);

  // Details opens the sidebar with the card expanded; the strip goes away.
  await strip(page).getByTestId("ai-strip-details").click();
  await expect(sidebar(page)).toBeVisible();
  await expect(card.locator(".aip-card__toggle")).toHaveAttribute("aria-expanded", "true");
  await expect(strip(page)).toHaveCount(0);
});

test("the AI settings modal switches the panel position", async ({ page }) => {
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "ai", "ai.settings");
  const bottom = page.getByTestId("ai-settings-place-bottom");
  const side = page.getByTestId("ai-settings-place-side");
  await expect(bottom).toBeChecked();
  await side.check();
  await expect(side).toBeChecked();
  await expect(sidebar(page)).toBeAttached();
  await bottom.check();
  await expect(sidebar(page)).toHaveCount(0);
  await expect(dock(page)).toHaveAttribute("data-state", "open");
});

test("phone-sized windows fall back to the dock and offer no right-sidebar choice", async ({ page }) => {
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "ai", "ai.panelPlace.side");
  await expect(sidebar(page)).toBeVisible();
  await page.setViewportSize({ width: 600, height: 800 });
  await expect(sidebar(page)).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(sidebar(page)).toBeVisible();
});

test("with three panes the sidebar is right of the full view", async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "view", "view.fullViewSplit");
  await expect(page.locator(".app.app--three")).toBeVisible();
  await runMenu(page, "ai", "ai.panelPlace.side");
  await expect(sidebar(page)).toBeVisible();
  const full = await box(page, ".pane--full");
  const side = await box(page, '[data-testid="ai-sidebar"]');
  expect(side.x).toBeGreaterThanOrEqual(full.x + full.width - 1);
  expect(Math.abs(side.x + side.width - 1500)).toBeLessThanOrEqual(1);
});

test("separate window only: nothing AI in the editor; the panel window opens from the menu and for new tasks; Back to the notes pane returns to the dock", async ({ page, context }) => {
  await openFixture(page, "en-lineno.pdf");
  await expect(dock(page)).toHaveAttribute("data-state", "closed");

  // Choosing it opens the panel window right away; the editor window keeps no dock, notice or strip.
  let popup = context.waitForEvent("page");
  await runMenu(page, "ai", "ai.panelPlace.window");
  let win = await popup;
  await win.waitForLoadState();
  await expect(win.getByTestId("ai-panel-window")).toBeVisible();
  await expect(dock(page)).toHaveCount(0);
  await expect(sidebar(page)).toHaveCount(0);
  expect(await stored(page)).toMatchObject({ place: "window" });

  // With the window closed, a new task opens it again and its card shows there only.
  await win.close();
  await ta(page).fill(NOTE);
  await ta(page).focus();
  await page.keyboard.press("Control+End");
  popup = context.waitForEvent("page");
  await runMenu(page, "ai", "ai.polish");
  win = await popup;
  await win.waitForLoadState();
  const mirrored = win.locator('[data-testid="ai-job"][data-kind="polish"]');
  await expect(mirrored).toHaveAttribute("data-status", "done", { timeout: 15_000 });
  await expect(dock(page)).toHaveCount(0);
  await expect(page.getByTestId("ai-strip-row")).toHaveCount(0);

  // Survives a reload: still nothing in the editor window.
  await win.close();
  await page.reload();
  await openFixture(page, "en-lineno.pdf", { goto: false });
  await expect(page.locator(".pane--notes")).toBeVisible();
  await expect(dock(page)).toHaveCount(0);

  // Alt+I opens the panel window.
  popup = context.waitForEvent("page");
  await ta(page).focus();
  await page.keyboard.press("Alt+I");
  win = await popup;
  await win.waitForLoadState();
  await expect(win.getByTestId("ai-panel-window")).toBeVisible();

  // "Back to the notes pane" leaves this mode: the dock opens under the notes.
  await win.getByTestId("ai-panel-dockback").click();
  await expect(dock(page)).toHaveAttribute("data-state", "open", { timeout: 15_000 });
  expect(await stored(page)).toMatchObject({ place: "bottom", open: true });
});

test("the AI settings modal offers separate window only", async ({ page, context }) => {
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "ai", "ai.settings");
  const only = page.getByTestId("ai-settings-place-window");
  const popup = context.waitForEvent("page");
  await only.check();
  const win = await popup;
  await expect(only).toBeChecked();
  await expect(page.getByTestId("ai-settings-place-window-hint")).toBeVisible();
  await expect(dock(page)).toHaveCount(0);
  await page.getByTestId("ai-settings-place-bottom").check();
  await expect(page.getByTestId("ai-settings-place-window-hint")).toHaveCount(0);
  // Leaving "separate window only" moves the panel under the notes and closes its window.
  await expect(dock(page)).toHaveAttribute("data-state", "open");
  await expect.poll(() => win.isClosed()).toBe(true);
});
