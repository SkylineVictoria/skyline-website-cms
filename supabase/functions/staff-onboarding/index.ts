// Staff onboarding by emailed link (verify_jwt = false; the link token is the only credential). JSON actions, or
// multipart/form-data for `upload`. The rules and their order live in core.ts; every database call is service-role only and
// re-checks the link (hr_svc_*). Document reading (Passport, Visa, English, Driving Licence) runs after the response with the
// shared reader (reader.ts) and fills only EMPTY details; without provider settings it records
// "unavailable" and the person types their details. Responses are never cached and send no referrer.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { backendConfiguration } from "../_shared/config.ts";
import { createDocumentCategoryCheck, createDocumentTypeDetector } from "../_shared/document-extraction/classify.ts";
import { checkDocumentOwnership } from "../_shared/document-ownership.ts";
import { recordDocumentCategory } from "../_shared/validated-document-storage.ts";
import { createDocumentExtractionProvider } from "../_shared/document-extraction/select.ts";
import { STAFF_BANK_CATEGORY, STAFF_CODES_CATEGORY, STAFF_MATRIX_CATEGORY, STAFF_READER_CATEGORY, readerFetch, runStaffBankReading, runStaffCodesReading, runStaffExtraction, runStaffOtherReading } from "./reader.ts";
import { createBankDetailsReader } from "../_shared/bank-details.ts";
import { createTrainerMatrixReader, createTrainingCodeReader } from "../_shared/training-codes.ts";
import { MAX_REQUEST_BYTES, handleOnboarding, setDocumentMaxBytes, setPasswordMin, type DocumentToRead } from "./core.ts";
import { setStaffMinimumAge } from "../_shared/validation/staff-onboarding.ts";
import { loadRules, ruleNumber } from "../_shared/business-rules.ts";
import { setInstitutionTimeZoneFrom, TIME_ZONE_RULE } from "../_shared/time-zone.ts";
import { DOCUMENT_SIZE_MESSAGE } from "../_shared/validation/person.ts";
import { GEOSCAPE_URL, searchAddresses } from "../_shared/validation/address.ts";
import { isLocalSupabaseUrl } from "../_shared/captcha.ts";
import { HR_MAIL_ENV, drainHrOutbox } from "../_shared/hr-mail-drain.ts";
import { readHrMailConfig, selectHrMailProvider } from "../_shared/hr-mail.ts";
import { contactCodeEmail, newCode } from "../_shared/contact-links.ts";
import { loadLetterhead } from "../_shared/letterhead.ts";
// The PDF code (pdf-lib, the embedded fonts) is loaded only when an offer is signed, so the worker boots light.
const offerPdfModule = () => import("../_shared/offer-pdf.ts");

declare const EdgeRuntime: { waitUntil(task: Promise<unknown>): void };

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const providerConfig: Record<string, string> = { OPENAI_API_KEY: Deno.env.get("OPENAI_API_KEY") ?? "", OPENAI_DOCUMENT_MODEL: Deno.env.get("OPENAI_DOCUMENT_MODEL") ?? "" };
const mailEnv: Record<string, string> = { SUPABASE_URL };
for (const name of HR_MAIL_ENV) mailEnv[name] = Deno.env.get(name) ?? "";
const fetchForReader = readerFetch({ SUPABASE_URL, EF_OPENAI_API_URL: Deno.env.get("EF_OPENAI_API_URL") ?? "" });
const checkCategory = createDocumentCategoryCheck({ apiKey: providerConfig.OPENAI_API_KEY, model: providerConfig.OPENAI_DOCUMENT_MODEL, fetch: fetchForReader });
// STAFF-BULK-SCAN (owner 2026-12-09): the student bulk upload's detector (document-classify), for the staff link's bulk upload.
const detectType = createDocumentTypeDetector({ apiKey: providerConfig.OPENAI_API_KEY, model: providerConfig.OPENAI_DOCUMENT_MODEL, fetch: fetchForReader });
// TRAINER-QUALIFICATIONS-READ (owner 2026-12-19): an academic record is read for its training codes only.
const readTrainingCodes = createTrainingCodeReader({ apiKey: providerConfig.OPENAI_API_KEY, model: providerConfig.OPENAI_DOCUMENT_MODEL, fetch: fetchForReader });
const readTrainerMatrix = createTrainerMatrixReader({ apiKey: providerConfig.OPENAI_API_KEY, model: providerConfig.OPENAI_DOCUMENT_MODEL, fetch: fetchForReader });
const readBankDetails = createBankDetailsReader({ apiKey: providerConfig.OPENAI_API_KEY, model: providerConfig.OPENAI_DOCUMENT_MODEL, fetch: fetchForReader });
for (const name of ["EF_DOCUMENT_EXTRACTION_PROVIDER", "EF_DOCUMENT_EXTRACTION_ROUTES", "EF_AZURE_DOCUMENT_ENDPOINT", "EF_AZURE_DOCUMENT_API_KEY", "EF_AZURE_DOCUMENT_MODEL", "EF_AZURE_DOCUMENT_MODEL_MAP", "EF_AZURE_DOCUMENT_API_VERSION"]) providerConfig[name] = Deno.env.get(name) ?? "";

