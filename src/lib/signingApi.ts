import { brandText } from "./brandText";
import { supabase } from "@/pages/admin/lib/supabase";
import { ruleNumber } from "@/lib/businessRules";
import type { AbrConfirmed, AbrDetails } from "../../supabase/functions/_shared/validation/abr";
import type { PlaceDetails } from "../../supabase/functions/_shared/google-places";
import { docxXmlToText } from "../../supabase/functions/_shared/signing";

export type SignFieldType = "signature" | "initials" | "date" | "name" | "text" | "checkbox";
export interface SigningRole { key: string; label: string; order: number; required: boolean }
/** A field placed on a template: `role` is a signer role, or "sender" for text the sender prints (a variable on a PDF template). */
export interface TemplateField { type: SignFieldType; role: string; page: number; x: number; y: number; w: number; h: number; required?: boolean; label?: string; value?: string; /** BOX-MAP: what the box is linked to (a detail of the record or an answer the flow saves). */ key?: string | null }
/** One template table (20261113170000): documents to sign (text or PDF) and the HRMS letters and emails (rich `body_html`, `subject`, one default per category). */
export interface SigningTemplate {
  id: string; name: string; title: string; body: string | null; body_html?: string | null; subject?: string | null;
  /** TPL-02: header and footer repeated on every page; [Variable] tokens active (templates saved in the sectioned editor). */
  header_html?: string | null; footer_html?: string | null; bracket_variables?: boolean; use_letterhead?: boolean;
  kind: "text" | "pdf" | "email"; audience: "any" | "student" | "employee" | "agent" | "agency"; category: string; status: "active" | "archived";
  /** The agent onboarding blanks (agent_application_form, agent_agreement, agent_referee_check_form): never offered in New signing request. */
  system_key?: string | null;
  /** DYNAMIC-DOCUMENTS: the fields this version adds, removes or changes, and how it came about. */
  form?: unknown; form_note?: unknown;
  /** Application form templates: the one that prints every newly signed application (application_form_template_set_default). */
  is_default?: boolean;
  // rule-policy: technical doc-version-minor-major 2026-12-24 owner (DOC-VERSION-MINOR-MAJOR): version labels and flows display; no configurable value.
  version: number; version_major?: number | null; version_minor?: number | null; roles: SigningRole[]; fields: TemplateField[]; signing_mode: "sequential" | "parallel"; expiry_days: number; reminder_days: number; source_pages: number | null; updated_at: string; created_at?: string;
  /** Stripe: requests made from the template ask the signer for this payment (hr.sign_templates payment_* columns). */
  payment_enabled?: boolean; payment_amount_cents?: number | null; payment_currency?: string | null; payment_description?: string | null; payment_timing?: PaymentTiming | null;
}
export type PaymentTiming = "before_sign" | "after_sign";
/** The Stripe payment on a request as signing_admin `list` and `detail` return it (null when the request has none). */
export interface SigningPayment {
  id: string; amount_cents: number; currency: string; description: string; timing: PaymentTiming; status: string; paid_at: string | null; amount_paid_cents: number | null;
  amount_refunded_cents?: number | null; failure_reason: string | null; livemode: boolean | null; checkout_open: boolean; payer_email?: string | null; updated_at?: string;
}
/**
 * OFFER-PAY-GATE: the offer letter's own state as the payments function reports it (public.offer_signing_state). `offer` false for a
 * document that is not an offer letter. `paymentRequired`: a deposit is printed on the letter, a live Stripe payment exists and Stripe has
 * not verified it yet; the server accepts the offer only once it has (acceptedAt, acceptedVia 'signing_and_payment').
 */
