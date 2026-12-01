// C1 item 10 (§3): an external link in the PDF opens a new window; the app window never navigates.
import { test, expect } from "./fixtures";
import { openFixture } from "./c1-helpers";

test("clicking an external PDF link does not navigate the app window", async ({ page, context }) => {
  // Never touch the network: answer the link target locally.
  await context.route("https://example.invalid/**", (r) => r.fulfill({ contentType: "text/html", body: "<title>external</title>external" }));
  await openFixture(page, "link.pdf", { text: false });
  await page.locator("textarea.notes-editor").fill("still here");
  const appUrl = page.url();

  const link = page.locator('.annotationLayer a[href^="https://example.invalid/"]');
  await expect(link).toBeVisible({ timeout: 20_000 });
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /noopener/);
  const popup = context.waitForEvent("page", { timeout: 5_000 }).catch(() => null);
  await link.click();
  const opened = await popup;
  if (opened) await opened.close();

  expect(page.url()).toBe(appUrl);
  await expect(page.locator("textarea.notes-editor")).toHaveValue("still here");
  await expect(page.locator(".pdfViewer")).toBeVisible();
});
