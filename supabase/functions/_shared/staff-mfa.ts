/**
 * MFA (owner 2026-12-22, PRISMS-SECURITY part 2): once two-step sign-in is required for SLIT staff, a staff session without the
 * authenticator code (AAL1) is refused. The database enforces it for every call made with the caller's token (public.staff_mfa_uid in
 * every staff check); a function that authorizes staff with the service role asks here first. The answer comes from the database
 * (public.staff_mfa_needed) with the caller's own token, so the setting and the staff list are read in one place.
 */
// rule-policy: security staff-mfa 2026-12-22 owner (MFA): staff need the authenticator code once required; fixed rule, the roll-out is the setting security.staff_mfa.
export const MFA_REQUIRED_MESSAGE = "Two-step sign-in is required. Enter the code from your authenticator app, then try again.";

function tokenClaims(token: string): Record<string, unknown> | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4))) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** True when this caller is a staff login that must give the authenticator code first. A session with the code (aal2) is never asked. */
export async function staffMfaNeeded(supabaseUrl: string, anonKey: string, authorization: string | null | undefined): Promise<boolean> {
  const header = authorization ?? "";
  if (!header.startsWith("Bearer ")) return false;
  const claims = tokenClaims(header.slice(7));
  if (!claims || claims.role !== "authenticated" || claims.aal === "aal2") return false;
  const response = await fetch(`${supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/staff_mfa_needed`, {
    method: "POST", headers: { apikey: anonKey, Authorization: header, "Content-Type": "application/json" }, body: "{}",
  });
  if (!response.ok) return true;  // the check could not be made: refuse rather than let a staff session through
  return (await response.json()) === true;
}
