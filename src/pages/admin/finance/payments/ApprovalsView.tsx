// PAYMENT-CHARTS approvals (owner 2026-12-09): every approval step waiting for the signed-in person's roles (library plans, variations,
// credit notes, refunds, write-offs, fee types, fees, waivers, ...), decided here: approve, return (for changes) or reject, with a comment
// (required to return or reject). The decision keeps the name and the role acted as; a person with several roles picks the role when a step
// takes either (RTO Manager or CEO). The subject opens in a drawer over the list.
// rule-policy: technical payment-charts-ui 2026-12-09 owner (PAYMENT-CHARTS): the approvals screen; every rule is checked by finance_approval_decide.
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import LoadingState from "@/components/ui/LoadingState";
import Drawer from "@/components/ui/Drawer";
import { Button, Field, Select, TextArea } from "@/pages/admin/components/ui";
import { approvalQueue, decideApproval, type ApprovalQueue, type FinanceRoleKey } from "@/lib/financeAdmin";
import { APPROVAL_STATUS, SUBJECT_LABEL, errorText, statusOf, useLoad, useOpenItem, when, type RoleState } from "./model";
import { Empty, ErrorBox, Pill, Section, Table, rowClass } from "./shared";
import { PlanPanel } from "./LibraryView";
import { CreditNotePanel } from "./CreditNotesView";
import { FeeChargePanel, FeeTypePanel } from "./FeesView";
import { RefundPanel } from "./RefundsView";
import { DebtPanel } from "./DebtView";
import { ScholarshipById } from "@/components/finance/staff/Scholarships";
import { canFrom } from "@/components/finance/staff/format";
import AcmApprovalSubject from "@/pages/admin/finance/commissions/ApprovalSubject";

interface Pending { id: string; subjectType: string; subjectId: string; action: string; step: number; role: string; roleLabel: string; summary: string | null; link: string | null;
  requestedBy: string | null; requestedAt: string; mine: boolean; canDecide: boolean }
interface Recent { id: string; subjectType: string; subjectId: string; action: string; status: string; summary: string | null; link: string | null; decidedBy: string | null;
  decidedRole: string | null; comments: string | null; decidedAt: string }

