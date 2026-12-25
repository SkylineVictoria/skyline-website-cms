// HR-PORTAL-TIDY (owner 2026-12-25): where the header of a long table stops while the page scrolls.
// rule-policy: technical hr-portal-tidy 2026-12-25 owner (HR-PORTAL-TIDY): screen layout; no configurable value.
import { useEffect, useState } from "react";

/** The height of the page's own fixed header, so the table's header stops right under it. */
export function useHeaderHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const header = document.querySelector<HTMLElement>("[data-app-header]") ?? document.querySelector<HTMLElement>("header.sticky");
    if (!header) return;
    const measure = () => setHeight(Math.round(header.offsetHeight + (parseFloat(getComputedStyle(header).top) || 0)));
    measure();
    const watch = new ResizeObserver(measure); watch.observe(header);
    return () => watch.disconnect();
  }, []);
  return height;
}
