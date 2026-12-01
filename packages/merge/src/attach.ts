// reviewable-attach (§10.2 L3): after compilation, embed the relativized SyncTeX file in the PDF as
// `reviewable-synctex.gz` (Catalog /Names /EmbeddedFiles), next to reviewable.sty's `reviewable-map.json`.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { embedFile, PdfDocument } from "./pdf";
import { relativizeSynctex } from "./synctex";

export const ATTACH_VERSION = "0.2.0";
export const SYNCTEX_ATTACHMENT = "reviewable-synctex.gz";

export interface AttachResult {
  bytes: Uint8Array;
  changed: boolean;
  kept: string[];
  dropped: number;
}

/**
 * Pure part: relativize `synctex` (gzipped or plain) and embed it in `pdf`.
 * Throws when the SyncTeX file does not have the PDF's page count (it belongs to another build).
 */
export function attachSynctex(
  pdf: Uint8Array,
  synctex: Uint8Array,
  opts: { mainDir?: string; cwd?: string } = {},
): AttachResult {
  const gz = synctex[0] === 0x1f && synctex[1] === 0x8b;
  const raw = gz ? gunzipSync(synctex) : Buffer.from(synctex);
  let text: string;
  let encoding: "utf8" | "latin1" = "utf8";
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch {
    text = raw.toString("latin1");
    encoding = "latin1";
  }
  if (!/^SyncTeX Version:/.test(text)) throw new Error("not a SyncTeX file");
  const rel = relativizeSynctex(text, { ...opts, encoding });
  const pages = new PdfDocument(pdf).pageCount();
  if (pages && rel.pages !== pages) {
    throw new Error(`the SyncTeX file has ${rel.pages} pages, the PDF ${pages}: they come from different builds`);
  }
  // gzip with a fixed header (no time stamp), so that the same build gives the same bytes
  const data = gzipSync(Buffer.from(rel.text, encoding), { level: 9 });
  const { bytes, changed } = embedFile(pdf, SYNCTEX_ATTACHMENT, data, {
    mime: "application/gzip",
    description: "SyncTeX data with paths relative to the main file (reviewable-attach)",
  });
  return { bytes, changed, kept: rel.kept, dropped: rel.dropped };
}

const HELP = `reviewable-attach ${ATTACH_VERSION}

Embed the SyncTeX file of a finished LaTeX build in its PDF, as the attachment ${SYNCTEX_ATTACHMENT}
(paths relative to the main file; files outside the project folder and generated files are left out).
Run it after the compilation (e.g. latexmk's $success_cmd), never during it.

Usage:
  reviewable-attach <file.pdf> [--synctex <file.synctex.gz>] [--main <main.tex>] [--out <out.pdf>]

Options:
  --synctex <file>  SyncTeX file (default: <file>.synctex.gz or <file>.synctex next to the PDF)
  --main <file>     main .tex file; paths are made relative to its folder (default: the first input of the
                    SyncTeX file)
  --out <file>      write the result here instead of updating the PDF in place
  -q, --quiet       print nothing on success
  -h, --help        show this help
  -v, --version     show the version
`;

export interface AttachIo {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  cwd: string;
}

/** Run the CLI; returns the exit code. */
export function attachMain(argv: string[], io: AttachIo): number {
  let pdfArg: string | undefined;
  let synArg: string | undefined;
  let mainArg: string | undefined;
  let outArg: string | undefined;
  let quiet = false;
  try {
    for (let i = 0; i < argv.length; i++) {
      const t = argv[i];
      const val = () => {
        const eq = t.indexOf("=");
        if (eq > 0) return t.slice(eq + 1);
        if (i + 1 >= argv.length) throw new Error(`${t} needs a value`);
        return argv[++i];
      };
      if (t === "-h" || t === "--help") {
        io.stdout(HELP);
        return 0;
      } else if (t === "-v" || t === "--version") {
        io.stdout(ATTACH_VERSION + "\n");
        return 0;
      } else if (t === "-q" || t === "--quiet") quiet = true;
      else if (t === "--synctex" || t.startsWith("--synctex=")) synArg = val();
      else if (t === "--main" || t.startsWith("--main=")) mainArg = val();
      else if (t === "--out" || t.startsWith("--out=")) outArg = val();
      else if (t.startsWith("-") && t !== "-") throw new Error(`unknown option: ${t}`);
      else if (pdfArg === undefined) pdfArg = t;
      else throw new Error(`unexpected argument: ${t}`);
    }
    if (!pdfArg) throw new Error("a PDF file is required");
  } catch (e) {
    io.stderr(`error: ${(e as Error).message}\n\n${HELP}`);
    return 2;
  }
  const pdfPath = resolve(io.cwd, pdfArg.replace(/\.pdf$/i, "") + ".pdf");
  const stem = pdfPath.replace(/\.pdf$/i, "");
  const synPath = synArg ? resolve(io.cwd, synArg) : [stem + ".synctex.gz", stem + ".synctex"].find((p) => existsSync(p));
  if (!existsSync(pdfPath)) {
    io.stderr(`error: PDF not found: ${pdfPath}\n`);
    return 1;
  }
  if (!synPath || !existsSync(synPath)) {
    io.stderr(`error: no SyncTeX file for ${basename(pdfPath)} (build with -synctex=1, or pass --synctex)\n`);
    return 1;
  }
  try {
    const res = attachSynctex(readFileSync(pdfPath), readFileSync(synPath), {
      mainDir: mainArg ? dirname(resolve(io.cwd, mainArg)) : undefined,
      cwd: dirname(synPath),
    });
    const out = outArg ? resolve(io.cwd, outArg) : pdfPath;
    if (res.changed || out !== pdfPath) {
      const tmp = out + ".reviewable-tmp";
      writeFileSync(tmp, res.bytes);
      renameSync(tmp, out);
    }
    if (!quiet) {
      io.stdout(
        res.changed
          ? `${basename(out)}: attached ${SYNCTEX_ATTACHMENT} (${res.kept.length} source file(s): ${res.kept.join(", ") || "none"}; ${res.dropped} other input(s) left out)\n`
          : `${basename(out)}: ${SYNCTEX_ATTACHMENT} is already attached and up to date\n`,
      );
    }
    return 0;
  } catch (e) {
    io.stderr(`error: ${(e as Error).message}\n`);
    return 1;
  }
}
