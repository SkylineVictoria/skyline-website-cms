// STUDENT-PAYMENTS (owner 2026-12-09): the student plan, its invoices and payments: staff (public.student_payment_plan_admin), the
// student (portal_my_payments, Pay now through the payments function), agents (portal_student_payments, view only) and Finance
// (finance_plan_instalments, finance_student_balances); invoice, receipt and credit note documents for the letterhead PDF.
// PAYMENT-CHARTS (owner 2026-12-09): the staff part follows the charts' contract (draft / activate / variations / exceptional payments).
import { supabase } from "@/pages/admin/lib/supabase";
import type { ConcessionType, InstalmentStatus, PaymentMethod } from "@/lib/studentPaymentsRules";
import type { FinanceRoles } from "@/lib/financeAdmin";
import type { Scholarship } from "@/lib/scholarships";
import type { LetterValue } from "../../supabase/functions/_shared/letter-variables";
import { documentError } from "@/lib/documentErrors";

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
export interface PlanChange { field: string; instalmentId?: string; old?: unknown; new?: unknown; instalments?: number; cents?: number; dueDate?: string; reason?: string }
export interface StudentPlan {
  id: string; version: number; status: string; planName: string; source: string | null; studentId: string; studentName: string; studentNumber: string | null;
  enrolmentId: string; courseId: string | null; courseCode: string | null; courseTitle: string | null; enrolmentType: string | null; qualificationStatus: string | null;
  coeNumber: string | null; courseStartDate: string | null; courseEndDate: string | null; commencementDate: string; anchorDay: number | null; pausedOn: string | null;
  upfrontChoice: boolean; createdAt: string; cancelReason: string | null; lines: PlanLines; instalments: PlanInstalment[]; payments?: PlanPayment[];
  versions: PlanVersion[]; voidedInvoices: { id: string; number: string | null; totalCents: number; dueDate: string | null; voidedAt: string }[];
}
export interface BankDetails { accountName: string; bsb: string; accountNumber: string }

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await supabase.rpc(fn, args);
  if (r.error) throw documentError(fn, r.error);
  return r.data as T;
}