export interface OfferSigningState {
  offer: boolean; institution?: { name: string | null; logo: string | null } | null;
  letterId?: string; signedAt?: string | null; acceptedAt?: string | null; acceptedVia?: string | null; depositPaidAt?: string | null;
  paymentAmountCents?: number | null; paymentCurrency?: string; paymentRequired?: boolean; hasPayment?: boolean; mismatch?: boolean; applicationStatus?: string;
  /** "CoE", or "VoE" when the chosen intake's study load is voe (the wording after the deposit is paid). */
  coeLabel?: string;
  /** OFFER-SIGN-PAY (client 2026-12-16): once signed, step 2 "Pay your initial fees": the amounts due now (from the database) and the pay token. */
  initialFees?: { payToken: string; state: "none" | "due" | "partial" | "paid"; billedCents: number; paidCents: number; balanceCents: number;
    dueNowCents: number; pendingAfterCents: number; restDueDate: string | null; closed: boolean } | null;
}
/** What the `payments` function tells a link holder (status / checkout / confirm) and an administrator (refresh). */
export interface PaymentView {
  required: boolean; stripeReady?: boolean; mustPayBeforeSigning?: boolean; canPay?: boolean; alreadyPaid?: boolean; offer?: OfferSigningState | null;
  payment: { id: string; description: string; amountCents: number; currency: string; timing: PaymentTiming; status: string; paidAt: string | null; amountPaidCents: number | null; failureReason: string | null; testMode: boolean; receiptUrl?: string | null } | null;
}
/** The amount, currency, description and timing an administrator sets on a template or a request (amount in dollars). */
export interface PaymentInput { amount: number; currency: string; description: string; timing: PaymentTiming }
export const PAYMENT_TIMING: Record<PaymentTiming, string> = { before_sign: "Before signing", after_sign: "After signing" };
export const PAYMENT_STATUS: Record<string, { label: string; tone: "primary" | "secondary" | "success" | "muted" | "warn" }> = {
  pending: { label: "Pending", tone: "warn" }, open: { label: "Checkout open", tone: "secondary" }, processing: { label: "Processing", tone: "secondary" },
  paid: { label: "Paid", tone: "success" }, failed: { label: "Failed", tone: "primary" }, refunded: { label: "Refunded", tone: "muted" }, canceled: { label: "Cancelled", tone: "muted" },
};
export const paymentStatus = (status: string) => PAYMENT_STATUS[status] ?? { label: status.replaceAll("_", " "), tone: "muted" as const };
/** 12345 cents in "aud" as "$123.45" (the browser's locale rules for that currency). */
export function formatMoney(cents: number, currency: string): string {
  const code = (currency || "AUD").toUpperCase();
  try { return new Intl.NumberFormat("en-AU", { style: "currency", currency: code }).format(cents / 100); }
  catch { return `${code} ${(cents / 100).toFixed(2)}`; }
}
/** The payment as typed into the shared form (amount in dollars as text). */
export interface PaymentDraft { amount: string; currency: string; description: string; timing: PaymentTiming }
export const paymentDraft = (input: PaymentInput | null | undefined, description = ""): PaymentDraft => input
  ? { amount: input.amount.toFixed(2), currency: input.currency.toUpperCase(), description: input.description, timing: input.timing }
  : { amount: "", currency: "AUD", description, timing: "before_sign" };
/** A request's payment as the admin edits it (null when the request has none). */
export const paymentOfRecord = (payment: SigningPayment | null | undefined): PaymentInput | null => payment
  ? { amount: payment.amount_cents / 100, currency: payment.currency.toUpperCase(), description: payment.description, timing: payment.timing } : null;
/** The same checks hr.sign_payment_input makes, before the round trip. */
export function validatePayment(draft: PaymentDraft): PaymentInput {
  const amount = Number(draft.amount);
  if (!draft.amount.trim() || !Number.isFinite(amount) || amount < 0.5 || amount > 999999.99) throw new Error("Enter a payment amount between 0.50 and 999,999.99.");
  const currency = draft.currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Use a 3-letter currency code for the payment, such as AUD.");
  const description = draft.description.trim();
  if (description.length > 250) throw new Error("Keep the payment description to 250 characters.");
  return { amount: Math.round(amount * 100) / 100, currency, description, timing: draft.timing };
}
export const samePayment = (a: PaymentInput | null, b: PaymentInput | null) => (!a && !b) || (!!a && !!b
  && Math.round(a.amount * 100) === Math.round(b.amount * 100) && a.currency.toUpperCase() === b.currency.toUpperCase() && a.description.trim() === b.description.trim() && a.timing === b.timing);
export const describePayment = (p: PaymentInput) => `${formatMoney(Math.round(p.amount * 100), p.currency)} · ${PAYMENT_TIMING[p.timing].toLowerCase()}${p.description.trim() ? ` · ${p.description.trim()}` : ""}`;
/** Requests still open for a payment change (payment_set refuses the others); a paid, refunded or closed one is read-only. */
export const paymentEditable = (requestStatus: string, payment: SigningPayment | null | undefined) =>
  ["draft", "sent", "viewed", "partial"].includes(requestStatus) && !["paid", "refunded", "processing"].includes(payment?.status ?? "");
