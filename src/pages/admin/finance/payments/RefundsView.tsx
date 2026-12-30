// PAYMENT-CHARTS chart 05D (owner 2026-12-09): the refund register. A request (the student's Contact Us "Refund" topic, or staff) is
// assessed by the RTO Manager and approved by the CEO; the approved amount is reserved from the Qualification's credit; the Accountant pays
// it within the deadline (finance.refund_deadline_days after approval): back to the card through the payments function (Stripe), or by
// recording an electronic refund, in one or more transactions. The student is told when it is paid.
// rule-policy: technical payment-charts-ui 2026-12-09 owner (PAYMENT-CHARTS): the refund screen; every rule is checked by finance_refund_admin / finance_refund_prepare.
import { brandText } from "@/lib/brandText";
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import Drawer from "@/components/ui/Drawer";
import { Button, Field, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import { paymentsAction } from "@/lib/signingApi";
import { centsToDollars, financeRpc } from "@/lib/financeAdmin";
import { supabase } from "@/pages/admin/lib/supabase";
import { centsInput, day, errorText, statusOf, toCents, todayIso, useLoad, useOpenItem, when, whyNot, type ApprovalStep, type RoleState, type Tone } from "./model";
import { ApprovalTrail, CommentAction, Details, Empty, ErrorBox, MoneyInput, Pill, QualificationPicker, Section, StudentLink, Table, rowClass, type PickedQualification } from "./shared";
import { ExceptionBadge, RefundAction } from "@/components/finance/staff/RefundAction";
import { NO_REFUND, refundBlockedWhy, refundStatus, type RefundException, type RefundScope } from "@/components/finance/staff/refundStatus";

interface RefundPayment { id: string; receiptNumber: string | null; method: string | null; paidAt: string | null; netCents: number; stripe: boolean }
interface RefundTx { id: string; paymentId: string; receiptNumber: string | null; amountCents: number; method: string; status: string; stripeRefundId: string | null; reference: string | null;
  refundedOn: string | null; failure: string | null; by: string | null; at: string }
interface Refund { id: string; number: string; studentId: string; studentName: string; studentNumber: string | null; enrolmentId: string | null; applicationId?: string | null; courseCode: string | null; source: string;
  ticketId: string | null; requestedCents: number | null; reason: string; status: string; assessedCents: number | null; assessmentNote: string | null; assessedBy: string | null;
  assessedAt: string | null; approvedCents: number | null; approvedAt: string | null; deadlineOn: string | null; late: boolean; completedAt: string | null; createdAt: string;
  executedCents: number; refundableCents: number; creditCents: number; transactions: RefundTx[]; payments: RefundPayment[]; approvals: ApprovalStep[];
  // REFUND-RULES (owner 2026-12-16): the calculation stored with the request, the RTO Manager's change and its reason, how the student asked to be paid
  stage?: string | null; suggestedCents?: number | null; paidCents?: number | null; keptCents?: number | null; ruleText?: string | null; adjustReason?: string | null;
  refundMethod?: "card" | "bank" | null; bankHint?: string | null; breakdown?: { otherOpenCents?: number; inductedOn?: string | null; startDate?: string | null; withdrawnOn?: string | null } | null;
  refundLog?: { action: string; reason: string | null; by: string | null; at: string }[];
  // REFUND-RULES-2: after the induction a refund is blocked unless the CEO approved an exception
  refundBlocked?: boolean; refundException?: RefundException | null }
// rule-policy: technical refund-rules-2 2026-12-16 owner (REFUND-RULES-2): labels of the two stages; no configurable value.
// MULTI-COURSE (MC-5): a later course that has not started refunds everything paid for it.
// rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
const STAGE: Record<string, string> = { before_induction: "Induction not completed", after_induction: "Student has started (induction completed)", before_course_start: "Later course not started" };
const calculatedStage = (stage: string | null | undefined) => stage === "before_induction" || stage === "before_course_start";
interface Payout { method: "card" | "bank" | null; bank?: Record<string, string | null> | null; bankHint?: string | null; reason?: string | null; signedName?: string | null; signedAt?: string | null; signature?: string | null }

const R_STATUS: Record<string, { label: string; tone: Tone }> = { requested: { label: "To assess · RTO Manager", tone: "warn" }, returned: { label: "Returned to the RTO Manager", tone: "accent" },
  pending_ceo: { label: "Waiting for the CEO", tone: "warn" }, approved: { label: "Approved · to pay", tone: "primary" }, completed: { label: "Paid", tone: "success" },
  rejected: { label: "Rejected", tone: "secondary" }, cancelled: { label: "Cancelled", tone: "muted" } };
const rf = <T,>(action: string, data: Record<string, unknown> = {}) => financeRpc<T>("finance_refund_admin", action, data);
const financeRpcPlain = async <T,>(fn: string, args: Record<string, unknown>): Promise<T> => { const r = await supabase.rpc(fn, args); if (r.error) throw new Error(r.error.message); return r.data as T; };

export default function RefundsView({ roles }: { roles: RoleState }) {
  const [open, setOpen] = useOpenItem();
  const [status, setStatus] = useState("");
  const list = useLoad(() => rf<Refund[]>("list"), []);
  const rows = (list.data ?? []).filter((r) => !status || r.status === status);
  const newWhy = whyNot(roles, roles.admin || roles.rto || roles.ceo, "Admin, RTO Manager or CEO");
  return <div className="space-y-4" data-testid="finance-refunds">
    <p className="text-sm text-foreground-600">Refund requests: the RTO Manager assesses the amount, the CEO approves it and the Accountant pays it by the deadline (to the card through Stripe, or as an electronic transfer with its bank reference). The student gets a confirmation when it is paid.</p>
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-background-300 bg-background-50 p-3">
      <Field label="Status"><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{Object.entries(R_STATUS).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}</Select></Field>
      <span className="flex-1" />
      <Button variant="outline" disabled={list.busy} onClick={() => void list.reload()}>Refresh</Button>
      <Button icon="ri-add-line" disabled={Boolean(newWhy)} title={newWhy ?? undefined} onClick={() => setOpen("new")}>Record a refund request</Button>
    </div>
    <ErrorBox text={list.error} />
    {!list.data ? (list.error ? null : <LoadingState variant="table" columns={6} label="Loading refunds" />) : !rows.length ? <Empty text="No refunds." />
      : <Table testId="refunds-table" head={["Refund", "Requested", "Student", "Course", "Asked", "Approved", "Paid", "Deadline", "Status"]}>
        {rows.map((r) => { const s = statusOf(R_STATUS, r.status); return <tr key={r.id} className={rowClass} onClick={() => setOpen(r.id)}>
          <td className="px-3 py-2 font-medium">{r.number}<span className="block text-xs text-foreground-500">{r.source === "portal" ? "Student request" : "Staff"}</span></td>
          <td className="px-3 whitespace-nowrap">{day(r.createdAt)}</td><td className="px-3"><StudentLink id={r.studentId} name={r.studentName} number={r.studentNumber} /></td>
          <td className="px-3">{r.courseCode ?? "—"}</td><td className="px-3 text-right">{r.requestedCents ? centsToDollars(r.requestedCents) : "—"}</td>
          <td className="px-3 text-right">{r.approvedCents ? centsToDollars(r.approvedCents) : r.assessedCents ? <span className="text-foreground-500">{centsToDollars(r.assessedCents)} assessed</span> : "—"}</td>
          <td className="px-3 text-right">{centsToDollars(r.executedCents)}</td>
          <td className={`px-3 whitespace-nowrap ${r.late ? "font-semibold text-red-700" : ""}`}>{day(r.deadlineOn)}{r.late ? " · late" : ""}</td>
          <td className="px-3"><Pill label={s.label} tone={s.tone} /></td></tr>; })}
      </Table>}
    {open ? <Drawer title={open === "new" ? "Record a refund request" : "Refund"} width="narrow" onClose={() => setOpen(null)} testId="refund-drawer">
      {open === "new" ? <NewRefund roles={roles} onDone={(id) => { void list.reload(); setOpen(id); }} /> : <RefundPanel id={open} roles={roles} onChanged={() => void list.reload()} />}
    </Drawer> : null}
  </div>;
}

function NewRefund({ roles, onDone }: { roles: RoleState; onDone: (id: string) => void }) {
  const [q, setQ] = useState<PickedQualification | null>(null); const [amount, setAmount] = useState(""); const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  // REFUND-RULES-2: the picked Qualification / application's refund status (greyed after the induction without the CEO's exception)
  const [scopes, setScopes] = useState<RefundScope[] | null>(null);
  const studentId = q?.studentId ?? "";
  const loadScopes = useCallback(async () => { if (!studentId) { setScopes(null); return; } try { setScopes(await refundStatus(studentId)); } catch { setScopes([]); } }, [studentId]);
  useEffect(() => { void loadScopes(); }, [loadScopes]);
  const scope = q ? (scopes ?? []).find((s) => (q.enrolmentId ? s.enrolmentId === q.enrolmentId : !s.enrolmentId && s.applicationId === q.applicationId)) : undefined;
  const blockedWhy = refundBlockedWhy(scope);
  const why = whyNot(roles, roles.admin || roles.rto || roles.ceo, "Admin, RTO Manager or CEO") ?? blockedWhy;
  const run = async () => {
    setBusy(true); setError("");
    try { const r = await rf<Refund>("create", { ...(q?.enrolmentId ? { enrolmentId: q.enrolmentId } : { applicationId: q?.applicationId }), amountCents: toCents(amount), reason }); onDone(r.id); }
    catch (e) { setError(errorText(e, "The request could not be recorded.")); } finally { setBusy(false); }
  };
  return <div className="space-y-3 py-4">
    <QualificationPicker onPick={setQ} withApplications />
    {scope ? <div className="rounded-md border border-background-200 bg-background-50 p-2 text-sm" data-testid="new-refund-rule">
      <p>{calculatedStage(scope.stage) ? <>Paid {centsToDollars(scope.paidCents)} · kept {centsToDollars(scope.keptCents)} · <b>calculated refund {centsToDollars(scope.suggestedCents)}</b></> : <b>{NO_REFUND}</b>}</p>
      <p className="text-xs text-foreground-600">{scope.rule}</p>
      {scope.stage === "after_induction" ? <div className="mt-2 flex flex-wrap items-start gap-2"><RefundAction scope={scope} canRefund={false} canRaise={roles.admin || roles.rto} onRefund={() => undefined} onChanged={() => void loadScopes()} /></div> : null}
    </div> : null}
    <Field label="Amount asked for (optional)"><MoneyInput value={amount} onChange={setAmount} /></Field>
    <Field label="Reason" required><TextArea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    <ErrorBox text={error} />
    <Button disabled={busy || Boolean(why) || !q || !reason.trim()} title={why ?? undefined} onClick={() => void run()} data-testid="new-refund-record">{busy ? "Recording…" : "Record the request"}</Button>
    {blockedWhy ? <p className="text-xs text-foreground-600" data-testid="new-refund-why">{blockedWhy}</p> : null}
  </div>;
}

export function RefundPanel({ id, roles, onChanged }: { id: string; roles: RoleState; onChanged: () => void }) {
  const [r, setR] = useState<Refund | null>(null); const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { const x = (await rf<Refund[]>("list")).find((y) => y.id === id); if (x) setR(x); else setError("Refund not found."); }
    catch (e) { setError(errorText(e, "The refund could not be loaded.")); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  if (!r) return <div className="py-4">{error ? <ErrorBox text={error} /> : <LoadingState label="Loading the refund" />}</div>;
  const s = statusOf(R_STATUS, r.status);
  const changed = (x: Refund) => { setR(x); onChanged(); };
  const rtoCeoWhy = whyNot(roles, roles.rto || roles.ceo, "RTO Manager or CEO");
  return <div className="space-y-4 py-4" data-testid="refund-panel">
    <div className="flex items-center gap-2"><h2 className="text-base font-semibold">{r.number}</h2><Pill label={s.label} tone={s.tone} />{r.late ? <span className="text-xs font-semibold text-red-700">Past the deadline</span> : null}</div>
    <Details items={[["Student", <StudentLink id={r.studentId} name={r.studentName} number={r.studentNumber} />], ["Course", r.courseCode ?? "—"],
      ["Asked by", r.source === "portal" ? "The student (Contact Us)" : "Staff"], ["Asked for", r.requestedCents ? centsToDollars(r.requestedCents) : "—"], ["Reason", r.reason],
      ["Qualification credit", centsToDollars(r.creditCents)], ["Refundable now", centsToDollars(r.refundableCents)],
      ["Assessed", r.assessedAt ? `${centsToDollars(r.assessedCents)} · ${when(r.assessedAt)} by ${r.assessedBy ?? "—"}` : "—"], ["Assessment", r.assessmentNote ?? "—"],
      ["Approved", r.approvedAt ? `${centsToDollars(r.approvedCents)} · ${when(r.approvedAt)}` : "—"], ["Pay by", day(r.deadlineOn)],
      ["Paid", `${centsToDollars(r.executedCents)}${r.completedAt ? ` · completed ${when(r.completedAt)}` : ""}`]]} />
    {r.stage ? <Calculation refund={r} /> : null}
    {r.stage === "after_induction" ? <ExceptionBadge scope={{ enrolmentId: r.enrolmentId, applicationId: r.applicationId ?? null, label: "", stage: "after_induction", blocked: Boolean(r.refundBlocked), rule: "",
      paidCents: 0, keptCents: 0, suggestedCents: 0, inductedOn: null, exception: r.refundException ?? null }} /> : null}
    {r.refundBlocked && ["requested", "returned"].includes(r.status) ? <p className="text-sm font-medium text-foreground-700" data-testid="refund-blocked">{NO_REFUND}. A refund needs a CEO-approved exception (Student › Fees & payments › Refund exception).</p> : null}
    {r.refundMethod ? <PayoutDetails refund={r} roles={roles} /> : null}
    {["requested", "returned"].includes(r.status) ? <div className="flex flex-wrap gap-2">
      <AssessRefund refund={r} roles={roles} onDone={changed} />
      <CommentAction label="Reject" prompt="Reason (required, kept on the refund)" disabledWhy={rtoCeoWhy} onRun={async (note) => changed(await rf<Refund>("reject", { id: r.id, note }))} />
    </div> : null}
    {["requested", "returned", "pending_ceo"].includes(r.status) ? <CommentAction label="Cancel the request" required={false} prompt="Note (optional, not stored)" disabledWhy={rtoCeoWhy}
      onRun={async () => changed(await rf<Refund>("cancel", { id: r.id }))} /> : null}
    {r.status === "approved" ? <PayRefund refund={r} roles={roles} onDone={() => { void load(); onChanged(); }} /> : null}
    {r.transactions.length ? <Section title="Transactions"><ul className="space-y-1 text-sm">{r.transactions.map((t) => <li key={t.id} className="rounded border border-background-200 bg-white p-2">
      <b>{centsToDollars(t.amountCents)}</b> {t.method === "stripe" ? "to the card" : "electronic transfer"} · receipt {t.receiptNumber ?? "—"} · <span className={t.status === "failed" ? "text-red-700" : ""}>{t.status}</span>
      <span className="block text-xs text-foreground-500">{[t.stripeRefundId, t.reference, t.refundedOn ? `paid ${day(t.refundedOn)}` : null, t.by ? `by ${t.by}` : null, when(t.at)].filter(Boolean).join(" · ")}{t.failure ? ` · ${t.failure}` : ""}</span></li>)}</ul></Section> : null}
    <Section title="Approvals"><ApprovalTrail steps={r.approvals} /></Section>
  </div>;
}

/** REFUND-RULES: what the student paid, what SLIT keeps by the rule of the stage and the refund calculated (stored when the request was made). */
function Calculation({ refund: r }: { refund: Refund }) {
  return <Section title="Calculated refund">
    <div data-testid="refund-calculation"><Details items={[["Stage", STAGE[r.stage ?? ""] ?? "—"], ["Paid (payments ledger)", centsToDollars(r.paidCents ?? 0)], [brandText("Kept by SLIT"), centsToDollars(r.keptCents ?? 0)],
      ...(r.breakdown?.otherOpenCents ? [["Other open refunds", centsToDollars(r.breakdown.otherOpenCents)] as [string, string]] : []),
      ["Calculated refund", r.stage === "after_induction" ? "None: student has started (CEO-approved exception, the RTO Manager enters the amount)" : centsToDollars(r.suggestedCents ?? 0)], ["Rule", r.ruleText ?? "—"],
      ...(r.adjustReason ? [["Changed by the RTO Manager", r.adjustReason] as [string, string]] : [])]} /></div>
    {r.refundLog?.length ? <ul className="mt-2 space-y-0.5 text-xs text-foreground-600" data-testid="refund-log">{r.refundLog.map((l, i) => <li key={i}>
      {when(l.at)} · {l.by ?? "—"} · {l.action === "calculated" ? "calculated" : l.action === "adjusted" ? "amount changed" : "refund form sent"}{l.reason ? `: ${l.reason}` : ""}</li>)}</ul> : null}
  </Section>;
}

/** How the student asked to be paid (their refund form); the bank details are shown to the RTO Manager, CEO and Accountant on request. */
function PayoutDetails({ refund: r, roles }: { refund: Refund; roles: RoleState }) {
  const [payout, setPayout] = useState<Payout | null>(null); const [error, setError] = useState("");
  const why = whyNot(roles, roles.accountant || roles.ceo || roles.rto, "RTO Manager, CEO or Accountant");
  const show = async () => { try { setPayout(await financeRpcPlain<Payout>("finance_refund_payout", { p_refund: r.id })); } catch (e) { setError(errorText(e, "The bank details could not be read.")); } };
  return <Section title="How the student asked to be paid">
    <p className="text-sm" data-testid="refund-method">{r.refundMethod === "card" ? "Back to the card they paid with (Stripe)." : `Bank transfer · ${r.bankHint ?? ""}`}</p>
    {r.refundMethod === "bank" && !payout ? <Button size="sm" variant="outline" disabled={Boolean(why)} title={why ?? undefined} onClick={() => void show()} data-testid="refund-show-bank">Show the bank details</Button> : null}
    {payout?.bank ? <Details items={Object.entries({ "Account name": payout.bank.accountName, "Bank": payout.bank.bankName, "BSB": payout.bank.bsb, "Account number": payout.bank.accountNumber,
      "IBAN": payout.bank.iban, "SWIFT": payout.bank.swift, "Bank address": payout.bank.bankAddress }).filter(([, v]) => v).map(([k, v]) => [k, String(v)] as [string, string])} /> : null}
    {payout?.signature ? <p className="mt-2 text-xs text-foreground-600">Signed by {payout.signedName} · {when(payout.signedAt ?? "")}<img src={payout.signature} alt="Student signature" className="mt-1 h-12" /></p> : null}
    <ErrorBox text={error} />
  </Section>;
}

function AssessRefund({ refund, roles, onDone }: { refund: Refund; roles: RoleState; onDone: (r: Refund) => void }) {
  // REFUND-RULES: the calculated amount pre-filled; another amount needs a reason (kept on the refund and in its log)
  const calculated = calculatedStage(refund.stage) && refund.suggestedCents ? refund.suggestedCents : null;
  const [amount, setAmount] = useState(centsInput(refund.assessedCents ?? calculated ?? refund.requestedCents));
  const [adjust, setAdjust] = useState("");
  const after = refund.stage === "after_induction";
  const changed = after || (refund.suggestedCents != null && (toCents(amount) ?? 0) !== refund.suggestedCents);
  // REFUND-RULES-2: after the induction only with the CEO's exception (greyed with the line otherwise)
  const why = refund.refundBlocked ? `${NO_REFUND}. A refund needs a CEO-approved exception.` : whyNot(roles, roles.rto, "RTO Manager");
  return <CommentAction label="Assess and send to the CEO" variant="primary" prompt="Assessment (required)" disabledWhy={why}
    extra={<><Field label="Amount to refund" required hint={`Calculated: ${after ? "none (CEO-approved exception)" : centsToDollars(refund.suggestedCents ?? 0)} · refundable now: ${centsToDollars(refund.refundableCents)}`}>
      <MoneyInput value={amount} onChange={setAmount} /></Field>
      {changed ? <Field label={after ? "Reason for this amount (required, logged)" : "Why a different amount (required, logged)"} required><TextArea rows={2} value={adjust} onChange={(e) => setAdjust(e.target.value)} data-testid="refund-adjust-reason" /></Field> : null}</>}
    onRun={async (note) => onDone(await rf<Refund>("assess", { id: refund.id, amountCents: String(toCents(amount) ?? ""), note, adjustReason: changed ? adjust : "" }))} />;
}

/** The Accountant pays an approved refund: back to the card (Stripe, through the payments function) or a recorded electronic transfer. */
function PayRefund({ refund, roles, onDone }: { refund: Refund; roles: RoleState; onDone: () => void }) {
  const left = (refund.approvedCents ?? 0) - refund.executedCents;
  const [paymentId, setPaymentId] = useState(refund.payments[0]?.id ?? ""); const [amount, setAmount] = useState(centsInput(left));
  const payment = refund.payments.find((p) => p.id === paymentId);
  const [method, setMethod] = useState<"stripe" | "electronic">(refund.payments[0]?.stripe ? "stripe" : "electronic");
  const [reference, setReference] = useState(""); const [on, setOn] = useState(todayIso());
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [note, setNote] = useState("");
  const why = whyNot(roles, roles.accountant, "Accountant");
  const pay = async () => {
    setBusy(true); setError(""); setNote("");
    try {
      const cents = toCents(amount) ?? 0;
      if (method === "stripe") {
        const r = await paymentsAction<{ status?: string }>({ action: "refund_execute", refundId: refund.id, paymentId, amountCents: cents });
        setNote(r?.status === "succeeded" ? "Refunded to the card." : r?.status === "failed" ? "Stripe refused the refund: try again or record an electronic refund." : "Stripe accepted the refund; it is confirmed by the daily check.");
      } else {
        await rf("record_electronic", { id: refund.id, paymentId, amountCents: String(cents), reference, refundedOn: on });
        setNote("Electronic refund recorded.");
      }
      onDone();
    } catch (e) { setError(errorText(e, "The refund could not be paid.")); } finally { setBusy(false); }
  };
  return <Section title={`Pay the refund · ${centsToDollars(left)} left to pay`}>
    {why ? <p className="text-xs text-foreground-600">{why}</p> : null}
    <fieldset disabled={busy || Boolean(why)} className="space-y-3">
      <Field label="Payment it refunds" required><Select value={paymentId} onChange={(e) => { setPaymentId(e.target.value); const p = refund.payments.find((x) => x.id === e.target.value); setMethod(p?.stripe ? "stripe" : "electronic"); }}>
        <option value="">Choose the payment</option>{refund.payments.map((p) => <option key={p.id} value={p.id}>{p.receiptNumber ?? "Payment"} · {day(p.paidAt)} · {p.stripe ? "card" : (p.method ?? "").replace(/_/g, " ")} · {centsToDollars(p.netCents)}</option>)}</Select></Field>
      <Field label="How"><Select value={method} onChange={(e) => setMethod(e.target.value as "stripe" | "electronic")}>
        {payment?.stripe ? <option value="stripe">Back to the card (Stripe)</option> : null}<option value="electronic">Electronic transfer (record it)</option></Select></Field>
      <Field label="Amount" required><MoneyInput value={amount} onChange={setAmount} /></Field>
      {method === "electronic" ? <>
        <Field label="Bank reference" required><TextInput value={reference} maxLength={200} onChange={(e) => setReference(e.target.value)} /></Field>
        <Field label="Paid on" required><TextInput type="date" max={todayIso()} value={on} onChange={(e) => setOn(e.target.value)} /></Field></> : null}
    </fieldset>
    <ErrorBox text={error} />
    {note ? <p role="status" className="text-sm text-emerald-800">{note}</p> : null}
    <Button disabled={busy || Boolean(why) || !paymentId || !toCents(amount) || (method === "electronic" && !reference.trim())} title={why ?? undefined} onClick={() => void pay()} data-testid="refund-pay">
      {busy ? "Paying…" : method === "stripe" ? "Refund to the card" : "Record the electronic refund"}</Button>
  </Section>;
}
