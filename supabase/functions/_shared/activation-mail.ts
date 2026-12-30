// INV-LINK: the "Activate access" email for an invitation to an email that already has a confirmed login. Small on purpose: it
// sends through Postmark with the same switches as the other mail (EF_NOTIFICATION_EMAIL_ENABLED = "true", EF_POSTMARK_SERVER_TOKEN,
// EF_HR_EMAIL_FROM, EF_HR_PUBLIC_SITE_URL) without importing the notification module (which pulls the PDF libraries).
import { rtoShort } from "./per-rto.ts";
import { simpleEmailHtml } from "./email-html.ts";
import { institutionTimeZone } from "./time-zone.ts";
import { isLocalSupabaseUrl } from "./captcha.ts";
import { heldBackMessage, sendAllowed } from "./testing-mode.ts";

const EMAIL = /^[^@\s<>",]+@[^@\s<>",]+\.[^@\s<>",]+$/;
type Env = Record<string, string | undefined>;

/** Postmark; in a local lab only (SUPABASE_URL is local) EF_POSTMARK_API_URL points it at a mock, as for HR mail. */
function postmarkUrl(env: Env): string {
  const mock = (env.EF_POSTMARK_API_URL ?? "").trim().replace(/\/+$/, "");
  return `${mock && isLocalSupabaseUrl(env.SUPABASE_URL ?? "") ? mock : "https://api.postmarkapp.com"}/email`;
}

export function activationFrom(env: Env): { name: string; email: string } | null {
  const raw = (env.EF_HR_EMAIL_FROM ?? "").trim();
  const named = raw.match(/^(.*)<([^<>]+)>$/);
  const address = (named ? named[2] : raw).trim().toLowerCase();
  return EMAIL.test(address) ? { name: (named?.[1] ?? "").replace(/"/g, "").trim() || rtoShort(), email: address } : null;
}

/** EF_HR_PUBLIC_SITE_URL (https), else the https origin of the address the administrator is working on. */
export function activationSite(env: Env, redirectTo?: string): string | null {
  for (const candidate of [env.EF_HR_PUBLIC_SITE_URL ?? "", redirectTo ?? ""]) {
    try {
      const u = new URL(candidate.trim());
      if (u.protocol === "https:" && !u.username && !u.password) return candidate === redirectTo ? u.origin : u.toString().replace(/\/+$/, "");
    } catch { /* try the next */ }
  }
  return null;
}

/** A short account email (same switches and sender as the activation email): the sign-in email change (2026-11-21). */
export async function sendAccountEmail(env: Env, mail: { to: string; subject: string; heading: string; paragraphs: string[]; button?: { label: string; url: string }; note?: string },
  request: typeof fetch = fetch): Promise<{ ok: true } | { error: string }> {
  if ((env.EF_NOTIFICATION_EMAIL_ENABLED ?? "").trim() !== "true") return { error: "email sending is switched off" };
  // rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): nothing leaves for an address outside the testing-mode allow-list; no configurable value.
  if (!(await sendAllowed("email", mail.to, "account_email", mail.subject))) return { error: heldBackMessage(mail.to) }; // COMMS-TESTING-MODE
  const token = (env.EF_POSTMARK_SERVER_TOKEN ?? "").trim();
  if (!token) return { error: "EF_POSTMARK_SERVER_TOKEN is not set" };
  const from = activationFrom(env);
  if (!from) return { error: "EF_HR_EMAIL_FROM is not set" };
  const text = [...mail.paragraphs, ...(mail.button ? [`${mail.button.label}: ${mail.button.url}`] : []), ...(mail.note ? [mail.note] : [])].join("\n\n");
  const html = simpleEmailHtml({ brand: from.name, heading: mail.heading, paragraphs: mail.paragraphs, ...(mail.button ? { button: mail.button } : {}), ...(mail.note ? { note: mail.note } : {}) });
  const display = from.name.replace(/[\u0000-\u001f\u007f<>"\\]/g, " ").trim().slice(0, 100);
  try {
    const response = await request(postmarkUrl(env), {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-Postmark-Server-Token": token },
      body: JSON.stringify({ From: `"${display}" <${from.email}>`, To: mail.to, Subject: mail.subject, TextBody: text, HtmlBody: html, MessageStream: "outbound", TrackOpens: false, TrackLinks: "None" }),
      signal: AbortSignal.timeout(15_000),
    });
    const result = await response.json().catch(() => null) as { ErrorCode?: number } | null;
    return response.status === 200 && result?.ErrorCode === 0 ? { ok: true } : { error: `postmark ${response.status}/${result?.ErrorCode ?? "?"}` };
  } catch {
    return { error: "postmark unreachable" };
  }
}

export async function sendActivationEmail(env: Env, mail: { to: string; name: string; link: string; role?: string; agencyName?: string | null; expiresAt?: string },
  request: typeof fetch = fetch): Promise<{ ok: true } | { error: string }> {
  if ((env.EF_NOTIFICATION_EMAIL_ENABLED ?? "").trim() !== "true") return { error: "email sending is switched off" };
  // rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): nothing leaves for an address outside the testing-mode allow-list; no configurable value.
  if (!(await sendAllowed("email", mail.to, "activation_email"))) return { error: heldBackMessage(mail.to) }; // COMMS-TESTING-MODE
  const token = (env.EF_POSTMARK_SERVER_TOKEN ?? "").trim();
  if (!token) return { error: "EF_POSTMARK_SERVER_TOKEN is not set" };
  const from = activationFrom(env);
  if (!from) return { error: "EF_HR_EMAIL_FROM is not set" };
  // ACM-004 (client 2026-12-10): the agency accountant (commissions only)
  const role = mail.role === "agency_admin" ? "the business admin agent" : mail.role === "student" ? "a student" : mail.role === "agency_accountant" ? "the agency accountant (commissions, invoices and payments)" : "an agent";
  const where = mail.agencyName ? ` for ${mail.agencyName}` : "";
  const expires = mail.expiresAt ? new Date(mail.expiresAt).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: institutionTimeZone() }) : "";
  const intro = `Hello ${mail.name || "there"},`;
  const body = `You have been invited to the ${rtoShort()} portal as ${role}${where}. Open the link below to activate your access and create your password. Until you do, the portal stays locked for this invitation.`;
  const note = `${expires ? `This link works until ${expires}. ` : ""}If you did not expect this email, you can ignore it; nothing changes unless you open the link.`;
  const subject = `Activate your ${rtoShort()} portal access`;
  const text = `${intro}\n\n${body}\n\nActivate access: ${mail.link}\n\n${note}`;
  const html = simpleEmailHtml({ brand: from.name, heading: "Activate your portal access", paragraphs: [intro, body], button: { label: "Activate access and create password", url: mail.link }, note });
  const display = from.name.replace(/[\u0000-\u001f\u007f<>"\\]/g, " ").trim().slice(0, 100);
  try {
    const response = await request(postmarkUrl(env), {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-Postmark-Server-Token": token },
      body: JSON.stringify({ From: `"${display}" <${from.email}>`, To: mail.to, Subject: subject, TextBody: text, HtmlBody: html, MessageStream: "outbound", TrackOpens: false, TrackLinks: "None" }),
      signal: AbortSignal.timeout(15_000),
    });
    const result = await response.json().catch(() => null) as { ErrorCode?: number } | null;
    return response.status === 200 && result?.ErrorCode === 0 ? { ok: true } : { error: `postmark ${response.status}/${result?.ErrorCode ?? "?"}` };
  } catch {
    return { error: "postmark unreachable" };
  }
}