// ---------------------------------------------------------------- staff: Student › Fees & payments (PAYMENT-CHARTS, owner 2026-12-09)
// public.student_payment_plan_admin and the Finance RPCs. Every rule (roles, totals, approvals) is the database's; the screen shows its
// messages as they are. Accountant notes, evidence and approvals are staff-only (payment_plan_full_json 'staff').
export interface ApprovalStep {
  id: string; round: number; step: number; action: string; role: string; roleLabel: string | null; status: string; summary: string | null;
  requestedBy: string | null; requestedAt: string; decidedBy: string | null; decidedRole: string | null; comments: string | null; decidedAt: string | null;
}
export interface LooTuition {
  cents: number | null; source: string | null; letterId: string | null; acceptedAt: string | null; discountPercent: number; planTemplateId: string | null;
  courseTuitionCents: number | null; coeNumber: string | null; enrolmentType: string | null; courseStart: string | null; courseEnd: string | null;
  problems: string[]; warnings: string[];
}
/** PLAN-CEO-CHANGES (owner 2026-12-18): what kind of change the CEO approves. */
export type ChangeType = "scholarship" | "waiver" | "more_instalments" | "other";
export const CHANGE_TYPES: Record<ChangeType, string> = { scholarship: "Scholarship", waiver: "Waiver", more_instalments: "More instalments", other: "Other special case" };
/** NO-WAIVER (owner 2026-12-18): the types staff can ask for; Waiver stays only as a label on old records (a reduction is a Scholarship after the plan is attached). */
// rule-policy: technical no-waiver 2026-12-18 owner (NO-WAIVER): Waiver is no longer asked for; old waiver records keep their label; no configurable value.
export const PICKABLE_CHANGE_TYPES: ChangeType[] = ["scholarship", "more_instalments", "other"];
export interface PlanChecks {
  templateTotalCents: number | null; looTuitionCents: number | null; looSource: string | null; revisedTotalCents: number; differenceCents: number;
  instalments: number; errors: string[]; warnings: string[];
  /** PLAN-CEO-CHANGES (owner 2026-12-18): the library plan's number of instalments; more than that needs the CEO. */
  libraryInstalments?: number | null;
  /** PLAN-LAST-INSTALMENT (owner 2026-12-22, replaces PLAN-QUAL-END): pastEnd is always false; a last instalment after the latest allowed date is an error;
   *  OFFER-TUITION (owner 2026-12-14): a draft whose total differs from the signed offer's tuition needs the CEO. */
  zeroRows?: number;
  endApproval?: { needed: boolean; pastEnd?: boolean; tuitionDiffers?: boolean; moreInstalments?: boolean; libraryInstalments?: number | null; instalments?: number;
    changeType?: ChangeType | null; planCents?: number | null; offerCents?: number | null; roles?: string[];
    qualificationEnd: string | null; lastDue: string | null; status: "none" | "pending" | "waiting" | "approved" | "rejected" | "returned" | "changed";
    askedBy: string | null; askedAt: string | null; decidedBy: string | null; decidedAt: string | null; comments: string | null } | null;
}
export interface StaffInstalment {
  id: string; n: number; seq: number; kind: "tuition" | "charge"; label: string | null; amountCents: number; dueDate: string; issueDate: string | null; payBy: string;
  stage: string; status: string; paidCents: number; creditedCents: number; balanceCents: number; invoiceId: string | null; invoiceNumber: string | null;
  invoiceTotalCents: number | null; issuedEarly: boolean; excluded: boolean; excludeReason: string | null; excludedBy: string | null;
  accountantNote: string | null; accountantNoteBy: string | null; accountantNoteAt?: string | null; createdBy: string | null; updatedBy: string | null; locked: boolean; partPaid: boolean; canPayEarly: boolean;
}
export interface StaffPayment {
  id: string; paidAt: string | null; amountCents: number; refundedCents: number; refundedAt: string | null; netCents: number; status: string; method: string | null;
  source: string; reference: string | null; receiptNumber: string | null; receiptUrl: string | null; evidencePath: string | null; evidenceNote: string | null;
  recordedBy: string | null; stripeFeeCents: number | null; stripeNetCents: number | null; payoutId: string | null; settledOn: string | null; exception: string | null;
  allocations: { invoiceId: string; invoiceNumber: string | null; amountCents: number; at: string; reason: string | null }[]; unallocatedCents: number;
}
export interface FeeCharge {
  id: string; code: string; name: string; category: string; enrolmentId: string; stage: string | null; amountCents: number; gstCents: number; dueDate: string;
  reason: string | null; status: "pending" | "charged" | "waived" | "reversed" | "cancelled"; waiverPending: boolean; waiverReason: string | null;
  invoiceId: string | null; invoiceNumber: string | null; balanceCents: number | null; raisedBy: string | null; raisedAt: string; decidedBy: string | null;
  decidedAt: string | null; approvals?: ApprovalStep[];
}
export interface PlanCreditNote { id: string; number: string | null; kind: string; amountCents: number; invoiceNumber: string | null; reason: string; status: string; appliedAt: string | null }
export interface VariationCheck {
  errors: string[]; free: boolean; roles: string[]; reasons: string[]; totalBeforeCents: number; totalAfterCents: number; reduction: boolean; increase: boolean; later: boolean;
  changes: PlanChange[];
}
export interface PlanVariation {
  id: string; status: "pending" | "returned" | "rejected" | "applied" | "cancelled"; reason: string; baseVersion: number; appliedVersion: number | null;
  totalBeforeCents: number; totalAfterCents: number; needsApproval: boolean; check: VariationCheck | null; requestedBy: string | null; createdAt: string;
  decidedAt: string | null; approvals: ApprovalStep[] | null;
}
export interface StaffVersion {
  version: number; reason: string; changes: PlanChange[] | null; by: string | null; at: string;
  snapshot: { totalCents: number; instalments: { id: string; kind: string; label: string | null; amountCents: number; dueDate: string; issueDate: string | null }[] } | null;
}
export interface FinanceHold { id: string; until: string; reason: string; placedBy: string | null; role: string | null; placedAt: string; releasedAt: string | null; active: boolean }
export interface PaymentRequestItem { invoiceId: string; invoiceNumber: string | null; kind: string | null; description: string | null; dueDate: string | null; amountCents: number }
export interface OverdueCase {
  case: { id: string; stage: "warning_1" | "warning_2" | "final" | "urgent_review"; openedOn: string; stageStartedOn: string | null; stageDueOn: string | null;
    lateFeesCents: number; pausedKind: string | null; pausedRemainingDays: number | null } | null;
  pastCases: { id: string; openedOn: string; closedOn: string | null; lateFeesCents: number; reason: string | null }[];
  holds: FinanceHold[];
  request: { id: string; version: number; amountCents: number; items: PaymentRequestItem[]; status: string; createdAt: string } | null;
  payLink: string | null; overdueCents: number;
}
/** Every invoice of the plan's Qualification (staff see void ones too). kind: tuition, non_tuition (initial fees, charges), late_fee, reassessment, other. */
export interface PlanInvoice {
  id: string; number: string | null; kind: string | null; description: string | null; invoiceDate: string | null; dueDate: string | null; totalCents: number;
  paidCents: number; creditedCents: number; balanceCents: number; void: boolean;
}
export type StaffPlanStatus = "draft" | "awaiting_signature" | "active" | "on_hold" | "completed" | "cancelled";
export interface StaffPlan {
  id: string; version: number; status: StaffPlanStatus; planName: string; source: string | null; studentId: string; studentName: string; studentNumber: string | null;
  enrolmentId: string; courseId: string | null; courseCode: string | null; courseTitle: string | null; enrolmentType: string | null; qualificationStatus: string | null;
  coeNumber: string | null; courseStartDate: string | null; courseEndDate: string | null; commencementDate: string | null; upfrontChoice: boolean; createdAt: string;
  activatedAt: string | null; paused: boolean; bankTransferAllowed: boolean; acknowledgedVersion: number | null; acknowledgedAt: string | null;
  lines: { totalPayableCents: number; gstCents: number; chargesCents: number; paidCents: number; balanceCents: number; overdueCents: number; creditCents: number; reservedCents: number;
    /** SCHOLARSHIPS: the applied scholarships, and the course fee before them (total payable + scholarships). */ scholarshipCents?: number; courseFeeCents?: number };
  checks: PlanChecks | null; overdue: OverdueCase | null; instalments: StaffInstalment[]; invoices: PlanInvoice[]; payments: StaffPayment[]; charges: FeeCharge[];
  creditNotes: PlanCreditNote[];
  variations: PlanVariation[]; versions: StaffVersion[];
  planNote: string | null; planNoteBy: string | null; planNoteAt: string | null; createdBy: string | null; updatedBy: string | null; activatedBy: string | null;
  templateId: string | null; templateVersion: number | null; bankTransferReason: string | null; looReviewNeeded: boolean; issueDaysBefore: number | null;
  /** SCHOLARSHIPS (client 2026-12-10): every scholarship of the plan (staff: all statuses). */
  scholarships?: Scholarship[];
  /** COMMISSION-IN-PLANS (owner 2026-12-11, staff only): the plan's Commission eligible switch, each instalment's switch with its commission
   *  batch (locked = never changes), whether this user may change it (CEO / RTO Manager) and the change log. */
  commissionEligible?: boolean; commissionCanChange?: boolean; commissionAgency?: string | null;
  commission?: InstalmentCommission[]; commissionLog?: CommissionChange[];
  /** CEO-PLAN-CHANGES (client 2026-12-14, staff only): the change waiting for the CEO (one per plan); nothing changes until the CEO approves. */
  pendingChange?: PendingPlanChange | null;
  /** Set when a charge was sent to the CEO instead of being added. */
  requested?: boolean;
}
export interface PendingPlanChange {
  kind: "variation" | "scholarship" | "commission" | "charge"; id: string; label: string; summary: string | null; requestedBy: string | null; requestedAt: string;
}
export interface LibraryPlanOption { id: string; name: string; version: number; amountCents: number; frequency: string; totalCents: number; instalments: number | null;
  /** PLAN-SIDE (owner 2026-12-10): coe, voe or both; the list holds only plans matching the student's side. */
  studyLoad?: "coe" | "voe" | "both" }
