// PAYMENT-CHARTS (2026-12-09): what the Student / Agency portals and the public pay link page read and call for payments.
// Reads: portal_my_payments (the student's plans, open overdue requests, bank details only when staff allowed a bank transfer),
// portal_payment_notices, portal_my_fees (every invoice, for initial fees and other invoices), portal_student_payments /
// portal_students_payment_summary (agents, view only). Card payments go through the payments Edge function; amounts come only from the
// database (the browser never sends an amount). The database enforces every rule; its messages are shown as they are.
import { rtoZone } from "./brandText";
import { supabase } from "@/pages/admin/lib/supabase";
import { paymentsAction } from "@/lib/signingApi";
import { centsToDollars } from "@/lib/financeAdmin";
import type { StudentScholarship } from "@/lib/scholarships";
import { documentError } from "@/lib/documentErrors";

export const money = (cents: number | null | undefined) => centsToDollars(cents ?? 0);
/** A date (YYYY-MM-DD...) as DD/MM/YYYY. */
export const ddmmyyyy = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return d && m && y ? `${d}/${m}/${y}` : "—";
};
/** A timestamp as the Melbourne day, DD/MM/YYYY. */
export const tsDay = (ts: string | null | undefined) =>
  ts ? new Date(ts).toLocaleDateString("en-AU", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: rtoZone() }) : "—";

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw documentError(name, error);
  return data as T;
}

// ---------------------------------------------------------------- the student's plans (portal_my_payments)
export type InstalmentStatus = "upcoming" | "due" | "overdue" | "partially_paid" | "paid" | "waived" | "credited" | "on_hold" | "cancelled" | "excluded" | "draft";
export interface PortalInstalment {
  id: string; n: number; seq: number; kind: "tuition" | "charge"; label: string | null; amountCents: number; dueDate: string; payBy: string;
  status: InstalmentStatus; paidCents: number; creditedCents: number; balanceCents: number; invoiceId: string | null; invoiceNumber: string | null;
  partPaid: boolean; canPayEarly: boolean;
}
export interface PortalPayment {
  id: string; paidAt: string | null; amountCents: number; refundedCents: number; status: string; method: string | null; receiptNumber: string | null; receiptUrl: string | null;
}
export interface PortalCreditNote { id: string; number: string | null; amountCents: number; invoiceNumber: string | null; reason: string | null; status: string; appliedAt: string | null }
export interface PortalCharge {
  id: string; name: string; stage: string | null; amountCents: number; dueDate: string | null; reason: string | null; status: "charged" | "waived" | "reversed";
  waiverPending: boolean; invoiceId: string | null; invoiceNumber: string | null; balanceCents: number | null;
  /** finance_fee_charges.category (late_fee, reassessment, contractual, other) and whether it is a custom fee (INITIAL-FEES part 2). */
  category?: string; custom?: boolean;
}
/** INITIAL-FEES part 2: a charged fee from the fee library or a custom fee (not a late fee: that belongs to the overdue case) with a balance is paid with Pay now. */
export const canPayCharge = (c: PortalCharge) => c.category !== "late_fee" && c.status === "charged" && !c.waiverPending && !!c.invoiceId && (c.balanceCents ?? 0) > 0;
export interface PortalPlan {
  id: string; version: number; status: "active" | "completed" | "on_hold"; planName: string | null; enrolmentId: string; courseCode: string | null; courseTitle: string | null;
  paused: boolean; acknowledgedVersion: number | null; acknowledgedAt: string | null;
  lines: { totalPayableCents: number; chargesCents: number; paidCents: number; balanceCents: number; overdueCents: number; creditCents: number;
    /** SCHOLARSHIPS (client 2026-12-10): applied scholarships and the course fee before them. */ scholarshipCents?: number; courseFeeCents?: number };
  /** SCHOLARSHIPS: the applied scholarships of the plan (their letter is a student-visible Qualification document). */ scholarships?: StudentScholarship[];
  instalments: PortalInstalment[]; payments?: PortalPayment[]; charges: PortalCharge[]; creditNotes: PortalCreditNote[]; invoices?: PlanInvoice[];
  versions: { version: number; reason: string | null; at: string }[];
}
export interface RequestItem { invoiceId: string; invoiceNumber: string | null; kind: string; description: string | null; dueDate: string | null; amountCents: number }
export interface PaymentRequest { id: string; version: number; amountCents: number; items: RequestItem[]; status: string; createdAt: string }
/** Every invoice of the plan's Qualification (student_invoices.kind: tuition, non_tuition, late_fee, reassessment, other). */
export interface PlanInvoice {
  id: string; number: string | null; kind: "tuition" | "non_tuition" | "late_fee" | "reassessment" | "other" | null; description: string | null;
  invoiceDate: string | null; dueDate: string | null; totalCents: number; paidCents: number; creditedCents: number; balanceCents: number; void: boolean;
}
/** The open overdue case of a Qualification: its stage, the stage's deadline, late fees so far, paused by a hold or an assessment. */
export interface OverdueCase { stage: "warning_1" | "warning_2" | "final" | "urgent_review"; stageDueOn: string | null; lateFeesCents: number; paused: boolean }
export interface PortalRequest extends PaymentRequest { enrolmentId: string; courseCode: string | null; payUrl: string; case?: OverdueCase | null }
export interface BankDetails { accountName: string; bsb: string; accountNumber: string }
export interface MyPaymentsData { plans: PortalPlan[]; requests: PortalRequest[]; bank: BankDetails | null }

