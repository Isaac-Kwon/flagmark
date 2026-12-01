// C1 item 11 (§4.8 step 1): importing a review written for another PDF warns, and "Import as is" proceeds.
import { test, expect } from "./fixtures";
import { FIX, openFixture } from "./c1-helpers";

test("hash mismatch warning, then Import as is", async ({ page }) => {
  await openFixture(page, "en-twocol.pdf");
  await page.locator('input[type="file"][accept*=".md"]').setInputFiles(FIX("reviews/ko-xelatex.review.md"));

  const dlg = page.getByRole("dialog", { name: /does not match/i });
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText(/different PDF/);
  await dlg.getByRole("button", { name: "Import as is" }).click();

  await expect(page.getByText(/Imported notes for \d+ page/)).toBeVisible();
  await expect(page.locator("textarea.notes-editor")).toHaveValue(/line 5-6/);
});

test("hash mismatch warning can be cancelled", async ({ page }) => {
  await openFixture(page, "en-twocol.pdf");
  await page.locator('input[type="file"][accept*=".md"]').setInputFiles(FIX("reviews/ko-xelatex.review.md"));
  const dlg = page.getByRole("dialog", { name: /does not match/i });
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator("textarea.notes-editor")).toHaveValue("");
});
