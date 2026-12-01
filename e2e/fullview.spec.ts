// Full view (§8): Formatted / Markdown modes and their default setting, the split beside the per-page editor in a
// detached Notes window, the three-pane main window (PDF | page notes | full view), the full-view window
// (?view=full) with page navigation in both directions, and the offline badge never covering the Notes footer in a
// Notes-only window.
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { fullViewText, notesPageLabel, openFixture, openSettingsDialog, pdfPageInput, runMenu } from "./c1-helpers";

const PDF = "ko-xelatex.pdf";
const ta = (page: Page) => page.locator("textarea.notes-editor");

/** Notes on pages 1..n through the real editor (`fill` = one input event per page). */
async function writeNotes(page: Page, texts: string[]) {
  for (const [i, text] of texts.entries()) {
    await ta(page).fill(text);
    if (i < texts.length - 1) {
      await ta(page).press("PageDown");
      await expect(notesPageLabel(page)).toHaveText(new RegExp(`^${i + 2}p`));
    }
  }
}

const long = (p: number) => [`# Page ${p} heading`, "", ...Array.from({ length: 25 }, (_, i) => `- point ${i + 1} on **page ${p}**`)].join("\n");

function intersects(a: { x: number; y: number; width: number; height: number }, b: typeof a): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Top of `el` relative to the visible area of its scroller (0 = at the top edge). */
async function offsetInScroller(el: Locator, scroller: string): Promise<number> {
  return el.evaluate((node, sel) => {
    const box = node.closest(sel)!.getBoundingClientRect();
    return node.getBoundingClientRect().top - box.top;
  }, scroller);
}

/** Formatted mode renders only the visible part (CodeMirror): scroll until page `p`'s heading row exists. */
async function revealHead(fv: Locator, p: number): Promise<Locator> {
  const head = fv.locator(`.cm-fv-page[data-page="${p}"]`);
  const sc = fv.locator(".cm-scroller");
  for (let y = 0; y < 20_000 && (await head.count()) === 0; y += 250) {
    await sc.evaluate((el, top) => (el.scrollTop = top), y);
    await fv.page().waitForTimeout(40);
  }
  return head;
}

test("full view dialog: Formatted by default, Markdown switch, default from Settings, go to page", async ({ page }) => {
  await openFixture(page, PDF);
  await writeNotes(page, ["# Title one\n\nSome **bold** text.", "second page note"]);

  await page.getByRole("button", { name: "Full view", exact: true }).click();
  const fv = page.locator('[data-testid="fullview"][data-variant="dialog"]');
  await expect(fv).toHaveAttribute("data-mode", "formatted");
  // Live-preview look: page heading rows, rendered heading and bold, Markdown markers hidden.
  await expect(fv.locator(".cm-fv-page")).toHaveCount(2, { timeout: 10_000 });
  await expect(fv.locator(".cm-md-h1").filter({ hasText: "Title one" })).toBeVisible();
  await expect(fv.locator(".cm-md-strong")).toHaveText("bold");
  // The current page (2) is highlighted.
  await expect(fv.locator('.cm-fv-page.is-current[data-page="2"]')).toBeVisible();

  // Markdown: the exact output text.
  const text = await fullViewText(page);
  expect(text).toMatch(/^# review: ko-xelatex\.pdf · sha256:b9894c45 · lineAlgo:1\n---\n\[1p\]\n# Title one\n\nSome \*\*bold\*\* text\.\n\n---\n\[2p\]\nsecond page note\n\n---\n## Export history\n/);

  // Go to page from a section: closes the dialog and switches Notes + PDF.
  await fv.locator('[data-testid="fv-goto"][data-page="1"]').click();
  await expect(fv).toHaveCount(0);
  await expect(notesPageLabel(page)).toHaveText(/^1p/);
  await expect(pdfPageInput(page)).toHaveValue("1");

  // Settings ▸ Full view opens in: Markdown. The per-page editor mode is independent.
  await openSettingsDialog(page);
  await expect(page.getByTestId("set-fullview-mode")).toHaveValue("formatted");
  await page.getByTestId("set-fullview-mode").selectOption("markdown");
  await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("notes-pretty")).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  await expect(fv).toHaveAttribute("data-mode", "markdown");
  await expect(fv.locator('.fv-sec.is-current[data-page="1"]')).toBeVisible();
  // Raw mode: clicking the [Np] marker goes to that page too.
  await fv.locator('.fv-sec[data-page="2"] .fv-marker').click();
  await expect(fv).toHaveCount(0);
  await expect(notesPageLabel(page)).toHaveText(/^2p/);

  // Stored in the shared settings (survives reloads, read by every window).
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:settings") ?? "{}").fullViewFormatted)).toBe(false);
});

