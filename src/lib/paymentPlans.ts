// PAYMENT-PLANS (owner, 2026-12-07): Finance › Payment plans (public.payment_plan_admin) and the student's payment notices on the portal
// dashboard (public.portal_payment_notices). The flowchart's stages run in the database (payment_plans_daily); these are the calls.
import { supabase } from "@/pages/admin/lib/supabase";
import { paymentsAction, signingAction, signingAdmin, type SigningContext } from "@/lib/signingApi";
import type { Invoice } from "@/pages/admin/lib/invoices";

export type PlanSchedule = "upfront" | "weeks" | "months" | "custom";
// COURSE-INSTALMENTS (owner, 2026-12-07): a custom plan's steps, due relative to the course start.
export interface PlanStep { label: string; kind: "amount" | "percent" | "rest"; value?: string; offset: string; unit: "days" | "weeks" | "months" }
export type PlanStatus = "awaiting_signature" | "active" | "on_hold" | "completed" | "cancelled";
export type InstalmentStage = "scheduled" | "issued" | "warning_1" | "warning_2" | "final" | "urgent_review" | "paid" | "closed" | "waived" | "cancelled";
export type NoticeKind = "invoice" | "reminder_3d" | "reminder_1d" | "due" | "reminder_manual" | "warning_1" | "warning_2" | "final" | "paid";

export interface PlanTemplate { id: string; name: string; courseIds: string[]; instalments: number; schedule: PlanSchedule; intervalCount: number | null; steps?: PlanStep[] | null;
  agreementTemplateId: string | null; agreementTemplateName: string | null; notes: string | null; active: boolean; students: number }
export interface PlanInvoiceItem { id: string; description: string; feeType: string; totalCents: number; addedOn: string | null; waived: boolean; waiveReason: string | null }
export type PlanInvoice = Omit<Invoice, "items"> & { items: PlanInvoiceItem[] };
export interface PlanNotice { kind: NoticeKind; title: string; createdAt: string; readAt: string | null; payBy: string | null }
export interface Instalment { id: string; seq: number; amountCents: number; issueDate: string; dueDate: string; stage: InstalmentStage; stageDueDate: string | null;
  holdKind: "hold" | "arrangement" | null; holdUntil: string | null; holdReason: string | null; arrangementRequestId: string | null;
  decision: string | null; decisionReason: string | null; decisionAt: string | null; invoice: PlanInvoice | null; notices: PlanNotice[] }
export interface PlanAudit { action: string; reason: string | null; detail: Record<string, unknown>; at: string; by: string }
export interface Plan { id: string; studentId: string; studentName: string; studentNumber: string | null; studentEmail: string | null; enrolmentId: string;
  courseId: string | null; courseCode: string | null; courseTitle: string | null; templateId: string | null; planName: string; totalCents: number;
  commencementDate: string; status: PlanStatus; signingRequestId: string | null; signingStatus: string | null; signedAt: string | null; createdAt: string;
  cancelReason: string | null; instalments: Instalment[]; audit: PlanAudit[] }
export interface PlanRow { id: string; studentName: string; studentNumber: string | null; courseCode: string | null; planName: string; status: PlanStatus;
  totalCents: number; commencementDate: string; stage: InstalmentStage | null; onHold: boolean; overdueCents: number; nextDue: string | null }
export interface EnrolmentPick { enrolmentId: string; studentId: string; studentName: string; studentNumber: string | null; email: string | null; courseId: string | null;
  courseCode: string | null; courseTitle: string | null; status: string; commencementDate: string | null; hasPlan: boolean }
export interface SchedulePreview { seq: number; amountCents: number; issueDate: string; dueDate: string }
export interface ReportRow { studentNumber: string | null; studentName: string; courseCode: string | null; invoiceNumber: string; type: string; issueDate: string;
  dueDate: string; amountCents: number; stage: InstalmentStage }
export interface Wording { kind: NoticeKind; title: string; body: string }

