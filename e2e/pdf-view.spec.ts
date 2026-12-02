// PDF view: "Fit width" must not make the page jitter left/right; page-at-a-time scrolling; two-page spreads.
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { notesPageLabel, openFixture, pdfPageInput, runMenu } from "./c1-helpers";

const PAGE_NUMBERS = (page: Page) =>
  page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>(".pdfViewer .page")).map((p) => Number(p.dataset.pageNumber)));

/** Force classic (always taking space) scrollbars so the scrollbar-toggle feedback loop can happen in headless browsers. */
async function classicScrollbars(page: Page) {
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(".prPdf__container::-webkit-scrollbar{width:15px;height:15px;background:#ccc}.prPdf__container::-webkit-scrollbar-thumb{background:#888}");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}

test("Fit width stays put when the vertical scrollbar would toggle (no left/right jitter)", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await openFixture(page, "link.pdf"); // one A4 page: its fitted height is within a scrollbar width of the pane
  await classicScrollbars(page);
  await runMenu(page, "view", "view.fitWidth");
  await page.waitForTimeout(300);
  const probe = () =>
    page.evaluate(() => {
      const c = document.querySelector<HTMLElement>(".prPdf__container")!;
      return { ch: c.clientHeight, sh: c.scrollHeight };
    });
  const { ch: ch0, sh: sh0 } = await probe();
  const h0 = page.viewportSize()!.height;
  // Walk the pane height across the fitted page height: somewhere in there the scrollbar flips on and off.
  for (let target = sh0 - 50; target <= sh0 + 50; target += 5) {
    await page.setViewportSize({ width: 1280, height: Math.max(400, h0 + (target - ch0)) });
    await page.waitForTimeout(120);
    const lefts = await page.evaluate(async () => {
      const out = new Set<string>();
      for (let i = 0; i < 12; i++) {
        const r = document.querySelector<HTMLElement>(".pdfViewer .page")!.getBoundingClientRect();
        out.add(`${r.left.toFixed(1)}/${r.width.toFixed(1)}`);
        await new Promise((res) => setTimeout(res, 40));
      }
      return [...out];
    });
    expect(lefts, `pane height target ${target}`).toHaveLength(1);
  }
});

test.describe("page scroll mode", () => {
  test("one page shown; PageDown / PageUp turn exactly one page; wheel turns at the page end", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openFixture(page, "ko-xelatex.pdf");
    await runMenu(page, "view", "view.scrollContinuous");
    await expect.poll(() => PAGE_NUMBERS(page)).toEqual([1]);
    const container = page.locator(".prPdf__container");
    await container.focus();
    await page.keyboard.press("PageDown");
    await expect.poll(() => PAGE_NUMBERS(page)).toEqual([2]);
    await expect(pdfPageInput(page)).toHaveValue("2");
    await expect(notesPageLabel(page)).toHaveText(/^2p/);
    await page.keyboard.press("PageDown");
    await expect.poll(() => PAGE_NUMBERS(page)).toEqual([3]);
    await page.keyboard.press("PageUp");
    await expect.poll(() => PAGE_NUMBERS(page)).toEqual([2]);
    await expect(notesPageLabel(page)).toHaveText(/^2p/);

    // Wheel: scrolls inside the (fit-width, taller than the pane) page first, then a new gesture turns the page.
    const box = (await container.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 4000);
    await page.waitForTimeout(400);
    await expect.poll(() => PAGE_NUMBERS(page)).toEqual([2]);
    await page.mouse.wheel(0, 200);
    await expect.poll(() => PAGE_NUMBERS(page)).toEqual([3]);
    await expect(notesPageLabel(page)).toHaveText(/^3p/);
    await page.waitForTimeout(400);
    await page.mouse.wheel(0, -200);
    await expect.poll(() => PAGE_NUMBERS(page)).toEqual([2]);

    // Back to continuous: all pages are laid out again at the same position.
    await runMenu(page, "view", "view.scrollContinuous");
    await expect.poll(async () => (await PAGE_NUMBERS(page)).length).toBe(5);
    await expect(notesPageLabel(page)).toHaveText(/^2p/);
  });

  test("the setting persists across a reload", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    await runMenu(page, "view", "view.scrollContinuous");
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:settings")!).pdfScroll)).toBe("page");
    await openFixture(page, "ko-xelatex.pdf"); // navigates to the app again
    await expect.poll(async () => (await PAGE_NUMBERS(page)).length, { timeout: 20_000 }).toBe(1);
  });
});

