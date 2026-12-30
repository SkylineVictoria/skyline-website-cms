import type { CheckDocumentOwnership } from "../_shared/document-ownership.ts";
// Staff onboarding by emailed link (HR-02c). Runtime-neutral and injectable so every branch is tested offline
// (scripts/test-staff-registration.ts); index.ts wires it to Deno, Supabase Storage and the document reader.
// There is no login: every action carries the link token, which is hashed here (sha256) and checked by the database on EVERY
// call (hr_svc_* functions, service role only): unknown, expired, revoked or replaced links all get one neutral answer, and a
// link that was used (submitted) is read-only. Files pass through this function: type and size are checked by content before
// anything is stored, and the database says whether this link may upload that document type BEFORE the file is written.
import { staffDocumentIsRead } from "./reader.ts";
import { OFFER_CONSENT, OFFER_INITIALS_REQUIRED, type Signature } from "../_shared/offer-rules.ts";
import { DOCUMENT_LIMITS, DOCUMENT_MAX_BYTES, DOCUMENT_MIME, bankDigits, bankProblems, documentFileProblem, sniffDocumentKind, type DocumentLimits } from "../_shared/validation/person.ts";
import { EMPTY_STAFF_DETAILS, STAFF_FIELDS, normalizeStaffField, staffProblems, type StaffDetails, type StaffField, type StaffTextField } from "../_shared/validation/staff-onboarding.ts";
import { perRto } from "../_shared/per-rto.ts";
//
// Onboarding wizard (2026-11-10): `save` and `bank_save` check what was typed with the SAME rules the page uses
// (_shared/validation: person.ts and staff-onboarding.ts) and answer with the same message and the field it belongs to; the
// database repeats them. A file is checked by the shared document rule (size, declared type, content). Bank details travel only
// in the request body, are never logged or echoed in an error, and come back masked.
// `address_search`: Australian address suggestions for the wizard's address box. The student form asks the address-search
// function, which answers signed-in portal people only; a staff applicant has no login, so the same Geoscape lookup
// (_shared/validation/address.ts, the same key on the server) is reached here with the private link instead. Only an open
// (not yet submitted) documents link may search, 40 searches a minute per link. The query and the results are never logged.
//
// Offer by link (HR-02e; /staff/offer#t=, purpose offer): offer_open, offer_view_url (offer, or the signed copy afterwards) and
// offer_sign. Signing re-checks the link, downloads the offer and compares it with the sha256 recorded at upload, adds the
// signature page (typed name, time, IP, browser, the fixed consent text, the offer hash), stores the signed copy as a NEW file
// and records it with its own sha256; any refusal after the upload removes that file. The consent text is fixed server-side.

// Login with the offer (2026-11-10): account_open / account_setup work on the one-time set-password link (purpose account, 7 days)
// that goes out with the offer: the person chooses their own password (never generated, stored or logged here), the Auth admin API
// sets it and confirms the email, and the link is marked used. After that the person is signed in, and offer_open / offer_view_url /
// offer_sign / my_document_url may come WITHOUT a link token: index.ts verifies the session and passes the user id, and the database
// resolves that user to their own offer link (hr_svc_staff_session) or their own document (hr_svc_staff_document_path). A session
// never reaches anyone else's record, and nothing but the offer and own documents is served before the person is Active.

export const LINK_INVALID = "This link is not valid any more. Ask us for a new one.";
export const NO_OFFER = "There is no offer letter for your account right now.";
/** PASSWORD-SIX (owner 2026-12-09: "password should be minimum 6 characters; enforce this rule on admin, student and staff, not different everywhere"): the one password
 *  rule of every account; Business Rule auth.password_min_staff (index.ts sets it from the rule; 6 until then). */
export let PASSWORD_MIN = 6;
export function setPasswordMin(n: unknown) { if (typeof n === "number" && Number.isInteger(n) && n >= 6 && n <= PASSWORD_MAX) PASSWORD_MIN = n; }
export const PASSWORD_MAX = 72;
export const MAX_DOCUMENT_BYTES = DOCUMENT_MAX_BYTES;
export const MAX_REQUEST_BYTES = MAX_DOCUMENT_BYTES + 64 * 1024;
/** The staff document size: Business Rule hrms.employee_document_max_bytes (index.ts sets it; 10 MB until then, the bucket's limit). */
const documentRulesKept = perRto<DocumentLimits>(() => DOCUMENT_LIMITS);
export function setDocumentMaxBytes(n: unknown) {
  documentRulesKept.value = typeof n === "number" && Number.isFinite(n) && n > 0 && n !== DOCUMENT_MAX_BYTES ? { ...DOCUMENT_LIMITS, maxBytes: Math.round(n) } : DOCUMENT_LIMITS;
}
/** Invalid-link answers allowed per caller IP in BAD_LINK_WINDOW seconds before that IP is refused for every action. */
export const BAD_LINK_LIMIT = 20;
export const BAD_LINK_WINDOW = 600;
/** Address searches per link per minute, and the shortest text worth a search (both as in the address-search function). */
export const ADDRESS_SEARCH_LIMIT = 40;
export const ADDRESS_SEARCH_MIN = 4;
export const ACTIONS = ["open", "save", "bank_save", "answers", "address_search", "upload", "remove", "expiry", "view_url", "extract", "submit", "offer_open", "offer_view_url", "offer_sign", "offer_decline", "documents_link", "account_open", "account_start", "account_setup", "my_document_url", "contact_code_send", "contact_code_verify", "classify"] as const;
export type OnboardingAction = (typeof ACTIONS)[number];

