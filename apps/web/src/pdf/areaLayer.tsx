// Overlay that draws the area-selection box (§4.6). Rendered over the PDF container only while the mode
// is on; pointer events on it draw a box on the page where the drag started. A second touch pointer
// cancels the box and scrolls the container instead (two fingers scroll, §4.6).
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { boxToPercent, type AreaPercent } from "./area";

interface Props {
  container: HTMLElement;
  onDone: (page: number, area: AreaPercent) => void;
  onCancel: () => void;
}

interface Drag {
  page: number;
  rect: DOMRect;
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

const MIN_PX = 4;

function pageAt(container: HTMLElement, x: number, y: number): { page: number; rect: DOMRect } | null {
  for (const el of container.querySelectorAll<HTMLElement>(".page[data-page-number]")) {
    const r = el.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return { page: Number(el.dataset.pageNumber), rect: r };
  }
  return null;
}

export function AreaLayer({ container, onDone, onCancel }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const set = (d: Drag | null) => {
    dragRef.current = d;
    setDrag(d);
  };

  // Layout effect: Esc works as soon as the mode shows as on (a plain effect runs after paint, so an Esc
  // right after A could be lost).
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        onCancel();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const centroid = () => {
    const pts = [...pointers.current.values()];
    return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  };

  const onPointerDown = (e: PointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (e.pointerType === "touch" && pointers.current.size > 1) {
      set(null); // second finger: scroll instead of drawing
      return;
    }
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const hit = pageAt(container, e.clientX, e.clientY);
    if (!hit) return;
    ref.current?.setPointerCapture(e.pointerId);
    e.preventDefault();
    const x = e.clientX - hit.rect.left;
    const y = e.clientY - hit.rect.top;
    set({ ...hit, ax: x, ay: y, bx: x, by: y });
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    if (pointers.current.size > 1) {
      const before = centroid();
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const after = centroid();
      container.scrollBy(before.x - after.x, before.y - after.y);
      return;
    }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const d = dragRef.current;
    if (!d) return;
    const bx = Math.min(Math.max(e.clientX - d.rect.left, 0), d.rect.width);
    const by = Math.min(Math.max(e.clientY - d.rect.top, 0), d.rect.height);
    set({ ...d, bx, by });
  };

  const onPointerUp = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const d = dragRef.current;
    if (!d) return;
    set(null);
    if (e.type === "pointercancel") return;
    if (Math.abs(d.bx - d.ax) < MIN_PX || Math.abs(d.by - d.ay) < MIN_PX) return; // a click, not a box
    onDone(d.page, boxToPercent(d.ax, d.ay, d.bx, d.by, d.rect.width, d.rect.height));
  };

  let box = null;
  const host = ref.current?.getBoundingClientRect();
  if (drag && host) {
    box = (
      <div
        class="prAreaBox"
        data-testid="area-box"
        style={{
          left: `${drag.rect.left - host.left + Math.min(drag.ax, drag.bx)}px`,
          top: `${drag.rect.top - host.top + Math.min(drag.ay, drag.by)}px`,
          width: `${Math.abs(drag.bx - drag.ax)}px`,
          height: `${Math.abs(drag.by - drag.ay)}px`,
        }}
      />
    );
  }

  return (
    <div
      ref={ref}
      class="prAreaLayer"
      data-testid="area-layer"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onWheel={(e) => container.scrollBy(e.deltaX, e.deltaY)}
    >
      {box}
    </div>
  );
}
