// PAYMENT-CHARTS approvals (owner 2026-12-09): every approval step waiting for the signed-in person's roles (library plans, variations,
// credit notes, refunds, write-offs, fee types, fees, waivers, ...), decided here: approve, return (for changes) or reject, with a comment
// (required to return or reject). The decision keeps the name and the role acted as; a person with several roles picks the role when a step
// takes either (RTO Manager or CEO). The subject opens in a drawer over the list.
// rule-policy: technical payment-charts-ui 2026-12-09 owner (PAYMENT-CHARTS): the approvals screen; every rule is checked by finance_approval_decide.
import { useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import LoadingState from "@/components/ui/LoadingState";
import Drawer from "@/components/ui/Drawer";
import { Button, Field, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import { Pager, SearchBox } from "@/pages/admin/components/ListControls";
import { approvalGist, melbourneDay } from "./approvalGist";
import { approvalQueue, decideApproval, type ApprovalQueue, type FinanceRoleKey } from "@/lib/financeAdmin";
import { APPROVAL_STATUS, SUBJECT_LABEL, errorText, statusOf, useLoad, useOpenItem, when, type RoleState } from "./model";
import { Empty, ErrorBox, Pill, Section } from "./shared";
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

// APPROVALS-ROWS (owner 2026-12-21): scannable rows (type tag, student and course in bold, the change in one line, the decision on the
// right), 20 to a page with the total, a search (student / type) and a date range, on Waiting for me, Everything pending and Recent decisions.
const PAGE = 20;
const typeTag = (type: string) => (SUBJECT_LABEL[type] ?? type.replace(/_/g, " ")).replace(/\s*\(.*\)$/, "");

export default function ApprovalsView({ roles }: { roles: RoleState }) {
  const [open, setOpen] = useOpenItem();
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [search, setSearch] = useState(""); const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [page, setPage] = useState(1); const [recentPage, setRecentPage] = useState(1);
  const q = useLoad(() => approvalQueue(), []);
  const pending = useMemo(() => (q.data?.pending ?? []) as unknown as Pending[], [q.data]);
  const recent = useMemo(() => (q.data?.recent ?? []) as unknown as Recent[], [q.data]);
  const matches = (type: string, summary: string | null, at: string) => {
    const day = melbourneDay(at);
    if (from && day < from) return false;
    if (to && day > to) return false;
    const words = search.trim().toLowerCase(); if (!words) return true;
    return `${typeTag(type)} ${SUBJECT_LABEL[type] ?? ""} ${summary ?? ""}`.toLowerCase().includes(words);
  };
  const scoped = scope === "mine" ? pending.filter((p) => p.canDecide) : pending;
  const shown = scoped.filter((p) => matches(p.subjectType, p.summary, p.requestedAt));
  const decided = recent.filter((r) => matches(r.subjectType, r.summary, r.decidedAt));
  const filtered = Boolean(search.trim() || from || to);
  const reset = () => { setPage(1); setRecentPage(1); };
  const current = open ? pending.find((p) => p.id === open) ?? recent.find((r) => r.id === open) ?? null : null;
  const pageOf = <T,>(list: T[], n: number) => list.slice((n - 1) * PAGE, n * PAGE);
  return <div className="space-y-4" data-testid="finance-approvals">
    <p className="text-sm text-foreground-600">Approvals waiting for your roles. Open one to see the record, then approve, return it for changes or reject it. A comment is required to return or reject; it is sent back with the decision. Your name and the role you acted as are kept with every decision.</p>
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-background-300 bg-background-50 p-3">
      <Field label="Show"><Select value={scope} onChange={(e) => { setScope(e.target.value as "mine" | "all"); reset(); }} data-testid="approvals-scope">
        <option value="mine">Waiting for me ({pending.filter((p) => p.canDecide).length})</option><option value="all">Everything pending ({pending.length})</option></Select></Field>
      <div className="min-w-[220px] flex-1" data-testid="approvals-search"><span className="mb-1 block text-xs font-semibold text-foreground-700">Search</span>
        <SearchBox value={search} onSearch={(v) => { setSearch(v); reset(); }} placeholder="Student, course or type" label="Search approvals" /></div>
      <Field label="From"><TextInput type="date" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); reset(); }} data-testid="approvals-from" /></Field>
      <Field label="To"><TextInput type="date" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); reset(); }} data-testid="approvals-to" /></Field>
      {filtered ? <Button variant="ghost" onClick={() => { setSearch(""); setFrom(""); setTo(""); reset(); }} data-testid="approvals-clear">Clear</Button> : null}
      <Button variant="outline" icon="ri-refresh-line" disabled={q.busy} onClick={() => void q.reload()}>Refresh</Button>
    </div>
    <ErrorBox text={q.error} />
    {!q.data ? (q.error ? null : <LoadingState variant="list" rows={6} label="Loading approvals" />) : <>
      {!shown.length ? <Empty text={filtered ? "No approval matches the search or dates." : scope === "mine" ? "Nothing is waiting for your roles." : "Nothing is pending."} />
        : <div className="overflow-hidden rounded-lg border border-background-300 bg-white" data-testid="approvals-pending">
          <ul className="divide-y divide-background-200">{pageOf(shown, page).map((p) => <ApprovalRow key={p.id} type={p.subjectType} summary={p.summary} onOpen={() => setOpen(p.id)} testId="approval-row"
            right={<><span className="flex items-center justify-end gap-1.5">{p.canDecide ? <Pill label="Decide" tone="warn" /> : <Pill label="Waiting" tone="muted" />}</span>
              <span className="block text-xs text-foreground-600">needs the {p.roleLabel}{p.step > 1 ? ` · step ${p.step}` : ""}</span>
              <span className="block text-xs text-foreground-500">asked by {p.mine ? "you" : p.requestedBy ?? "staff"} · {when(p.requestedAt)}</span></>} />)}</ul>
          <Pager page={page} pageSize={PAGE} total={shown.length} loading={q.busy} onPage={setPage} />
        </div>}
      <Section title="Recent decisions">
        {!decided.length ? <p className="text-sm text-foreground-500">{filtered ? "No decision matches the search or dates." : "No decisions yet."}</p>
          : <div className="overflow-hidden rounded-lg border border-background-200 bg-white" data-testid="approvals-recent">
            <ul className="divide-y divide-background-200">{pageOf(decided, recentPage).map((r) => { const s = statusOf(APPROVAL_STATUS, r.status); return <ApprovalRow key={r.id} type={r.subjectType} summary={r.summary}
              onOpen={() => setOpen(r.id)} testId="approval-recent-row"
              right={<><span className="flex items-center justify-end gap-1.5"><Pill label={s.label} tone={s.tone} /></span>
                <span className="block text-xs text-foreground-600">{r.decidedBy ?? "—"}{r.decidedRole ? ` (${r.decidedRole})` : ""} · {when(r.decidedAt)}</span>
                {r.comments ? <span className="block truncate text-xs italic text-foreground-500" title={r.comments}>“{r.comments}”</span> : null}</>} />; })}</ul>
            <Pager page={recentPage} pageSize={PAGE} total={decided.length} loading={q.busy} onPage={setRecentPage} />
          </div>}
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

/** One approval as a row: type tag and the student / course in bold (left), the change in one line (middle), the state (right). */
function ApprovalRow({ type, summary, right, onOpen, testId }: { type: string; summary: string | null; right: ReactNode; onOpen: () => void; testId: string }) {
  const g = approvalGist(summary);
  return <li><button type="button" onClick={onOpen} data-testid={testId} title={g.full || undefined}
    className="grid w-full gap-x-4 gap-y-1 px-4 py-3 text-left text-sm hover:bg-background-50 focus:bg-background-50 focus:outline-none sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1.3fr)_minmax(0,1fr)] sm:items-center">
    <span className="min-w-0">
      <span className="inline-block rounded-md bg-primary-50 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-primary-800" data-testid="approval-type">{typeTag(type)}</span>
      <span className="mt-1 block truncate font-semibold text-foreground-950" data-testid="approval-who">{g.who ?? "—"}{g.course ? <span className="ml-1.5 font-mono text-xs font-semibold text-foreground-600">{g.course}</span> : null}</span>
    </span>
    <span className="min-w-0 truncate text-foreground-800" data-testid="approval-change">{g.change}</span>
    <span className="min-w-0 text-left sm:text-right">{right}</span>
  </button></li>;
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
  // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  else if (type === "friend_credit") body = <p className="text-sm text-foreground-700" data-testid="friend-credit-subject">After you approve, this comes off the student's next unpaid invoice as a credit note. What is left moves to the invoice after it. It is never paid in cash.
    {link ? <> <Link to={link} className="font-semibold text-primary-700 underline">Open the friend and the checks</Link>.</> : null}</p>;
  else body = <p className="text-sm text-foreground-600">{link ? <>The details are on the student's record: <Link to={link} className="font-semibold text-primary-700 underline">open it</Link>.</> : "No details screen for this request."}</p>;
  return <Section title={SUBJECT_LABEL[type] ?? "Record"}>{body}</Section>;
}
