// Email version (File ▸ Email version…): plain text for an email to the author, with the PDF's printed LaTeX
// `lineno` numbers when present (fixtures/en-lineno.pdf) and quote-only locations otherwise. Copying it is not an
// export (no history entry, unexported-changes state untouched).
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { fullViewText, openFixture, runMenu } from "./c1-helpers";

/**
 * Select text-layer characters on page 1 covering `sentence` (whitespace-insensitive, lineno margin numbers
 * skipped while matching but still inside the selected range, as with a mouse), then Quote.
 */
async function quote(page: Page, sentence: string) {
  const ok = await page.evaluate((target) => {
    const want = target.replace(/\s+/g, "");
    const layer = document.querySelector('.page[data-page-number="1"] .textLayer');
    if (!layer) return false;
    const map: { node: Text; offset: number }[] = [];
    for (const sp of layer.querySelectorAll<HTMLElement>("[data-pr-item]")) {
      if (/^\s*\d+\s*$/.test(sp.textContent ?? "")) continue;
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
  await page.getByRole("button", { name: /^Quote/ }).click();
}

const ta = (page: Page) => page.locator("textarea.notes-editor");
/** Number of entries in the full view's export history (the preview always adds the would-be entry). */
const historyLines = (full: string) => full.split("## Export history\n")[1].trim().split("\n").length;

async function appendComment(page: Page, text: string) {
  await ta(page).focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(text + "\n\n");
}

test("email version uses printed lineno numbers, and copying it is not an export", async ({ page }) => {
  await openFixture(page, "en-lineno.pdf");
  await ta(page).fill("General: the abstract is missing.\n\n");
  await ta(page).blur();
  await quote(page, "the comparator offset is calibrated once");
  await quote(page, "fixed at exactly one point two volts");
  // Put a comment under each quote block (blocks as the app inserted them, §4.5).
  const blocks = (await ta(page).inputValue()).split(/\n(?=line \d)/).map((b) => b.trim());
  expect(blocks).toHaveLength(3);
  const quoteBlock = (needle: string) => blocks.find((b) => b.startsWith("line ") && b.includes(needle))!;
  await ta(page).fill(
    `${blocks[0]}\n\n${quoteBlock("comparator")}\nSay how often.\n\n${quoteBlock("one point two")}\nGive the tolerance.\n`,
  );

  await page.getByRole("button", { name: "Full view", exact: true }).click();
  const historyBefore = historyLines(await fullViewText(page));
  await page.keyboard.press("Escape");

  await runMenu(page, "file", "file.emailView");
  const dlg = page.getByTestId("email-view");
  await expect(dlg.getByTestId("email-status")).toHaveText(/found on 1 of 1 pages/);
  await expect(dlg.getByTestId("email-text")).toHaveValue(
    [
      "1. p. 1: General: the abstract is missing.",
      "",
      '2. p. 1, l. 2: "the comparator offset is calibrated once"',
      "   Say how often.",
      "",
      '3. p. 1, ll. 9–10: "fixed at exactly one point two volts"',
      "   Give the tolerance.",
      "",
    ].join("\n"),
  );

  // Without printed numbers: quote-only locations.
  await dlg.getByTestId("email-printed").uncheck();
  await expect(dlg.getByTestId("email-text")).toHaveValue(/^2\. p\. 1: "the comparator offset is calibrated once"$/m);

  await dlg.getByTestId("email-copy").click();
  await expect(dlg).toBeHidden();
  // The review file's history is unchanged (copying the email version is not an export).
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  expect(historyLines(await fullViewText(page))).toBe(historyBefore);
});

test("email version of a PDF without line numbers locates comments by quote", async ({ page }) => {
  await openFixture(page, "en-twocol.pdf");
  await quote(page, "We present a fixture paper");
  await appendComment(page, "Too vague.");
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  await page.getByTestId("full-email").click();
  const dlg = page.getByTestId("email-view");
  await expect(dlg.getByTestId("email-status")).toHaveText(/No printed line numbers/);
  await expect(dlg.getByTestId("email-printed")).toBeDisabled();
  await expect(dlg.getByTestId("email-text")).toHaveValue('1. p. 1: "We present a fixture paper"\n   Too vague.\n');
});
