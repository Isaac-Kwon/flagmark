import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync, gunzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { attachMain, attachSynctex, SYNCTEX_ATTACHMENT } from "../src/attach";
import { embedFile, PdfDocument } from "../src/pdf";
import { relativizeSynctex } from "../src/synctex";

// ---------------------------------------------------------------------------
// pdf.js (repository root) as the independent reader

async function readWithPdfjs(bytes: Uint8Array) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const doc = await task.promise;
  try {
    const text: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const tc = await (await doc.getPage(n)).getTextContent();
      text.push(tc.items.map((it) => ("str" in it ? it.str : "")).join(""));
    }
    const raw = (await doc.getAttachments()) as unknown;
    const entries: [string, { content?: Uint8Array }][] =
      raw instanceof Map ? [...raw.entries()] : Object.entries((raw ?? {}) as Record<string, { content?: Uint8Array }>);
    const attachments: Record<string, Uint8Array> = {};
    for (const [k, a] of entries) {
      const getContent = (doc as unknown as { getAttachmentContent?: (k: string) => Promise<Uint8Array> }).getAttachmentContent;
      attachments[k] = a.content ?? (getContent ? await getContent.call(doc, k) : new Uint8Array());
    }
    return { numPages: doc.numPages, text, attachments };
  } finally {
    await task.destroy();
  }
}

// ---------------------------------------------------------------------------
// Hand-made PDFs

const PAGE_CONTENT = "BT /F1 12 Tf 72 720 Td (Hello attach) Tj ET";