export const STAGE: Record<InstalmentStage, { label: string; tone: "muted" | "primary" | "warn" | "danger" | "success" }> = {
  scheduled: { label: "Scheduled", tone: "muted" }, issued: { label: "Invoice issued", tone: "primary" },
  warning_1: { label: "First warning", tone: "warn" }, warning_2: { label: "Second warning", tone: "warn" },
  final: { label: "Final warning · intention to cancel", tone: "danger" }, urgent_review: { label: "Urgent review · RTO Manager", tone: "danger" },
  paid: { label: "Paid", tone: "success" }, closed: { label: "Closed", tone: "muted" },
  waived: { label: "Waived", tone: "muted" }, cancelled: { label: "Cancelled", tone: "muted" },
};
export const PLAN_STATUS: Record<PlanStatus, string> = { awaiting_signature: "Waiting for the signed agreement", active: "Active", on_hold: "On hold", completed: "Completed", cancelled: "Cancelled" };
export const NOTICE_LABEL: Record<NoticeKind, string> = { invoice: "New invoice", reminder_3d: "Reminder before the due date", reminder_1d: "Reminder: due tomorrow", due: "Due today", reminder_manual: "Payment reminder",
  warning_1: "First warning", warning_2: "Second warning", final: "Notice of intention to cancel", paid: "Payment received" };
export const SCHEDULE_LABEL: Record<PlanSchedule, string> = { upfront: "Upfront in full", weeks: "Every N weeks", months: "Every N months", custom: "Course instalments (custom steps)" };
export const AUDIT_LABEL: Record<string, string> = { assigned: "Plan assigned", agreement_sent: "Agreement sent to sign", agreement_signed: "Agreement signed",
  invoice_issued: "Invoice issued", warning_1: "First warning, late fee line added", warning_2: "Second warning, late fee line added",
  final: "Final warning (notice of intention to cancel), late fee line added", urgent_review: "Moved to the RTO Manager's urgent review", paid: "Paid in full",
  closed: "Closed", hold: "Put on hold", arrangement: "Approved payment arrangement", arrangement_sent: "Arrangement sent to sign", hold_released: "Hold released",
  fee_waived: "Late fee waived", plan_cancelled: "Plan cancelled", decision_more_time: "Decision: more time", decision_start_cancellation: "Decision: start the cancellation process",
  decision_paid_elsewhere: "Decision: paid / settled", notice_invoice: "Portal notice: new invoice", notice_reminder_3d: "Portal notice: reminder",
  notice_reminder_1d: "Portal notice: due tomorrow", notice_warning_1: "Portal notice: first warning", notice_warning_2: "Portal notice: second warning",
  notice_final: "Portal notice: intention to cancel", notice_paid: "Portal notice: payment received" };

