// C1 core flow (§11 C1 items 1, 6, 7): open fixture → select text → Quote → undo → export.
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { fullViewText } from "./c1-helpers";

const KO = resolve(import.meta.dirname, "../fixtures/ko-xelatex.pdf");
const SENTENCE = "이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다.";

async function openKo(page: Page) {
  await page.goto("./");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /Open a PDF/ }).click();
  await (await chooser).setFiles(KO);
  await expect(page.locator(".textLayer [data-pr-item]").first()).toBeAttached({ timeout: 20_000 });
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

test("quote a sentence, undo with one Ctrl+Z, export contract", async ({ page, browserName }) => {
  await openKo(page);
  await selectSentence(page, SENTENCE);
  await page.getByRole("button", { name: /^Quote/ }).click();
  const ta = page.locator("textarea.notes-editor");
  await expect(ta).toHaveValue(/^line 5\n```\n이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다\.\n```\n/);

  // One undo removes the whole insertion (§4.5). WebKit undo is covered by the manual checklist.
  if (browserName === "chromium") {
    await ta.focus();
    await page.keyboard.press("Control+z");
    await expect(ta).toHaveValue("");
    await page.keyboard.press("Control+Shift+z");
    await expect(ta).toHaveValue(/^line 5/);
  }

  // Full view shows the §4.1 output without appending history.
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  const full = await fullViewText(page);
  expect(full).toMatch(/^# review: ko-xelatex\.pdf · sha256:b9894c45 · lineAlgo:1\n---\n\[1p\]\nline 5\n```\n/);
  expect(full).toMatch(
    /\n---\n## Export history\n- \d{4}-\d\d-\d\dT\d\d:\d\d[+-]\d\d:\d\d · \(anonymous\) · sha256:b9894c45\n$/,
  );
});

test("notes persist across reload", async ({ page }) => {
  await openKo(page);
  const ta = page.locator("textarea.notes-editor");
  await ta.click();
  await ta.fill("persist me");
  await page.keyboard.press("PageDown");
  await page.keyboard.press("PageUp");
  // Let the IndexedDB write commit before navigating away.
  await page.waitForTimeout(1000);
  await openKo(page);
  await expect(page.locator("textarea.notes-editor")).toHaveValue("persist me");
});