export default function ApprovalsView({ roles }: { roles: RoleState }) {
  const [open, setOpen] = useOpenItem();
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const q = useLoad(() => approvalQueue(), []);
  const pending = ((q.data?.pending ?? []) as unknown as Pending[]);
  const recent = ((q.data?.recent ?? []) as unknown as Recent[]);
  const shown = scope === "mine" ? pending.filter((p) => p.canDecide) : pending;
  const current = open ? pending.find((p) => p.id === open) ?? recent.find((r) => r.id === open) ?? null : null;
  return <div className="space-y-4" data-testid="finance-approvals">
    <p className="text-sm text-foreground-600">Approvals waiting for your roles. Open one to see the record, then approve, return it for changes or reject it. A comment is required to return or reject; it is sent back with the decision. Your name and the role you acted as are kept with every decision.</p>
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-background-300 bg-background-50 p-3">
      <Field label="Show"><Select value={scope} onChange={(e) => setScope(e.target.value as "mine" | "all")} data-testid="approvals-scope">
        <option value="mine">Waiting for me ({pending.filter((p) => p.canDecide).length})</option><option value="all">Everything pending ({pending.length})</option></Select></Field>
      <span className="flex-1" /><Button variant="outline" disabled={q.busy} onClick={() => void q.reload()}>Refresh</Button>
    </div>
    <ErrorBox text={q.error} />
    {!q.data ? (q.error ? null : <LoadingState variant="table" columns={5} label="Loading approvals" />) : <>
      {!shown.length ? <Empty text={scope === "mine" ? "Nothing is waiting for your roles." : "Nothing is pending."} />
        : <Table testId="approvals-pending" head={["What", "Summary", "Needs", "Asked by", "Asked on", ""]}>
          {shown.map((p) => <tr key={p.id} className={rowClass} onClick={() => setOpen(p.id)} data-testid="approval-row">
            <td className="px-3 py-2 whitespace-nowrap font-medium">{SUBJECT_LABEL[p.subjectType] ?? p.subjectType}{p.step > 1 ? <span className="block text-xs text-foreground-500">step {p.step}</span> : null}</td>
            <td className="px-3">{p.summary ?? "—"}</td><td className="px-3 whitespace-nowrap">{p.roleLabel}</td>
            <td className="px-3">{p.requestedBy ?? "—"}{p.mine ? <span className="block text-xs text-foreground-500">you</span> : null}</td><td className="px-3 whitespace-nowrap">{when(p.requestedAt)}</td>
            <td className="px-3">{p.canDecide ? <Pill label="Decide" tone="warn" /> : <span className="text-xs text-foreground-500">view</span>}</td></tr>)}
        </Table>}
      <Section title="Recent decisions">
        {!recent.length ? <p className="text-sm text-foreground-500">No decisions yet.</p>
          : <Table testId="approvals-recent" head={["What", "Summary", "Decision", "By", "Comments", "On"]}>
            {recent.map((r) => { const s = statusOf(APPROVAL_STATUS, r.status); return <tr key={r.id} className={rowClass} onClick={() => setOpen(r.id)}>
              <td className="px-3 py-2 whitespace-nowrap">{SUBJECT_LABEL[r.subjectType] ?? r.subjectType}</td><td className="px-3">{r.summary ?? "—"}</td>
              <td className="px-3"><Pill label={s.label} tone={s.tone} /></td><td className="px-3">{r.decidedBy ?? "—"}{r.decidedRole ? <span className="block text-xs text-foreground-500">as {r.decidedRole}</span> : null}</td>
              <td className="px-3">{r.comments ?? ""}</td><td className="px-3 whitespace-nowrap">{when(r.decidedAt)}</td></tr>; })}
          </Table>}
      </Section>
    </>}
    {open ? <Drawer title={current ? `${SUBJECT_LABEL[current.subjectType] ?? "Approval"} · approval` : "Approval"} onClose={() => setOpen(null)} testId="approval-drawer">
      {!current ? <div className="py-4">{q.data ? <ErrorBox text="This approval is not in the queue any more (decided or cancelled)." /> : <LoadingState label="Loading" />}</div>
        : <div className="space-y-4 py-4">
          {"canDecide" in current ? <Decide item={current} roles={roles} onDone={() => { void q.reload(); }} /> : <RecentNote item={current} />}
          <Subject key={`${current.id}:${"status" in current ? current.status : "pending"}`} type={current.subjectType} id={current.subjectId} link={current.link} roles={roles} onChanged={() => void q.reload()} />
        </div>}
    </Drawer> : null}
  </div>;
}

function RecentNote({ item }: { item: Recent }) {
  const s = statusOf(APPROVAL_STATUS, item.status);
  return <Section title="Decision"><p className="text-sm"><Pill label={s.label} tone={s.tone} /> by {item.decidedBy ?? "—"}{item.decidedRole ? ` as ${item.decidedRole}` : ""} on {when(item.decidedAt)}</p>
    {item.comments ? <p className="whitespace-pre-line text-sm">“{item.comments}”</p> : null}</Section>;
}