// The address search uses the SAME key and helper as the address-search function (the student form's): the key stays on the server.
const ADDRESS_KEY = Deno.env.get("EF_ADDRESS_SEARCH_GEOSCAPE_KEY") ?? "";
// LAB ONLY: EF_ADDRESS_SEARCH_API_URL sends the lookup to a mock, and only when SUPABASE_URL is local; otherwise plain fetch.
const ADDRESS_MOCK = (Deno.env.get("EF_ADDRESS_SEARCH_API_URL") ?? "").trim().replace(/\/+$/, "");
const addressFetch: typeof fetch = ADDRESS_MOCK && isLocalSupabaseUrl(SUPABASE_URL)
  ? ((input: string | URL | Request, init?: RequestInit) => fetch(String(input) === GEOSCAPE_URL ? `${ADDRESS_MOCK}/v1/verify/autocomplete/AU` : input, init)) as typeof fetch
  : fetch;

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info",
  "Access-Control-Max-Age": "600",
  "Access-Control-Expose-Headers": "Retry-After",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { ...headers, ...extra } });
const sha256 = async (value: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))].map((x) => x.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const configuration = backendConfiguration(SUPABASE_URL, SERVICE_KEY);
  if (configuration) return json(configuration, 503);
  const length = Number(req.headers.get("content-length") ?? "0");
  if (!Number.isFinite(length) || length > MAX_REQUEST_BYTES) return json({ error: DOCUMENT_SIZE_MESSAGE, field: "file" }, 413);

  let action = "", token: unknown = null, file: File | null = null;
  let fields: Record<string, unknown> = {};
  try {
    if ((req.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data")) {
      const form = await req.formData();
      action = String(form.get("action") ?? "");
      token = form.get("t");
      const f = form.get("file");
      file = f && typeof f !== "string" ? f : null;
      fields = { category: form.get("category"), expiryDate: form.get("expiryDate"), replaces: form.get("replaces") };
    } else {
      const body = (await req.json()) as Record<string, unknown>;
      action = String(body.action ?? "");
      token = body.t;
      fields = body;
    }
  } catch { return json({ error: "The request could not be read." }, 400); }

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  // Business Rules: the staff minimum age (date of birth checks) and the shortest staff password; the fixed values when unreadable.
  const rules = await loadRules(admin, ["hrms.staff_minimum_age", "auth.password_min_staff", "hrms.employee_document_max_bytes", TIME_ZONE_RULE]);
  setInstitutionTimeZoneFrom(rules);
  setStaffMinimumAge(ruleNumber(rules, "hrms.staff_minimum_age", 14));
  setPasswordMin(ruleNumber(rules, "auth.password_min_staff", 6));
  setDocumentMaxBytes(ruleNumber(rules, "hrms.employee_document_max_bytes", 10 * 1024 * 1024));
  // A signed-in person (no link token): the session is verified with Auth; the anon key and expired or forged tokens give no session.
  let session: { userId: string } | null = null;
  const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if ((token === null || token === undefined || token === "") && bearer && bearer.split(".").length === 3) {
    const { data, error } = await admin.auth.getUser(bearer);
    if (!error && data?.user?.id && data.user.email_confirmed_at) session = { userId: data.user.id };
  }
  const bucket = admin.storage.from("staff-documents");
  const staffOwnership = checkDocumentOwnership(admin, "staff-documents", checkCategory);
  let readFirstName: string | null | undefined;
  const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

  const portFor = (doc: DocumentToRead) => ({
      apply: async (status: string, extracted: Record<string, string>, message?: string) => {
        const { error } = await admin.rpc("hr_staff_document_apply_extraction", { p_doc: doc.id, p_status: status, p_extracted: extracted, p_error: message ?? null });
        if (error) throw new Error("persistence");
      },
      download: async () => {
        const { data } = await bucket.download(doc.storagePath);
        return data ? new Uint8Array(await data.arrayBuffer()) : null;
      },
    });
  // STAFF-CODES-OWN-REQUEST / STAFF-READ-IN-REQUEST (owner 2026-12-21): a document is read in the extract call itself and its
  // outcome (done or failed) recorded before the call answers; background reading could outlast the function.
  const readTask = (doc: DocumentToRead) => {
    const port0 = portFor(doc);
    // TRAINER-MATRIX (owner 2026-12-21): a trainer's Other file is read for a trainer matrix.
    // STAFF-BANK-FROM-ANY-DOCUMENT (owner 2026-12-22): ...and for a bank account while the person has none (an invoice filed as Other).
    if (doc.category === STAFF_MATRIX_CATEGORY) return runStaffOtherReading(doc, readTrainerMatrix, readBankDetails, {
      needed: async () => { const { data, error } = await admin.rpc("hr_staff_document_needs_bank", { p_doc: doc.id }); return !error && data === true; },
      store: async (bank) => { const { data, error } = await admin.rpc("hr_staff_document_apply_bank", { p_doc: doc.id, p_bank: bank }); if (error) throw new Error("persistence"); return String(data ?? ""); },
    }, port0)
      .catch(async () => { try { await port0.apply("failed", {}, "Reading the document stopped unexpectedly."); } catch { /* stays pending */ } });
    // STAFF-BANK-FROM-DOCUMENT (owner 2026-12-22): a bank document is read for the bank account, stored encrypted by the database.
    if (doc.category === STAFF_BANK_CATEGORY) return runStaffBankReading(doc, readBankDetails, async (bank) => {
      const { data, error } = await admin.rpc("hr_staff_document_apply_bank", { p_doc: doc.id, p_bank: bank });
      if (error) throw new Error("persistence");
      return String(data ?? "");
    }, port0).catch(async () => { try { await port0.apply("failed", {}, "Reading the document stopped unexpectedly."); } catch { /* stays pending */ } });
    const codesOnly = doc.category === STAFF_CODES_CATEGORY;
    const selection = codesOnly ? { provider: null } : createDocumentExtractionProvider(providerConfig, { category: STAFF_READER_CATEGORY[doc.category], fetch: fetchForReader });
    const port = portFor(doc);
    return (codesOnly ? runStaffCodesReading(doc, readTrainingCodes, port) : runStaffExtraction(doc, selection.provider, port, AbortSignal.timeout(110_000)))
      .catch(async () => { try { await port.apply("failed", {}, "Reading the document stopped unexpectedly. Try again or enter your details yourself."); } catch { /* stays pending */ } });
  };
  const readNow = async (doc: DocumentToRead) => { await readTask(doc); };
  const scheduleExtraction = (doc: DocumentToRead) => { EdgeRuntime.waitUntil(readTask(doc)); };

  const userAgent = req.headers.get("user-agent");
  const result = await handleOnboarding({ action, token, ip, userAgent, fields, file, session }, {
    takeRateLimit: async (b, limit, windowSeconds) => {
      const { data, error } = await admin.rpc("public_assistant_take_rate_limit", { p_bucket: b, p_limit: limit, p_window_seconds: windowSeconds });
      return !error && data === true; // a failed limiter fails closed
    },
    rateCount: async (b, windowSeconds) => {
      const { data, error } = await admin.rpc("hr_svc_rate_count", { p_bucket: b, p_window_seconds: windowSeconds });
      return error ? Number.MAX_SAFE_INTEGER : Number(data ?? 0); // an unreadable counter fails closed
    },
    rpc: async (name, args) => { const { data, error } = await admin.rpc(name, args); return { data, error: error ? { code: error.code, message: error.message } : null }; },
    upload: async (path, bytes, contentType) => { const { error } = await bucket.upload(path, bytes, { contentType, upsert: false }); return { error: error ? error.message : null }; },
    remove: async (paths) => { if (paths.length) await bucket.remove(paths); },
    keep: async (paths, ref) => { for (const p of paths) await admin.rpc("kept_file_add", { p_bucket: "staff-documents", p_path: p, p_source: "onboarding_document", p_ref: ref }); },
    signedUrl: async (path, seconds) => { const { data } = await bucket.createSignedUrl(path, seconds); return data?.signedUrl ?? null; },
    // PASSPORT-NAME-ONLY: the first name a passport upload read goes with its receipt (deps are built per request).
    checkOwnership: async (document, owner) => { const result = await staffOwnership(document, owner); if (result.ok) readFirstName = result.passportFirstName; return result; },
    recordCategory: (path, category, passportId) => recordDocumentCategory(admin, "staff-documents", path, category, passportId, readFirstName),
    scheduleExtraction,
    readNow,
    hash: sha256,
    newId: () => crypto.randomUUID(),
    download: async (path) => { const { data } = await bucket.download(path); return data ? new Uint8Array(await data.arrayBuffer()) : null; },
    sha256: async (bytes) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)))].map((x) => x.toString(16).padStart(2, "0")).join(""),
    stampOffer: async (original, signature) => (await offerPdfModule()).stampSignedOffer(original, signature, await loadLetterhead(admin)),
    now: () => new Date(),
    searchAddress: (query) => searchAddresses(query, ADDRESS_KEY, addressFetch),
    // rule-policy: technical staff-bulk-scan 2026-12-09 owner (STAFF-BULK-SCAN): the detector's answer passed on; no configurable value.
    detectType: async (file) => { const r = await detectType(file); return "error" in r ? { error: r.error, status: r.status } : { type: r.type }; },
    newCode,
    sendCodeEmail: async (to, name, code) => {
      const provider = selectHrMailProvider(mailEnv); const config = readHrMailConfig(mailEnv);
      if (!provider || !config.from) return false;
      const message = contactCodeEmail({ name, code, purpose: "continue" });
      const outcome = await provider.send({ deliveryId: `staff-contact-${crypto.randomUUID()}`, from: config.from, to, subject: message.subject, textBody: message.text, htmlBody: message.html });
      return outcome.kind === "accepted";
    },
    setPassword: async (userId, password) => {
      // CHANGE-PASSWORD: the personal link proves the person, so their choice is accepted even while an Admin had them open in Switch view.
      await admin.rpc("account_password_ticket", { p_user: userId });
      const { error } = await admin.auth.admin.updateUserById(userId, { password, email_confirm: true });
      return { error: error ? error.message : null };
    },
  });
  // Submit queues "X has uploaded documents" for the admins: send it after the response.
  // Signing queues the signed copy for the applicant and HR (with the PDF attached).
  if ((action === "submit" || action === "offer_sign" || action === "offer_decline") && result.status === 200) EdgeRuntime.waitUntil(drainHrOutbox(admin, mailEnv).catch(() => undefined));
  return json(result.body, result.status, result.headers ?? {});
});
