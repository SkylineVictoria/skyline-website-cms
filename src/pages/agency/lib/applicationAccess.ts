
/**
 * UI affordance only. The database is the authority and enforces the same
 * agency/assignment restrictions through RLS. Never infer this from progress,
 * submission dates, extraction state, or the current user's display role.
 */
import { brandText } from "../../../lib/brandText";
export type PortalAccessState = "org_admin" | "active" | "agency_suspended" | "agency_onboarding" | "agreement_expired" | "user_suspended" | "invite_expired" | "invite_link_required" | "no_access" | "pending_review" | "registration_declined";

/** Landing page per database-resolved role. Navigation convenience only; RLS and the edge function decide access. */
export function portalLanding(role: "slit_admin" | "agency_admin" | "agent" | "agency_accountant" | "student" | null): string {
  // ACM-004 (client 2026-12-10): the agency accountant works only in Commissions
  if (role === "agency_accountant") return "/agency/commissions";
  // STUDENTS-APPLICATIONS-HOME (owner 2026-12-18: "default should be this not workspace"): agents land on Students & Applications.
  return role === "slit_admin" ? "/agency/dashboard" : "/agency/applications";
}

/** Only organization and agency administrators see user management. The server enforces the same rule. */
export function canManagePortalUsers(role: "slit_admin" | "agency_admin" | "agent" | "agency_accountant" | "student" | null): boolean {
  return role === "slit_admin" || role === "agency_admin";
}

/** Clear explanation for a signed-in account that has no usable portal role. */
export function portalAccessMessage(state: PortalAccessState | string | null): string {
  switch (state) {
    case "agency_suspended": return brandText("Your agency is currently suspended. Contact SLIT Administration.");
    case "agency_onboarding": return brandText("Your agency's onboarding with Skyline is not complete yet. The portal opens once the agent agreement is signed.");
    case "agreement_expired": return brandText("Your agency's agent agreement with Skyline has expired. Contact SLIT Administration to renew it; students and applications already lodged are kept.");
    case "user_suspended": return brandText("Your account has been deactivated. Contact your agency administrator or SLIT Administration.");
    case "invite_expired": return "Your invitation has expired. Ask the person who invited you to resend it.";
    case "invite_link_required": return "Your portal access is not active yet. Open the invitation email we sent you and click Activate access, then sign in again. Ask for it to be resent if you can't find it.";
    case "pending_review": return brandText("Thanks for registering. SLIT is reviewing your consultant account and will email you once it is approved.");
    case "registration_declined": return brandText("Your consultant registration was not approved. Contact SLIT Administration if you think this is a mistake.");
    default: return brandText("This account is not linked to an agency. Ask your agency administrator or SLIT Administration to invite you.");
  }
}
