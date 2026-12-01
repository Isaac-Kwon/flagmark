// Notes editor abstraction (§8). Plain mode: <textarea> (below). Pretty mode (§8.1): editor-cm/CodeMirrorEditor.ts,
// lazily loaded; both must produce byte-identical text for the same edits.
export interface NotesEditor {
  /**
   * Show AI suggestions as virtual edits in the text (formatted mode only; the plain textarea gets a floating box
   * from ai/inline/TextareaSuggestions.tsx instead). Called again with the current list after every change.
   */
  setInlineSuggestions?(list: readonly import("../ai/inline/model").InlineSuggestion[], handlers: import("../ai/inline/model").InlineHandlers): void;
  getValue(): string;
  /** Replace the whole text and reset undo history. Only used on page switch / external changes. */
  setValue(text: string): void;
  getCursor(): number;
  setCursor(offset: number): void;
  /** Insert `text` at `offset` so that one undo removes it. Cursor ends after the inserted text. */
  insertText(offset: number, text: string): void;
  focus(): void;
  /**
   * Put the caret at `offset` and scroll it into view; focuses the editor unless `focus` is false (caret only,
   * e.g. on a phone where focusing would pop the keyboard). Used after a quote so the comment is typed right below it.
   */
  focusAt(offset: number, focus?: boolean): void;
  hasFocus(): boolean;
  isComposing(): boolean;
  setReadOnly(readOnly: boolean): void;
  /** Called for every user edit (and after composition end). Returns an unsubscribe function. */
  onChange(cb: (value: string) => void): () => void;
  onFocusChange(cb: (focused: boolean) => void): () => void;
  onKeyDown(cb: (e: KeyboardEvent) => void): () => void;
  /**
   * Force an in-progress IME composition to commit (§6). Resolves once no composition is active:
   * after `compositionend`, or after blur -> focus when it does not arrive within `timeoutMs`.
   */
  commitComposition(timeoutMs?: number): Promise<void>;
  /** Page whose note is shown (set before setValue on page switches; pretty mode shows it on quote cards). */
  setPage?(page: number): void;
  /**
   * Bring the quote block [from, to) into view (recall, §8.1). Plain mode selects the head line [from, headEnd);
   * pretty mode scrolls to the card and flashes it without expanding it.
   */
  revealQuote?(from: number, headEnd: number, to: number): void;
  /** Current selection (from <= to). */
  getSelection(): { from: number; to: number };
  /**
   * Replace [from, to) with `insert` as ONE undoable edit, then select [selFrom, selTo) and focus the editor
   * (formatting commands: toolbar, shortcuts, Edit menu).
   */
  replaceRange(from: number, to: number, insert: string, selFrom: number, selTo: number): void;
  /** Called when the selection or the text changes (formatting toolbar state). Returns an unsubscribe function. */
  onSelectionChange(cb: () => void): () => void;
  /** Edit ▸ Undo / Redo (menubar): focus the editor and step its own history. */
  undo?(): void;
  redo?(): void;
  destroy(): void;
}

export class TextareaEditor implements NotesEditor {
  private composing = false;
  private lastEmitted: string;
  private changeCbs = new Set<(v: string) => void>();
  private focusCbs = new Set<(f: boolean) => void>();
  private keyCbs = new Set<(e: KeyboardEvent) => void>();
  private selCbs = new Set<() => void>();
  private cleanup: Array<() => void> = [];
  /** While true, focus/blur events are not reported (temporary focus for insertion). */
  private quiet = false;

  constructor(private el: HTMLTextAreaElement) {
    this.lastEmitted = el.value;
    const on = (type: string, fn: (e: any) => void) => {
      el.addEventListener(type, fn);
      this.cleanup.push(() => el.removeEventListener(type, fn));
    };
    on("input", () => this.emit());
    on("compositionstart", () => {
      this.composing = true;
    });
    on("compositionend", () => {
      this.composing = false;
      // Some browsers fire the final input event after compositionend; make sure the committed text is saved.
      this.emit();
    });
    on("focus", () => !this.quiet && this.focusCbs.forEach((cb) => cb(true)));
    on("blur", () => !this.quiet && this.focusCbs.forEach((cb) => cb(false)));
    on("keydown", (e: KeyboardEvent) => this.keyCbs.forEach((cb) => cb(e)));
    // A textarea has no selection event of its own in every browser: these cover keyboard, pointer and edits.
    const sel = () => this.selCbs.forEach((cb) => cb());
    for (const type of ["select", "selectionchange", "keyup", "pointerup", "input", "focus"]) on(type, sel);
  }

  private emit(): void {
    const v = this.el.value;
    if (v === this.lastEmitted) return;
    this.lastEmitted = v;
    this.changeCbs.forEach((cb) => cb(v));
  }

  getValue(): string {
    return this.el.value;
  }

  setValue(text: string): void {
    // Assigning .value clears the native undo stack in Chromium/Firefox/Safari.
    this.el.value = text;
    this.lastEmitted = text;
    this.el.scrollTop = 0;
    try {
      this.el.setSelectionRange(0, 0);
    } catch {
      /* not focusable yet */
    }
  }

  getCursor(): number {
    return this.el.selectionEnd ?? this.el.value.length;
  }

