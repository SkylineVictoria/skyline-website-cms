// REGULATORY-WATCH (owner 2026-12-26: "Regulatory change detection"): reads each official page in the Regulatory Register and tells the
// database a fingerprint of its text. The database compares it with the last one and flags the source "the page has changed" for a
// person to look at. Nothing here reads, interprets or changes a regulation, a requirement, a verification or a document.
// rule-policy: technical regulatory-watch 2026-12-26 owner (REGULATORY-WATCH): the official pages are only fingerprinted (text up to 2 MB, 15 seconds each, at most 60 pages a run); no configurable value.
export interface WatchSource { id: string; url: string }
export interface WatchResult { source: string; ok: boolean; status: number; hash: string | null }
export type PageFetch = (url: string) => Promise<{ ok: boolean; status: number; text: string }>;

const OFFICIAL = /^https:\/\/[a-z0-9.-]+\.(gov\.au|edu\.au)(\/|$)/i;

/** The words of a page, without scripts, styles, markup or the bits that change on every load. */
export function pageText(html: string): string {
  return html.slice(0, 2_000_000)
    .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim().toLowerCase();
}
export async function fingerprint(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export const fetchPage: PageFetch = async (url) => {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15_000);
  try {
    const res = await fetch(url, { signal: ctl.signal, redirect: "follow", headers: { "User-Agent": "regulatory-register-check", Accept: "text/html,application/xhtml+xml" } });
    return { ok: res.ok, status: res.status, text: res.ok ? await res.text() : "" };
  } catch { return { ok: false, status: 0, text: "" }; } finally { clearTimeout(timer); }
};

/** Checks every listed page once and records each result; a page that cannot be read is recorded as not read (never as changed). */
export async function watchSources(list: WatchSource[], record: (r: WatchResult) => Promise<unknown>, get: PageFetch = fetchPage): Promise<{ checked: number; unread: number }> {
  let checked = 0, unread = 0;
  for (const s of list.slice(0, 60)) {
    if (!OFFICIAL.test(s.url)) continue;
    const page = await get(s.url);
    const text = page.ok ? pageText(page.text) : "";
    // rule-policy: technical regulatory-watch 2026-12-26 owner (REGULATORY-WATCH): a page with under 200 characters of text counts as not read; no configurable value.
    const ok = page.ok && text.length >= 200;
    if (!ok) unread++;
    await record({ source: s.id, ok, status: page.status, hash: ok ? await fingerprint(text) : null });
    checked++;
  }
  return { checked, unread };
}
