// PAYMENT-CHARTS chart 05E (owner 2026-12-09): the bad debt register. A Qualification is flagged at the ageing days in Business Rules
// (finance.debt_ageing_days: 30 / 60 / 90 / 180 days past the oldest unpaid due date). The RTO Manager assesses it; any write-off and any
// external referral needs the CEO; the accounting status and the recovery (legal) status are kept apart; a recovery after a write-off is
// reversed with the CEO's approval. Nothing is written off or emailed to the student automatically.
// rule-policy: technical payment-charts-ui 2026-12-09 owner (PAYMENT-CHARTS): the bad debt screen; every rule is checked by finance_debt_admin.
import { useDataChanged, useKept } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import Drawer from "@/components/ui/Drawer";
import { Button, Field, Select } from "@/pages/admin/components/ui";
import { centsToDollars, financeRpc } from "@/lib/financeAdmin";
import { centsInput, day, errorText, statusOf, toCents, useLoad, useOpenItem, when, whyNot, type ApprovalStep, type RoleState, type Tone } from "./model";
import { ApprovalTrail, CommentAction, ConfirmAction, Details, Empty, ErrorBox, MoneyInput, Pill, Section, StudentLink, Table, rowClass } from "./shared";

interface DebtCase { id: string; enrolmentId: string; studentId: string; studentName: string; studentNumber: string | null; courseCode: string | null; openedOn: string; oldestDueOn: string;
  flagDays: number; daysPastDue: number; overdueCents: number; accountingStatus: string; legalStatus: string; recommendation: string | null; assessmentNote: string | null;
  assessedBy: string | null; assessedAt: string | null; writeOffRequestCents: number | null; writtenOffCents: number; reversedCents: number; pendingReversalCents: number | null;
  writtenOffAt: string | null; creditCents: number; approvals: ApprovalStep[] }

const ACCOUNTING: Record<string, { label: string; tone: Tone }> = { monitoring: { label: "Monitoring", tone: "warn" }, under_assessment: { label: "Under assessment", tone: "warn" },
  write_off_pending: { label: "Write-off waiting for the CEO", tone: "accent" }, written_off: { label: "Written off", tone: "secondary" }, recovered: { label: "Recovered", tone: "success" },
  closed: { label: "Closed", tone: "muted" } };
const LEGAL: Record<string, string> = { none: "None", internal_recovery: "Internal recovery", payment_arrangement: "Payment arrangement", referral_pending: "External referral waiting for the CEO",
  external_agency: "External agency", legal_action: "Legal action", closed: "Closed" };
const RECOMMEND: Record<string, string> = { write_off: "Write off", recover: "Recover", arrangement: "Payment arrangement", none: "No action" };
const debt = <T,>(action: string, data: Record<string, unknown> = {}) => financeRpc<T>("finance_debt_admin", action, data);
const flagTone = (days: number) => (days >= 180 ? "text-red-800 bg-red-100" : days >= 90 ? "text-red-700 bg-red-50" : days >= 60 ? "text-amber-900 bg-amber-100" : "text-amber-800 bg-amber-50");