/** The payment a template asks for, as the compose dialog edits it (null when the template has none). */
export function templatePayment(template: Pick<SigningTemplate, "payment_enabled" | "payment_amount_cents" | "payment_currency" | "payment_description" | "payment_timing"> | null | undefined): PaymentInput | null {
  if (!template?.payment_enabled || template.payment_amount_cents == null) return null;
  return { amount: template.payment_amount_cents / 100, currency: (template.payment_currency ?? "aud").toUpperCase(), description: template.payment_description ?? "", timing: template.payment_timing ?? "before_sign" };
}
export interface SigningRecipient {
  id: string; role_key: string; role_label: string; name: string; email: string; signing_order: number; required: boolean; state: "pending" | "sent" | "viewed" | "signed" | "declined" | "skipped";
  sent_at: string | null; viewed_at: string | null; signed_at: string | null; declined_at: string | null; decline_reason: string | null; signer_name: string | null; signature_kind: string | null;
  ip: string | null; user_agent: string | null; delivery_error: string | null; reminder_count: number;
}
export interface SigningRequest {
  id: string; reference: string; title: string; state: string; status: string; category: string; signing_mode: "sequential" | "parallel"; subject_type: "student" | "employee" | "agent" | "agency" | null; subject_id: string | null;
  created_at: string; sent_at: string | null; expires_at: string | null; signed_at: string | null; completed_at: string | null; closed_reason: string | null; message: string | null;
  expiry_days: number; reminder_days: number; original_hash: string; signed_hash: string | null; certificate_hash: string | null; recipients: SigningRecipient[];
  payment?: SigningPayment | null;
}
export interface RequestField { id?: string; recipient_id: string; type: SignFieldType; page: number; x: number; y: number; w: number; h: number; required: boolean; label: string; value?: string | null }
export interface SigningEvent { id: number; event: string; at: string; recipient_id: string | null; recipient_name: string | null; detail: Record<string, unknown>; hash: string }
export interface SigningDetail extends SigningRequest {
  fields: RequestField[]; events: SigningEvent[]; chain_ok: boolean;
  notifications: Array<{ id: number; kind: string; audience: string; state: string; recipient_id: string | null; created_at: string; sent_at: string | null; error: string | null }>;
}
/* The released first-stage shapes (20261110154917 + 20261113100000), used by the fallback pages while the hosted backend is that version. */
export interface LegacySigningTemplate { id: string; name: string; title: string; body: string }
export interface LegacySigningRequest { id: string; title: string; recipient_name: string; recipient_email: string; state: string; created_at: string; expires_at: string | null; signed_at: string | null; delivery_error: string | null; profile_id?: string | null; edited?: boolean }
export interface LegacySigningContext { templates: LegacySigningTemplate[]; requests: LegacySigningRequest[] }
export interface LegacySigningView { id: string; title: string; recipientName: string; state: string; signedAt: string | null; consent: string; documentHash: string; url: string }
/** document-signing `preview`: the PDF as it will be sent (base64), the filled text, the template's own render and the variables the template uses. */
export interface SigningPreview { pdfBase64: string; title: string; text: string; templateText: string; edited: boolean; isHtml?: boolean; recipientName: string; recipientEmail: string; variables: string[]; templateName: string }
export interface SigningContext { templates: SigningTemplate[]; requests: SigningRequest[] }
export interface SigningSubject { name: string; email: string; values: Record<string, string> }
/** The agreement's Items 3 to 5 as sent with the application (2026-11-20). */
export interface OnboardingAgreementTerms { commencementDate: string | null; expiryDate: string | null; territory: string | null; commissionPercent: number | string | null;
  /** 2026-11-21: GST on the commission, set by SLIT staff only (null on onboardings sent before). */
  commissionGst?: "inclusive" | "exclusive" | null;
  /** INITIAL-FEES part 2: what the commission is on (null / "tuition": tuition only). */
  commissionOn?: "tuition" | "tuition_non_tuition" | null;
  /** 2026-11-21: SLIT's signatory, signed when SLIT sent the application (null on one sent before: added at approval). */
  slitSignatory?: OnboardingSlitSignatory | null }
/** SLIT's signatory block on the agreement: organisation, name, position, signature (a picture or a typed name) and the date signed. */
export interface OnboardingSlitSignatory { organisation: string; name: string; position: string; kind: "drawn" | "typed"; image: string | null; typed: string | null; signedOn: string }
/** The agent's witness on the agreement: preset (printed, read-only here) or to add on the signing page (typed name, drawn signature). */
export interface OnboardingWitnessPlan { preset: boolean; name: string | null; by: "admin" | "agent" | null; image: string | null }
/** What a link holder gets: their own fields only, and who else is signing. */
export interface SigningView {
  id: string; reference: string; title: string; state: string; message: string | null; expiresAt: string | null; signedAt: string | null; consent: string; documentHash: string; url: string;
  /** Offer letters: the emailed 6-digit code confirms the signer before signing (codeTo: the masked address it goes to). */
  requireCode?: boolean; codeTo?: string | null; offer?: { studentName: string; applicationReference: string; prepaidMore: "YES" | "NO" | null } | null;
  recipient: { id: string; name: string; email: string; role: string; state: string; signed_at: string | null };
  /** Agent onboarding (2026-11-17): the application form (the first `formPages` pages) and the agreement, sent as one document. */
  onboarding?: { id: string; formPages: number; agencyName: string; agencyId: string; kind?: string; stage?: string;
    /** 2026-11-20: the application request carries the agreement (P06) too, signed once; its terms and the witness (preset by staff, or added here). */
    combined?: boolean; agreement?: OnboardingAgreementTerms | null; witness?: OnboardingWitnessPlan | null } | null;
  /** F04 wizard (2026-11-19): the saved draft ("Save and continue later") and the register's facts for the Company summary. */
  application?: { draft: unknown; facts: unknown; savedAt: string | null;
    /** 2026-11-19: values with no box of their own (agent_acn), the keys the open filled, the wizard uploads (organisation chart, business profile). */
    prefill?: Record<string, string>; filled?: string[]; attachments?: Record<string, { name: string; size: number; at: string }>;
    /** 2026-11-18: a correction request from SLIT (only the flagged answers can change; the message shows at the top). */
    correction?: { round: number; message: string | null; flags: Record<string, string>; answers?: Record<string, string> } | null } | null;
  // "choice": YES / NO (offer letters: the pre-paid fee), made by the offer flow only, never placed in the editor.
  // `key`: the variable behind the field (agent onboarding); a tick box "<question>:<answer>" answers a question with its siblings.
  fields: Array<{ id: string; type: SignFieldType | "choice"; page: number; x: number; y: number; w: number; h: number; required: boolean; label: string; value: string | null; key?: string | null }>;
  signers: Array<{ name: string; role: string; state: string; order: number; required: boolean; me: boolean }>;
  /** DYNAMIC-DOCUMENTS: the questions its document version added, and the renamed ones. */
  form?: unknown;
}
export interface MySigningDocument { recipient_id: string; reference: string; title: string; status: string; my_state: string; role: string; sent_at: string | null; signed_at: string | null; expires_at: string | null; completed_at: string | null }

