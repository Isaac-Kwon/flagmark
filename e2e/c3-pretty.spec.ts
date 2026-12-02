// C3 item 16 (§8.1): pretty editing mode (CodeMirror live preview), quote cards and two-way recall.
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { FIX, fullViewText, notesPageLabel, openFixture, pdfPageInput } from "./c1-helpers";

const SENTENCE = "이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다.";

/** Select text-layer characters on page 1 covering `sentence` (whitespace-insensitive), then click Quote. */
async function quoteSentence(page: Page, sentence = SENTENCE) {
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
  await page.getByRole("button", { name: /^Quote/ }).click();
}

const cm = (page: Page) => page.locator(".notes-cm .cm-content");
/** Visible editor text (only meaningful when no card/marker is rendered); the placeholder counts as empty. */
const cmText = (page: Page) =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll(".notes-cm .cm-content > .cm-line"), (l) =>
      Array.from(l.childNodes)
        .filter((n) => !(n instanceof HTMLElement && n.classList.contains("cm-placeholder")))
        .map((n) => n.textContent)
        .join(""),
    ).join("\n"),
  );

async function enablePretty(page: Page) {
  const toggle = page.getByTestId("notes-pretty");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(cm(page)).toBeVisible({ timeout: 10_000 });
  await expect(page.locator("textarea.notes-editor")).toBeHidden();
}

/** Full view text with the history timestamps masked. */
async function fullOutput(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Full view", exact: true }).click();
  const v = await fullViewText(page);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("fullview")).toHaveCount(0);
  return v.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d[+-]\d\d:\d\d/g, "<time>");
}

test("toggle, quote card, one Ctrl+Z, mode switch keeps text, setting persists", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  await enablePretty(page);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("pdf-reviewer:settings") ?? "{}"));
  expect(stored.prettyEditor).toBe(true);

  await quoteSentence(page);
  const card = page.locator(".cm-quote-card");
  await expect(card).toHaveCount(1);
  await expect(card.locator(".cm-quote-card-head")).toHaveText("1p · line 5");
  await expect(card.locator(".cm-quote-card-body")).toHaveText(SENTENCE);
  // Markers hidden while not on the cursor line: the raw head line is not shown as text.
  await expect(page.locator(".notes-cm .cm-line", { hasText: "line 5" })).toHaveCount(0);

  // One undo removes the whole insertion (§4.5); CodeMirror's own history, so WebKit behaves the same.
  await cm(page).focus();
  await page.keyboard.press("Control+z");
  await expect(card).toHaveCount(0);
  expect(await cmText(page)).toBe("");
  await page.keyboard.press("Control+Shift+z");
  await expect(card).toHaveCount(1);

  // Clicking the quote body opens the block as raw Markdown for editing.
  await card.locator(".cm-quote-card-body").click();
  await expect(page.locator(".cm-quote-card")).toHaveCount(0);
  await expect(page.locator(".notes-cm .cm-line", { hasText: /^line 5$/ })).toHaveCount(1);

  // Switch back to plain mode: same text; then pretty again.
  await page.getByTestId("notes-pretty").click();
  await expect(page.locator("textarea.notes-editor")).toHaveValue("line 5\n```\n" + SENTENCE + "\n```\n\n");
  await page.getByTestId("notes-pretty").click();
  await expect(page.locator(".cm-quote-card")).toHaveCount(1);
});

for (const mode of ["plain", "pretty"] as const) {
  test(`same edits give the same export (${mode})`, async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    if (mode === "pretty") await enablePretty(page);
    const editor = mode === "pretty" ? cm(page) : page.locator("textarea.notes-editor");
    await quoteSentence(page);
    await editor.focus();
    await page.keyboard.type("**Bold** remark and `code`");
    await page.keyboard.press("Enter");
    await page.keyboard.type("    - indented item");
    // Enter continues the list in both modes (§8.2); a second Enter on the empty item ends it.
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("# Heading");
    await page.keyboard.press("PageDown");
    await expect(notesPageLabel(page)).toHaveText(/^2p/);
    await page.keyboard.type("page two *note*");
    await page.keyboard.press("PageUp");
    await expect(notesPageLabel(page)).toHaveText(/^1p/);
    const out = await fullOutput(page);
    expect(out).toBe(
      [
        "# review: ko-xelatex.pdf · sha256:b9894c45 · lineAlgo:1",
        "---",
        "[1p]",
        "line 5",
        "```",
        SENTENCE,
        "```",
        "**Bold** remark and `code`",
        "    - indented item",
        "# Heading",
        "",
        "---",
        "[2p]",
        "page two *note*",
        "",
        "---",
        "## Export history",
        "- <time> · (anonymous) · sha256:b9894c45",
        "",
      ].join("\n"),
    );
  });
}

