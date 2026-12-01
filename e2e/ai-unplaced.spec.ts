// AI results whose quote is not on the page they name (docs/LLM.md A.4): nothing disappears silently. Suggest
// moves a quote found on another page there (and says so) and lists quotes found nowhere with the model's own
// text; Check looks for a moved quote on the other pages and checks it there. Mocked provider only.
import type { Page, Route } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openFixture, runMenu } from "./c1-helpers";

const ta = (page: Page) => page.locator("textarea.notes-editor");
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const OLLAMA = { id: "ollama1", name: "Ollama", preset: "ollama", adapter: "openai", baseUrl: "http://localhost:11434/v1", model: "llama-test", apiKey: "", rememberKey: true, maxInputChars: 8000 };

/** On page 1 of en-lineno.pdf. */
const ON_P1 = "the comparator offset is calibrated once";
/** On page 2 of en-lineno.pdf (the model will claim page 1). */
const ON_P2 = "the modulo numbering prints every fifth line only";
const NOWHERE = "this sentence is nowhere in the document";

function sse(text: string): string {
  return (
    `data: ${JSON.stringify({ model: "llama-test", choices: [{ delta: { content: text } }] })}\n\n` +
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 3 } })}\n\n` +
    "data: [DONE]\n\n"
  );
}

async function mockOllama(page: Page, answer: string) {
  const bodies: any[] = [];
  await page.route("http://localhost:11434/v1/**", async (route: Route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (req.url().endsWith("/models")) return route.fulfill({ status: 200, headers: CORS, contentType: "application/json", body: JSON.stringify({ data: [{ id: "llama-test" }] }) });
    bodies.push(req.postDataJSON());
    return route.fulfill({ status: 200, headers: { ...CORS, "Content-Type": "text/event-stream" }, body: sse(answer) });
  });
  return bodies;
}

async function seedProvider(page: Page) {
  await page.context().addInitScript((p) => {
    if (!localStorage.getItem("pdf-reviewer:ai")) localStorage.setItem("pdf-reviewer:ai", JSON.stringify({ providers: [p], defaultId: (p as any).id }));
  }, OLLAMA);
}

/** The finished job's card, opened from its result-strip row. */
async function openCard(page: Page, kind: string) {
  const row = page.locator(`[data-testid="ai-strip-row"][data-kind="${kind}"]`);
  await expect(row).toHaveCount(1);
  await row.getByTestId("ai-strip-details").click();
  const card = page.locator(`[data-testid="ai-job"][data-kind="${kind}"]`);
  await expect(card.locator(".aip-card__toggle")).toHaveAttribute("aria-expanded", "true");
  return card;
}

test("Suggest: a quote on another page is moved there; a quote found nowhere is shown with the AI's text and can become a page comment", async ({ page }) => {
  await seedProvider(page);
  await mockOllama(
    page,
    JSON.stringify({
      comments: [
        { page: 1, quote: ON_P1, comment: "Say how often it is recalibrated.", aspect: "consistency" },
        { page: 1, quote: ON_P2, comment: "Why every fifth line?", aspect: "consistency" },
        { page: 1, quote: NOWHERE, comment: "Invented.", aspect: "typo" },
      ],
    }),
  );
  await openFixture(page, "en-lineno.pdf");
  await runMenu(page, "ai", "ai.draft");
  await page.getByTestId("ai-draft-run").click();
  const card = await openCard(page, "draft");

  // Moved: listed as a normal suggestion on page 2, with a note about the AI's page.
  await expect(card.getByTestId("ai-draft-item")).toHaveCount(2);
  const moved = card.getByTestId("ai-draft-item").filter({ has: page.getByTestId("ai-draft-moved") });
  await expect(moved).toHaveCount(1);
  await expect(moved.locator(".ai-item__where")).toHaveText(/^2p l/);
  await expect(moved.getByTestId("ai-draft-moved")).toContainText("page 1");
  await expect(moved.getByTestId("ai-draft-moved")).toContainText("page 2");

  // Nowhere: the AI's own quote and page, not dropped.
  const lost = card.getByTestId("ai-draft-unplaced-item");
  await expect(lost).toHaveCount(1);
  await expect(lost).toContainText(NOWHERE);
  await expect(lost).toContainText("page 1");
  await lost.getByTestId("ai-draft-unplaced-add").click();
  await expect(lost).toContainText("Added");
  await expect(ta(page)).toHaveValue(`“${NOWHERE}”\nInvented.\n`);
});

test("Check: a quote that moved to another page is checked there; a quote found nowhere is shown in full", async ({ page }) => {
  await seedProvider(page);
  const bodies = await mockOllama(
    page,
    JSON.stringify({
      results: [
        { id: "p1-c0", verdict: "not_addressed", reason: "Still the same.", evidence: ON_P2 },
        { id: "p1-c1", verdict: "removed", reason: "Gone.", evidence: "" },
      ],
    }),
  );
  await openFixture(page, "en-lineno.pdf");
  await ta(page).fill(`line 3\n\`\`\`\n${ON_P2}\n\`\`\`\n\nWhy fifth?\n\nline 9\n\`\`\`\n${NOWHERE}\n\`\`\`\n\nInvented.\n`);
  await ta(page).blur();
  await runMenu(page, "ai", "ai.check");
  await expect(page.getByTestId("ai-check-count")).toContainText("1 found on another page");
  await page.getByTestId("ai-check-run").click();
  const card = await openCard(page, "check");

  const items = card.getByTestId("ai-check-item");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0).getByTestId("ai-check-moved")).toContainText("p. 2");
  await expect(items.nth(0).getByTestId("ai-check-goto-moved")).toBeVisible();
  await expect(items.nth(1).getByTestId("ai-check-lost")).toBeVisible();
  await expect(items.nth(1)).toContainText(NOWHERE);

  const user = bodies[0].messages.find((m: any) => m.role === "user").content as string;
  expect(user).toContain('found_on_page="2"');
  expect(user).toMatch(/<context>\np\.2\n/);
});
