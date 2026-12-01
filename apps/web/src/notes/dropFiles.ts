// Pure helper: sort a multi-file drop / pick into the PDF, its SyncTeX file and a review .md (§5, §10.1).
export interface FileLike {
  name: string;
  type?: string;
}

export interface ClassifiedFiles<T extends FileLike> {
  pdf?: T;
  synctex?: T;
  review?: T;
  /** Everything else (ignored). */
  other: T[];
}

export const isPdfFile = (f: FileLike): boolean => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
export const isSynctexName = (f: FileLike): boolean => /\.synctex(\.gz)?$/i.test(f.name);
export const isReviewName = (f: FileLike): boolean => /\.(md|markdown|txt)$/i.test(f.name);

/** The first file of each kind wins; the order of `files` never matters for what is picked per kind. */
export function classifyFiles<T extends FileLike>(files: readonly T[]): ClassifiedFiles<T> {
  const out: ClassifiedFiles<T> = { other: [] };
  for (const f of files) {
    if (isPdfFile(f)) out.pdf ??= f;
    else if (isSynctexName(f)) out.synctex ??= f;
    else if (isReviewName(f)) out.review ??= f;
    else out.other.push(f);
  }
  return out;
}
