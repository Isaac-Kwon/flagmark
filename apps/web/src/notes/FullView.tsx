// Full view (§8 "전체 보기"): the whole review exactly as copy/save would output it (§4.1), read-only.
// One component, three places:
//   dialog  File ▸ Full view / the Notes footer button (modal, in any window)
//   split   beside the per-page editor in a Notes-only window (detached Notes, or main while the PDF is detached),
//           or the third pane of the main window's three-pane layout (PDF | page notes | full view, app/App.tsx)
//   window  the full-view window (?view=full, session/index.ts "viewer")
// Markdown mode shows the raw text; Formatted mode (desktop / iPad, like §8.1) renders it with the live-preview
// look in a read-only CodeMirror view (editor-cm/FullViewEditor.ts, lazily loaded). Both show page sections with
// "Go to page", highlight the current page's section and can follow the current page.
//
// Email (split / window only): the email version (emailView.tsx EmailPane) in place of the review text, behind its own
// toggle so the Markdown | Formatted switch stays the main one. It is per view and starts off.
//
// Mode: each view starts in Settings ▸ "Full view opens in" (default Formatted) and its switch only changes that
// view. It is independent of the per-page editor's Markdown | Formatted switch (§8.1 keeps that one off by
// default for editing; the read-only full view reads better formatted).
import { effect, signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { QuoteHead } from "@pdf-reviewer/core";
import { currentPage, doc, history, notes, showStatus } from "../app/state";
import { t } from "../app/i18n";
import { Icon } from "../app/Icon";
import { IconButton } from "../app/IconButton";
import { ThemeToggle } from "../app/ThemeToggle";
import { prettySupported } from "../editor-cm/prefs";
import type { FullViewEditor } from "../editor-cm/FullViewEditor";
import { coarsePointer, isMobile, isPhone, isPortrait, isTablet } from "../mobile/device";
import { recallCard, recallRevision } from "../recall/notesRecall";
import { detachedPane, openFullViewWindow, windowRole } from "../session";
import { settings, updateSettings } from "../settings/store";
import { previewText } from "./exporting";
import { EmailPane } from "./emailView";
import { fullViewSections, locatePage, type FullViewSection } from "./fullViewSections";
import "./fullView.css";

export type FullViewVariant = "dialog" | "split" | "window";

/** Go ▸ "Current page in full view": bumped to make the split full view scroll to the current page. */
export const fullViewJumpRequest = signal(0);

/** This window shows the Notes pane alone (desktop): a detached Notes window, or main while the PDF is detached. */
export function notesOnlyWindow(): boolean {
  if (coarsePointer.value) return false;
  if (windowRole.kind === "detached") return windowRole.pane === "notes";
  return (windowRole.kind === "main" || windowRole.kind === "incoming") && detachedPane.value === "pdf";
}

/** This window can show three panes, PDF | page notes | full view: a window with both panes, wide enough
 *  (not a phone, not an iPad in portrait, which stacks its two panes). */
export function threePaneAvailable(): boolean {
  if (windowRole.kind !== "main" && windowRole.kind !== "incoming") return false;
  if (detachedPane.value !== null || !doc.value) return false;
  return !isPhone.value && !(isTablet.value && isPortrait.value);
}

/** The main window shows the three-pane layout now (reactive). */
export function threePaneShown(): boolean {
  return threePaneAvailable() && settings.value.threePane;
}

/** The full view is shown beside the per-page editor in this window (reactive): split or third pane. */
export function fullViewSplitShown(): boolean {
  return (notesOnlyWindow() && settings.value.notesFullViewSplit && !!doc.value) || threePaneShown();
}

/** "Full view beside notes" can be toggled in this window (Notes-only split, or the main window's third pane). */
export function fullViewSplitToggleAvailable(): boolean {
  return (notesOnlyWindow() && !!doc.value) || threePaneAvailable();
}

/** Show / hide the full view beside the notes; the setting depends on the window (see the two above). */
export function setFullViewSplit(on: boolean): void {
  updateSettings(notesOnlyWindow() ? { notesFullViewSplit: on } : { threePane: on });
}

/** "Full view in a new window" is offered here: a desktop window that owns the document. */
export function fullViewWindowAvailable(): boolean {
  return (windowRole.kind === "main" || windowRole.kind === "incoming") && !isMobile.value && !!doc.value;
}

const DEBOUNCE_MS = 120;

/** The export text, recomputed (debounced) whenever the notes, history, document or reviewer name change. */
function useFullViewText(): string {
  const [text, setText] = useState(() => previewText());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    const dispose = effect(() => {
      notes.value;
      history.value;
      doc.value;
      settings.value.reviewerName;
      if (first) {
        first = false;
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => setText(previewText()), DEBOUNCE_MS);
    });
    return () => {
      dispose();
      clearTimeout(timer);
    };
  }, []);
  return text;
}

