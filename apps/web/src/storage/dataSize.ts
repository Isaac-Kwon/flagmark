// Own-data size accounting (§12.2): sums our records instead of navigator.storage.estimate().
const enc = new TextEncoder();

/** Approximate stored size of one IndexedDB record: key + JSON text of the value, in UTF-8 bytes. */
export function recordBytes(key: string, value: unknown): number {
  let json: string;
  try {
    json = JSON.stringify(value) ?? "";
  } catch {
    json = "";
  }
  return enc.encode(key).length + enc.encode(json).length;
}

export function sumRecordBytes(entries: Iterable<[string, unknown]>): number {
  let n = 0;
  for (const [k, v] of entries) n += recordBytes(k, v);
  return n;
}

/** Number of pages with non-blank notes in a stored record. */
export function countNotePages(pages: Record<number, string> | undefined): number {
  return Object.values(pages ?? {}).filter((t) => typeof t === "string" && t.trim() !== "").length;
}
