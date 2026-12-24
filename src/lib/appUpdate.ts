// APP-UPDATE (owner 2026-12-24: "I don't see the rebuild all button" after a release): an open tab keeps running the code it loaded, so
// after a release it would never show the new screens. The app checks for a newer release (the main script named in index.html) every few
// minutes and when the tab comes back into view; once there is one, the next move to another page loads it. Nobody is asked to do
// anything, and nothing being typed is lost: it happens only when the person leaves the page themselves.
// rule-policy: technical app-update 2026-12-24 owner (APP-UPDATE): loads a newer release on the next page change; no configurable value.
// rules-register: APP-UPDATE (fixedRules.ts)
const SCRIPT = /<script[^>]+src="([^"]*\/assets\/index-[^"]+\.js)"/;
const CHECK_MS = 5 * 60 * 1000;

let ready = false;
const running = () => [...document.querySelectorAll<HTMLScriptElement>("script[src]")].map((s) => new URL(s.src, location.href).pathname).find((p) => /\/assets\/index-[^/]+\.js$/.test(p)) ?? null;

async function check(current: string): Promise<void> {
  if (ready) return;
  try {
    const res = await fetch(`/?update-check=${Date.now()}`, { cache: "no-store", credentials: "same-origin" });
    if (!res.ok) return;
    const found = (await res.text()).match(SCRIPT)?.[1];
    if (found && new URL(found, location.href).pathname !== current) ready = true;
  } catch { /* offline: try again later */ }
}

/** Starts the checks; `subscribe` is the router's, so the newer release loads on the next page change. */
export function watchForUpdates(subscribe: (listener: (state: { location: { pathname: string; search: string; hash: string } }) => void) => () => void): () => void {
  const current = running();
  if (!current || import.meta.env.DEV) return () => undefined;
  const timer = window.setInterval(() => void check(current), CHECK_MS);
  const onVisible = () => { if (document.visibilityState === "visible") void check(current); };
  document.addEventListener("visibilitychange", onVisible);
  let last = location.pathname;
  const stop = subscribe(({ location: next }) => {
    if (next.pathname === last) return;
    last = next.pathname;
    if (ready) window.location.assign(`${next.pathname}${next.search}${next.hash}`);
  });
  return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); stop(); };
}