/** The eight statuses of the dashboard, from the stored state (`signed` is a completed request, `partial` one that some have signed). */
export const SIGNING_STATUS: Record<string, { label: string; tone: "primary" | "secondary" | "success" | "muted" | "warn" }> = {
  draft: { label: "Draft", tone: "muted" }, sent: { label: "Pending", tone: "warn" }, viewed: { label: "Viewed", tone: "secondary" }, partial: { label: "Partially signed", tone: "secondary" },
  signed: { label: "Completed", tone: "success" }, declined: { label: "Declined", tone: "primary" }, expired: { label: "Expired", tone: "muted" }, void: { label: "Voided", tone: "muted" },
};
/**
 * Fields the server fills when the signer signs (the offer's answer and the payment): the signer sees them greyed and sends no value.
 * Matched on the field label, case-insensitive and trimmed.
 */
export const AUTO_FIELDS: ReadonlyArray<{ label: string; type: "checkbox" | "text" }> = [
  { label: "Offer accepted", type: "checkbox" }, { label: "Payment made", type: "checkbox" }, { label: "Payment not made", type: "checkbox" },
  { label: "Payment date", type: "text" }, { label: "Amount paid", type: "text" },
];
export const isAutoField = (label: string | null | undefined) => { const key = String(label ?? "").trim().toLowerCase(); return AUTO_FIELDS.some((f) => f.label.toLowerCase() === key); };
export const RECIPIENT_STATE: Record<string, string> = { pending: "Waiting for their turn", sent: "Invited", viewed: "Opened", signed: "Signed", declined: "Declined", skipped: "Not needed" };
export const signingStatus = (status: string) => SIGNING_STATUS[status] ?? { label: status.replaceAll("_", " "), tone: "muted" as const };
export const signedCount = (request: SigningRequest) => `${request.recipients.filter((r) => r.state === "signed").length} of ${request.recipients.filter((r) => r.required).length || request.recipients.length} signed`;

export async function signingAdmin<T>(action: string, id: string | null = null, data: Record<string, unknown> = {}): Promise<T> {
  const result = await supabase.rpc("signing_admin", { p_action: action, p_id: id, p_data: data });
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}
export async function signingMine<T>(action: "list" | "token", id: string | null = null): Promise<T> {
  const result = await supabase.rpc("signing_mine", { p_action: action, p_id: id });
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}
/** The F04 wizard address boxes: Australian address suggestions for a link holder (document-signing proxies the address-search lookup). */
export async function signingAddressSearch(token: string, q: string): Promise<{ kind: "ok"; suggestions: Array<{ line: string; line2: string; suburb: string; state: string; postcode: string }> } | { kind: "unavailable" }> {
  try {
    const r = await signingAction<{ ok: boolean; suggestions?: Array<{ line: string; line2: string; suburb: string; state: string; postcode: string }> }>({ action: "address_search", token, q });
    return r.ok && Array.isArray(r.suggestions) ? { kind: "ok", suggestions: r.suggestions } : { kind: "unavailable" };
  } catch { return { kind: "unavailable" }; }
}
export async function signingAction<T>(body: Record<string, unknown>, file?: File): Promise<T> {
  return invokeFunction<T>("document-signing", body, "The signing request could not be completed.", file);
}
/** A new short-lived link to the signed document of this signing link (the Download button asks on every click). */
export async function signingDownloadUrl(token: string): Promise<string> {
  const r = await signingAction<{ url?: string }>({ action: "download", token });
  if (!r?.url) throw new Error("The download could not start.");
  return r.url;
}
/** The `payments` function (Stripe Checkout on a signing request): a link holder sends the signing token, an administrator their session. Errors come back as { error }. */
export function paymentsAction<T>(body: Record<string, unknown>): Promise<T> {
  return invokeFunction<T>("payments", body, "The payment request could not be completed.");
}
/** Sets (or, with null, removes) the payment on a request that is not sent out yet or not paid yet. */
export const paymentSet = (requestId: string, payment: PaymentInput | null) =>
  signingAdmin<{ payment: SigningPayment | null }>("payment_set", requestId, { payment: payment ? { ...payment, currency: payment.currency.trim().toLowerCase() } : null });