function RawSection(props: { text: string; sec: FullViewSection; index: number; current: boolean; onGoTo: (p: number) => void }) {
  const { text, sec, index, current, onGoTo } = props;
  const slice = text.slice(sec.from, sec.to);
  let body: ComponentChildren = slice;
  if (sec.kind === "page") {
    // "---\n" + "[Np]" (clickable) + rest: the text content stays byte-identical to the output.
    const a = slice.indexOf("\n") + 1;
    let b = slice.indexOf("\n", a);
    if (b < 0) b = slice.length;
    body = (
      <>
        {slice.slice(0, a)}
        <span class="fv-marker" title={t("fullView.goToPage", "Go to page {p}", { p: sec.page! })} onClick={() => onGoTo(sec.page!)}>
          {slice.slice(a, b)}
        </span>
        {slice.slice(b)}
      </>
    );
  }
  return (
    <div class={current ? "fv-sec is-current" : "fv-sec"} data-sec={index} data-page={sec.page ?? undefined} data-kind={sec.kind}>
      {sec.kind === "page" && (
        <button
          type="button"
          class="btn btn--ghost btn--sm fv-goto"
          data-testid="fv-goto"
          data-page={sec.page!}
          aria-label={t("fullView.goToPage", "Go to page {p}", { p: sec.page! })}
          title={t("fullView.goToPage", "Go to page {p}", { p: sec.page! })}
          onClick={() => onGoTo(sec.page!)}
        >
          <span class="btn-text">{t("fullView.goTo", "Go to page")}</span>
          <Icon name="arrow-right" size="sm" />
        </button>
      )}
      <pre class="fv-text">{body}</pre>
    </div>
  );
}

export interface FullViewProps {
  variant: FullViewVariant;
  /** "Go to page" from a section (dialog: close + switch; split: switch here; window: ask the main window). */
  onGoTo: (page: number) => void;
  /** Dialog only: hand over to the full-view window. */
  onNewWindow?: () => void;
}

