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
  const info = dlg.getByTestId("about-info");
  await expect(info).toContainText("Minjae Isaac Kwon");
  await expect(info).toContainText("Dipartimento di Fisica, Università degli Studi di Torino");
  await expect(info.getByRole("link", { name: "https://www.isaack.dev" })).toHaveAttribute("href", "https://www.isaack.dev");
  await expect(dlg.getByTestId("about-info-version")).toContainText(version!);
  const build = (await page.locator('meta[name="app-build"]').getAttribute("content"))!.slice(0, 7);
  await expect(dlg.getByTestId("about-build")).toContainText(new RegExp(`^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2} · ${build}$`));
  // The commit row is the git SHA (separate from the build id, a content hash), linked to GitHub.
  const commit = (await page.locator('meta[name="app-commit"]').getAttribute("content"))!;
  expect(commit).toMatch(/^[0-9a-f]{40}$/);
  const commitLink = dlg.getByTestId("about-commit").getByRole("link");
  await expect(commitLink).toHaveText(commit.slice(0, 7));
  await expect(commitLink).toHaveAttribute("href", `https://github.com/Isaac-Kwon/pdf-reviewer/commit/${commit}`);
  const oss = dlg.getByTestId("about-oss");
  await expect(oss.getByRole("row", { name: /^preact 11\./ })).toContainText("MIT");
  await expect(oss.getByRole("row", { name: /^pdf\.js \(pdfjs-dist\)/ })).toContainText("Apache-2.0");
  await expect(oss.getByRole("row", { name: /^Pretendard/ })).toContainText("OFL-1.1");
  await expect(dlg.getByTestId("about-star")).toHaveAttribute("src", /^https:\/\/ghbtns\.com\/github-btn\.html\?user=Isaac-Kwon&repo=pdf-reviewer&type=star/);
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
