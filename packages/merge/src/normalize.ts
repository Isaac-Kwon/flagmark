// Text normalization for matching review quotes against LaTeX sources (§10.4).
//
// FIXED NORMALIZATION TABLE (same rules on both sides unless noted; documented in README):
//   whitespace / newlines ........ every run -> one space, trimmed
//   LaTeX comments ............... unescaped % to end of line (and the newline + next line's indent, like TeX) [TeX]
//   \emph \textbf \textit \texttt \textsc \underline \textrm ... command name and braces dropped, text kept [TeX]
//   ~ ........................... space [TeX]
//   -- / --- .................... en dash / em dash [TeX]
//   `` and '' .................... left / right double quote [TeX]
//   \% \& \_ \# \$ \{ \} \\ ...... literal char (\\ -> space) [TeX]
//   \- (discretionary hyphen) ..... removed [TeX]
//   ligatures fi fl ff ffi ffl .... decomposed (PDF side; harmless on TeX side)
//   typographic single quotes ..... folded to ' ; U+2010/2011 -> - ; U+00AD removed; ellipsis -> ...
//   spaces between two CJK characters dropped [both]
//   NFC ......................... both sides
//   hyphenated line break ........ "approx-\nimation" (or "approx- imation") -> "approximation" [quote]
//                                  (if that finds nothing, a second pass keeps the hyphen: "low-\npower" -> "low-power")
//   math ($..$, \(..\), \[..\], equation-like envs), \ref \eqref \pageref \cite ... -> wildcard char [TeX]
//   numbers (digit runs, "1, 2", "3-5") -> wildcard char, [wildcard] -> wildcard [both]
//       so rendered cite numbers "[3]" and ref numbers "2" in the quote match \cite{..} / \ref{..} in the source.
//   \eqref -> "(" wildcard ")" [TeX]
//   verbatim-like environments ..... content kept literally (no command processing) [TeX]
//   \begin{comment} content ........ dropped [TeX]
//   Everything else that is a control sequence is dropped; its braces are dropped.

/** Wildcard placeholder (private-use char). Matches only itself; both sides map rendered numbers to it. */
export const WILD = "";

export interface Norm {
  /** Normalized text. */
  text: string;
  /** Source offset (in the text given to normalizeTex) of each UTF-16 unit of `text`. Non-decreasing. */
  pos: number[];
}

const LIGATURES: Record<string, string> = {
  "ﬀ": "ff",
  "ﬁ": "fi",
  "ﬂ": "fl",
  "ﬃ": "ffi",
  "ﬄ": "ffl",
  "ﬅ": "st",
  "ﬆ": "st",
};

/** Per-character folding shared by both sides. */
export function foldChar(c: string): string {
  const lig = LIGATURES[c];
  if (lig !== undefined) return lig;
  switch (c) {
    case "‘":
    case "’":
    case "ʼ":
      return "'";
    case "‐":
    case "‑":
      return "-";
    case "­":
      return "";
    case "…":
      return "...";
    default:
      return c;
  }
}

// ---------------------------------------------------------------------------
// Comments

/**
 * Replace LaTeX comments with `fill` (length preserving). With fill "\u0000" the newline that ends a comment and
 * the next line's leading blanks are blanked too (TeX behaviour), so "foo%\n  bar" reads "foobar".
 */
export function maskComments(text: string, fill: string): string {
  const out = text.split("");
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text[i];
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (c === "%") {
      let j = i;
      while (j < n && text[j] !== "\n" && text[j] !== "\r") out[j++] = fill;
      if (fill === "\u0000") {
        if (j < n && text[j] === "\r") out[j++] = fill;
        if (j < n && text[j] === "\n") {
          out[j++] = fill;
          while (j < n && (text[j] === " " || text[j] === "\t")) out[j++] = fill;
        }
      }
      i = j;
      continue;
    }
    i++;
  }
  return out.join("");
}

// ---------------------------------------------------------------------------
// TeX side