async function invokeFunction<T>(name: string, body: Record<string, unknown>, fallback: string, file?: File): Promise<T> {
  const form = file ? new FormData() : null;
  if (form && file) { form.set("data", JSON.stringify(body)); form.set("file", file); }
  const { data, error } = await supabase.functions.invoke(name, { body: form ?? body });
  if (error) {
    let message = fallback, code = "";
    try {
      const response = await error.context?.json();
      if (typeof response?.error === "string") message = response.error;
      if (typeof response?.code === "string") code = response.code;
    } catch { /* safe fallback */ }
    if (error.context?.status === 546) code ||= "WORKER_LIMIT";
    throw Object.assign(new Error(message), { code });
  }
  return data as T;
}
/** The platform stopped the worker (its CPU or memory limit), not a refusal: the same call may simply be made again. */
export const isWorkerLimit = (error: unknown) => (error as { code?: string } | null)?.code === "WORKER_LIMIT";
/**
 * Signs through the function, again up to twice when the platform stopped the worker. The database keeps one signature per person,
 * so a retry after a stop that came after the commit answers "already signed": that is reported as signed.
 */
export async function signWithRetry<T>(body: Record<string, unknown>, wait = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<T | { signed: true; retried: true }> {
  for (let attempt = 0; ; attempt++) {
    try { return await signingAction<T>(body); }
    catch (error) {
      if (attempt > 0 && /already signed/i.test((error as Error).message)) return { signed: true, retried: true };
      if (!isWorkerLimit(error) || attempt >= 2) throw error;
      await wait(800 * (attempt + 1));
    }
  }
}
/* ------------------------------------------------------------------ agent onboarding documents (2026-11-17) */
/** The two blanks shipped with the site, uploaded once to the Sign module as PDF templates (document-signing `agent_onboarding_install`). */
export const AGENT_ONBOARDING_BLANKS: ReadonlyArray<{ which: "form" | "agreement" | "referee"; name: string; path: string }> = [
  { which: "form", name: "Agent Application Form", path: "/templates/agent_application_form_template_blank.pdf" },
  { which: "referee", name: "Agent Referee Check Form", path: "/templates/agent_referee_check_form_template_blank.pdf" },
  { which: "agreement", name: "Agent Agreement", path: "/templates/agent_agreement_template_blank.pdf" },
];
export const ONBOARDING_TEMPLATES_MISSING = /Install the agent onboarding templates first(?: \((form|referee|agreement)\))?/i;
/** Installs the blanks the function asked for (the one named in its error), or all three. */
export async function installAgentOnboardingTemplates(only?: "form" | "referee" | "agreement" | null): Promise<Array<{ id: string; systemKey: string; fields: number; pages: number }>> {
  const out = [];
  for (const blank of AGENT_ONBOARDING_BLANKS.filter((b) => !only || b.which === only)) {
    // The first organisation's own files, or the neutral ones the server prints this organisation's details on.
    const path = brandText("SLIT") === "SLIT" ? blank.path : blank.path.replace("_template_blank.pdf", "_neutral.pdf");
    const response = await fetch(path);
    if (!response.ok) throw new Error(`The ${blank.name} blank is missing from the site (${path}).`);
    const file = new File([await response.blob()], path.split("/").pop() ?? "blank.pdf", { type: "application/pdf" });
    out.push(await signingAction<{ id: string; systemKey: string; fields: number; pages: number }>({ action: "agent_onboarding_install", which: blank.which }, file));
  }
  return out;
}
export interface AgentOnboardingSendResult { id: string; reference: string; onboardingId: string; stage?: string; sent: boolean; state?: string; warning?: string; override?: boolean; agent?: { name: string; email: string }; printed?: number; fields?: number }
/** Runs an onboarding action; installs the three blanks first when the Sign module does not have them yet, then tries once more. */
async function onboardingAction<T>(body: Record<string, unknown>, file?: File): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await signingAction<T>(body, file); }
    catch (error) {
      const missing = ONBOARDING_TEMPLATES_MISSING.exec((error as Error).message);
      if (!missing || attempt >= 3) throw error;
      await installAgentOnboardingTemplates((missing[1] as "form" | "referee" | "agreement" | undefined) ?? null);
    }
  }
}
/** Stage 1: the application form to the business's agent. */
export const sendAgentApplication = (input: { agencyId: string; agentId?: string | null; message?: string }) => onboardingAction<AgentOnboardingSendResult>({ action: "agent_onboarding_send_application", ...input });
export interface AgentAgreementSendInput {
  agencyId: string; onboardingId: string; agentId?: string | null; commencementDate: string; territory: string; commissionPercent: string; adminName: string; adminPosition: string;
  adminWitnessName?: string; message?: string; overrideReason?: string;
  /** AGREEMENT-PERIOD-RENEWAL (2026-12-11): the agreement end date (empty: start + agents.agreement_term_years). */
  endDate?: string;
  /** The SLIT witness: a typed name and a DRAWN signature (never typed), or nothing (2026-11-20). */
  adminWitness?: { name: string; png: string } | null;
  /** INITIAL-FEES part 2: what the commission is on (Item 4); empty: tuition only. */
  commissionOn?: "tuition" | "tuition_non_tuition";
  /** DYNAMIC-DOCUMENTS: SLIT's answers to the questions the agreement's version added. */
  added?: Record<string, string>;
  adminSignature: { kind: "saved" } | { kind: "drawn"; png: string; save?: boolean } | { kind: "typed"; name: string };
}
/** Stage 3: the agreement to the agent (at References received, or earlier with a typed reason). */
export const sendAgentAgreement = (input: AgentAgreementSendInput) => onboardingAction<AgentOnboardingSendResult>({ action: "agent_onboarding_send_agreement", ...input });
/** AGREEMENT-PERIOD-RENEWAL: the P06 as it will be sent (not signed by SLIT, nothing saved or sent): a PDF, with the period and version printed. */
export const previewAgentAgreement = (input: Omit<AgentAgreementSendInput, "adminSignature" | "onboardingId"> & { onboardingId?: string }) =>
  onboardingAction<{ pdf: string; startDate: string; endDate: string; version: number; page: number }>({ action: "agent_onboarding_agreement_preview", ...input });
