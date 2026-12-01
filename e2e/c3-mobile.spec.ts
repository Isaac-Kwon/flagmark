// C3 items 17-18 (§11): iPhone bottom-sheet layout and iPad split, in Playwright device emulation.
// The "chromium" and "webkit" projects both run this file, so every case runs on Chromium emulation and on
// WebKit emulation (an approximation of iOS Safari; real-device checks live in docs/manual-test-ios.md).
import { devices, type Locator, type Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { FIX, fullViewText, openFixture } from "./c1-helpers";

// The project decides the browser engine; only keep the viewport / touch / UA part of the descriptor.
const strip = (d: (typeof devices)[string]) => {
  const { defaultBrowserType: _ignored, ...rest } = d;
  return rest;
};

const SENTENCE = "이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다.";

const sheet = (page: Page) => page.locator(".msheet");
const sheetPage = (page: Page) => page.locator(".msheet-page");
const pdfPage = (page: Page) => page.locator("input.prPageInput");
const editor = (page: Page) => page.locator("textarea.notes-editor");

/** Wait for CSS transitions (the sheet animates its height) to finish. */
const settle = (page: Page) => page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));

async function box(l: Locator) {
  await settle(l.page());
  const b = await l.boundingBox();
  expect(b).not.toBeNull();
  return b!;
}

/** Drag with the mouse (pointer events are the same ones a finger produces on the sheet handle). */
/** Box of a locator once it stops moving (the sheet animates its height after a snap change). */
async function stableBox(l: Locator) {
  let prev = await box(l);
  for (let i = 0; i < 40; i++) {
    await l.page().waitForTimeout(50);
    const cur = await box(l);
    if (Math.abs(cur.y - prev.y) < 0.5 && Math.abs(cur.height - prev.height) < 0.5) return cur;
    prev = cur;
  }
  return prev;
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}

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
    return true;
  }, sentence);
  expect(ok).toBe(true);
}