const MATH_ENVS = new Set([
  "equation", "equation*", "align", "align*", "alignat", "alignat*", "aligned", "gather", "gather*", "multline",
  "multline*", "eqnarray", "eqnarray*", "flalign", "flalign*", "displaymath", "math", "split", "subequations",
]);
const VERBATIM_RE = /^(?:[A-Za-z]*verbatim\*?|lstlisting\*?|minted\*?|alltt|tcblisting|spverbatim)$/i;
const REF_CMDS = new Set(["ref", "eqref", "autoref", "cref", "Cref", "pageref", "vref", "nameref", "labelcref"]);
const CITE_RE = /^(?:cite[a-z]*|parencite|textcite|autocite|footcite|citep|citet)$/i;
/** Commands whose first N brace arguments are dropped ([..] optional args before each are skipped too). */
const DROP_ARGS: Record<string, number> = {
  label: 1, vspace: 1, hspace: 1, includegraphics: 1, usepackage: 1, RequirePackage: 1, documentclass: 1,
  pagestyle: 1, thispagestyle: 1, bibliography: 1, bibliographystyle: 1, newcommand: 2, renewcommand: 2,
  providecommand: 2, DeclareMathOperator: 2, newtheorem: 2, setlength: 2, setcounter: 2, addtolength: 2,
  addcontentsline: 3, definecolor: 3, hypersetup: 1, geometry: 1, fancyhead: 1, fancyfoot: 1, fancyhf: 1,
  lstset: 1, graphicspath: 1, textcolor: 1, color: 1, pagecolor: 1, href: 1, bibitem: 1, multicolumn: 2,
  cline: 1, setlist: 1, captionsetup: 1, usetikzlibrary: 1, input: 1, include: 1, subfile: 1, import: 2,
  subimport: 2, includeonly: 1, nocite: 1, newenvironment: 3, renewenvironment: 3, newcolumntype: 2,
  hyphenation: 1, linespread: 1, titleformat: 4, setmainfont: 1, setmonofont: 1, setsansfont: 1,
  setmainhangulfont: 1, setsansmathfont: 1, usetheme: 1, usecolortheme: 1, institute: 0,
};
/** Commands that may be followed by an optional [short title] that is not rendered. */
const SKIP_OPT = new Set([
  "section", "subsection", "subsubsection", "chapter", "part", "paragraph", "subparagraph", "caption", "footnote",
  "footnotetext", "title", "author", "frametitle", "captionof",
]);
const ENV_EXTRA_ARGS: Record<string, number> = {
  tabular: 1, "tabular*": 2, tabularx: 2, array: 1, minipage: 1, longtable: 1, multicols: 1, "multicols*": 1,
  tabulary: 2, column: 1, columns: 0, frame: 0, wrapfigure: 2, adjustbox: 1,
};
const REPLACE: Record<string, string> = {
  ldots: "...", dots: "...", textellipsis: "...", LaTeX: "LaTeX", TeX: "TeX", textendash: "–", textemdash: "—",
  ss: "ß", S: "§", P: "¶", textbackslash: "\\", textasciitilde: "~", textquoteright: "'", textquoteleft: "'",
  textquotedblleft: "“", textquotedblright: "”", textbullet: "•", copyright: "©", textregistered: "®",
};
const SPACE_CMDS = new Set([
  "item", "par", "newline", "linebreak", "newpage", "clearpage", "cleardoublepage", "bigskip", "medskip",
  "smallskip", "quad", "qquad", "hfill", "vfill", "\\",
]);
const COMBINING: Record<string, string> = {
  "'": "́", "`": "̀", "^": "̂", '"': "̈", "~": "̃", "=": "̄", ".": "̇",
};
const NUM_TEX_RE = /\d+(?:(?:[.,;]|--?|–)[\s~\u0000]*\d+)*/y;
const NUM_QUOTE_RE = /\d+(?:(?:[.,;]|[-–])\s*\d+)*/g;

function isLetter(c: string | undefined): boolean {
  return c !== undefined && /[A-Za-z]/.test(c);
}

