// CHANGE-PASSWORD (owner 2026-12-24): the browser's side of account-password. A password goes only to that function, never into the address, storage or a log.
// rule-policy: security change-password 2026-12-24 owner (CHANGE-PASSWORD): the function and the database decide who may change a password; no configurable value here.
import { supabase } from "@/pages/admin/lib/supabase";
import { passwordRecoveryUrl, siteOriginOf } from "@/lib/siteUrl";

export interface PasswordStatus { email: string; name: string; switched: boolean; inactive: boolean; hasPassword: boolean; mfa: boolean; codeFresh: boolean }
export interface PasswordAnswer { ok: boolean; code?: string; error?: string; email?: string; host?: string }

export async function passwordStatus(): Promise<PasswordStatus | null> {
  const { data, error } = await supabase.rpc("account_password_mine");
  return error || !data ? null : data as PasswordStatus;
}

async function call(body: Record<string, unknown>): Promise<PasswordAnswer> {
  const { data, error } = await supabase.functions.invoke("account-password", { body });
  if (!error) return { ...(data as PasswordAnswer | null), ok: true };
  const response = (error as { context?: unknown }).context;
  if (response instanceof Response) {
    const said = await response.json().catch(() => null) as { error?: string; code?: string; message?: string } | null;
    if (response.status === 401) return { ok: false, code: "session_expired", error: "Your session has expired. Sign in again." };
    if (said?.error) return { ok: false, code: said.code, error: said.error };
  }
  return { ok: false, code: "failed", error: "We could not reach the server. Check your connection and try again." };
}

export const changePassword = (current: string, password: string) => call({ action: "change", current, password });
/** A page opened from an emailed link, or a person told to choose a new password: no current password is asked. */
export const saveNewPassword = (password: string) => call({ action: "set", password });
/** The link goes to the login's own email; the server reads the address itself. */
export const emailMyResetLink = () => call({ action: "reset", redirectTo: passwordRecoveryUrl() });

/** MULTI-TENANT: opens another organisation the person belongs to, at its own address, with a one-time sign-in. The saved drafts of this page are kept. */
export interface Organisation { id: string; name: string; host: string; here: boolean; logo: string }
export async function myOrganisations(): Promise<Organisation[]> {
  const { data, error } = await supabase.rpc("my_organisations");
  return error || !Array.isArray(data) ? [] : data as Organisation[];
}
export async function openOrganisation(id: string): Promise<string | null> {
  const answer = await call({ action: "switch", organisation: id });
  if (!answer.ok || !answer.host || !answer.code) return answer.error ?? "The other organisation could not be opened. Try again.";
  window.location.assign(`${siteOriginOf(answer.host)}/login#open=${encodeURIComponent(answer.code)}`);
  return null;
}

/** True when this device was signed out elsewhere, e.g. by a password change on another device. */
export async function signedOutElsewhere(): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) return false;
  const { error } = await supabase.auth.getUser();
  return !!error && (error.name === "AuthSessionMissingError" || error.code === "session_not_found");
}
