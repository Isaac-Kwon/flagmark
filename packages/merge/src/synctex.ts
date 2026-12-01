// SyncTeX files for embedding (§10.2 L3, reviewable-attach): relativize the input paths against the main file's
// folder and drop every input outside the project (TeX installation, absolute paths, generated files).
import { dirName, normPath } from "./graph";

/** Source extensions that are kept (like reviewable.sty: generated files such as .aux/.toc/.bbl are dropped). */
export const SOURCE_EXTENSIONS = ["tex", "ltx", "latex"];

export interface RelativizeOptions {
  /** Absolute folder of the main .tex file. Default: the folder of the first input (`Input:1`, the main file). */
  mainDir?: string;
  /** Absolute folder that relative input paths refer to (TeX's working directory). Default: `mainDir`. */
  cwd?: string;
  /** Encoding of `text` for the byte offsets (default utf8; latin1 when the file is not valid UTF-8). */
  encoding?: "utf8" | "latin1";
}

export interface RelativizeResult {
  text: string;
  /** Kept inputs (relative paths), in order. */
  kept: string[];
  /** Number of dropped `Input:` lines. */
  dropped: number;
  /** Number of pages (`{` records). */
  pages: number;
}

const isAbs = (p: string) => p.startsWith("/") || /^[A-Za-z]:\//.test(p) || p.startsWith("//");

/** Comparison key: Windows drive paths are case-insensitive. */
const key = (p: string) => (/^[A-Za-z]:\//.test(p) ? p.toLowerCase() : p);

/**
 * Rewrite a (decompressed) SyncTeX file: each `Input:<tag>:<path>` line gets the path relative to the main folder,
 * or is removed when the file is outside it or not a source file (records with that tag then refer to no input
 * and must be ignored by readers). The `!<offset>` records (byte offsets) are recomputed.
 */
export function relativizeSynctex(text: string, opts: RelativizeOptions = {}): RelativizeResult {
  const lines = text.split("\n");
  const first = lines.map((l) => /^Input:1:(.*)$/.exec(l.replace(/\r$/, ""))).find(Boolean);
  const firstPath = first ? normPath(first[1].replace(/\\/g, "/")) : "";
  const absolutize = (p: string, cwd: string) => {
    const s = p.replace(/\\/g, "/");
    return isAbs(s) ? normPath(s) : normPath((cwd ? cwd + "/" : "") + s);
  };
  const cwd0 = opts.cwd ? normPath(opts.cwd.replace(/\\/g, "/")) : "";
  const mainDir = normPath(
    (opts.mainDir ?? (firstPath ? dirName(absolutize(firstPath, cwd0)) : cwd0)).replace(/\\/g, "/"),
  );
  const cwd = cwd0 || mainDir;
  const base = key(mainDir.endsWith("/") ? mainDir : mainDir + "/");

  const kept: string[] = [];
  let dropped = 0;
  let pages = 0;
  const out: string[] = [];
  for (const raw of lines) {
    const cr = raw.endsWith("\r") ? "\r" : "";
    const line = cr ? raw.slice(0, -1) : raw;
    const m = /^Input:(\d+):(.*)$/.exec(line);
    if (m) {
      const abs = absolutize(m[2], cwd);
      const rel = key(abs).startsWith(base) ? abs.slice(base.length) : null;
      const ext = rel ? (/\.([^./]+)$/.exec(rel)?.[1] ?? "").toLowerCase() : "";
      if (rel && !rel.split("/").includes("..") && SOURCE_EXTENSIONS.includes(ext)) {
        out.push(`Input:${m[1]}:${rel}${cr}`);
        if (!kept.includes(rel)) kept.push(rel);
      } else dropped++;
      continue;
    }
    if (/^\{\d+/.test(line)) pages++;
    out.push(raw);
  }
  // `!<n>`: byte offset of this record from the previous one (the first: from the start of the file)
  let offset = 0;
  let lastBang = 0;
  const final = out.map((l, i) => {
    let s = l;
    if (/^!\d+\r?$/.test(l)) {
      s = `!${offset - lastBang}${l.endsWith("\r") ? "\r" : ""}`;
      lastBang = offset;
    }
    offset += Buffer.byteLength(s, opts.encoding ?? "utf8") + (i < out.length - 1 ? 1 : 0);
    return s;
  });
  return { text: final.join("\n"), kept, dropped, pages };
}