/** Normalize LaTeX source text; keeps a map from every output unit to its source offset. */
export function normalizeTex(src: string): Norm {
  const m = maskComments(src, "\u0000");
  const n = m.length;
  const out: string[] = [];
  const pos: number[] = [];
  const push = (s: string, p: number) => {
    for (let k = 0; k < s.length; k++) {
      out.push(s[k]);
      pos.push(p);
    }
  };
  const space = (p: number) => {
    if (out.length && out[out.length - 1] !== " ") push(" ", p);
  };
  const wild = (p: number) => {
    if (!out.length || out[out.length - 1] !== WILD) push(WILD, p);
  };
  const isWs = (c: string) => c !== "\u0000" && /\s/.test(c);
  const skipWs = (i: number) => {
    while (i < n && (isWs(m[i]) || m[i] === "\u0000")) i++;
    return i;
  };
  /** After `{` at i: index after the balanced closing brace. */
  const skipBrace = (i: number): number => {
    let depth = 0;
    while (i < n) {
      const c = m[i];
      if (c === "\\") i += 2;
      else {
        if (c === "{") depth++;
        else if (c === "}" && --depth === 0) return i + 1;
        i++;
      }
    }
    return n;
  };
  const skipBracket = (i: number): number => {
    let depth = 0;
    while (i < n) {
      const c = m[i];
      if (c === "\\") i += 2;
      else {
        if (c === "{") depth++;
        else if (c === "}") depth--;
        else if (c === "]" && depth <= 0) return i + 1;
        i++;
      }
    }
    return n;
  };
  const skipOpt = (i: number): number => {
    const j = skipWs(i);
    return m[j] === "[" ? skipBracket(j + 1) : i;
  };
  const skipArgs = (i: number, count: number): number => {
    for (let a = 0; a < count; a++) {
      i = skipWs(i);
      while (m[i] === "[") i = skipWs(skipBracket(i + 1));
      if (m[i] === "{") i = skipBrace(i);
      else if (m[i] === "\\") {
        i++;
        if (isLetter(m[i])) while (isLetter(m[i])) i++;
        else i++;
      } else break;
    }
    return i;
  };
  const brace = (i: number): string | null => {
    const j = skipWs(i);
    if (m[j] !== "{") return null;
    const e = skipBrace(j);
    return src.slice(j + 1, e - 1);
  };
  /** Raw text (verbatim-like content, \verb): no command processing, whitespace collapsed, digits -> wildcard. */
  const raw = (from: number, to: number) => {
    let i = from;
    while (i < to) {
      const c = src[i];
      if (/\s/.test(c)) {
        space(i);
        i++;
      } else if (/\d/.test(c)) {
        NUM_TEX_RE.lastIndex = i;
        const mm = NUM_TEX_RE.exec(src);
        wild(i);
        i = mm ? i + mm[0].length : i + 1;
      } else {
        push(foldChar(c), i);
        i++;
      }
    }
  };

  let i = 0;
  while (i < n) {
    const c = m[i];
    if (c === "\u0000") {
      i++;
    } else if (isWs(c)) {
      space(i);
      i++;
    } else if (c === "\\") {
      i = command(i);
    } else if (c === "$") {
      const dbl = m[i + 1] === "$";
      let j = i + (dbl ? 2 : 1);
      let end = -1;
      while (j < n) {
        if (m[j] === "\\") j += 2;
        else if (m[j] === "$") {
          end = dbl ? (m[j + 1] === "$" ? j + 2 : -1) : j + 1;
          break;
        } else j++;
      }
      if (end < 0) i++;
      else {
        wild(i);
        i = end;
      }
    } else if (c === "~") {
      space(i);
      i++;
    } else if (c === "{" || c === "}" || c === "#") {
      i++;
    } else if (c === "&") {
      space(i);
      i++;
    } else if (c === "-") {
      let k = 0;
      while (m[i + k] === "-" && k < 3) k++;
      push(k === 3 ? "—" : k === 2 ? "–" : "-", i);
      i += k;
    } else if (c === "`") {
      if (m[i + 1] === "`") {
        push("“", i);
        i += 2;
      } else {
        push("'", i);
        i++;
      }
    } else if (c === "'" && m[i + 1] === "'") {
      push("”", i);
      i += 2;
    } else if (c >= "0" && c <= "9") {
      NUM_TEX_RE.lastIndex = i;
      const mm = NUM_TEX_RE.exec(m);
      wild(i);
      i += mm ? mm[0].length : 1;
    } else {
      push(foldChar(c), i);
      i++;
    }
  }

  function command(i0: number): number {
    let i = i0 + 1;
    const c2 = m[i];
    if (c2 === undefined) return n;
    if (!isLetter(c2)) {
      i++;
      switch (c2) {
        case "\\":
          if (m[i] === "*") i++;
          i = skipOpt(i);
          space(i0);
          return i;
        case "%": case "&": case "_": case "#": case "$": case "{": case "}":
          push(c2, i0);
          return i;
        case " ": case ",": case ";": case ":": case ">": case "<":
          space(i0);
          return i;
        case "(": case "[": {
          const close = c2 === "(" ? "\\)" : "\\]";
          const e = m.indexOf(close, i);
          wild(i0);
          return e < 0 ? n : e + 2;
        }
        case "'": case "`": case "^": case '"': case "~": case "=": case ".": {
          let base: string | null = null;
          let j = i;
          if (m[j] === "{") {
            const e = skipBrace(j);
            base = src.slice(j + 1, e - 1).replace(/^\\([ij])$/, "$1");
            j = e;
          } else if (m[j] === "\\" && (m[j + 1] === "i" || m[j + 1] === "j")) {
            base = m[j + 1];
            j += 2;
          } else if (m[j] !== undefined && isLetter(m[j])) {
            base = m[j];
            j++;
          }
          if (base && base.length === 1) {
            push((base + COMBINING[c2]).normalize("NFC"), i0);
            return j;
          }
          return i;
        }
        default:
          return i; // \- \/ \! \@ \| ...: dropped
      }
    }
    let j = i;
    while (isLetter(m[j])) j++;
    const name = m.slice(i, j);
    i = j;
    if (m[i] === "*") {
      if (name === "begin" || name === "end") {
        /* handled below */
      } else i++;
    }
    if (name === "begin" || name === "end") {
      const envName = brace(i);
      if (envName === null) return i;
      const afterName = skipBrace(skipWs(i));
      const env = envName.trim();
      if (name === "end") {
        space(i0);
        return afterName;
      }
      if (MATH_ENVS.has(env)) {
        const e = m.indexOf(`\\end{${env}}`, afterName);
        wild(i0);
        return e < 0 ? n : e + `\\end{${env}}`.length;
      }
      if (VERBATIM_RE.test(env)) {
        const e = src.indexOf(`\\end{${env}}`, afterName);
        space(i0);
        raw(afterName, e < 0 ? n : e);
        space(i0);
        return e < 0 ? n : e + `\\end{${env}}`.length;
      }
      if (env === "comment") {
        const e = src.indexOf("\\end{comment}", afterName);
        return e < 0 ? n : e + "\\end{comment}".length;
      }
      space(i0);
      return skipArgs(skipOpt(afterName), ENV_EXTRA_ARGS[env] ?? 0);
    }
    if (name === "verb") {
      const delim = m[i];
      if (delim && !isWs(delim)) {
        const e = src.indexOf(delim, i + 1);
        if (e > 0) {
          raw(i + 1, e);
          return e + 1;
        }
      }
      return i;
    }
    if (REF_CMDS.has(name) || CITE_RE.test(name)) {
      if (/^nocite$/i.test(name)) return skipArgs(i, 1);
      const e = skipArgs(skipOpt(skipOpt(i)), 1);
      if (name === "eqref") {
        push("(", i0);
        wild(i0);
        push(")", i0);
      } else wild(i0);
      return e;
    }
    if (name in DROP_ARGS) {
      return skipArgs(i, DROP_ARGS[name]);
    }
    if (name in REPLACE) {
      push(REPLACE[name], i0);
      return i;
    }
    if (SPACE_CMDS.has(name)) {
      space(i0);
      return SKIP_OPT.has(name) ? skipOpt(i) : i;
    }
    if (SKIP_OPT.has(name)) return skipOpt(i);
    return i; // unknown control word: dropped, its braces are dropped by the main loop
  }

  while (out.length && out[out.length - 1] === " ") {
    out.pop();
    pos.pop();
  }
  return dropCjkSpaces(collapseBracketWild(out.join(""), pos));
}

