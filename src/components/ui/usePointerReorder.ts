// PAYMENT-PLAN-ROWS (owner 2026-12-09): drag to reorder by a handle with pointer events, which work for a mouse and a finger alike (HTML
// drag does not work on phones). The mechanics and the look of the batch calendar's touch drag (BATCH-TOUCH-DRAG): the handle captures the
// pointer, the row under the finger is found with elementFromPoint and its data attributes, the scroll box scrolls near the screen edges,
// the drop place shows a thick primary border and the dragged row is faded with a ring.
import { useId, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

/** The handle's look (the batch calendar's touch handle). */
export const REORDER_HANDLE_CLASS = "inline-flex h-9 w-7 shrink-0 cursor-grab touch-none select-none items-center justify-center rounded border border-background-300 bg-background-100 text-foreground-600 active:cursor-grabbing active:border-primary-500 active:text-primary-700";

interface DragState { from: number; over: number }

/**
 * handle(index): the props of a row's drag handle; target(index, droppable): the props of a row that can be dropped on; rowClass(index):
 * the drop indicator and the dragged row's look. onMove(from, to) runs when the handle is let go over another droppable row.
 */
export function usePointerReorder(onMove: (from: number, to: number) => void) {
  const scope = useId();
  const [drag, setDrag] = useState<DragState | null>(null);
  const current = useRef<DragState | null>(null);
  const update = (next: DragState | null) => { current.current = next; setDrag(next); };

  const handle = (index: number) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); update({ from: index, over: index });
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const d = current.current;
      if (!d || d.from !== index) return;
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-reorder-index]");
      if (el && el.getAttribute("data-reorder-scope") === scope) {
        const over = Number(el.getAttribute("data-reorder-index"));
        if (Number.isFinite(over) && over !== d.over) update({ ...d, over });
      }
      let box: HTMLElement | null = e.currentTarget.parentElement;
      while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
      box = box ?? (document.scrollingElement as HTMLElement | null);
      const h = window.innerHeight;
      if (box && e.clientY < 80) box.scrollBy(0, -12); else if (box && e.clientY > h - 80) box.scrollBy(0, 12);
    },
    onPointerUp: () => {
      const d = current.current;
      update(null);
      if (d && d.from === index && d.over !== d.from) onMove(d.from, d.over);
    },
    onPointerCancel: () => update(null),
  });

  const target = (index: number, droppable: boolean): Record<string, string | number> =>
    (droppable ? { "data-reorder-index": index, "data-reorder-scope": scope } : {});

  const rowClass = (index: number) => (!drag ? ""
    : (drag.over === index && drag.from !== index ? (drag.from > index ? " border-t-4 border-t-primary-500" : " border-b-4 border-b-primary-500") : "")
      + (drag.from === index ? " opacity-50 ring-2 ring-primary-400" : ""));

  return { dragging: drag !== null, handle, target, rowClass };
}
