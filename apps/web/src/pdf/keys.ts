// Key detection per §6: prefer event.key (layout-aware); fall back to event.code when the key is
// "Process" (IME) or a non-Latin letter; Alt combinations always use event.code (macOS Option chars).

/** True if the event is the letter key `letter` (a-z), following the §6 rules. */
export function isLetterKey(e: KeyboardEvent, letter: string): boolean {
  const code = `Key${letter.toUpperCase()}`;
  if (e.altKey) return e.code === code;
  const k = e.key;
  if (k === "Process" || k === "Unidentified") return e.code === code;
  if (k.length === 1 && /\p{L}/u.test(k) && !/\p{Script=Latin}/u.test(k)) return e.code === code;
  return k.toLowerCase() === letter.toLowerCase();
}

/** True if the element accepts text input (inputs, textareas, contenteditable). */
export function isEditable(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement) {
    const nonText = ["button", "checkbox", "radio", "submit", "reset", "range", "color", "file", "image"];
    return !nonText.includes(el.type) && !el.readOnly && !el.disabled;
  }
  if (el instanceof HTMLSelectElement) return true;
  return (el as HTMLElement).isContentEditable === true;
}
