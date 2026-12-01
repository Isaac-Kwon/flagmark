// C1 item 8 (§5): the same PDF in a second tab opens read-only.
import { test, expect } from "./fixtures";
import { openFixture } from "./c1-helpers";

test("second tab with the same PDF is read-only", async ({ page, context }) => {
  await openFixture(page, "ko-xelatex.pdf");
  await expect(page.locator("textarea.notes-editor")).toBeEditable();

  const second = await context.newPage();
  await openFixture(second, "ko-xelatex.pdf");
  await expect(second.getByText(/Read-only: this PDF is open in another tab/)).toBeVisible();
  await expect(second.locator("textarea.notes-editor")).not.toBeEditable();

  // The first tab is unaffected.
  await expect(page.locator("textarea.notes-editor")).toBeEditable();
  await expect(page.getByText(/Read-only/)).toHaveCount(0);
  await second.close();
});
