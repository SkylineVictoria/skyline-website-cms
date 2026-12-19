// PHONE-APP (owner 2026-12-19: "create new webapp for phone"): the same site, installable on a phone's home screen.
// One codebase: the installed app is this website opened full screen, so every release reaches the website and the app together.
// rule-policy: technical phone-app 2026-12-19 owner (PHONE-APP): installable app shell and install hint; no configurable value.

/** The browser's install offer (Android / desktop Chrome and Edge), kept until the person taps Install. */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: InstallPromptEvent | null = null;
const INSTALLED = "skyline-app-installed";
const listeners = new Set<() => void>();
const announce = () => listeners.forEach((fn) => fn());

/** Registers the service worker (production only, never inside a frame) and listens for the browser's install offer. */
export function startPhoneApp(): void {
  if (typeof window === "undefined") return;
  // the offer caught by index.html before this code loaded
  const early = (window as Window & { __skylineInstall?: InstallPromptEvent }).__skylineInstall;
  if (early) deferred = early;
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event as InstallPromptEvent;
    announce();
  });
  window.addEventListener("appinstalled", () => { deferred = null; try { localStorage.setItem(INSTALLED, "1"); } catch { /* storage blocked */ } announce(); });
  if (import.meta.env.DEV || !("serviceWorker" in navigator) || window.top !== window.self) return;
  window.addEventListener("load", () => { void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined); });
}

/** True when the site runs as the installed app (opened from the home screen), or was installed from this browser. */
export function runningAsApp(): boolean {
  if (typeof window === "undefined") return false;
  // installed from this browser (the app was added): the browser tab no longer asks
  try { if (localStorage.getItem(INSTALLED) === "1" && !deferred) return true; } catch { /* storage blocked */ }
  return window.matchMedia?.("(display-mode: standalone)").matches === true
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** An Android phone or tablet: Chrome installs the app from its menu when it does not offer the one-tap install. */
export function isAndroid(): boolean {
  return typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
}

/** iPhone / iPad Safari: no install offer, the person adds it from the Share menu. */
export function isIos(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/i.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
}

export function canOfferInstall(): boolean { return deferred !== null; }

export function onInstallChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Shows the browser's own install dialog; true when the person installed the app. */
export async function installApp(): Promise<boolean> {
  const event = deferred;
  if (!event) return false;
  deferred = null;
  announce();
  await event.prompt();
  const choice = await event.userChoice.catch(() => ({ outcome: "dismissed" as const }));
  return choice.outcome === "accepted";
}
