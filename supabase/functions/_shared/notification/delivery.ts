// Runtime-neutral notification delivery: provider contract, Postmark adapter, webhook verification and the
// dispatch loop. No Deno or Node globals beyond web standards, so the same source runs in Edge, Node tests and
// any future host. Messages and errors are fixed strings: never addresses, bodies, tokens or provider text.

// The PDF builder (pdf-lib and the embedded fonts) is loaded only when an application_submitted email actually attaches a PDF, so the
// workers that share this module (HR mail, staff functions) boot without it.
import { hasSignedParts, type SignedParts } from "./signed-page.ts";
import type { ApplicationFormInstitute, ApplicationFormTemplate } from "./application-form.ts";
import { MAX_ATTACHMENT_BYTES, attachmentFileName, toBase64 } from "./attachment.ts";
import { loadLogo } from "./pdf-logo.ts";
import type { PdfDocumentLink } from "./submission-pdf.ts";
import type { ImageData } from "./pdf-layout.ts";
import { textEmailHtml } from "../email-html.ts";
import { sendAllowed, TESTING_MODE_CODE } from "../testing-mode.ts";
import { perRto } from "../per-rto.ts";

export const POSTMARK_API = "https://api.postmarkapp.com";
export const MAX_DELIVERY_ATTEMPTS = 3;
/** OFFER-EMAIL-RETRY: pause before reading an unreadable attachment once more in the same attempt. */
export const ATTACHMENT_RETRY_MS = 3000;

export interface EmailAttachment { name: string; contentType: string; contentBase64: string }

export interface EmailMessage {
  deliveryId: string;
  from: { name: string; email: string };
  replyTo?: string;
  to: string;
  subject: string;
  textBody: string;
  /** Optional HTML version (HR template emails); the text body is always sent with it. */
  htmlBody?: string;
  attachments?: EmailAttachment[];
}

/** accepted: the provider took the message. retry/failed: definitively NOT accepted. unknown: it may have been accepted. */
export type SendOutcome =
  | { kind: "accepted"; messageId: string }
  | { kind: "retry"; code: string }
  | { kind: "failed"; code: string }
  | { kind: "unknown"; code: string };

export interface EmailProvider { readonly id: string; send(message: EmailMessage): Promise<SendOutcome> }

