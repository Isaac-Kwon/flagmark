// SyncTeX input path relativization (§10.1): `src` paths are relative to the main file's directory.
// Paths outside it (TeX distribution, home directory, other absolute paths) and generated files get no
// `src`. Pure (unit tested).

/** Extensions of files written by TeX or its tools; quoting text "from" them is meaningless. */
const GENERATED_RE =
  /\.(aux|toc|lof|lot|loa|lol|out|nav|snm|vrb|bbl|blg|bcf|idx|ind|ilg|glo|gls|glg|acn|acr|alg|nlo|nls|ist|fls|log|fdb_latexmk|synctex|synctex\.gz|xdv|dvi|pdf|brf|thm|mtc\d*|maf|ptc\d*|tdo|w18|run\.xml|pyg|upa|upb|auxlock|figlist|makefile|dep|vtc|cpt|tns)$/i;

function normalize(p: string): string {
  let s = p.trim().replace(/\\/g, "/");
  // Collapse "/./" and duplicate slashes (keep a leading "//" for UNC paths).
  const unc = s.startsWith("//");
  s = s.replace(/\/{2,}/g, "/");
  if (unc) s = "/" + s;
  while (s.includes("/./")) s = s.replace("/./", "/");
  while (s.startsWith("./")) s = s.slice(2);
  if (s.endsWith("/.")) s = s.slice(0, -2);
  return s;
}

function isAbsolute(p: string): boolean {
  return p.startsWith("/") || /^[A-Za-z]:\//.test(p) || /^[a-z][a-z0-9+.-]*:\/\//i.test(p);
}

function dirname(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

/** Drive-letter paths compare case-insensitively (Windows), others exactly. */
function startsWithDir(p: string, dir: string): boolean {
  if (!dir) return true;
  const prefix = dir + "/";
  if (/^[A-Za-z]:\//.test(dir)) return p.toLowerCase().startsWith(prefix.toLowerCase());
  return p.startsWith(prefix);
}

/**
 * Relative path for one input, or null when it must not be used as `src`.
 * @param path the Input path as written in the synctex file
 * @param mainPath the path of Input:1 (the main file)
 */
export function relativizeInput(path: string, mainPath: string): string | null {
  const p = normalize(path);
  const main = normalize(mainPath);
  const mainDir = dirname(main);
  let rel: string;
  if (isAbsolute(p)) {
    if (!isAbsolute(main) || !startsWithDir(p, mainDir)) return null;
    rel = p.slice(mainDir.length + 1);
  } else if (isAbsolute(main)) {
    rel = p; // relative inputs are relative to the working directory, i.e. usually the main dir
  } else {
    rel = mainDir && startsWithDir(p, mainDir) ? p.slice(mainDir.length + 1) : p;
  }
  rel = normalize(rel);
  if (!rel || /\s/.test(rel)) return null;
  const segs = rel.split("/");
  if (segs.some((s) => s === ".." || s === "" || /^texmf/i.test(s))) return null;
  if (GENERATED_RE.test(rel)) return null;
  return rel;
}

/** tag -> relative path (or null) for every input; Input:1 is the main file. */
export function relativizeInputs(inputs: ReadonlyMap<number, string>): Map<number, string | null> {
  const out = new Map<number, string | null>();
  const main = inputs.get(1);
  for (const [tag, path] of inputs) out.set(tag, main === undefined ? null : relativizeInput(path, main));
  return out;
}