/** The default agreement period (a renewal: from the day after the current end) and the version number the P06 prints. */
export interface AgreementPeriod { startDate: string; endDate: string; version: number; renewal: boolean; termYears: number; current: { version: number; startDate: string | null; endDate: string | null } | null }
export async function getAgreementPeriod(agencyId: string): Promise<AgreementPeriod> {
  const { data, error } = await supabase.rpc("acm_agreement_period", { p_agency: agencyId });
  if (error) throw new Error(error.message);
  return data as AgreementPeriod;
}
/** Reject the references: the onboarding is declined (reason kept for staff), its open requests voided, the agent emailed a polite decline. */
export const rejectOnboarding = (input: { onboardingId: string; reason: string }) => onboardingAction<{ id: string; stage: string; emailed: boolean; agent: { name: string; email: string } }>({ action: "agent_onboarding_reject", ...input });
/**
 * Onboarding per business (2026-11-19): Add business saves the business with its point of contact and sends the Agent Application Form
 * to the contact at once (the three blanks are installed first when missing, before anything is saved). `warning` when the business was
 * saved but the form could not be sent (Resend application on its page).
 */
export interface BusinessCreateResult { agencyId: string; businessId: string; agencyName: string; contactAgentId: string; application: AgentOnboardingSendResult | null; warning?: string; abrWarning?: string;
  /** 2026-11-20: nothing is emailed by Add business; a draft opens for the pre-send step. */
  presend?: boolean; onboardingId?: string | null }
/*
 * The pre-send step (owner brief 2026-11-20): staff fill or check the F04 (references left empty), the agreement terms and optionally the
 * agent's witness (typed name + drawn signature), then Save draft or Send to point of contact (ONE request: F04 + P06, signed once).
 */