const MESSAGE_ID = /^[A-Za-z0-9-]{8,64}$/;
/** RFC 5322 display From: "Organization Name" <address>. Control characters and angle brackets are dropped; quotes and backslashes are escaped. */
export function formatFrom(name: string, email: string): string {
  // eslint-disable-next-line no-control-regex -- strip control characters from the display name
  const clean = name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 100).replace(/[\\"]/g, "\\$&");
  return `"${clean}" <${email}>`;
}

/**
 * brandedHtml (2026-11-24): a message sent with only a plain-text body also gets the branded HTML version of that text
 * (_shared/email-html.ts textEmailHtml; same words, the text stays the plain-text part). selectEmailProvider turns it on.
 */
export function createPostmarkProvider(options: { serverToken: string; fetch?: typeof fetch; timeoutMs?: number; brandedHtml?: boolean }): EmailProvider {
  const call = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;
  return {
    id: "postmark",
    async send(original) {
      // COMMS-TESTING-MODE: an address outside the allow-list gets nothing (definitively not accepted, logged as suppressed)
      // rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): nothing leaves for an address outside the testing-mode allow-list; no configurable value.
      if (!(await sendAllowed("email", original.to, "postmark", original.subject, original.deliveryId))) return { kind: "failed", code: TESTING_MODE_CODE };
      let message = original;
      if (options.brandedHtml && !message.htmlBody && message.textBody) {
        try { message = { ...message, htmlBody: textEmailHtml(message.subject, message.textBody) }; } catch { message = original; }
      }
      let response: Response;
      try {
        response = await call(`${POSTMARK_API}/email`, {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json", "X-Postmark-Server-Token": options.serverToken },
          body: JSON.stringify({
            From: formatFrom(message.from.name, message.from.email), ...(message.replyTo ? { ReplyTo: message.replyTo } : {}), To: message.to, Subject: message.subject, TextBody: message.textBody, ...(message.htmlBody ? { HtmlBody: message.htmlBody } : {}),
            ...(message.attachments?.length ? { Attachments: message.attachments.map((a) => ({ Name: a.name, Content: a.contentBase64, ContentType: a.contentType })) } : {}),
            MessageStream: "outbound", Metadata: { deliveryId: message.deliveryId }, TrackOpens: false, TrackLinks: "None",
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        // The request may or may not have reached Postmark; it has no idempotency key, so this is never resent automatically.
        return { kind: "unknown", code: (error as Error)?.name === "TimeoutError" ? "timeout" : "network" };
      }
      if (response.status === 429) return { kind: "retry", code: "rate_limit" };
      if (response.status >= 500) return { kind: "retry", code: "provider" };
      if (response.status === 401) return { kind: "failed", code: "unauthorized" };
      let body: Record<string, unknown> | null = null;
      try { const parsed = await response.json(); body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null; } catch { body = null; }
      if (response.status === 200) {
        if (body && body.ErrorCode === 0 && typeof body.MessageID === "string" && MESSAGE_ID.test(body.MessageID)) return { kind: "accepted", messageId: body.MessageID };
        return { kind: "unknown", code: "schema" };
      }
      const errorCode = typeof body?.ErrorCode === "number" ? body.ErrorCode : 0;
      if (errorCode === 406) return { kind: "failed", code: "inactive_recipient" };
      if (errorCode === 300) return { kind: "failed", code: "invalid_recipient" };
      // 400/401: the From signature is unknown or not confirmed in Postmark. Definitive for this sender, so never retried.
      if (errorCode === 400 || errorCode === 401) return { kind: "failed", code: "sender_rejected" };
      return { kind: "failed", code: "rejected" };
    },
  };
}

/** Deterministic provider for tests and local development; never reachable from selectEmailProvider. */
export function createMockEmailProvider(script: SendOutcome[] | ((message: EmailMessage, call: number) => SendOutcome)): EmailProvider & { sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  let n = 0;
  return { id: "mock", sent, async send(message) { sent.push(message); n += 1; return typeof script === "function" ? script(message, n) : script[Math.min(n - 1, script.length - 1)]; } };
}

export type EmailProviderSelection = { provider: EmailProvider; unavailable: null } | { provider: null; unavailable: { code: "configuration_unavailable"; variables: string[] } };

/** Sending is on only when EF_NOTIFICATION_EMAIL_ENABLED is exactly "true" and the server token is set. Names only in errors. */
export function selectEmailProvider(config: Record<string, string | undefined>, options: { fetch?: typeof fetch } = {}): EmailProviderSelection {
  const variables: string[] = [];
  if ((config.EF_NOTIFICATION_EMAIL_ENABLED ?? "").trim() !== "true") variables.push("EF_NOTIFICATION_EMAIL_ENABLED");
  if (!(config.EF_POSTMARK_SERVER_TOKEN ?? "").trim()) variables.push("EF_POSTMARK_SERVER_TOKEN");
  if (variables.length) return { provider: null, unavailable: { code: "configuration_unavailable", variables } };
  return { provider: createPostmarkProvider({ serverToken: config.EF_POSTMARK_SERVER_TOKEN!.trim(), fetch: options.fetch, brandedHtml: true }), unavailable: null };
}

// ---- worker authentication ----------------------------------------------------------------------
/** The project reference of a hosted project URL (https://<ref>.supabase.co); null for any other host (local stack, custom domain). */
function projectRefOf(supabaseUrl: string): string | null {
  try {
    const host = new URL(supabaseUrl).hostname;
    return host.endsWith(".supabase.co") ? host.split(".")[0] : null;
  } catch {
    return null;
  }
}

/** The claims of a three-part JWT, or null when it is not one. The signature is NOT checked here (see authorizeWorker). */
function jwtClaims(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => !part)) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4)));
    return claims && typeof claims === "object" && !Array.isArray(claims) ? claims as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/**
 * The worker accepts only the project's service-role key: a JWT whose role is "service_role" and, on a hosted project, whose ref is this
 * project's reference (taken from SUPABASE_URL). 401 = no bearer token, 403 = any other token (anon, signed-in user, wrong project, malformed).
 *
 * SECURITY: this reads the claims WITHOUT verifying the signature, so it is only safe because the platform gateway has already verified the
 * token (config.toml verify_jwt = true for this function, which must stay on). It deliberately does not compare against SUPABASE_SERVICE_ROLE_KEY:
 * that variable can hold the newer opaque sb_secret_ key, which no JWT, and so no cron call, can ever equal. Claim values are never logged or returned.
 */
export async function authorizeWorker(authorization: string | null, supabaseUrl: string): Promise<200 | 401 | 403> {
  const token = /^Bearer (.+)$/.exec((authorization ?? "").trim())?.[1] ?? "";
  if (!token) return 401;
  const claims = jwtClaims(token);
  if (!claims || claims.role !== "service_role") return 403;
  const expected = projectRefOf(supabaseUrl);
  if (expected && claims.ref !== expected) return 403;
  return 200;
}

// ---- webhook verification (currently unused: the /webhook route is disabled until it can be authenticated) --------------------------------------------------------------------
// Postmark documents no HMAC signature for webhooks. Its supported controls are HTTP Basic credentials in the webhook URL
// (and an optional network allow-list), so callbacks are accepted only with the configured Basic credentials.

async function digest(value: string): Promise<Uint8Array> { return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))); }

