// usi-service: USI Verify, Locate and Create for the application form (USI-SERVICE, 2026-11-23, owner). USI Web Services v5 through
// MAS-ST (WS-Trust) with Skyline's M2M credential; the protocol is _shared/usi/soap.ts (a port of docs/usi/usi-test.js).
// Callers (JWT verified by the gateway, config.toml verify_jwt = true):
//   a signed-in person, body { action: 'verify', applicationId, usi } | { action: 'locate', applicationId, confirm? } (USI-WIZARD-LOCATE 2026-12-08:
//     the student or agent on their own application, or staff with confirm: true, get a found USI as pending: it waits for usi_locate_confirm,
//     masked for an agent; TEST applications use 3PT through EF_USI_TEST_* while production is configured, else test_unavailable)
//     | { action: 'create', applicationId, document: { type, values }, overrides?: { townCityOfBirth?, countryOfBirthCode? } } | { action: 'countries' }
//   who may run what, consent and the limits are decided by public.usi_access with the caller's own JWT; the student's details come
//   from the application, never from the request. Results go through public.usi_record (service role), which also writes the audit.
//   Verify (USI-NAME-RETRY 2026-12-08): a name NoMatch with the date of birth matching is retried, at most 3 times, with the student's own
//   name parts (_shared/usi/retry.ts); every attempt is recorded with the check, and a Match with a changed name comes back as nameMatch
//   (the screens then update the name through public.usi_name_match_apply).
//     | { action: 'status', applicationId? } (environment, configured, and whether this application may use the Registry; no secrets)
//   Test mode (USI-PROD, 2026-11-23, owner): outside the production environment the Registry is used only for TEST applications
//   (enrollment_applications.is_test), so a test-registry USI never reaches a real student; in production a TEST application cannot Create.
//   the service role (pg_net from usi_reverify_dispatch, or an operator): { action: 'reverify' } (automatic re-checks, same test-mode rule),
//     { action: 'status' } (configuration, no secrets), { action: 'selftest' } (the kit's 3PT cases; refused outside the test environment),
//     { action: 'smoke', usi, firstName, familyName | singleName, dateOfBirth, consent: true } (production only: status, GetCountries and
//     one Verify of a USI whose holder agreed; nothing created, nothing written to the database; refused in the test environment).
// Secrets: EF_USI_ENVIRONMENT (test | production), EF_USI_KEYSTORE_XML (the keystore XML, or base64 of it), EF_USI_CREDENTIAL_ID,
// EF_USI_CREDENTIAL_PASSWORD, EF_USI_ORG_CODE, EF_USI_STS_URL, EF_USI_SERVICE_URL. A test configuration can only reach the 3PT hosts and
// a production one only the production hosts (checkUsiConfig).
// Never logged or returned: the keystore, the password, the MAS-ST token or proof key, identity document numbers. The token is kept in
// memory only (per worker) until two minutes before it expires.
// USI-TOKEN-REGION (owner 2026-12-21): the 502s of 16 / 18 / 21 Dec were HTTP 403 pages from the ATO sign-in (MAS-ST) for calls served in
// us-east-1; the browser now always calls this function in Sydney (src/lib/usi.ts). verify / locate take fresh: true ("Search again":
// a new ATO sign-in). A failure answers code ato_unavailable (503: the ATO is down / in maintenance) or credential_error (502: Skyline's
// connection, "USI connection needs attention" for staff), and is recorded with that outcome; results answer not_found / mismatch.
import { forTenant } from "../_shared/tenant.ts";
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { isServiceCaller } from '../_shared/service-role.ts';
import { createBodyWithoutDocument, faultText, redactUsiXml, UsiClient, UsiError, type Country, type UsiAttemptLog, type UsiConfig, type UsiCreate, type UsiFailureKind, type VerifyResult } from '../_shared/usi/soap.ts';
import { livesInAustralia, usiAustralianMobile, usiCountryCode, usiCreateMobile, usiDate, usiEmail, usiGender, usiInternationalAddress, usiNames,
  usiNationalAddress, usiTownOfBirth, usiVerifyInput, usiVerifySent, usiAllSentMatch, usiRegistryName, type Values } from '../_shared/usi/person.ts';
import { usiOwnName, usiVerifyWithRetries } from '../_shared/usi/retry.ts';
import { usiDocument, usiDocumentProblems, usiDocumentXml } from '../_shared/validation/usi-documents.ts';
import { normalizeUsi, validateUsi } from '../_shared/validation/identifiers.ts';
import { perRto, rtoEnv } from "../_shared/per-rto.ts";

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-tenant-domain', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const env = (n: string) => (rtoEnv(n) ?? '').trim();

/* ------------------------------------------------------------------ configuration and the shared connection */
function config(): UsiConfig {
  return {
    environment: env('EF_USI_ENVIRONMENT') === 'production' ? 'production' : env('EF_USI_ENVIRONMENT') === 'test' ? 'test' : ('' as 'test'),
    keystoreXml: rtoEnv("EF_USI_KEYSTORE_XML") ?? '', credentialId: env('EF_USI_CREDENTIAL_ID'), password: rtoEnv("EF_USI_CREDENTIAL_PASSWORD") ?? '',
    orgCode: env('EF_USI_ORG_CODE'), stsUrl: env('EF_USI_STS_URL'), usiUrl: env('EF_USI_SERVICE_URL'),
  };
}
/** USI-WIZARD-LOCATE (owner 2026-12-08): the 3PT test environment for TEST applications while the main configuration is production.
 *  EF_USI_TEST_KEYSTORE_XML, EF_USI_TEST_CREDENTIAL_ID, EF_USI_TEST_CREDENTIAL_PASSWORD, EF_USI_TEST_ORG_CODE, EF_USI_TEST_STS_URL,
 *  EF_USI_TEST_SERVICE_URL (3PT hosts only, checkUsiConfig). Unset: TEST applications get "USI search isn't available for test applications". */
