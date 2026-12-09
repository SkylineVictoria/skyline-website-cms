// STUDENT-PAYMENTS (owner 2026-12-09): the student plan, its invoices and payments: staff (public.student_payment_plan_admin), the
// student (portal_my_payments, Pay now through the payments function), agents (portal_student_payments, view only) and Finance
// (finance_plan_instalments, finance_student_balances); invoice and receipt documents for the letterhead PDF.
import { supabase } from "@/pages/admin/lib/supabase";
import type { ConcessionType, InstalmentStatus, PaymentMethod } from "@/lib/studentPaymentsRules";
import type { LetterValue } from "../../supabase/functions/_shared/letter-variables";

export interface PlanLines {
  courseFeeCents: number; discountCents: number; depositCents: number; depositPaymentId: string | null; depositPaidAt: string | null;
  depositReceiptUrl: string | null; depositReference: string | null; concessionCents: number; concessionType: ConcessionType | null;
  concessionReason: string | null; totalPayableCents: number; gstCents: number; taxableCents: number; chargesCents: number;
  paidCents: number; balanceCents: number; overdueCents: number; creditCents: number;
}
export interface PlanInstalment {
  id: string; n: number; seq: number; kind: "tuition" | "charge"; label: string | null; amountCents: number; dueDate: string; payBy: string;
  stage: string; status: InstalmentStatus; paidCents: number; balanceCents: number; invoiceId: string | null; invoiceNumber: string | null;
  invoiceTotalCents: number | null; holdUntil: string | null; holdReason: string | null; locked: boolean; partPaid: boolean;
}
export interface PlanPayment {
  id: string; paidAt: string | null; amountCents: number; refundedCents: number; refundedAt: string | null; netCents: number; status: string;
  method: PaymentMethod | null; source: string; reference: string | null; receiptNumber: string | null; receiptUrl: string | null; refundReason: string | null;
  allocations: { invoiceId: string; invoiceNumber: string | null; amountCents: number }[]; unallocatedCents: number;
}
export interface PlanVersion { version: number; reason: string; changes: PlanChange[]; by: string | null; at: string }
export interface PlanChange { field: string; instalmentId?: string; old?: unknown; new?: unknown; instalments?: number; cents?: number }
export interface StudentPlan {
  id: string; version: number; status: string; planName: string; source: string | null; studentId: string; studentName: string; studentNumber: string | null;
  enrolmentId: string; courseId: string | null; courseCode: string | null; courseTitle: string | null; enrolmentType: string | null; qualificationStatus: string | null;
  coeNumber: string | null; courseStartDate: string | null; courseEndDate: string | null; commencementDate: string; anchorDay: number | null; pausedOn: string | null;
  upfrontChoice: boolean; createdAt: string; cancelReason: string | null; lines: PlanLines; instalments: PlanInstalment[]; payments?: PlanPayment[];
  versions: PlanVersion[]; voidedInvoices: { id: string; number: string | null; totalCents: number; dueDate: string | null; voidedAt: string }[];
}
export interface QualificationRow { enrolmentId: string; courseCode: string | null; courseTitle: string | null; status: string; type: string | null; inductedOn: string | null; hasPlan: boolean;
  basis: { courseFeeCents: number; discountCents: number; depositCents: number } | null }
export interface StudentPayments { plans: StudentPlan[]; qualifications: QualificationRow[] }
export interface BankDetails { accountName: string; bsb: string; accountNumber: string }

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await supabase.rpc(fn, args);
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}
const admin = <T>(action: string, data: Record<string, unknown> = {}) => call<T>("student_payment_plan_admin", { p_action: action, p_data: data });

export const studentPayments = (studentId: string) => admin<StudentPayments>("student", { studentId });
export const generatePlan = (enrolmentId: string, startDate?: string) => admin<StudentPlan>("generate", { enrolmentId, startDate: startDate || null });
export interface PlanSave { planId: string; version: number; totalCents: number; instalments: { id?: string; amountCents: number; dueDate: string }[];
  concessionType: ConcessionType | null; concessionReason: string; reason: string; upfrontChoice: boolean }
export const savePlan = (body: PlanSave) => admin<StudentPlan>("save", body as unknown as Record<string, unknown>);
export interface PaymentRecord { planId: string; amountCents: number; paidOn: string; method: Exclude<PaymentMethod, "stripe">; reference: string; note: string; instalmentId?: string | null }
export const recordPayment = (body: PaymentRecord) => admin<StudentPlan & { paymentId: string; receiptNumber: string | null }>("record_payment", body as unknown as Record<string, unknown>);
export const recordRefund = (body: { paymentId: string; amountCents: number; refundedOn: string; reason: string }) => admin<StudentPlan>("record_refund", body);
export const createCharge = (body: { planId: string; description: string; amountCents: number; dueDate: string; gst: "gst_free" | "inclusive"; feeType: string }) =>
  admin<StudentPlan>("create_invoice", body);
export const sendReminder = (instalmentId: string) => admin<StudentPlan>("send_reminder", { instalmentId });
export const emailInvoice = (invoiceId: string) => admin<StudentPlan>("email_invoice", { invoiceId });

