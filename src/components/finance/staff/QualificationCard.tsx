// PAYMENT-CHARTS (owner 2026-12-09): one Qualification on Student › Fees & payments (staff): the agreed Letter of Offer tuition, the plan
// (draft or active) with its live totals and checks, its instalments, the staff-only notes, the overdue case, and the ledger lists, with the
// actions each role may take (Switch view: read only). Every action is one database call and its message is shown as it is.
import { useState } from "react";
import { Badge, Button, Card } from "@/pages/admin/components/ui";
import type { Invoice } from "@/pages/admin/lib/invoices";
import {
  cancelPlanChange, emailStudentInvoice, invoicePdfFile, sendInstalmentReminder, type FeeCharge, type FeeTypeOption, type RefundRequest, type StaffInstalment, type StaffQualification,
} from "@/lib/studentPayments";
import CreatePlan from "./CreatePlan";
import DraftEditor from "./DraftEditor";
import VariationEditor from "./VariationEditor";
import InstalmentTable from "./InstalmentTable";
import OverduePanel from "./OverduePanel";
import PlanHistory, { PendingVariation } from "./PlanHistory";
import { PlanChecksPanel, PlanMoneyLine, PlanSummaryCards } from "./PlanTotals";
import { CreditNotesList, InvoicesList, PaymentsList, RefundsList, Transactions } from "./LedgerLists";
import { ChargeRows, InvoiceRows } from "./FeeRows";
import { usePdfActions } from "./usePdfActions";
import { BankTransferModal, ChargeModal, CommissionModal, FeeDecisionModal, HoldModal, NoteModal, RaiseFeeModal, RecordPaymentModal, RefundModal } from "./Dialogs";
import { PLAN, day, errorText, methodName, money, when, type Can } from "./format";
import { invoiceSection, ledgerInvoices } from "./ledger";
import ScholarshipForm from "./ScholarshipForm";
import CourseEndPanel from "./CourseEndPanel";
import CommissionHoldNotice from "./CommissionHoldNotice";
import { ExceptionBadge, ExceptionDrawer } from "./RefundAction";
import { refundMenuItems } from "./refundStatus";
import { MoreMenu } from "@/pages/admin/components/rto/overlay";
import type { RefundScope } from "./refundStatus";
import { ScholarshipRows } from "./Scholarships";

const ADD_FEE_WHY = "Only the Admin or RTO Manager can add fees";

type Dialog = { kind: "payment" | "bank" | "charge" | "fee" | "hold" | "refund" | "planNote" | "scholarship" } | { kind: "note" | "commission"; instalment: StaffInstalment }
  | { kind: "feeDecision"; fee: FeeCharge; mode: "waive" | "reverse" } | null;