test("PageDown / PageUp switch pages in pretty mode", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  await enablePretty(page);
  await cm(page).focus();
  await page.keyboard.type("first");
  await page.keyboard.press("PageDown");
  await expect(notesPageLabel(page)).toHaveText(/^2p/);
  await expect(pdfPageInput(page)).toHaveValue("2");
  expect(await cmText(page)).toBe("");
  await page.keyboard.press("PageUp");
  await expect(notesPageLabel(page)).toHaveText(/^1p/);
  await expect(pdfPageInput(page)).toHaveValue("1");
  expect(await cmText(page)).toBe("first");
});

test("card header -> PDF page and item highlight", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  await enablePretty(page);
  await quoteSentence(page);
  const head = page.locator(".cm-quote-card-head");
  await expect(head).toHaveCount(1);

  // Keep Notes on 1p (focused editor) while the PDF is scrolled to page 3.
  await cm(page).focus();
  await page.evaluate(() => document.querySelector('.page[data-page-number="3"]')!.scrollIntoView());
  await expect(page.getByRole("button", { name: /PDF is viewing \d+p/ })).toBeVisible();

  await head.click();
  await expect(pdfPageInput(page)).toHaveValue("1");
  const hl = page.locator('.page[data-page-number="1"] > .prRecallHl');
  await expect(hl).toHaveCount(1);
  // The sentence was matched item by item (not the full-line fallback).
  await expect(hl).not.toHaveClass(/prRecallHl--line/);
  await expect(hl.locator(".prRecallHl-rect")).toHaveCount(1);
  await expect(hl.locator(".prRecallHl-rect")).toBeInViewport();
  // Temporary: cleared after a few seconds.
  await expect(hl).toHaveCount(0, { timeout: 8000 });
});

for (const mode of ["pretty", "plain"] as const) {
  test(`margin marker -> Notes page and quote in view (${mode})`, async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    if (mode === "pretty") await enablePretty(page);
    const editor = mode === "pretty" ? cm(page) : page.locator("textarea.notes-editor");
    // A long paragraph first so the quote block ends up below the fold of the Notes pane.
    await editor.focus();
    await page.keyboard.insertText(Array.from({ length: 80 }, (_, i) => `filler ${i + 1}`).join("\n"));
    await quoteSentence(page);

    const marker = page.locator('.page[data-page-number="1"] .prRecallMark');
    await expect(marker).toHaveCount(1, { timeout: 5000 });
    // The marker sits in the page margin, left of the text layer content.
    const mb = (await marker.boundingBox())!;
    const pb = (await page.locator('.page[data-page-number="1"]').boundingBox())!;
    expect(mb.x + mb.width < pb.x + pb.width * 0.2 || mb.x > pb.x + pb.width * 0.8).toBe(true);

    // Notes on another page, then back through the marker.
    await page.getByRole("button", { name: "Next page", exact: true }).click();
    await expect(notesPageLabel(page)).toHaveText(/^2p/);
    await marker.click();
    await expect(notesPageLabel(page)).toHaveText(/^1p/);
    if (mode === "pretty") {
      await expect(page.locator(".cm-quote-card")).toBeInViewport();
    } else {
      const ta = page.locator("textarea.notes-editor");
      await expect(ta).toBeFocused();
      const selected = await ta.evaluate((t: HTMLTextAreaElement) => t.value.slice(t.selectionStart, t.selectionEnd));
      expect(selected).toBe("line 5");
    }
  });
}

for (const [label, endAfterMs] of [
  ["compositionend after 100 ms", 100],
  ["no compositionend (300 ms forced commit)", null],
] as const) {
  test(`IME PageDown in pretty mode: ${label}`, async ({ page }) => {
    await openFixture(page, "ko-xelatex.pdf");
    await enablePretty(page);
    await cm(page).focus();
    await page.keyboard.type("안녕");
    // Synthetic composition around PageDown (Playwright cannot drive a real IME), as in c1-ime.spec.ts.
    await cm(page).evaluate((el: HTMLElement, endAfterMs: number | null) => {
      el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", code: "PageDown", isComposing: true, bubbles: true, cancelable: true }));
      if (endAfterMs !== null) {
        setTimeout(() => el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "" })), endAfterMs);
      }
    }, endAfterMs);
    await expect(notesPageLabel(page)).toHaveText(/^2p/);
    await expect(pdfPageInput(page)).toHaveValue("2");
    await page.keyboard.press("PageUp");
    await expect(notesPageLabel(page)).toHaveText(/^1p/);
    expect(await cmText(page)).toBe("안녕");
    const out = await fullOutput(page);
    expect(out.split("안녕").length - 1).toBe(1);
  });
}