export default function DebtView({ roles }: { roles: RoleState }) {
  const [open, setOpen] = useOpenItem();
  const [showClosed, setShowClosed] = useState(false);
  const list = useLoad(() => debt<DebtCase[]>("list"), []);
  const rows = (list.data ?? []).filter((k) => showClosed || !["closed", "recovered"].includes(k.accountingStatus));
  return <div className="space-y-4" data-testid="finance-debt">
    <p className="text-sm text-foreground-600">Qualifications with money overdue past the ageing flags (Business Rules: Bad debt ageing flags). The RTO Manager assesses each case; a write-off, an external referral and the reversal of a write-off need the CEO. Accounting and recovery statuses are separate. No automatic write-off and no emails to the student.</p>
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-background-300 bg-background-50 p-3">
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show closed and recovered cases</label>
      <span className="flex-1" /><Button variant="outline" disabled={list.busy} onClick={() => void list.reload()}>Refresh</Button>
    </div>
    <ErrorBox text={list.error} />
    {!list.data ? (list.error ? null : <LoadingState variant="table" columns={6} label="Loading bad debt" />) : !rows.length ? <Empty text="No bad debt cases." />
      : <Table testId="debt-table" head={["Student", "Course", "Oldest due", "Past due", "Flag", "Overdue", "Accounting", "Recovery", "Written off"]}>
        {rows.map((k) => { const s = statusOf(ACCOUNTING, k.accountingStatus); return <tr key={k.id} className={rowClass} onClick={() => setOpen(k.id)}>
          <td className="px-3 py-2"><StudentLink id={k.studentId} name={k.studentName} number={k.studentNumber} /></td><td className="px-3">{k.courseCode ?? "—"}</td>
          <td className="px-3 whitespace-nowrap">{day(k.oldestDueOn)}</td><td className="px-3">{k.daysPastDue} days</td>
          <td className="px-3"><span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${flagTone(k.flagDays)}`}>{k.flagDays}+</span></td>
          <td className="px-3 text-right whitespace-nowrap">{centsToDollars(k.overdueCents)}</td><td className="px-3"><Pill label={s.label} tone={s.tone} /></td>
          <td className="px-3">{LEGAL[k.legalStatus] ?? k.legalStatus}</td><td className="px-3 text-right">{k.writtenOffCents ? centsToDollars(k.writtenOffCents - k.reversedCents) : "—"}</td></tr>; })}
      </Table>}
    {open ? <Drawer title="Bad debt case" width="narrow" onClose={() => setOpen(null)} testId="debt-drawer"><DebtPanel id={open} roles={roles} onChanged={() => void list.reload()} /></Drawer> : null}
  </div>;
}

export function DebtPanel({ id, roles, onChanged }: { id: string; roles: RoleState; onChanged: () => void }) {
  const [k, setK] = useState<DebtCase | null>(null); const [error, setError] = useState("");
  const [rec, setRec] = useState(""); const [amount, setAmount] = useState(""); const [legal, setLegal] = useState(""); const [reverse, setReverse] = useState("");
  const fillRec = useKept(setRec), fillAmount = useKept(setAmount), fillLegal = useKept(setLegal);
  const load = useCallback(async (live = false) => {
    try { const x = (await debt<DebtCase[]>("list")).find((y) => y.id === id); if (!x) { setError("Bad debt case not found."); return; }
      setK(x); fillRec(x.recommendation ?? "", live); fillAmount(centsInput(x.overdueCents), live); fillLegal(x.legalStatus, live); }
    catch (e) { setError(errorText(e, "The case could not be loaded.")); }
  }, [id, fillRec, fillAmount, fillLegal]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(() => load(true)); // LIVE-DATA: reload when data changes; what is typed and not saved stays
  if (!k) return <div className="py-4">{error ? <ErrorBox text={error} /> : <LoadingState label="Loading the case" />}</div>;
  const changed = (x: DebtCase) => { setK(x); onChanged(); };
  const rtoWhy = whyNot(roles, roles.rto, "RTO Manager");
  const rtoCeoWhy = whyNot(roles, roles.rto || roles.ceo, "RTO Manager or CEO");
  const s = statusOf(ACCOUNTING, k.accountingStatus);
  const reversible = k.writtenOffCents - k.reversedCents;
  return <div className="space-y-4 py-4" data-testid="debt-panel">
    <div className="flex flex-wrap items-center gap-2"><h2 className="text-base font-semibold">{k.studentName}</h2><Pill label={s.label} tone={s.tone} />
      <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${flagTone(k.flagDays)}`}>{k.flagDays}+ days</span></div>
    <Details items={[["Student", <StudentLink id={k.studentId} name={k.studentName} number={k.studentNumber} />], ["Course", k.courseCode ?? "—"], ["Opened", day(k.openedOn)],
      ["Oldest unpaid due date", `${day(k.oldestDueOn)} (${k.daysPastDue} days)`], ["Overdue now", centsToDollars(k.overdueCents)], ["Qualification credit", centsToDollars(k.creditCents)],
      ["Recovery status", LEGAL[k.legalStatus] ?? k.legalStatus], ["Recommendation", k.recommendation ? RECOMMEND[k.recommendation] : "—"],
      ["Assessment", k.assessmentNote ? `${k.assessmentNote}\n${k.assessedBy ?? ""} · ${when(k.assessedAt)}` : "—"],
      ["Write-off asked", k.writeOffRequestCents ? centsToDollars(k.writeOffRequestCents) : "—"], ["Written off", `${centsToDollars(k.writtenOffCents)}${k.writtenOffAt ? ` · ${when(k.writtenOffAt)}` : ""}`],
      ["Reversed", `${centsToDollars(k.reversedCents)}${k.pendingReversalCents ? ` · ${centsToDollars(k.pendingReversalCents)} waiting for the CEO` : ""}`]]} />
    {["monitoring", "under_assessment"].includes(k.accountingStatus) ? <Section title="Assessment (RTO Manager)">
      <Field label="Recommendation" required><Select value={rec} disabled={Boolean(rtoWhy)} onChange={(e) => setRec(e.target.value)}><option value="">Choose</option>
        {Object.entries(RECOMMEND).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
      {rec === "write_off" ? <Field label="Amount to write off" hint="Up to the open balance; the CEO approves it."><MoneyInput value={amount} onChange={setAmount} /></Field> : null}
      <CommentAction label="Save the assessment" variant="primary" prompt="Assessment (required)" disabledWhy={rtoWhy ?? (rec ? null : "Choose the recommendation first.")}
        onRun={async (note) => changed(await debt<DebtCase>("assess", { id: k.id, recommendation: rec, note, amountCents: rec === "write_off" ? toCents(amount) : null }))} />
    </Section> : null}
    {!["closed"].includes(k.accountingStatus) ? <Section title="Recovery status">
      <Field label="Recovery" hint="An external agency referral needs the CEO's approval."><Select value={legal} disabled={Boolean(rtoCeoWhy) || k.legalStatus === "referral_pending"} onChange={(e) => setLegal(e.target.value)}>
        {Object.entries(LEGAL).filter(([v]) => v !== "referral_pending" || k.legalStatus === v).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
      <CommentAction label="Change the recovery status" required={false} prompt="Note (sent to the CEO with an external referral)" disabledWhy={rtoCeoWhy ?? (legal === k.legalStatus ? "Choose a different status first." : null)}
        onRun={async (note) => changed(await debt<DebtCase>("legal", { id: k.id, legalStatus: legal, note }))} />
    </Section> : null}
    {reversible > 0 && !k.pendingReversalCents ? <Section title="Reverse a write-off (a recovery)">
      <Field label="Amount" hint={`Up to ${centsToDollars(reversible)}`}><MoneyInput value={reverse} onChange={setReverse} /></Field>
      <CommentAction label="Ask the CEO to reverse" prompt="Reason (for example the recovery received)" disabledWhy={rtoCeoWhy}
        onRun={async (reason) => changed(await debt<DebtCase>("reverse", { id: k.id, amountCents: toCents(reverse), reason }))} />
    </Section> : null}
    {!["closed", "recovered"].includes(k.accountingStatus) ? <ConfirmAction label="Close the case" question="Close this bad debt case? The register keeps it." disabledWhy={rtoCeoWhy}
      onRun={async () => changed(await debt<DebtCase>("close", { id: k.id }))} /> : null}
    <Section title="Approvals"><ApprovalTrail steps={k.approvals} /></Section>
  </div>;
}