export interface StaffQualification {
  enrolmentId: string; courseId: string | null; courseCode: string | null; courseTitle: string | null; status: string; type: string | null; coeNumber: string | null;
  inductedOn: string | null; loo: LooTuition | null; paused: boolean; creditCents: number; reservedCents: number;
  earlyPayments: { id: string; paidAt: string | null; amountCents: number; method: string | null; receiptNumber: string | null; unallocatedCents: number }[];
  plan: StaffPlan | null; pastPlans: { id: string; status: string; planName: string; createdAt: string }[]; templates: LibraryPlanOption[];
  /** PLAN-SIDE: the student's side from their intake (coe / voe), null when the intake has none. */
  side?: "coe" | "voe" | null;
}
export interface FeeTypeOption { id: string; code: string; name: string; amountCents: number; category: string }
export interface StaffStudentPayments { roles: FinanceRoles; qualifications: StaffQualification[]; feeTypes: FeeTypeOption[] }
export interface RefundRequest {
  id: string; number: string; enrolmentId: string; courseCode: string | null; source: string; requestedCents: number | null; reason: string; status: string;
  assessedCents: number | null; approvedCents: number | null; deadlineOn: string | null; late: boolean; executedCents: number; refundableCents: number; createdAt: string;
  approvals: ApprovalStep[];
}
/** A row of the draft editor or of a variation (save_draft / propose). */
export interface PlanRowInput { id?: string; amountCents: number; dueDate: string; issueDate?: string | null; label?: string | null; excluded?: boolean; excludeReason?: string | null }