export async function myPayments(): Promise<MyPaymentsData> {
  const d = await rpc<Partial<MyPaymentsData> | null>("portal_my_payments");
  const bank = d?.bank && d.bank.accountName && d.bank.bsb && d.bank.accountNumber ? d.bank : null;
  return { plans: d?.plans ?? [], requests: d?.requests ?? [], bank };
}
/** A new plan version after a variation: the student has seen it. */
export const acknowledgePlan = (planId: string, version: number) => rpc<{ acknowledgedVersion: number }>("portal_plan_acknowledge", { p_plan: planId, p_version: version });
export const needsAcknowledgement = (p: PortalPlan) => p.version > 1 && (p.acknowledgedVersion ?? 0) < p.version;

export const INSTALMENT_STATUS: Record<string, { label: string; cls: string }> = {
  upcoming: { label: "Upcoming", cls: "bg-background-200 text-foreground-700" }, due: { label: "Due", cls: "bg-amber-100 text-amber-900" },
  overdue: { label: "Overdue", cls: "bg-red-100 text-red-800" }, partially_paid: { label: "Part paid", cls: "bg-sky-100 text-sky-900" },
  paid: { label: "Paid", cls: "bg-emerald-100 text-emerald-800" }, waived: { label: "Waived", cls: "bg-background-200 text-foreground-700" },
  credited: { label: "Credited", cls: "bg-emerald-50 text-emerald-800" }, on_hold: { label: "On hold", cls: "bg-sky-100 text-sky-900" },
  cancelled: { label: "Cancelled", cls: "bg-background-200 text-foreground-500" }, excluded: { label: "Removed", cls: "bg-background-200 text-foreground-500" },
  draft: { label: "Draft", cls: "bg-background-200 text-foreground-700" },
};
export const PLAN_STATUS: Record<string, string> = { active: "Active", completed: "Paid in full", on_hold: "On hold", draft: "Draft", awaiting_signature: "Awaiting signature", cancelled: "Cancelled" };
export const METHOD_LABEL: Record<string, string> = { stripe: "Card (online)", bank_transfer: "Bank transfer", cash: "Cash", card_reception: "Card at reception", other: "Other" };

/** What paying early charges: the open invoice's balance, else the instalment's amount. */
export const earlyAmount = (i: PortalInstalment) => (i.invoiceId ? i.balanceCents : i.amountCents);
/** Card payment of one upcoming instalment (its full amount): the Stripe Checkout address. */
export async function payInstalmentEarly(instalmentId: string, returnUrl: string): Promise<string> {
  const r = await paymentsAction<{ url?: string }>({ action: "instalment_checkout", instalmentId, returnUrl });
  if (!r?.url) throw new Error("The card payment could not start.");
  return r.url;
}
/** INITIAL-FEES part 2: card payment of a charged library or custom fee (its invoice's full balance): the payments function's invoice_checkout,
 *  which calls portal_invoice_payment with the student's session (the database checks the invoice and gives the amount). */
