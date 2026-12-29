import { supabase } from "@/pages/admin/lib/supabase";
import type { UsiNameMatch } from "@/lib/usiCheck";

/** The application's USI check, from public.usi_state (who may do what, the last result, consent). */
export interface UsiState {
  role: "staff" | "student" | "agent" | "viewer";
  canVerify: boolean; canLocate: boolean; canCreate: boolean; canConsent: boolean;
  usi: string | null;
  status: "valid" | "mismatch" | "not_found" | "deactivated" | "stale" | null;
  usiStatus: string | null;
  matches: { firstName: Match; familyName: Match; singleName: Match; dateOfBirth: Match };
  /** USI-MISMATCH-DETAIL: the exact values the last check sent (null for a check from before 2026-12-08). */
  sent: UsiSent | null;
  verifiedAt: string | null; environment: "test" | "production" | null; verifiedByName: string | null; verifiedByRole: string | null;
  detailsChanged: boolean;
  locateResult: string | null; locatedAt: string | null;
  /** USI-WIZARD-LOCATE: a found USI waiting for "Yes, use this USI" (masked for an agent). */
  locatedUsi: string | null; locatedMasked: boolean; createdAt: string | null; createDocumentType: string | null;
  consentAt: string | null; consentByName: string | null; consentRole: string | null; createRequestedAt: string | null;
  /** USI-CONSENT-DEFAULT: the permission was unticked on purpose (the wizard then leaves it unticked). */
  consentWithdrawnAt?: string | null; consentWithdrawnByName?: string | null;
  lastError: string | null; lastErrorAt: string | null;
  reverifyPending: boolean; reverifyStopped: boolean; reverifyLastError: string | null;
  /** USI-REGISTRY-NAME: the name as on the student's USI account (Verify and Find use it instead of the application's name). */
  usiName?: UsiName | null;
  /** USI-REGISTRY-NAME: the name the USI Registry gave with the USI found (Find, Exact), when its message parsed cleanly. */
  registryName?: UsiRegistryName | null;
  /** The Registry's message as received (shown when its name could not be read). */
  registryMessage?: string | null; registryAt?: string | null;
  /** USI-NAME-RETRY: every Verify attempt of the last check, and the name change a retry matched with (applied or not). */
  attempts?: UsiAttempt[] | null;
  nameMatch?: UsiNameMatch | null;
  /** Who may update the name to the matched one here (drafts: the student / agent; staff: Admin / RTO Manager). */
  canApplyName?: boolean;
}
export interface UsiAttempt { pattern: "registry" | "as_entered" | "first_word" | "swapped" | "family_variant"; sent: UsiSent; matches?: UsiState["matches"]; usiStatus?: string }
export interface UsiRegistryName { firstName?: string; familyName?: string; singleName?: string }
export interface UsiName extends UsiRegistryName { source: "typed" | "registry"; byName?: string; at?: string }
export type Match = "Match" | "NoMatch" | null;
/** What VerifyUSI was sent: first + family name, or a single name, and the date of birth (YYYY-MM-DD). The Registry returns only
 *  Match / NoMatch per field, never its own values. */
export interface UsiSent { firstName?: string; familyName?: string; singleName?: string; dateOfBirth?: string }

export interface UsiVerifyReply { outcome: "valid" | "mismatch" | "not_found" | "deactivated"; usi: string; usiStatus: string; matches: UsiState["matches"]; sent?: UsiSent; environment: string;
  /** USI-NAME-RETRY: every attempt; the name change kept when a retry matched (the screens then update the name). */
  attempts?: UsiAttempt[]; nameMatch?: UsiNameMatch | null }
export interface UsiLocateReply {
  /** USI-TOKEN-REGION: not_found (no_match) / mismatch (contact_mismatch, partial); null otherwise. */
  code?: "not_found" | "mismatch" | null;
  outcome: string; usi: string | null; message: string | null; errors: { code: string; message: string }[]; verified: UsiVerifyReply | null; environment: string;
  /** USI-WIZARD-LOCATE: the found USI waits for usi_locate_confirm; masked: shown to an agent as the last four characters. */
  pending?: boolean; masked?: boolean;
  /** USI-REGISTRY-NAME: the name in the Registry's message for the USI found (null: not readable, `message` holds it). */
  registryName?: UsiRegistryName | null;
  /** Which optional details the search had (no values). */
  searched?: { middleName: boolean; townOfBirth: boolean; email: boolean; mobile: boolean };
}
export interface UsiCreateReply { outcome: "created" | "failure"; usi: string | null; identityDocumentVerified: string | null; errors: { code: string; message: string }[]; verified: UsiVerifyReply | null; documentType?: string; environment: string }