// ---------------------------------------------------------------- student portal
export interface MyPayments { plans: StudentPlan[]; bank: BankDetails }
export async function myPayments(): Promise<MyPayments> {
  const d = await call<Partial<MyPayments>>("portal_my_payments", {});
  return { plans: d?.plans ?? [], bank: d?.bank ?? { accountName: "", bsb: "", accountNumber: "" } };
}

// ---------------------------------------------------------------- agents (view only)
export const agentStudentPayments = (studentId: string) => call<{ plans: StudentPlan[] }>("portal_student_payments", { p_student: studentId });
export interface AgentPaymentSummary { studentId: string; status: "none" | "overdue" | "on_hold" | "paid" | "up_to_date"; overdueCents: number; balanceCents: number; nextDue: string | null; nextCents: number | null }
export const agentPaymentSummary = (studentIds: string[]) =>
  studentIds.length ? call<AgentPaymentSummary[]>("portal_students_payment_summary", { p_students: studentIds }) : Promise.resolve([] as AgentPaymentSummary[]);

// ---------------------------------------------------------------- Finance
export interface FinanceInstalmentRow { instalmentId: string; planId: string; studentId: string; studentName: string; studentNumber: string | null; courseCode: string | null;
  n: number; kind: "tuition" | "charge"; label: string | null; dueDate: string; amountCents: number; paidCents: number; balanceCents: number; status: InstalmentStatus;
  invoiceId: string | null; invoiceNumber: string | null }
export interface FinanceInstalments { total: number; rows: FinanceInstalmentRow[]; summary: { overdueCents: number; overdueCount: number; dueWeekCents: number; dueWeekCount: number } }
export type InstalmentView = "all" | "overdue" | "due_week" | "unpaid" | "paid" | "on_hold";
export const financeInstalments = (filter: { view: InstalmentView; from?: string; to?: string; q?: string; sort?: string; dir?: "asc" | "desc"; limit?: number; offset?: number }) =>
  call<FinanceInstalments>("finance_plan_instalments", { p_data: filter });
export interface StudentBalanceRow { studentId: string; studentName: string; studentNumber: string | null; plans: number; totalPayableCents: number; paidCents: number;
  balanceCents: number; overdueCents: number; nextDue: string | null }
export const financeBalances = (filter: { q?: string; sort?: string }) => call<StudentBalanceRow[]>("finance_student_balances", { p_data: filter });

// ---------------------------------------------------------------- documents
export interface InvoiceDocument {
  invoice: { id: string; number: string | null; date: string | null; dueDate: string | null; totalCents: number; paidCents: number; balanceCents: number; isVoid: boolean;
    description: string | null; courseCode: string | null; courseTitle: string | null; gstCents: number; status: string;
    items: { description: string; totalCents: number; gstCents: number; waived: boolean }[];
    allocations: { paidAt: string | null; amountCents: number; receiptNumber: string | null; method: string | null }[] };
  student: { name: string; number: string | null; email: string | null; address: string | null };
  qualification: { type: string | null; coeNumber: string | null; voeNumber: string | null; startDate: string | null; endDate: string | null } | null;
  instalment: { kind: string; planName: string; status: string } | null;
  bank: BankDetails; payLink: string | null; headerHtml: string; letterValues: Record<string, LetterValue>;
}
export const invoiceDocument = (invoiceId: string) => call<InvoiceDocument>("student_invoice_document", { p_invoice: invoiceId });
export interface ReceiptDocument {
  payment: { id: string; receiptNumber: string | null; paidAt: string | null; amountCents: number; refundedCents: number; method: string | null; reference: string | null;
    description: string; stripeReceiptUrl: string | null };
  allocations: { invoiceNumber: string | null; amountCents: number; dueDate: string | null }[]; unallocatedCents: number;
  student: { name: string; number: string | null }; course: { code: string | null; title: string | null }; headerHtml: string; letterValues: Record<string, LetterValue>;
}
export const receiptDocument = (paymentId: string) => call<ReceiptDocument>("payment_receipt_document", { p_payment: paymentId });

/** Builds and downloads the invoice PDF (letterhead). */
export async function downloadInvoice(invoiceId: string): Promise<void> {
  const [{ buildInvoicePdf }, doc] = await Promise.all([import("@/lib/invoicePdf"), invoiceDocument(invoiceId)]);
  saveBytes(await buildInvoicePdf(doc), `Invoice-${doc.invoice.number ?? invoiceId}.pdf`);
}
/** Builds and downloads the receipt PDF (letterhead). */
export async function downloadReceipt(paymentId: string): Promise<void> {
  const [{ buildReceiptPdf }, doc] = await Promise.all([import("@/lib/invoicePdf"), receiptDocument(paymentId)]);
  saveBytes(await buildReceiptPdf(doc), `Receipt-${doc.payment.receiptNumber ?? paymentId}.pdf`);
}
function saveBytes(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" }));
  const a = document.createElement("a"); a.href = url; a.download = name.replace(/[^\w.-]+/g, "-"); document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
