// Review tags ("chips"): short bracketed labels such as [Delete] or [Question] that the reviewer types into the
// notes. DOM-free (unit tested in test/tags.test.ts). The notes keep the plain text `[label]`, so the review output
// is unchanged; the Formatted editor and the formatted full view only draw a matching label as a coloured chip or
// as coloured text (editor-cm/livePreview.ts). The list lives in the settings (`tags`, null = the template of the
// UI language) and is edited in Settings ▸ Tags.

/** Preset colours (CSS values in TAG_PRESET_CSS); a tag may also use a custom "#rrggbb". */
export const TAG_COLORS = ["red", "orange", "amber", "green", "teal", "blue", "purple", "pink", "gray"] as const;
export type TagColor = (typeof TAG_COLORS)[number];

/** Mid-tone base colours: the chip mixes them with the surface / text colour, so one value works in both themes. */
export const TAG_PRESET_CSS: Record<TagColor, string> = {
  red: "#dc2626",
  orange: "#ea580c",
  amber: "#d97706",
  green: "#16a34a",
  teal: "#0d9488",
  blue: "#2563eb",
  purple: "#7c3aed",
  pink: "#db2777",
  gray: "#6b7280",
};

/** chip = filled pill without the brackets; text = coloured bold text, brackets kept. */
export const TAG_STYLES = ["chip", "text"] as const;
export type TagStyle = (typeof TAG_STYLES)[number];

export interface TagDef {
  /** Text between the brackets (no brackets, no newline). */
  label: string;
  /** A TagColor id or a custom "#rrggbb". */
  color: string;
  style: TagStyle;
}

export const TAG_LABEL_MAX = 32;
export const TAG_MAX = 40;

const HEX = /^#[0-9a-f]{6}$/i;

/** Label as stored: trimmed, surrounding brackets removed, no brackets / newlines inside, capped length. */
export function cleanTagLabel(v: string): string {
  let s = v.replace(/[\r\n\t]+/g, " ").trim();
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1).trim();
  return s.replace(/[[\]]/g, "").slice(0, TAG_LABEL_MAX).trim();
}

export function isTagColor(v: unknown): v is string {
  return typeof v === "string" && ((TAG_COLORS as readonly string[]).includes(v) || HEX.test(v));
}

/** CSS colour for a stored colour (validated: never anything but a preset value or a #rrggbb literal). */
export function tagCss(color: string): string {
  if ((TAG_COLORS as readonly string[]).includes(color)) return TAG_PRESET_CSS[color as TagColor];
  return HEX.test(color) ? color.toLowerCase() : TAG_PRESET_CSS.gray;
}

const key = (label: string) => label.trim().toLocaleLowerCase();

/** Label while it is being typed: no brackets or line breaks, capped length; spaces are kept (trimmed on blur). */
export function typedTagLabel(v: string): string {
  return v.replace(/[\r\n\t]+/g, " ").replace(/[[\]]/g, "").slice(0, TAG_LABEL_MAX);
}

/**
 * Typed tag list from stored JSON (null when absent or not a list = follow the template). Empty or repeated labels
 * are kept (the settings list is being edited); they are ignored when matching.
 */
export function normalizeTags(v: unknown): TagDef[] | null {
  if (!Array.isArray(v)) return null;
  const out: TagDef[] = [];
  for (const item of v) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    out.push({
      label: typeof r.label === "string" ? typedTagLabel(r.label) : "",
      color: isTagColor(r.color) ? r.color : "gray",
      style: (TAG_STYLES as readonly unknown[]).includes(r.style) ? (r.style as TagStyle) : "chip",
    });
    if (out.length >= TAG_MAX) break;
  }
  return out;
}

/** Default labels per UI language: delete, change, question, comment (content, not UI strings: no t()). */
const TEMPLATE_LABELS: Record<string, [string, string, string, string]> = {
  en: ["Delete", "Edit", "Question", "Comment"],
  ko: ["삭제", "수정", "질문", "코멘트"],
  ja: ["削除", "修正", "質問", "コメント"],
  zh: ["删除", "修改", "问题", "评论"],
  de: ["Löschen", "Ändern", "Frage", "Kommentar"],
  fr: ["Supprimer", "Modifier", "Question", "Commentaire"],
  it: ["Elimina", "Modifica", "Domanda", "Commento"],
  es: ["Eliminar", "Modificar", "Pregunta", "Comentario"],
  pt: ["Excluir", "Alterar", "Pergunta", "Comentário"],
};
const TEMPLATE_COLORS: TagColor[] = ["red", "orange", "blue", "purple"];

/** The built-in template for a UI language (English for unknown codes). */
export function tagTemplate(lang: string): TagDef[] {
  const labels = TEMPLATE_LABELS[lang] ?? TEMPLATE_LABELS.en;
  return labels.map((label, i) => ({ label, color: TEMPLATE_COLORS[i], style: "chip" }));
}

/** Tags in effect: none when disabled, else the stored list or the template. Labels left empty are dropped. */
export function effectiveTags(stored: readonly TagDef[] | null, enabled: boolean, lang: string): TagDef[] {
  if (!enabled) return [];
  return (stored ?? tagTemplate(lang)).filter((t) => t.label.trim());
}

export interface TagMatch {
  /** [from, to) of the whole "[label]". */
  from: number;
  to: number;
  tag: TagDef;
}

const BRACKETED = /\[([^[\]\n]{1,32})\]/g;

/**
 * Every "[label]" in `text` whose label (trimmed, case-insensitive) is one of `tags`. Escaped "\[" and link
 * syntax ("[x](…)", "[x][…]", "[x]: …" definitions) are skipped; callers drop matches inside code themselves.
 */
export function findTags(text: string, tags: readonly TagDef[]): TagMatch[] {
  if (!tags.length || !text.includes("[")) return [];
  const byLabel = new Map<string, TagDef>();
  for (const t of tags) if (key(t.label) && !byLabel.has(key(t.label))) byLabel.set(key(t.label), t);
  const out: TagMatch[] = [];
  BRACKETED.lastIndex = 0;
  for (let m = BRACKETED.exec(text); m; m = BRACKETED.exec(text)) {
    const from = m.index;
    const to = from + m[0].length;
    const tag = byLabel.get(key(m[1]));
    if (!tag) continue;
    if (from > 0 && text[from - 1] === "\\") continue;
    const next = text[to];
    if (next === "(" || next === "[") continue;
    if (next === ":" && (from === 0 || text[from - 1] === "\n")) continue;
    out.push({ from, to, tag });
  }
  return out;
}

export interface TagInsert {
  from: number;
  to: number;
  insert: string;
  selFrom: number;
  selTo: number;
}

/**
 * Insert "[label] " at the start of the selection (toolbar tag button), with a space before it when it would
 * touch a word. An empty selection puts the caret after the tag; a selection is kept (shifted).
 */
export function insertTagEdit(text: string, sel: { from: number; to: number }, label: string): TagInsert | null {
  const l = cleanTagLabel(label);
  if (!l) return null;
  const at = Math.max(0, Math.min(sel.from, text.length));
  const before = at > 0 ? text[at - 1] : "\n";
  const after = text[at];
  const lead = /\s/.test(before) ? "" : " ";
  const trail = after === " " || after === "\t" ? "" : " ";
  const insert = `${lead}[${l}]${trail}`;
  if (sel.to > sel.from) return { from: at, to: at, insert, selFrom: sel.from + insert.length, selTo: sel.to + insert.length };
  const caret = at + insert.length + (trail ? 0 : 1);
  return { from: at, to: at, insert, selFrom: caret, selTo: caret };
}
