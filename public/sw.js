// PHONE-APP (owner 2026-12-19): the service worker that makes the site installable as a phone app.
// It never caches the app or any data: every page and file comes from the network, so a release and the release check
// (src/lib/autoUpdate.ts) work exactly as in a browser tab. Only when a page cannot load because the phone is offline does it
// show the saved "You're offline" page.
const OFFLINE = "/offline.html";
const CACHE = "skyline-offline-v1";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add(new Request(OFFLINE, { cache: "reload" }))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE).then((page) => page || Response.error())));
});