export default function QualificationCard({ q, studentId, can, feeTypes, invoices, refunds, refundScope, onChanged }: {
  q: StaffQualification; studentId: string; can: Can; feeTypes: FeeTypeOption[]; invoices: Invoice[]; refunds: RefundRequest[]; refundScope?: RefundScope; onChanged: () => void;
}) {
  const plan = q.plan;
  const [proposing, setProposing] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [exception, setException] = useState(false);
  const [message, setMessage] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState<string | null>(null);
  const pdf = usePdfActions();
  const done = (text: string) => { setDialog(null); setProposing(false); setError(""); setMessage(text); onChanged(); };
  const act = async (key: string, run: () => Promise<unknown>, text: string) => {
    setBusy(key); setError(""); setMessage("");
    try { await run(); setMessage(text); onChanged(); } catch (e) { setError(errorText(e, "That did not work.")); } finally { setBusy(null); }
  };
  const ps = plan ? PLAN[plan.status] ?? { label: plan.status, tone: "muted" as const } : null;
  const live = plan && ["active", "on_hold", "completed"].includes(plan.status);
  const pending = plan?.variations.find((v) => v.status === "pending" || v.status === "returned") ?? null;
  // CEO-PLAN-CHANGES (client 2026-12-14): one change waits for the CEO per plan; the other change buttons are greyed out until the CEO decides.
  const waiting = plan?.pendingChange ?? null;
  const waitWhy = waiting ? `A change waits for the CEO (${waiting.label.toLowerCase()}): new changes open when the CEO decides.` : undefined;
  const loo = q.loo;
  // PLAN-CEO-CHANGES (owner 2026-12-18): a live plan's cards (signed offer, scholarship, revised total), with the change waiting for the CEO
  const liveRows = plan ? plan.instalments.filter((i) => i.kind === "tuition" && !i.excluded && i.status !== "cancelled") : [];
  const liveTotal = liveRows.reduce((n, i) => n + i.amountCents, 0);
  const pendingCeo = pending?.status === "pending" && pending.needsApproval ? pending : null;
  // With a plan: the plan's own invoices of this Qualification (with their kind); without one, the student's invoices of the same course.
  const ledger = ledgerInvoices(plan?.invoices, invoices, q.courseId);
  const nonTuition = ledger.filter((i) => invoiceSection(i) === "non_tuition");
  // PAYMENTS-ROWS: an invoice of an other fee shows on the fee's own row
  const chargeInvoices = new Set((plan?.charges ?? []).map((c) => c.invoiceId).filter(Boolean));
  const otherInvoices = ledger.filter((i) => invoiceSection(i) === "other" && !chargeInvoices.has(i.id));
  const draftKey = plan ?`${plan.id}:${plan.upfrontChoice}:${plan.instalments.map((i) => `${i.id}/${i.amountCents}/${i.dueDate}/${i.issueDate}/${i.excluded}`).join(",")}` : "";

  return <Card className="space-y-4 p-4" data-testid="payment-plan-card">
    <CommissionHoldNotice studentId={studentId} enrolmentId={q.enrolmentId} />
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="font-heading text-[15px] font-semibold text-foreground-900">{q.courseCode} {q.courseTitle} {ps ? <Badge tone={ps.tone}>{ps.label}</Badge> : <Badge tone="muted">No plan</Badge>}
          {q.paused ? <> <Badge tone="secondary">Finance paused (financial assessment)</Badge></> : null}
          {plan?.bankTransferAllowed ? <> <Badge tone="warn">Bank transfer offered</Badge></> : null}</p>
        <p className="text-sm text-foreground-600">{[q.type ? `${q.type}${q.coeNumber ? ` ${q.coeNumber}` : ""}` : "", `Qualification ${q.status.replace(/_/g, " ")}`,
          loo?.courseStart ? `course ${day(loo.courseStart)} – ${day(loo.courseEnd)}` : "",
          plan ? `${plan.planName} · version ${plan.version}` : "", plan?.activatedAt ? `activated ${day(plan.activatedAt)}${plan.activatedBy ? ` by ${plan.activatedBy}` : ""}` : ""].filter(Boolean).join(" · ")}</p>
      </div>
      {!can.readOnly && !proposing ? <div className="flex flex-wrap gap-2">
        {live && can.propose && !pending ? <Button size="sm" variant="outline" icon="ri-edit-line" onClick={() => setProposing(true)} disabled={Boolean(waiting)} title={waitWhy} data-testid="payments-propose">Propose change</Button> : null}
        {plan && ["active", "on_hold"].includes(plan.status) && can.propose ? <Button size="sm" variant="outline" icon="ri-award-line" onClick={() => setDialog({ kind: "scholarship" })} disabled={Boolean(waiting)} title={waitWhy} data-testid="payments-add-scholarship">Add scholarship</Button> : null}
        {can.recordPayment ? <Button size="sm" icon="ri-hand-coin-line" onClick={() => setDialog({ kind: "payment" })} data-testid="payments-record">Record payment</Button> : null}
        {/* PAYMENTS-DECLUTTER (owner 2026-12-18): the everyday actions stay as buttons; the rest are in the "More" menu (same rules). */}
        {/* INITIAL-FEES part 2: Admin / RTO Manager add a library fee (invoiced at once) or a custom fee (RTO Manager / CEO approval). */}
        <MoreMenu label="More payment actions" items={[
          ...(live && can.editDraft && plan.status !== "completed" ? [{ label: plan.bankTransferAllowed ? "Bank transfer: on (change)" : "Allow bank transfer", icon: "ri-bank-line", onClick: () => setDialog({ kind: "bank" }) }] : []),
          ...(live && can.editDraft ? [{ label: waiting ? "Create invoice (after the CEO's decision)" : "Create invoice", icon: "ri-file-add-line", disabled: Boolean(waiting), onClick: () => setDialog({ kind: "charge" }) }] : []),
          { label: can.raiseFee ? "Add fee" : `Add fee (${ADD_FEE_WHY.toLowerCase()})`, icon: "ri-price-tag-3-line", disabled: !can.raiseFee, onClick: () => setDialog({ kind: "fee" }) },
          ...(can.hold ? [{ label: "Place hold", icon: "ri-pause-circle-line", onClick: () => setDialog({ kind: "hold" }) }] : []),
          ...refundMenuItems({ scope: refundScope, canRefund: can.refund, canRaise: can.refundException, onRefund: () => setDialog({ kind: "refund" }), onException: () => setException(true) }),
        ]} />
        <ExceptionBadge scope={refundScope} />
      </div> : null}
    </div>
    {exception && refundScope ? <ExceptionDrawer scope={refundScope} onClose={() => setException(false)} onDone={() => { setException(false); onChanged(); }} /> : null}
    {message ? <p role="status" className="rounded-md bg-primary-50 p-2 text-sm text-primary-800">{message}</p> : null}
    {waiting ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-sm text-amber-900" data-testid="payments-waiting-ceo">
      <p><span className="font-semibold">Change awaiting CEO approval: {waiting.label}</span>{waiting.summary ? ` · ${waiting.summary}` : ""}
        {` · asked by ${waiting.requestedBy ?? "staff"}, ${when(waiting.requestedAt)}. Nothing changes until the CEO approves; other changes open after the decision.`}</p>
      {(waiting.kind === "commission" || waiting.kind === "charge") && !can.readOnly ? <Button size="sm" variant="outline" disabled={busy === "cancel-change"}
        onClick={() => void act("cancel-change", () => cancelPlanChange(waiting.id), "Request cancelled.")} data-testid="payments-cancel-change">Cancel request</Button> : null}
    </div> : null}
    {error ? <p role="alert" className="rounded-md border border-red-200 p-2 text-sm text-red-700">{error}</p> : null}

    {/* PAYMENTS-LAYOUT (owner 2026-12-18): Non-tuition fees, then Tuition fees (payment plan), then Other fees; the records after them. */}
    {/* PAYMENTS-ROWS (owner 2026-12-21): one plain row per non-tuition invoice (View / Download; the fee lines are on the PDF) */}
    <FeeBlock title="Non-tuition fees" hint="Paid with the offer letter, never taken off the tuition." testId="payments-section-non-tuition">
      {nonTuition.length ? <InvoiceRows invoices={nonTuition} testId="payments-non-tuition-rows" />
        : <p className="text-sm text-foreground-500">No non-tuition invoice for this Qualification yet.</p>}
    </FeeBlock>

    <FeeBlock title="Tuition fees (payment plan)" testId="payments-section-tuition">
    <div className="text-xs text-foreground-500" data-testid="payments-loo">
      <p>Agreed Letter of Offer tuition: <span className="font-semibold text-foreground-700">{loo?.cents != null ? money(loo.cents) : "—"}</span>
        {loo?.source ? ` · ${loo.source}` : ""}{loo?.acceptedAt ? ` · accepted ${day(loo.acceptedAt)}` : ""}{loo?.discountPercent ? ` · ${loo.discountPercent}% discount` : ""}</p>
      {!plan && loo?.problems.length ? <ul className="mt-1 list-disc pl-5 text-xs text-red-800">{loo.problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
      {!plan && loo?.warnings.length ? <ul className="mt-1 list-disc pl-5 text-xs text-amber-900">{loo.warnings.map((p) => <li key={p}>{p}</li>)}</ul> : null}
    </div>

    {/* PLAN-LAST-INSTALMENT (owner 2026-12-22): the course end, the latest allowed date and the last instalment (the draft and change editors show their own) */}
    {!proposing && !(plan?.status === "draft" && can.editDraft) && plan?.status !== "cancelled" ? <CourseEndPanel enrolmentId={q.enrolmentId} canExtend={can.extendEnd}
      onChangeDates={live && can.propose && !pending && !waiting ? () => setProposing(true) : undefined} onChanged={onChanged} testId="payments-course-end" /> : null}

    {!plan ? <>
      <CreatePlan q={q} can={can} onDone={done} />
      {q.earlyPayments.length ? <div className="text-sm"><p className="font-semibold">Paid before the plan (Qualification credit {money(q.creditCents)})</p>
        <ul className="text-xs text-foreground-700">{q.earlyPayments.map((p) => <li key={p.id}>{day(p.paidAt)} · {money(p.amountCents)} · {methodName(p.method)}{p.receiptNumber ? ` · ${p.receiptNumber}` : ""}{p.unallocatedCents ? ` · ${money(p.unallocatedCents)} not allocated yet` : ""}</li>)}</ul>
        <p className="text-xs text-foreground-500">Applied to the earliest instalments when the plan is activated.</p></div> : null}
    </> : plan.status === "draft" ? <>
      <PlanChecksPanel checks={plan.checks} loo={loo} />
      {/* // rule-policy: technical payment-plan-confirm 2026-12-17 owner (PAYMENT-PLAN-CONFIRM): fixed rule in fixedRules.ts; no configurable value. */}
      {can.editDraft ? <DraftEditor key={draftKey} plan={plan} templates={q.templates} can={can} onChanged={done} awaitingConfirmation={q.status === "active"} /> : null}
      {can.editDraft && !can.note ? null : <div className="space-y-1 text-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{can.editDraft ? "Instalment notes (staff only)" : "Draft instalments"}</p>
        <InstalmentTable plan={plan} busy={busy} canRemind={false} canNote={can.note} onView={() => undefined} onPdf={() => undefined} onEmail={() => undefined} onRemind={() => undefined}
          onNote={(i) => setDialog({ kind: "note", instalment: i })} onCommission={(i) => setDialog({ kind: "commission", instalment: i })} />
      </div>}
    </> : <>
      <PlanSummaryCards offerCents={plan.checks?.looTuitionCents ?? loo?.cents ?? null} offerHint={plan.checks?.looSource ?? loo?.source} revisedCents={liveTotal}
        instalments={liveRows.length} pendingRevisedCents={pendingCeo ? pendingCeo.totalAfterCents : null} />
      <PlanMoneyLine plan={plan} />
      {pending ?<PendingVariation variation={pending} can={can} onChanged={done} /> : null}
      {proposing ? <VariationEditor plan={plan} templates={q.templates} canExtend={can.extendEnd} onCancel={() => setProposing(false)} onDone={done} />
        : <InstalmentTable plan={plan} busy={busy} canRemind={can.remind} canNote={can.note}
          onView={(i) => pdf.view({ title: `Invoice ${i.invoiceNumber ?? ""}`, load: () => invoicePdfFile(i.invoiceId!) })}
          onPdf={(i) => void pdf.download(`pdf-${i.id}`, () => invoicePdfFile(i.invoiceId!))}
          onEmail={(i) => void act(`email-${i.id}`, () => emailStudentInvoice(i.invoiceId!), `Invoice ${i.invoiceNumber} emailed to the student.`)}
          onRemind={(i) => void act(`remind-${i.id}`, () => sendInstalmentReminder(i.id), "Reminder sent (portal notice and email).")}
          onNote={(i) => setDialog({ kind: "note", instalment: i })} onCommission={(i) => setDialog({ kind: "commission", instalment: i })} />}
    </>}

    {plan ? <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-sm" data-testid="payments-plan-note">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-amber-950"><span className="mr-1 rounded bg-amber-200 px-1 text-xs uppercase tracking-wide">Staff only</span>Plan note</p>
        {can.note ? <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => setDialog({ kind: "planNote" })}>{plan.planNote ? "Edit" : "Add note"}</button> : null}
      </div>
      <p className="whitespace-pre-line text-amber-950">{plan.planNote ?? "No note."}</p>
      {plan.planNote ? <p className="text-xs text-amber-800">{plan.planNoteBy ?? "—"} · {when(plan.planNoteAt)}</p> : null}
    </div> : null}

    {plan?.overdue ? <OverduePanel overdue={plan.overdue} can={can} onChanged={done} /> : null}
    {pdf.error ? <p role="alert" className="text-sm text-red-700">{pdf.error}</p> : null}
    {pdf.drawer}
    </FeeBlock>

    {/* PAYMENTS-ROWS (owner 2026-12-21): one row per scholarship; its details, schedule and letter history open in a drawer */}
    {plan && plan.status !== "draft" ? <FeeBlock title="Scholarships" testId="payments-section-scholarships">
      <ScholarshipRows plan={plan} can={can} onChanged={done} />
    </FeeBlock> : null}

    <FeeBlock title="Other fees" hint="Library and custom fees, late fees and reassessment fees." testId="payments-section-other">
      {plan && plan.charges.length ? <ChargeRows charges={plan.charges} can={can} onAsk={(fee, mode) => setDialog({ kind: "feeDecision", fee, mode })} onDecided={() => done("Decision saved.")} /> : null}
      {otherInvoices.length ? <InvoiceRows invoices={otherInvoices} testId="payments-other-invoice-rows" onEmail={can.remind ? (i) => void act(`inv-${i.id}`, () => emailStudentInvoice(i.id), `Invoice ${i.number ?? ""} emailed to the student.`) : undefined} /> : null}
      {!(plan && plan.charges.length) && !otherInvoices.length ? <p className="text-sm text-foreground-500">No other fees.</p> : null}
    </FeeBlock>

    <div className="space-y-2" data-testid="payments-records">
      <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Records</p>
      {plan ? <PaymentsList payments={plan.payments} /> : null}
      <InvoicesList invoices={ledger} canEmail={can.remind} onEmail={(i) => void act(`inv-${i.id}`, () => emailStudentInvoice(i.id), `Invoice ${i.number ?? ""} emailed to the student.`)} />
      {plan ? <CreditNotesList notes={plan.creditNotes} studentId={studentId} /> : null}
      <RefundsList refunds={refunds} can={can} onDecided={() => done("Decision saved.")} />
      <Transactions invoices={ledger} payments={plan?.payments ?? []} notes={plan?.creditNotes ?? []} />
      {plan ? <PlanHistory plan={plan} can={can} onDecided={() => done("Decision saved.")} /> : null}
    </div>

    {dialog?.kind === "payment" ? <RecordPaymentModal q={q} studentId={studentId} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "scholarship" && plan ? <ScholarshipForm planId={plan.id} enrolmentId={q.enrolmentId} title={q.courseCode ?? "Qualification"} onClose={() => setDialog(null)}
      onDone={() => done("Scholarship sent to the CEO for approval. The plan changes only when the CEO approves.")} /> : null}
    {dialog?.kind === "bank" && plan ?<BankTransferModal plan={plan} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "charge" && plan ? <ChargeModal plan={plan} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "fee" ? <RaiseFeeModal q={q} feeTypes={feeTypes} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "hold" ? <HoldModal q={q} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "refund" ? <RefundModal q={q} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "planNote" && plan ? <NoteModal target={{ planId: plan.id }} current={plan.planNote} label="plan" onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "note" ? <NoteModal target={{ instalmentId: dialog.instalment.id }} current={dialog.instalment.accountantNote}
      label={dialog.instalment.kind === "charge" ? dialog.instalment.label ?? "charge" : `instalment ${dialog.instalment.n}`} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "commission" && plan ? <CommissionModal plan={plan} instalment={dialog.instalment} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "feeDecision" ? <FeeDecisionModal fee={dialog.fee} mode={dialog.mode} onClose={() => setDialog(null)} onDone={done} /> : null}
  </Card>;
}

/** PAYMENTS-LAYOUT (owner 2026-12-18): one fee section of a Qualification on the Payments tab. */
function FeeBlock({ title, hint, testId, children }: { title: string; hint?: string; testId: string; children: React.ReactNode }) {
  return <section className="space-y-3 border-t border-background-200 pt-4" data-testid={testId}>
    <div><h3 className="font-heading text-sm font-semibold uppercase tracking-wide text-foreground-700">{title}</h3>
      {hint ? <p className="text-xs text-foreground-500">{hint}</p> : null}</div>
    {children}
  </section>;
}