/** "[wildcard]" -> wildcard (rendered "[3]" for \cite and for literal "[3]" alike), keeping the offset map. */
function collapseBracketWild(text: string, pos: number[]): Norm {
  const re = new RegExp(`(?:\\[${WILD}\\]|${WILD})+`, "g");
  if (!text.includes(WILD)) return { text, pos };
  let outText = "";
  const outPos: number[] = [];
  let last = 0;
  for (let mm = re.exec(text); mm; mm = re.exec(text)) {
    outText += text.slice(last, mm.index) + WILD;
    for (let k = last; k < mm.index; k++) outPos.push(pos[k]);
    outPos.push(pos[mm.index]);
    last = mm.index + mm[0].length;
  }
  outText += text.slice(last);
  for (let k = last; k < text.length; k++) outPos.push(pos[k]);
  return { text: outText, pos: outPos };
}

const CJK = "\\p{Script=Hangul}\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}";
const CJK_GAP_RE = new RegExp(`(?<=[${CJK}]) (?=[${CJK}])`, "gu");

/**
 * Spaces between two CJK characters are dropped on both sides: a PDF line break inside a Korean/Japanese word
 * (a break between two syllables of one word) and a source space between words cannot be told apart.
 */
function dropCjkSpaces(n: Norm): Norm {
  CJK_GAP_RE.lastIndex = 0;
  if (!CJK_GAP_RE.test(n.text)) return n;
  CJK_GAP_RE.lastIndex = 0;
  let text = "";
  const pos: number[] = [];
  let last = 0;
  for (let m = CJK_GAP_RE.exec(n.text); m; m = CJK_GAP_RE.exec(n.text)) {
    text += n.text.slice(last, m.index);
    for (let k = last; k < m.index; k++) pos.push(n.pos[k]);
    last = m.index + 1;
  }
  text += n.text.slice(last);
  for (let k = last; k < n.text.length; k++) pos.push(n.pos[k]);
  return { text, pos };
}

