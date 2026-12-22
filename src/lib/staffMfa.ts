import { supabase } from "@/pages/admin/lib/supabase";

/**
 * MFA (owner 2026-12-22, PRISMS-SECURITY part 2): two-step sign-in (authenticator app, Supabase TOTP / AAL2) for SLIT staff.
 * The database decides (public.staff_mfa_status) and enforces it; the screens only ask for the code or remind.
 * mode: "off" (not asked), "setup" (staff reminded to set it up), "required" (no staff work without the code).
 */
export interface StaffMfaStatus {
  staff: boolean;
  // rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
  mode: "off" | "setup" | "required";
  portalOptional: boolean;
  aal: string;
  enrolled: boolean;
  /** A staff login without the code while it is required: nothing works until the code is given. */
  needed: boolean;
  /** Set-up period and this staff login has no authenticator yet. */
  remind: boolean;
}

export async function staffMfaStatus(): Promise<StaffMfaStatus | null> {
  // rule-policy: security staff-mfa 2026-12-22 owner (MFA): two-step sign-in for staff; stage = setting security.staff_mfa, rules in fixedRules (MFA)
  const { data, error } = await supabase.rpc("staff_mfa_status");
  if (error || !data) return null;
  return data as StaffMfaStatus;
}

/** A portal user (agency user or student) who set up an authenticator but has not given the code in this session. */
export async function portalMfaCodeDue(): Promise<boolean> {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error || !data) return false;
  return data.currentLevel === "aal1" && data.nextLevel === "aal2";
}