/** Approve / return / reject one pending step, with the comment and (when it is ambiguous) the role acted as. */
function Decide({ item, roles, onDone }: { item: Pending; roles: RoleState; onDone: () => void }) {
  const [comments, setComments] = useState(""); const [actAs, setActAs] = useState<FinanceRoleKey>("ceo");
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [done, setDone] = useState("");
  const ambiguous = item.role === "rto_or_ceo" && roles.rto && roles.ceo;
  const why = roles.roles?.switchView ? "Switch view is read-only." : !item.canDecide
    ? item.mine && roles.roles?.noSelfApproval ? `You asked for this approval: another ${item.roleLabel} decides it.` : `This step needs the ${item.roleLabel}.` : null;
  const run = async (decision: "approve" | "reject" | "return") => {
    setBusy(true); setError("");
    try { await decideApproval(item.id, decision, comments, ambiguous ? actAs : undefined); setDone(decision === "approve" ? "Approved." : decision === "return" ? "Returned for changes." : "Rejected."); onDone(); }
    catch (e) { setError(errorText(e, "The decision could not be saved.")); } finally { setBusy(false); }
  };
  if (done) return <p role="status" className="rounded border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">{done} The record below shows its new state.</p>;
  return <Section title={`Decision · needs the ${item.roleLabel}`}>
    <p className="text-sm text-foreground-700">{item.summary}</p>
    <p className="text-xs text-foreground-500">Asked by {item.requestedBy ?? "staff"} on {when(item.requestedAt)}{item.step > 1 ? ` · step ${item.step}` : ""}</p>
    {why ? <p className="text-sm font-medium text-foreground-700">{why}</p> : <>
      {ambiguous ? <Field label="Act as"><Select value={actAs} onChange={(e) => setActAs(e.target.value as FinanceRoleKey)} data-testid="approval-act-as">
        <option value="ceo">CEO</option><option value="rto_manager">RTO Manager</option></Select></Field> : null}
      <Field label="Comment (required to return or reject)"><TextArea rows={3} value={comments} onChange={(e) => setComments(e.target.value)} data-testid="approval-comment" /></Field>
      <ErrorBox text={error} />
      <div className="flex flex-wrap gap-2">
        <Button icon="ri-check-line" disabled={busy} onClick={() => void run("approve")} data-testid="approval-approve">Approve</Button>
        <Button variant="outline" icon="ri-arrow-go-back-line" disabled={busy || !comments.trim()} title={comments.trim() ? undefined : "Write a comment first."} onClick={() => void run("return")} data-testid="approval-return">Return for changes</Button>
        <Button variant="danger" icon="ri-close-line" disabled={busy || !comments.trim()} title={comments.trim() ? undefined : "Write a comment first."} onClick={() => void run("reject")} data-testid="approval-reject">Reject</Button>
      </div></>}
  </Section>;
}

/** The record the approval is about, as its own view shows it. */
function Subject({ type, id, link, roles, onChanged }: { type: string; id: string; link: string | null; roles: RoleState; onChanged: () => void }) {
  const [, setParams] = useSearchParams();
  const toLibrary = (planId: string | null) => setParams((p) => { const n = new URLSearchParams(p); n.set("view", "library"); n.delete("open"); if (planId) n.set("plan", planId); return n; }, { replace: true });
  let body: ReactNode;
  if (type === "plan_template") body = <PlanPanel id={id} roles={roles} courses={[]} onOpen={toLibrary} onClose={() => undefined} onChanged={onChanged} />;
  else if (type === "credit_note") body = <CreditNotePanel id={id} roles={roles} onChanged={onChanged} />;
  else if (type === "refund") body = <RefundPanel id={id} roles={roles} onChanged={onChanged} />;
  // REFUND-RULES-2 (owner 2026-12-16): the CEO's exception for a student who has started (the reason is in the request above)
  else if (type === "refund_exception") body = <p className="text-sm text-foreground-700" data-testid="refund-exception-subject">The induction is completed, so the student gets no refund unless you approve this exception.
    Approving it unlocks the Refund action for this Qualification (or application); the RTO Manager then enters the amount with a reason and the refund comes back to you for approval before the Accountant pays it. Rejecting it keeps the refund locked.</p>;
  else if (type === "fee_type") body = <FeeTypePanel id={id} roles={roles} onChanged={onChanged} />;
  else if (["fee_charge", "fee_waiver", "fee_reversal"].includes(type)) body = <FeeChargePanel id={id} roles={roles} onChanged={onChanged} />;
  else if (["write_off", "write_off_reversal", "external_referral", "debt_release"].includes(type)) body = <DebtPanel id={id} roles={roles} onChanged={onChanged} />;
  // SCHOLARSHIPS (client 2026-12-10): the scholarship with its schedule, letter preview and steps; it is decided above.
  else if (type === "scholarship") body = <ScholarshipById id={id} can={canFrom(roles.roles)} decide={false} onChanged={onChanged} />;
  // ACM (client 2026-12-10): the variation, or the move with the regulatory checks shown to both approvers
  else if (type === "acm_variation" || type === "acm_reassignment") body = <AcmApprovalSubject type={type} id={id} />;
  else body = <p className="text-sm text-foreground-600">{link ? <>The details are on the student's record: <Link to={link} className="font-semibold text-primary-700 underline">open it</Link>.</> : "No details screen for this request."}</p>;
  return <Section title={SUBJECT_LABEL[type] ?? "Record"}>{body}</Section>;
}
