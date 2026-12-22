import type { SignedParts } from "../_shared/notification/signed-page.ts";
import type { ApplicationFormTemplate } from "../_shared/notification/application-form.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { backendConfiguration } from "../_shared/config.ts";
import { authorizeWorker, dispatchBatch, selectEmailProvider, setDeliveryRules, type ClaimedDelivery, type DeliveryPort } from "../_shared/notification/delivery.ts";
import { MAX_SMS_BODY_CHARS, SMS_MAX_AGE_MS, dispatchSmsBatch, selectSmsProvider, type SmsDeliveryPort } from "../_shared/notification/sms.ts";
import { loadRules, ruleNumber } from "../_shared/business-rules.ts";
import { setInstitutionTimeZoneFrom, TIME_ZONE_RULE } from "../_shared/time-zone.ts";
import { setDocumentExpiryRules } from "../_shared/validation/document-expiry.ts";
import { loadEmailBranding } from "../_shared/email-html.ts";
import { functionUrl } from "../_shared/function-region.ts";

const url = Deno.env.get("SUPABASE_URL") ?? "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const providerConfig: Record<string, string> = {};
for (const name of ["EF_NOTIFICATION_EMAIL_ENABLED", "EF_POSTMARK_SERVER_TOKEN", "EF_NOTIFICATION_SMS_ENABLED", "EF_CLICKSEND_USERNAME", "EF_CLICKSEND_API_KEY", "EF_CLICKSEND_SENDER_ID"]) providerConfig[name] = Deno.env.get(name) ?? "";

const headers = { "Content-Type": "application/json" };
const reply = (body: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { ...headers, ...extra } });
const BATCH = 10;