/** Constant-time equality of two secrets (compares SHA-256 digests). */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export async function verifyBasicAuth(header: string | null, user: string, password: string): Promise<boolean> {
  if (!user || !password) return false;
  const match = /^Basic ([A-Za-z0-9+/=]+)$/.exec((header ?? "").trim());
  if (!match) return false;
  let supplied: string;
  try { supplied = new TextDecoder().decode(Uint8Array.from(atob(match[1]), (c) => c.charCodeAt(0))); } catch { return false; }
  return await safeEqual(supplied, `${user}:${password}`);
}

export type WebhookEvent = { recordType: "Delivery" | "Bounce" | "SpamComplaint"; messageId: string; eventKey: string; detail: { type?: string; description?: string } };

/** null = malformed (reject); "ignored" = a valid event type we do not track (acknowledge). */
export function parseWebhook(body: unknown): WebhookEvent | "ignored" | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const type = record.RecordType;
  if (typeof type !== "string") return null;
  if (type !== "Delivery" && type !== "Bounce" && type !== "SpamComplaint") return "ignored";
  if (typeof record.MessageID !== "string" || !MESSAGE_ID.test(record.MessageID)) return null;
  const id = typeof record.ID === "number" || typeof record.ID === "string" ? String(record.ID).replace(/[^A-Za-z0-9-]/g, "").slice(0, 40) : "";
  return {
    recordType: type, messageId: record.MessageID, eventKey: `${type}:${record.MessageID}:${id}`,
    detail: type === "Bounce"
      ? { type: typeof record.Type === "string" ? record.Type.slice(0, 60) : undefined, description: typeof record.Description === "string" ? record.Description.slice(0, 300) : undefined }
      : {},
  };
}

// ---- dispatch loop ------------------------------------------------------------------------------

export interface ClaimedDelivery { id: string; leaseToken: string; recipientEmail: string; subject: string; body: string; sender: { name: string; email: string; replyTo?: string } | null; attempt: number; event?: string }
/** What the database releases for one claimed application_submitted delivery. The snapshot is held in memory for this send only. */
/** The issued CoE / VoE PDF for a claimed coe_voe_issued delivery (lease-checked in the database); held in memory for this send only. */
export interface CoeDocumentInfo { kind: "coe" | "voe"; sizeBytes: number; contentBase64: string; reference: string }
/** Thrown when the issued document could not be fetched: the delivery is retried later rather than sent without the document it promises. */
export class AttachmentUnavailableError extends Error {}
/** Tenant branding and documents for the PDF; every part is optional and a missing or failing part only degrades the look (name instead of logo, filename instead of link). */
export interface SubmissionInfo {
  mode: "attach" | "link"; link: string; reference: string; version: number; institution: string; submittedAt: string | null; snapshot: unknown;
  host?: string | null;
  /** Student copies carry no link and no signed document links. */
  recipientKind?: "portal" | "internal" | "student";
  branding?: { logo?: string; primaryColor?: string | null; timezone?: string | null };
  documents?: { category: string; filename: string; bucket: string; path: string }[];
  /** SIGNED-APPLICATION: what the student (and a parent / guardian) signed; never any signing certificate detail. */
  signed?: SignedParts | null;
  studentName?: string;
  /** True while the portal has no stored signed copy of this submission yet: this send makes and stores it. */
  storeCopy?: boolean;
  /** APPLICATION-FORM-TEMPLATES: the Application form template recorded for this submission, and the institute's details it prints. */
  formTemplate?: ApplicationFormTemplate | null;
  institute?: (Omit<ApplicationFormInstitute, "logo"> & { logoUrl?: string | null }) | null;
}
export const PDF_LINK_SECONDS = 7 * 24 * 60 * 60;
/**
 * Business Rules the worker sets once per run (notification-delivery): comms.document_link_days (how long the document links in the
 * submitted-application PDF work) and comms.submission_pdf_attach_mib (the largest PDF attached; larger ones are sent as a link).
 */