test("three-pane full view: Email toggle shows the email version in place of the review, and back", async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await openFixture(page, PDF);
  // The empty editor explains page comments vs. comments on quoted lines.
  await expect(ta(page)).toHaveAttribute("placeholder", /page comment/);
  await writeNotes(page, ["Figures are hard to read.", long(2)]);
  await runMenu(page, "view", "view.fullViewSplit");
  const fv = page.locator('[data-testid="fullview"][data-variant="split"]');
  await expect(fv.locator('.cm-fv-page.is-current[data-page="2"]')).toBeVisible({ timeout: 10_000 });

  const toggle = fv.getByTestId("fullview-email-toggle");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(fv).toHaveAttribute("data-mode", "email");
  // The Markdown | Formatted switch and the page tools step aside; the email text replaces the review.
  await expect(fv.getByTestId("fullview-mode")).toHaveCount(0);
  await expect(fv.getByTestId("fullview-follow")).toHaveCount(0);
  const body = fv.locator(".fv-email-text");
  await expect(body).toContainText("Figures are hard to read.");
  await expect(body).toContainText("point 25 on **page 2**");
  await expect(fv.getByTestId("fullview-email-copy")).toBeEnabled();
  // The pane has the same options as the dialog (shared settings): group by page.
  await expect(body).toContainText("1. p. 1: Figures are hard to read.");
  await fv.getByTestId("fullview-email-group").check();
  await expect(body).toContainText("Page 1\n\n1. Figures are hard to read.");
  await expect(body).toContainText("Page 2\n\n2. ");
  await fv.getByTestId("fullview-email-group").uncheck();
  await expect(fv.getByTestId("fullview-email-lines")).toHaveValue("printed");
  // Format… opens the email dialog with the format editor.
  await fv.getByTestId("fullview-email-format").click();
  await expect(page.getByTestId("email-view")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("email-view")).toHaveCount(0);

  // Back to the review: Formatted again, following the current page.
  await toggle.click();
  await expect(fv).toHaveAttribute("data-mode", "formatted");
  await expect(fv.locator('.cm-fv-page.is-current[data-page="2"]')).toBeVisible({ timeout: 10_000 });
});