async function worker(authorization: string) {
  // Nothing is claimed on a channel unless it is enabled and fully configured; values are never echoed. Email and SMS are independent:
  // with neither configured the reply is the same 503 as before (naming the email variables), so existing monitoring is unchanged.
  const selection = selectEmailProvider(providerConfig);
  const smsSelection = selectSmsProvider(providerConfig);
  if (!selection.provider && !smsSelection.provider) return reply({ error: "Edge Function configuration is unavailable.", code: selection.unavailable.code, variables: selection.unavailable.variables }, 503);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  // Business Rules for texts (read only when SMS is on): the longest text and how long an unsent text may wait. The database
  // (notification_claim_sms_delivery) reads the same rules; the fixed values apply when they cannot be read.
  const smsRules = smsSelection.provider ? await loadRules(admin, ["comms.sms_max_characters", "comms.sms_unsent_expiry_hours"]) : {};
  const smsMaxChars = Math.min(918, Math.max(160, ruleNumber(smsRules, "comms.sms_max_characters", MAX_SMS_BODY_CHARS)));
  const smsMaxAgeMs = Math.max(1, ruleNumber(smsRules, "comms.sms_unsent_expiry_hours", SMS_MAX_AGE_MS / 3_600_000)) * 3_600_000;
  const smsProvider = smsSelection.provider ? selectSmsProvider(providerConfig, { maxChars: smsMaxChars }).provider : null;
  // Business Rules for the expiry notes in the submitted-application PDF (6 months / 2 years when they cannot be read).
  const expiryRules = selection.provider ? await loadRules(admin, ["admissions.document_expiry_warning_months", "admissions.english_result_valid_years",
    "comms.document_link_days", "comms.submission_pdf_attach_mib", TIME_ZONE_RULE]) : {};
  // comms.document_link_days (7) and comms.submission_pdf_attach_mib (2): the submitted-application PDF's document links and attachment size.
  setInstitutionTimeZoneFrom(expiryRules);
  if (selection.provider) await loadEmailBranding(admin); // the branded email layout (logo, colour, footer; cached per isolate)
  setDeliveryRules({ linkDays: ruleNumber(expiryRules, "comms.document_link_days", 7), attachMib: ruleNumber(expiryRules, "comms.submission_pdf_attach_mib", 2) });
  setDocumentExpiryRules({ warningMonths: ruleNumber(expiryRules, "admissions.document_expiry_warning_months", 6), englishValidYears: ruleNumber(expiryRules, "admissions.english_result_valid_years", 2) });
  const smsPort: SmsDeliveryPort = {
    claim: async () => {
      const { data, error } = await admin.rpc("notification_claim_sms_delivery");
      if (error) throw new Error("sms claim");
      const row = Array.isArray(data) ? data[0] : data;
      if (!row) return null;
      return { id: String(row.id), leaseToken: String(row.lease_token), phone: String(row.phone ?? ""), body: String(row.body ?? ""), attempt: Number(row.attempt_count ?? 1), createdAt: row.created_at ? String(row.created_at) : null };
    },
    record: async (d, outcome, messageId, errorCode, retry, delay) => {
      const { data, error } = await admin.rpc("notification_record_sms_attempt", { p_id: d.id, p_lease: d.leaseToken, p_outcome: outcome, p_message_id: messageId, p_error: errorCode, p_retry: retry, p_delay: delay });
      if (error) throw new Error("sms record");
      return data === true;
    },
  };
  const port: DeliveryPort = {
    claim: async () => {
      const { data, error } = await admin.rpc("notification_claim_delivery");
      if (error) throw new Error("claim");
      const row = Array.isArray(data) ? data[0] : data;
      if (!row) return null;
      const sender = row.sender && typeof row.sender === "object" && typeof row.sender.email === "string" && typeof row.sender.name === "string" ? { name: String(row.sender.name), email: String(row.sender.email), replyTo: typeof row.sender.replyTo === "string" ? row.sender.replyTo : undefined } : null;
      return { id: row.id, leaseToken: row.lease_token, recipientEmail: row.recipient_email, subject: row.subject, body: row.body, sender, attempt: Number(row.attempt_count ?? 1), event: typeof row.event === "string" ? row.event : undefined } satisfies ClaimedDelivery;
    },
    submission: async (d) => {
      const { data, error } = await admin.rpc("notification_delivery_submission", { p_id: d.id, p_lease: d.leaseToken });
      if (error || !data || typeof data !== "object") return null;
      const info = data as Record<string, unknown>;
      return { mode: info.mode === "link" ? "link" : "attach", link: typeof info.link === "string" ? info.link : "", reference: String(info.reference ?? ""), version: Number(info.version ?? 0), institution: String(info.institution ?? ""), submittedAt: typeof info.submittedAt === "string" ? info.submittedAt : null, snapshot: info.snapshot ?? null,
        host: typeof info.host === "string" ? info.host : null,
        recipientKind: info.recipientKind === "student" || info.recipientKind === "internal" ? info.recipientKind : "portal",
        branding: info.branding && typeof info.branding === "object" ? { logo: String((info.branding as Record<string, unknown>).logo ?? ""), primaryColor: typeof (info.branding as Record<string, unknown>).primaryColor === "string" ? String((info.branding as Record<string, unknown>).primaryColor) : null, timezone: typeof (info.branding as Record<string, unknown>).timezone === "string" ? String((info.branding as Record<string, unknown>).timezone) : null } : undefined,
        documents: Array.isArray(info.documents) ? (info.documents as Record<string, unknown>[]).map((x) => ({ category: String(x.category ?? ""), filename: String(x.filename ?? ""), bucket: String(x.bucket ?? ""), path: String(x.path ?? "") })).filter((x) => x.filename) : [] ,
        // SIGNED-APPLICATION: what was signed (no signing certificate details are returned) and whether the portal copy is still to be stored.
        signed: info.signed && typeof info.signed === "object" ? info.signed as SignedParts : null,
        studentName: typeof info.studentName === "string" ? info.studentName : "",
        storeCopy: info.storeCopy === true,
        formTemplate: info.formTemplate && typeof info.formTemplate === "object" ? info.formTemplate as ApplicationFormTemplate : null,
        institute: info.institute && typeof info.institute === "object" ? info.institute as Record<string, string> : null };
    },
    financeReport: async (d) => {
      const { data, error } = await admin.rpc("finance_report_for_delivery", { p_delivery: d.id });
      if (error) throw new Error("finance report");
      if (!data || typeof data !== "object") return null;
      const r = data as { fileName?: unknown; report?: { sheets?: unknown } };
      const sheets = Array.isArray(r.report?.sheets) ? (r.report!.sheets as Record<string, unknown>[]).map((x) => ({ name: String(x.name ?? ""),
        columns: Array.isArray(x.columns) ? (x.columns as unknown[]).map(String) : [], rows: Array.isArray(x.rows) ? (x.rows as unknown[]).filter(Array.isArray) as unknown[][] : [] })) : [];
      return { fileName: typeof r.fileName === "string" && r.fileName ? r.fileName : "finance-report.xlsx", sheets };
    },
    storeSignedCopy: async (d, contentBase64) => {
      const { error } = await admin.rpc("notification_store_signed_copy", { p_id: d.id, p_lease: d.leaseToken, p_content: contentBase64 });
      if (error) throw new Error("signed copy not stored");
    },
    signDocument: async (bucket, path, seconds) => {
      if (bucket !== "enrollment-documents") return null; // only the private application-document bucket is ever linked
      const { data, error } = await admin.storage.from(bucket).createSignedUrl(path, seconds);
      return error ? null : data?.signedUrl ?? null;
    },
    coeDocument: async (d) => {
      const { data, error } = await admin.rpc("notification_delivery_coe_document", { p_id: d.id, p_lease: d.leaseToken });
      if (error) throw new Error("coe");
      if (!data || typeof data !== "object") return null;
      const doc = data as Record<string, unknown>;
      return { kind: doc.kind === "voe" ? "voe" : "coe", sizeBytes: Number(doc.sizeBytes ?? 0), contentBase64: String(doc.contentBase64 ?? ""), reference: String(doc.reference ?? "") };
    },
    offerLetter: async (d) => {
      const { data, error } = await admin.rpc("notification_delivery_offer_letter", { p_id: d.id, p_lease: d.leaseToken });
      if (error) throw new Error("offer letter");
      if (!data || typeof data !== "object") return null;
      const letter = data as Record<string, unknown>;
      return { fileName: String(letter.fileName ?? "Offer letter.pdf"), sizeBytes: Number(letter.sizeBytes ?? 0), contentBase64: String(letter.contentBase64 ?? "") };
    },
    qualificationDocument: async (d) => {
      const { data, error } = await admin.rpc("notification_delivery_qualification_document", { p_id: d.id, p_lease: d.leaseToken });
      if (error) throw new Error("qualification document");
      if (!data || typeof data !== "object") return null;
      const doc = data as Record<string, unknown>;
      return { fileName: String(doc.fileName ?? "Document.pdf"), sizeBytes: Number(doc.sizeBytes ?? 0), contentBase64: String(doc.contentBase64 ?? "") };
    },
    scholarshipLetter: async (d) => {
      const { data, error } = await admin.rpc("notification_delivery_scholarship_letter", { p_id: d.id, p_lease: d.leaseToken });
      if (error) throw new Error("scholarship letter");
      if (!data || typeof data !== "object") return null;
      const letter = data as Record<string, unknown>;
      return { fileName: String(letter.fileName ?? "Scholarship letter.pdf"), sizeBytes: Number(letter.sizeBytes ?? 0), contentBase64: String(letter.contentBase64 ?? "") };
    },
    record: async (d, outcome, messageId, errorCode, retry, delay) => {
      const { data, error } = await admin.rpc("notification_record_attempt", { p_id: d.id, p_lease: d.leaseToken, p_outcome: outcome, p_message_id: messageId, p_error: errorCode, p_retry: retry, p_delay: delay });
      if (error) throw new Error("record");
      return data === true;
    },
  };
  try {
    const email = selection.provider ? await dispatchBatch(port, selection.provider, BATCH) : null;
    const sms = smsProvider ? await dispatchSmsBatch(smsPort, smsProvider, BATCH, Date.now, smsMaxAgeMs) : null;
    // SIGNED-PDF-TO-STUDENT: after one submitted-application PDF the rest goes to a fresh run (its own CPU time), started here.
    if (email?.more) continueInFreshRun(authorization);
    return reply({ ok: true, ...(email ?? { email: "disabled" }), sms: sms ?? "disabled" });
  } catch {
    // A claimed delivery whose outcome could not be stored becomes 'unknown' when its lease expires; it is never resent.
    return reply({ ok: false, error: "Delivery run stopped unexpectedly." }, 500);
  }
}