const admin = <T>(action: string, data: Record<string, unknown> = {}) => call<T>("student_payment_plan_admin", { p_action: action, p_data: data });

export const staffStudentPayments = (studentId: string) => admin<StaffStudentPayments>("student", { studentId });
export const draftPlan = (enrolmentId: string, templateId: string) => admin<StaffPlan>("draft", { enrolmentId, templateId });
export const saveDraft = (planId: string, rows: PlanRowInput[], upfrontChoice?: boolean) => admin<StaffPlan>("save_draft", { planId, rows, upfrontChoice: upfrontChoice ?? null });
export const excludeRows = (planId: string, ids: string[], reason: string) => admin<StaffPlan>("exclude", { planId, ids, reason });
export const restoreRows = (planId: string, ids: string[]) => admin<StaffPlan>("restore", { planId, ids });
export const writeNote = (target: { planId: string } | { instalmentId: string }, note: string) => admin<StaffPlan>("note", { ...target, note });
/** INDUCTION-SETUP-COMPLETE: pdfEmail = the plan's PDF is stored and (when ticked) sent by sendPaymentPlanPdf instead of the plain confirmation email. */
export const activatePlan = (planId: string, pdfEmail = false) => admin<StaffPlan>("activate", { planId, pdfEmail });
/** OFFER-TUITION / PLAN-CEO-CHANGES: an Admin asks the CEO to approve a draft whose total or number of instalments differs (the approval activates it). */
export const requestActivation = (planId: string, ask?: { type: ChangeType | ""; reason: string; evidence: string }) =>
  admin<StaffPlan>("request_activation", { planId, type: ask?.type || null, reason: ask?.reason ?? null, evidence: ask?.evidence || null });
/** OFFER-TUITION: an Admin / RTO Manager / CEO removes a draft's $0 instalments (left by fitting the plan to the offer tuition); logged. */
export async function removeZeroRows(planId: string): Promise<StaffPlan> {
  const r = await supabase.rpc("payment_plan_remove_zero", { p_plan: planId });
  if (r.error) throw new Error(r.error.message);
  return r.data as StaffPlan;
}
export const discardDraft = (planId: string) => admin<{ discarded: string }>("discard_draft", { planId });
export const proposeVariation = (planId: string, rows: PlanRowInput[], reason: string, type?: ChangeType | "", evidence?: string) =>
  admin<StaffPlan>("propose", { planId, rows, reason, type: type || null, evidence: evidence || null });
/** PAYMENT-PLAN-ROWS: a recalculation of a draft or active plan's rows (nothing saved); paid or credited rows stay, sorted by date. */
export interface RecalcResult {
  mode: "amount" | "count"; totalCents: number; lockedCents: number; frequency: string; startDate: string; roundTo: string;
  regularCents: number | null; count: number; rows: { id?: string | null; amountCents: number; dueDate: string; issueDate: string | null; locked: boolean }[];
}
export const recalculatePlan = (planId: string, mode: "amount" | "count", value: number) =>
  admin<RecalcResult>("recalculate", mode === "amount" ? { planId, mode, amountCents: value } : { planId, mode, count: value });
