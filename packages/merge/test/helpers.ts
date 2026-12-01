import { cpSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { normPath } from "../src/graph";
import type { FileSet } from "../src/merge";

export const FIXTURES = resolve(fileURLToPath(new URL("./fixtures", import.meta.url)));

/** Copy fixtures/project to a temp dir; chapters/crlf.tex becomes CRLF, chapters/bom.tex gets a BOM. */
export function materializeProject(): string {
  const dir = mkdtempSync(join(tmpdir(), "reviewable-merge-"));
  cpSync(join(FIXTURES, "project"), dir, { recursive: true });
  const crlf = join(dir, "chapters/crlf.tex");
  writeFileSync(crlf, readFileSync(crlf, "utf8").replace(/\r?\n/g, "\r\n"));
  const bom = join(dir, "chapters/bom.tex");
  writeFileSync(bom, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), readFileSync(bom)]));
  return dir;
}

/** All files under dir as a FileSet (keys normalized, BOM kept). */
export function loadTree(dir: string): FileSet {
  const files: FileSet = new Map();
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tex$/.test(name)) files.set(normPath(p), { text: new TextDecoder("utf-8", { ignoreBOM: true }).decode(readFileSync(p)) });
    }
  };
  walk(dir);
  return files;
}

/** Raw bytes of every file under dir, for byte-identity checks. */
export function snapshotBytes(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.set(normPath(p), readFileSync(p).toString("hex"));
    }
  };
  walk(dir);
  return out;
}

export function applyEdits(files: FileSet, edits: { path: string; updated: string }[]): FileSet {
  const next: FileSet = new Map(files);
  for (const e of edits) next.set(e.path, { ...next.get(e.path)!, text: e.updated });
  return next;
}

export function reviewText(): string {
  return readFileSync(join(FIXTURES, "review.md"), "utf8");
}