Deno.serve(async (request) => {
  const configuration = backendConfiguration(url, serviceKey);
  if (configuration) return reply(configuration, 503);
  if (request.method !== "POST") return reply({ ok: false, error: "Method not allowed." }, 405);
  // Postmark callbacks are disabled (410) until they can be authenticated without a shared secret; delivery states stay worker-driven.
  if (new URL(request.url).pathname.endsWith("/webhook")) return reply({ ok: false, error: "Webhook disabled." }, 410);
  // Platform authentication: config.toml verify_jwt = true rejects unsigned tokens (authorizeWorker relies on that); only a service_role token of this project may run the worker.
  const status = await authorizeWorker(request.headers.get("authorization"), url);
  if (status !== 200) return reply({ ok: false, error: status === 401 ? "Unauthorized." : "Forbidden." }, status);
  return await worker(request.headers.get("authorization") ?? "");
});

/** Starts the worker again in a new request (same service-role authorization) without waiting for it. */
function continueInFreshRun(authorization: string) {
  const next = fetch(functionUrl(url, "notification-delivery"), { method: "POST", headers: { Authorization: authorization, "Content-Type": "application/json" }, body: "{}" })
    .then((r) => r.body?.cancel()).catch(() => undefined);
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  if (runtime) runtime.waitUntil(next);
}