export interface PresendField { id: string; key: string; type: string; label: string; required: boolean; page: number; value: string }
export interface PresendOpen {
  onboardingId: string | null; agency: { id: string; name: string; abn: string | null }; contact: { id: string; name: string; email: string } | null; fields: PresendField[];
  form?: unknown; facts: unknown; acn: string; marn: string; message: string; terms: { commencementDate: string; endDate?: string; territory: string; commissionPercent: string; commissionGst: "" | "inclusive" | "exclusive"; commissionOn?: "tuition" | "tuition_non_tuition" };
  witness: { name: string; png: string | null }; savedAt: string | null; savedBy: string | null;
  /** The SLIT signatory block (2026-11-21): the sending admin by default; their saved signature when they have one; today's date. */
  signatory: { organisation: string; name: string; position: string; savedSignature: string | null; signedOn: string };
}
/** The SLIT signature given in Prepare application: the saved one, drawn here (optionally saved for next time), or the name typed. */
export type SlitSignatureInput = { kind: "saved" } | { kind: "drawn"; png: string; save?: boolean } | { kind: "typed"; name: string };
export interface PresendData {
  answers: Record<string, string>; acn: string; marn: string; message: string; commencementDate: string; endDate?: string; territory: string; commissionPercent: string; witnessName: string; witnessPng: string | null;
  commissionGst: "" | "inclusive" | "exclusive"; commissionOn: "tuition" | "tuition_non_tuition"; adminName: string; adminPosition: string; adminSignature?: SlitSignatureInput;
}
export const openPresend = (agencyId: string) => onboardingAction<PresendOpen>({ action: "agent_onboarding_presend_open", agencyId });
export const savePresend = (agencyId: string, data: PresendData) => onboardingAction<{ onboardingId: string; savedAt: string }>({ action: "agent_onboarding_presend_save", agencyId, data });
export const sendPresend = (agencyId: string, data: PresendData) => onboardingAction<AgentOnboardingSendResult & { combined?: boolean; slitWitness?: boolean }>({ action: "agent_onboarding_presend_send", agencyId, data });
/** DYNAMIC-DOCUMENTS: an application nobody signed goes out again on the current versions, with everything already filled in; the old link stops. */
export const moveOnboardingVersion = async (onboardingId: string, added: Record<string, string>) => { await warmed(); return onboardingAction<AgentOnboardingSendResult & { from?: string; to?: string }>({ action: "agent_onboarding_move_version", onboardingId, added }); };
export const discardPresend = (onboardingId: string) => signingAction<{ discarded: boolean }>({ action: "agent_onboarding_presend_discard", onboardingId });
/** Makes the merged application form + agreement blank ready (cached once per template version) before Send. */
let warming: Promise<{ ready: boolean }> | null = null;
// rule-policy: technical multi-tenant 2027-01-01 owner (MULTI-TENANT): waits for the preparation under way; no value of its own.
export const warmPresend = () => warming ??= onboardingAction<{ ready: boolean }>({ action: "agent_onboarding_presend_warm" }).finally(() => { warming = null; });
/** The preparation still going on: sending waits for it, so the same documents are not prepared twice at once. */
const warmed = async () => { await warming?.catch(() => undefined); };
/** What staff confirmed from ABN Lookup on Add business (kept on the business for the F04 prefill). */
export type BusinessAbrInput = AbrConfirmed & { givenName: string; familyName: string };
export const createBusinessWithOnboarding = (input: { agency: Record<string, string>; contactEmail: string; contactName: string; message?: string; abr?: BusinessAbrInput; places?: BusinessPlacesInput }) =>
  onboardingAction<BusinessCreateResult>({ action: "agent_onboarding_business_create", ...input });
/**
 * ABN Lookup on Add business (ABR JSON service, administrators): configured false = no GUID set up yet (the earlier lookup is used);
 * ok false with reason invalid / not_found / unavailable; the answer is cached for the business about to be saved.
 */
export type AbnLookupResult = ({ configured: boolean; ok: true; details: AbrDetails; fetchedAt: string; cached: boolean } | { configured: boolean; ok: false; reason: "not_configured" | "invalid" | "not_found" | "unavailable"; message: string })
  & { places?: PlacesLookup };
/**
 * Google Maps (2026-11-24) beside the ABN lookup: configured false = no Google Maps key set on the server yet (nothing shown); ok false = no matching place
 * (or Google not answering); ok true = the office address, website and phone found (staff confirm and may edit them).
 */
export type PlacesLookup = { configured: boolean; ok: boolean; place?: PlaceDetails; reason?: string; message?: string; cached?: boolean };
/** The office details staff confirmed on Add business (kept on the business profile, blank keys only, for the F04). */
export interface BusinessPlacesInput { street: string; suburb: string; state: string; postcode: string; country: string; website: string; phone: string; placeId?: string; mapsUri?: string; name?: string; source: "google" | "staff" }
/** Add business > Search Google Maps (2026-11-24): any text, up to five places to pick from; nothing saved until the business is saved. */
export type PlacesSearchResult = { configured: boolean; ok: boolean; places?: PlaceDetails[]; reason?: string; message?: string };
export const searchGooglePlaces = (query: string, state?: string) => signingAction<PlacesSearchResult>({ action: "agent_onboarding_places_search", query, ...(state ? { state } : {}) });
/** Integrations > Connections > Google Maps > Check connection (administrators): one Text Search with the key in use; never returns the key. */
export type GoogleMapsCheck = { ok: boolean; reason?: string; status?: number; code?: string; message?: string; source: "connection" | "fallback_secret" | "none" };
export const checkGoogleMapsConnection = () => signingAction<GoogleMapsCheck>({ action: "integration_google_maps_check" });
export const lookupAbnDetails = (abn: string) => signingAction<AbnLookupResult>({ action: "agent_onboarding_abn_lookup", abn });
/** Activate (administrator): the business, its point of contact and every agent added meanwhile become active; one set-password email each. */
export interface BusinessActivateResult { businessId: string; name: string; contact: { id: string; name: string; email: string }; heldReleased: number; emailed: string[]; failed: string[]; skipped: Array<{ email: string; reason: string }> }
export const activateBusinessOnboarding = (businessId: string) => signingAction<BusinessActivateResult>({ action: "agent_onboarding_business_activate", businessId });
/**
 * Staff review of a signed F04 (2026-11-18): save edits (audited per field; a new PDF revision "edited by SLIT staff"), send it back to the
 * agency admin with the flagged fields, or approve: the business goes active and the agent agreement is sent (as Send agreement).
 */