function testConfig(): UsiConfig {
  return {
    environment: 'test', keystoreXml: rtoEnv("EF_USI_TEST_KEYSTORE_XML") ?? '', credentialId: env('EF_USI_TEST_CREDENTIAL_ID'),
    password: rtoEnv("EF_USI_TEST_CREDENTIAL_PASSWORD") ?? '', orgCode: env('EF_USI_TEST_ORG_CODE'), stsUrl: env('EF_USI_TEST_STS_URL'), usiUrl: env('EF_USI_TEST_SERVICE_URL'),
  };
}
const sharedKept = perRto<UsiClient | null>(() => null);
const sharedTestKept = perRto<UsiClient | null>(() => null);
let tokenFetches = 0;
const counting: typeof fetch = (input, init) => { if (String(input).includes('softwareauthorisations')) tokenFetches++; return fetch(input, init); };
/** The Supabase region this call runs in (the ATO answers Australian callers; see src/lib/usi.ts). */
const region = () => env('SB_REGION') || env('DENO_REGION') || null;
// USI-TOKEN-REGION (owner 2026-12-21): every failed attempt is logged with the step (sts = ATO sign-in, usi = the USI service), HTTP status,
// SOAP fault code / text, the first words of a non-SOAP page (digits removed), time taken and region. Never the token, key or a request.
const logAttempt = (x: UsiAttemptLog) => console.error('usi attempt failed', JSON.stringify({ ...x, region: region() }));
function usi(): UsiClient { sharedKept.value ??= new UsiClient(config(), counting, undefined, logAttempt); return sharedKept.value; }
function testConfigured(): boolean {
  if (!env('EF_USI_TEST_CREDENTIAL_ID')) return false;
  try { new UsiClient(testConfig()); return true; } catch { return false; }
}
function usiTest(): UsiClient { sharedTestKept.value ??= new UsiClient(testConfig(), counting, undefined, logAttempt); return sharedTestKept.value; }

let countryCache: { at: number; list: Country[] } | null = null;
async function countries(client: UsiClient): Promise<Country[]> {
  if (countryCache && Date.now() - countryCache.at < 24 * 3600_000) return countryCache.list;
  const list = await client.countries();
  countryCache = { at: Date.now(), list };
  return list;
}

/* ------------------------------------------------------------------ results */
type Outcome = 'valid' | 'mismatch' | 'not_found' | 'deactivated';
// USI-REGISTRY-NAME (owner 2026-12-08): valid only when every field sent came back Match.
function verifyOutcome(r: VerifyResult, sent?: Record<string, unknown>): Outcome {
  if (r.usiStatus === 'Invalid') return 'not_found';
  if (r.usiStatus === 'Deactivated') return 'deactivated';
  return usiAllSentMatch({ firstName: r.firstName, familyName: r.familyName, singleName: r.singleName, dateOfBirth: r.dateOfBirth }, sent) ? 'valid' : 'mismatch';
}
const LOCATE: Record<string, string> = { Exact: 'exact', MultipleExact: 'multiple', NoMatch: 'no_match', SingleNoContactMatch: 'contact_mismatch', MultipleNoContactMatch: 'contact_mismatch', NoIdenticalStrongPartial: 'partial' };
/** USI-TOKEN-REGION: ato_unavailable (the ATO / Registry is down or in maintenance) or credential_error (Skyline's own connection). */
const failureKind = (e: unknown): UsiFailureKind | null => e instanceof UsiError ? e.kind ?? null : null;
/** The detail kept with the check: the Registry's code, the SOAP subcode, or the step and HTTP status (e.g. sts_http_403). */
const errorCode = (e: unknown) => !(e instanceof UsiError) ? 'internal'
  // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
  : (e.fault?.detailCode || e.fault?.subcode || (e.httpStatus ? `${e.step ?? e.stage}_http_${e.httpStatus}` : e.step ? `${e.step}_${e.stage}` : e.stage)).slice(0, 40);
const errorText = (e: unknown) => e instanceof UsiError ? (faultText(e.fault) || e.message) : 'The USI service could not be reached.';
/**
 * USI-TOKEN-REGION (owner 2026-12-21): the message for the person who ran the check. Only a real ATO outage says "often ATO maintenance";
 * Skyline's own connection problem says "USI connection needs attention" to staff and, to a student or consultant, that we could not
 * reach the Registry from our side (never that the ATO is in maintenance).
 */
// rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): ATO unavailable and USI connection needs attention are told apart; wording only, no configurable value.
const friendly = (e: unknown, role: string = 'staff') => {
  const kind = failureKind(e), staff = role === 'staff' || role === 'automatic';
  if (e instanceof UsiError && e.fault?.detailCode === '2006') return 'The identity document check (DVS) is unavailable right now. Nothing was created; try again later.';
  if (kind === 'credential_error') {
    if (!staff) return 'We couldn\'t reach the USI Registry from our side. Enter the USI by hand or try again shortly.';
    // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
    return e instanceof UsiError && e.stage === 'config'
      ? 'USI connection needs attention: the USI service is not set up correctly (not ATO maintenance). An Admin needs to check the USI connection; enter the USI by hand meanwhile.'
      : 'USI connection needs attention: the ATO refused Skyline\'s sign-in to the USI Registry (not ATO maintenance). An Admin needs to check the USI connection; enter the USI by hand meanwhile.';
  }
  // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
  if (kind === 'ato_unavailable') return 'The USI Registry is not answering right now (often ATO maintenance). Enter the USI by hand, or search again in a few minutes.';
  // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
  if (e instanceof UsiError && e.stage === 'fault' && e.fault?.detailMessage) return `The USI Registry refused the request: ${e.fault.detailMessage}`;
  return 'The USI check could not be finished. Try again shortly, or enter the USI by hand.';
};
/** The answer and the record for a failed call: the outcome is the kind (so the limits can leave it out), else error. */
function failed(e: unknown, op: string, role: string) {
  const kind = failureKind(e);
  // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
  console.error(`${op} failed`, JSON.stringify({ op, kind, code: errorCode(e), stage: e instanceof UsiError ? e.stage : 'internal', step: e instanceof UsiError ? e.step ?? null : null,
    httpStatus: e instanceof UsiError ? e.httpStatus ?? null : null, attempts: e instanceof UsiError ? e.attempts ?? null : null, region: region() }));
  return {
    // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
    status: kind === 'ato_unavailable' ? 503 : 502,
    // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
    body: { error: friendly(e, role), code: kind ?? (e instanceof UsiError && e.stage === 'fault' ? 'registry_error' : 'usi_unavailable') },
    record: { outcome: kind ?? 'error', errorCode: errorCode(e), error: errorText(e) },
  };
}