export const cancelVariation = (variationId: string) => admin<StaffPlan>("variation_cancel", { variationId });
export interface StaffPaymentInput {
  enrolmentId: string; amountCents: number; paidOn: string; method: "bank_transfer" | "eftpos"; reference: string; evidencePath: string; evidenceNote?: string; invoiceId?: string | null;
}
export const recordStaffPayment = (body: StaffPaymentInput) =>
  admin<{ paymentId: string; receiptNumber: string | null; plan: StaffPlan | null }>("record_payment", body as unknown as Record<string, unknown>);
export const setBankTransfer = (planId: string, allowed: boolean, reason: string) => admin<StaffPlan>("bank_transfer", { planId, allowed, reason });
export const createPlanCharge = (body: { planId: string; description: string; amountCents: number; dueDate: string; gst: "gst_free" | "inclusive"; feeType: string }) =>
  admin<StaffPlan>("create_invoice", body);
export const sendInstalmentReminder = (instalmentId: string) => admin<StaffPlan>("send_reminder", { instalmentId });
export interface InstalmentCommission { id: string; on: boolean; locked: boolean; inDraft: boolean; batch: string | null }
export type CommissionScope = "this" | "later" | "unbatched";
export interface CommissionChange {
  at: string; reason: string; by: string | null; role: string | null; scope: CommissionScope; enabled: boolean; evidence: string | null;
  instalments: { id: string; seq: number; kind: string; dueDate: string | null; amountCents: number }[]; skipped: { id: string; seq: number; why: string }[];
}
/** COMMISSION-IN-PLANS: CEO / RTO Manager turn commission on or off for instalments (the database checks the role, the locks and the reason). */
export const setInstalmentCommission = (instalmentId: string, scope: CommissionScope, enabled: boolean, reason: string, evidence: string) =>
  call<{ changed: number; skipped: { seq: number; why: string }[]; batches: { displayName: string; status: string }[]; requested?: boolean }>("acm_instalment_commission_set",
    { p_instalment: instalmentId, p_scope: scope, p_enabled: enabled, p_reason: reason, p_evidence: evidence.trim() || null });
/** CEO-PLAN-CHANGES (client 2026-12-14): cancels a commission / charge request still waiting for the CEO. */
export const cancelPlanChange = (requestId: string) => call<StaffPlan>("payment_plan_change_cancel", { p_id: requestId });
export const emailStudentInvoice = (invoiceId: string) => admin<{ emailed: boolean }>("email_invoice", { invoiceId });

/** The evidence of a payment staff record (bank statement line, EFTPOS receipt), in the private finance-evidence bucket; returns its path. */
export async function uploadPaymentEvidence(studentId: string, file: File): Promise<string> {
  const safe = file.name.replace(/[^\w.-]+/g, "-").slice(-80) || "evidence";
  const path = `${studentId}/${crypto.randomUUID()}-${safe}`;
  const r = await supabase.storage.from("finance-evidence").upload(path, file, { contentType: file.type || undefined, upsert: false });
  if (r.error) throw new Error(r.error.message);
  return path;
}
/** The evidence text with the attached file's place on its last line ("File: <path>"), read back by splitAttachment. */
export const withAttachment = (text: string, path: string | null) => [text.trim(), path ? `File: ${path}` : ""].filter(Boolean).join("\n");
export const splitAttachment = (evidence: string | null) => {
  const m = /(?:^|\n)File: (\S+)$/.exec(evidence ?? "");
  return { text: m ? (evidence ?? "").slice(0, m.index).trim() : (evidence ?? "").trim(), path: m ? m[1] : null };
};
/** A short-lived link to a payment's evidence (finance staff only). */
export async function paymentEvidenceUrl(path: string): Promise<string> {
  const r = await supabase.storage.from("finance-evidence").createSignedUrl(path, 300);
  if (r.error || !r.data) throw new Error(r.error?.message ?? "The evidence could not be opened.");
  return r.data.signedUrl;
}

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
  balanceCents: number; overdueCents: number; nextDue: string | null; /** PAYMENT-PLAN-CONFIRM: draft plans waiting for the Admin's Confirm plan */ plansToConfirm?: number }
export const financeBalances = (filter: { q?: string; sort?: string; filter?: "to_confirm" }) => call<StudentBalanceRow[]>("finance_student_balances", { p_data: filter });