export const saveApplicationReview = (onboardingId: string, changes: Record<string, string>) =>
  signingAction<{ changed: number; changes: Array<{ field: string; old: string; new: string }>; revision?: { id: string; revision: number } | null; warning?: string }>({ action: "agent_onboarding_review_save", onboardingId, changes });
export const sendApplicationBack = (input: { onboardingId: string; flags: Record<string, string>; message?: string }) =>
  onboardingAction<AgentOnboardingSendResult & { round?: number; to?: string; flagged?: number }>({ action: "agent_onboarding_correction_send", ...input });
export const approveAgency = (input: AgentAgreementSendInput) =>
  onboardingAction<{ approved: boolean; agencyStatus: string; agreement: AgentOnboardingSendResult | null; warning?: string; combined?: boolean; refereesPending?: number;
    /** A combined onboarding: the signed agreement countersigned, issued and emailed; sign-in emails released. */
    issued?: { issued: boolean; to: string | null; emailed: boolean; released: boolean; invitations: string[] } | null }>({ action: "agent_onboarding_approve", ...input });
/** Stage 2 by hand: the referee checks still outstanding (after a failed automatic send). */
export const sendRefereeChecks = (onboardingId: string) => onboardingAction<{ sent: number; skipped: number }>({ action: "agent_onboarding_send_referees", onboardingId });
/** A referee's email address (and name) changes: the old request is voided, a new referee check goes out. */
export const changeReferee = (input: { refereeId: string; email: string; name?: string }) => onboardingAction<{ email: string; sent: number }>({ action: "agent_onboarding_referee_change", ...input });
/** A signed referee check received by email, uploaded by staff. */
export const uploadRefereeForm = (refereeId: string, file: File) => onboardingAction<{ stage: string; notified: boolean }>({ action: "agent_onboarding_referee_upload", refereeId }, file);
/** A tick box that answers a question together with its siblings ("litigation_involved:YES"): the question and this box's answer. */
export function fieldGroup(key: string | null | undefined): { key: string; answer: string } | null {
  const text = String(key ?? ""); const colon = text.indexOf(":");
  return colon > 0 ? { key: text.slice(0, colon), answer: text.slice(colon + 1) } : null;
}

/** A saved header or footer (TPL-02); picking one copies its HTML into the template. */
export interface TemplatePart { id: string; kind: "header" | "footer"; name: string; html: string; updated_at: string }
export const listTemplateParts = () => signingAdmin<TemplatePart[]>("part_list");
export const saveTemplatePart = (part: { id?: string | null; kind: "header" | "footer"; name: string; html: string }) => signingAdmin<TemplatePart>("part_save", part.id ?? null, { kind: part.kind, name: part.name, html: part.html });
export const deleteTemplatePart = (id: string) => signingAdmin<{ id: string }>("part_delete", id);

export const pdfBytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
/** The text of a .docx file, for a text template (formatting is not kept). */
export async function docxText(file: File): Promise<string> {
  const maxMib = ruleNumber("signing.word_template_max_mib", 5); // Business Rules signing.word_template_max_mib
  if (file.size > maxMib * 1024 * 1024) throw new Error(`Choose a Word document of ${maxMib} MB or smaller.`);
  const { unzipSync, strFromU8 } = await import("fflate");
  let xml: Uint8Array | undefined;
  try { xml = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: (entry) => entry.name === "word/document.xml" && entry.originalSize <= 8 * 1024 * 1024 })["word/document.xml"]; }
  catch { throw new Error("This file is not a Word .docx document."); }
  if (!xml) throw new Error("This file is not a Word .docx document.");
  return docxXmlToText(strFromU8(xml));
}

/**
 * True when the database answers the second-stage signing actions (20261113140000). Until that migration is released on hosted, the
 * admin and signing pages show the released first-stage screens, so a frontend release before the database release breaks nothing.
 */
export async function signingUpgraded(): Promise<boolean> {
  const result = await supabase.rpc("signing_admin", { p_action: "subject_search", p_id: null, p_data: { type: "none" } });
  if (!result.error) return true;
  // The released function looks the id up before it rejects an action it does not know.
  if (/Unknown signing action|Signing request not found/i.test(result.error.message)) return false;
  throw new Error(result.error.message);
}
