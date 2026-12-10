// LINK-SIGNS-OUT (owner 2026-12-09: "if a user is logged in while opening a link, first sign out the current session and open the link"):
// a page opened from an emailed / texted link (its one-time token in the address as #t=...) starts signed out, so the link is never
// used with someone else's session in this browser (e.g. an Admin testing a trainer's offer link). Only this browser is signed out
// (scope local); the link's own sign-in (set password, magic link) then signs the right person in.
// rule-policy: technical link-signs-out 2026-12-09 owner (LINK-SIGNS-OUT): link pages start signed out; no configurable value.
const LINK_PAGES: readonly RegExp[] = [
  /^\/staff\/(onboard|offer|welcome)\/?$/, /^\/sign\/?$/, /^\/guardian-sign\/?$/, /^\/(admin|agency)\/text-invite\/?$/,
  /^\/agency\/(accept-invite|application-invite)\/?$/,
];

/** True when this address is a link page opened with its token. */
export function isLinkOpen(pathname: string, hash: string): boolean {
  return Boolean(new URLSearchParams(hash.replace(/^#/, "")).get("t")) && LINK_PAGES.some((page) => page.test(pathname));
}

/** Signs this browser out when a link page is opened with its token; never waits more than 5 seconds. */
export async function signOutForLink(): Promise<void> {
  if (typeof window === "undefined" || !isLinkOpen(window.location.pathname, window.location.hash)) return;
  const { supabase } = await import("@/pages/admin/lib/supabase");
  const work = (async () => {
    const { data } = await supabase.auth.getSession();
    if (data.session) await supabase.auth.signOut({ scope: "local" });
  })();
  await Promise.race([work, new Promise((resolve) => window.setTimeout(resolve, 5000))]);
}