export interface OnboardingRequest { action: string; token: unknown; ip: string | null; userAgent?: string | null; fields: Record<string, unknown>; file?: File | null;
  /** The verified signed-in user (index.ts checks the session with Auth); used only when no link token is sent. */
  session?: { userId: string } | null }
export interface OnboardingResult { status: number; body: Record<string, unknown>; headers?: Record<string, string> }
export interface DocumentToRead { id: string; category: string; filename: string; mimeType: string; storagePath: string }
export interface OnboardingDeps {
  takeRateLimit(bucket: string, limit: number, windowSeconds: number): Promise<boolean>;
  /** Reads a bucket's count in its current window without adding to it (hr_svc_rate_count). */
  rateCount(bucket: string, windowSeconds: number): Promise<number>;
  rpc(name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;
  upload(path: string, bytes: Uint8Array, contentType: string): Promise<{ error: string | null }>;
  remove(paths: string[]): Promise<void>;
  /** KEEP-REPLACED-FILES: an earlier document a new upload replaced stays in storage and is listed as kept (never deleted). */
  keep?(paths: string[], ref: string): Promise<void>;
  signedUrl(path: string, seconds: number): Promise<string | null>;
  checkOwnership: CheckDocumentOwnership;
  recordCategory(path: string, category: string, passportId: string | null): Promise<boolean>;
  scheduleExtraction(doc: DocumentToRead): void;
  /** STAFF-CODES-OWN-REQUEST: reads an academic record's training codes and waits for the outcome (the extract call's own time budget). */
  readNow?(doc: DocumentToRead): Promise<void>;
  hash(value: string): Promise<string>;
  newId(): string;
  /** Offer signing: the stored file, its sha256, and the signature page added with pdf-lib. */
  download(path: string): Promise<Uint8Array | null>;
  sha256(bytes: Uint8Array): Promise<string>;
  stampOffer(original: Uint8Array, signature: Signature): Promise<Uint8Array>;
  now(): Date;
  /** The Geoscape lookup (searchAddresses with the function's key). Absent or failing: the page falls back to typing. */
  searchAddress?(query: string): Promise<{ kind: "ok"; suggestions: unknown[]; attribution: string } | { kind: "unavailable"; reason: string }>;
  /** CONTACT-VERIFY: emails the code that confirms the email of a person who came by the text link. */
  sendCodeEmail?(to: string, name: string, code: string): Promise<boolean>;
  newCode?(): string;
  /** STAFF-BULK-SCAN: which document a file is (the student bulk upload's detector, document-classify's); nothing is stored. */
  // rule-policy: technical staff-bulk-scan 2026-12-09 owner (STAFF-BULK-SCAN): staff link document scan; no configurable value.
  detectType?(file: { bytes: Uint8Array; mime: string; filename: string }): Promise<{ type: string } | { error: string; status: number }>;
  /** Auth admin: sets the password the person chose and confirms their email. Never logged. */
  setPassword?(userId: string, password: string): Promise<{ error: string | null }>;
}

/** What is wrong with a chosen password (null = fine). The same rule is shown on the page. */
export function passwordProblem(password: unknown, email = ""): string | null {
  if (typeof password !== "string" || password.length < PASSWORD_MIN) return `Choose a password of at least ${PASSWORD_MIN} characters.`;
  if (password.length > PASSWORD_MAX) return `Choose a password of at most ${PASSWORD_MAX} characters.`;
  if (/skyline|slit/i.test(password)) return "Please avoid using the organisation name in your password.";
  void email;
  return null;
}

const TOKEN = /^[A-Za-z0-9_-]{40,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const linkInvalid = (): OnboardingResult => ({ status: 403, body: { error: LINK_INVALID, code: "link_invalid" } });
const bad = (error: string, field?: string): OnboardingResult => ({ status: 400, body: field ? { error, field } : { error } });

/** Maps a database refusal to an answer: the link failure is always the same neutral text; rule failures show their message. */
function fromDb(error: { code?: string; message?: string }): OnboardingResult {
  if (error.code === "28000") return linkInvalid();
  if (["23514", "22023", "P0002", "23505"].includes(error.code ?? "")) return bad(error.message || "That could not be saved.");
  return { status: 500, body: { error: "Something went wrong. Please try again shortly." } };
}

/** The file kind from its CONTENT (the shared rule): PDF, PNG or JPEG only. */
export function sniffDocument(_filename: string, bytes: Uint8Array): { mime: string; ext: string } | null {
  const kind = sniffDocumentKind(bytes.subarray(0, 8));
  return kind ? { mime: DOCUMENT_MIME[kind], ext: kind } : null;
}

/**
 * The details as the page holds them: every known key of the patch as text (null = blank), the citizenship answer as a boolean
 * or null. Unknown keys are dropped; a wrong type is a problem.
 */
function readPatch(patch: Record<string, unknown>): { details: StaffDetails; keys: StaffField[] } | { problem: string; field: string } {
  const details: StaffDetails = { ...EMPTY_STAFF_DETAILS };
  const keys: StaffField[] = [];
  for (const field of STAFF_FIELDS) {
    if (!(field in patch)) continue;
    const value = patch[field];
    if (field === "is_australian_citizen") {
      if (value !== null && typeof value !== "boolean") return { problem: "Tell us whether you are an Australian citizen.", field };
      details.is_australian_citizen = value as boolean | null;
    } else {
      if (value !== null && typeof value !== "string") return { problem: `Check the ${field.replace(/_/g, " ")} field.`, field };
      details[field as StaffTextField] = (value as string | null) ?? "";
    }
    keys.push(field);
  }
  return { details, keys };
}

export function safeDocumentName(name: string): string {
  // eslint-disable-next-line no-control-regex -- strip control characters from a user-supplied file name
  const base = name.split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 255);
  return base || "document";
}

export async function handleOnboarding(req: OnboardingRequest, deps: OnboardingDeps): Promise<OnboardingResult> {
  if (!(ACTIONS as readonly string[]).includes(req.action)) return bad("Unknown action.");
  const action = req.action as OnboardingAction;
  const ipKey = await deps.hash(req.ip ?? "anonymous");
  const badBucket = `staff-onboarding:bad:ip:${ipKey}`;
  // Guessing links: after BAD_LINK_LIMIT invalid-link answers in the window, this IP gets nothing but 429 until it passes.
  if ((await deps.rateCount(badBucket, BAD_LINK_WINDOW)) >= BAD_LINK_LIMIT) {
    return { status: 429, body: { error: "Please wait a few minutes before trying again." }, headers: { "Retry-After": String(BAD_LINK_WINDOW) } };
  }
  if (!(await deps.takeRateLimit(`staff-onboarding:ip:${ipKey}`, 300, 600))) {
    return { status: 429, body: { error: "Please wait a few minutes before trying again." }, headers: { "Retry-After": "600" } };
  }
  if (action === "documents_link") return documentsLink(req, deps);
  const result = await handleLink(action, req, deps);
  if (result.body.code === "link_invalid") await deps.takeRateLimit(badBucket, BAD_LINK_LIMIT, BAD_LINK_WINDOW);
  return result;
}

/**
 * STAFF-OFFER-FULL-PART-TIME: the signed-in person whose offer is signed opens the document wizard. A new private link is made here
 * (32 random bytes, base64url, as every emailed link); only its sha256 goes to the database (hr_svc_staff_documents_link), and the
 * token comes back to this person alone for /staff/onboard#t=. Nothing is emailed.
 */
async function documentsLink(req: OnboardingRequest, deps: OnboardingDeps): Promise<OnboardingResult> {
  if (!req.session) return { status: 401, body: { error: "Sign in to add your documents." } };
  if (!(await deps.takeRateLimit(`staff-onboarding:docs-link:${req.session.userId}`, 20, 3600))) {
    return { status: 429, body: { error: "Please wait a while before trying again." }, headers: { "Retry-After": "3600" } };
  }
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const { data, error } = await deps.rpc("hr_svc_staff_documents_link", { p_user: req.session.userId, p_hash: await deps.hash(token) });
  if (error) return error.code === "28000" ? { status: 404, body: { error: "There are no documents to add for this login.", code: "no_documents" } } : fromDb(error);
  // OFFER-SIGN-LAST: the documents are already in and the offer waits: no link was made; the person signs on My HR.
  if ((data as { purpose?: string } | null)?.purpose === "sign") return { status: 200, body: { purpose: "sign" } };
  return { status: 200, body: { token, ...(data as Record<string, unknown>) } };
}

/** STAFF-BULK-SCAN: the staff document step each detected type belongs to ("" = not one the staff link asks for). */
export const STAFF_STEP_OF: Record<string, string> = {
  Passport: "passport", "Australian Visa": "visa", Visa: "visa", "Driving Licence": "licence", Academic: "academic",
  "English Evidence": "english", PTE: "english", "Health Insurance": "", Other: "", Unclear: "",
};

const SESSION_ACTIONS: readonly OnboardingAction[] = ["offer_open", "offer_view_url", "offer_sign", "offer_decline", "my_document_url"];

const CONTACT_GATED: readonly OnboardingAction[] = ["account_setup", "submit", "offer_sign"];
const EMAIL_UNCONFIRMED = { error: "Confirm your email with the code we send you first.", code: "email_unconfirmed" };

async function handleLink(action: OnboardingAction, req: OnboardingRequest, deps: OnboardingDeps): Promise<OnboardingResult> {
  let link: string;
  let contact: { subject: string; emailPending: boolean; emailTo: string | null } | null = null;
  const hasToken = typeof req.token === "string" && req.token !== "";
  if (!hasToken && req.session && SESSION_ACTIONS.includes(action)) {
    // Signed in: the database resolves this user to their own record. Nobody else's offer or document can be reached this way.
    if (action === "my_document_url") {
      const id = typeof req.fields.id === "string" && UUID.test(req.fields.id) ? req.fields.id : null;
      if (!id) return bad("Document not found.");
      const { data, error } = await deps.rpc("hr_svc_staff_document_path", { p_user: req.session.userId, p_doc: id });
      if (error) return error.code === "P0002" ? { status: 404, body: { error: "Document not found." } } : fromDb(error);
      const url = await deps.signedUrl(String(data), 300);
      return url ? { status: 200, body: { url } } : { status: 500, body: { error: "The document could not be opened." } };
    }
    const session = await deps.rpc("hr_svc_staff_session", { p_user: req.session.userId });
    if (session.error) return session.error.code === "28000" ? { status: 404, body: { error: NO_OFFER, code: "no_offer" } } : fromDb(session.error);
    link = String(session.data);
  } else {
    if (action === "my_document_url") return { status: 401, body: { error: "Sign in to open your documents." } };
    if (typeof req.token !== "string" || !TOKEN.test(req.token)) return linkInvalid();
    link = await deps.hash(req.token);
    // CONTACT-VERIFY (2026-11-26): the text carries its own link (an alias of the emailed one). Opened from the text, the mobile is
    // proven and the email is confirmed with a code before the password, the documents or the signature (CONTACT_GATED below).
    const opened = await deps.rpc("link_opened", { p_hash: link });
    const state = opened.error ? null : opened.data as { scope?: string; subject?: string; base?: string; emailPending?: boolean; emailTo?: string | null } | null;
    if (state?.scope === "staff" && state.subject) {
      link = String(state.base ?? link);
      contact = { subject: state.subject, emailPending: state.emailPending === true, emailTo: state.emailTo ?? null };
    }
  }
  if (action === "address_search") {
    // Its own allowance (the student search's: 40 a minute), so typing an address never uses up the link's other calls.
    if (!(await deps.takeRateLimit(`staff-onboarding:link:address:${link}`, ADDRESS_SEARCH_LIMIT, 60))) {
      return { status: 429, body: { ok: false, error: "Too many address searches. Please wait a moment." }, headers: { "Retry-After": "60" } };
    }
  } else {
    // rule-policy: security staff-bulk-scan 2026-12-09 owner (STAFF-BULK-SCAN): scans share the upload allowance size (60 an hour per link), in their own bucket.
    const perLink = action === "upload" || action === "classify" ? 60 : 600;
    const bucket = action === "upload" ? "upload" : action === "classify" ? "classify" : "any";
    // rule-policy: security staff-bulk-scan 2026-12-09 owner (STAFF-BULK-SCAN): the per-link hourly allowance, as before.
    if (!(await deps.takeRateLimit(`staff-onboarding:link:${bucket}:${link}`, perLink, 3600))) {
      return { status: 429, body: { error: "Please wait a while before trying again." }, headers: { "Retry-After": "3600" } };
    }
  }
  const call = async (name: string, args: Record<string, unknown> = {}) => deps.rpc(name, { p_token_hash: link, ...args });
  const view = async (name: string, args: Record<string, unknown> = {}): Promise<OnboardingResult> => {
    const { data, error } = await call(name, args);
    return error ? fromDb(error) : { status: 200, body: { view: data } };
  };
  const docId = (): string | null => (typeof req.fields.id === "string" && UUID.test(req.fields.id) ? req.fields.id : null);
  if (contact?.emailPending && CONTACT_GATED.includes(action)) return { status: 403, body: { ...EMAIL_UNCONFIRMED, emailTo: contact.emailTo } };
  const withContact = (result: OnboardingResult): OnboardingResult => result.status === 200 && contact
    ? { ...result, body: { ...result.body, contact: { emailPending: contact.emailPending, emailTo: contact.emailTo } } } : result;

  switch (action) {
    case "contact_code_send": {
      if (!contact?.emailPending) return bad("There is nothing to confirm.");
      if (!deps.sendCodeEmail || !deps.newCode) return { status: 503, body: { error: "A code cannot be sent right now." } };
      const code = deps.newCode();
      const issued = await deps.rpc("link_code_issue", { p_scope: "staff", p_subject: contact.subject, p_code: code });
      if (issued.error) return { status: 429, body: { error: issued.error.message ?? "A code could not be sent." } };
      const to = String((issued.data as { to?: string }).to ?? "");
      const person = await deps.rpc("link_person", { p_scope: "staff", p_subject: contact.subject });
      if (!(await deps.sendCodeEmail(to, String((person.data as { name?: string } | null)?.name ?? ""), code))) return { status: 502, body: { error: "The code could not be emailed. Try again in a minute." } };
      return { status: 200, body: { sent: true, to: contact.emailTo } };
    }
    case "contact_code_verify": {
      if (!contact?.emailPending) return { status: 200, body: { ok: true } };
      const checked = await deps.rpc("link_code_verify", { p_scope: "staff", p_subject: contact.subject, p_code: String(req.fields.code ?? "").replace(/\D/g, "").slice(0, 6) });
      if (checked.error) return fromDb(checked.error);
      return { status: 200, body: checked.data as Record<string, unknown> };
    }
    case "account_open": {
      const { data, error } = await call("hr_svc_account_open");
      if (error) return fromDb(error);
      const view = data as { name: string; firstName: string; email: string; expiresAt: string };
      return withContact({ status: 200, body: { view: { name: view.name, firstName: view.firstName, email: view.email, expiresAt: view.expiresAt }, passwordMin: PASSWORD_MIN } });
    }
    case "account_start": {
      // STAFF-PASSWORD-AFTER-WIZARD (owner 2026-12-21): the sign-in link opens the offer and the wizard first; the password is
      // chosen on the wizard's last screen with the same (still unused) link. Two fresh links for this person, never emailed.
      const make = () => { const b = new Uint8Array(32); crypto.getRandomValues(b); return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
      const offerToken = make(), docsToken = make();
      const { data, error } = await call("hr_svc_account_start", { p_offer_hash: await deps.hash(offerToken), p_docs_hash: await deps.hash(docsToken) });
      if (error) return fromDb(error);
      const d = data as { purpose: string; offer: boolean; firstName: string; email: string };
      // rule-policy: technical staff-password-after-wizard 2026-12-21 owner: a wizard link only while the wizard has something to fill; no configurable value.
      const wizard = d.purpose === "documents" || d.purpose === "reupload";
      return withContact({ status: 200, body: { purpose: d.purpose, firstName: d.firstName, email: d.email, ...(d.offer ? { offerToken } : {}), ...(wizard ? { token: docsToken } : {}) } });
    }
    case "account_setup": {
      if (!deps.setPassword) return { status: 503, body: { error: "Passwords cannot be set here." } };
      // The link is checked first (one neutral answer when it is not usable), then the password, then Auth, then the link is used up.
      const opened = await call("hr_svc_account_open");
      if (opened.error) return fromDb(opened.error);
      const account = opened.data as { email: string; authUserId: string };
      const problem = passwordProblem(req.fields.password, account.email);
      if (problem) return bad(problem, "password");
      const set = await deps.setPassword(account.authUserId, req.fields.password as string);
      if (set.error) {
        return /weak|pwned|leaked|compromised|should contain|at least/i.test(set.error)
          ? bad("That password is too easy to guess or has appeared in a data breach. Choose a different one.", "password")
          : { status: 503, body: { error: "The password could not be saved. Please try again." } };
      }
      const done = await call("hr_svc_account_done");
      if (done.error) return fromDb(done.error);
      return { status: 200, body: { ok: true, email: account.email } };
    }
    case "offer_open": {
      const { data, error } = await call("hr_svc_offer_open");
      return error ? fromDb(error) : withContact({ status: 200, body: { view: data, consent: OFFER_CONSENT } });
    }
    case "offer_view_url": {
      const which = req.fields.which === "signed" ? "signed" : "offer";
      const { data, error } = await call("hr_svc_offer_path", { p_which: which });
      if (error) return fromDb(error);
      const url = await deps.signedUrl(String(data), 300);
      return url ? { status: 200, body: { url } } : { status: 500, body: { error: "The offer could not be opened." } };
    }
    case "offer_sign": return signOffer(req, deps, call);
    case "documents_link": return documentsLink(req, deps); // handled before the link check; here for completeness
    case "offer_decline": {
      // STAFF-OFFER-FULL-PART-TIME: the person turns the offer down (an optional reason, kept on their record for HR).
      const reason = String(req.fields.reason ?? "").replace(/\s+/g, " ").trim();
      if (reason.length > 1000) return bad("Keep the reason under 1000 characters.", "reason");
      if (req.fields.confirm !== true) return bad("Confirm that you want to decline the offer.", "confirm");
      const { data, error } = await call("hr_svc_offer_decline", { p_reason: reason });
      return error ? fromDb(error) : { status: 200, body: { view: data, declined: true } };
    }
    case "open": return withContact(await view("hr_svc_onboarding_open"));
    case "submit": return view("hr_svc_onboarding_submit");
    case "save": {
      const patch = req.fields.patch;
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) return bad("Nothing to save.");
      const read = readPatch(patch as Record<string, unknown>);
      if ("problem" in read) return bad(read.problem, read.field);
      if (!read.keys.length) return bad("Nothing to save.");
      // The address and visa rules look at the country and the citizenship answer already saved, when the patch does not carry them.
      const details = read.details;
      if (!read.keys.includes("address_country") || !read.keys.includes("is_australian_citizen")) {
        const current = await call("hr_svc_onboarding_open");
        if (current.error) return fromDb(current.error);
        const profile = ((current.data as { profile?: Record<string, unknown> } | null)?.profile ?? {}) as Record<string, unknown>;
        if (!read.keys.includes("address_country")) details.address_country = String(profile.address_country ?? "");
        if (!read.keys.includes("is_australian_citizen")) details.is_australian_citizen = typeof profile.is_australian_citizen === "boolean" ? profile.is_australian_citizen : null;
      }
      const problem = staffProblems(details, read.keys, false, deps.now())[0];
      if (problem) return bad(problem.message, problem.field);
      const clean: Record<string, string | boolean | null> = {};
      for (const key of read.keys) clean[key] = key === "is_australian_citizen" ? details.is_australian_citizen : normalizeStaffField(key, details, deps.now());
      return view("hr_svc_onboarding_save", { p_patch: clean });
    }
    case "answers": {
      // STUDIO-FORMS-REST: the questions SLIT added to the form; the database knows this person's version and checks every answer against it.
      const answers = req.fields.answers;
      if (!answers || typeof answers !== "object" || Array.isArray(answers)) return bad("Nothing to save.");
      const given = Object.entries(answers as Record<string, unknown>);
      if (!given.length || given.length > 100 || given.some(([key, value]) => !/^x_[a-z_]{1,50}$/.test(key) || typeof value !== "string" || value.length > 4000)) return bad("Check your answers.");
      return view("hr_svc_onboarding_answers_save", { p_answers: Object.fromEntries(given) });
    }
    case "address_search": {
      // The link must be this person's open documents link (the database says so on every call).
      const opened = await call("hr_svc_onboarding_open");
      if (opened.error) return fromDb(opened.error);
      const state = (opened.data ?? {}) as { readOnly?: boolean; mode?: string };
      if (state.readOnly !== false || state.mode !== "documents") return bad("This has already been sent and can no longer be changed.");
      const q = typeof req.fields.q === "string" ? req.fields.q.trim().slice(0, 200) : "";
      if (q.length < ADDRESS_SEARCH_MIN) return { status: 200, body: { ok: true, suggestions: [] } };
      const found = deps.searchAddress ? await deps.searchAddress(q).catch(() => ({ kind: "unavailable" as const, reason: "error" })) : { kind: "unavailable" as const, reason: "not_configured" };
      // A provider fault or exhausted quota: "unavailable", and the page falls back to typing. Never the reason, the key or the query.
      if (found.kind === "unavailable") return { status: 503, body: { ok: false, unavailable: true } };
      return { status: 200, body: { ok: true, suggestions: found.suggestions, attribution: found.attribution } };
    }
    case "bank_save": {
      const raw = req.fields.bank;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return bad("Enter your bank details.");
      const input = raw as Record<string, unknown>;
      const text = (key: string) => (typeof input[key] === "string" ? (input[key] as string) : "");
      const bank = { accountName: text("accountName").trim(), bsb: bankDigits(text("bsb")), accountNumber: bankDigits(text("accountNumber")) };
      const problems = bankProblems(bank);
      const first = (["accountName", "bsb", "accountNumber"] as const).find((key) => problems[key]);
      if (first) return bad(problems[first]!, first);
      return view("hr_svc_onboarding_bank_save", { p_bank: { ...bank, bankName: text("bankName").trim().slice(0, 100) } });
    }
    case "expiry": {
      const id = docId();
      const expiry = String(req.fields.expiryDate ?? "");
      if (!id) return bad("Document not found.");
      if (!DATE.test(expiry)) return bad("Enter a valid expiry date.", "expiryDate");
      return view("hr_svc_document_set_expiry", { p_id: id, p_expiry: expiry });
    }
    case "remove": {
      const id = docId();
      if (!id) return bad("Document not found.");
      const { data, error } = await call("hr_svc_document_remove", { p_id: id });
      if (error) return fromDb(error);
      const result = data as { removedPath?: string; view?: unknown };
      if (result.removedPath) await deps.remove([result.removedPath]);
      return { status: 200, body: { view: result.view } };
    }
    case "view_url": {
      const id = docId();
      if (!id) return bad("Document not found.");
      const { data, error } = await call("hr_svc_document_path", { p_id: id });
      if (error) return fromDb(error);
      const url = await deps.signedUrl(String(data), 300);
      return url ? { status: 200, body: { url } } : { status: 500, body: { error: "The document could not be opened." } };
    }
    case "extract": {
      const id = docId();
      if (!id) return bad("Document not found.");
      const { data, error } = await call("hr_svc_document_for_extraction", { p_id: id });
      if (error) return fromDb(error);
      const doc = data as DocumentToRead;
      // STAFF-CODES-OWN-REQUEST (owner 2026-12-21): an academic record is read here, in this request, and the outcome (done or failed) is
      // recorded before it answers; reading it in the upload's background could outlast the function and leave it "processing".
      // STAFF-READ-IN-REQUEST (owner 2026-12-21: a driving licence stayed "Almost there"): every read document is read in this
      // request too, not only academic records, so a reading always ends as done or failed.
      if (staffDocumentIsRead(doc.category)) { if (deps.readNow) await deps.readNow(doc); else deps.scheduleExtraction(doc); }
      return view("hr_svc_onboarding_open");
    }
    case "classify": {
      // STAFF-BULK-SCAN (owner 2026-12-09: "let it get scanned like the student's"): the bulk upload asks which document a file is,
      // with the student's detector. Only this person's open documents link may ask; the file is read, never stored, and only its
      // type comes back (the upload then checks it again against the document it is attached to).
      const opened = await call("hr_svc_onboarding_open");
      if (opened.error) return fromDb(opened.error);
      const state = (opened.data ?? {}) as { readOnly?: boolean; mode?: string };
      if (state.readOnly !== false || state.mode !== "documents") return bad("This has already been sent and can no longer be changed.");
      const file = req.file;
      if (!file) return bad("Choose a file to upload.", "file");
      const early = documentFileProblem(file, undefined, documentRulesKept.value);
      if (early) return bad(early, "file");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const problem = documentFileProblem(file, bytes.subarray(0, 8), documentRulesKept.value);
      const kind = problem ? null : sniffDocument(file.name, bytes);
      if (problem || !kind) return bad(problem || "Only PDF, JPG, and PNG documents are supported.", "file");
      // rule-policy: technical staff-bulk-scan 2026-12-09 owner (STAFF-BULK-SCAN): the detected type and its staff step; no configurable value.
      if (!deps.detectType) return { status: 503, body: { error: "Scanning is unavailable." } };
      // rule-policy: technical staff-bulk-scan 2026-12-09 owner (STAFF-BULK-SCAN): the detected type and its staff step; no configurable value.
      const found = await deps.detectType({ bytes, mime: kind.mime, filename: file.name }).catch(() => ({ error: "Scanning is unavailable.", status: 503 }));
      // rule-policy: technical staff-bulk-scan 2026-12-09 owner (STAFF-BULK-SCAN): the detected type and its staff step; no configurable value.
      if ("error" in found) return found.status === 422 ? { status: 200, body: { type: "Unclear", step: "" } } : { status: 503, body: { error: "Scanning is unavailable." } };
      return { status: 200, body: { type: found.type, step: STAFF_STEP_OF[found.type] ?? "" } };
    }
    case "upload": {
      const category = String(req.fields.category ?? "");
      const expiry = String(req.fields.expiryDate ?? "");
      const replaces = String(req.fields.replaces ?? "");
      if (expiry && !DATE.test(expiry)) return bad("Enter a valid expiry date.", "expiryDate");
      if (replaces && !UUID.test(replaces)) return bad("Document not found.");
      const file = req.file;
      if (!file) return bad("Choose a file to upload.", "file");
      // The shared document rule: size, then name and declared type, then content (the same three messages as the page).
      const early = documentFileProblem(file, undefined, documentRulesKept.value);
      if (early) return bad(early, "file");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const problem = documentFileProblem(file, bytes.subarray(0, 8), documentRulesKept.value);
      const kind = problem ? null : sniffDocument(file.name, bytes);
      if (problem || !kind) return bad(problem || "Only PDF, JPG, and PNG documents are supported.", "file");
      // The database decides first whether this link may upload this type now; nothing is stored when it may not.
      const target = await call("hr_svc_upload_target", { p_category: category, p_replaces: replaces || null });
      if (target.error) return fromDb(target.error);
      const { profileId, folder } = target.data as { profileId: string; folder: string };
      const ownership = await deps.checkOwnership({ category, bytes, mime: kind.mime, filename: file.name }, profileId);
      if (!ownership.ok) return { status: ownership.status, body: { error: ownership.error, field: "file" } };
      const path = `${profileId}/${folder}/validated-${deps.newId()}.${kind.ext}`;
      const stored = await deps.upload(path, bytes, kind.mime);
      if (stored.error) return { status: 503, body: { error: "The upload failed. Please try again." } };
      if (!(await deps.recordCategory(path, category, ownership.passportId))) {
        await deps.remove([path]);
        return { status: 503, body: { error: "The file could not be verified. Please try again.", field: "file" } };
      }
      const added = await call("hr_svc_document_add", {
        p_category: category, p_path: path, p_filename: safeDocumentName(file.name), p_mime: kind.mime, p_size: bytes.length,
        p_expiry: expiry || null, p_replaces: replaces || null,
      });
      if (added.error) { await deps.remove([path]); return fromDb(added.error); }
      const result = added.data as { id: string; replacedPaths?: string[]; view?: unknown };
      if (result.replacedPaths?.length) await deps.keep?.(result.replacedPaths, profileId); // KEEP-REPLACED-FILES
      // STAFF-CODES-OWN-REQUEST: an academic record waits for the page's extract call (its own request); the others are read in the background as before.
      if (staffDocumentIsRead(category) && !deps.readNow) deps.scheduleExtraction({ id: result.id, category, filename: safeDocumentName(file.name), mimeType: kind.mime, storagePath: path });
      return { status: 200, body: { view: result.view, id: result.id } };
    }
  }
}

type Call = (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;

/** A drawn signature: null when none was sent, false when it is not a PNG of a sensible size, else its bytes. */
function drawnSignature(value: unknown): Uint8Array | null | false {
  if (value === undefined || value === null || value === "") return null;
  const text = typeof value === "string" ? value.replace(/^data:image\/png;base64,/, "") : "";
  if (!/^[A-Za-z0-9+/]+=*$/.test(text) || text.length < 100 || text.length > 400_000) return false;
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 ? bytes : false;
}

async function signOffer(req: OnboardingRequest, deps: OnboardingDeps, call: Call): Promise<OnboardingResult> {
  const name = String(req.fields.name ?? "").replace(/\s+/g, " ").trim();
  // eslint-disable-next-line no-control-regex -- a signature name never carries control characters
  if (!name || name.length > 200 || /[\u0000-\u001f\u007f<>]/.test(name)) return bad("Type your full name to sign.", "name");
  if (req.fields.consent !== true) return bad("Tick the box to agree.", "consent");
  // OFFER-SIGNATURES (owner 2026-11-24): the signature the employee drew (PNG, base64, as the signature pad saves it); optional.
  const image = drawnSignature(req.fields.signature);
  if (image === false) return bad("Your signature could not be used. Clear it and draw it again.", "signature");
  // SIGN-INSIDE-CONTRACT (owner 2026-12-22): initials for every page (1 to 6 letters); required when the contract has initials boxes.
  const initials = String(req.fields.initials ?? "").replace(/\s+/g, " ").trim();
  // rule-policy: technical sign-inside-contract 2026-12-22 owner (SIGN-INSIDE-CONTRACT): initials are letters (and dots), at most 6; no configurable value.
  if (initials && !/^[\p{L}][\p{L}. -]{0,5}$/u.test(initials)) return bad("Type your initials (letters only, up to 6).", "initials");
  const offer = await call("hr_svc_offer_file");
  if (offer.error) return fromDb(offer.error);
  const file = offer.data as { profileId: string; offerId: string; path: string; sha256: string; filename: string };
  const original = await deps.download(file.path);
  // The file must be exactly the one the admin uploaded and sent.
  if (!original || (await deps.sha256(original)) !== file.sha256) return { status: 500, body: { error: "The offer letter could not be checked. Please contact us." } };
  const signedAt = deps.now().toISOString();
  let signed: Uint8Array;
  try {
    signed = await deps.stampOffer(original, { signerName: name, signedAt, ip: req.ip, userAgent: (req.userAgent ?? "").slice(0, 500) || null, consent: OFFER_CONSENT,
      offerFilename: file.filename, offerSha256: file.sha256, image, initials: initials || null });
  } catch (error) {
    // rule-policy: technical sign-inside-contract 2026-12-22 owner (SIGN-INSIDE-CONTRACT): display / design data; no configurable value.
    if (error instanceof Error && error.message === OFFER_INITIALS_REQUIRED) return bad("Add your initials to every page of the contract.", "initials");
    return { status: 500, body: { error: "The offer could not be signed. Please contact us." } };
  }
  const signedSha = await deps.sha256(signed);
  const path = `${file.profileId}/offer/signed-${deps.newId()}.pdf`;
  const stored = await deps.upload(path, signed, "application/pdf");
  if (stored.error) return { status: 503, body: { error: "Signing failed. Please try again." } };
  const recorded = await call("hr_svc_offer_sign", { p_offer: file.offerId, p_signer_name: name, p_consent_text: OFFER_CONSENT, p_ip: req.ip,
    p_user_agent: (req.userAgent ?? "").slice(0, 500) || null, p_signed_path: path, p_signed_sha256: signedSha });
  if (recorded.error) { await deps.remove([path]); return fromDb(recorded.error); }
  return { status: 200, body: { view: recorded.data, consent: OFFER_CONSENT } };
}