/** A refusal or failure from usi-service, with its body (code, problems, missing details). */
export class UsiCallError extends Error {
  code: string;
  body: Record<string, unknown>;
  /** The HTTP status (0: no answer). */
  status: number;
  // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
  constructor(message: string, code: string, body: Record<string, unknown>, status = 0) { super(message); this.code = code; this.body = body; this.status = status; }
}

/** USI-TOKEN-REGION (owner 2026-12-21): the failure kinds usi-service answers. ato_unavailable: the ATO / USI Registry is down or in
 *  maintenance; credential_error: Skyline's own connection needs attention (never told as ATO maintenance). */
export const USI_CONNECTION_CODES = ["ato_unavailable", "credential_error"] as const;
export const isUsiConnectionError = (e: unknown) => e instanceof UsiCallError && (USI_CONNECTION_CODES as readonly string[]).includes(e.code);
/** A refusal (who may run it, consent, signed out): the screens stop running checks by themselves after one. */
// rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
export const isUsiRefusal = (e: unknown) => e instanceof UsiCallError && (e.status === 401 || e.status === 403);

// USI-TOKEN-REGION (owner 2026-12-21): the ATO answers the USI sign-in only from Australia (calls served in us-east-1 got an HTTP 403
// page: the 502s of 16 / 18 / 21 Dec), so usi-service always runs in Sydney, as tga-course-import (forceFunctionRegion in the address;
// the x-region header is refused by its CORS rules). An expired sign-in gets a 401: the session is refreshed and the call made once more.
// rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI checks always run in Sydney, an expired sign-in is renewed once; no configurable value.
const USI_FUNCTION = "usi-service?forceFunctionRegion=ap-southeast-2";

async function call<T>(body: Record<string, unknown>): Promise<T> {
  await supabase.auth.getSession(); // refreshes a token that has expired
  let { data, error } = await supabase.functions.invoke(USI_FUNCTION, { body });
  // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
  if ((error as { context?: unknown } | null)?.context instanceof Response && ((error as { context: Response }).context.status === 401)) {
    const { error: refreshError } = await supabase.auth.refreshSession();
    if (!refreshError) ({ data, error } = await supabase.functions.invoke(USI_FUNCTION, { body }));
  }
  if (error) {
    let parsed: Record<string, unknown> = {};
    const context = (error as { context?: unknown }).context;
    if (context instanceof Response) { try { parsed = (await context.clone().json()) as Record<string, unknown>; } catch { /* no JSON body */ } }
    // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
    const status = context instanceof Response ? context.status : 0;
    // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
    const fallback = status === 401 ? "Your sign-in has ended. Sign in again, then try again." : "We couldn't reach the USI Registry from our side. Enter the USI by hand or try again shortly.";
    // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
    throw new UsiCallError(String(parsed.error ?? (status ? fallback : error.message) ?? fallback), String(parsed.code ?? (status === 401 ? "signed_out" : "")), parsed, status);
  }
  return data as T;
}

export async function usiState(applicationId: string): Promise<UsiState> {
  const { data, error } = await supabase.rpc("usi_state", { p_application: applicationId });
  if (error) throw new Error(error.message || "The USI details could not be loaded.");
  return data as UsiState;
}
export async function usiConsent(applicationId: string, given: boolean, requestCreate = false, byDefault = false): Promise<UsiState> {
  const { data, error } = await supabase.rpc("usi_consent_set", { p_application: applicationId, p_given: given, p_request_create: requestCreate, ...(byDefault ? { p_default: true } : {}) });
  if (error) throw new Error(error.message || "The permission could not be saved.");
  return data as UsiState;
}
/** USI-REGISTRY-NAME: save the name as on the USI account (first + family, or single; all empty clears it). "registry" = the Registry's
 *  name for the USI found, unchanged. The application's own (passport) name is never changed. */
