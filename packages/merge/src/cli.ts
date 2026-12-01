// Node CLI layer: file system and git around the pure merge module (§10.4).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname as pathDirname, resolve } from "node:path";
import { unifiedDiff } from "./diff";
import { dirName, findIncludeRefs, normPath, relPath, resolveInclude } from "./graph";
import { formatRemoveReport, formatReport, planCommentsFile, planMerge, planRemove } from "./merge";
import type { FileEdit, FileSet } from "./merge";

export const VERSION = "0.3.0";

const HELP = `reviewable-merge ${VERSION}

Usage:
  reviewable-merge <review.md> --main <main.tex> [--dry-run] [--force] [--mark]
  reviewable-merge <review.md> --main <main.tex> --comments <out.tex> [--dry-run]
  reviewable-merge --remove [--id <id>]... --main <main.tex> [--dry-run] [--force]

Options:
  --main <file>   main .tex file; only files reachable through \\input/\\include/\\subfile are touched (required)
  --comments <f>  do not change the sources: write a comments file for \\usepackage[comments=<f>]{reviewable},
                  which shows the comments in the PDF (positions found like a merge; unplaced ones are listed)
  --dry-run       print a unified diff and the report, write nothing
  --force         ignore a dirty git working tree
  --mark          also add a line \\reviewmark{<id>}% after each new block (a visible mark drawn by
                  reviewable.sty; needs \\usepackage{reviewable}; only in the document body and lists)
  --remove        delete the review comment blocks (all, or only the given --id)
  --id <id>       limit --remove to this comment id (repeatable)
  -h, --help      show this help
  -v, --version   show the version
`;

export interface CliIo {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  cwd: string;
}

interface Args {
  review?: string;
  main?: string;
  comments?: string;
  dryRun: boolean;
  force: boolean;
  mark: boolean;
  remove: boolean;
  ids: string[];
  help: boolean;
  version: boolean;
}

function parseArgs(argv: string[]): Args {
  const a: Args = { dryRun: false, force: false, mark: false, remove: false, ids: [], help: false, version: false };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    const val = (name: string): string => {
      const eq = t.indexOf("=");
      if (eq > 0) return t.slice(eq + 1);
      if (i + 1 >= argv.length) throw new Error(`${name} needs a value`);
      return argv[++i];
    };
    if (t === "--dry-run") a.dryRun = true;
    else if (t === "--force") a.force = true;
    else if (t === "--mark") a.mark = true;
    else if (t === "--remove") a.remove = true;
    else if (t === "-h" || t === "--help") a.help = true;
    else if (t === "-v" || t === "--version") a.version = true;
    else if (t === "--main" || t.startsWith("--main=")) a.main = val("--main");
    else if (t === "--id" || t.startsWith("--id=")) a.ids.push(val("--id"));
    else if (t === "--comments" || t.startsWith("--comments=")) a.comments = val("--comments");
    else if (t.startsWith("-") && t !== "-") throw new Error(`unknown option: ${t}`);
    else if (a.review === undefined) a.review = t;
    else throw new Error(`unexpected argument: ${t}`);
  }
  return a;
}

/** Decode keeping the BOM; invalid UTF-8 falls back to a lenient decode and marks the file read-only. */
function readSource(path: string): { text: string; writable: boolean } {
  const buf = readFileSync(path);
  try {
    return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buf), writable: true };
  } catch {
    return { text: new TextDecoder("latin1").decode(buf), writable: false };
  }
}

/** Load main and every file reachable through include commands. */
function loadFileSet(mainAbs: string): FileSet {
  const files: FileSet = new Map();
  const mainKey = normPath(mainAbs);
  const mainDir = dirName(mainKey);
  const tryLoad = (key: string): boolean => {
    if (files.has(key)) return true;
    try {
      if (!statSync(key).isFile()) return false;
    } catch {
      return false;
    }
    files.set(key, readSource(key));
    return true;
  };
  if (!tryLoad(mainKey)) throw new Error(`cannot read main file: ${mainAbs}`);
  const queue = [mainKey];
  while (queue.length) {
    const f = queue.shift()!;
    const text = files.get(f)!.text.replace(/^﻿/, "");
    for (const ref of findIncludeRefs(text)) {
      const had = new Set(files.keys());
      const target = resolveInclude(ref, f, mainDir, tryLoad);
      if (target && !had.has(target)) queue.push(target);
    }
  }
  return files;
}

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

function writeEdits(edits: FileEdit[], backup: boolean): void {
  for (const e of edits) {
    if (backup) writeFileSync(e.path + ".bak", Buffer.from(e.original, "utf8"));
    writeFileSync(e.path, Buffer.from(e.updated, "utf8"));
  }
}

