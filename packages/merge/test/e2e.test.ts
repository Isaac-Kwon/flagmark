import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { normPath } from "../src/graph";
import { planMerge, planRemove } from "../src/merge";
import type { FileSet } from "../src/merge";

const REPO = resolve(fileURLToPath(new URL("../../..", import.meta.url)));

/** Turn "[Np] line A-B ```quote```" snapshot entries into a review .md (one comment per quote). */
function reviewFromQuotes(snapshot: string): string {
  const pages = new Map<number, string[]>();
  const re = /^\[(\d+)p\] (line [\d-]+)\n```\n([\s\S]*?)\n```$/gm;
  let n = 0;
  for (let m = re.exec(snapshot); m; m = re.exec(snapshot)) {
    const page = Number(m[1]);
    const list = pages.get(page) ?? [];
    list.push(`${m[2]}\n\`\`\`\n${m[3]}\n\`\`\`\nComment ${++n}.\n`);
    pages.set(page, list);
  }
  let out = "# review: en-twocol.pdf · Jane Doe · sha256:00000000 · lineAlgo:1\n";
  for (const p of [...pages.keys()].sort((a, b) => a - b)) out += `---\n[${p}p]\n${pages.get(p)!.join("\n")}\n`;
  return out + "---\n## Export history\n- 2026-12-01T10:00+09:00 · Jane Doe · sha256:00000000\n";
}

describe("end to end on fixtures/src/en-twocol.tex", () => {
  const texPath = normPath(resolve(REPO, "fixtures/src/en-twocol.tex"));
  const text = readFileSync(texPath, "utf8");
  const files: FileSet = new Map([[texPath, { text }]]);
  const review = reviewFromQuotes(readFileSync(resolve(REPO, "fixtures/__snapshots__/en-twocol.quotes.txt"), "utf8"));
  const total = (review.match(/^line /gm) ?? []).length;

  it("places most quotes from the PDF text snapshot above the right source lines", () => {
    const plan = planMerge(review, files, { main: texPath });
    const r = plan.report;
    expect(r.placed.length + r.unplaced.length).toBe(total);
    expect(total).toBeGreaterThanOrEqual(6);
    expect(r.placed.length).toBeGreaterThanOrEqual(Math.ceil(total * 0.7));
    const lines = plan.edits[0].updated.split("\n");
    const above = (needle: string) => {
      const i = lines.findIndex((l) => l.includes(needle) && !l.startsWith("%"));
      return lines.slice(0, i).reverse().find((l) => l.startsWith("% >>> review ")) !== undefined && lines[i - 1].startsWith("% <<< review ");
    };
    // hyphenated, ligature-bearing and footnote quotes land on their own lines
    expect(above("In this paper we characterize an approximation")).toBe(true);
    expect(above("A fluent and efficient workflow")).toBe(true);
    expect(above("Offset reduction by a factor of two")).toBe(true);
    // merge then remove is lossless
    const merged: FileSet = new Map([[texPath, { text: plan.edits[0].updated }]]);
    expect(planRemove(merged, undefined, { main: texPath }).edits[0].updated).toBe(text);
    // every comment is either placed or in the unplaced list
    console.log(`en-twocol: placed ${r.placed.length}/${total}; unplaced: ${r.unplaced.map((u) => u.id + " " + u.reason).join("; ") || "none"}`);
  });
});