test("recall across windows: detached pretty Notes <-> PDF in the main window", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "multi-window flows are verified in Chromium");
  await openFixture(page, "ko-xelatex.pdf");
  await enablePretty(page);
  const popupP = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Open Notes in a separate window" }).click();
  const notesWin = await popupP;
  await expect(notesWin.locator(".notes-cm .cm-content")).toBeVisible({ timeout: 10_000 });

  // Quote in the main window lands as a card in the detached (pretty) editor.
  await quoteSentence(page);
  const head = notesWin.locator(".notes-cm .cm-quote-card-head");
  await expect(head).toHaveText("1p · line 5");

  // Card -> PDF in the other window.
  await head.click();
  await expect(page.locator('.page[data-page-number="1"] > .prRecallHl .prRecallHl-rect')).toHaveCount(1);

  // Marker in the main window -> the detached Notes window goes to the card's page.
  await notesWin.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(notesWin.locator(".notes-page")).toHaveText(/^2p/);
  await page.locator('.page[data-page-number="1"] .prRecallMark').click();
  await expect(notesWin.locator(".notes-page")).toHaveText(/^1p/);
  await expect(notesWin.locator(".notes-cm .cm-quote-card")).toBeVisible();
});

test("position uncertain badge: review from another PDF whose quotes are not on the page", async ({ page }) => {
  await openFixture(page, "en-twocol.pdf");
  await enablePretty(page);
  await page.locator('input[type="file"][accept*=".md"]').setInputFiles(FIX("reviews/ko-xelatex.review.md"));
  const dlg = page.getByRole("dialog", { name: /does not match/i });
  await dlg.getByRole("button", { name: "Import as is" }).click();
  const cards = page.locator(".cm-quote-card");
  await expect(cards.first()).toBeVisible();
  await expect(cards.first().locator(".cm-quote-card-head")).toContainText("1p · line 5-6");
  await expect(cards.first().locator(".cm-quote-card-badge")).toHaveText("Position uncertain");
});

test("no badge when the PDF matches the review", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  await enablePretty(page);
  await page.locator('input[type="file"][accept*=".md"]').setInputFiles(FIX("reviews/ko-xelatex.review.md"));
  await expect(page.locator(".cm-quote-card").first()).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.locator(".cm-quote-card-badge")).toHaveCount(0);
});

test("arrow up/down move one line at a time past quote cards (block widgets have no vertical margin)", async ({ page }) => {
  await openFixture(page, "ko-xelatex.pdf");
  // Comment lines start with inline code (hidden markers) and sit right next to the cards, like a real review.
  const note = [
    "line 1", "```", "alpha", "```", "`comment a`", "",
    "line 2", "```", "bravo", "```", "`comment b`", "",
    "line 3", "```", "charlie", "```", "`comment c`",
  ].join("\n");
  await page.locator("textarea.notes-editor").fill(note);
  await enablePretty(page);
  await expect(page.locator(".cm-quote-card")).toHaveCount(3);
  await cm(page).focus();
  await page.keyboard.press("Control+End");
  const active = page.locator(".notes-cm .cm-activeLine");
  await expect(active).toHaveText("`comment c`");
  // Each card is skipped as one block; no text line next to it is.
  const steps: [string, string][] = [
    ["ArrowUp", ""],
    ["ArrowUp", "`comment b`"],
    ["ArrowUp", ""],
    ["ArrowUp", "`comment a`"],
    ["ArrowDown", ""],
    ["ArrowDown", "`comment b`"],
    ["ArrowDown", ""],
    ["ArrowDown", "`comment c`"],
  ];
  for (const [key, want] of steps) {
    await page.keyboard.press(key);
    await expect(active).toHaveText(want);
    await expect(page.locator(".cm-quote-card")).toHaveCount(3);
  }
  // Clicks below the cards land on the clicked line: the bottom of an inline-code chip under the 2nd / 3rd card.
  for (const name of ["comment b", "comment c", "comment a"]) {
    const chip = page.locator(".notes-cm .cm-md-code", { hasText: name });
    const box = (await chip.boundingBox())!;
    await chip.click({ position: { x: box.width / 2, y: box.height * 0.85 } });
    await expect(active).toHaveText(`\`${name}\``);
  }
});