/** --comments: write the comments file for reviewable.sty; the sources are only read. */
function writeCommentsFile(args: Args, io: CliIo, mainAbs: string, mainKey: string, baseDir: string): number {
  const out = resolve(io.cwd, args.comments!);
  const outKey = normPath(out);
  if (/\.md$/i.test(out) || outKey === mainKey) {
    io.stderr("error: --comments needs a new .tex file name (e.g. main-review.tex), not the review or the main file\n");
    return 2;
  }
  let text: string;
  let reportText: string;
  try {
    const files = loadFileSet(mainAbs);
    if (files.has(outKey)) throw new Error(`${args.comments} is one of the document's source files`);
    const review = readFileSync(resolve(io.cwd, args.review!), "utf8");
    const plan = planCommentsFile(review, files, { main: mainKey });
    text = plan.text;
    reportText = formatReport(plan.report, { baseDir, dryRun: args.dryRun });
  } catch (e) {
    io.stderr(`error: ${(e as Error).message}\n`);
    return 1;
  }
  if (args.dryRun) {
    io.stdout(text);
    io.stdout(reportText);
    return 0;
  }
  try {
    writeFileSync(out, Buffer.from(text, "utf8"));
  } catch (e) {
    io.stderr(`error: ${(e as Error).message}\n`);
    return 1;
  }
  const rel = relPath(outKey, baseDir);
  io.stdout(reportText);
  io.stdout(`Wrote ${rel}. Show the comments in the PDF with \\usepackage[comments=${rel}]{reviewable}.\n`);
  return 0;
}

/** Run the CLI; returns the process exit code. */
export function main(argv: string[], io: CliIo): number {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    io.stderr(`error: ${(e as Error).message}\n\n${HELP}`);
    return 2;
  }
  if (args.help) {
    io.stdout(HELP);
    return 0;
  }
  if (args.version) {
    io.stdout(VERSION + "\n");
    return 0;
  }
  if (!args.main) {
    io.stderr(`error: --main <main.tex> is required\n\n${HELP}`);
    return 2;
  }
  if (!args.remove && !args.review) {
    io.stderr(`error: a review .md file is required (or use --remove)\n\n${HELP}`);
    return 2;
  }
  if (args.remove && args.review) {
    io.stderr("error: --remove does not take a review file\n");
    return 2;
  }
  if (args.comments !== undefined && (args.remove || args.mark)) {
    io.stderr("error: --comments cannot be combined with --remove or --mark\n");
    return 2;
  }

  const mainAbs = resolve(io.cwd, args.main);
  if (!existsSync(mainAbs)) {
    io.stderr(`error: main file not found: ${mainAbs}\n`);
    return 1;
  }
  const mainKey = normPath(mainAbs);
  const baseDir = dirName(mainKey);
  if (args.comments !== undefined) return writeCommentsFile(args, io, mainAbs, mainKey, baseDir);
  let edits: FileEdit[];
  let reportText: string;
  try {
    const files = loadFileSet(mainAbs);
    if (args.remove) {
      const plan = planRemove(files, args.ids, { main: mainKey });
      edits = plan.edits;
      reportText = formatRemoveReport(plan.report, { baseDir, dryRun: args.dryRun });
    } else {
      const review = readFileSync(resolve(io.cwd, args.review!), "utf8");
      const plan = planMerge(review, files, { main: mainKey, mark: args.mark });
      edits = plan.edits;
      reportText = formatReport(plan.report, { baseDir, dryRun: args.dryRun });
    }
  } catch (e) {
    io.stderr(`error: ${(e as Error).message}\n`);
    return 1;
  }

  if (args.dryRun) {
    for (const e of edits) io.stdout(unifiedDiff(relPath(e.path, baseDir), e.original, e.updated));
    io.stdout(reportText);
    return 0;
  }

  let inGit = false;
  if (edits.length) {
    const top = git(pathDirname(mainAbs), ["rev-parse", "--is-inside-work-tree"]);
    inGit = top !== null && top.trim() === "true";
    if (inGit) {
      const status = git(pathDirname(mainAbs), ["status", "--porcelain"]);
      if (status && status.trim() !== "" && !args.force) {
        io.stderr(
          "error: the git working tree has uncommitted changes. Commit or stash them first, or pass --force.\n" +
            status.split("\n").slice(0, 10).join("\n") +
            "\n",
        );
        return 1;
      }
    }
  }
  try {
    writeEdits(edits, !inGit);
  } catch (e) {
    io.stderr(`error: ${(e as Error).message}\n`);
    return 1;
  }
  io.stdout(reportText);
  if (edits.length) io.stdout(`Wrote ${edits.length} file(s)${inGit ? "" : " (originals saved as <file>.bak)"}.\n`);
  return 0;
}