async function record(service: SupabaseClient, client: UsiClient | null, callId: number, result: Record<string, unknown>): Promise<{ withdrawn?: boolean; nameMatch?: boolean } | null> {
  const environment = client?.environment || (isProduction() ? 'production' : 'test');
  const { data, error } = await service.rpc('usi_record', { p_call: callId, p_result: { environment, ...result } });
  if (error) console.error('usi_record failed', error.code);
  return (data ?? null) as { withdrawn?: boolean; nameMatch?: boolean } | null;
}

/** USI-NAME-RETRY: the name the Registry gave with this USI when Locate found it (Exact), read with the service role; null otherwise. */
async function registryNameFor(service: SupabaseClient, applicationId: string, usiNumber: string): Promise<{ firstName?: string; familyName?: string; singleName?: string } | null> {
  const { data } = await service.from('application_usi').select('registry_usi, registry_name').eq('application_id', applicationId).maybeSingle();
  return data && data.registry_usi === usiNumber && data.registry_name && typeof data.registry_name === 'object' ? data.registry_name : null;
}

/* ------------------------------------------------------------------ test mode */
const TEST_MODE = 'USI checks are in test mode: they run only on TEST applications, so a test-registry USI never reaches a real student.';
const TEST_APPLICATION = 'This is a TEST application: a real USI cannot be created for it.';
const isProduction = () => config().environment === 'production';

/** enrollment_applications.is_test, read with the service role (null: no such application). */
async function isTestApplication(service: SupabaseClient, applicationId: string): Promise<boolean | null> {
  // rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no value of its own.
  const { data, error } = await service.from('enrollment_applications').select('is_test').eq('id', applicationId).maybeSingle();
  if (error) throw new Error('The application could not be read.');
  return data ? data.is_test === true : null;
}

// USI-WIZARD-LOCATE (owner 2026-12-08): with production configured, TEST applications use the 3PT test environment when EF_USI_TEST_* is
// set, and otherwise never reach a Registry (manual entry only); real applications use the live Registry.
const TEST_UNAVAILABLE = "USI search isn't available for test applications.";

/** Why this application may not reach a Registry, or null when it may. */
function testModeProblem(isTest: boolean, op: 'verify' | 'locate' | 'create'): { error: string; code: string } | null {
  if (!isProduction() && !isTest) return { error: TEST_MODE, code: 'test_mode' };
  if (isProduction() && isTest && !testConfigured()) return { error: op === 'create' ? TEST_APPLICATION : TEST_UNAVAILABLE, code: op === 'create' ? 'test_application' : 'test_unavailable' };
  return null;
}
/** The Registry this application uses: the live one for real applications, 3PT for TEST applications (when production is configured). */
const registryFor = (isTest: boolean): UsiClient => isProduction() && isTest ? usiTest() : usi();

/** The gate before any call or limit is used: the refusal, or the Registry client to use. */
async function gate(service: SupabaseClient, applicationId: string, op: 'verify' | 'locate' | 'create'): Promise<{ blocked: Response; client?: undefined } | { blocked?: undefined; client: UsiClient }> {
  const isTest = await isTestApplication(service, applicationId);
  if (isTest === null) return { blocked: json({ error: 'You cannot use the USI service for this application' }, 403) };
  const problem = testModeProblem(isTest, op);
  return problem ? { blocked: json(problem, 403) } : { client: registryFor(isTest) };
}
/** An agent sees a found USI masked until the student confirms it: the last four characters only. */
const maskUsi = (u: string) => '•'.repeat(6) + u.slice(-4);

/** usi_access as the caller; a refusal becomes the HTTP answer. */
async function access(caller: SupabaseClient, applicationId: string, op: 'verify' | 'locate' | 'create') {
  const { data, error } = await caller.rpc('usi_access', { p_application: applicationId, p_op: op });
  if (error) {
    const status = error.code === 'US429' ? 429 : error.code === 'US403' || error.code === '42501' ? 403 : 400;
    return { refused: json({ error: error.message, code: error.code === 'US403' ? 'consent_required' : error.code === 'US429' ? 'rate_limited' : 'refused' }, status) };
  }
  return { grant: data as { callId: number; role: string; values: Values; usi: string | null } };
}

async function runVerify(service: SupabaseClient, client: UsiClient, callId: number, usiNumber: string, values: Values, applicationId: string, role = 'staff') {
  const input = usiVerifyInput(values);
  if (input.problems.length) {
    await record(service, client, callId, { outcome: 'error', errorCode: 'missing_details', error: `Missing ${input.problems.join(' and ')}` });
    // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
    return { status: 422, body: { error: `Add ${input.problems.join(' and ')} to the application first.`, code: 'missing_details', missing: input.problems } };
  }
  try {
    if (input.names.singleName) {
      // USI-MISMATCH-DETAIL (owner 2026-12-08): the exact values sent are kept with the per-field results (the Registry never returns its own).
      const sent = usiVerifySent(input.names, input.dateOfBirth);
      const r = await client.verify({ usi: usiNumber, ...input.names, dateOfBirth: input.dateOfBirth });
      const outcome = verifyOutcome(r, sent);
      const matches = { firstName: r.firstName, familyName: r.familyName, singleName: r.singleName, dateOfBirth: r.dateOfBirth };
      const attempts = [{ pattern: 'as_entered', sent, matches, usiStatus: r.usiStatus }];
      await record(service, client, callId, { outcome, usi: usiNumber, usiStatus: r.usiStatus, matches, sent, attempts });
      // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
      return { status: 200, body: { outcome, usi: usiNumber, usiStatus: r.usiStatus, matches, sent, attempts, nameMatch: null, environment: client.environment } };
    }
    // USI-NAME-RETRY (owner 2026-12-08): a name NoMatch with the date of birth matching is retried with the student's own name parts (at most
    // 3 retries; the Registry's name from Locate first); every attempt is kept with the check, the deciding one as its result.
    const own = usiOwnName(values);
    const registry = await registryNameFor(service, applicationId, usiNumber);
    const { attempts, final, match } = await usiVerifyWithRetries(own, input.dateOfBirth, registry,
      (s) => client.verify({ usi: usiNumber, firstName: s.firstName, familyName: s.familyName, dateOfBirth: s.dateOfBirth }));
    const sent = final.sent, matches = final.matches;
    const outcome = verifyOutcome({ usiStatus: final.usiStatus, ...matches }, { ...sent });
    const recorded = await record(service, client, callId, { outcome, usi: usiNumber, usiStatus: final.usiStatus, matches, sent, attempts, nameMatch: match ?? undefined });
    // The name change is offered only when the database kept it (the student's own name, no "Name as on the USI account" in use).
    const nameMatch = match && recorded?.nameMatch ? match : null;
    return { status: 200, body: { outcome, usi: usiNumber, usiStatus: final.usiStatus, matches, sent, attempts, nameMatch, environment: client.environment } };
  } catch (e) {
    const f = failed(e, 'verify', role);
    await record(service, client, callId, f.record);
    return { status: f.status, body: f.body };
  }
}