export async function payInvoiceNow(invoiceId: string, returnUrl: string): Promise<string> {
  const r = await paymentsAction<{ url?: string }>({ action: "invoice_checkout", invoiceId, returnUrl });
  if (!r?.url) throw new Error("The card payment could not start.");
  return r.url;
}
/** Back from Stripe (an instalment paid early): re-reads the payment from Stripe. */
export const confirmMyPayment = (paymentId: string) => paymentsAction<{ status: string; receiptUrl: string | null }>({ action: "invoice_confirm", paymentId });
/** The pay link token in a request's payUrl (/pay/<token>). */
export const payLinkToken = (payUrl: string) => payUrl.split("/pay/")[1]?.split(/[?#]/)[0] ?? "";

// ---------------------------------------------------------------- the permanent pay link (no sign-in; anon key + token)
export interface LinkStatus {
  firstName: string; courseCode?: string | null; courseTitle?: string | null; request?: PaymentRequest | null;
  lastPayment: { paidAt: string | null; amountCents: number | null; receiptNumber: string | null } | null;
  /** INITIAL-FEES (owner 2026-12-11): an application's initial-fees link: pay the first part or more, up to the balance. */
  kind?: "initial_fees"; reference?: string; cancelled?: boolean;
  fees?: Omit<import("@/lib/initialFees").InitialFees, "gate" | "canManage" | "log" | "refunds">;
}
export const linkStatus = (token: string) => paymentsAction<LinkStatus>({ action: "link_status", token });
export async function linkCheckout(token: string, returnUrl: string, amountCents?: number): Promise<string> {
  const r = await paymentsAction<{ url?: string }>({ action: "link_checkout", token, returnUrl, ...(amountCents != null ? { amountCents } : {}) });
  if (!r?.url) throw new Error("The card payment could not start.");
  return r.url;
}
export const linkConfirm = (token: string, paymentId: string) =>
  paymentsAction<LinkStatus & { payment: { id: string; status: string; receiptUrl: string | null } | null }>({ action: "link_confirm", token, paymentId });

// ---------------------------------------------------------------- invoices (portal_my_fees) and documents
export interface PortalInvoice {
  id: string; number: string | null; date: string | null; dueDate: string | null; courseCode: string | null; description: string | null;
  totalCents: number; paidCents: number; creditedCents: number; balanceCents: number; status: "void" | "paid" | "overdue" | "part_paid" | "unpaid";
  planInstalmentId: string | null; items: { description: string; feeType: string | null; totalCents: number; waived: boolean }[];
}
export const myInvoices = async () => (await rpc<{ invoices: PortalInvoice[] } | null>("portal_my_fees"))?.invoices ?? [];
/** Initial fees (Application / Enrolment and Material fees): non-tuition, never deducted from tuition. */
export const isInitialFees = (v: Pick<PortalInvoice, "description">, kind?: PlanInvoice["kind"]) => kind === "non_tuition" || /^initial fees/i.test(v.description ?? "");
export const INVOICE_STATUS: Record<PortalInvoice["status"], { label: string; cls: string }> = {
  paid: { label: "Paid", cls: "bg-emerald-100 text-emerald-800" }, overdue: { label: "Overdue", cls: "bg-red-100 text-red-800" },
  part_paid: { label: "Part paid", cls: "bg-sky-100 text-sky-900" }, unpaid: { label: "To pay", cls: "bg-amber-100 text-amber-900" }, void: { label: "Void", cls: "bg-background-200 text-foreground-500" },
};

type InvoicePdf = typeof import("@/lib/invoicePdf");
/** Builds and downloads the invoice PDF (letterhead); the database checks it is the student's own invoice. */
export async function downloadInvoice(invoiceId: string): Promise<void> {
  const [pdf, doc] = await Promise.all([import("@/lib/invoicePdf"), rpc<Parameters<InvoicePdf["buildInvoicePdf"]>[0]>("student_invoice_document", { p_invoice: invoiceId })]);
  saveBytes(await pdf.buildInvoicePdf(doc), `Invoice-${doc.invoice.number ?? invoiceId}.pdf`);
}
/** Builds and downloads the receipt PDF (letterhead). */
export async function downloadReceipt(paymentId: string): Promise<void> {
  const [pdf, doc] = await Promise.all([import("@/lib/invoicePdf"), rpc<Parameters<InvoicePdf["buildReceiptPdf"]>[0]>("payment_receipt_document", { p_payment: paymentId })]);
  saveBytes(await pdf.buildReceiptPdf(doc), `Receipt-${doc.payment.receiptNumber ?? paymentId}.pdf`);
}
function saveBytes(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" }));
  const a = document.createElement("a"); a.href = url; a.download = name.replace(/[^\w.-]+/g, "-"); document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// ---------------------------------------------------------------- notices (payment_plan_notices kinds, 20261209392000 / 393000)
export type NoticeKind = "invoice" | "reminder_3d" | "reminder_1d" | "due" | "reminder_manual" | "warning_1" | "warning_2" | "final" | "paid" | "plan_active"
  | "variation" | "case_closed" | "credit_note" | "fee_charged" | "refund_done" | "hold";
export const NOTICE_LABEL: Record<NoticeKind, string> = {
  invoice: "New invoice", reminder_3d: "Reminder: due in 3 days", reminder_1d: "Reminder: due in 24 hours", due: "Due today", reminder_manual: "Payment reminder",
  warning_1: "First warning", warning_2: "Second warning", final: "Final notice", paid: "Payment received", plan_active: "Payment plan active",
  variation: "Payment plan changed", case_closed: "Overdue cleared", credit_note: "Credit note", fee_charged: "Fee charged", refund_done: "Refund paid", hold: "Payment hold",
};
export interface PortalNotice { id: string; kind: NoticeKind; title: string; body: string; createdAt: string; readAt: string | null; invoiceId: string | null; closed: boolean }
export const myNotices = async () => (await rpc<{ notices: PortalNotice[] } | null>("portal_payment_notices"))?.notices ?? [];
export const markNoticeRead = (id: string) => rpc<void>("portal_payment_notice_read", { p_notice: id });
const CASE_KINDS: NoticeKind[] = ["warning_1", "warning_2", "final", "case_closed"];
/** The overdue stage now (the latest warning / final notice, unless the overdue was cleared after it). With courseCode, only that course's notices. */
export function overdueStage(notices: PortalNotice[], courseCode?: string | null): PortalNotice | null {
  const latest = notices.filter((n) => CASE_KINDS.includes(n.kind) && (!courseCode || n.body.includes(courseCode)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return latest && latest.kind !== "case_closed" ? latest : null;
}
export const STAGE_LABEL: Record<string, string> = { warning_1: "First warning", warning_2: "Second warning", final: "Final notice", urgent_review: "Final notice period ended: under review" };

// ---------------------------------------------------------------- Contact Us: Fees & payments (portal_fee_request)
export type FeeTopic = "extension" | "hardship" | "payment_made" | "incorrect_invoice" | "waiver" | "variation" | "refund";
export const FEE_TOPICS: { value: FeeTopic; label: string }[] = [
  { value: "extension", label: "Payment extension" }, { value: "hardship", label: "Financial hardship" }, { value: "payment_made", label: "I have made a payment" },
  { value: "incorrect_invoice", label: "Incorrect invoice" }, { value: "waiver", label: "Fee waiver" }, { value: "variation", label: "Change my payment plan" },
  { value: "refund", label: "Refund" },
];
export const feeRequest = (input: { topic: FeeTopic; subject: string; body: string; attachments: unknown[]; enrolmentId: string | null; amountCents: number | null }) =>
  rpc<{ id: string; ref: string; refundId?: string }>("portal_fee_request", {
    p_topic: input.topic, p_subject: input.subject, p_body: input.body, p_attachments: input.attachments, p_enrolment: input.enrolmentId, p_amount_cents: input.amountCents,
  });

// ---------------------------------------------------------------- agents (view only)
export interface AgentPaymentSummary { studentId: string; status: "none" | "overdue" | "on_hold" | "paid" | "up_to_date"; overdueCents: number; balanceCents: number; nextDue: string | null; nextCents: number | null }
export const agentPaymentSummary = (studentIds: string[]) =>
  studentIds.length ? rpc<AgentPaymentSummary[]>("portal_students_payment_summary", { p_students: studentIds }) : Promise.resolve([] as AgentPaymentSummary[]);
export const agentStudentPlans = async (studentId: string) => (await rpc<{ plans: PortalPlan[] } | null>("portal_student_payments", { p_student: studentId }))?.plans ?? [];