// ---------------------------------------------------------------------------
// Quote (PDF) side

/**
 * Normalize quote text taken from the PDF. `hyphen`: "join" removes a hyphen before a line break
 * ("approx-\nimation" -> "approximation"); "keep" keeps it ("low-\npower" -> "low-power"). The app joins
 * wrapped lines with a space (§4.5), so "approx- imation" counts as a hyphenated line break too.
 */
export function normalizeQuote(text: string, hyphen: "join" | "keep" = "join"): string {
  let s = text.normalize("NFC").replace(/\r\n?/g, "\n");
  s = s.replace(/(\p{L})[-­‐‑](?:[ \t]*\n[ \t]*|[ \t]+)(?=\p{Ll})/gu, hyphen === "join" ? "$1" : "$1-");
  let folded = "";
  for (const ch of s) folded += foldChar(ch);
  s = folded.replace(/\s+/g, " ").trim().replace(CJK_GAP_RE, "");
  s = s.replace(NUM_QUOTE_RE, WILD).replace(new RegExp(`(?:\\[${WILD}\\]|${WILD})+`, "g"), WILD);
  return s;
}

/** Quote variants to try, best first (join hyphens, then keep them). */
export function quoteNeedles(text: string): string[] {
  const a = normalizeQuote(text, "join");
  const b = normalizeQuote(text, "keep");
  return a === b ? [a] : [a, b];
}
