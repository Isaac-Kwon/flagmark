// Visible review marks (`--mark`, §10.4 L3): where a `\reviewmark{<id>}%` line may go.
import { findIncludeRefs, resolveInclude, dirName } from "./graph";
import type { Graph } from "./graph";
import { maskComments } from "./normalize";

/** Environments in which a mark line is allowed (besides being in the document body). */
export const MARK_ENVS = new Set(["document", "itemize", "enumerate", "description"]);

const VERB_ENV_RE = /^([A-Za-z]*verbatim\*?|lstlisting\*?|minted\*?|alltt|tcblisting|spverbatim|comment)$/;

/** TeX state at a position: open environments, brace depth, math. */
export interface TexContext {
  envs: string[];
  depth: number;
  math: boolean;
}

/** Does the (comment-free) preamble of the main file load the `reviewable` package? */
export function loadsReviewable(mainText: string): boolean {
  const masked = maskComments(mainText.replace(/^﻿/, ""), " ");
  const re = /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\]\s*)?\{([^{}]*)\}/g;
  for (let m = re.exec(masked); m; m = re.exec(masked)) {
    if (m[1].split(",").some((p) => p.trim() === "reviewable")) return true;
  }
  return false;
}

/**
 * Scan `text` from the start up to `end` (exclusive) and return the context there, starting from `start`.
 * Comments are ignored; verbatim-like environments and \verb are skipped; `$`, `$$`, `\(`, `\[` toggle math.
 */
export function scanContext(text: string, end: number, start: TexContext = { envs: [], depth: 0, math: false }): TexContext {
  const s = maskComments(text, " ");
  const envs = [...start.envs];
  let depth = start.depth;
  let math = start.math;
  let i = 0;
  const n = Math.min(end, s.length);
  while (i < n) {
    const c = s[i];
    if (c === "\\") {
      const rest = s.slice(i, i + 80);
      const be = /^\\(begin|end)\s*\{([^{}]*)\}/.exec(rest);
      if (be) {
        const name = be[2].trim();
        if (be[1] === "begin") {
          if (VERB_ENV_RE.test(name)) {
            const close = s.indexOf(`\\end{${name}}`, i + be[0].length);
            if (close < 0 || close >= n) return { envs: [...envs, name], depth, math };
            i = close + `\\end{${name}}`.length;
            continue;
          }
          envs.push(name);
        } else {
          const at = envs.lastIndexOf(name);
          if (at >= 0) envs.length = at;
        }
        i += be[0].length;
        continue;
      }
      const verb = /^\\verb\*?([^A-Za-z\s*])/.exec(rest);
      if (verb) {
        const close = s.indexOf(verb[1], i + verb[0].length);
        i = close < 0 ? n : close + 1;
        continue;
      }
      const d = s[i + 1];
      if (d === "(" || d === "[") math = true;
      else if (d === ")" || d === "]") math = false;
      i += 2;
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") depth = Math.max(0, depth - 1);
    else if (c === "$") {
      if (s[i + 1] === "$") i++;
      math = !math;
    }
    i++;
  }
  return { envs, depth, math };
}

/** Is a mark allowed in this context? Document body or lists only, outside braces and math. */
export function markAllowed(ctx: TexContext): boolean {
  return ctx.depth === 0 && !ctx.math && ctx.envs.includes("document") && ctx.envs.every((e) => MARK_ENVS.has(e));
}

/**
 * Context at the start of each file of the graph: the main file starts empty; an included file starts with the
 * context at its (first) include command in the file that includes it.
 */
export function fileStartContexts(graph: Graph, texts: Map<string, string>): Map<string, TexContext> {
  const out = new Map<string, TexContext>();
  const mainDir = dirName(graph.main);
  out.set(graph.main, { envs: [], depth: 0, math: false });
  for (const file of graph.order) {
    const base = out.get(file);
    if (!base) continue;
    const text = texts.get(file) ?? "";
    for (const ref of findIncludeRefs(text)) {
      const target = resolveInclude(ref, file, mainDir, (p) => texts.has(p));
      if (!target || out.has(target)) continue;
      out.set(target, scanContext(text, ref.start, base));
    }
  }
  return out;
}