// ---------------------------------------------------------------- documents
export interface InvoiceDocument {
  invoice: { id: string; number: string | null; date: string | null; dueDate: string | null; totalCents: number; paidCents: number; balanceCents: number; isVoid: boolean;
    description: string | null; courseCode: string | null; courseTitle: string | null; gstCents: number; status: string; creditedCents?: number;
    items: { description: string; totalCents: number; gstCents: number; waived: boolean; feeType?: string | null }[];
    allocations: { paidAt: string | null; amountCents: number; receiptNumber: string | null; method: string | null }[] };
  student: { name: string; number: string | null; email: string | null; address: string | null };
  qualification: { type: string | null; coeNumber: string | null; voeNumber: string | null; startDate: string | null; endDate: string | null } | null;
  instalment: { kind: string; planName: string; status: string } | null;
  bank: BankDetails; payLink: string | null; headerHtml: string; letterValues: Record<string, LetterValue>;
  /** INVOICE-SCHOLARSHIP-SUMMARY: the plan's fee box, only for an instalment invoice whose plan has a scholarship (else null). */
  planSummary?: { tuitionCents: number; scholarshipCents: number; totalPayableCents: number } | null;
}
export const invoiceDocument = (invoiceId: string) => call<InvoiceDocument>("student_invoice_document", { p_invoice: invoiceId });
export interface ReceiptDocument {
  payment: { id: string; receiptNumber: string | null; paidAt: string | null; amountCents: number; refundedCents: number; method: string | null; reference: string | null;
    description: string; stripeReceiptUrl: string | null };
  allocations: { invoiceNumber: string | null; amountCents: number; dueDate: string | null }[]; unallocatedCents: number;
  student: { name: string; number: string | null }; course: { code: string | null; title: string | null }; headerHtml: string; letterValues: Record<string, LetterValue>;
}
export const receiptDocument = (paymentId: string) => call<ReceiptDocument>("payment_receipt_document", { p_payment: paymentId });

/** PDF-PREVIEW (owner 2026-12-21): the invoice PDF (letterhead) as bytes, for the preview drawer and the download. */
export async function invoicePdfFile(invoiceId: string): Promise<{ bytes: Uint8Array; fileName: string }> {
  const [{ buildInvoicePdf }, doc] = await Promise.all([import("@/lib/invoicePdf"), invoiceDocument(invoiceId)]);
  return { bytes: await buildInvoicePdf(doc), fileName: `Invoice-${doc.invoice.number ?? invoiceId}.pdf` };
}
/** Builds and downloads the invoice PDF (letterhead). */
export async function downloadInvoice(invoiceId: string): Promise<void> {
  const file = await invoicePdfFile(invoiceId);
  saveBytes(file.bytes, file.fileName);
}
/** Builds and downloads the receipt PDF (letterhead). */
export async function downloadReceipt(paymentId: string): Promise<void> {
  const [{ buildReceiptPdf }, doc] = await Promise.all([import("@/lib/invoicePdf"), receiptDocument(paymentId)]);
  saveBytes(await buildReceiptPdf(doc), `Receipt-${doc.payment.receiptNumber ?? paymentId}.pdf`);
}
/** A credit note as finance_credit_note_admin lists it (staff). */
export interface CreditNoteRecord {
  id: string; number: string | null; studentId: string; studentName: string; studentNumber: string | null; courseCode: string | null; invoiceId: string;
  invoiceNumber: string | null; invoiceTotalCents: number; kind: string; amountCents: number; reason: string; status: string; createdAt: string; appliedAt: string | null;
}
/** Builds and downloads a credit note PDF (letterhead): the note, with the student and invoice details of the invoice it credits. Staff only. */
export async function downloadCreditNote(studentId: string, creditNoteId: string): Promise<void> {
  const notes = await call<CreditNoteRecord[]>("finance_credit_note_admin", { p_action: "list", p_data: { studentId } });
  const note = (notes ?? []).find((n) => n.id === creditNoteId);
  if (!note) throw new Error("Credit note not found.");
  const [{ buildCreditNotePdf }, doc] = await Promise.all([import("@/lib/invoicePdf"), invoiceDocument(note.invoiceId)]);
  saveBytes(await buildCreditNotePdf(note, doc), `Credit-note-${note.number ?? creditNoteId}.pdf`);
}
function saveBytes(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" }));
  const a = document.createElement("a"); a.href = url; a.download = name.replace(/[^\w.-]+/g, "-"); document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