/* ------------------------------------------------------------------ operations for a signed-in person */
async function verifyAction(caller: SupabaseClient, service: SupabaseClient, body: Record<string, unknown>) {
  const applicationId = String(body.applicationId ?? '');
  if (!uuidRe.test(applicationId)) return json({ error: 'Choose an application.' }, 400);
  const usiNumber = normalizeUsi(String(body.usi ?? ''));
  if (!usiNumber) return json({ error: 'Enter the USI first.', code: 'missing_usi' }, 400);
  const problem = validateUsi(usiNumber);
  if (problem) return json({ error: problem, code: 'invalid_usi' }, 400);   // checked here, before any call or limit is used
  const { blocked, client } = await gate(service, applicationId, 'verify');
  if (blocked) return blocked;
  const { refused, grant } = await access(caller, applicationId, 'verify');
  if (refused) return refused;
  if (body.fresh === true) client.dropToken();   // USI-TOKEN-REGION: Verify again / Search again signs in to the ATO afresh
  const r = await runVerify(service, client, grant!.callId, usiNumber, grant!.values, applicationId, grant!.role);
  return json(r.body, r.status);
}

/** Bulk verify (Admin / RTO Manager, USI-ADMIN-ONLY 2026-12-01): each application is checked like a single Verify, with the USI already on
 *  the application; usi_access refuses everyone else for each item (in Switch view a person works as the student or agent viewed,
 *  who has no Bulk verify: USI-SWITCH-VIEW 2026-12-11), and the run stops at the first rate limit. */
async function bulkVerifyAction(caller: SupabaseClient, service: SupabaseClient, body: Record<string, unknown>) {
  const ids = Array.isArray(body.applicationIds) ? [...new Set(body.applicationIds.map(String))] : [];
  if (!ids.length || ids.length > 25 || ids.some((id) => !uuidRe.test(id))) return json({ error: 'Choose between 1 and 25 applications.' }, 400);
  const results: Array<Record<string, unknown>> = [];
  for (const applicationId of ids) {
    const { blocked, client } = await gate(service, applicationId, 'verify');
    if (blocked) { results.push({ applicationId, ...(await blocked.json()) }); continue; }
    const { refused, grant } = await access(caller, applicationId, 'verify');
    if (refused) {
      const r = await refused.json();
      results.push({ applicationId, ...r });
      // rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no value of its own.
      if (refused.status === 429) break;
      continue;
    }
    const usiNumber = normalizeUsi(String(grant!.values?.usi_number ?? ''));
    const problem = !usiNumber ? 'No USI on the application.' : validateUsi(usiNumber);
    if (problem) {
      await record(service, client, grant!.callId, { outcome: 'error', errorCode: usiNumber ? 'invalid_usi' : 'missing_usi', error: problem });
      results.push({ applicationId, error: problem, code: usiNumber ? 'invalid_usi' : 'missing_usi' });
      continue;
    }
    const r = await runVerify(service, client, grant!.callId, usiNumber, grant!.values, applicationId, grant!.role);
    results.push({ applicationId, ...r.body });
  }
  return json({ results, stopped: results.length < ids.length });
}

/** After a USI was found or created: verify it at once (as the same person, within their verify limit). */
async function followUpVerify(caller: SupabaseClient, service: SupabaseClient, client: UsiClient, applicationId: string, usiNumber: string) {
  const { grant } = await access(caller, applicationId, 'verify');
  if (!grant) return null;
  const r = await runVerify(service, client, grant.callId, usiNumber, grant.values, applicationId, grant.role);
  return r.status === 200 ? r.body : null;
}

async function locateAction(caller: SupabaseClient, service: SupabaseClient, body: Record<string, unknown>) {
  const applicationId = String(body.applicationId ?? '');
  if (!uuidRe.test(applicationId)) return json({ error: 'Choose an application.' }, 400);
  const { blocked, client } = await gate(service, applicationId, 'locate');
  if (blocked) return blocked;
  const { refused, grant } = await access(caller, applicationId, 'locate');
  if (refused) return refused;
  const v = grant!.values;
  // USI-WIZARD-LOCATE (owner 2026-12-08): a USI found for a student or agent (or for staff searching from the wizard, confirm: true)
  // is not used until the student says "Yes, use this USI" (public.usi_locate_confirm); an agent sees it masked.
  const pending = grant!.role !== 'staff' || body.confirm === true;
  const names = usiNames(v), dateOfBirth = usiDate(v.dob), town = usiTownOfBirth(v), email = usiEmail(v), mobile = usiAustralianMobile(v.mobile);
  const missing = [!names.familyName && !names.singleName && "the student's name", !dateOfBirth && 'the date of birth',
    !(names.firstName || names.middleName || town || email || mobile) && 'an email address or the town / city of birth'].filter(Boolean);
  if (missing.length) {
    await record(service, client, grant!.callId, { outcome: 'error', errorCode: 'missing_details', error: `Missing ${missing.join(', ')}` });
    return json({ error: `Add ${missing.join(', ')} to the application first.`, code: 'missing_details', missing }, 422);
  }
  if (body.fresh === true) client.dropToken();   // USI-TOKEN-REGION: "Search again" signs in to the ATO afresh
  try {
    const r = await client.locate({ userReference: `skyline-${grant!.callId}`, gender: usiGender(v), ...names, dateOfBirth, townCityOfBirth: town || undefined, email: email || undefined, mobile: mobile ?? undefined });
    const outcome = LOCATE[r.result] ?? (r.errors.length ? 'error' : 'no_match');
    const found = outcome === 'exact' && r.usi && !validateUsi(r.usi) ? r.usi : null;
    // USI-REGISTRY-NAME (owner 2026-12-08): the Registry's ContactDetailsMessage is kept as received with the check, and the name in it
    // when it parses cleanly (null: the screens show the message itself). Nothing personal is logged to the console.
    const contactMessage = r.message ? r.message.slice(0, 500) : undefined;
    const registryName = found ? usiRegistryName(r.message, found) : null;
    const recorded = await record(service, client, grant!.callId, { outcome, usi: found, locateResult: r.result, pending, errorCode: r.errors[0]?.code, error: r.errors.map((e) => e.message).join(' ') || undefined,
      contactMessage, registryName: registryName ?? undefined });
    // USI-CONSENT-DEFAULT (owner 2026-12-08): the permission was unticked while the search ran: nothing found is used or shown.
    if (recorded?.withdrawn) return json({ outcome: 'withdrawn', usi: null, pending: false, masked: false, environment: client.environment });
    const verified = found && !pending ? await followUpVerify(caller, service, client, applicationId, found) : null;
    const masked = !!found && pending && grant!.role === 'agent';
    const message = r.message && masked && found ? r.message.split(found).join(maskUsi(found)) : r.message;
    // USI-TOKEN-REGION: the result as one of the codes the screens share (not_found / mismatch; null when found or for other results).
    const code = outcome === 'no_match' ? 'not_found' : outcome === 'contact_mismatch' || outcome === 'partial' ? 'mismatch' : null;
    return json({ outcome, code, usi: found && masked ? maskUsi(found) : found, pending: !!found && pending, masked, message, registryName, errors: r.errors, verified,
      // What the search used, so the wizard can name what is missing (no values).
      searched: { middleName: !!names.middleName, townOfBirth: !!town, email: !!email, mobile: !!mobile }, environment: client.environment });
  } catch (e) {
    const f = failed(e, 'locate', grant!.role);
    await record(service, client, grant!.callId, f.record);
    return json(f.body, f.status);
  }
}

