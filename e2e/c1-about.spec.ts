// About dialog (§1, §7.1, §12.2, §12.7) and the generated third-party notices.
import { test, expect } from "./fixtures";
import { openFixture, runMenu } from "./c1-helpers";

test("About dialog from the menubar (Help ▸ About) and the notes pane", async ({ page, request }) => {
  await page.goto("./");
  await runMenu(page, "help", "help.about");
  let dlg = page.getByRole("dialog", { name: /About PDF Reviewer/ });
  await expect(dlg).toBeVisible();
  const version = await page.locator('meta[name="app-version"]').getAttribute("content");
  await expect(dlg).toContainText(`Web version ${version}`);
  await expect(dlg).toContainText("MIT");
  await expect(dlg).toContainText("Copyright (c) 2026 Minjae Isaac Kwon");
  await expect(dlg).toContainText(/never leave this device/);
  await expect(dlg).toContainText(/same domain are not isolated/);
  await expect(dlg).toContainText(/export a \.md file and import it/);
  const href = await dlg.getByRole("link", { name: /Third-party notices/ }).getAttribute("href");
  expect(href).toBe("/pdf-reviewer/THIRD_PARTY_NOTICES.txt");
  const txt = await (await request.get(href!)).text();
  for (const s of ["preact", "@preact/signals", "pdf.js", "cMaps", "Foxit", "Liberation", "OpenJPEG", "qcms", "JBIG2", "ICC"]) {
    expect(txt, s).toContain(s);
  }
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);

  await openFixture(page, "ko-xelatex.pdf", { goto: false });
  await page.getByRole("button", { name: "About" }).click();
  dlg = page.getByRole("dialog", { name: /About PDF Reviewer/ });
  await expect(dlg).toBeVisible();
  await dlg.getByRole("button", { name: "Close" }).click();
  await expect(dlg).toHaveCount(0);
});
