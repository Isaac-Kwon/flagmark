// File > Close PDF and the recent-documents dialog (§2.1). Multi-window parts run in Chromium only.
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { FIX, openFixture, runMenu } from "./c1-helpers";

const editor = (page: Page) => page.locator("textarea.notes-editor");
const menuItem = (page: Page, id: string) => page.locator(`.menu [data-cmd="${id}"]`);

// Closing / replacing right after opening destroys pdf.js while it is still fetching pages (benign).
test.beforeEach(({ issues }) => {
  issues.allow.push(/Unable to get page \d+ to initialize viewer/, /Transport destroyed/, /offsetParent is not set/);
});

test("Close PDF returns to the open screen, survives a reload, and the notes come back on reopen", async ({ page }) => {
  await page.goto("./");
  await page.locator('.menubar-item[data-menu="file"]').click();
  await expect(menuItem(page, "file.close")).toHaveAttribute("aria-disabled", "true");
  await page.mouse.click(600, 500);

  await openFixture(page, "ko-xelatex.pdf", { goto: false });
  await editor(page).fill("kept note");
  await runMenu(page, "file", "file.close");
  await expect(page.getByRole("button", { name: /Open a PDF/ })).toBeVisible();
  await expect(editor(page)).toHaveCount(0);
  await expect(page.locator(".pdfViewer .page")).toHaveCount(0);
  await expect(page.getByTestId("recent-item")).toHaveCount(1);
  await page.locator('.menubar-item[data-menu="file"]').click();
  await expect(menuItem(page, "file.close")).toHaveAttribute("aria-disabled", "true");
  await page.mouse.click(600, 500);

  await page.reload();
  await expect(page.getByRole("button", { name: /Open a PDF/ })).toBeVisible();
  await expect(editor(page)).toHaveCount(0);

  await openFixture(page, "ko-xelatex.pdf", { goto: false });
  await expect(editor(page)).toHaveValue("kept note");
});

test("the recent-documents button lists stored documents; picking one replaces the open document", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  await editor(page).fill("note on A");
  const chooser = page.waitForEvent("filechooser");
  await runMenu(page, "file", "file.open");
  await (await chooser).setFiles(FIX("en-twocol.pdf"));
  await expect(editor(page)).toHaveValue("");
  await editor(page).fill("note on B");

  // A text button at the right end of the menubar (not in the PDF toolbar).
  const recentBtn = page.getByTestId("menubar").getByTestId("recent-docs");
  await expect(recentBtn).toHaveText("Recent documents");
  await recentBtn.click();
  const dlg = page.getByRole("dialog", { name: "Recent documents" });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByTestId("recent-item")).toHaveCount(2);
  await expect(dlg.locator('[data-testid="recent-item"][data-current]')).toContainText("en-twocol.pdf");
  // Keyboard: arrows move between entries, Esc closes.
  await dlg.locator(".recent-open").first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(dlg.locator(".recent-open").nth(1)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);

  // The File menu item opens the same dialog; clicking the current document just closes it.
  await runMenu(page, "file", "file.recentDialog");
  await dlg.locator("[data-current] .recent-open").click();
  await expect(dlg).toHaveCount(0);
  await expect(editor(page)).toHaveValue("note on B");

  await page.getByTestId("recent-docs").click();
  await dlg.locator('[data-testid="recent-item"]:not([data-current]) .recent-open').click();
  await expect(dlg).toHaveCount(0);
  await expect(editor(page)).toHaveValue("note on A");
});

test.describe("multi-window", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "multi-window flows are verified in Chromium");

  test("Close PDF closes a detached Notes window and the pane layout resets", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    const popupP = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Open Notes in a separate window" }).click();
    const popup = await popupP;
    await expect(popup.locator("textarea.notes-editor")).toBeVisible({ timeout: 10_000 });
    await runMenu(page, "file", "file.close");
    await expect.poll(() => popup.isClosed(), { timeout: 15_000 }).toBe(true);
    await expect(page.getByRole("button", { name: /Open a PDF/ })).toBeVisible();
    await expect(page.locator(".app.app--single")).toHaveCount(0);
  });
});