async function createAction(caller: SupabaseClient, service: SupabaseClient, body: Record<string, unknown>) {
  const applicationId = String(body.applicationId ?? '');
  if (!uuidRe.test(applicationId)) return json({ error: 'Choose an application.' }, 400);
  const doc = (body.document ?? {}) as { type?: string; values?: Record<string, unknown> };
  const type = String(doc.type ?? '');
  // An identity document is required in every environment (owner): checked before any call or limit is used.
  const docProblems = usiDocumentProblems(type, doc.values ?? {});
  if (Object.keys(docProblems).length) return json({ error: 'Complete the identity document.', code: 'document_required', problems: docProblems }, 422);
  const documentXml = usiDocumentXml(type, doc.values ?? {});
  const { blocked, client } = await gate(service, applicationId, 'create');
  if (blocked) return blocked;
  const { refused, grant } = await access(caller, applicationId, 'create');
  if (refused) return refused;
  const v = grant!.values, callId = grant!.callId;
  const overrides = (body.overrides ?? {}) as Record<string, unknown>;
  try {
    const list = await countries(client);
    const names = usiNames(v);
    const inAustralia = livesInAustralia(v);
    const national = inAustralia ? usiNationalAddress(v) : null;
    const international = inAustralia ? '' : usiInternationalAddress(v);
    const countryOfBirthCode = String(overrides.countryOfBirthCode ?? '').trim() || usiCountryCode(v.birth_country, list);
    const countryOfResidenceCode = inAustralia ? '1101' : usiCountryCode(v.ov_country, list);
    const townCityOfBirth = String(overrides.townCityOfBirth ?? '').trim().slice(0, 50) || usiTownOfBirth(v);
    const email = usiEmail(v), mobile = usiCreateMobile(v.mobile);
    const contacts = [email, mobile, national || international].filter(Boolean).length;
    const missing = [
      !(names.firstName && names.familyName) && !names.singleName && "the student's name",
      !usiDate(v.dob) && 'the date of birth', !countryOfBirthCode && 'the country of birth', !townCityOfBirth && 'the town / city of birth',
      !countryOfResidenceCode && 'the country of residence', contacts < 2 && 'two contact details (email, mobile or address)',
    ].filter(Boolean) as string[];
    if (missing.length) {
      await record(service, client, callId, { outcome: 'error', errorCode: 'missing_details', documentType: type, error: `Missing ${missing.join(', ')}` });
      return json({ error: `Add ${missing.join(', ')} to the application first.`, code: 'missing_details', missing }, 422);
    }
    const requestId = `SK${client.environment === 'test' ? 'T' : 'P'}${callId}${crypto.randomUUID().replace(/-/g, '').slice(0, 4).toUpperCase()}`.slice(0, 20);
    const input: UsiCreate = {
      requestId, applicationId: '1', userReference: `skyline-${callId}`, ...names, gender: usiGender(v), dateOfBirth: usiDate(v.dob), countryOfBirthCode, townCityOfBirth,
      countryOfResidenceCode, email: email || undefined, mobile: mobile ?? undefined, nationalAddress: national ?? undefined, internationalAddress: international || undefined, documentXml,
    };
    const r = await client.create(input);
    const created = r.result === 'Success' && r.usi && !validateUsi(r.usi) ? r.usi : null;
    await record(service, client, callId, { outcome: created ? 'created' : 'failure', usi: created, documentType: type, requestId,
      errorCode: r.errors[0]?.code, error: r.errors.map((e) => e.message).join(' ') || undefined });
    const verified = created ? await followUpVerify(caller, service, client, applicationId, created) : null;
    return json({ outcome: created ? 'created' : 'failure', usi: created, identityDocumentVerified: r.identityDocumentVerified, errors: r.errors, verified,
      documentType: usiDocument(type)?.label, environment: client.environment }, created ? 200 : 422);
  } catch (e) {
    const f = failed(e, 'create', grant!.role);
    await record(service, client, callId, { ...f.record, documentType: type });
    return json(f.body, f.status);
  }
}

/* ------------------------------------------------------------------ service-role operations */
async function reverify(service: SupabaseClient) {
  const { data, error } = await service.rpc('usi_reverify_claim', { p_limit: 10 });
  if (error) return json({ error: 'Could not claim re-checks.' }, 500);
  const work = (data ?? []) as { callId: number; applicationId: string; usi: string; values: Values }[];
  const tally: Record<string, number> = {};
  for (const w of work) {
    // Test mode: a real student's re-check is not sent to the test Registry (the claimed call is closed with the reason).
    const isTest = await isTestApplication(service, w.applicationId);
    const problem = testModeProblem(isTest === true, 'verify');
    if (problem) {
      await record(service, null, w.callId, { outcome: 'error', errorCode: problem.code, error: problem.error });
      tally[problem.code] = (tally[problem.code] ?? 0) + 1;
      continue;
    }
    const r = await runVerify(service, registryFor(isTest === true), w.callId, w.usi, w.values, w.applicationId, 'automatic');
    const key = r.status === 200 ? String((r.body as { outcome: string }).outcome) : 'error';
    tally[key] = (tally[key] ?? 0) + 1;
  }
  return json({ checked: work.length, outcomes: tally });
}

