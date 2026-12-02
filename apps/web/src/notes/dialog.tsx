// Small accessible modal system (focus trap, Esc closes, focus restored). Reusable by other features.
import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { isUiString, t } from "../app/i18n";
import { IconButton } from "../app/IconButton";
import { levelEnabled, logEvent } from "../debug/log";

interface DialogRequest {
  id: number;
  title: string;
  wide: boolean;
  medium: boolean;
  render: (close: (value: unknown) => void) => ComponentChildren;
  resolve: (value: unknown) => void;
}

const stack = signal<DialogRequest[]>([]);
let nextId = 1;

export const isDialogOpen = () => stack.peek().length > 0;

/** Open a dialog. Resolves with the value passed to `close`, or null when dismissed (Esc / backdrop). */
export function openDialog<T>(
  title: string,
  render: (close: (value: T | null) => void) => ComponentChildren,
  opts: { wide?: boolean; medium?: boolean } = {},
): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    // Debug log: the title only when it is a plain UI string (a title built with values may carry a file name).
    const logTitle = isUiString(title) ? title.slice(0, 60) : "(title with values)";
    logEvent("info", "app", `dialog open "${logTitle}"`);
    const req: DialogRequest = {
      id: nextId++,
      title,
      wide: !!opts.wide,
      medium: !!opts.medium,
      render: render as DialogRequest["render"],
      resolve: (v: unknown) => {
        if (levelEnabled("info")) {
          // Button ids ("import", "cancel") are logged; anything that could be typed text is not.
          const plain = v === null || typeof v === "boolean" || typeof v === "number" || (typeof v === "string" && /^[A-Za-z][\w.-]{0,30}$/.test(v));
          logEvent("info", "app", `dialog close "${logTitle}" -> ${plain ? JSON.stringify(v) : typeof v === "string" ? "(text)" : "(value)"}`);
        }
        resolve(v as T | null);
      },
    };
    stack.value = [...stack.peek(), req];
  });
}

function closeRequest(req: DialogRequest, value: unknown): void {
  if (!stack.peek().includes(req)) return;
  stack.value = stack.peek().filter((r) => r !== req);
  req.resolve(value ?? null);
}

export interface DialogButton<T extends string> {
  id: T;
  label: string;
  primary?: boolean;
  disabled?: boolean;
  title?: string;
}

/** Message dialog with buttons; resolves with the clicked button id (null = dismissed). */
export function choiceDialog<T extends string>(opts: {
  title: string;
  message: ComponentChildren;
  buttons: DialogButton<T>[];
}): Promise<T | null> {
  return openDialog<T>(opts.title, (close) => (
    <>
      <div class="dlg-body">{opts.message}</div>
      <div class="dlg-actions">
        {[...opts.buttons.filter((b) => !b.primary), ...opts.buttons.filter((b) => b.primary)].map((b) => (
          <button
            type="button"
            key={b.id}
            class={b.primary ? "btn btn--primary" : "btn"}
            disabled={b.disabled}
            title={b.title}
            data-autofocus={b.primary ? "" : undefined}
            onClick={() => close(b.id)}
          >
            {b.label}
          </button>
        ))}
      </div>
    </>
  ));
}

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Modal(props: { title: string; wide?: boolean; medium?: boolean; onClose: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const root = ref.current!;
    const first = root.querySelector<HTMLElement>("[data-autofocus]") ?? root.querySelector<HTMLElement>(".dlg-content " + FOCUSABLE.split(", ").join(", .dlg-content ")) ?? root.querySelector<HTMLElement>(FOCUSABLE) ?? root;
    first.focus();
    return () => {
      if (prev && document.contains(prev)) prev.focus();
    };
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      props.onClose();
      return;
    }
    if (e.key === "Tab") {
      const root = ref.current!;
      const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === firstEl || active === root)) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && active === lastEl) {
        e.preventDefault();
        firstEl.focus();
      } else if (!root.contains(active)) {
        e.preventDefault();
        firstEl.focus();
      }
    }
  };

  return (
    <div class="dlg-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div
        class={props.wide ? "dlg dlg--wide" : props.medium ? "dlg dlg--md" : "dlg"}
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        tabIndex={-1}
        ref={ref}
        onKeyDown={onKeyDown}
      >
        <header class="dlg-head">
          <h2 class="dlg-title">{props.title}</h2>
          <IconButton icon="x" size="sm" label={t("dlg.dismiss", "Dismiss")} class="dlg-x" onClick={props.onClose} />
        </header>
        <div class="dlg-content">{props.children}</div>
      </div>
    </div>
  );
}

/** Renders the open dialogs. Mount once (NotesPane and OpenScreen each include it). */
export function DialogHost() {
  const reqs = stack.value;
  return (
    <>
      {reqs.map((r) => (
        <Modal key={r.id} title={r.title} wide={r.wide} medium={r.medium} onClose={() => closeRequest(r, null)}>
          {r.render((v) => closeRequest(r, v))}
        </Modal>
      ))}
    </>
  );
}