test.describe("iPhone 15 (phone layout)", () => {
  test.use({ ...strip(devices["iPhone 15"]) });

  test("bottom sheet: collapsed summary, drag snaps, keyboard/buttons, detach hidden", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    const s = sheet(page);
    await expect(s).toBeVisible();
    await expect(s).toHaveAttribute("data-snap", "collapsed");
    await expect(page.locator(".pane--notes")).toHaveCount(0);
    await expect(page.locator(".resizer")).toHaveCount(0);
    await expect(sheetPage(page)).toHaveText("1p");

    const vh = page.viewportSize()!.height;
    // PDF is full width and ends where the sheet starts, reaching under its rounded top corners (no band of app
    // background between them).
    const collapsed = await box(s);
    expect(collapsed.height).toBeLessThan(120);
    expect(Math.round(collapsed.y + collapsed.height)).toBeGreaterThanOrEqual(vh - 1);
    const corner = await s.evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0);
    const pdfEnd = async () => {
      const b = await box(page.locator(".pane--pdf"));
      return b.y + b.height;
    };
    const pdf = await box(page.locator(".pane--pdf"));
    expect(pdf.width).toBeGreaterThanOrEqual(page.viewportSize()!.width - 1);
    expect(Math.abs((await pdfEnd()) - (collapsed.y + corner))).toBeLessThan(3);

    // Collapsed shows the page number and the first line of the note.
    await page.getByRole("button", { name: "More actions" }).click(); // opens to half; close the menu again
    await expect(s).toHaveAttribute("data-snap", "half");
    await page.keyboard.press("Escape");
    await editor(page).fill("First line of the note\nsecond line");
    await page.getByRole("button", { name: "Make the notes sheet smaller" }).click();
    await expect(s).toHaveAttribute("data-snap", "collapsed");
    await expect(page.locator(".msheet-summary")).toHaveText("First line of the note");

    // Drag the handle: collapsed -> half -> full -> back down.
    const grip = () => page.locator(".msheet-grip");
    let g = await stableBox(grip());
    await drag(page, { x: g.x + g.width / 2, y: g.y + g.height / 2 }, { x: g.x + g.width / 2, y: vh * 0.5 });
    await expect(s).toHaveAttribute("data-snap", "half");
    const half = await box(s);
    expect(half.height).toBeGreaterThan(vh * 0.35);
    expect(half.height).toBeLessThan(vh * 0.65);
    expect(Math.abs((await pdfEnd()) - (half.y + corner))).toBeLessThan(3);

    g = await stableBox(grip());
    await drag(page, { x: g.x + g.width / 2, y: g.y + g.height / 2 }, { x: g.x + g.width / 2, y: 4 });
    await expect(s).toHaveAttribute("data-snap", "full");
    expect((await box(s)).height).toBeGreaterThan(vh * 0.9);

    g = await stableBox(grip());
    await drag(page, { x: g.x + g.width / 2, y: g.y + g.height / 2 }, { x: g.x + g.width / 2, y: vh - 4 });
    await expect(s).toHaveAttribute("data-snap", "collapsed");

    // Keyboard on the handle and the size buttons.
    await grip().focus();
    await page.keyboard.press("ArrowUp");
    await expect(s).toHaveAttribute("data-snap", "half");
    await page.keyboard.press("End");
    await expect(s).toHaveAttribute("data-snap", "full");
    await page.keyboard.press("Home");
    await expect(s).toHaveAttribute("data-snap", "collapsed");
    await page.getByRole("button", { name: "Make the notes sheet larger" }).click();
    await expect(s).toHaveAttribute("data-snap", "half");

    // No pane detach on the phone (§2.2); area selection is a floating button over the PDF.
    await expect(page.locator(".detach-btn:visible")).toHaveCount(0);
    await expect(page.locator(".prAreaBar").getByTestId("area-mode")).toBeVisible();
    // Line numbers default to off on phone.
    await expect(page.locator(".prLineNums")).toHaveCount(0);
  });

  test("◀ ▶ buttons and header swipe change the notes page and the PDF page", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    await sheet(page).getByRole("button", { name: "Next page" }).click();
    await expect(sheetPage(page)).toHaveText("2p");
    await expect(pdfPage(page)).toHaveValue("2");
    await sheet(page).getByRole("button", { name: "Next page" }).click();
    await expect(sheetPage(page)).toHaveText("3p");
    await expect(pdfPage(page)).toHaveValue("3");
    await sheet(page).getByRole("button", { name: "Previous page" }).click();
    await expect(sheetPage(page)).toHaveText("2p");
    await expect(pdfPage(page)).toHaveValue("2");

    // Swipe left on the header = next page, swipe right = previous.
    const summary = await box(page.locator(".msheet-summary"));
    const y = summary.y + summary.height / 2;
    const x0 = summary.x + summary.width * 0.9;
    await drag(page, { x: x0, y }, { x: x0 - 140, y });
    await expect(sheetPage(page)).toHaveText("3p");
    await expect(pdfPage(page)).toHaveValue("3");
    // A swipe that starts on a header button swipes (right = previous) and does not also click it.
    const nextBtn = await box(sheet(page).getByRole("button", { name: "Next page" }));
    const bx = nextBtn.x + nextBtn.width / 2;
    await drag(page, { x: bx, y }, { x: bx + 140, y });
    await expect(sheetPage(page)).toHaveText("2p");
    await expect(pdfPage(page)).toHaveValue("2");
    // The swipe did not resize or open the sheet.
    await expect(sheet(page)).toHaveAttribute("data-snap", "collapsed");
  });

  test("selecting text and tapping Quote inserts into the sheet's note; button stays reachable", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    const s = sheet(page);
    for (const snap of ["collapsed", "half"] as const) {
      if (snap === "half") await page.getByRole("button", { name: "Make the notes sheet larger" }).click();
      await expect(s).toHaveAttribute("data-snap", snap);
      await selectSentence(page, SENTENCE);
      const q = page.getByRole("button", { name: /^Quote/ });
      await expect(q).toBeVisible();
      const qb = await box(q);
      const sb = await box(s);
      expect(qb.y + qb.height).toBeLessThanOrEqual(sb.y + 1); // never hidden under the sheet
      expect(qb.y).toBeGreaterThanOrEqual(0);
      if (snap === "collapsed") {
        await q.click();
        await expect(editor(page)).toHaveValue(/^line 5\n```\n이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다\.\n```\n/);
        // Quoting from a collapsed sheet opens it to half so the caret (below the quote) is visible.
        await expect(s).toHaveAttribute("data-snap", "half");
        // Collapse again: the collapsed header previews the quote.
        await page.getByRole("button", { name: "Make the notes sheet smaller" }).click();
        await expect(s).toHaveAttribute("data-snap", "collapsed");
        await expect(page.locator(".msheet-summary")).toHaveText("line 5");
      }
    }
  });

  test("dialogs stay clickable while the sheet is collapsed", async ({ page }) => {
    await openFixture(page, "en-twocol.pdf");
    await expect(sheet(page)).toHaveAttribute("data-snap", "collapsed");
    await page.locator('input[type="file"][accept*=".md"]').setInputFiles(FIX("reviews/ko-xelatex.review.md"));
    const dlg = page.getByRole("dialog", { name: /does not match/i });
    await expect(dlg).toBeVisible();
    await dlg.getByRole("button", { name: "Import as is" }).click();
    await expect(page.getByText(/Imported notes for \d+ page/)).toBeVisible();
    await expect(dlg).toHaveCount(0);
    await expect(editor(page)).toHaveValue(/line 5-6/);
    await expect(sheet(page)).toHaveAttribute("data-snap", "collapsed");
  });

  test("outline opens as a list sheet and navigates", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    await page.getByRole("button", { name: "Outline" }).click();
    const panel = page.locator("#prOutlinePanel");
    await expect(panel).toBeVisible();
    await expect(panel).toHaveClass(/prOutline--sheet/);
    const pb = await box(panel);
    expect(pb.y + pb.height).toBeGreaterThanOrEqual(page.viewportSize()!.height - 2);
    expect(pb.width).toBeGreaterThanOrEqual(page.viewportSize()!.width - 2);
    await panel.getByRole("button", { name: "Close" }).click();
    await expect(panel).toHaveCount(0);
  });

  test("data preservation: area / src quotes stay byte-identical when another line is edited", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    const page1 = [
      "line 3 · src ch01.tex:42",
      "```",
      "첫 번째 인용문",
      "```",
      "고칠 메모.",
      "",
      "area 10,40,90,60 · src fig/block.tex:7-9",
      "```",
      "```",
      "영역 인용 아래 메모",
    ].join("\n");
    const page2 = ["line 7 · src ch02.tex:5", "```", "나이퀴스트 대역은 fs/2 이다.", "```", "그대로 두기"].join("\n");
    const review = [
      "# review: ko-xelatex.pdf · 홍길동 · sha256:b9894c45 · lineAlgo:1",
      "---",
      "[1p]",
      page1,
      "",
      "---",
      "[2p]",
      page2,
      "",
      "---",
      "## Export history",
      "- 2026-12-01T14:03+09:00 · 홍길동 · sha256:b9894c45",
      "",
    ].join("\n");
    await page
      .locator('input[type="file"][accept*=".md"]')
      .setInputFiles({ name: "ko-xelatex.review.md", mimeType: "text/markdown", buffer: Buffer.from(review, "utf8") });
    await expect(page.getByText(/Imported notes for \d+ page/)).toBeVisible();

    // Edit one line of page 1 on the phone.
    await page.getByRole("button", { name: "Make the notes sheet larger" }).click();
    await expect(editor(page)).toHaveValue(page1);
    await editor(page).evaluate((el: HTMLTextAreaElement) => {
      const at = el.value.indexOf("고칠 메모.") + "고칠 메모.".length;
      el.focus();
      el.setSelectionRange(at, at);
    });
    await page.keyboard.type(" (모바일에서 수정)");

    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Full view" }).click();
    const out = await fullViewText(page);
    expect(out).toContain(page1.replace("고칠 메모.", "고칠 메모. (모바일에서 수정)"));
    expect(out).toContain(`[2p]\n${page2}`);
    expect(out).toContain("area 10,40,90,60 · src fig/block.tex:7-9\n```\n```\n영역 인용 아래 메모");
    expect(out).toContain("line 3 · src ch01.tex:42\n```\n첫 번째 인용문\n```\n");
  });

  test("60-page PDF: scrolling to the end keeps working with a bounded number of canvases", async ({ page }) => {
    let crashed = false;
    page.on("crash", () => (crashed = true));
    await openFixture(page, "long-60p.pdf");
    const maxCanvases = await page.evaluate(async () => {
      const c = document.querySelector<HTMLElement>(".prPdf__container")!;
      let max = 0;
      const step = Math.round(c.clientHeight * 0.8);
      for (let guard = 0; guard < 400 && c.scrollTop + c.clientHeight < c.scrollHeight - 2; guard++) {
        c.scrollTop += step;
        await new Promise((r) => setTimeout(r, 25));
        max = Math.max(max, document.querySelectorAll(".pdfViewer .page canvas").length);
      }
      return max;
    });
    await expect(pdfPage(page)).toHaveValue("60", { timeout: 15_000 });
    await expect(sheetPage(page)).toHaveText("60p");
    expect(maxCanvases).toBeLessThanOrEqual(14);
    // Still interactive at the end: text layer present and the sheet responds.
    await expect(page.locator('.page[data-page-number="60"] .textLayer [data-pr-item]').first()).toBeAttached({ timeout: 15_000 });
    await sheet(page).getByRole("button", { name: "Previous page" }).click();
    await expect(sheetPage(page)).toHaveText("59p");
    expect(crashed).toBe(false);
  });

  test("menubar is fixed to the top edge and the PDF starts right below it", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    const bar = page.getByTestId("menubar");
    await expect(bar).toHaveCSS("position", "fixed");
    const b = await box(bar);
    expect(b.y).toBe(0);
    const pdf = await box(page.locator(".pane--pdf"));
    expect(Math.abs(pdf.y - (b.y + b.height))).toBeLessThan(2);
    // No double-tap page zoom on the UI (pinch still zooms): set on the root, which WebKit intersects downwards.
    for (const sel of ["html", "body"]) {
      expect(await page.locator(sel).evaluate((el) => getComputedStyle(el).touchAction), sel).toBe("manipulation");
    }
    // Home Screen app: opaque status bar (a translucent one gets a frosted band drawn over the page on iOS 26/27).
    await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute("content", "black");
    // Opaque in every UI style and theme: iOS treats a translucent top bar as content and frosts it.
    for (const style of ["professional", "fancy", "minimal"]) {
      for (const theme of ["light", "dark"]) {
        const bg = await page.evaluate(
          ([s, th]) => {
            document.documentElement.dataset.style = s;
            document.documentElement.dataset.theme = th;
            return getComputedStyle(document.querySelector(".menubar--phone")!).backgroundColor;
          },
          [style, theme],
        );
        expect(bg, `${style}/${theme}`).toMatch(/^(rgb\(|color\(srgb [\d.]+ [\d.]+ [\d.]+\)$)/);
      }
    }
    // The ☰ sheet is above the notes sheet; the full notes sheet still covers the bar.
    await page.getByTestId("menu-button").click();
    await expect(page.locator(".menu-sheet")).toBeVisible();
    await page.keyboard.press("Escape");
  });

  test("☰ File ▸ Open PDF replaces the open PDF; the picker input stays in the document until it settles", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    await page.getByTestId("menu-button").click();
    const chooser = page.waitForEvent("filechooser");
    await page.locator('.menu-sheet [data-cmd="file.open"]').click();
    const fc = await chooser;
    // iOS Safari can garbage-collect a detached file input while the picker is open (its change never fires).
    expect(await fc.element().evaluate((el) => el.isConnected)).toBe(true);
    await fc.setFiles(FIX("en-twocol.pdf"));
    await expect(page.locator(".textLayer").first()).toContainText("Two-Column", { timeout: 20_000 });
    await expect(page.locator('body > input[type="file"]')).toHaveCount(0);
  });

  test("update modal opens above the notes sheet while a PDF is open", async ({ page, context, request, browserName }) => {
    // Routes do not see service-worker-controlled requests in WebKit (see update.spec.ts).
    test.skip(browserName !== "chromium", "release simulation needs route interception (Chromium)");
    const m = (await (await request.get("release-manifest.json")).json()) as { version: string; build: string; notes: unknown[] };
    await context.route(/\/pdf-reviewer\/release-manifest\.json(\?|$)/, (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify({ ...m, version: "99.0.0", build: "0123456789ab" }) }),
    );
    await openFixture(page, "ko-xelatex.pdf");
    // The running release's files are gone from the server by now (Pages keeps two releases): the modal must not
    // depend on fetching anything (it was a lazy chunk; the 404 made the Update button do nothing).
    await context.route(/\/pdf-reviewer\/assets\/.*\.js(\?|$)/, (route) => route.fulfill({ status: 404, body: "" }));
    await page.getByRole("button", { name: "Make the notes sheet larger" }).click();
    await expect(sheet(page)).toHaveAttribute("data-snap", "half");
    await page.getByTestId("menu-button").click();
    await page.locator('.menu-sheet [data-cmd="help.updates"]').click();
    await page.getByTestId("update-check").click();
    await page.getByTestId("update-button").click();
    const modal = page.getByTestId("update-modal");
    await expect(modal).toBeVisible();
    // Not just laid out but on top: a trial click fails when another element (the sheet) would get the tap.
    await modal.getByTestId("update-next").click({ trial: true, timeout: 5_000 });
    expect(await modal.evaluate((el) => !!el.closest(".menubar"))).toBe(false);
  });

  test("drag moves the sheet by transform and settles at a snap height", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    const s = sheet(page);
    const vh = page.viewportSize()!.height;
    const g = await stableBox(page.locator(".msheet-grip"));
    const x = g.x + g.width / 2;
    await page.mouse.move(x, g.y + g.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, vh * 0.6, { steps: 6 });
    await expect(s).toHaveClass(/msheet--drag/);
    expect(await s.evaluate((el) => (el as HTMLElement).style.transform)).toMatch(/translateY/);
    await page.mouse.move(x, vh * 0.5, { steps: 2 });
    await page.mouse.up();
    await expect(s).toHaveAttribute("data-snap", "half");
    await expect(s).not.toHaveClass(/msheet--drag/);
    expect(await s.evaluate((el) => (el as HTMLElement).style.transform)).toBe("");
    const half = await stableBox(s);
    expect(half.height).toBeGreaterThan(vh * 0.35);
    expect(half.height).toBeLessThan(vh * 0.65);
    expect(Math.round(half.y + half.height)).toBeGreaterThanOrEqual(vh - 1);
  });
});