/** Each crypto step the connection needs, in this runtime (error names and messages only; no key material). */
async function primitives(cfg: UsiConfig) {
  const steps: { step: string; ok: boolean; detail?: string }[] = [];
  const step = async (name: string, fn: () => unknown) => {
    try { const r = await fn(); steps.push({ step: name, ok: true, detail: typeof r === 'string' ? r : undefined }); return r; }
    catch (e) { steps.push({ step: name, ok: false, detail: `${(e as Error)?.name ?? 'Error'}: ${String((e as Error)?.message ?? e).slice(0, 200)}` }); return null; }
  };
  const nodeCrypto = await import('node:crypto');
  const { Buffer } = await import('node:buffer');
  const { decryptPkcs12ShroudedKey } = await import('../_shared/usi/pkcs12.ts');
  const { keystoreText } = await import('../_shared/usi/soap.ts');
  const xml = await step('keystore secret decodes to XML', () => { const t = keystoreText(cfg.keystoreXml); if (!t.includes('<credential ')) throw Error('no <credential> in the keystore'); return `${t.length} characters`; }) as string | null;
  const text = xml ? keystoreText(cfg.keystoreXml) : '';
  const block = text.split('<credential ').slice(1).find((b) => b.includes(`id="${cfg.credentialId}"`)) ?? '';
  const enc = Buffer.from((block.match(/<protectedPrivateKey>([\s\S]*?)<\/protectedPrivateKey>/)?.[1] ?? '').replace(/\s/g, ''), 'base64');
  await step('sha1 / sha256 / hmac-sha1', () => { nodeCrypto.createHash('sha1').update('x').digest(); nodeCrypto.createHash('sha256').update('x').digest(); nodeCrypto.createHmac('sha1', Buffer.alloc(32, 1)).update('x').digest(); return 'ok'; });
  await step('TDEA (TypeScript) known answer, NIST SP 800-67', async () => { const { tdeaEncryptBlock } = await import('../_shared/usi/tdes.ts'); const k = Buffer.from('0123456789ABCDEF23456789ABCDEF01456789ABCDEF0123', 'hex'); const c = Buffer.from(tdeaEncryptBlock(k, Buffer.from('5468652071756663', 'hex'))).toString('hex').toUpperCase(); if (c !== 'A826FD8CE53B855F') throw Error('wrong ciphertext'); return 'ok'; });
  const pkcs8 = await step('PKCS#12 3DES key decryption', () => decryptPkcs12ShroudedKey(enc, cfg.password)) as Uint8Array | null;
  const key = pkcs8 ? await step('createPrivateKey (plain PKCS#8 DER)', () => nodeCrypto.createPrivateKey({ key: Buffer.from(pkcs8), format: 'der', type: 'pkcs8' })) as import('node:crypto').KeyObject | null : null;
  if (key) {
    await step('createPublicKey + export spki', () => { nodeCrypto.createPublicKey(key).export({ type: 'spki', format: 'der' }); return 'ok'; });
    await step('sign rsa-sha256', () => `${nodeCrypto.sign('sha256', Buffer.from('<SignedInfo/>'), key).length} bytes`);
  }
  const p7 = Buffer.from((block.match(/<publicCertificate>([\s\S]*?)<\/publicCertificate>/)?.[1] ?? '').replace(/\s/g, ''), 'base64');
  await step('X509Certificate from the PKCS#7 bundle', () => {
    for (let i = 0; i < p7.length - 8; i++) {
      if (p7[i] === 0x30 && p7[i + 1] === 0x82 && p7[i + 4] === 0x30 && p7[i + 5] === 0x82) {
        try { const c = new nodeCrypto.X509Certificate(p7.subarray(i, i + (p7[i + 2] << 8) + p7[i + 3] + 4)); c.publicKey.export({ type: 'spki', format: 'der' }); return `parsed, valid to ${c.validTo}`; } catch { /* next offset */ }
      }
    }
    throw Error('no certificate could be parsed');
  });
  return steps;
}

