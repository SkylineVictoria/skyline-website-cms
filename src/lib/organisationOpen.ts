/** MULTI-TENANT: this address was opened from the organisation switcher (/login#open=<one-time code>). The code signs the same person in here; whoever was signed in here before is signed out first. */
export async function openedFromSwitcher(): Promise<void> {
  if (typeof window === "undefined" || window.location.pathname.replace(/\/$/, "") !== "/login") return;
  const code = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("open");
  if (!code) return;
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  const { supabase } = await import("@/pages/admin/lib/supabase");
  const { data } = await supabase.auth.getSession();
  if (data.session) await supabase.auth.signOut({ scope: "local" });
  await supabase.auth.verifyOtp({ token_hash: code, type: "magiclink" });
}