export async function planAdmin<T>(action: string, data: Record<string, unknown> = {}): Promise<T> {
  const result = await supabase.rpc("payment_plan_admin", { p_action: action, p_data: data });
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

/** Active Signing templates a student can sign (for the plan agreement and payment arrangements). */
export async function studentSignTemplates(): Promise<{ id: string; name: string }[]> {
  const ctx = await signingAdmin<SigningContext>("list");
  return (ctx.templates ?? []).filter((t) => t.status === "active" && !t.system_key && (t.audience === "any" || t.audience === "student") && t.kind !== "email")
    .map((t) => ({ id: t.id, name: t.name }));
}

/** Sends a Signing template to the plan's student (the student is the only signer) and links the request to the plan or to an instalment's arrangement. */
export async function sendForSigning(plan: Plan, templateId: string, link: { planId: string } | { instalmentId: string }): Promise<void> {
  if (!plan.studentEmail) throw new Error("The student has no email address: add it to the student record first.");
  const ctx = await signingAdmin<SigningContext>("list");
  const template = (ctx.templates ?? []).find((t) => t.id === templateId);
  if (!template) throw new Error("The Signing template was not found.");
  const roles = [...(template.roles ?? [])].sort((a, b) => a.order - b.order);
  if (roles.length > 1) throw new Error(`"${template.name}" has ${roles.length} signers. Use a template with the student as its only signer.`);
  const role = roles[0];
  const created = await signingAction<{ id: string }>({ action: "create", templateId, subjectType: "student", subjectId: plan.studentId,
    recipients: [{ name: plan.studentName, email: plan.studentEmail, role: role?.key ?? "student", label: role?.label ?? "Student", order: 1, required: true }] });
  await planAdmin("link_request", { ...link, requestId: created.id });
  await signingAction({ action: "send", id: created.id });
}

/** The Excel file of the daily report (Student Support). */
export async function downloadReport(date: string, rows: ReportRow[]): Promise<void> {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  const head = ["Student ID", "Student name", "Course", "Invoice no", "Invoice type", "Issue date", "Due date", "Amount owing", "Stage"].map((value) => ({ value, fontWeight: "bold" as const }));
  const asDate = (d: string) => ({ type: Date, value: new Date(`${d.slice(0, 10)}T00:00:00Z`), format: "dd/mm/yyyy" });
  const data = rows.map((r) => [{ type: String, value: r.studentNumber ?? "" }, { type: String, value: r.studentName }, { type: String, value: r.courseCode ?? "" },
    { type: String, value: r.invoiceNumber }, { type: String, value: r.type }, asDate(r.issueDate), asDate(r.dueDate),
    { type: Number, value: r.amountCents / 100, format: "$#,##0.00" }, { type: String, value: STAGE[r.stage]?.label ?? r.stage }]);
  await writeXlsxFile([head, ...data], { columns: [{ width: 14 }, { width: 28 }, { width: 12 }, { width: 18 }, { width: 30 }, { width: 12 }, { width: 12 }, { width: 14 }, { width: 30 }] })
    .toFile(`invoices-issued-${date}.xlsx`);
}

// ---------------------------------------------------------------- student portal
export interface PortalNotice { id: string; kind: NoticeKind; title: string; body: string; createdAt: string; readAt: string | null; invoiceId: string | null; closed: boolean }
export interface PortalOpenInvoice { invoiceId: string; number: string; balanceCents: number; dueDate: string; stage: InstalmentStage }
export interface PortalPlan { planName: string; status: PlanStatus; signedAt: string | null; courseCode: string | null;
  instalments: { seq: number; amountCents: number; dueDate: string; stage: InstalmentStage }[] | null }
export interface PortalPayments { notices: PortalNotice[]; open: PortalOpenInvoice[]; plans: PortalPlan[] }

export async function portalPayments(): Promise<PortalPayments> {
  const r = await supabase.rpc("portal_payment_notices");
  if (r.error) throw new Error(r.error.message);
  const d = (r.data ?? {}) as Partial<PortalPayments>;
  return { notices: d.notices ?? [], open: d.open ?? [], plans: d.plans ?? [] };
}
export async function markNoticeRead(id: string): Promise<void> {
  const r = await supabase.rpc("portal_payment_notice_read", { p_notice: id });
  if (r.error) throw new Error(r.error.message);
}
/** Starts Stripe Checkout for the full balance of a plan invoice and returns its URL. */
export async function payInvoice(invoiceId: string): Promise<string> {
  const back = new URL(window.location.href); back.searchParams.delete("payment"); back.searchParams.delete("paymentId");
  const r = await paymentsAction<{ url?: string }>({ action: "invoice_checkout", invoiceId, returnUrl: back.href });
  if (!r?.url) throw new Error("The card payment could not start.");
  return r.url;
}
/** After Stripe sends the student back: reads the payment from Stripe and records it. */
export const confirmInvoicePayment = (paymentId: string) => paymentsAction<{ status?: string }>({ action: "invoice_confirm", paymentId });
