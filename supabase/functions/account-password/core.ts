/**
 * CHANGE-PASSWORD (owner 2026-12-24): the decisions of account-password, without a database or network, so they are tested offline
 * (scripts/test-portal-application-access.ts). The same password rules as src/lib/passwords.ts.
 */
export interface PasswordState { email: string; name: string; switched: boolean; inactive: boolean; hasPassword: boolean; mfa: boolean; codeFresh: boolean; mayset: boolean; wrong: number; asked: number }
export interface Refusal { status: number; code: string; error: string }

export const MAX_WRONG = 5;
export const MESSAGES = {
  switched: "Only the person can change their own password.",
  inactive: "This login is inactive, so its password cannot be changed. Contact Skyline.",
  expired: "Your session has expired. Sign in again.",
  wrong: "Your current password is not right.",
  same: "The new password is the same as the old one. Choose a different one.",
  tooMany: "Too many tries. Wait 15 minutes, or ask for a reset link.",
  code: "Enter the code from your authenticator app first.",
  noPassword: "You have no password yet. Ask for a reset link to choose one.",
  link: "Open the link from your email again, or type your current password in My profile.",
  failed: "The password could not be changed. Try again.",
  asked: "A link was just sent. Wait a minute before asking again.",
} as const;
const no = (status: number, code: string, error: string): Refusal => ({ status, code, error });

export function newPasswordRefusal(password: unknown, min: number): Refusal | null {
  const p = typeof password === "string" ? password : "";
  if (p.length < min) return no(400, "too_short", `Please choose a password of at least ${min} characters.`);
  if (p.length > 72) return no(400, "too_long", "Please choose a password of at most 72 characters.");
  if (/skyline|slit/i.test(p)) return no(400, "org_name", "Please avoid using the organisation name in your password.");
  return null;
}

/** Why this session may not do it; null when it may. "change" is the form in My profile, "set" a page opened from an emailed link, "reset" the link itself. */
// rule-policy: security change-password 2026-12-24 owner (CHANGE-PASSWORD): only the person, active logins only, the code first, five tries; fixed rules, no configurable value.
export function sessionRefusal(state: PasswordState | null, action: "change" | "set" | "reset" | "switch"): Refusal | null {
  if (!state) return no(401, "session_expired", MESSAGES.expired);
  if (state.switched) return no(403, "switch_view", MESSAGES.switched);
  if (state.inactive) return no(403, "inactive", MESSAGES.inactive);
  if (action === "switch") return null;
  if (action === "reset") return state.asked > 0 ? no(429, "too_many", MESSAGES.asked) : null;
  if (state.mfa && !state.codeFresh) return no(403, "mfa_required", MESSAGES.code);
  if (action === "set") return state.mayset ? null : no(403, "link_needed", MESSAGES.link);
  if (!state.hasPassword) return no(400, "no_password", MESSAGES.noPassword);
  return state.wrong >= MAX_WRONG ? no(429, "too_many", MESSAGES.tooMany) : null;
}

/** What the sign-in service answered to the current password: right, wrong, or it could not be checked. */
export function currentPasswordRefusal(status: number, code: string): Refusal | null {
  if (status === 200) return null;
  if (status === 429) return no(429, "too_many", MESSAGES.tooMany);
  if (code === "invalid_credentials" || status === 400) return no(400, "wrong_password", MESSAGES.wrong);
  return no(502, "failed", MESSAGES.failed);
}

export function saveRefusal(status: number, code: string, message: string): Refusal | null {
  if (status === 200) return null;
  if (code === "same_password") return no(400, "same_password", MESSAGES.same);
  if (code === "weak_password") return no(400, "weak_password", message || "That password is too weak. Choose another one.");
  if (code === "insufficient_aal") return no(403, "mfa_required", MESSAGES.code);
  if (code === "session_not_found" || code === "bad_jwt" || status === 401) return no(401, "session_expired", MESSAGES.expired);
  if (status === 429) return no(429, "too_many", MESSAGES.tooMany);
  return no(502, "failed", MESSAGES.failed);
}

/** "Your password was changed": it says when and what to do, and holds no password. */
export function changedEmail(name: string, at: Date, timeZone: string, site: string | null) {
  const when = at.toLocaleString("en-AU", { timeZone, day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" });
  return {
    subject: "Your password was changed",
    heading: "Your password was changed",
    paragraphs: [`Hello ${name.trim() || "there"},`, `The password of your ${rtoShort()} login was changed on ${when}. Your other devices were signed out.`, "If this was you, there is nothing to do."],
    ...(site ? { button: { label: "It was not me: reset my password", url: `${site}/forgot-password` } } : {}),
    note: "If it was not you, reset your password straight away and tell Skyline Institute of Technology. We never ask for your password by email.",
  };
}
import { rtoShort } from "../_shared/per-rto.ts";
