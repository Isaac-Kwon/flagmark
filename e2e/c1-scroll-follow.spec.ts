// C1 item 4 (§6): while the Notes editor has focus, scrolling the PDF only shows the badge.
import { test, expect } from "./fixtures";
import { notesPageLabel, openFixture, pdfPageInput } from "./c1-helpers";

test("PDF scroll with focused editor shows badge; click follows", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  const ta = page.locator("textarea.notes-editor");
  await ta.click();
  await expect(ta).toBeFocused();

  await page.evaluate(() => document.querySelector('.page[data-page-number="3"]')!.scrollIntoView());
  const badge = page.getByRole("button", { name: /PDF is viewing \d+p/ });
  await expect(badge).toBeVisible();
  const target = Number(/(\d+)p/.exec((await badge.textContent()) ?? "")![1]);
  expect(target).toBeGreaterThan(1);
  await expect(notesPageLabel(page)).toHaveText(/^1p/);
  await expect(ta).toBeFocused();

  await badge.click();
  await expect(notesPageLabel(page)).toHaveText(new RegExp(`^${target}p`));
  await expect(badge).toHaveCount(0);
  await expect(pdfPageInput(page)).toHaveValue(String(target));
});

test("PDF scroll without editor focus makes Notes follow", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  await page.evaluate(() => document.querySelector('.page[data-page-number="3"]')!.scrollIntoView());
  await expect(notesPageLabel(page)).not.toHaveText(/^1p/);
});