/** One page, classic xref table; optionally an existing embedded file and a /Names dictionary with /Dests. */
function classicPdf(opts: { embedded?: boolean } = {}): Uint8Array {
  const objs: string[] = [];
  const names = opts.embedded ? " /Names 7 0 R" : "";
  objs[1] = `<< /Type /Catalog /Pages 2 0 R${names} >>`;
  objs[2] = "<< /Type /Pages /Kids [3 0 R] /Count 1 >>";
  objs[3] = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>";
  objs[4] = `<< /Length ${PAGE_CONTENT.length} >>\nstream\n${PAGE_CONTENT}\nendstream`;
  objs[5] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  if (opts.embedded) {
    objs[6] = "<< /Length 5 /Type /EmbeddedFile >>\nstream\nhello\nendstream";
    objs[7] = "<< /Dests 9 0 R /EmbeddedFiles << /Names [(old.txt) 8 0 R] >> >>";
    objs[8] = "<< /Type /Filespec /F (old.txt) /EF << /F 6 0 R >> >>";
    objs[9] = "<< /Names [(dest) [3 0 R /XYZ 0 792 0]] >>";
  }
  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offs: number[] = [];
  for (let i = 1; i < objs.length; i++) {
    offs[i] = out.length;
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) out += `${String(offs[i]).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>] >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}

/** PDF 1.5: catalog, pages, page and font in an object stream; xref stream with a PNG predictor. */
function xrefStreamPdf(): Uint8Array {
  const inStm: [number, string][] = [
    [1, "<< /Type /Catalog /Pages 2 0 R >>"],
    [2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>"],
    [3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>"],
    [5, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"],
  ];
  let body = "";
  const header: string[] = [];
  for (const [n, t] of inStm) {
    header.push(`${n} ${body.length}`);
    body += t + "\n";
  }
  const head = header.join(" ") + "\n";
  const stmData = deflateSync(Buffer.from(head + body, "latin1"));
  let out = "%PDF-1.5\n%\xe2\xe3\xcf\xd3\n";
  const off: Record<number, number> = {};
  off[4] = out.length;
  out += `4 0 obj\n<< /Length ${PAGE_CONTENT.length} >>\nstream\n${PAGE_CONTENT}\nendstream\nendobj\n`;
  off[6] = out.length;
  out += `6 0 obj\n<< /Type /ObjStm /N ${inStm.length} /First ${head.length} /Filter /FlateDecode /Length ${stmData.length} >>\nstream\n`;
  const parts: Buffer[] = [Buffer.from(out, "latin1"), stmData];
  let pos = Buffer.byteLength(out, "latin1") + stmData.length;
  const tail1 = "\nendstream\nendobj\n";
  parts.push(Buffer.from(tail1));
  pos += tail1.length;
  off[7] = pos;
  // rows: type(1) field2(2) field3(2), PNG "up" predictor
  const rows: number[][] = [];
  const entry = (n: number): number[] => {
    if (n === 0) return [0, 0, 0, 0xff, 0xff];
    const s = inStm.findIndex(([m]) => m === n);
    if (s >= 0) return [2, 0, 6, 0, s];
    return [1, (off[n] >> 8) & 0xff, off[n] & 0xff, 0, 0];
  };
  for (let n = 0; n < 8; n++) rows.push(entry(n));
  const png: number[] = [];
  rows.forEach((r, i) => {
    png.push(2);
    r.forEach((b, j) => png.push((b - (i > 0 ? rows[i - 1][j] : 0)) & 0xff));
  });
  const xdata = deflateSync(Buffer.from(png));
  const xhead = `7 0 obj\n<< /Type /XRef /Size 8 /Root 1 0 R /W [1 2 2] /Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 5 >> /Length ${xdata.length} >>\nstream\n`;
  parts.push(Buffer.from(xhead, "latin1"), xdata, Buffer.from(`\nendstream\nendobj\nstartxref\n${off[7]}\n%%EOF\n`, "latin1"));
  return new Uint8Array(Buffer.concat(parts));
}

describe("embedFile", () => {
  for (const [label, make] of [
    ["classic xref table", () => classicPdf()],
    ["classic table with existing attachment and /Dests", () => classicPdf({ embedded: true })],
    ["xref stream + object stream (PNG predictor)", xrefStreamPdf],
  ] as const) {
    it(`appends an incremental update: ${label}`, async () => {
      const pdf = make();
      const before = await readWithPdfjs(pdf);
      expect(before.text[0]).toContain("Hello attach");
      const data = new Uint8Array(Buffer.from("payload ( ) \\ bytes \u00ff", "latin1"));
      const r = embedFile(pdf, "reviewable-synctex.gz", data, { mime: "application/gzip" });
      expect(r.changed).toBe(true);
      // the original bytes are untouched
      expect(Buffer.from(r.bytes.subarray(0, pdf.length)).equals(Buffer.from(pdf))).toBe(true);
      const after = await readWithPdfjs(r.bytes);
      expect(after.numPages).toBe(1);
      expect(after.text).toEqual(before.text);
      expect(Buffer.from(after.attachments["reviewable-synctex.gz"]).equals(Buffer.from(data))).toBe(true);
      for (const k of Object.keys(before.attachments)) expect(after.attachments[k]).toEqual(before.attachments[k]);
      // our own reader sees the same
      const doc = new PdfDocument(r.bytes);
      expect(doc.pageCount()).toBe(1);
      expect(doc.embeddedFiles().map((e) => e.key)).toEqual([...Object.keys(before.attachments), "reviewable-synctex.gz"].sort());
      // same content again: unchanged; new content: replaced (one entry)
      expect(embedFile(r.bytes, "reviewable-synctex.gz", data).changed).toBe(false);
      const r2 = embedFile(r.bytes, "reviewable-synctex.gz", new Uint8Array([1, 2, 3]));
      const again = await readWithPdfjs(r2.bytes);
      expect([...again.attachments["reviewable-synctex.gz"]]).toEqual([1, 2, 3]);
      expect(Object.keys(again.attachments).length).toBe(Object.keys(after.attachments).length);
      if (label.includes("Dests")) {
        const names = new PdfDocument(r2.bytes);
        const root = names.object(names.rootRef.num)!;
        const nd = names.resolve(root.value.k === "dict" ? root.value.entries.find((e) => e.key === "Names")?.value : undefined, root.src)!;
        expect(nd.src.slice(nd.value.start, nd.value.end)).toContain("/Dests 9 0 R");
      }
    });
  }

  it("refuses encrypted files", () => {
    const pdf = Buffer.from(classicPdf()).toString("latin1").replace("/Root 1 0 R", "/Root 1 0 R /Encrypt 5 0 R");
    expect(() => embedFile(new Uint8Array(Buffer.from(pdf, "latin1")), "x", new Uint8Array())).toThrow(/encrypted/);
  });
});

// ---------------------------------------------------------------------------
// SyncTeX

function bangsOk(text: string): boolean {
  let last = 0;
  let pos = 0;
  for (const line of text.split("\n")) {
    const m = /^!(\d+)$/.exec(line);
    if (m) {
      if (Number(m[1]) !== pos - last) return false;
      last = pos;
    }
    pos += Buffer.byteLength(line, "utf8") + 1;
  }
  return true;
}

const SAMPLE = [
  "SyncTeX Version:1",
  "Input:1:C:/Users/Some One/proj/./main.tex",
  "Input:2:c:/texlive/2025/texmf-dist/tex/latex/base/article.cls",
  "Input:3:C:/Users/Some One/proj/./main.aux",
  "Input:4:c:/users/some one/proj/./chapters/ch1.tex",
  "Input:5:./chapters/ch2.tex",
  "Input:6:C:/Users/Some One/other/x.tex",
  "Output:pdf",
  "Magnification:1000",
  "Unit:1",
  "X Offset:0",
  "Y Offset:0",
  "Content:",
  "!300",
  "{1",
  "[1,13:4736286,46220574:26673152,41484288,0",
  "(4,8:8799518,8865054:22609920,491520,163840",
  ")",
  "]",
  "!77",
  "}1",
  "Input:7:C:/Users/Some One/proj/./main.aux",
  "!40",
  "Postamble:",
  "Count:3",
  "!20",
  "Post scriptum:",
  "",
].join("\n");

describe("relativizeSynctex", () => {
  const r = relativizeSynctex(SAMPLE);
  it("keeps project sources with relative paths and drops everything else", () => {
    expect(r.kept).toEqual(["main.tex", "chapters/ch1.tex", "chapters/ch2.tex"]);
    expect(r.dropped).toBe(4);
    expect(r.pages).toBe(1);
    expect(r.text).not.toMatch(/Users|texlive|\.aux|other/);
    expect(r.text).toContain("Input:4:chapters/ch1.tex");
    expect(r.text).toContain("(4,8:8799518");
  });
  it("recomputes the byte offset records", () => {
    expect(bangsOk(r.text)).toBe(true);
    expect(r.text.match(/^!\d+$/gm)!.length).toBe(4);
  });
  it("uses --main's folder when given", () => {
    const m = relativizeSynctex(SAMPLE, { mainDir: "C:/Users/Some One", cwd: "C:/Users/Some One/proj" });
    expect(m.kept).toEqual(["proj/main.tex", "proj/chapters/ch1.tex", "proj/chapters/ch2.tex", "other/x.tex"]);
  });
  it("handles POSIX paths", () => {
    const t = SAMPLE.replace(/C:\/Users\/Some One/g, "/home/u").replace("c:/users/some one", "/home/u").replace(/c:\/texlive/g, "/usr/share/texlive");
    expect(relativizeSynctex(t).kept).toEqual(["main.tex", "chapters/ch1.tex", "chapters/ch2.tex"]);
  });
});

// ---------------------------------------------------------------------------
// Real builds (skipped without TeX)

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const have = (cmd: string) => spawnSync(cmd, ["--version"], { stdio: "ignore" }).status === 0;
const qpdf = have("qpdf");

// embedfile does not support xdvipdfmx: there the same with dvipdfmx specials
const XDV_EMBED = String.raw`\special{pdf:fstream @nf (note.txt) <</Type /EmbeddedFile>>}%
\special{pdf:obj @ns <</Type /Filespec /F (note.txt) /UF (note.txt) /EF <</F @nf>>>>}%
\special{pdf:obj @nn <</Names [(note.txt) @ns]>>}\special{pdf:put @names <</EmbeddedFiles @nn>>}%
`;
const PDF_EMBED = String.raw`\usepackage{embedfile}
\embedfile{note.txt}
`;
const DOC = (pre: string, xetex: boolean) =>
  pre +
  String.raw`\documentclass{article}
` +
  (xetex ? "" : PDF_EMBED) +
  String.raw`\begin{document}
` +
  (xetex ? XDV_EMBED : "") +
  String.raw`\input{chapters/one}
Main file text.
\end{document}
`;

const BUILDS: { engine: string; label: string; pre: string }[] = [
  { engine: "pdflatex", label: "pdfLaTeX, object streams", pre: "" },
  { engine: "pdflatex", label: "pdfLaTeX, classic xref", pre: "\\pdfobjcompresslevel=0 " },
  { engine: "lualatex", label: "LuaLaTeX, classic xref", pre: "\\directlua{pdf.setobjcompresslevel(0)}" },
  { engine: "lualatex", label: "LuaLaTeX, object streams", pre: "" },
  { engine: "xelatex", label: "XeLaTeX (xdvipdfmx)", pre: "" },
];

describe("reviewable-attach on real builds", () => {
  for (const b of BUILDS) {
    it.skipIf(!have(b.engine))(`${b.label}: both attachments readable, pages and text unchanged`, { timeout: 120000 }, async () => {
      const dir = mkdtempSync(join(tmpdir(), "reviewable-attach-"));
      dirs.push(dir);
      writeFileSync(join(dir, "main.tex"), DOC(b.pre, b.engine === "xelatex"));
      writeFileSync(join(dir, "note.txt"), "an embedded note\n");
      const ch = join(dir, "chapters");
      mkdirSync(ch);
      writeFileSync(join(ch, "one.tex"), "Chapter text from the included file.\n\n");
      const r = spawnSync(b.engine, ["-synctex=1", "-interaction=nonstopmode", "main.tex"], { cwd: dir, encoding: "utf8", timeout: 100000 });
      expect(r.status, r.stdout?.slice(-500)).toBe(0);
      const pdf = readFileSync(join(dir, "main.pdf"));
      const before = await readWithPdfjs(pdf);
      let out = "";
      const code = attachMain(["main.pdf"], { cwd: dir, stdout: (s) => (out += s), stderr: (s) => (out += s) });
      expect(code, out).toBe(0);
      expect(out).toContain("main.tex, chapters/one.tex");
      const updated = readFileSync(join(dir, "main.pdf"));
      const after = await readWithPdfjs(updated);
      expect(after.numPages).toBe(before.numPages);
      expect(after.text).toEqual(before.text);
      expect(new TextDecoder().decode(after.attachments["note.txt"])).toBe("an embedded note\n");
      const syn = gunzipSync(after.attachments[SYNCTEX_ATTACHMENT]).toString("utf8");
      expect(syn).toMatch(/^Input:1:main\.tex$/m);
      expect(syn).toMatch(/^Input:\d+:chapters\/one\.tex$/m);
      expect(syn).not.toContain(dir.replace(/\\/g, "/"));
      expect(bangsOk(syn)).toBe(true);
      // second run: nothing to do
      expect(attachMain(["main.pdf", "-q"], { cwd: dir, stdout: () => {}, stderr: () => {} })).toBe(0);
      expect(readFileSync(join(dir, "main.pdf")).length).toBe(updated.length);
      if (qpdf) expect(spawnSync("qpdf", ["--check", "main.pdf"], { cwd: dir }).status).toBe(0);
      // a SyncTeX file of another build is refused
      const two = attachSynctex.bind(null, new Uint8Array(updated));
      const other = readFileSync(join(dir, "main.synctex.gz"));
      const fake = Buffer.from(gunzipSync(other).toString("utf8").replace(/^\{1$/m, "{1\n}1\n{2"), "utf8");
      expect(() => two(new Uint8Array(fake))).toThrow(/different builds/);
    });
  }
});
