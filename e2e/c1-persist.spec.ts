// C1 item 7 (§7.1) and the reload safety net: notes survive a reload, even an immediate one, and work offline.
import { test, expect } from "./fixtures";
import { openFixture } from "./c1-helpers";

test("notes are restored when the same PDF is reopened after a reload", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  const ta = page.locator("textarea.notes-editor");
  await ta.fill("restore me");
  await page.keyboard.press("PageDown"); // page switch flushes immediately
  await page.keyboard.press("PageUp");
  await expect(ta).toHaveValue("restore me");
  await page.reload();
  await openFixture(page, "ko-xelatex.pdf", { goto: false });
  await expect(page.locator("textarea.notes-editor")).toHaveValue("restore me");
});

test("typing then reloading immediately does not lose notes (pagehide safety net)", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  const ta = page.locator("textarea.notes-editor");
  await ta.fill("typed just before reload");
  await page.reload(); // no wait: the 500 ms debounce and IndexedDB commit are still pending
  await openFixture(page, "ko-xelatex.pdf", { goto: false });
  await expect(page.locator("textarea.notes-editor")).toHaveValue("typed just before reload");
  // The recovered snapshot is persisted and the localStorage copy removed.
  await expect
    .poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("pdf-reviewer:pending:"))))
    .toEqual([]);
  await page.reload();
  await openFixture(page, "ko-xelatex.pdf", { goto: false });
  await expect(page.locator("textarea.notes-editor")).toHaveValue("typed just before reload");
});

test("reopening works offline", async ({ page, context, browserName, issues }) => {
  test.skip(browserName !== "chromium", "context.setOffline with service workers is only reliable in Chromium (same as smoke.spec.ts)");
  await page.goto("./");
  await expect(page.locator('.offline-badge[data-state="ready"]')).toBeVisible({ timeout: 60_000 });
  await page.reload(); // controlled by the service worker from now on
  await openFixture(page, "ko-xelatex.pdf", { goto: false });
  await page.locator("textarea.notes-editor").fill("offline note");
  await page.keyboard.press("PageDown");
  await page.keyboard.press("PageUp");

  // The startup update check (release-manifest.json) may race the offline switch; that failure is expected.

  issues.allow.push(/ERR_INTERNET_DISCONNECTED/);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("button", { name: /Open a PDF/ })).toBeVisible();
  await openFixture(page, "ko-xelatex.pdf", { goto: false });
  await expect(page.locator("textarea.notes-editor")).toHaveValue("offline note");
  await context.setOffline(false);
});