export async function usiNameSet(applicationId: string, name: UsiRegistryName, source: "typed" | "registry" = "typed"): Promise<UsiState> {
  const { data, error } = await supabase.rpc("usi_name_set", { p_application: applicationId, p_first: name.firstName ?? null, p_family: name.familyName ?? null, p_single: name.singleName ?? null, p_source: source });
  if (error) throw new Error(error.message || "The name could not be saved.");
  return data as UsiState;
}
/** USI-NAME-RETRY: update the application's name to the one the USI matched with (undo: put it back); audit-logged. Drafts directly,
 *  submitted / enrolled applications through "Correct student name" (Admin / RTO Manager). */
export async function usiNameMatchApply(applicationId: string, undo = false): Promise<UsiState> {
  const { data, error } = await supabase.rpc("usi_name_match_apply", { p_application: applicationId, p_undo: undo });
  if (error) throw new Error(error.message || "The name could not be updated.");
  return data as UsiState;
}
/** fresh: sign in to the ATO afresh first (Verify / Search again after a failure). */
export const usiVerify = (applicationId: string, usi: string, fresh = false) => call<UsiVerifyReply>({ action: "verify", applicationId, usi, ...(fresh ? { fresh: true } : {}) });
export interface UsiBulkResult { applicationId: string; outcome?: UsiVerifyReply["outcome"]; usi?: string; error?: string; code?: string }
/** Admin / RTO Manager only (the server refuses everyone else, and everyone in Switch view; a single check in Switch view works as for the student or agent viewed, with the admin's name kept: USI-SWITCH-VIEW, 2026-12-11); up to 25 applications, each with the USI already on it. */
export const usiBulkVerify = (applicationIds: string[]) => call<{ results: UsiBulkResult[]; stopped: boolean }>({ action: "bulk_verify", applicationIds });
export interface UsiBulkCandidate { application_id: string; reference: string; student_name: string; usi: string; usi_result: string | null; checked_at: string | null; is_test: boolean }
/** True for an Admin or RTO Manager outside Switch view (public.usi_staff_can_use). */
export async function usiStaffCanUse(): Promise<boolean> {
  const { data, error } = await supabase.rpc("usi_staff_can_use");
  return !error && data === true;
}
/** Submitted applications whose USI is not verified valid (Admin / RTO Manager only). */
// rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no value of its own.
export async function usiBulkCandidates(limit = 25): Promise<UsiBulkCandidate[]> {
  // rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no value of its own.
  const { data, error } = await supabase.rpc("usi_bulk_candidates", { p_limit: limit });
  if (error) throw new Error(error.message || "The list could not be loaded.");
  return (data ?? []) as UsiBulkCandidate[];
}
/** confirm: the found USI waits for "Is this yours?" (always so for a student or agent; the wizard asks it of staff too). */
export const usiLocate = (applicationId: string, confirm = false, fresh = false) =>
  call<UsiLocateReply>({ action: "locate", applicationId, ...(confirm ? { confirm: true } : {}), ...(fresh ? { fresh: true } : {}) });
/** "Yes, use this USI" / "No, it's not mine" for the USI Locate found (USI-WIZARD-LOCATE); Yes returns the USI for the field. */
export async function usiLocateConfirm(applicationId: string, accept: boolean): Promise<string | null> {
  const { data, error } = await supabase.rpc("usi_locate_confirm", { p_application: applicationId, p_accept: accept });
  if (error) throw new Error(error.message || "That could not be saved.");
  return ((data ?? {}) as { usi?: string | null }).usi ?? null;
}
/** Staff only. The document values are sent once and never stored (only the type is kept). */
export const usiCreate = (applicationId: string, document: { type: string; values: Record<string, string> }, overrides: { townCityOfBirth?: string; countryOfBirthCode?: string } = {}) =>
  call<UsiCreateReply>({ action: "create", applicationId, document, overrides });
/** usi-service status for this application (USI-PROD): test mode, and whether Verify / Find / Create may reach the Registry. */
export interface UsiServiceStatus {
  environment: "test" | "production" | null; configured: boolean; testMode: boolean; isTest: boolean | null;
  canUseRegistry: boolean; canCreate: boolean; reason: string | null;
  /** USI-WIZARD-LOCATE: the Registry this application uses (test = 3PT), and the refusal code (test_unavailable: manual entry only). */
  registryEnvironment?: "test" | "production" | null; reasonCode?: string | null;
}
// rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no value of its own.
export const usiServiceStatus = (applicationId: string) => call<UsiServiceStatus>({ action: "status", applicationId });
export const usiCountries = () => call<{ countries: { code: string; name: string }[] }>({ action: "countries" }).then((r) => r.countries);