test("three panes in one window: PDF | page notes | full view, resizable, go to page, hide / show", async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await openFixture(page, PDF);
  await writeNotes(page, [long(1), long(2)]);
  const fv = page.locator('[data-testid="fullview"][data-variant="split"]');
  // Off by default: the usual two panes.
  await expect(page.locator(".app.app--three")).toHaveCount(0);
  await expect(fv).toHaveCount(0);

  // View ▸ Full view beside notes turns the third pane on (remembered in settings).
  await runMenu(page, "view", "view.fullViewSplit");
  await expect(page.locator(".app.app--three")).toBeVisible();
  await expect(fv).toBeVisible();
  await expect(page.getByTestId("notes-split-toggle")).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:settings") ?? "{}").threePane)).toBe(true);
  const boxes = async () => {
    const [pdf, notesPane, full] = await Promise.all([".pane--pdf", ".pane--notes", ".pane--full"].map((s) => page.locator(s).boundingBox()));
    return { pdf: pdf!, notes: notesPane!, full: full! };
  };
  const b = await boxes();
  expect(b.pdf.x + b.pdf.width).toBeLessThanOrEqual(b.notes.x + 1);
  expect(b.notes.x + b.notes.width).toBeLessThanOrEqual(b.full.x + 1);
  expect(b.full.width).toBeGreaterThan(250);
  // Follows the current page.
  await expect(fv.locator('.cm-fv-page.is-current[data-page="2"]')).toBeVisible({ timeout: 10_000 });

  // The divider between notes and full view drags.
  const div = page.locator('.resizer[data-divider="notes"]');
  const d = (await div.boundingBox())!;
  await page.mouse.move(d.x + 2, d.y + d.height / 2);
  await page.mouse.down();
  await page.mouse.move(d.x - 150, d.y + d.height / 2, { steps: 5 });
  await page.mouse.up();
  const b2 = await boxes();
  expect(b2.full.width).toBeGreaterThan(b.full.width + 100);
  expect(Math.abs(b2.pdf.width - b.pdf.width)).toBeLessThan(3);

  // Go to page from the full view: notes and PDF switch.
  await (await revealHead(fv, 1)).getByTestId("fv-goto").click();
  await expect(notesPageLabel(page)).toHaveText(/^1p/);
  await expect(pdfPageInput(page)).toHaveValue("1");

  // Hide from the full view's own bar, show again from the Notes toolbar.
  await page.getByTestId("fullview-hide").click();
  await expect(fv).toHaveCount(0);
  await expect(page.locator(".app.app--three")).toHaveCount(0);
  await page.getByTestId("notes-split-toggle").click();
  await expect(fv).toBeVisible();
  // The detached-Notes split setting is separate.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:settings") ?? "{}").notesFullViewSplit)).not.toBe(false);
});

