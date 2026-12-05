// C3 item 15 (§7.2): HTML inside an imported review is text, never markup. Script tags, event-handler
// attributes and javascript: links must not run in the plain editor, the Formatted editor or the full view.
import { readFileSync } from "node:fs";
import { test, expect } from "./fixtures";
import { FIX, openFixture } from "./c1-helpers";

const PAYLOAD = [
  "<script>window.__prXss = 'script'</script>",
  '<img src="x" onerror="window.__prXss = \'img\'">',
  '<svg onload="window.__prXss = \'svg\'"></svg>',
  "[link](javascript:window.__prXss='link')",
].join("\n");

test("HTML in an imported review is shown as text and never executed", async ({ page }) => {
  await openFixture(page, "en-twocol.pdf");
  const md = readFileSync(FIX("reviews/ko-xelatex.review.md"), "utf8").replace(
    '"섞인"보다는 "혼용된"이 더 자연스러움.',
    `"섞인"보다는 "혼용된"이 더 자연스러움.\n${PAYLOAD}`,
  );
  await page
    .locator('input[type="file"][accept*=".md"]')
    .setInputFiles({ name: "payload.review.md", mimeType: "text/markdown", buffer: Buffer.from(md, "utf8") });
  // Written for another PDF: the hash warning comes first (c1-import-mismatch.spec.ts).
  await page.getByRole("dialog", { name: /does not match/i }).getByRole("button", { name: "Import as is" }).click();
  await expect(page.getByText(/Imported notes for \d+ page/)).toBeVisible();

  // Plain editor: the payload is literal text.
  await expect(page.locator("textarea.notes-editor")).toHaveValue(/<script>window\.__prXss/);

  // Formatted editor (CodeMirror decorations).
  await page.getByTestId("notes-pretty").click();
  const cm = page.locator(".cm-content").first();
  await expect(cm).toContainText("<script>window.__prXss", { timeout: 10_000 });
  await cm.locator("text=javascript:").first().click().catch(() => {});

  // Full view (Formatted by default).
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  const fv = page.locator('[data-testid="fullview"]').first();
  await expect(fv).toContainText("onerror=", { timeout: 10_000 });

  // Give any deferred handler (img onerror, svg onload) a chance to fire, then check nothing ran.
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { __prXss?: string }).__prXss)).toBeUndefined();
  const injected = await page.evaluate(
    () =>
      document.querySelectorAll(
        '.cm-content script, .cm-content img[src="x"], .cm-content svg[onload], [data-testid="fullview"] script, [data-testid="fullview"] img[src="x"]',
      ).length,
  );
  expect(injected).toBe(0);
});
