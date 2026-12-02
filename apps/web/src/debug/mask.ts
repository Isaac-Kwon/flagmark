// Masking helpers shared by the debug log writers. Dependency-free on purpose (the settings store imports it).

/** Settings keys holding text the user wrote (name, email templates, tag texts): only lengths go into the log. */
export const FREE_TEXT_SETTINGS = ["reviewerName", "emailFormat", "tags"] as const;

/** Strings inside `v` replaced by "<N chars>" (structure kept). */
export function maskStrings(v: unknown): unknown {
  if (typeof v === "string") return `<${v.length} chars>`;
  if (Array.isArray(v)) return v.map(maskStrings);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, maskStrings(x)]));
  return v;
}