test("continuous scroll: a click on a page in view picks it for the notes, and it sticks while it stays in view", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFixture(page, "ko-xelatex.pdf");
  for (let i = 0; i < 4; i++) await runMenu(page, "view", "view.zoomOut");
  await page.waitForTimeout(500);
  await expect(notesPageLabel(page)).toHaveText(/^1p/);
  const container = page.locator(".prPdf__container");
  // The last page that shows at least 40 px inside the pane (not the center page 1).
  const pick = await page.evaluate(() => {
    const c = document.querySelector<HTMLElement>(".prPdf__container")!.getBoundingClientRect();
    let best: { n: number; x: number; y: number } | null = null;
    for (const p of document.querySelectorAll<HTMLElement>(".pdfViewer .page")) {
      const r = p.getBoundingClientRect();
      const top = Math.max(r.top, c.top);
      const bottom = Math.min(r.bottom, c.bottom);
      if (bottom - top >= 40) best = { n: Number(p.dataset.pageNumber), x: (r.left + r.right) / 2, y: (top + bottom) / 2 };
    }
    return best!;
  });
  expect(pick.n).toBeGreaterThan(1);
  const top0 = await container.evaluate((c) => c.scrollTop);
  await page.mouse.click(pick.x, pick.y);
  await expect(notesPageLabel(page)).toHaveText(new RegExp(`^${pick.n}p`));
  await page.waitForTimeout(500);
  expect(await container.evaluate((c) => c.scrollTop)).toBe(top0);

  // A small scroll keeps the clicked page; scrolling it out of view hands the notes back to the center page.
  await container.evaluate((c) => (c.scrollTop += 10));
  await page.waitForTimeout(600);
  await expect(notesPageLabel(page)).toHaveText(new RegExp(`^${pick.n}p`));
  await container.evaluate((c) => (c.scrollTop = c.scrollHeight));
  await page.waitForTimeout(600);
  const stillVisible = await page.evaluate((n) => {
    const c = document.querySelector<HTMLElement>(".prPdf__container")!.getBoundingClientRect();
    const r = document.querySelector<HTMLElement>(`.pdfViewer .page[data-page-number="${n}"]`)!.getBoundingClientRect();
    return r.bottom > c.top && r.top < c.bottom;
  }, pick.n);
  if (!stillVisible) await expect(notesPageLabel(page)).not.toHaveText(new RegExp(`^${pick.n}p`));
  else await expect(notesPageLabel(page)).toHaveText(new RegExp(`^${pick.n}p`));
});