/** The kit's 3PT cases end to end in this runtime: 6 Verify samples, GetCountries, Create (DVS mock), Locate, Verify of the new USI. */
async function selftest() {
  const cfg = config();
  if (cfg.environment !== 'test') return json({ error: 'The self-test runs only in the test (3PT) environment.' }, 403);
  const crypto = await primitives(cfg);
  if (crypto.some((s) => !s.ok)) return json({ environment: cfg.environment, runtime: { deno: Deno.version.deno }, crypto, passed: 0, total: 0, results: [], failures: [] });
  const failures: { case: string; op: string; status: number; request: string; response: string }[] = [];
  let currentCase = '', fetches = 0;
  const f: typeof fetch = (input, init) => { if (String(input).includes('softwareauthorisations')) fetches++; return fetch(input, init); };
  const client = new UsiClient(cfg, f, (op, x) => { if (x.status !== 200) failures.push({ case: currentCase, op, status: x.status, request: redactUsiXml(x.request), response: redactUsiXml(x.response) }); });
  const results: Record<string, unknown>[] = [];
  const run = async (name: string, expect: string, fn: () => Promise<unknown>, check: (r: any) => boolean) => {
    currentCase = name;
    try { const r = await fn(); results.push({ case: name, expect, pass: check(r), result: r }); return r; }
    catch (e) {
      const pass = check({ error: e instanceof UsiError ? e : null });
      results.push({ case: name, expect, pass, error: e instanceof UsiError ? errorText(e) : `${(e as Error)?.name}: ${String((e as Error)?.message ?? e).slice(0, 200)}`, code: errorCode(e) });
      return null;
    }
  };
  const samples = [
    { usi: 'BNGH7C75FN', firstName: 'Maryam', familyName: 'Fredrick', dateOfBirth: '1966-05-25', expect: 'valid' },
    { usi: 'BP6LKB3C7X', firstName: 'Csenge', familyName: 'Gumarsson', dateOfBirth: '1988-12-26', expect: 'valid' },
    { usi: 'RVJ5DM8LXJ', firstName: 'Kim', familyName: 'Juras', dateOfBirth: '1966-08-02', expect: 'valid' }, // kit: "Suspended"; the service returns Valid
    { usi: 'DG6K5YHPP3', firstName: 'Asfaha', familyName: 'Loflin', dateOfBirth: '1982-12-23', expect: 'deactivated' },
    { usi: 'QFJEGFSBC4', singleName: 'Testsinglename', dateOfBirth: '1985-01-01', expect: 'valid' },
    { usi: 'BNGH7C75FN', firstName: 'Maryam', familyName: 'Wrongname', dateOfBirth: '1966-05-25', expect: 'mismatch' },
    { usi: 'BNGH7C75FN', firstName: 'Maryam', familyName: 'Fredrick', dateOfBirth: '1966-05-26', expect: 'mismatch' },
  ];
  for (const s of samples) {
    const { expect, ...input } = s;
    const { usi: _usi, ...sentFields } = input;
    await run(`verify ${s.usi} ${s.singleName ?? `${s.firstName} ${s.familyName}`} ${s.dateOfBirth}`, expect, () => client.verify(input).then((r) => ({ ...r, outcome: verifyOutcome(r, sentFields) })), (r) => r?.outcome === expect);
  }
  const list = (await run('GetCountries', 'list with Australia 1101 and India 7103', () => client.countries(),
    (r) => Array.isArray(r) && r.some((c: Country) => c.code === '1101') && r.some((c: Country) => c.code === '7103'))) as Country[] | null;
  if (list) results[results.length - 1].result = { count: list.length };
  const letters = (n: number) => Array.from({ length: n }, () => 'abcdefghjkmnpqrstuvwxyz'[Math.floor(Math.random() * 23)]).join('');
  const person = (tag: string, dob: string) => {
    const family = 'Skyline' + letters(7), first = 'Test' + letters(4);
    return {
      requestId: `SKT0${Date.now().toString(36).toUpperCase()}${tag}`.slice(0, 20), applicationId: '1', userReference: 'skyline-selftest', firstName: first[0].toUpperCase() + first.slice(1), familyName: family,
      gender: 'X' as const, dateOfBirth: dob, countryOfBirthCode: usiCountryCode('India', list ?? []) || '7103', townCityOfBirth: 'Mumbai', countryOfResidenceCode: '1101',
      email: `${family.toLowerCase()}@example.com`, mobile: '0412345678', nationalAddress: { address1: '1 Collins St', suburb: 'MELBOURNE', state: 'VIC', postcode: '3000' },
    };
  };
  const ok = person('A', '1994-03-17');
  const created = await run('create with DVS mock document (non-Australian passport 111111)', 'Success, IdentityDocumentVerified True',
    () => client.create({ ...ok, documentXml: usiDocumentXml('visa', { PassportNumber: '111111' }) }), (r) => r?.result === 'Success' && !!r?.usi && r?.identityDocumentVerified === 'True') as { usi?: string } | null;
  await run('create with DVS mock "unavailable" document (non-Australian passport 000000)', 'USI 2006 DVS Service Unavailable (fault) or a Failure result',
    () => { const p = person('B', '1991-08-09'); return client.create({ ...p, documentXml: usiDocumentXml('visa', { PassportNumber: '000000' }) }); }, (r) => r?.result === 'Failure' || r?.error?.fault?.detailCode === '2006');
  await run('create without a document: refused by Skyline before any call', 'refused locally',
    async () => usiDocumentProblems('', {}), (r) => !!r?._type);
  await run('create without a document sent to the Registry (DVSCheckRequired true)', 'fault 1002 "DVS document must be supplied"',
    async () => { const p = person('C', '1990-02-02'); return client.call('CreateUSI', createBodyWithoutDocument(cfg.orgCode, p)); },
    (r) => r?.error?.fault?.detailCode === '1002');
  if (created?.usi) {
    await run('locate the created USI (exact)', `Exact ${created.usi}`,
      () => client.locate({ userReference: 'skyline-selftest', gender: 'X', firstName: ok.firstName, familyName: ok.familyName, dateOfBirth: ok.dateOfBirth, email: ok.email }),
      (r) => r?.result === 'Exact' && r?.usi === created.usi);
    await run('locate by town of birth instead of email', `Exact ${created.usi}`,
      () => client.locate({ userReference: 'skyline-selftest', gender: 'X', firstName: ok.firstName, familyName: ok.familyName, dateOfBirth: ok.dateOfBirth, townCityOfBirth: 'Mumbai' }),
      (r) => r?.result === 'Exact' && r?.usi === created.usi);
    await run('verify the created USI', 'valid', () => client.verify({ usi: created.usi!, firstName: ok.firstName, familyName: ok.familyName, dateOfBirth: ok.dateOfBirth }).then((r) => ({ ...r, outcome: verifyOutcome(r, { firstName: ok.firstName, familyName: ok.familyName, dateOfBirth: ok.dateOfBirth }) })),
      (r) => r?.outcome === 'valid');
  }
  await run('locate someone who does not exist', 'NoMatch',
    () => client.locate({ userReference: 'skyline-selftest', gender: 'F', firstName: 'Nobody', familyName: 'Skylinenomatch' + letters(6), dateOfBirth: '1990-01-01', email: `nobody.${letters(6)}@example.com` }),
    (r) => r?.result === 'NoMatch');
  return json({ environment: cfg.environment, runtime: { deno: Deno.version.deno }, crypto, tokenRequests: fetches, passed: results.filter((r) => r.pass).length, total: results.length, results, failures });
}

/** Configuration as the status answers it (no secrets). */
function configStatus() {
  const cfg = config();
  let problem = '';
  try { new UsiClient(cfg); } catch (e) { problem = (e as Error).message; }
  return { cfg, configured: !problem, problem: problem || null };
}

/**
 * Production smoke test (USI-PROD): status, GetCountries and one Verify of a USI whose holder agreed to the check. No Create, no Locate,
 * nothing written to the database; the answer carries the outcome and the per-field match only (no names, no date of birth, no USI).
 */
