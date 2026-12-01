// Pane detachment and multi-window sessions (§5, §11 C1 item 5).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

const FIX = (name: string) => resolve(import.meta.dirname, "../fixtures", name);
const SENTENCE = "이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다.";
const QUOTED = /^line 5\n```\n이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다\.\n```\n/;

test.skip(({ browserName }) => browserName !== "chromium", "multi-window flows are verified in Chromium");

async function openPdf(page: Page, name = "ko-xelatex.pdf") {
  await page.goto("./");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /Open a PDF/ }).click();
  await (await chooser).setFiles(FIX(name));
  await expect(page.locator(".textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });
}

/** The pane left in the main window must span the whole viewport width (§5). */
async function expectFullWidth(page: Page, selector: string) {
  const w = await page.locator(selector).evaluate((el) => [el.getBoundingClientRect().width, window.innerWidth]);
  expect(w[0]).toBeGreaterThanOrEqual(w[1] - 2);
}

async function detachNotes(page: Page): Promise<Page> {
  const popupP = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Open Notes in a separate window" }).click();
  const popup = await popupP;
  await expect(popup.locator("textarea.notes-editor")).toBeVisible({ timeout: 10_000 });
  // The PDF pane now uses the whole main window.
  await expect(page.locator(".app.app--single .pane--pdf")).toBeVisible();
  await expectFullWidth(page, ".app.app--single .pane--pdf");
  await expect(page.locator("textarea.notes-editor")).toHaveCount(0);
  return popup;
}

/** Select text-layer characters on page 1 covering `sentence` (whitespace-insensitive). */
async function selectSentence(page: Page, sentence: string) {
  const ok = await page.evaluate((target) => {
    const want = target.replace(/\s+/g, "");
    const layer = document.querySelector('.page[data-page-number="1"] .textLayer');
    if (!layer) return false;
    const map: { node: Text; offset: number }[] = [];
    for (const sp of layer.querySelectorAll<HTMLElement>("[data-pr-item]")) {
      const walker = document.createTreeWalker(sp, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
        for (let i = 0; i < n.data.length; i++) if (!/\s/.test(n.data[i])) map.push({ node: n, offset: i });
      }
    }
    const flat = map.map((m) => m.node.data[m.offset]).join("");
    const at = flat.indexOf(want);
    if (at < 0) return false;
    const a = map[at];
    const b = map[at + want.length - 1];
    const r = document.createRange();
    r.setStart(a.node, a.offset);
    r.setEnd(b.node, b.offset + 1);
    const sel = getSelection()!;
    sel.removeAllRanges();
    sel.addRange(r);
    b.node.parentElement?.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    return true;
  }, sentence);
  expect(ok).toBe(true);
}

const pdfPage = (page: Page) => page.locator("input.prPageInput");
const notesPage = (page: Page) => page.locator(".notes-page");

test("detached Notes: page keys drive the main PDF, quotes land undoably, closing re-attaches", async ({ page }) => {
  await openPdf(page);
  const popup = await detachNotes(page);
  const ta = popup.locator("textarea.notes-editor");

  // PageDown in the detached editor switches the note and moves the PDF in the main window (§6).
  await ta.click();
  await popup.keyboard.press("PageDown");
  await expect(notesPage(popup)).toHaveText(/^2p/);
  await expect(pdfPage(page)).toHaveValue("2");
  await ta.pressSequentially("note on two");
  await popup.keyboard.press("PageUp");
  await expect(notesPage(popup)).toHaveText(/^1p/);
  await expect(pdfPage(page)).toHaveValue("1");

  // Quote in the main window -> inserted by the Notes window into its own textarea.
  await selectSentence(page, SENTENCE);
  await page.getByRole("button", { name: /^Quote/ }).click();
  await expect(ta).toHaveValue(QUOTED);
  // One undo in the Notes window removes the whole insertion (§4.5).
  await ta.focus();
  await popup.keyboard.press("Control+z");
  await expect(ta).toHaveValue("");
  await popup.keyboard.press("Control+Shift+z");
  await expect(ta).toHaveValue(QUOTED);

  // Closing the detached window restores the two-pane layout with the same notes.
  await popup.close();
  const mainTa = page.locator("textarea.notes-editor");
  await expect(mainTa).toBeVisible({ timeout: 5_000 });
  await expect(page.locator(".app.app--single")).toHaveCount(0);
  await expect(mainTa).toHaveValue(QUOTED);
  await mainTa.click();
  await page.keyboard.press("PageDown");
  await expect(mainTa).toHaveValue("note on two");
});

test("Attach button in the detached window restores the layout", async ({ page }) => {
  await openPdf(page);
  const popup = await detachNotes(page);
  const closed = popup.waitForEvent("close");
  await popup.getByRole("button", { name: /Attach/ }).click();
  await closed;
  await expect(page.locator("textarea.notes-editor")).toBeVisible({ timeout: 5_000 });
});

test("main window reload: the detached window reconnects and hands the document back", async ({ page }) => {
  await openPdf(page);
  const popup = await detachNotes(page);
  const ta = popup.locator("textarea.notes-editor");
  await ta.click();
  await ta.pressSequentially("typed before reload");

  await page.reload();
  // The layout stays detached and the PDF comes back without picking the file again.
  await expect(page.locator(".app.app--single .pane--pdf .textLayer [data-pr-item]").first()).toBeAttached({
    timeout: 20_000,
  });
  await expect(page.locator("textarea.notes-editor")).toHaveCount(0);

  // Still linked after the 5 s close grace period.
  await page.waitForTimeout(6_000);
  expect(popup.isClosed()).toBe(false);
  await ta.click();
  await popup.keyboard.press("PageDown");
  await expect(pdfPage(page)).toHaveValue("2");
  await popup.keyboard.press("PageUp");
  await expect(pdfPage(page)).toHaveValue("1");

  // Notes typed in the detached window survived in the main window's state.
  await popup.close();
  await expect(page.locator("textarea.notes-editor")).toHaveValue("typed before reload", { timeout: 5_000 });
});

test("main window close: the detached window closes itself", async ({ page }) => {
  await openPdf(page);
  const popup = await detachNotes(page);
  const closed = popup.waitForEvent("close", { timeout: 7_000 });
  await page.close();
  await closed;
});

test("detached PDF: quoting there inserts into the main window's Notes", async ({ page }) => {
  await openPdf(page);
  const popupP = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Open the PDF in a separate window" }).click();
  const popup = await popupP;
  // Same document, loaded from the transferred Blob.
  await expect(popup.locator(".textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });
  await expect(page.locator(".app.app--single textarea.notes-editor")).toBeVisible();
  await expectFullWidth(page, ".app.app--single .pane--notes");

  await selectSentence(popup, SENTENCE);
  await popup.getByRole("button", { name: /^Quote/ }).click();
  await expect(page.locator("textarea.notes-editor")).toHaveValue(QUOTED);

  // PageDown in the main Notes editor moves the detached PDF.
  await page.locator("textarea.notes-editor").click();
  await page.keyboard.press("PageDown");
  await expect(pdfPage(popup)).toHaveValue("2");

  await popup.close();
  await expect(page.locator(".pane--pdf .textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });
});

test("windows of different documents do not interfere", async ({ page, context }) => {
  await openPdf(page);
  const popup = await detachNotes(page);

  const other = await context.newPage();
  await openPdf(other, "en-twocol.pdf");
  const otherTa = other.locator("textarea.notes-editor");
  await otherTa.click();
  await other.keyboard.press("PageDown");
  await other.keyboard.press("PageDown");
  await expect(notesPage(other)).toHaveText(/^3p/);

  // Session 1 is untouched by session 2 and vice versa.
  await expect(notesPage(popup)).toHaveText(/^1p/);
  await expect(pdfPage(page)).toHaveValue("1");
  await popup.locator("textarea.notes-editor").click();
  await popup.keyboard.press("PageDown");
  await expect(pdfPage(page)).toHaveValue("2");
  await page.waitForTimeout(500);
  await expect(notesPage(other)).toHaveText(/^3p/);
  await expect(other.locator("textarea.notes-editor")).toBeVisible();
  await other.close();
});

test("dropping another PDF opens it in a new window with its own session", async ({ page }) => {
  await openPdf(page);
  const b64 = readFileSync(FIX("en-twocol.pdf")).toString("base64");
  const dt = await page.evaluateHandle((data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const t = new DataTransfer();
    t.items.add(new File([bytes], "en-twocol.pdf", { type: "application/pdf" }));
    return t;
  }, b64);
  const popupP = page.waitForEvent("popup");
  await page.dispatchEvent("body", "drop", { dataTransfer: dt });
  const win = await popupP;
  await expect(win.locator(".textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });
  await expect(win.locator("textarea.notes-editor")).toBeEditable();
  await expect(win).toHaveURL(/\/pdf-reviewer\/$/);
  // The first window keeps its document.
  await expect(page.locator(".textLayer [data-pr-item]").first()).toBeAttached();
  const names = await Promise.all([page, win].map((p) => p.evaluate(() => document.querySelector(".textLayer")?.textContent?.slice(0, 20))));
  expect(names[0]).not.toEqual(names[1]);
});