test.describe("two-page spreads", () => {
  async function setSpread(page: Page, mode: "none" | "odd" | "even") {
    await runMenu(page, "view", `view.spread.${mode}`);
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:settings")!).pdfSpread)).toBe(mode);
  }
  const rects = (page: Page, n: number) =>
    page.evaluate((num) => {
      const r = document.querySelector<HTMLElement>(`.pdfViewer .page[data-page-number="${num}"]`)?.getBoundingClientRect();
      return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null;
    }, n);

  test("Two pages: 1-2 side by side, fit width fits both, PageDown moves a spread, quote works on the right page", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openFixture(page, "ko-xelatex.pdf");
    await setSpread(page, "odd");
    await expect.poll(async () => (await rects(page, 2))?.left ?? 0).toBeGreaterThan(0);
    const [a, b] = [(await rects(page, 1))!, (await rects(page, 2))!];
    expect(Math.abs(a.top - b.top)).toBeLessThan(2);
    expect(b.left).toBeGreaterThanOrEqual(a.right - 1);
    // Fit width: both pages fit the pane without a horizontal scrollbar.
    await runMenu(page, "view", "view.fitWidth");
    await page.waitForTimeout(300);
    const overflow = await page.evaluate(() => {
      const c = document.querySelector<HTMLElement>(".prPdf__container")!;
      return c.scrollWidth - c.clientWidth;
    });
    expect(overflow).toBeLessThanOrEqual(1);

    // Quote text of page 2 (right page of the spread).
    const ok = await page.evaluate(() => {
      const layer = document.querySelector('.pdfViewer .page[data-page-number="2"] .textLayer');
      if (!layer) return false;
      const want = "나이퀴스트대역은";
      const map: { node: Text; offset: number }[] = [];
      for (const sp of layer.querySelectorAll<HTMLElement>("[data-pr-item]")) {
        const walker = document.createTreeWalker(sp, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null)
          for (let i = 0; i < n.data.length; i++) if (!/\s/.test(n.data[i])) map.push({ node: n, offset: i });
      }
      const at = map.map((m) => m.node.data[m.offset]).join("").indexOf(want);
      if (at < 0) return false;
      const r = document.createRange();
      r.setStart(map[at].node, map[at].offset);
      r.setEnd(map[at + want.length - 1].node, map[at + want.length - 1].offset + 1);
      const sel = getSelection()!;
      sel.removeAllRanges();
      sel.addRange(r);
      map[at + want.length - 1].node.parentElement?.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      return true;
    });
    expect(ok).toBe(true);
    await page.getByRole("button", { name: /^Quote/ }).click();
    await expect(notesPageLabel(page)).toHaveText(/^2p/);
    await expect(page.locator("textarea.notes-editor")).toHaveValue(/나이퀴스트 대역은/);
    await expect(page.getByRole("button", { name: /PDF is viewing \d+p/ })).toHaveCount(0);

    // PageDown moves one spread: 1-2 -> 3-4.
    await page.locator(".prPdf__container").focus();
    await page.keyboard.press("PageDown");
    await expect(notesPageLabel(page)).toHaveText(/^3p/);
    await expect.poll(async () => (await rects(page, 4))?.left ?? 0).toBeGreaterThan(0);
    await expect(pdfPageInput(page)).toHaveValue("3");

    // Notes are per page: PageDown / PageUp in the notes editor move one page, the PDF keeps the 3-4 spread.
    const scrollTop = () => page.locator(".prPdf__container").evaluate((c) => c.scrollTop);
    await page.waitForTimeout(500);
    const top34 = await scrollTop();
    await page.locator("textarea.notes-editor").focus();
    await page.keyboard.press("PageDown");
    await expect(notesPageLabel(page)).toHaveText(/^4p/);
    await page.keyboard.press("PageUp");
    await expect(notesPageLabel(page)).toHaveText(/^3p/);

    // A click on the right page picks it for the notes; the PDF does not move.
    const r4 = (await rects(page, 4))!;
    await page.mouse.click((r4.left + r4.right) / 2, Math.min(r4.bottom - 20, (r4.top + r4.bottom) / 2));
    await expect(notesPageLabel(page)).toHaveText(/^4p/);
    await page.waitForTimeout(500);
    expect(await scrollTop()).toBe(top34);
    await expect(notesPageLabel(page)).toHaveText(/^4p/);

    // Go to page 5 (last, alone).
    await pdfPageInput(page).fill("5");
    await pdfPageInput(page).press("Enter");
    await expect(notesPageLabel(page)).toHaveText(/^5p/);
    await expect(pdfPageInput(page)).toHaveValue("5");
  });

  test("Two pages: dragging a text selection or an area on the right page picks it for the notes", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openFixture(page, "ko-xelatex.pdf");
    await setSpread(page, "odd");
    await expect.poll(async () => (await rects(page, 2))?.left ?? 0).toBeGreaterThan(0);
    await expect(notesPageLabel(page)).toHaveText(/^1p/);

    // Text drag on page 2 (a real mouse drag, no Quote yet). Its text layer may still be rendering: wait for it.
    const findSpan = () =>
      page.evaluate(() => {
        for (const s of document.querySelectorAll<HTMLElement>('.pdfViewer .page[data-page-number="2"] .textLayer [data-pr-item]')) {
          const r = s.getBoundingClientRect();
          if (r.width > 60 && r.top > 120 && r.bottom < innerHeight - 40) return { l: r.left, r: r.right, y: (r.top + r.bottom) / 2 };
        }
        return null;
      });
    await expect.poll(findSpan, { timeout: 15_000 }).not.toBeNull();
    const span = await findSpan();
    await page.mouse.move(span!.l + 2, span!.y);
    await page.mouse.down();
    await page.mouse.move(span!.r - 2, span!.y, { steps: 5 });
    await page.mouse.up();
    await expect(notesPageLabel(page)).toHaveText(/^2p/);

    // Back to page 1 by a click, then an area box on page 2: quoted into page 2's notes.
    const r1 = (await rects(page, 1))!;
    await page.mouse.click((r1.left + r1.right) / 2, Math.min(r1.bottom - 20, 300));
    await expect(notesPageLabel(page)).toHaveText(/^1p/);
    await page.getByTestId("area-mode").click();
    await expect(page.getByTestId("area-mode")).toHaveAttribute("aria-pressed", "true");
    const r2 = (await rects(page, 2))!;
    const [x0, y0] = [r2.left + 40, Math.max(r2.top, 0) + 160];
    await page.mouse.move(x0, y0);
    await page.mouse.down();
    await page.mouse.move(x0 + 120, y0 + 60, { steps: 5 });
    await page.mouse.up();
    await expect(notesPageLabel(page)).toHaveText(/^2p/);
    await expect(page.locator("textarea.notes-editor")).toHaveValue(/area \d+,\d+,\d+,\d+\n```/);
  });

  test("Two pages with a separate cover: 1 alone, then 2-3; page + spread together", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openFixture(page, "ko-xelatex.pdf");
    await setSpread(page, "even");
    await expect.poll(async () => (await rects(page, 3))?.left ?? 0).toBeGreaterThan(0);
    const [p1, p2, p3] = [(await rects(page, 1))!, (await rects(page, 2))!, (await rects(page, 3))!];
    expect(Math.abs(p2.top - p3.top)).toBeLessThan(2);
    expect(p3.left).toBeGreaterThanOrEqual(p2.right - 1);
    expect(p2.top).toBeGreaterThanOrEqual(p1.bottom - 1); // the cover is on its own row

    await runMenu(page, "view", "view.scrollContinuous");
    await expect.poll(() => PAGE_NUMBERS(page)).toEqual([1]);
    await page.locator(".prPdf__container").focus();
    await page.keyboard.press("PageDown");
    await expect.poll(() => PAGE_NUMBERS(page)).toEqual([2, 3]);
    await expect(notesPageLabel(page)).toHaveText(/^2p/);
    await page.keyboard.press("PageDown");
    await expect.poll(() => PAGE_NUMBERS(page)).toEqual([4, 5]);
    await page.keyboard.press("PageUp");
    await expect.poll(() => PAGE_NUMBERS(page)).toEqual([2, 3]);
    // Notes jumps to the right page of the shown spread: the PDF does not move.
    await expect(notesPageLabel(page)).toHaveText(/^2p/);
  });
});
