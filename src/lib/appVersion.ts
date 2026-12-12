// NEW-VERSION-ON-NAVIGATION (owner 2026-12-12: "Yes" to "an open tab switches itself to the newest version when you move between
// screens"). A tab keeps the app files it was opened with; after a release it showed old screens (e.g. PreReq "Change" buttons that
// were already gone). The tab now looks for a newer release in the background (when it becomes visible again, every few minutes and
// on each move to another screen) and, once one is found, loads it on the next move to another screen. Only a change of page path
// switches: opening or closing a drawer (?drawer= / ?open=) never does, and a screen being typed in is never replaced.
import type { createBrowserRouter } from "react-router-dom";

type Router = ReturnType<typeof createBrowserRouter>;

// rule-policy: technical new-version-on-navigation 2026-12-12 owner (NEW-VERSION-ON-NAVIGATION): background check spacing; no configurable value.
const CHECK_EVERY_MS = 5 * 60 * 1000;
// rule-policy: technical new-version-on-navigation 2026-12-12 owner (NEW-VERSION-ON-NAVIGATION): a just-found release switches only this soon after the move; no configurable value.
const SWITCH_WINDOW_MS = 2500;
// rule-policy: technical new-version-on-navigation 2026-12-12 owner (NEW-VERSION-ON-NAVIGATION): checks on screen moves are spaced; no configurable value.
const MIN_GAP_MS = 30 * 1000;
const RELOAD_KEY = "skyline-version-switch";

/** The built entry file named by an index.html (e.g. "/assets/index-AbC123.js"), or null when there is none (dev server). */
export function entryScriptOf(html: string): string | null {
  const match = html.match(/<script[^>]*type=["']module["'][^>]*src=["']([^"']*\/assets\/index-[^"']+\.js)["']/i)
    ?? html.match(/<script[^>]*src=["']([^"']*\/assets\/index-[^"']+\.js)["'][^>]*type=["']module["']/i);
  return match ? match[1] : null;
}

/** True when the live entry file differs from the one this tab runs (both known). */
export function isNewerRelease(running: string | null, live: string | null): boolean {
  if (!running || !live) return false;
  const name = (src: string) => src.replace(/^.*\/assets\//, "");
  return name(running) !== name(live);
}

function runningEntry(): string | null {
  const scripts = Array.from(document.querySelectorAll<HTMLScriptElement>("script[type='module'][src]"));
  const entry = scripts.map((s) => s.getAttribute("src") ?? "").find((src) => /\/assets\/index-[^/]+\.js$/.test(src));
  return entry ?? null;
}

function typing(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

export function installVersionSwitch(router: Router, basePath: string): void {
  if (typeof window === "undefined" || import.meta.env.DEV) return;
  const running = runningEntry();
  if (!running) return;
  const indexUrl = `${basePath.replace(/\/$/, "")}/index.html`;
  let newer = false;
  let lastCheck = 0;
  let checking: Promise<boolean> | null = null;
  let lastPath = router.state.location.pathname;
  let movedAt = 0;

  const check = (force = false): Promise<boolean> => {
    if (newer) return Promise.resolve(true);
    if (checking) return checking;
    // rule-policy: technical new-version-on-navigation 2026-12-12 owner (NEW-VERSION-ON-NAVIGATION): background check timing; no configurable value.
    if (!force && Date.now() - lastCheck < MIN_GAP_MS) return Promise.resolve(false);
    lastCheck = Date.now();
    checking = fetch(indexUrl, { cache: "no-store", credentials: "same-origin" })
      .then((r) => (r.ok ? r.text() : ""))
      .then((html) => { newer = isNewerRelease(running, entryScriptOf(html)); return newer; })
      .catch(() => false)
      .finally(() => { checking = null; });
    return checking;
  };

  const switchNow = () => {
    // never loop: one switch per release per tab session
    try {
      const done = sessionStorage.getItem(RELOAD_KEY);
      if (done === running) return;
      sessionStorage.setItem(RELOAD_KEY, running);
    } catch { /* storage blocked: switching once is still safe */ }
    window.location.reload();
  };

  router.subscribe((state) => {
    const path = state.location.pathname;
    if (path === lastPath || state.navigation.state !== "idle") return;
    lastPath = path;
    movedAt = Date.now();
    if (newer) { switchNow(); return; }
    void check().then((found) => {
      if (found && Date.now() - movedAt < SWITCH_WINDOW_MS && !typing()) switchNow();
    });
  });

  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void check(); });
  window.setInterval(() => { if (document.visibilityState === "visible") void check(true); }, CHECK_EVERY_MS);
  window.setTimeout(() => void check(true), 60 * 1000);
}
