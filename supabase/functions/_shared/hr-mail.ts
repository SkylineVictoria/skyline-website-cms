// HR (staff enrolment) email: configuration, plain-text templates, the outbox drain and inline link emails.
// Runtime-neutral and injectable (tested offline). It reuses the Postmark adapter and the on/off switches of the notification
// worker (_shared/notification/delivery.ts: EF_NOTIFICATION_EMAIL_ENABLED + EF_POSTMARK_SERVER_TOKEN) without changing them.
//
// Two kinds of mail:
//   * Outbox mail (hr.staff_emails, queued by the database in the same transaction as the change): application received,
//     already applied, new application (admin), documents uploaded (admin), rejected. drainHrEmails() claims, sends and
//     records each one. Never a token in these.
//   * Link mail (document invite, re-upload invite, offer): the token exists only in the request that made it. The
//     function sends it inline with sendLinkEmail() and logs the outcome WITHOUT the token. If the send fails the caller cancels
//     that link at once, so nobody holds a valid link they never received, and "send again" makes exactly one new link.
//
// Local lab only: EF_POSTMARK_API_URL redirects the Postmark calls to a mock server, and only when SUPABASE_URL is local.
import { POSTMARK_API, selectEmailProvider, type EmailProvider, type SendOutcome } from "./notification/delivery.ts";
import { isLocalSupabaseUrl } from "./captcha.ts";
import { emailHtmlDocument, type RenderedMessage, type TemplateType } from "./hr-template.ts";
import { setEmailBranding } from "./email-html.ts";
import { perRto, rtoWords, rtoShort } from "./per-rto.ts";

export type HrEmailKind = "application_received" | "already_applied" | "admin_new_application" | "document_invite" | "reupload_invite"
  | "admin_documents_submitted" | "offer" | "signed_offer" | "admin_offer_signed" | "admin_offer_declined" | "rejected" | "access_ready" | "login_link";
