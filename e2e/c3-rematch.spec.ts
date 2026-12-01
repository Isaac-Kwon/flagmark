// C3 rematch (§4.8, §11 C3): a review written for ko-xelatex.pdf is imported into ko-xelatex-rev.pdf.
// Quotes are the app's own quotes of the old edition (fixtures/__snapshots__/ko-xelatex.quotes.txt);
// the expected classification follows fixtures/README.md "rev changes".
import { devices, type Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openFixture } from "./c1-helpers";

const fence = (head: string, text: string, comment: string) => [head, "```", text, "```", comment].join("\n");

function review(header = "# review: ko-xelatex.pdf · Jane Doe · sha256:b9894c45 · lineAlgo:1"): string {
  return [
    header,
    "---",
    "[1p]",
    fence("line 5", "이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다.", "unchanged comment"),
    "",
    fence("line 7", "측정 결과는 모든 코너 조건에서 사양을 만족하였다.", "moved within page"),
    "",
    "---",
    "[2p]",
    fence("line 2 · src ch2.tex:14", "양자화 잡음의 전력은 해상도에 따라 줄어들며", "shifted by the inserted paragraph"),
    "",
    "---",
    "[3p]",
    "Page comment on p3.",
    "",
    fence("line 7", "온도가 올라갈수록 누설 전류가 증가하므로 고온에서의 전력 값은 별도로 보고한다.", "moved to p5"),
    "",
    "---",
    "[4p]",
    fence("line 3", "비교기", "ambiguous"),
    "",
    fence("line 6", "위 구조는 면적이 작아 다중 채널 배열에 적합하다.", "deleted in rev"),
    "",
    "---",
    "## Export history",
    "- 2026-12-01T14:03+09:00 · Jane Doe · sha256:b9894c45",
    "",
  ].join("\n");
}

async function importText(page: Page, text: string) {
  await page
    .locator('input[type="file"][accept*=".md"]')
    .setInputFiles({ name: "ko-xelatex.review.Jane-Doe.md", mimeType: "text/markdown", buffer: Buffer.from(text, "utf8") });
}

async function startRematch(page: Page, text = review(), phone = false) {
  await openFixture(page, "ko-xelatex-rev.pdf");
  // Phone: dialogs live in the Notes sheet, which is inert while collapsed; open it first.
  if (phone) await page.getByRole("button", { name: "Make the notes sheet larger" }).click();
  await importText(page, text);
  const warn = page.getByRole("dialog", { name: /does not match/i });
  await expect(warn).toBeVisible();
  await warn.getByRole("button", { name: "Rematch and import" }).click();
  const res = page.getByRole("dialog", { name: "Rematch results" });
  await expect(res).toBeVisible({ timeout: 30_000 });
  return res;
}

/** The exported review as shown in Full view (no side effects). */
async function fullView(page: Page): Promise<string> {
  await page.getByRole("button", { name: /Full view/i }).click();
  const full = page.locator("textarea.dlg-fulltext");
  await expect(full).toBeVisible();
  const v = await full.inputValue();
  await page.keyboard.press("Escape");
  return v;
}

/** Text of one page block ("[Np]" up to the next "---") in an exported review. */
function pageBlock(exported: string, p: number): string | null {
  const m = new RegExp(`\\n---\\n\\[${p}p\\]\\n([\\s\\S]*?)\\n\\n---\\n`).exec(exported);
  return m ? m[1] : null;
}

test("rematch classifies every quote and Apply all suggestions moves the comments", async ({ page }) => {
  const res = await startRematch(page);
  const rows = res.locator("li.rm-row");
  await expect(rows).toHaveCount(6);
  expect(await rows.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.status))).toEqual([
    "unchanged",
    "moved",
    "moved",
    "moved",
    "ambiguous",
    "notFound",
  ]);
  await expect(res.getByTestId("rematch-summary")).toHaveText("1 unchanged · 3 moved · 1 several matches · 1 not found");
  await expect(rows.nth(1)).toContainText("1p l7 → 1p l9");
  await expect(rows.nth(2)).toContainText("2p l2 → 2p l5");
  await expect(rows.nth(3)).toContainText("3p l7 → 5p l2-3");
  await expect(rows.nth(5)).toContainText(/Position uncertain/);
  // The moved p2 quote has a src field: flagged as possibly stale.
  await expect(rows.nth(2)).toContainText("src may be outdated");
  await expect(res).toContainText(/may be outdated where the quote moved/);
  // Defaults: moved rows are checked, the ambiguous row keeps its position.
  await expect(rows.nth(1).getByRole("checkbox")).toBeChecked();
  await expect(rows.nth(4).getByRole("combobox")).toHaveValue("-1");

  await res.getByRole("button", { name: "Apply all suggestions" }).click();
  await expect(page.getByText(/Imported notes for \d+ page/)).toBeVisible();

  const out = await fullView(page);
  expect(out).toMatch(/^# review: ko-xelatex-rev\.pdf · Jane Doe · sha256:914d7e12 · lineAlgo:1\n/);
  expect(pageBlock(out, 1)).toBe(
    [fence("line 5", "이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다.", "unchanged comment"), "", fence("line 9", "측정 결과는 모든 코너 조건에서 사양을 만족하였다.", "moved within page")].join("\n"),
  );
  expect(pageBlock(out, 2)).toBe(fence("line 5 · src ch2.tex:14", "양자화 잡음의 전력은 해상도에 따라 줄어들며", "shifted by the inserted paragraph"));
  expect(pageBlock(out, 3)).toBe("Page comment on p3."); // page comments stay
  expect(pageBlock(out, 4)).toContain(fence("line 3", "비교기", "ambiguous"));
  expect(pageBlock(out, 4)).toContain(fence("line 6", "위 구조는 면적이 작아 다중 채널 배열에 적합하다.", "deleted in rev"));
  expect(pageBlock(out, 5)).toBe(fence("line 2-3", "온도가 올라갈수록 누설 전류가 증가하므로 고온에서의 전력 값은 별도로 보고한다.", "moved to p5"));
  // History: the imported entry is kept and this export adds the new hash.
  expect(out).toContain("- 2026-12-01T14:03+09:00 · Jane Doe · sha256:b9894c45\n");
  expect(out).toMatch(/· sha256:914d7e12\n$/);
});