export function FullView(props: FullViewProps) {
  const { variant } = props;
  const formattedDefault = settings.value.fullViewFormatted;
  const [formatted, setFormatted] = useState(prettySupported && formattedDefault);
  // Changing the setting (Settings dialog, another window) applies to open views too.
  const firstDefault = useRef(true);
  useEffect(() => {
    if (firstDefault.current) {
      firstDefault.current = false;
      return;
    }
    setFormatted(prettySupported && formattedDefault);
  }, [formattedDefault]);

  const [email, setEmail] = useState(false);
  /** The Formatted CodeMirror view is mounted (not while the email version is shown). */
  const cmOn = formatted && !email;

  const follow = variant !== "dialog" && settings.value.fullViewFollow;
  const text = useFullViewText();
  const sections = useMemo(() => fullViewSections(text), [text]);
  const page = currentPage.value.page;
  const numPages = doc.value?.numPages ?? 0;

  const rawRef = useRef<HTMLDivElement>(null);
  const cmHost = useRef<HTMLDivElement>(null);
  const edRef = useRef<FullViewEditor | null>(null);
  const [cmReady, setCmReady] = useState(0);
  const textRef = useRef(text);
  textRef.current = text;
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;

  // Stable callbacks for the CodeMirror widgets (they compare handler identity).
  const goRef = useRef(props.onGoTo);
  goRef.current = props.onGoTo;
  const handlers = useMemo(
    () => ({
      onGoTo: (p: number) => goRef.current(p),
      onCard: (p: number, card: { head: QuoteHead; text: string }) => {
        goRef.current(p);
        recallCard(p, card.head, card.text);
      },
    }),
    [],
  );

  /** Scroll page `p`'s section (or where it would be) into view. Returns whether the page has notes. */
  const scrollTo = (p: number): boolean => {
    if (cmOn) return edRef.current?.scrollToPage(p) ?? false;
    const box = rawRef.current;
    if (!box) return false;
    const { index, exact } = locatePage(sectionsRef.current, p);
    const el = box.querySelector<HTMLElement>(`[data-sec="${index}"]`);
    if (el) box.scrollTop = Math.max(0, el.offsetTop - 4);
    return exact;
  };
  const jumpToCurrent = () => {
    if (email) setEmail(false); // Go ▸ "Current page in full view": back to the review text first.
    const p = currentPage.peek().page;
    if (!scrollTo(p)) showStatus(t("fullView.noNotes", "Page {p} has no notes yet.", { p }));
  };

  // Formatted: mount the read-only CodeMirror view (lazy chunk).
  useEffect(() => {
    if (!cmOn) return;
    let cancelled = false;
    let ed: FullViewEditor | null = null;
    import("../editor-cm/FullViewEditor").then(
      (m) => {
        if (cancelled || !cmHost.current) return;
        ed = new m.FullViewEditor(cmHost.current, handlers, { text: textRef.current, current: currentPage.peek().page });
        edRef.current = ed;
        setCmReady((n) => n + 1);
      },
      (err) => {
        console.error("[full view] formatted view failed to load", err);
        showStatus(t("notes.prettyFailed", "The formatted view could not be loaded; showing raw Markdown."), "error");
        if (!cancelled) setFormatted(false);
      },
    );
    return () => {
      cancelled = true;
      ed?.destroy();
      edRef.current = null;
    };
  }, [cmOn]);

  useEffect(() => edRef.current?.setText(text), [text, cmReady]);
  useEffect(() => edRef.current?.setCurrent(page), [page, cmReady]);
  // Quote card badges depend on lazily loaded page lines.
  useEffect(() => {
    let first = true;
    return effect(() => {
      recallRevision.value;
      if (first) {
        first = false;
        return;
      }
      queueMicrotask(() => edRef.current?.refresh());
    });
  }, []);

  // Follow the current page (split / window), also right after mounting or switching the mode.
  useEffect(() => {
    if (!follow || email) return;
    if (cmOn && !edRef.current) return;
    // After layout (sections rendered / CodeMirror measured).
    const id = requestAnimationFrame(() => scrollTo(page));
    return () => cancelAnimationFrame(id);
  }, [page, follow, cmOn, email, cmReady]);

  // Go ▸ "Current page in full view" (split only).
  useEffect(() => {
    if (variant !== "split") return;
    let first = true;
    return effect(() => {
      fullViewJumpRequest.value;
      if (first) {
        first = false;
        return;
      }
      jumpToCurrent();
    });
  }, [cmOn, email]);

  const modeSwitch = prettySupported && (
    <button
      type="button"
      class="btn mode-switch"
      data-testid="fullview-mode"
      aria-pressed={formatted}
      data-autofocus={variant === "dialog" ? "" : undefined}
      onClick={() => setFormatted(!formatted)}
      title={t("fullView.modeTitle", "Show the full view as raw Markdown or formatted (quote cards, headings, code)")}
    >
      <span class={formatted ? "mode-switch__opt" : "mode-switch__opt is-on"}>{t("notes.modeMarkdown", "Markdown")}</span>
      <span class={formatted ? "mode-switch__opt is-on" : "mode-switch__opt"}>{t("notes.modeFormatted", "Formatted")}</span>
    </button>
  );
  const currentBtn = (
    <IconButton
      icon="locate"
      variant={variant === "dialog" ? "plain" : "ghost"}
      data-testid="fullview-current"
      label={t("fullView.current", "Current page")}
      text={variant === "dialog" ? t("fullView.current", "Current page") : undefined}
      title={t("fullView.currentTitle", "Scroll to the page that is open now ({p}p)", { p: page })}
      onClick={jumpToCurrent}
    />
  );
  const followBtn = variant !== "dialog" && (
    <button
      type="button"
      class="btn btn--toggle"
      data-testid="fullview-follow"
      aria-pressed={follow}
      onClick={() => updateSettings({ fullViewFollow: !settings.peek().fullViewFollow })}
      title={t("fullView.followTitle", "Scroll along when the current page changes")}
    >
      <Icon name="eye" />
      <span class="btn-text">{t("fullView.follow", "Follow")}</span>
    </button>
  );
  const emailBtn = variant !== "dialog" && (
    <button
      type="button"
      class="btn btn--toggle"
      data-testid="fullview-email-toggle"
      aria-pressed={email}
      onClick={() => setEmail(!email)}
      title={t("fullView.emailTitle", "Show the email version (plain text for an email to the author) instead of the review")}
    >
      <Icon name="mail" />
      <span class="btn-text">{t("fullView.email", "Email")}</span>
    </button>
  );
  const fileName = doc.value?.fileName ?? "";

  return (
    <div
      class={`fv fv--${variant}`}
      data-testid="fullview"
      data-variant={variant}
      data-mode={email ? "email" : formatted ? "formatted" : "markdown"}
      role={variant === "dialog" ? undefined : "region"}
      aria-label={variant === "dialog" ? undefined : t("full.title", "Full view")}
    >
      {variant === "dialog" ? (
        <div class="fv-bar fv-bar--light">
          {modeSwitch}
          <span class="tb-spacer" />
          {currentBtn}
          {props.onNewWindow && fullViewWindowAvailable() && (
            <IconButton
              icon="pop-out"
              variant="plain"
              data-testid="fullview-newwindow"
              label={t("fullView.newWindow", "Open the full view in a new window")}
              onClick={props.onNewWindow}
            />
          )}
        </div>
      ) : (
        <div class="fv-bar tb" role="toolbar" aria-label={t("fullView.toolbar", "Full view tools")}>
          <span class="pane-bar-label fv-title" title={t("fullView.readOnlyHint", "Read-only: edit the notes in the page editor.")}>
            <Icon name="file-text" />
            <span class="fv-title-text">{t("full.title", "Full view")}</span>
            {variant === "window" && fileName && <span class="fv-file">{fileName}</span>}
          </span>
          {variant === "window" && (
            <span class="tb-muted fv-page" data-testid="fullview-page" aria-live="polite">
              {numPages > 0 ? `${page}p / ${numPages}` : `${page}p`}
            </span>
          )}
          <span class="tb-spacer" />
          {!email && modeSwitch}
          {!email && currentBtn}
          {!email && followBtn}
          {emailBtn}
          {variant === "window" && <ThemeToggle />}
          {variant === "split" && (
            <IconButton
              icon="x"
              data-testid="fullview-hide"
              label={t("fullView.hide", "Hide the full view")}
              onClick={() => setFullViewSplit(false)}
            />
          )}
        </div>
      )}
      {email ? (
        <EmailPane />
      ) : formatted ? (
        <div class="fv-cm" ref={cmHost} data-testid="fullview-formatted" />
      ) : (
        <div
          class="fv-raw"
          ref={rawRef}
          tabIndex={0}
          data-testid="fullview-raw"
          data-autofocus={variant === "dialog" && !prettySupported ? "" : undefined}
          aria-label={t("full.title", "Full view")}
        >
          {sections.map((s, i) => (
            <RawSection
              key={`${s.kind}:${s.page ?? i}`}
              text={text}
              sec={s}
              index={i}
              current={s.kind === "page" && s.page === page}
              onGoTo={props.onGoTo}
            />
          ))}
        </div>
      )}
    </div>
  );
}