const linkSecondsKept = perRto<number>(() => PDF_LINK_SECONDS);
const attachMaxBytesKept = perRto<number>(() => MAX_ATTACHMENT_BYTES);
export function setDeliveryRules(rules: { linkDays?: number; attachMib?: number }) {
  linkSecondsKept.value = rules.linkDays && rules.linkDays >= 1 ? Math.round(rules.linkDays) * 24 * 60 * 60 : PDF_LINK_SECONDS;
  attachMaxBytesKept.value = rules.attachMib && rules.attachMib > 0 ? rules.attachMib * 1024 * 1024 : MAX_ATTACHMENT_BYTES;
}
export interface DeliveryPort {
  claim(): Promise<ClaimedDelivery | null>;
  /** Optional: submission details for application_submitted deliveries (lease-checked in the database). */
  submission?(delivery: ClaimedDelivery): Promise<SubmissionInfo | null>;
  /** Optional: a signed link to a private document, valid for the given seconds; null when it cannot be made. */
  signDocument?(bucket: string, path: string, seconds: number): Promise<string | null>;
  /** Optional: fetches the tenant logo (default: a guarded https fetch). */
  fetchLogo?(logo: string, base: string | null): Promise<ImageData | null>;
  /** Optional clock for tests. */
  now?(): Date;
  /** Optional: the issued CoE / VoE document for coe_voe_issued deliveries. Throws when it cannot be read; null when none was issued (a plain status change). */
  coeDocument?(delivery: ClaimedDelivery): Promise<CoeDocumentInfo | null>;
  /** Optional: the offer letter PDF for offer_letter_issued deliveries. Throws when it cannot be read; null when there is none. */
  offerLetter?(delivery: ClaimedDelivery): Promise<{ fileName: string; sizeBytes: number; contentBase64: string } | null>;
  /** Optional (SCHOLARSHIPS): the stored scholarship letter of a payment_scholarship_letter delivery. Throws when it cannot be read. */
  scholarshipLetter?(delivery: ClaimedDelivery): Promise<{ fileName: string; sizeBytes: number; contentBase64: string } | null>;
  /** INDUCTION-SETUP-COMPLETE: the payment plan / training plan PDF a payment_plan_sent / training_plan_sent email carries. */
  qualificationDocument?(delivery: ClaimedDelivery): Promise<{ fileName: string; sizeBytes: number; contentBase64: string } | null>;
  /** Optional (PAYMENT-CHARTS): the daily finance report of a finance_report_* delivery, as finance_daily_report returns it; null when it has none. */
  financeReport?(delivery: ClaimedDelivery): Promise<{ fileName: string; sheets: { name: string; columns: string[]; rows: unknown[][] }[] } | null>;
  /** Optional: stores the signed application PDF in the portal (once per submission, lease-checked in the database). */
  storeSignedCopy?(delivery: ClaimedDelivery, contentBase64: string): Promise<void>;
  record(delivery: ClaimedDelivery, outcome: "accepted" | "failed" | "unknown", messageId: string | null, errorCode: string | null, retry: boolean, delaySeconds: number): Promise<boolean>;
}
/** more: the run stopped early after a submitted-application PDF; the rest goes to a fresh run (SIGNED-PDF-TO-STUDENT). */
export interface DispatchSummary { accepted: number; retried: number; failed: number; unknown: number; stale: number; more?: boolean }