  setCursor(offset: number): void {
    this.el.setSelectionRange(offset, offset);
  }

  insertText(offset: number, text: string): void {
    const el = this.el;
    const active = document.activeElement as HTMLElement | null;
    const needFocus = active !== el;
    this.quiet = true;
    try {
      // execCommand only works on the focused element; focus temporarily without scrolling the page.
      if (needFocus) el.focus({ preventScroll: true });
      el.setSelectionRange(offset, offset);
      let ok = false;
      try {
        ok = document.execCommand("insertText", false, text);
      } catch {
        ok = false;
      }
      if (!ok) {
        // Fallback: not undoable through the browser stack, but never loses the text.
        el.setRangeText(text, offset, offset, "end");
      }
      const end = offset + text.length;
      el.setSelectionRange(end, end);
      this.emit();
      this.scrollCaretIntoView();
    } finally {
      if (needFocus) {
        if (active && active !== document.body && typeof active.focus === "function") active.focus({ preventScroll: true });
        else el.blur();
      }
      this.quiet = false;
    }
  }

  getSelection(): { from: number; to: number } {
    const a = this.el.selectionStart ?? 0;
    const b = this.el.selectionEnd ?? a;
    return { from: Math.min(a, b), to: Math.max(a, b) };
  }

  replaceRange(from: number, to: number, insert: string, selFrom: number, selTo: number): void {
    const el = this.el;
    el.focus({ preventScroll: true });
    el.setSelectionRange(from, to);
    let ok = false;
    try {
      // execCommand keeps the edit on the browser's undo stack (one Ctrl+Z reverts it).
      ok = insert === "" ? from === to || document.execCommand("delete") : document.execCommand("insertText", false, insert);
    } catch {
      ok = false;
    }
    // Fallback: not on the browser's undo stack, but never loses the edit.
    if (!ok) el.setRangeText(insert, from, to, "end");
    el.setSelectionRange(selFrom, selTo);
    this.emit();
    this.selCbs.forEach((cb) => cb());
  }

  onSelectionChange(cb: () => void): () => void {
    this.selCbs.add(cb);
    return () => this.selCbs.delete(cb);
  }

  revealQuote(from: number, headEnd: number): void {
    this.el.focus({ preventScroll: true });
    this.el.setSelectionRange(from, headEnd);
    this.scrollCaretIntoView(true);
  }

  private scrollCaretIntoView(center = false): void {
    const el = this.el;
    const before = el.value.slice(0, el.selectionEnd);
    const line = before.split("\n").length - 1;
    const lh = parseFloat(getComputedStyle(el).lineHeight) || 20;
    const y = line * lh;
    if (center || y < el.scrollTop || y > el.scrollTop + el.clientHeight - lh * 2) el.scrollTop = Math.max(0, y - el.clientHeight / 2);
  }

  focus(): void {
    this.el.focus();
  }

  focusAt(offset: number, focus = true): void {
    const el = this.el;
    if (focus) el.focus({ preventScroll: true });
    const pos = Math.max(0, Math.min(offset, el.value.length));
    try {
      el.setSelectionRange(pos, pos);
    } catch {
      /* not focusable yet */
    }
    this.scrollCaretIntoView();
  }

  undo(): void {
    this.el.focus({ preventScroll: true });
    document.execCommand("undo");
    this.emit();
  }

  redo(): void {
    this.el.focus({ preventScroll: true });
    document.execCommand("redo");
    this.emit();
  }

  hasFocus(): boolean {
    return document.activeElement === this.el;
  }

  isComposing(): boolean {
    return this.composing;
  }

  setReadOnly(readOnly: boolean): void {
    this.el.readOnly = readOnly;
  }

  onChange(cb: (v: string) => void): () => void {
    this.changeCbs.add(cb);
    return () => this.changeCbs.delete(cb);
  }

  onFocusChange(cb: (f: boolean) => void): () => void {
    this.focusCbs.add(cb);
    return () => this.focusCbs.delete(cb);
  }

  onKeyDown(cb: (e: KeyboardEvent) => void): () => void {
    this.keyCbs.add(cb);
    return () => this.keyCbs.delete(cb);
  }

  commitComposition(timeoutMs = 300): Promise<void> {
    if (!this.composing) return Promise.resolve();
    return new Promise((resolve) => {
      const el = this.el;
      let done = false;
      let timer: ReturnType<typeof setTimeout>;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        el.removeEventListener("compositionend", finish);
        // Let the final input event (if any) land before the caller reads the value.
        setTimeout(() => {
          this.composing = false;
          this.emit();
          resolve();
        }, 0);
      };
      el.addEventListener("compositionend", finish);
      timer = setTimeout(() => {
        // compositionend never came: blur -> focus commits the composition.
        const pos = el.selectionEnd;
        el.blur();
        el.focus({ preventScroll: true });
        try {
          el.setSelectionRange(pos, pos);
        } catch {
          /* ignore */
        }
        finish();
      }, timeoutMs);
    });
  }

  destroy(): void {
    this.cleanup.forEach((f) => f());
    this.cleanup = [];
    this.changeCbs.clear();
    this.focusCbs.clear();
    this.keyCbs.clear();
    this.selCbs.clear();
  }
}
