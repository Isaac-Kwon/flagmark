// A PDF opened while another one is loaded replaces it in the same window (§5, owner decision); a PDF dropped
// together with its .synctex.gz (any order) attaches the SyncTeX. Multi-window parts run in Chromium only.
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { FIX, openFixture, runMenu } from "./c1-helpers";

const editor = (page: Page) => page.locator("textarea.notes-editor");
const SENTENCE = "The calibration loop settles within forty clock cycles at every corner.";

/** File ▸ Open PDF… and answer the file chooser with `paths` (multi-select). */
async function openViaMenu(page: Page, paths: string[]) {
  const chooser = page.waitForEvent("filechooser");
  await runMenu(page, "file", "file.open");
  await (await chooser).setFiles(paths);
}

/** Synthetic drop of fixture files (names relative to fixtures/) in the given order. */
async function drop(page: Page, names: string[]) {
  const files = names.map((n) => ({ name: n.split("/").pop()!, b64: readFileSync(FIX(n)).toString("base64") }));
  await page.evaluate((list) => {
    const dt = new DataTransfer();
    for (const f of list) {
      const bytes = Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0));
      const type = f.name.endsWith(".pdf") ? "application/pdf" : f.name.endsWith(".gz") ? "application/gzip" : "text/markdown";
      dt.items.add(new File([bytes], f.name, { type }));
    }
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, files);
}

async function textLayerReady(page: Page, text: RegExp) {
  await expect(page.locator(".page .textLayer").first()).toHaveText(text, { timeout: 20_000 });
}

async function selectAndQuote(page: Page, sentence: string): Promise<string> {
  const ok = await page.evaluate((target) => {
    const want = target.replace(/\s+/g, "");
    for (const layer of document.querySelectorAll(".page .textLayer")) {
      const map: { node: Text; offset: number }[] = [];
      for (const sp of layer.querySelectorAll<HTMLElement>("[data-pr-item]")) {
        const walker = document.createTreeWalker(sp, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
          for (let i = 0; i < n.data.length; i++) if (!/\s/.test(n.data[i])) map.push({ node: n, offset: i });
        }
      }
      const at = map.map((m) => m.node.data[m.offset]).join("").indexOf(want);
      if (at < 0) continue;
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
    }
    return false;
  }, sentence);
  expect(ok).toBe(true);
  await page.getByRole("button", { name: /^Quote/ }).click();
  await expect(editor(page)).toHaveValue(/```/);
  return editor(page).inputValue();
}

// Replacing a PDF right after it opened destroys pdf.js' document while its viewer is still fetching pages
// eagerly; pdf.js then logs "Unable to get page N to initialize viewer: Transport destroyed". Benign (nothing
// is lost; the new document loads normally), so it is allowed here.
test.beforeEach(({ issues }) => {
  issues.allow.push(/Unable to get page \d+ to initialize viewer/, /Transport destroyed/);
});

test("File > Open PDF replaces the open PDF; the old notes come back when it is opened again", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  // Typed right before switching: the debounced write must be flushed for the old document.
  await editor(page).fill("note on A");
  await openViaMenu(page, [FIX("en-twocol.pdf")]);
  await expect(page.locator("div.status")).toHaveText("Opened en-twocol.pdf");
  await expect(editor(page)).toHaveValue("");
  await expect(editor(page)).toBeEditable();
  await expect(page.locator(".pdf-viewer, .pdfViewer").first()).toBeAttached();
  await expect(page.locator(".app")).toHaveCount(1);
  await editor(page).fill("note on B");

  await openViaMenu(page, [FIX("ko-xelatex.pdf")]);
  await expect(editor(page)).toHaveValue("note on A");
  await openViaMenu(page, [FIX("en-twocol.pdf")]);
  await expect(editor(page)).toHaveValue("note on B");
});

test("File > Open PDF with the PDF and its .synctex.gz selected together attaches the SyncTeX", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  await openViaMenu(page, [FIX("synctex/main.synctex.gz"), FIX("synctex/main.pdf")]);
  await expect(page.locator("div.status")).toContainText("SyncTeX loaded", { timeout: 20_000 });
});

test.describe("multi-window", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "synthetic DragEvent with files and multi-window flows are verified in Chromium");

  test("dropping another PDF replaces the document in the same window (no popup)", async ({ page, context }) => {
    await openFixture(page, "ko-xelatex.pdf");
    await editor(page).fill("note on A");
    const popups: Page[] = [];
    context.on("page", (p) => popups.push(p));
    await drop(page, ["en-twocol.pdf"]);
    await expect(editor(page)).toHaveValue("");
    await expect(page.locator("div.status")).toHaveText("Opened en-twocol.pdf");
    await page.waitForTimeout(500);
    expect(popups).toHaveLength(0);
    expect(context.pages()).toHaveLength(1);
    await drop(page, ["ko-xelatex.pdf"]);
    await expect(editor(page)).toHaveValue("note on A");
  });

  for (const order of [["synctex/main.pdf", "synctex/main.synctex.gz"], ["synctex/main.synctex.gz", "synctex/main.pdf"]]) {
    test(`dropping a PDF with its .synctex.gz attaches it to the new document (${order[0].split("/")[1]} first)`, async ({ page }) => {
      await openFixture(page, "ko-xelatex.pdf");
      await drop(page, order);
      await expect(page.locator("div.status")).toContainText("SyncTeX loaded", { timeout: 20_000 });
      await textLayerReady(page, /calibration|Calibration|The/);
      const note = await selectAndQuote(page, SENTENCE);
      expect(note.split("\n")[0]).toMatch(/^line \d+(-\d+)? · src ch\/intro\.tex:\d+/);
    });
  }

  test("a mismatching .synctex.gz dropped with a PDF is ignored with the usual note", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    await drop(page, ["synctex/main.pdf", "synctex/main-mismatch.synctex.gz"]);
    await expect(page.locator("div.status")).toHaveText("synctex mismatch — not used", { timeout: 20_000 });
  });

  test("a detached Notes window closes when another PDF replaces the document; the main window shows both panes again", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    const popupP = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Open Notes in a separate window" }).click();
    const popup = await popupP;
    await expect(popup.locator("textarea.notes-editor")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator(".app.app--single .pane--pdf")).toBeVisible();

    await drop(page, ["en-twocol.pdf"]);
    await expect.poll(() => popup.isClosed(), { timeout: 15_000 }).toBe(true);
    await expect(page.locator(".app.app--single")).toHaveCount(0);
    await expect(editor(page)).toBeVisible();
    await expect(editor(page)).toHaveValue("");

    // A file dropped into a detached window is forwarded to the main window and replaces its document too.
    const popup2P = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Open Notes in a separate window" }).click();
    const popup2 = await popup2P;
    await expect(popup2.locator("textarea.notes-editor")).toBeVisible({ timeout: 10_000 });
    await drop(popup2, ["ko-xelatex.pdf"]);
    await expect.poll(() => popup2.isClosed(), { timeout: 15_000 }).toBe(true);
    await expect(page.locator(".app.app--single")).toHaveCount(0);
    await expect(page.locator("div.status")).toHaveText("Opened ko-xelatex.pdf");
  });
});