test("Apply selected: unchecked moves stay, a chosen candidate is applied", async ({ page }) => {
  const res = await startRematch(page);
  const rows = res.locator("li.rm-row");
  await rows.nth(3).getByRole("checkbox").uncheck(); // keep the p3 -> p5 move unapplied
  const select = rows.nth(4).getByRole("combobox");
  const options = await select.locator("option").allTextContents();
  expect(options.length).toBeGreaterThan(2);
  await select.selectOption({ index: 1 });
  const target = options[1]; // e.g. "4p l3"
  await res.getByRole("button", { name: "Apply selected" }).click();
  await expect(page.getByText(/Imported notes for \d+ page/)).toBeVisible();

  const out = await fullView(page);
  expect(pageBlock(out, 3)).toBe(
    ["Page comment on p3.", "", fence("line 7", "온도가 올라갈수록 누설 전류가 증가하므로 고온에서의 전력 값은 별도로 보고한다.", "moved to p5")].join("\n"),
  );
  expect(pageBlock(out, 5)).toBeNull();
  expect(pageBlock(out, 1)).toContain("line 9\n```\n측정 결과는");
  const m = /^(\d+)p l(\d+(?:-\d+)?)$/.exec(target)!;
  expect(pageBlock(out, Number(m[1]))).toContain(fence(`line ${m[2]}`, "비교기", "ambiguous"));
});

test("Cancel on the results screen imports nothing", async ({ page }) => {
  const res = await startRematch(page);
  await res.getByRole("button", { name: "Cancel" }).click();
  await expect(res).toBeHidden();
  await expect(page.locator("textarea.notes-editor")).toHaveValue("");
});

test("lineAlgo-only mismatch: alternate wording, rematch keeps unchanged quotes", async ({ page }) => {
  await openFixture(page, "ko-xelatex-rev.pdf");
  const text = [
    "# review: ko-xelatex-rev.pdf · sha256:914d7e12 · lineAlgo:99",
    "---",
    "[1p]",
    fence("line 5", "이 문서는 PDF 리뷰어의 시험용 고정 입력 파일이다.", "ok"),
    "",
    "---",
    "",
  ].join("\n");
  await importText(page, text);
  const warn = page.getByRole("dialog", { name: /does not match/i });
  await expect(warn).toContainText(/different line numbering version/);
  await expect(warn).not.toContainText(/different PDF/);
  await warn.getByRole("button", { name: "Rematch and import" }).click();
  const res = page.getByRole("dialog", { name: "Rematch results" });
  await expect(res.locator("li.rm-row")).toHaveCount(1);
  await expect(res.locator("li.rm-row")).toHaveAttribute("data-status", "unchanged");
  await expect(res).toContainText(/recomputed/);
  await res.getByRole("button", { name: "Apply all suggestions" }).click();
  await expect(page.locator("textarea.notes-editor")).toHaveValue(/^line 5\n```\n이 문서는/);
});

test.describe("phone", () => {
  const { defaultBrowserType: _ignored, ...iphone } = devices["iPhone 15"];
  test.use(iphone);

  test("simplified results: list + Apply all suggestions only", async ({ page }) => {
    const res = await startRematch(page, review(), true);
    await expect(res.locator("li.rm-row")).toHaveCount(6);
    await expect(res.getByRole("checkbox")).toHaveCount(0);
    await expect(res.getByRole("combobox")).toHaveCount(0);
    await expect(res.getByRole("button", { name: "Apply selected" })).toHaveCount(0);
    await expect(res.locator("li.rm-row").nth(4)).toContainText(/Candidates: \d+p l/);
    await res.getByRole("button", { name: "Apply all suggestions" }).click();
    await expect(page.getByText(/Imported notes for \d+ page/)).toBeVisible();
  });
});