async function smoke(body: Record<string, unknown>) {
  const { cfg, configured, problem } = configStatus();
  if (cfg.environment !== 'production') return json({ error: 'The smoke test runs only in the production environment (use selftest in test).' }, 403);
  // rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no value of its own.
  if (body.consent !== true) return json({ error: 'Send consent: true: the USI holder must agree to this check.', code: 'consent_required' }, 400);
  const usiNumber = normalizeUsi(String(body.usi ?? ''));
  const usiProblem = usiNumber ? validateUsi(usiNumber) : 'Enter the USI first.';
  const str = (k: string) => String(body[k] ?? '').trim();
  const dateOfBirth = str('dateOfBirth');
  const names = str('singleName') ? { singleName: str('singleName') } : { firstName: str('firstName'), familyName: str('familyName') };
  const missing = [usiProblem, !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) && 'dateOfBirth as YYYY-MM-DD',
    !('singleName' in names) && !(names.firstName && names.familyName) && 'firstName and familyName, or singleName'].filter(Boolean);
  if (missing.length) return json({ error: `Check: ${missing.join('; ')}.`, code: 'invalid_input' }, 400);
  // rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no value of its own.
  const steps: { step: string; ok: boolean; detail?: unknown }[] = [{ step: 'status', ok: configured, detail: { environment: cfg.environment, orgCode: cfg.orgCode || null, problem } }];
  if (!configured) return json({ environment: cfg.environment, passed: false, steps });
  const client = new UsiClient(cfg);
  try {
    const list = await client.countries();
    steps.push({ step: 'GetCountries', ok: list.some((c) => c.code === '1101'), detail: { count: list.length } });
  } catch (e) { steps.push({ step: 'GetCountries', ok: false, detail: { code: errorCode(e), error: errorText(e) } }); }
  try {
    const r = await client.verify({ usi: usiNumber, ...names, dateOfBirth });
    const outcome = verifyOutcome(r, { ...names, dateOfBirth });
    // rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no value of its own.
    steps.push({ step: 'Verify', ok: outcome === 'valid', detail: { outcome, usiStatus: r.usiStatus, matches: { firstName: r.firstName, familyName: r.familyName, singleName: r.singleName, dateOfBirth: r.dateOfBirth } } });
  } catch (e) { steps.push({ step: 'Verify', ok: false, detail: { code: errorCode(e), error: errorText(e) } }); }
  return json({ environment: cfg.environment, passed: steps.every((s) => s.ok), steps });
}

/* ------------------------------------------------------------------ entry */
Deno.serve(forTenant(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: 'Send a JSON body.' }, 400); }
  const action = String(body?.action ?? '');
  const url = env('SUPABASE_URL'), serviceKey = env('SUPABASE_SERVICE_ROLE_KEY'), authorization = req.headers.get('Authorization') ?? '';
  const service = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  if (isServiceCaller(authorization, serviceKey, url)) {
    if (action === 'status') {
      const { cfg, configured, problem } = configStatus();
      return json({ configured, problem, environment: cfg.environment || null, orgCode: cfg.orgCode || null, tokenCached: sharedKept.value?.tokenCached ?? false, tokenFetches, region: region() });
    }
    try {
      if (action === 'reverify') return await reverify(service);
      if (action === 'selftest') return await selftest();
      if (action === 'smoke') return await smoke(body);
    } catch (e) {
      const f = failed(e, `service ${action}`, 'staff');
      return json({ ...f.body, detail: errorCode(e) }, 500);
    }
    return json({ error: 'Unknown action' }, 400);
  }

  const caller = createClient(url, env('SUPABASE_ANON_KEY'), {
    global: { headers: { Authorization: authorization, ...(req.headers.get('x-tenant-domain') ? { 'x-tenant-domain': req.headers.get('x-tenant-domain')! } : {}) } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: user, error: userError } = await caller.auth.getUser();
  if (userError || !user?.user) return json({ error: 'Sign in first.' }, 401);
  try {
    // rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no value of its own.
    if (action === 'status') {
      // What the panel needs to show test mode and switch the buttons off; is_test is read as the caller (RLS), so only an application
      // the caller can see answers anything about itself.
      const { cfg, configured } = configStatus();
      const environment = cfg.environment || null, applicationId = String(body.applicationId ?? '');
      let isTest: boolean | null = null;
      let reason: string | null = null;
      if (uuidRe.test(applicationId)) {
        // USI-FIND-FIX (2026-12-07): the browser roles cannot read enrollment_applications (20261123165817), so reading is_test as the
        // caller always failed and every application looked unknown (Verify / Find / Create off, nothing said). The caller's access is
        // checked with usi_state (as the caller, the panel's own read); is_test is then read with the service role.
        // rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no value of its own.
        const { error: accessError } = await caller.rpc('usi_state', { p_application: applicationId });
        if (accessError) reason = 'You cannot use the USI service for this application.';
        else isTest = await isTestApplication(service, applicationId);
      }
      const problem = isTest === null ? null : testModeProblem(isTest, 'verify');
      const createProblem = isTest === null ? null : testModeProblem(isTest, 'create');
      if (!configured) reason = 'The USI service is not set up yet. Ask SLIT to finish the USI connection.';
      return json({ environment, configured, testMode: environment !== 'production', isTest,
        // USI-WIZARD-LOCATE: which Registry this application uses (3PT for a TEST application while production is configured), and the
        // code of the refusal, e.g. test_unavailable: "USI search isn't available for test applications" (manual entry only).
        registryEnvironment: isTest === null || problem || !configured ? null : registryFor(isTest).environment, reasonCode: problem?.code ?? null,
        canUseRegistry: isTest !== null && !problem && configured, canCreate: isTest !== null && !createProblem && configured,
        reason: reason ?? (problem ?? createProblem)?.error ?? null });
    }
    if (action === 'verify') return await verifyAction(caller, service, body);
    if (action === 'bulk_verify') return await bulkVerifyAction(caller, service, body);
    if (action === 'locate') return await locateAction(caller, service, body);
    if (action === 'create') return await createAction(caller, service, body);
    if (action === 'countries') return json({ countries: (await countries(usi())).filter((c) => c.current).map((c) => ({ code: c.code, name: c.name })) });
  } catch (e) {
    const f = failed(e, action || 'usi action', 'student');
    // rule-policy: technical usi-token-region 2026-12-21 owner (USI-TOKEN-REGION): USI connection failures (HTTP status, retries, ato_unavailable / credential_error, refusals); no configurable value.
    return json(f.body, e instanceof UsiError && e.stage === 'config' ? 503 : f.status);
  }
  return json({ error: 'Unknown action' }, 400);
}));
