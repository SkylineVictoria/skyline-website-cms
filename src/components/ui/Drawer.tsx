// STAY-ON-SCREEN (owner, 2026-12-04: "don't change screens anywhere in the system: let the user stay at the screen and open drawers"):
// the shared drawer. A record or task opens over the screen the user is on, sliding in from the right; the screen stays behind it as it
// was (scroll, filters). Esc, the close button or the dimmed screen closes it. The page keeps the open item in its address (e.g. ?open=<id>)
// so a reload or a shared link reopens the drawer. The Students panel (STUDENT-PANEL) is the first of these.
// rule-policy: technical stay-on-screen 2026-12-04 owner (STAY-ON-SCREEN): records open in a drawer over the screen; fixed layout, no configurable value.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { holdPullToRefresh } from "@/lib/pullToRefresh";
import { useKeyboardInset } from "@/lib/keyboardInset";
import { besideStyle, useLogiBeside } from "@/lib/designChat";

/** Open drawers, newest last: Esc closes only the top one (a record drawer can open over a screen's own drawer). */
const openDrawers: object[] = [];

// rule-policy: technical stay-on-screen 2026-12-04 owner (STAY-ON-SCREEN): records open in a drawer over the screen; fixed layout, no configurable value.
export default function Drawer({ title, onClose, children, actions, width = "wide", testId = "drawer", layer = "z-40", overlay, beside = false }: {
  /** LOGI-DESIGN: a narrow panel beside the screen, with no dimmed screen behind it: the screen stays usable (Logi while designing). */
  beside?: boolean;
  /** Rendered after the panel, inside the layer (the record drawer's overlay layer for popups opened in it). */
  overlay?: ReactNode;
  title: ReactNode; onClose: () => void; children: ReactNode;
  /** Buttons on the right of the drawer's header. */
  actions?: ReactNode;
  /** wide: a whole record or workbook; narrow: a short form or a detail. */
  width?: "wide" | "narrow" | "full"; testId?: string;
  /** Stacking class: the record drawer (RecordDrawer) sits above the screens' own drawers and panels. */
  layer?: string;
}) {
  const [shown, setShown] = useState(false);
  const logiBeside = useLogiBeside();
  const keyboard = useKeyboardInset(true);
  const closeButton = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    const me = {};
    openDrawers.push(me);
    const frame = window.requestAnimationFrame(() => setShown(true));
    closeButton.current?.focus({ preventScroll: true });
    const overflow = document.body.style.overflow;
    if (!beside) document.body.style.overflow = "hidden";
    const releasePull = holdPullToRefresh();
    const key = (e: KeyboardEvent) => {
      // keys inside a field or a dialog opened from the drawer stay with them
      if (openDrawers[openDrawers.length - 1] !== me) return;
      if (e.defaultPrevented || (e.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable=true], [role=dialog]:not([data-drawer])")) return;
      if (e.key === "Escape") { e.preventDefault(); close.current(); }
    };
    window.addEventListener("keydown", key);
    return () => { openDrawers.splice(openDrawers.indexOf(me), 1); window.cancelAnimationFrame(frame); if (!beside) document.body.style.overflow = overflow; releasePull(); window.removeEventListener("keydown", key); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- set up once per drawer
  // !m-0: a screen that spaces its children (space-y-*) must not push the drawer down
  return <div className={`fixed inset-0 !m-0 ${layer} ${beside ? "pointer-events-none" : ""}`} data-testid={`${testId}-layer`}>
    {/* // rule-policy: technical drawer-close-fix 2026-12-07 owner (DRAWER-CLOSE-FIX): close with no arguments, a click event is not a message for the screen; no configurable value. */}
    {beside ? null : <div aria-hidden="true" onClick={() => onClose()} className={`absolute inset-0 bg-foreground-950/55 backdrop-blur-[3px] transition-opacity duration-200 ${shown ? "opacity-100" : "opacity-0"}`} />}
    {/* // rule-policy: technical logi-design 2026-12-25 owner (LOGI-DESIGN): Logi beside a design screen is 420 px wide; no configurable value. */}
    <section role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined} data-drawer data-testid={testId} style={{ ...(keyboard ? { bottom: keyboard } : {}), ...(beside ? {} : besideStyle(logiBeside)) }}
      className={`pointer-events-auto absolute inset-y-0 right-0 flex w-full flex-col bg-background-50 shadow-2xl transition-transform duration-300 ease-out motion-reduce:transition-none ${beside ? "max-w-[min(420px,100vw)] border-l-2 border-purple-300" : width === "full" ? "max-w-[min(1360px,100vw)] sm:w-[90vw]" : width === "wide" ? "max-w-[min(1180px,100vw)] sm:w-[92vw]" : "max-w-[min(560px,100vw)]"} ${shown ? "transform-none" : "translate-x-full"}`}>
      <header className="flex flex-none items-center gap-2 border-b border-background-200 bg-white px-3 py-2 sm:px-4">
        <div className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground-800">{title}</div>
        {actions}
        {/* DRAWER-CLOSE-BUTTON (owner, 2026-12-07: "let me cancel this drawer"): a plain Close button on the right, not an arrow */}
        <button ref={closeButton} type="button" onClick={() => onClose()} aria-label="Close" title="Close (Esc)" data-testid={`${testId}-close`}
          className="inline-flex h-9 items-center gap-1 rounded-lg border border-background-300 px-2.5 text-sm font-semibold text-foreground-700 hover:bg-background-100">
          <i className="ri-close-line text-lg" aria-hidden="true" />Close</button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-6">{children}</div>
    </section>
    {overlay}
  </div>;
}