/** Outbox kinds that use an HRMS template when one exists (the built-in text below is the fallback). */
export const TEMPLATE_FOR_KIND: Partial<Record<HrEmailKind, TemplateType>> = { rejected: "rejection" };
/** Outbox kinds this module sends. The two signed-offer kinds carry the signed PDF (DrainPort.attachment). */
export const DRAINABLE_KINDS: readonly HrEmailKind[] = ["application_received", "already_applied", "admin_new_application", "admin_documents_submitted", "rejected", "signed_offer", "admin_offer_signed", "admin_offer_declined", "access_ready"];
export const ATTACHMENT_KINDS: readonly HrEmailKind[] = ["signed_offer", "admin_offer_signed"];
const EMAIL = /^[^@\s<>",]+@[^@\s<>",]+\.[^@\s<>",]+$/;

export interface HrMailConfig { from: { name: string; email: string } | null; adminTo: string[]; siteUrl: string | null; problems: string[] }

/** EF_HR_EMAIL_FROM ("Name <address>" or an address), EF_HR_ADMIN_NOTIFY_TO (comma-separated, up to 10), EF_HR_PUBLIC_SITE_URL. */
export function readHrMailConfig(env: Record<string, string | undefined>): HrMailConfig {
  const problems: string[] = [];
  let from: HrMailConfig["from"] = null;
  const rawFrom = (env.EF_HR_EMAIL_FROM ?? "").trim();
  const named = rawFrom.match(/^(.*)<([^<>]+)>$/);
  const address = (named ? named[2] : rawFrom).trim().toLowerCase();
  if (EMAIL.test(address)) from = { name: (named?.[1] ?? "").replace(/"/g, "").trim() || rtoShort(), email: address };
  else problems.push("EF_HR_EMAIL_FROM");
  const adminTo = [...new Set((env.EF_HR_ADMIN_NOTIFY_TO ?? "").split(",").map((a) => a.trim().toLowerCase()).filter(Boolean))];
  if (!adminTo.length || adminTo.length > 10 || adminTo.some((a) => !EMAIL.test(a))) problems.push("EF_HR_ADMIN_NOTIFY_TO");
  let siteUrl: string | null = null;
  try {
    const url = new URL((env.EF_HR_PUBLIC_SITE_URL ?? "").trim());
    const local = url.protocol === "http:" && (["127.0.0.1", "localhost"].includes(url.hostname) || url.hostname.endsWith(".localhost")); // an RTO's own name on this computer
    if ((url.protocol === "https:" || local) && !url.username && !url.password && !url.search && !url.hash) siteUrl = url.toString().replace(/\/+$/, "");
  } catch { /* not set or invalid */ }
  if (!siteUrl) problems.push("EF_HR_PUBLIC_SITE_URL");
  return { from, adminTo: problems.includes("EF_HR_ADMIN_NOTIFY_TO") ? [] : adminTo, siteUrl, problems };
}

/**
 * MULTI-TENANT: the sender, the web address and the mail account of the organisation in hand, read each time they are used. Never keep them in a
 * constant of the file: a worker serves every organisation, and while it starts there is none in hand, so the first organisation's would be kept.
 */
export const hrMailNow = (env: Record<string, string | undefined>): { readonly provider: EmailProvider | null; readonly config: HrMailConfig } => ({
  get provider() { return selectHrMailProvider(env); }, get config() { return readHrMailConfig(env); },
});

/** The Postmark provider, or null when sending is switched off. In a local lab EF_POSTMARK_API_URL points it at a mock. */
export function selectHrMailProvider(env: Record<string, string | undefined>, options: { fetch?: typeof fetch } = {}): EmailProvider | null {
  const base = (env.EF_POSTMARK_API_URL ?? "").trim().replace(/\/+$/, "");
  const doFetch = options.fetch ?? fetch;
  const redirected = base && isLocalSupabaseUrl(env.SUPABASE_URL ?? "")
    ? ((input: string | URL | Request, init?: RequestInit) => doFetch(String(input).replace(POSTMARK_API, base), init)) as typeof fetch
    : doFetch;
  return selectEmailProvider(env, { fetch: redirected }).provider;
}

export function linkUrl(siteUrl: string, purpose: "documents" | "reupload" | "offer", token: string): string {
  return `${siteUrl}/staff/${purpose === "offer" ? "offer" : "onboard"}#t=${encodeURIComponent(token)}`;
}

// eslint-disable-next-line no-control-regex -- a header value never carries control characters
const oneLine = (value: unknown, max = 120) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
/** The institution named in the sign-off: Business Rule comms.email_institution_name (callers set it with setMailInstitution; this until then). */
const mailInstitutionKept = perRto<string>(() => rtoWords("Skyline Institute of Technology"));
export function setMailInstitution(name: unknown) { const n = typeof name === "string" ? oneLine(name, 120) : ""; if (n) { mailInstitutionKept.value = n; setEmailBranding({ name: n }); } }
const signOff = () => `\n\n${mailInstitutionKept.value}\nThis is an automated message.`;

export const DOCUMENT_INVITE_SUBJECT = "Welcome to Skyline Institute of Technology: your documents";
const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The welcome email body for a new employee's document link (inside emailHtmlDocument). Every value is escaped. */
export function documentInviteHtml(name: string, link: string, until: string): string {
  const first = esc(name.split(" ")[0] || name);
  const url = esc(link);
  const step = (n: number, title: string, text: string) =>
    `<tr><td style="padding:6px 12px 6px 0;vertical-align:top"><span style="display:inline-block;width:26px;height:26px;border-radius:13px;background:#fdebdc;color:#c2510f;font-weight:700;text-align:center;line-height:26px">${n}</span></td>` +
    `<td style="padding:6px 0"><strong style="color:#1f2933">${title}</strong><br><span style="color:#52606d">${text}</span></td></tr>`;
  // The branded layout (htmlEmailDocument) draws the logo header; this body starts with the greeting.
  return `<p style="margin:0 0 6px;font-size:22px;font-weight:700;color:#1f2933">Welcome aboard, ${first}! &#127881;</p>` +
    `<p style="margin:0 0 18px;color:#52606d">We are delighted to have you joining our team. To get you started, we just need a few documents from you.</p>` +
    `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 22px">` +
    step(1, "Open your private link", "No account or password needed.") +
    step(2, "Upload your documents", "Passport or ID, visa if you have one, and your qualifications.") +
    step(3, "Check your details", "We read your documents and fill in most of it for you.") +
    `</table>` +
    `<p style="margin:0 0 22px;text-align:center"><a href="${url}" style="display:inline-block;background:#ea6619;color:#ffffff;text-decoration:none;font-weight:700;padding:13px 26px;border-radius:8px">Upload my documents</a></p>` +
    // rule-policy: technical email-wording Shows the existing invite expiry; no new rule.
    `<p style="margin:0 0 6px;font-size:13px;color:#7b8794">It takes about 10 minutes. The link works until ${esc(until)} and is just for you, so please do not forward it.</p>` +
    `<p style="margin:0 0 20px;font-size:13px;color:#7b8794">Button not working? Copy this address into your browser:<br><span style="word-break:break-all;color:#c2510f">${url}</span></p>` +
    `<p style="margin:0;color:#1f2933">We look forward to working with you.<br><strong>The ${esc(rtoShort())} team</strong></p>` +
    `<p style="margin:18px 0 0;font-size:12px;color:#9aa5b1">This is an automated message from Skyline Institute of Technology.</p>`;
}

export interface RenderContext { siteUrl: string | null; profileId?: string; link?: string; expiresAt?: string; rejected?: Array<{ category: string; note: string }> }

/** Plain-text templates. Applicant mail without a link never contains a URL. */
export function renderHrEmail(kind: HrEmailKind, payload: Record<string, unknown>, ctx: RenderContext): { subject: string; text: string; html?: string } | null {
  const name = oneLine(payload.name, 80) || "there";
  const adminLink = ctx.siteUrl && ctx.profileId ? `\n\nOpen the application: ${ctx.siteUrl}/admin/staff/employees/${ctx.profileId}` : "";
  const until = ctx.expiresAt ? new Date(ctx.expiresAt).toUTCString().replace(/ \d\d:\d\d:\d\d GMT$/, "") : "";
  switch (kind) {
    case "application_received": {
      const job = oneLine(payload.jobTitle, 150);
      return { subject: job ? oneLine(`We received your application: ${job}`) : "We received your staff application",
        text: `Hello ${name},\n\nThank you for applying to work with us${job ? ` as ${job}` : ""}. We have received your application and resume, and an administrator will review it.\n\nIf we would like to continue, we will email you a private link to add your personal details and documents. You do not need to create an account.${signOff()}` };
    }
    case "already_applied":
      return { subject: "We already have your staff application",
        text: `Hello,\n\nSomeone, probably you, tried to apply for a staff position again with this email address. We already have your application, so nothing was changed and you do not need to apply again.\n\nIf this was not you, you can ignore this email.${signOff()}` };
    case "admin_new_application":
      return { subject: oneLine(payload.jobTitle ? `New job application (${oneLine(payload.jobTitle, 150)}): ${name}` : `New staff application: ${name}`),
        text: `A new ${payload.jobTitle ? "job" : "staff"} application was received.\n\nName: ${name}\nEmail: ${oneLine(payload.email, 254)}${payload.jobTitle ? `\nJob: ${oneLine(payload.jobTitle, 150)}` : ""}${adminLink}` };
    case "admin_documents_submitted":
      return { subject: oneLine(`${name} has uploaded documents${payload.reupload ? " again" : ""}`),
        text: `${name} (${oneLine(payload.email, 254)}) has ${payload.reupload ? "uploaded the documents you asked for again" : "sent their personal details and documents"}. They are ready for review.${adminLink}` };
    case "rejected":
      return { subject: "Your staff application",
        text: `Hello ${name},\n\nThank you for your interest in working with us. After reviewing your application we will not be continuing with it at this time.\n\nWe wish you all the best.${signOff()}` };
    case "access_ready": {
      const role = payload.role === "admin" ? "an Admin" : payload.role === "trainer" ? "a Trainer" : "a staff member";
      return { subject: `Your ${rtoShort()} staff access is ready`,
        text: `Hello ${name},\n\nYour staff access is ready. You have been set up as ${role}.\n\nSign in on the ${rtoShort()} website with the email address and password you already use (${oneLine(payload.email, 254)}). You do not need a new account. Your staff details, documents and signed offer are under My HR.${signOff()}` };
    }
    case "signed_offer":
      return { subject: "Your signed offer letter",
        text: `Hello ${name},\n\nThank you for signing your offer letter. A copy of the signed letter is attached for your records.\n\nWe will be in touch about your start and your staff account.${signOff()}` };
    case "admin_offer_signed":
      return { subject: oneLine(`${name} signed the offer`),
        text: `${name} (${oneLine(payload.email, 254)}) has signed the offer letter. The signed copy is attached.${adminLink}` };
    case "admin_offer_declined": {
      // OFFER-DECLINED-EMAIL (2026-11-24): HR is told when a person declines their offer, with their reason when they gave one.
      const reason = oneLine(payload.reason, 1000);
      return { subject: oneLine(`${name} declined the offer`),
        text: `${name} (${oneLine(payload.email, 254)}) has declined the offer letter.\n\nReason: ${reason || "none given"}\n\nTheir record is now under Rejected / Withdrawn; you can reopen it from their page.${adminLink}` };
    }
    case "offer":
      if (!ctx.link) return null;
      return { subject: `Your offer letter from ${rtoShort()}`,
        text: `Hello ${name},\n\nWe are pleased to offer you a position. Please read your offer letter and, if you accept it, sign it on the page using this private link:\n\n${ctx.link}\n\nThe link works until ${until}. It is personal: please do not forward it. You do not need an account or a password.${signOff()}` };
    case "document_invite":
      if (!ctx.link) return null;
      return { subject: DOCUMENT_INVITE_SUBJECT,
        // rule-policy: technical email-wording Welcome email text; the link expiry comes from the existing invite.
        text: `Hello ${name},\n\nWelcome to Skyline Institute of Technology! We are delighted to have you joining our team.\n\nTo get you started, please upload your documents (passport or ID, visa if you have one, and your qualifications) using this private link:\n\n${ctx.link}\n\nIt takes about 10 minutes. We read your documents and fill in most of your details for you.\n\nThe link works until ${until}. It is personal: please do not forward it. You do not need an account or a password.${signOff()}`,
        html: documentInviteHtml(name, ctx.link, until) };
    case "reupload_invite": {
      if (!ctx.link) return null;
      const items = (ctx.rejected ?? []).map((r) => `- ${oneLine(r.category, 40)}: ${oneLine(r.note, 300)}`).join("\n");
      return { subject: "Please upload a document again",
        text: `Hello ${name},\n\nWe need a new copy of ${(ctx.rejected ?? []).length === 1 ? "one document" : "some documents"}:\n\n${items}\n\nUpload them with this private link:\n\n${ctx.link}\n\nThe link works until ${until}. It is personal: please do not forward it.${signOff()}` };
    }
    default:
      return null;
  }
}

/** What a send outcome means for an outbox row. "unknown" may have been delivered, so it is never retried automatically. */
export function outcomeState(outcome: SendOutcome): { state: "sent" | "queued" | "failed"; messageId?: string; error?: string } {
  if (outcome.kind === "accepted") return { state: "sent", messageId: outcome.messageId };
  if (outcome.kind === "retry") return { state: "queued", error: `retry: ${outcome.code}` };
  if (outcome.kind === "failed") return { state: "failed", error: outcome.code };
  return { state: "failed", error: `unknown (${outcome.code}): it may have been delivered; check before sending again` };
}

export interface HrEmailRow { id: number; profileId: string; kind: HrEmailKind; audience: "applicant" | "admin"; to: string | null; payload: Record<string, unknown>; attempts: number }
export type HrAttachment = { name: string; contentType: string; contentBase64: string };
export interface DrainPort {
  claim(kinds: readonly string[], limit: number): Promise<HrEmailRow[]>;
  /** The signed offer PDF for a signed-offer email (payload.offerId), or null when it cannot be found. */
  attachment?(row: HrEmailRow): Promise<HrAttachment | null>;
  result(id: number, state: "sent" | "queued" | "failed", messageId?: string, error?: string): Promise<void>;
  /** The HRMS template for this email filled for the person, or null (none, or it cannot be filled): the built-in text is used. */
  template?(row: HrEmailRow, type: TemplateType): Promise<RenderedMessage | null>;
  /** OFFER-SIGNATURES (owner 2026-11-24): more people who get an admin email (the signed offer: the admin who sent it and the signatory). */
  extraAdmins?(row: HrEmailRow): Promise<string[]>;
}

/** Sends queued outbox mail. Off (no provider): nothing is claimed and the rows stay queued. */
export async function drainHrEmails(port: DrainPort, provider: EmailProvider | null, config: HrMailConfig, limit = 20): Promise<{ sent: number; failed: number; requeued: number }> {
  const totals = { sent: 0, failed: 0, requeued: 0 };
  if (!provider) return totals;
  const rows = await port.claim(DRAINABLE_KINDS, limit);
  for (const row of rows) {
    const extra = row.audience === "admin" && port.extraAdmins ? await port.extraAdmins(row).catch(() => []) : [];
    const to = row.audience === "admin" ? [...new Set([...config.adminTo, ...extra.map((a) => a.trim().toLowerCase()).filter((a) => EMAIL.test(a))])].slice(0, 20).join(", ") : row.to ?? "";
    const missing = !config.from ? "EF_HR_EMAIL_FROM is not set" : !to ? (row.audience === "admin" ? "EF_HR_ADMIN_NOTIFY_TO is not set" : "no recipient") : null;
    const builtIn = renderHrEmail(row.kind, row.payload ?? {}, { siteUrl: config.siteUrl, profileId: row.profileId });
    const type = TEMPLATE_FOR_KIND[row.kind];
    const custom = !missing && type && port.template ? await port.template(row, type).catch(() => null) : null;
    const message = custom ? { subject: custom.subject, text: custom.text, html: emailHtmlDocument(custom.html, custom.subject) as string | undefined } : builtIn ? { ...builtIn, html: undefined as string | undefined } : null;
    if (missing || !message) { await port.result(row.id, "failed", undefined, missing ?? "no template"); totals.failed++; continue; }
    let attachments: HrAttachment[] | undefined;
    if (ATTACHMENT_KINDS.includes(row.kind)) {
      // These emails exist to deliver the signed PDF: without it they are not sent (failed, visible to the admin, retryable).
      const file = port.attachment ? await port.attachment(row).catch(() => null) : null;
      if (!file) { await port.result(row.id, "failed", undefined, "the signed offer PDF could not be attached"); totals.failed++; continue; }
      attachments = [file];
    }
    const outcome = await provider.send({ deliveryId: `hr-${row.id}`, from: config.from!, to, subject: message.subject, textBody: message.text, ...(message.html ? { htmlBody: message.html } : {}), ...(attachments ? { attachments } : {}) });
    const mapped = outcomeState(outcome);
    await port.result(row.id, mapped.state, mapped.messageId, mapped.error);
    if (mapped.state === "sent") totals.sent++; else if (mapped.state === "queued") totals.requeued++; else totals.failed++;
  }
  return totals;
}

/** A link email, sent inline. "skipped" = sending is switched off: the caller shows the link to the admin once instead. */
export async function sendLinkEmail(provider: EmailProvider | null, config: HrMailConfig, mail: { kind: "document_invite" | "reupload_invite" | "offer"; to: string; name: string; link: string; expiresAt: string; rejected?: Array<{ category: string; note: string }>; deliveryId: string; rendered?: RenderedMessage | null }):
  Promise<{ state: "sent" | "failed" | "skipped"; messageId?: string; error?: string }> {
  if (!provider) return { state: "skipped", error: "email sending is switched off" };
  if (!config.from) return { state: "failed", error: "EF_HR_EMAIL_FROM is not set" };
  // An HRMS template filled for this person (HRMS > Templates), or the built-in text when there is none.
  const builtIn = mail.rendered ? null : renderHrEmail(mail.kind, { name: mail.name }, { siteUrl: config.siteUrl, link: mail.link, expiresAt: mail.expiresAt, rejected: mail.rejected });
  const message = mail.rendered ? { subject: mail.rendered.subject, text: mail.rendered.text, html: emailHtmlDocument(mail.rendered.html, mail.rendered.subject) as string | undefined }
    : builtIn ? { ...builtIn, html: builtIn.html ? emailHtmlDocument(builtIn.html) : undefined } : null;
  if (!message) return { state: "failed", error: "no template" };
  const mapped = outcomeState(await provider.send({ deliveryId: mail.deliveryId, from: config.from, to: mail.to, subject: message.subject, textBody: message.text, ...(message.html ? { htmlBody: message.html } : {}) }));
  // A link that may or may not have arrived is treated as failed: the caller cancels it and the admin sends a new one.
  return mapped.state === "sent" ? { state: "sent", messageId: mapped.messageId } : { state: "failed", error: mapped.error };
}

/** A template email sent inline (the offer with its sign-in link, a new sign-in link). Same outcome rules as a link email. */
export async function sendTemplateEmail(provider: EmailProvider | null, config: HrMailConfig, mail: { to: string; message: { subject: string; text: string; html?: string }; deliveryId: string }):
  Promise<{ state: "sent" | "failed" | "skipped"; messageId?: string; error?: string }> {
  if (!provider) return { state: "skipped", error: "email sending is switched off" };
  if (!config.from) return { state: "failed", error: "EF_HR_EMAIL_FROM is not set" };
  const mapped = outcomeState(await provider.send({ deliveryId: mail.deliveryId, from: config.from, to: mail.to, subject: mail.message.subject, textBody: mail.message.text,
    ...(mail.message.html ? { htmlBody: emailHtmlDocument(mail.message.html, mail.message.subject) } : {}) }));
  return mapped.state === "sent" ? { state: "sent", messageId: mapped.messageId } : { state: "failed", error: mapped.error };
}

/** The built-in text of the two sign-in emails, used when no HRMS template of that kind exists. */
export function builtInLoginEmail(kind: "offer" | "login_link", values: Record<string, string>): { subject: string; text: string } {
  const hello = `Hello ${values.first_name || "there"},`;
  const tail = `\n\n${values.signing_link}\n\n${values.link_expiry ? `The link works until ${values.link_expiry}. ` : ""}It is personal: please do not forward it.${signOff()}`;
  return kind === "offer"
    ? { subject: `Your offer letter from ${rtoShort()}`, text: `${hello}\n\nWe are pleased to offer you a position. Your offer letter is ready to read and sign. Use your personal link to sign in (the first time it asks you to choose a password):${tail}` }
    : { subject: `Your ${rtoShort()} staff sign-in`, text: `${hello}\n\nHere is a new personal link to sign in to your staff account. It asks you to choose your own password and can be used once:${tail}` };
}
