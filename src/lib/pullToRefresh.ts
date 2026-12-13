// NO-PULL-RELOAD (owner 2026-12-13: changing the PreReq start "is making live and close wizard"): on a phone a downward swipe inside an
// open drawer reached the page and the browser's pull-to-refresh loaded the app again, losing the open wizard. While any drawer is
// open the page does not pull to refresh (single page application: nothing is ever reloaded).
// rule-policy: technical no-pull-reload 2026-12-13 owner (NO-PULL-RELOAD): no pull-to-refresh under an open drawer; no configurable value.
let pullHolds = 0;
export function holdPullToRefresh(): () => void {
  pullHolds += 1;
  document.documentElement.style.overscrollBehaviorY = "none";
  document.body.style.overscrollBehaviorY = "none";
  let done = false;
  return () => {
    if (done) return;
    done = true;
    pullHolds -= 1;
    if (pullHolds <= 0) { pullHolds = 0; document.documentElement.style.overscrollBehaviorY = ""; document.body.style.overscrollBehaviorY = ""; }
  };
}
