// ATTENDANCE-APPROVALS (owner 2026-12-24: "the button is always visible, also on a phone with the keyboard open"): how much of the bottom of the screen the
// phone's keyboard covers, so a drawer ends above it and its buttons stay in sight.
// rule-policy: technical attendance-approvals 2026-12-24 owner (ATTENDANCE-APPROVALS): layout only; no configurable value.
import { useEffect, useState } from "react";

export function useKeyboardInset(active: boolean): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const view = window.visualViewport;
    if (!active || !view) return;
    // a zoomed page is not a keyboard; less than 80 px is the browser's own bar
    const measure = () => { const hidden = Math.round(window.innerHeight - view.height - view.offsetTop); setInset(view.scale <= 1.05 && hidden > 80 ? hidden : 0); };
    measure();
    view.addEventListener("resize", measure); view.addEventListener("scroll", measure);
    return () => { view.removeEventListener("resize", measure); view.removeEventListener("scroll", measure); setInset(0); };
  }, [active]);
  // the drawer just got shorter: keep the field being typed in on the screen
  useEffect(() => { if (inset) document.activeElement?.scrollIntoView({ block: "nearest" }); }, [inset]);
  return inset;
}
