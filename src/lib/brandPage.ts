import { otherRto, rto } from "@/lib/rto";

/** The browser's own pieces of the page (tab name, app name on a phone, colour) for an organisation other than the first; the first one's are in index.html. */
export function brandPage(): void {
  if (!otherRto()) return;
  const r = rto(), icon = r.favicon || r.logo;
  document.title = r.name;
  const set = (selector: string, attribute: string, value: string) => document.querySelector(selector)?.setAttribute(attribute, value);
  set('meta[name="apple-mobile-web-app-title"]', "content", r.short);
  if (r.primary) set('meta[name="theme-color"]', "content", r.primary);
  if (icon) set('link[rel="apple-touch-icon"]', "href", icon); else document.querySelector('link[rel="apple-touch-icon"]')?.remove();
  const manifest = { name: r.name, short_name: r.short, start_url: `${window.location.origin}/login`, scope: `${window.location.origin}/`, display: "standalone", background_color: "#f8fafc", theme_color: r.primary ?? "#1f4e79",
    icons: icon ? [{ src: new URL(icon, window.location.origin).href, sizes: "any" }] : [] };
  set('link[rel="manifest"]', "href", `data:application/manifest+json,${encodeURIComponent(JSON.stringify(manifest))}`);
}