/**
 * application_submitted carries the submitted form: as a PDF attachment, or as a link to the application (sign-in required) when the institution
 * chose "link", the PDF is over the size cap, or it could not be built. Nothing here can block or fail the email, and the PDF / snapshot are never
 * stored, returned or logged; the stored delivery row keeps only the reference-level subject and body.
 */
export async function composeBody(port: DeliveryPort, delivery: ClaimedDelivery): Promise<{ textBody: string; attachments?: EmailAttachment[] }> {
  if (delivery.event === "coe_voe_issued" && port.coeDocument) {
    let doc: CoeDocumentInfo | null;
    try { doc = await port.coeDocument(delivery); } catch { throw new AttachmentUnavailableError("coe document"); }
    if (!doc) return { textBody: delivery.body };
    if (!(doc.sizeBytes > 0 && doc.sizeBytes <= 3 * 1024 * 1024) || typeof doc.contentBase64 !== "string" || !doc.contentBase64) throw new AttachmentUnavailableError("coe document size");
    const label = doc.kind === "voe" ? "VoE" : "CoE";
    return { textBody: `${delivery.body}\n\nThe ${label} is attached as a PDF.`, attachments: [{ name: `${label}-${attachmentFileName(doc.reference).replace(/^application-/, "").replace(/\.pdf$/, "")}.pdf`, contentType: "application/pdf", contentBase64: doc.contentBase64 }] };
  }
  if (delivery.event === "offer_letter_issued" && port.offerLetter) {
    let letter: { fileName: string; sizeBytes: number; contentBase64: string } | null;
    try { letter = await port.offerLetter(delivery); } catch { throw new AttachmentUnavailableError("offer letter"); }
    if (!letter) return { textBody: delivery.body };
    if (!(letter.sizeBytes > 0 && letter.sizeBytes <= 3 * 1024 * 1024) || !letter.contentBase64) throw new AttachmentUnavailableError("offer letter size");
    const name = /\.pdf$/i.test(letter.fileName) ? letter.fileName : `${letter.fileName || "Offer letter"}.pdf`;
    return { textBody: delivery.body, attachments: [{ name: name.replace(/[^\w .()-]/g, "_"), contentType: "application/pdf", contentBase64: letter.contentBase64 }] };
  }
  // SCHOLARSHIPS: the scholarship letter email is never sent without its letter (the database queues it only once the letter is stored).
  // INDUCTION-SETUP-COMPLETE: the payment plan / training plan email is never sent without its PDF (stored before the email is queued).
  if ((delivery.event === "payment_plan_sent" || delivery.event === "training_plan_sent") && port.qualificationDocument) {
    let doc: { fileName: string; sizeBytes: number; contentBase64: string } | null;
    try { doc = await port.qualificationDocument(delivery); } catch { throw new AttachmentUnavailableError("qualification document"); }
    if (!doc || !(doc.sizeBytes > 0 && doc.sizeBytes <= 3 * 1024 * 1024) || !doc.contentBase64) throw new AttachmentUnavailableError("qualification document size");
    const fallback = delivery.event === "payment_plan_sent" ? "Payment plan" : "Training plan";
    const name = /\.pdf$/i.test(doc.fileName) ? doc.fileName : `${doc.fileName || fallback}.pdf`;
    return { textBody: delivery.body, attachments: [{ name: name.replace(/[^\w .()-]/g, "_"), contentType: "application/pdf", contentBase64: doc.contentBase64 }] };
  }
  if (delivery.event === "payment_scholarship_letter" && port.scholarshipLetter) {
    let letter: { fileName: string; sizeBytes: number; contentBase64: string } | null;
    try { letter = await port.scholarshipLetter(delivery); } catch { throw new AttachmentUnavailableError("scholarship letter"); }
    if (!letter || !(letter.sizeBytes > 0 && letter.sizeBytes <= 3 * 1024 * 1024) || !letter.contentBase64) throw new AttachmentUnavailableError("scholarship letter size");
    const name = /\.pdf$/i.test(letter.fileName) ? letter.fileName : `${letter.fileName || "Scholarship letter"}.pdf`;
    return { textBody: delivery.body, attachments: [{ name: name.replace(/[^\w .()-]/g, "_"), contentType: "application/pdf", contentBase64: letter.contentBase64 }] };
  }
  // PAYMENT-CHARTS: the daily Student Support / Accountant reports go out as an Excel workbook. The worksheets are built here and never stored.
  if (delivery.event?.startsWith("finance_report_") && port.financeReport) {
    let report: Awaited<ReturnType<NonNullable<DeliveryPort["financeReport"]>>>;
    try { report = await port.financeReport(delivery); } catch { throw new AttachmentUnavailableError("finance report"); }
    if (!report) return { textBody: delivery.body };
    const { buildXlsx } = await import("./xlsx.ts");
    const bytes = buildXlsx(report.sheets);
    if (bytes.length > 8 * 1024 * 1024) return { textBody: `${delivery.body}

The report is too large to attach: download it in Finance › Payments › Reports.` };
    return { textBody: delivery.body, attachments: [{ name: report.fileName.replace(/[^w .()-]/g, "_"),
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", contentBase64: toBase64(bytes) }] };
  }
  if (delivery.event !== "application_submitted" || !port.submission) return { textBody: delivery.body };
  let info: SubmissionInfo | null = null;
  try { info = await port.submission(delivery); } catch { return { textBody: delivery.body }; }
  if (!info) return { textBody: delivery.body };
  const withLink = () => ({ textBody: info!.link ? `${delivery.body}\n\nOpen the application (sign-in required): ${info!.link}` : delivery.body });
  if (info.snapshot === null || info.snapshot === undefined) return withLink();
  const signed = hasSignedParts(info.signed) ? info.signed : null;
  try {
    const { buildSubmissionPdf, formatDateTime } = await import("./submission-pdf.ts");
    const now = port.now?.() ?? new Date();
    const timezone = info.branding?.timezone || undefined;
    const base = info.host ? `https://${info.host}` : null;
    let logo: ImageData | null = null;
    if (!info.branding) console.warn("[pdf-logo] logo not embedded: the submission read returned no branding (migration 102 not applied?)");
    try { logo = info.branding?.logo ? await (port.fetchLogo ? port.fetchLogo(info.branding.logo, base) : loadLogo(info.branding.logo, base)) : null; } catch { logo = null; }
    // The form, then (when signed) the signature page: the same document for the email and the portal copy.
    const build = async (documents: PdfDocumentLink[], portalLink: string | undefined) => {
      // The Application form template recorded at submission prints the whole document (form, declarations, signatures).
      if (info!.formTemplate) {
        const { buildApplicationFormPdf } = await import("./application-form.ts");
        const logoData = logo ? `data:image/${logo.type === "jpg" ? "jpeg" : "png"};base64,${toBase64(logo.bytes)}` : null;
        const { logoUrl: _logoUrl, ...details } = info!.institute ?? {};
        return await buildApplicationFormPdf(info!.formTemplate, {
          reference: info!.reference, submittedAt: info!.submittedAt, institution: info!.institution, timezone: timezone ?? null, snapshot: info!.snapshot,
          signed, studentName: info!.studentName || "", institute: { ...details, name: details.name || info!.institution, logo: logoData },
        });
      }
      const form = await buildSubmissionPdf({
        reference: info!.reference, institution: info!.institution, version: info!.version, submittedAt: info!.submittedAt, snapshot: info!.snapshot,
        branding: { primary: info!.branding?.primaryColor, timezone, logo },
        documents, portalLink,
        linksExpireOn: documents.some((d) => d.url) ? formatDateTime(new Date(now.getTime() + linkSecondsKept.value * 1000), timezone).slice(0, 10) : undefined,
        now,
      });
      if (!signed) return form;
      const { appendSignedPage } = await import("./signed-page.ts");
      return await appendSignedPage(form, signed, { reference: info!.reference, studentName: info!.studentName || "", timezone: timezone ?? null });
    };
    // SIGNED-APPLICATION: the portal keeps one signed copy of each submission (file names only, no links), stored by the first send.
    if (signed && info.storeCopy && port.storeSignedCopy) {
      try {
        const copy = await build((info.documents ?? []).map((d) => ({ category: d.category, fileName: d.filename, url: null })), undefined);
        await port.storeSignedCopy(delivery, toBase64(copy));
      } catch (error) { console.warn("[signed-copy] not stored:", error instanceof Error ? error.message : "error"); }
    }
    if (info.mode !== "attach") return withLink();
    const documents: PdfDocumentLink[] = [];
    for (const d of info.documents ?? []) {
      let url: string | null = null;
      const linkSeconds = linkSecondsKept.value;
      try { url = port.signDocument && info.recipientKind !== "student" && d.bucket && d.path ? await port.signDocument(d.bucket, d.path, linkSeconds) : null; } catch { url = null; }
      documents.push({ category: d.category, fileName: d.filename, url });
    }
    const pdf = await build(documents, info.link || undefined);
    if (pdf.length > attachMaxBytesKept.value) return withLink();
    return { textBody: `${delivery.body}\n\nThe ${signed ? "signed application" : "submitted application"} is attached as a PDF.`,
      attachments: [{ name: signed ? attachmentFileName(info.reference).replace(/^application-/, "signed-application-") : attachmentFileName(info.reference), contentType: "application/pdf", contentBase64: toBase64(pdf) }] };
  } catch {
    return withLink();
  }
}

export async function dispatchBatch(port: DeliveryPort, provider: EmailProvider, limit: number): Promise<DispatchSummary> {
  const summary: DispatchSummary = { accepted: 0, retried: 0, failed: 0, unknown: 0, stale: 0 };
  for (let i = 0; i < limit; i++) {
    const delivery = await port.claim();
    if (!delivery) break;
    // The sender is resolved by the database per delivery scope; there is no platform fallback.
    const sender = delivery.sender;
    const delay = Math.min(900, 30 * 2 ** delivery.attempt);
    let stored: boolean;
    if (!sender) {
      stored = await port.record(delivery, "failed", null, "sender_unconfigured", false, 0); if (stored) summary.failed++;
    } else {
      let composed: { textBody: string; attachments?: EmailAttachment[] } | null = null;
      try { composed = await composeBody(port, delivery); } catch { composed = null; }
      // OFFER-EMAIL-RETRY (2026-12-18, bug 6): an attachment that could not be read is tried once more after a short pause before the
      // attempt is counted (a transient read failure made the offer email wait for the 5-minute tick).
      if (!composed) { await new Promise((r) => setTimeout(r, ATTACHMENT_RETRY_MS)); try { composed = await composeBody(port, delivery); } catch { composed = null; } }
      const outcome: SendOutcome = composed
        ? await provider.send({ deliveryId: delivery.id, from: { name: sender.name, email: sender.email }, replyTo: sender.replyTo, to: delivery.recipientEmail, subject: delivery.subject, textBody: composed.textBody, attachments: composed.attachments })
        : { kind: "retry", code: "attachment_unavailable" };
      if (outcome.kind === "accepted") { stored = await port.record(delivery, "accepted", outcome.messageId, null, false, 0); if (stored) summary.accepted++; }
      else if (outcome.kind === "retry") { stored = await port.record(delivery, "failed", null, outcome.code, true, delay); if (stored) { if (delivery.attempt < MAX_DELIVERY_ATTEMPTS) summary.retried++; else summary.failed++; } }
      else if (outcome.kind === "failed") { stored = await port.record(delivery, "failed", null, outcome.code, false, 0); if (stored) summary.failed++; }
      else { stored = await port.record(delivery, "unknown", null, outcome.code, false, 0); if (stored) summary.unknown++; }
    }
    if (!stored) summary.stale++;
    // SIGNED-PDF-TO-STUDENT (2026-12-18): one submitted-application PDF per run. A third PDF in one run ran out of the function's CPU
    // time and left the student's copy unsent; the next one is sent by a fresh run (the worker starts it), never twice.
    if (delivery.event === "application_submitted" && i < limit - 1) { summary.more = true; break; }
  }
  return summary;
}
