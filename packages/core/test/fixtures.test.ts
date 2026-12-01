// Fixture snapshots (§11): line numbers + line texts of every fixtures/*.pdf page, and quote extraction
// for chosen sentences. A pdf.js upgrade must keep these snapshots passing (or bump lineAlgo).
// Missing fixture files are skipped. Update intentionally with `npx vitest run -u packages/core`.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { computePageLines, extractQuote } from "../src/lines";
import { LINE_ALGO } from "../src/types";
import { FIXTURE_QUOTES } from "./helpers/fixture-quotes";
import { findSelection, loadPdfPages, REPO_ROOT } from "./helpers/pdf";

const FIXTURES_DIR = path.join(REPO_ROOT, "fixtures");
const SNAP_DIR = path.join(FIXTURES_DIR, "__snapshots__");

const pdfs = fs.existsSync(FIXTURES_DIR)
  ? fs
      .readdirSync(FIXTURES_DIR)
      .filter((f) => f.toLowerCase().endsWith(".pdf"))
      .sort()
  : [];

function pdfjsVersion(): string {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "node_modules/pdfjs-dist/package.json"), "utf8"));
  return pkg.version as string;
}

describe("fixture line snapshots", () => {
  test.skipIf(pdfs.length > 0)("no fixture PDFs present (skipped)", () => {});

  for (const file of pdfs) {
    const name = file.replace(/\.pdf$/i, "");
    test(`${file} lines`, async () => {
      const pages = await loadPdfPages(path.join(FIXTURES_DIR, file));
      const out: string[] = [`# ${file} · lineAlgo:${LINE_ALGO} · pdfjs-dist ${pdfjsVersion()}`];
      for (const p of pages) {
        const pl = computePageLines(p.items, p.viewport);
        out.push("", `## page ${p.pageNumber} (${Math.round(p.viewport.width)}x${Math.round(p.viewport.height)}, ${pl.lines.length} lines)`);
        for (const l of pl.lines) out.push(`${String(l.number).padStart(3)}\t${l.text}`);
      }
      await expect(out.join("\n") + "\n").toMatchFileSnapshot(path.join(SNAP_DIR, `${name}.lines.txt`));
    });

    const quotes = FIXTURE_QUOTES.filter((q) => q.file === file);
    if (quotes.length === 0) continue;
    test(`${file} quotes`, async () => {
      const pages = await loadPdfPages(path.join(FIXTURES_DIR, file));
      const out: string[] = [`# ${file} · quotes (§4.5) · lineAlgo:${LINE_ALGO}`];
      for (const q of quotes) {
        const p = pages[q.page - 1];
        expect(p, `${file} page ${q.page}`).toBeDefined();
        const sel = findSelection(p.items, q.text);
        expect(sel, `sentence not found on ${file} p${q.page}: ${q.text}`).not.toBeNull();
        const pl = computePageLines(p.items, p.viewport);
        const r = extractQuote(p.items, pl, sel!.start, sel!.end);
        // Reversed selections must give the same result.
        expect(extractQuote(p.items, pl, sel!.end, sel!.start)).toEqual(r);
        const range = r.lines.end > r.lines.start ? `${r.lines.start}-${r.lines.end}` : `${r.lines.start}`;
        out.push("", `[${q.page}p] line ${range}`, "```", r.text, "```");
      }
      await expect(out.join("\n") + "\n").toMatchFileSnapshot(path.join(SNAP_DIR, `${name}.quotes.txt`));
    });
  }
});