test.describe("multi-window", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "multi-window flows are verified in Chromium (detach.spec.ts)");

  async function detachNotes(page: Page): Promise<Page> {
    const popupP = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Open Notes in a separate window" }).click();
    const popup = await popupP;
    await expect(ta(popup)).toBeVisible({ timeout: 10_000 });
    return popup;
  }

  test("detached Notes: full view beside the editor, follows the page, go to page, hide / show", async ({ page }) => {
    await openFixture(page, PDF);
    await writeNotes(page, [long(1), long(2), long(3)]);
    await ta(page).press("PageUp");
    await ta(page).press("PageUp");
    await expect(notesPageLabel(page)).toHaveText(/^1p/);

    const popup = await detachNotes(page);
    await popup.setViewportSize({ width: 1120, height: 820 });
    // The main window keeps one full-width PDF pane (no two-pane grid); the popup shows one Notes pane, split inside.
    await expect(page.locator(".app.app--single .pane--pdf")).toBeVisible();
    await expect(popup.locator(".app.app--single .pane--notes")).toBeVisible();
    const paneW = await popup.locator(".pane--notes").evaluate((el) => [el.getBoundingClientRect().width, window.innerWidth]);
    expect(paneW[0]).toBeGreaterThanOrEqual(paneW[1] - 2);
    await expect(popup.locator(".pane--pdf")).toHaveCount(0);

    const split = popup.getByTestId("notes-split");
    await expect(split).toHaveAttribute("data-split", "on");
    const fv = popup.locator('[data-testid="fullview"][data-variant="split"]');
    await expect(fv).toBeVisible();
    // CodeMirror renders the visible part: the current page (1) is there and highlighted.
    await expect(fv.locator('.cm-fv-page.is-current[data-page="1"]')).toBeVisible({ timeout: 10_000 });
    // Half / half side by side.
    const [ed, full] = await Promise.all([popup.locator(".notes-split > .notes").boundingBox(), fv.boundingBox()]);
    expect(ed!.x + ed!.width).toBeLessThanOrEqual(full!.x + 2);
    expect(Math.abs(ed!.width - full!.width)).toBeLessThan(40);

    // Follows the current page: PageDown in the editor highlights and scrolls to page 2.
    await ta(popup).click();
    await ta(popup).press("PageDown");
    await expect(notesPageLabel(popup)).toHaveText(/^2p/);
    const head2 = fv.locator('.cm-fv-page.is-current[data-page="2"]');
    await expect(head2).toBeVisible();
    await expect.poll(() => offsetInScroller(head2, ".cm-scroller")).toBeLessThan(60);

    // Stays in sync while typing.
    await ta(popup).press("Control+End");
    await ta(popup).pressSequentially("\nlive edit");
    await expect(fv.locator(".cm-line").filter({ hasText: "live edit" })).toBeVisible();

    // Go to page from the full view half: the editor and the main window's PDF switch.
    await (await revealHead(fv, 1)).getByTestId("fv-goto").click();
    await expect(notesPageLabel(popup)).toHaveText(/^1p/);
    await expect(pdfPageInput(page)).toHaveValue("1");
    // Go ▸ "Current page in the full view" (menubar of the Notes window) after scrolling away.
    const head1 = fv.locator('.cm-fv-page.is-current[data-page="1"]');
    await expect(head1).toBeVisible();
    await fv.locator(".cm-scroller").evaluate((el) => (el.scrollTop = el.scrollHeight));
    await runMenu(popup, "go", "go.fullViewCurrent");
    await expect.poll(() => offsetInScroller(head1, ".cm-scroller")).toBeLessThan(60);

    // Narrow window: stacked (editor on top).
    await popup.setViewportSize({ width: 560, height: 820 });
    const [ed2, full2] = await Promise.all([popup.locator(".notes-split > .notes").boundingBox(), fv.boundingBox()]);
    expect(ed2!.y + ed2!.height).toBeLessThanOrEqual(full2!.y + 2);

    // Hide / show (remembered in settings).
    await popup.getByTestId("notes-split-toggle").click();
    await expect(fv).toHaveCount(0);
    await expect(split).toHaveAttribute("data-split", "off");
    expect(await popup.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:settings") ?? "{}").notesFullViewSplit)).toBe(false);
    await popup.getByTestId("notes-split-toggle").click();
    await expect(fv).toBeVisible();
  });

  test("offline badge never covers the Notes footer in a detached Notes window", async ({ page }) => {
    await openFixture(page, PDF);
    const popup = await detachNotes(page);
    const badge = popup.locator(".offline-badge");
    await expect(badge).toBeVisible({ timeout: 60_000 });
    for (const size of [{ width: 1120, height: 820 }, { width: 560, height: 820 }, { width: 420, height: 700 }]) {
      await popup.setViewportSize(size);
      const b = (await badge.boundingBox())!;
      for (const btn of await popup.locator(".notes-foot button").all()) {
        if (!(await btn.isVisible())) continue;
        const r = (await btn.boundingBox())!;
        expect(intersects(b, r), `badge overlaps ${await btn.getAttribute("aria-label") ?? await btn.textContent()} at ${size.width}px`).toBe(false);
      }
      const copy = (await popup.locator(".notes-foot").getByRole("button", { name: "Copy" }).boundingBox())!;
      expect(intersects(b, copy)).toBe(false);
    }
  });

  test("full-view window: go to page moves the main window, follows and jumps to its page, closes with it", async ({ page, context }) => {
    await openFixture(page, PDF);
    await writeNotes(page, [long(1), long(2), long(3)]);
    await expect(notesPageLabel(page)).toHaveText(/^3p/);

    const popupP = page.waitForEvent("popup");
    await runMenu(page, "view", "view.fullViewWindow");
    const viewer = await popupP;
    await viewer.setViewportSize({ width: 820, height: 700 });
    await expect(viewer).toHaveURL(/\?view=full&session=/);
    const fv = viewer.locator('[data-testid="fullview"][data-variant="window"]');
    await expect(fv).toBeVisible({ timeout: 10_000 });
    // A single window with only the full view: no menubar, no panes, read-only.
    await expect(viewer.locator(".menubar, .pane--pdf, .pane--notes, textarea")).toHaveCount(0);
    await expect(viewer.getByTestId("fullview-page")).toHaveText(/^3p/);
    // Follows from the start: the main window's page (3) is shown and highlighted.
    await expect(fv.locator('.cm-fv-page.is-current[data-page="3"]')).toBeVisible({ timeout: 10_000 });
    // The main window keeps its two-pane layout.
    await expect(page.locator(".app.app--single")).toHaveCount(0);

    // (a) Go to page in the full-view window -> main window's Notes and PDF.
    await (await revealHead(fv, 2)).getByTestId("fv-goto").click();
    await expect(notesPageLabel(page)).toHaveText(/^2p/);
    await expect(pdfPageInput(page)).toHaveValue("2");
    await expect(viewer.getByTestId("fullview-page")).toHaveText(/^2p/);
    // Clicking a section heading does the same.
    await (await revealHead(fv, 1)).locator(".cm-fv-page-label").click();
    await expect(notesPageLabel(page)).toHaveText(/^1p/);
    await ta(page).click();
    await ta(page).press("PageDown");
    await expect(notesPageLabel(page)).toHaveText(/^2p/);

    // (b) Follow: a page switch in the main window scrolls the full view to that page.
    await ta(page).click();
    await ta(page).press("PageDown");
    await expect(viewer.getByTestId("fullview-page")).toHaveText(/^3p/);
    const head3 = fv.locator('.cm-fv-page.is-current[data-page="3"]');
    await expect(head3).toBeVisible();
    await expect.poll(() => offsetInScroller(head3, ".cm-scroller")).toBeLessThan(60);

    // Edits in the main window show up live.
    await ta(page).press("Control+End");
    await ta(page).pressSequentially("\nfrom main");
    await expect(fv.locator(".cm-line").filter({ hasText: "from main" })).toBeVisible();

    // Follow off: no automatic scroll; "Current page" jumps to the main window's page.
    await viewer.getByTestId("fullview-follow").click();
    await expect(viewer.getByTestId("fullview-follow")).toHaveAttribute("aria-pressed", "false");
    await ta(page).press("PageUp");
    await ta(page).press("PageUp");
    await expect(viewer.getByTestId("fullview-page")).toHaveText(/^1p/);
    const head1 = fv.locator('.cm-fv-page[data-page="1"]');
    await viewer.waitForTimeout(300);
    expect(await head1.isVisible() ? await offsetInScroller(head1, ".cm-scroller") : -999).toBeLessThan(-100);
    await viewer.getByTestId("fullview-current").click();
    await expect.poll(() => offsetInScroller(head1, ".cm-scroller")).toBeLessThan(60);
    await viewer.getByTestId("fullview-follow").click();

    // Markdown mode in the window works the same way.
    await viewer.getByTestId("fullview-mode").click();
    await expect(fv).toHaveAttribute("data-mode", "markdown");
    await fv.locator('[data-testid="fv-goto"][data-page="2"]').click();
    await expect(pdfPageInput(page)).toHaveValue("2");
    await expect(fv.locator('.fv-sec.is-current[data-page="2"]')).toBeVisible();

    // Reopening focuses the existing window instead of opening another one.
    const pagesBefore = context.pages().length;
    await runMenu(page, "view", "view.fullViewWindow");
    await page.waitForTimeout(500);
    expect(context.pages().length).toBe(pagesBefore);
    expect(viewer.isClosed()).toBe(false);

    // Closing the main window closes the full-view window.
    const closed = viewer.waitForEvent("close", { timeout: 8_000 });
    await page.close();
    await closed;
  });
});
