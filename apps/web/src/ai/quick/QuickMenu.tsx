// Small accessible popup menu at a point (right-click / AI button). One menu at a time; rendered into a lazily
// created host on document.body. Esc, outside pointer, scroll, resize or blur close it; arrows/Home/End move.
import { render } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { layoutPoint, layoutRect, layoutViewport, uiZoom } from "../../app/zoom";
import "./quick.css";

export type QuickItem =
  | { separator: true }
  | { hint: string }
  | { label: string; shortcut?: string; disabled?: boolean; action?: string; run: () => void };

let host: HTMLElement | null = null;
let closeCurrent: (() => void) | null = null;

export function closeQuickMenu(): void {
  closeCurrent?.();
}

export const isQuickMenuOpen = (): boolean => closeCurrent !== null;

function QuickMenu(props: { x: number; y: number; items: QuickItem[]; close: () => void; restore: HTMLElement | null }) {
  const ref = useRef<HTMLDivElement>(null);
  // props.x / y are viewport coordinates (clientX, getBoundingClientRect); left / top are layout px (app/zoom.ts).
  const [pos, setPos] = useState(() => {
    const p = layoutPoint(props.x, props.y);
    return { left: p.x, top: p.y };
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const z = uiZoom();
    const r = layoutRect(el, z);
    const p = layoutPoint(props.x, props.y, z);
    const vp = layoutViewport(z);
    const m = 4;
    const left = Math.max(m, Math.min(p.x, vp.width - r.width - m));
    const top = Math.max(m, Math.min(p.y, vp.height - r.height - m));
    setPos({ left, top });
  }, [props.x, props.y]);

  const buttons = () => Array.from(ref.current?.querySelectorAll<HTMLButtonElement>("button[role=menuitem]:not(:disabled)") ?? []);

  useEffect(() => {
    buttons()[0]?.focus();
    const down = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) props.close();
    };
    const away = () => props.close();
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("contextmenu", down, true);
    window.addEventListener("resize", away);
    window.addEventListener("blur", away);
    window.addEventListener("scroll", away, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("contextmenu", down, true);
      window.removeEventListener("resize", away);
      window.removeEventListener("blur", away);
      window.removeEventListener("scroll", away, true);
    };
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    const list = buttons();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    let next = -1;
    if (e.key === "ArrowDown") next = (i + 1) % list.length;
    else if (e.key === "ArrowUp") next = (i <= 0 ? list.length : i) - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = list.length - 1;
    else if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      props.close();
      return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
    list[next]?.focus();
  };

  return (
    <div ref={ref} class="ai-qm" role="menu" data-testid="ai-quick-menu" style={{ left: `${pos.left}px`, top: `${pos.top}px` }} onKeyDown={onKeyDown}>
      {props.items.map((it, n) =>
        "separator" in it ? (
          <div class="ai-qm__sep" role="separator" key={n} />
        ) : "hint" in it ? (
          <div class="ai-qm__hint" key={n}>
            {it.hint}
          </div>
        ) : (
          <button
            type="button"
            role="menuitem"
            class="ai-qm__item"
            key={n}
            disabled={it.disabled}
            data-testid="ai-quick-item"
            data-action={it.action}
            // Keep the editor's / PDF's selection while clicking.
            onPointerDown={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              props.close();
              it.run();
            }}
          >
            <span class="ai-qm__label">{it.label}</span>
            {it.shortcut && <span class="ai-qm__key">{it.shortcut}</span>}
          </button>
        ),
      )}
    </div>
  );
}

/** Open the menu at viewport point (x, y). Replaces an open one. Focus returns to the previous element on close. */
export function openQuickMenu(x: number, y: number, items: QuickItem[]): void {
  closeQuickMenu();
  if (!host) {
    host = document.createElement("div");
    host.className = "ai-qm-host";
    document.body.appendChild(host);
  }
  const target = host;
  const restore = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const close = () => {
    if (closeCurrent !== close) return;
    closeCurrent = null;
    render(null, target);
    // Items run after close; give focus back first so editor commands (cut/copy/paste) reach the editor.
    if (restore && restore.isConnected) restore.focus({ preventScroll: true });
  };
  closeCurrent = close;
  render(<QuickMenu x={x} y={y} items={items} close={close} restore={restore} />, target);
}
