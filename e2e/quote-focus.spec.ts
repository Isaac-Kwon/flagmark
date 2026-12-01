// After Quote the caret lands in the notes editor on the line below the quote block (both editors).
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openFixture } from "./c1-helpers";

const SENTENCE = "이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다.";

async function selectSentence(page: Page) {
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
  }, SENTENCE);
  expect(ok).toBe(true);
}

test("Markdown: Quote button puts the caret below the block and typing continues there", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  await selectSentence(page);
  await page.getByRole("button", { name: /^Quote/ }).click();
  const ta = page.locator("textarea.notes-editor");
  await expect(ta).toHaveValue(/```\n\n$/);
  await expect(ta).toBeFocused();
  const [value, caret] = await ta.evaluate((el: HTMLTextAreaElement) => [el.value, el.selectionStart, el.selectionEnd] as const).then(([v, s, e]) => [v, s === e ? s : -1] as const);
  expect(caret).toBe(value.length - 1);
  await page.keyboard.type("my comment");
  await expect(ta).toHaveValue(/```\nmy comment\n$/);
});

test("Markdown: the Alt+Q key also moves focus to the notes", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  await selectSentence(page);
  await page.keyboard.press("Alt+q");
  const ta = page.locator("textarea.notes-editor");
  await expect(ta).toBeFocused();
  await page.keyboard.type("via key");
  await expect(ta).toHaveValue(/```\nvia key\n$/);
});

test("Formatted: caret sits below the quote card and typing continues there", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  const toggle = page.getByTestId("notes-pretty");
  await toggle.click();
  await expect(page.locator(".notes-cm .cm-content")).toBeVisible({ timeout: 10_000 });
  await selectSentence(page);
  await page.getByRole("button", { name: /^Quote/ }).click();
  await expect(page.locator(".notes-cm .cm-quote-card")).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".notes-cm"))).toBe(true);
  await page.keyboard.type("my comment");
  // The comment is the last line, below the (still rendered) card.
  // (the note ends with one empty line after the block, so the comment is the second-to-last line)
  const lines = () => page.locator(".notes-cm .cm-content > .cm-line").allTextContents();
  await expect.poll(async () => (await lines()).at(-2)).toBe("my comment");
  await expect(page.locator(".notes-cm .cm-quote-card")).toHaveCount(1);
});
