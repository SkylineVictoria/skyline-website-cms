// AUTO-SWITCH (owner 2026-12-13: "add auto switch"): a tab opened before a release keeps running the old code. This checks the live
// index.html for a new release (every few minutes and when the tab comes back) and loads it at a safe moment: on the next move to another
// screen (a new path; opening a drawer only changes the query), or when the tab comes back with no drawer or dialog open. Nothing is
// interrupted while someone works in a drawer or types in a form; nobody is asked to reload.
// rule-policy: technical auto-switch 2026-12-13 owner (AUTO-SWITCH): the check interval only paces a background fetch of index.html; no business value.
const CHECK_MS = 5 * 60 * 1000;
const KEY = "skyline-auto-switch";

const scriptOf = (html: string) => html.match(/\/assets\/index-[\w-]+\.js/)?.[0] ?? null;

let checkNow: (() => Promise<boolean>) | null = null;

/** NEXT-SWITCH (owner 2026-12-14: "Can't u make api call when next is pressed"): a screen that has just saved its work (the application
 * wizard's Next) asks for the latest release; with a newer one it loads it at once (the address and saved step are kept) and answers true. */
export function switchIfNewRelease(): Promise<boolean> {
  return checkNow ? checkNow() : Promise.resolve(false);
}

export function startAutoUpdate(subscribe: (fn: (pathname: string) => void) => void): void {
  if (import.meta.env.DEV || typeof window === "undefined") return;
  const mine = scriptOf(document.documentElement.outerHTML);
  if (!mine) return;
  let stale = false;
  let busy = false;
  const check = async () => {
    if (stale || busy) return;
    busy = true;
    try {
      const res = await fetch(`${import.meta.env.BASE_URL || "/"}?release-check=${Date.now()}`, { cache: "no-store", credentials: "omit" });
      if (res.ok) { const live = scriptOf(await res.text()); if (live && live !== mine) stale = true; }
    } catch { /* offline: try again later */ } finally { busy = false; }
  };
  const switchNow = (): boolean => {
    // a guard so a broken release can't loop: at most one switch a minute
    try { const last = Number(sessionStorage.getItem(KEY) || 0); if (Date.now() - last < 60000) return false; sessionStorage.setItem(KEY, String(Date.now())); } catch { /* storage blocked: switch anyway */ }
    window.location.reload();
    return true;
  };
  checkNow = async () => { await check(); return stale && switchNow(); };
  const somethingOpen = () => !!document.querySelector("[role=dialog], [data-drawer]");
  window.setInterval(() => { void check(); }, CHECK_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (stale && !somethingOpen()) { switchNow(); return; }
    void check().then(() => { if (stale && !somethingOpen()) switchNow(); });
  });
  let path = window.location.pathname;
  subscribe((next) => {
    if (next === path) return;
    path = next;
    if (stale) switchNow();
  });
}
