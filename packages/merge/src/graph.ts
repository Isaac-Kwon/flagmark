// Source graph: \input / \include / \subfile (/ \import / \subimport) starting at --main (§10.4).
import { maskComments } from "./normalize";

// ---------------------------------------------------------------------------
// Path helpers (posix-style, pure; drive letters are just a first segment)

/** Normalize separators and resolve "." and ".." segments. */
export function normPath(p: string): string {
  const parts: string[] = [];
  const abs = p.replace(/\\/g, "/");
  const lead = abs.startsWith("/") ? "/" : "";
  for (const seg of abs.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === ".." && parts.length && parts[parts.length - 1] !== ".." && !/^[A-Za-z]:$/.test(parts[parts.length - 1])) parts.pop();
    else parts.push(seg);
  }
  return lead + parts.join("/");
}

export function dirName(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : i === 0 ? "/" : p.slice(0, i);
}

export function joinPath(...parts: string[]): string {
  return normPath(parts.filter((x) => x !== "").join("/"));
}

/** Path of `p` relative to directory `base` (both normalized); `p` unchanged when outside. */
export function relPath(p: string, base: string): string {
  const b = base.endsWith("/") ? base : base + "/";
  return p.startsWith(b) ? p.slice(b.length) : p;
}

// ---------------------------------------------------------------------------
// Include references

export type IncludeKind = "input" | "include" | "subfile" | "import" | "subimport";

export interface IncludeRef {
  kind: IncludeKind;
  /** Brace arguments (1 for input/include/subfile, 2 for import/subimport: dir, file). */
  args: string[];
  /** Raw offsets of the whole command in the text it was found in. */
  start: number;
  end: number;
}

/** Find include commands outside comments, in source order. */
export function findIncludeRefs(text: string): IncludeRef[] {
  const masked = maskComments(text, " ");
  const refs: IncludeRef[] = [];
  const one = /\\(subfileinclude|subfile|include|input)\*?\s*\{([^{}]*)\}/g;
  for (let m = one.exec(masked); m; m = one.exec(masked)) {
    const kind = m[1] === "subfileinclude" ? "subfile" : (m[1] as IncludeKind);
    refs.push({ kind, args: [m[2].trim()], start: m.index, end: m.index + m[0].length });
  }
  const two = /\\(subimport|import)\*?\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g;
  for (let m = two.exec(masked); m; m = two.exec(masked)) {
    refs.push({ kind: m[1] as IncludeKind, args: [m[2].trim(), m[3].trim()], start: m.index, end: m.index + m[0].length });
  }
  const bare = /\\input[ \t]+([^\s{}\\%]+)/g;
  for (let m = bare.exec(masked); m; m = bare.exec(masked)) {
    refs.push({ kind: "input", args: [m[1]], start: m.index, end: m.index + m[0].length });
  }
  return refs.sort((x, y) => x.start - y.start);
}

/** Resolve an include reference to a path for which `has(path)` is true, or null. Adds ".tex" when missing. */
export function resolveInclude(
  ref: IncludeRef,
  fromPath: string,
  mainDir: string,
  has: (path: string) => boolean,
): string | null {
  const bases: string[] = [];
  let name: string;
  if (ref.kind === "import") {
    bases.push(joinPath(mainDir, ref.args[0]));
    name = ref.args[1];
  } else if (ref.kind === "subimport") {
    bases.push(joinPath(dirName(fromPath), ref.args[0]));
    name = ref.args[1];
  } else {
    name = ref.args[0];
    bases.push(mainDir);
    const own = dirName(fromPath);
    if (own !== mainDir) bases.push(own);
  }
  for (const base of bases) {
    const p = /\.tex$/i.test(name) ? joinPath(base, name) : joinPath(base, name + ".tex");
    if (has(p)) return p;
    const q = joinPath(base, name);
    if (q !== p && /\.[A-Za-z0-9]+$/.test(name) && has(q)) return q;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Graph

/** A contiguous piece of a file in document order. */
export interface Segment {
  file: string;
  /** Raw text offsets [from, to). */
  from: number;
  to: number;
}

export interface Graph {
  main: string;
  /** Files in first-visit order. */
  order: string[];
  /** Pieces in document order (an \input is expanded in place). */
  segments: Segment[];
  /** Include commands that could not be resolved to a file in the set. */
  missing: { from: string; target: string }[];
}

/** Build the graph from an in-memory set of file texts (keys are normalized paths). */
export function buildGraph(texts: Map<string, string>, main: string): Graph {
  const mainDir = dirName(main);
  const graph: Graph = { main, order: [], segments: [], missing: [] };
  const seen = new Set<string>();
  const visit = (file: string) => {
    seen.add(file);
    graph.order.push(file);
    const text = texts.get(file) ?? "";
    let cursor = 0;
    for (const ref of findIncludeRefs(text)) {
      const target = resolveInclude(ref, file, mainDir, (p) => texts.has(p));
      if (!target) {
        graph.missing.push({ from: file, target: ref.args.join("/") });
        continue;
      }
      if (seen.has(target)) continue;
      graph.segments.push({ file, from: cursor, to: ref.start });
      visit(target);
      cursor = ref.end;
    }
    graph.segments.push({ file, from: cursor, to: text.length });
  };
  if (texts.has(main)) visit(main);
  return graph;
}