test.describe("iPhone 15 in a Safari tab (not added to the Home Screen)", () => {
  test.use({ ...strip(devices["iPhone 15"]), iosBrowserTab: true });

  test("open screen shows only the install steps", async ({ page }) => {
    await page.goto("./");
    const gate = page.getByTestId("install-gate");
    await expect(gate).toBeVisible();
    await expect(gate).toContainText("Add to Home Screen");
    await expect(page.getByRole("button", { name: /Open a PDF/ })).toHaveCount(0);
    await expect(page.getByTestId("guide-card")).toHaveCount(0);
  });
});

test.describe("iPad Pro 11 portrait (stacked split)", () => {
  test.use({ ...strip(devices["iPad Pro 11"]) });

  test("PDF on top, Notes below, horizontal resizer, no detach", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    await expect(page.locator(".msheet")).toHaveCount(0);
    const pdf = await box(page.locator(".pane--pdf"));
    const notes = await box(page.locator(".pane--notes"));
    expect(pdf.y).toBeLessThan(notes.y);
    expect(Math.abs(pdf.x - notes.x)).toBeLessThan(2);
    const sep = page.getByRole("separator");
    await expect(sep).toHaveAttribute("aria-orientation", "horizontal");
    await expect(page.locator(".detach-btn:visible")).toHaveCount(0);

    // Drag the resizer down: the PDF grows.
    const sb = await box(sep);
    await drag(page, { x: sb.x + sb.width / 2, y: sb.y + sb.height / 2 }, { x: sb.x + sb.width / 2, y: sb.y + 150 });
    const pdf2 = await box(page.locator(".pane--pdf"));
    expect(pdf2.height).toBeGreaterThan(pdf.height + 80);

    // C1 core flow still works: quote into the notes pane below.
    await selectSentence(page, SENTENCE);
    await page.getByRole("button", { name: /^Quote/ }).click();
    await expect(editor(page)).toHaveValue(/^line 5\n```\n/);
  });
});

test.describe("iPad Pro 11 landscape (side by side)", () => {
  test.use({ ...strip(devices["iPad Pro 11 landscape"]) });

  test("PDF left, Notes right, vertical resizer, no detach", async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    await expect(page.locator(".msheet")).toHaveCount(0);
    const pdf = await box(page.locator(".pane--pdf"));
    const notes = await box(page.locator(".pane--notes"));
    expect(pdf.x).toBeLessThan(notes.x);
    expect(Math.abs(pdf.y - notes.y)).toBeLessThan(2);
    await expect(page.getByRole("separator")).toHaveAttribute("aria-orientation", "vertical");
    await expect(page.locator(".detach-btn:visible")).toHaveCount(0);
  });
});

test.describe("narrow desktop window", () => {
  test("width < 768 switches to the sheet layout and back", async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 800 });
    await openFixture(page, "ko-xelatex.pdf");
    await expect(page.locator(".pane--notes")).toBeVisible();
    await page.setViewportSize({ width: 600, height: 800 });
    await expect(sheet(page)).toBeVisible();
    await page.setViewportSize({ width: 1100, height: 800 });
    await expect(page.locator(".pane--notes")).toBeVisible();
    await expect(sheet(page)).toHaveCount(0);
  });
});
