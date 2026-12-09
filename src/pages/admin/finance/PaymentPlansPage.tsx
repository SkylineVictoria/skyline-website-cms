// PAYMENT-PLANS (owner, 2026-12-07, "SLIT Payment Intervention CRM Flowchart"): Finance › Payment plans. Plan library, assigning a plan
// to a student's Qualification (agreement signed through Signing), each instalment's stage (invoice, reminders, three warnings with a $50
// line on the same invoice, the RTO Manager's urgent review), holds / approved arrangements / fee waivers with a reason, the audit trail,
// the daily report of invoices issued (Excel) and the notice wording the student sees on the portal dashboard. No emails.
import { useCallback, useEffect, useMemo, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { Badge, Button, Field, Modal, PageHeader, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import { Drawer } from "@/pages/admin/components/rto/shared";
import { useToast } from "@/pages/admin/components/toastContext";
import { supabase } from "@/pages/admin/lib/supabase";
import CourseInstalments from "@/pages/admin/finance/CourseInstalments";
import { formatMoney } from "@/lib/signingApi";
import {
  AUDIT_LABEL, NOTICE_LABEL, PLAN_STATUS, SCHEDULE_LABEL, STAGE, downloadReport, planAdmin, sendForSigning, studentSignTemplates,
  type EnrolmentPick, type Instalment, type Plan, type PlanRow, type PlanSchedule, type PlanTemplate, type ReportRow, type SchedulePreview, type Wording,
} from "@/lib/paymentPlans";

type Tab = "plans" | "urgent" | "courses" | "library" | "report" | "wording";
const money = (cents: number) => formatMoney(cents, "AUD");
const day = (value: string | null | undefined) => (value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "—");
const when = (value: string | null | undefined) => (value ? new Date(value).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" }) : "—");
const errorText = (e: unknown, fallback: string) => (e instanceof Error ? (e.message === "Admins only" ? "Only administrators can manage payment plans." : e.message) : fallback);
const cents = (dollars: string) => Math.round(Number(dollars.replace(/[$,\s]/g, "")) * 100);
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" });
const TONE: Record<string, string> = {
  muted: "bg-background-200 text-foreground-700", primary: "bg-primary-100 text-primary-800", warn: "bg-amber-100 text-amber-900",
  danger: "bg-red-100 text-red-800", success: "bg-green-100 text-green-800",
};
function StageBadge({ stage }: { stage: Instalment["stage"] | null }) {
  if (!stage) return <span className="text-foreground-500">—</span>;
  const s = STAGE[stage];
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[s.tone]}`}>{s.label}</span>;
}

export default function PaymentPlansPage() {
  const [tab, setTab] = useState<Tab>("plans");
  const [open, setOpen] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [reload, setReload] = useState(0);
  const toast = useToast();
  const runNow = async () => {
    try {
      const r = await planAdmin<{ issued: number; reminders: number; moved: number; activated: number }>("run_now");
      toast.push(`Today's check done: ${r.activated} plan(s) started, ${r.issued} invoice(s) issued, ${r.reminders} reminder(s), ${r.moved} moved to the next stage.`, "success");
      setReload((n) => n + 1);
    } catch (e) { toast.push(errorText(e, "The check could not run."), "error"); }
  };
  const tabs: [Tab, string][] = [["plans", "Student plans"], ["urgent", "Urgent review"], ["courses", "Course instalments"], ["library", "Plan library"], ["report", "Daily report"], ["wording", "Notice wording"]];
  return <div className="space-y-5" data-testid="payment-plans">
    <PageHeader title="Payment plans"
      description="Plans assigned to students, each instalment's invoice, reminders and warnings (shown on the student's portal dashboard), holds, arrangements and waivers. Runs every morning; part payments are allocated to the oldest open invoice, an overpayment is credit for the next one."
      actions={<div className="flex flex-wrap gap-2">
        <Button variant="outline" icon="ri-refresh-line" onClick={() => void runNow()} data-testid="plans-run-now">Run today's check</Button>
        <Button icon="ri-add-line" onClick={() => setAssigning(true)} data-testid="plans-assign">Assign plan</Button>
      </div>} />
    <div className="flex flex-wrap gap-1 border-b border-background-300" role="tablist" aria-label="Payment plan sections">
      {tabs.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} data-testid={`plans-tab-${id}`}
        className={`-mb-px border-b-2 px-4 py-2.5 text-sm ${tab === id ? "border-primary-600 font-semibold text-primary-700" : "border-transparent text-foreground-700 hover:text-foreground-900"}`}>{label}</button>)}
    </div>
    {tab === "plans" ? <PlansList key={`p${reload}`} onOpen={setOpen} />
      : tab === "urgent" ? <PlansList key={`u${reload}`} onOpen={setOpen} stage="urgent_review" />
      : tab === "courses" ? <CourseInstalments onOpen={setOpen} />
      : tab === "library" ? <Library />
      : tab === "report" ? <DailyReport key={`r${reload}`} />
      : <WordingList />}
    <AssignPlan open={assigning} onClose={() => setAssigning(false)} onDone={(id) => { setAssigning(false); setReload((n) => n + 1); setOpen(id); }} />
    <PlanDrawer id={open} onClose={() => setOpen(null)} onChanged={() => setReload((n) => n + 1)} />
  </div>;
}

// ---------------------------------------------------------------- plans
function PlansList({ onOpen, stage }: { onOpen: (id: string) => void; stage?: "urgent_review" }) {
  const [rows, setRows] = useState<PlanRow[] | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState(""); const [q, setQ] = useState(""); const [status, setStatus] = useState("");
  useEffect(() => { const t = setTimeout(() => setQ(search.trim()), 300); return () => clearTimeout(t); }, [search]);
  useEffect(() => {
    let live = true;
    planAdmin<PlanRow[]>("plans", { q, status: stage ? "" : status, stage: stage ?? "" })
      .then((r) => { if (live) { setRows(r); setError(""); } }).catch((e) => { if (live) setError(errorText(e, "The plans could not be loaded.")); });
    return () => { live = false; };
  }, [q, status, stage]);
  return <div className="space-y-3">
    {stage ? <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">The final notice period ended and the invoice is still unpaid. Nothing is cancelled and nothing goes to PRISMS automatically: the RTO Manager opens the plan and records the decision.</p> : null}
    <div className="flex flex-wrap gap-3">
      <div className="w-full max-w-xs"><TextInput placeholder="Search student name or number" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search plans" /></div>
      {!stage ? <div className="w-56"><Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Plan status">
        <option value="">All plans</option>{Object.entries(PLAN_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </Select></div> : null}
    </div>
    {error ? <p role="alert" className="rounded border border-red-300 p-3 text-red-700">{error}</p> : null}
    {!rows && !error ? <LoadingState label="Loading payment plans…" /> : null}
    {rows ? <div className="overflow-x-auto rounded-lg border border-background-200 bg-background-50">
      <table className="w-full text-sm">
        <thead className="bg-background-100 text-left text-xs text-foreground-600"><tr>
          <th className="px-3 py-2">Student</th><th className="px-3 py-2">Course</th><th className="px-3 py-2">Plan</th><th className="px-3 py-2">Total</th>
          <th className="px-3 py-2">Overdue</th><th className="px-3 py-2">Stage</th><th className="px-3 py-2">Next date</th><th className="px-3 py-2">Plan status</th></tr></thead>
        <tbody>
          {rows.length === 0 ? <tr><td colSpan={8} className="px-3 py-6 text-center text-foreground-500">{stage ? "No plan is waiting for the RTO Manager." : "No payment plans yet. Use Assign plan."}</td></tr> : null}
          {rows.map((r) => <tr key={r.id} className="cursor-pointer border-t border-background-200 hover:bg-background-100" onClick={() => onOpen(r.id)}>
            <td className="px-3 py-2"><button type="button" className="text-left font-semibold text-primary-700 hover:underline" onClick={(e) => { e.stopPropagation(); onOpen(r.id); }}>{r.studentName}</button>
              <div className="text-xs text-foreground-500">{r.studentNumber ?? ""}</div></td>
            <td className="px-3 py-2">{r.courseCode ?? "—"}</td><td className="px-3 py-2">{r.planName}</td><td className="px-3 py-2">{money(r.totalCents)}</td>
            <td className={`px-3 py-2 ${r.overdueCents > 0 ? "font-semibold text-red-700" : ""}`}>{r.overdueCents > 0 ? money(r.overdueCents) : "—"}</td>
            <td className="px-3 py-2"><StageBadge stage={r.stage} />{r.onHold ? <span className="ml-1"><Badge tone="secondary">On hold</Badge></span> : null}</td>
            <td className="px-3 py-2">{day(r.nextDue)}</td><td className="px-3 py-2">{PLAN_STATUS[r.status]}</td>
          </tr>)}
        </tbody>
      </table>
    </div> : null}
  </div>;
}

// ---------------------------------------------------------------- one plan
function PlanDrawer({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: () => void }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState("");
  const [act, setAct] = useState<{ kind: "hold" | "decision" | "waive" | "release" | "cancel" | "agreement"; instalment?: Instalment; itemId?: string; label?: string } | null>(null);
  const load = useCallback(async () => {
    if (!id) return;
    try { setPlan(await planAdmin<Plan>("plan", { id })); setError(""); } catch (e) { setError(errorText(e, "The plan could not be loaded.")); }
  }, [id]);
  useEffect(() => { setPlan(null); void load(); }, [load]);
  const changed = (p?: Plan) => { if (p) setPlan(p); else void load(); onChanged(); setAct(null); };
  return <Drawer open={!!id} title={plan ? `${plan.studentName} · ${plan.planName}` : "Payment plan"} onClose={onClose} width="max-w-3xl">
    {error ? <p role="alert" className="rounded border border-red-300 p-3 text-red-700">{error}</p> : null}
    {!plan && !error ? <LoadingState label="Loading the plan…" /> : null}
    {plan ? <div className="space-y-5" data-testid="plan-detail">
      <div className="grid gap-3 rounded-lg border border-background-200 p-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
        <div><div className="text-xs text-foreground-500">Student</div><div className="font-semibold">{plan.studentName} {plan.studentNumber ? `· ${plan.studentNumber}` : ""}</div></div>
        <div><div className="text-xs text-foreground-500">Course</div><div className="font-semibold">{[plan.courseCode, plan.courseTitle].filter(Boolean).join(" ") || "—"}</div></div>
        <div><div className="text-xs text-foreground-500">Commencement</div><div className="font-semibold">{day(plan.commencementDate)}</div></div>
        <div><div className="text-xs text-foreground-500">Plan total</div><div className="font-semibold">{money(plan.totalCents)}</div></div>
        <div><div className="text-xs text-foreground-500">Status</div><div className="font-semibold">{PLAN_STATUS[plan.status]}</div></div>
        <div><div className="text-xs text-foreground-500">Agreement</div><div className="font-semibold">
          {plan.signedAt ? `Signed ${when(plan.signedAt)}` : plan.signingRequestId ? `Sent (${plan.signingStatus ?? "waiting"})` : plan.status === "awaiting_signature" ? "Not sent yet" : "Not needed"}</div></div>
      </div>
      {plan.status === "awaiting_signature" ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        <span>Invoices start once the student signs the payment plan agreement (Signing). The morning check picks up the signature.</span>
        {!plan.signingRequestId ? <Button size="sm" onClick={() => setAct({ kind: "agreement" })}>Send agreement to sign</Button> : null}
      </div> : null}

      {plan.instalments.map((i) => <InstalmentCard key={i.id} plan={plan} i={i} count={plan.instalments.length}
        onHold={() => setAct({ kind: "hold", instalment: i })} onRelease={() => setAct({ kind: "release", instalment: i })}
        onDecision={() => setAct({ kind: "decision", instalment: i })} onWaive={(itemId, label) => setAct({ kind: "waive", instalment: i, itemId, label })} />)}

      <section>
        <h3 className="mb-2 text-sm font-semibold">Audit trail</h3>
        <ul className="space-y-2 text-sm">
          {plan.audit.map((a, n) => <li key={n} className="rounded border border-background-200 px-3 py-2">
            <div className="font-medium">{AUDIT_LABEL[a.action] ?? a.action.replace(/_/g, " ")}</div>
            {a.reason ? <div className="text-foreground-700">{a.reason}</div> : null}
            <div className="text-xs text-foreground-500">{when(a.at)} · {a.by}</div>
          </li>)}
        </ul>
      </section>
      {plan.status === "active" || plan.status === "awaiting_signature"
        ? <div className="border-t border-background-200 pt-4"><Button variant="outline" icon="ri-close-circle-line" onClick={() => setAct({ kind: "cancel" })}>Cancel this plan</Button></div> : null}
      <ActionDialog plan={plan} act={act} onClose={() => setAct(null)} onDone={changed} />
    </div> : null}
  </Drawer>;
}

function InstalmentCard({ plan, i, count, onHold, onRelease, onDecision, onWaive }: { plan: Plan; i: Instalment; count: number; onHold: () => void; onRelease: () => void;
  onDecision: () => void; onWaive: (itemId: string, label: string) => void }) {
  const open = ["issued", "warning_1", "warning_2", "final", "urgent_review"].includes(i.stage);
  const warned = ["warning_1", "warning_2", "final", "urgent_review"].includes(i.stage);
  const held = i.holdUntil && i.holdUntil >= today();
  return <section className="rounded-lg border border-background-200 p-4" data-testid={`instalment-${i.seq}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-base font-semibold">Instalment {i.seq} of {count}{i.invoice?.number ? ` · ${i.invoice.number}` : ""} · {money(i.amountCents)}</h3>
      <StageBadge stage={i.stage} />
    </div>
    <p className="mt-1 text-sm text-foreground-600">Issue {day(i.issueDate)} · due {day(i.dueDate)}{i.stageDueDate && i.stageDueDate !== i.dueDate && open ? ` · pay by ${day(i.stageDueDate)}` : ""}</p>
    {held ? <p className="mt-2 rounded bg-secondary-100 px-3 py-2 text-sm">{i.holdKind === "arrangement" ? "Approved payment arrangement" : "On hold"} until {day(i.holdUntil)}: {i.holdReason}
      {i.arrangementRequestId ? " · sent to the student to sign" : ""}</p> : null}
    {i.decision ? <p className="mt-2 rounded bg-background-100 px-3 py-2 text-sm">RTO Manager decision ({when(i.decisionAt)}): {AUDIT_LABEL[`decision_${i.decision}`]?.replace("Decision: ", "") ?? i.decision}. {i.decisionReason}</p> : null}
    {i.invoice ? <div className="mt-3 overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-foreground-500"><tr><th className="py-1 pr-3">Line</th><th className="py-1 pr-3">Added</th><th className="py-1 pr-3">Amount</th><th className="py-1" /></tr></thead>
        <tbody>
          {i.invoice.items.map((it) => <tr key={it.id} className="border-t border-background-200">
            <td className={`py-1.5 pr-3 ${it.waived ? "text-foreground-500 line-through" : ""}`}>{it.description}</td>
            <td className="py-1.5 pr-3">{day(it.addedOn)}</td>
            <td className={`py-1.5 pr-3 ${it.waived ? "text-foreground-500 line-through" : ""}`}>{money(it.totalCents)}</td>
            <td className="py-1.5 text-right">{it.waived ? <span className="text-xs text-foreground-600" title={it.waiveReason ?? ""}>Waived</span>
              : it.feeType === "late_fee" && open ? <Button size="sm" variant="ghost" onClick={() => onWaive(it.id, `${it.description} (${money(it.totalCents)})`)}>Waive</Button> : null}</td>
          </tr>)}
          <tr className="border-t border-background-300 font-semibold"><td className="py-1.5 pr-3">Owing</td><td /><td className={`py-1.5 pr-3 ${i.invoice.balanceCents > 0 ? "text-red-700" : ""}`}>{money(i.invoice.balanceCents)}</td>
            <td className="py-1.5 text-right text-xs font-normal text-foreground-600">Paid {money(i.invoice.paidCents)}</td></tr>
        </tbody>
      </table>
    </div> : null}
    {i.notices.length ? <div className="mt-3 text-sm"><div className="text-xs font-semibold text-foreground-600">Portal notices</div>
      <ul className="mt-1 space-y-0.5">{i.notices.map((n) => <li key={n.kind}>{NOTICE_LABEL[n.kind]} · {when(n.createdAt)} · {n.readAt ? `read ${when(n.readAt)}` : "not read yet"}</li>)}</ul></div> : null}
    {open && plan.status === "active" ? <div className="mt-3 flex flex-wrap gap-2">
      {warned || i.stage === "issued" ? <Button size="sm" variant="outline" icon="ri-pause-circle-line" onClick={onHold}>Hold or arrangement</Button> : null}
      {held ? <Button size="sm" variant="ghost" onClick={onRelease}>Release hold</Button> : null}
      {i.stage === "urgent_review" ? <Button size="sm" icon="ri-scales-3-line" onClick={onDecision}>Record decision</Button> : null}
    </div> : null}
  </section>;
}

function ActionDialog({ plan, act, onClose, onDone }: { plan: Plan; act: { kind: string; instalment?: Instalment; itemId?: string; label?: string } | null; onClose: () => void; onDone: (p?: Plan) => void }) {
  const [reason, setReason] = useState(""); const [until, setUntil] = useState(""); const [kind, setKind] = useState<"hold" | "arrangement">("hold");
  const [decision, setDecision] = useState("more_time"); const [signTemplate, setSignTemplate] = useState("");
  const [templates, setTemplates] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  useEffect(() => {
    setReason(""); setUntil(""); setKind("hold"); setDecision("more_time"); setSignTemplate(""); setError("");
    if (act?.kind === "hold" || act?.kind === "agreement") studentSignTemplates().then(setTemplates).catch(() => setTemplates([]));
  }, [act]);
  if (!act) return null;
  const title = { hold: "Hold or approved arrangement", decision: "RTO Manager decision", waive: "Waive late fee", release: "Release hold", cancel: "Cancel the plan",
    agreement: "Send the payment plan agreement" }[act.kind] ?? "";
  const save = async () => {
    setBusy(true); setError("");
    try {
      let p: Plan | undefined;
      if (act.kind === "hold") {
        p = await planAdmin<Plan>("hold", { instalmentId: act.instalment!.id, kind, until, reason });
        if (kind === "arrangement" && signTemplate) await sendForSigning(plan, signTemplate, { instalmentId: act.instalment!.id });
      } else if (act.kind === "release") p = await planAdmin<Plan>("release_hold", { instalmentId: act.instalment!.id, reason });
      else if (act.kind === "decision") p = await planAdmin<Plan>("decision", { instalmentId: act.instalment!.id, decision, reason, until });
      else if (act.kind === "waive") p = await planAdmin<Plan>("waive", { itemId: act.itemId, reason });
      else if (act.kind === "cancel") p = await planAdmin<Plan>("cancel", { planId: plan.id, reason });
      else if (act.kind === "agreement") { if (!signTemplate) throw new Error("Choose the agreement template."); await sendForSigning(plan, signTemplate, { planId: plan.id }); }
      onDone(act.kind === "hold" && kind === "arrangement" && signTemplate ? undefined : p);
    } catch (e) { setError(errorText(e, "This could not be saved.")); } finally { setBusy(false); }
  };
  return <Modal open title={title} onClose={onClose} footer={<div className="flex justify-end gap-2">
    <Button variant="outline" onClick={onClose}>Close</Button><Button disabled={busy} onClick={() => void save()} data-testid="plan-action-save">{busy ? "Saving…" : "Save"}</Button></div>}>
    <div className="space-y-4">
      {act.kind === "hold" ? <>
        <fieldset className="space-y-2"><legend className="mb-1 text-sm font-medium">Action</legend>
          <label className="flex items-center gap-2 text-sm"><input type="radio" checked={kind === "hold"} onChange={() => setKind("hold")} /> Hold until a date</label>
          <label className="flex items-center gap-2 text-sm"><input type="radio" checked={kind === "arrangement"} onChange={() => setKind("arrangement")} /> Approved payment arrangement (pay in full by the date)</label>
        </fieldset>
        <Field label={kind === "hold" ? "Hold until" : "Pay in full by"} required hint="No warning is sent and no fee is added until this date has passed."><TextInput type="date" min={today()} value={until} onChange={(e) => setUntil(e.target.value)} /></Field>
        {kind === "arrangement" ? <Field label="Send the arrangement to the student to sign (optional)" hint="A Signing template with the student as its only signer.">
          <Select value={signTemplate} onChange={(e) => setSignTemplate(e.target.value)}><option value="">Do not send</option>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field> : null}
      </> : null}
      {act.kind === "decision" ? <>
        <fieldset className="space-y-2"><legend className="mb-1 text-sm font-medium">Decision</legend>
          <label className="flex items-center gap-2 text-sm"><input type="radio" checked={decision === "more_time"} onChange={() => setDecision("more_time")} /> Allow more time (a new pay-by date)</label>
          <label className="flex items-center gap-2 text-sm"><input type="radio" checked={decision === "start_cancellation"} onChange={() => setDecision("start_cancellation")} /> Start the cancellation process by hand (fees policy steps, PRISMS by staff)</label>
          <label className="flex items-center gap-2 text-sm"><input type="radio" checked={decision === "paid_elsewhere"} onChange={() => setDecision("paid_elsewhere")} /> Settled another way (close this instalment)</label>
        </fieldset>
        {decision === "more_time" ? <Field label="New pay-by date" required><TextInput type="date" min={today()} value={until} onChange={(e) => setUntil(e.target.value)} /></Field> : null}
        {decision === "start_cancellation" ? <p className="rounded bg-amber-50 p-3 text-sm text-amber-950">The system does not cancel the enrolment or report to PRISMS. Change the Qualification's status and report in PRISMS as the fees policy says; this records the decision.</p> : null}
      </> : null}
      {act.kind === "waive" ? <p className="text-sm">Waive <strong>{act.label}</strong>. The line stays on the invoice marked as waived and is not owed.</p> : null}
      {act.kind === "cancel" ? <p className="text-sm">Instalments not yet invoiced are closed. Invoices already issued stay owing.</p> : null}
      {act.kind === "agreement" ? <Field label="Agreement template" required hint="A Signing template with the student as its only signer; the student signs it in Signing.">
        <Select value={signTemplate} onChange={(e) => setSignTemplate(e.target.value)}><option value="">Choose…</option>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field> : null}
      {act.kind !== "agreement" ? <Field label="Reason" required hint="Kept in the audit trail."><TextArea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field> : null}
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}

// ---------------------------------------------------------------- assign
function AssignPlan({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (planId: string) => void }) {
  const [search, setSearch] = useState(""); const [found, setFound] = useState<EnrolmentPick[]>([]); const [pick, setPick] = useState<EnrolmentPick | null>(null);
  const [templates, setTemplates] = useState<PlanTemplate[]>([]); const [templateId, setTemplateId] = useState("");
  const [total, setTotal] = useState(""); const [start, setStart] = useState(""); const [preview, setPreview] = useState<SchedulePreview[]>([]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    setSearch(""); setFound([]); setPick(null); setTemplateId(""); setTotal(""); setStart(""); setPreview([]); setError("");
    planAdmin<PlanTemplate[]>("templates").then((t) => setTemplates(t.filter((x) => x.active))).catch((e) => setError(errorText(e, "The plan library could not be loaded.")));
  }, [open]);
  useEffect(() => {
    if (!open || search.trim().length < 2) { setFound([]); return; }
    const t = setTimeout(() => { planAdmin<EnrolmentPick[]>("enrolments", { q: search.trim() }).then(setFound).catch(() => setFound([])); }, 300);
    return () => clearTimeout(t);
  }, [search, open]);
  const offered = useMemo(() => templates.filter((t) => !pick?.courseId || t.courseIds.length === 0 || t.courseIds.includes(pick.courseId)), [templates, pick]);
  useEffect(() => {
    const c = cents(total);
    if (!templateId || !start || !(c >= 50)) { setPreview([]); return; }
    const t = setTimeout(() => { planAdmin<SchedulePreview[]>("preview", { templateId, totalCents: c, commencementDate: start }).then(setPreview).catch(() => setPreview([])); }, 250);
    return () => clearTimeout(t);
  }, [templateId, start, total]);
  const assign = async () => {
    setBusy(true); setError("");
    try {
      if (!pick) throw new Error("Choose the student's Qualification.");
      const r = await planAdmin<{ id: string; agreementTemplateId: string | null; plan: Plan }>("assign", { enrolmentId: pick.enrolmentId, templateId, totalCents: cents(total), commencementDate: start });
      if (r.agreementTemplateId) {
        try { await sendForSigning(r.plan, r.agreementTemplateId, { planId: r.id }); }
        catch (e) { setError(`The plan is saved, but the agreement was not sent: ${errorText(e, "Signing failed")}. Send it from the plan.`); onDone(r.id); return; }
      }
      onDone(r.id);
    } catch (e) { setError(errorText(e, "The plan could not be assigned.")); } finally { setBusy(false); }
  };
  const chosen = templates.find((t) => t.id === templateId);
  return <Modal open={open} title="Assign a payment plan" onClose={onClose} width="max-w-2xl" footer={<div className="flex justify-end gap-2">
    <Button variant="outline" onClick={onClose}>Cancel</Button>
    <Button disabled={busy || !pick || !templateId || !start || !(cents(total) >= 50)} onClick={() => void assign()} data-testid="plans-assign-save">
      {busy ? "Saving…" : chosen?.agreementTemplateId ? "Assign and send agreement to sign" : "Assign plan"}</Button></div>}>
    <div className="space-y-4">
      {!pick ? <Field label="Student" required hint="Name, student number or email.">
        <TextInput autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" data-testid="plans-assign-search" />
        {found.length ? <ul className="mt-2 max-h-56 overflow-y-auto rounded border border-background-200">{found.map((f) => <li key={f.enrolmentId}>
          <button type="button" disabled={f.hasPlan} onClick={() => { setPick(f); setStart(f.commencementDate ?? ""); }}
            className="w-full px-3 py-2 text-left text-sm hover:bg-background-100 disabled:opacity-50">
            <span className="font-semibold">{f.studentName}</span> {f.studentNumber ? `· ${f.studentNumber}` : ""} · {f.courseCode ?? "—"} · {f.status}{f.hasPlan ? " · has a plan" : ""}</button></li>)}</ul> : null}
      </Field> : <div className="flex items-center justify-between gap-2 rounded border border-background-200 px-3 py-2 text-sm">
        <span><strong>{pick.studentName}</strong> {pick.studentNumber ? `· ${pick.studentNumber}` : ""} · {[pick.courseCode, pick.courseTitle].filter(Boolean).join(" ")}</span>
        <Button size="sm" variant="ghost" onClick={() => setPick(null)}>Change</Button></div>}
      <Field label="Plan" required><Select value={templateId} onChange={(e) => setTemplateId(e.target.value)} data-testid="plans-assign-template">
        <option value="">Choose from the plan library…</option>{offered.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Plan total (AUD)" required hint="Split into equal instalments."><TextInput inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} placeholder="10000.00" /></Field>
        <Field label="Commencement date" required hint="From the Qualification; change it if it is not right."><TextInput type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
      </div>
      {preview.length ? <div className="rounded bg-primary-50 p-3 text-sm">
        <div className="mb-1 font-semibold">Schedule</div>
        <ul className="space-y-0.5">{preview.map((p) => <li key={p.seq}>Instalment {p.seq}: {money(p.amountCents)} · issued {day(p.issueDate)} · due {day(p.dueDate)}</li>)}</ul>
        <p className="mt-1 text-xs text-foreground-600">The first invoice is issued 15 days before commencement (at once when it is closer) and is due on the first day of study.</p>
      </div> : null}
      {chosen?.agreementTemplateId ? <p className="text-sm text-foreground-700">The agreement “{chosen.agreementTemplateName}” goes to the student to sign. Invoices start once it is signed.</p>
        : chosen ? <p className="text-sm text-foreground-700">This plan has no agreement template: it starts at once.</p> : null}
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}

// ---------------------------------------------------------------- library
function Library() {
  const [rows, setRows] = useState<PlanTemplate[] | null>(null); const [error, setError] = useState(""); const [edit, setEdit] = useState<PlanTemplate | "new" | null>(null);
  const load = useCallback(() => { planAdmin<PlanTemplate[]>("templates").then((r) => { setRows(r); setError(""); }).catch((e) => setError(errorText(e, "The plan library could not be loaded."))); }, []);
  useEffect(() => { load(); }, [load]);
  const scheduleText = (t: PlanTemplate) => t.schedule === "custom" ? `${t.instalments} course instalment${t.instalments === 1 ? "" : "s"} (custom steps)` : t.schedule === "upfront" ? "Upfront in full" : `${t.instalments} instalments, every ${t.intervalCount} ${t.schedule === "weeks" ? "week(s)" : "month(s)"}`;
  return <div className="space-y-3">
    <div className="flex justify-end"><Button icon="ri-add-line" onClick={() => setEdit("new")} data-testid="plans-library-new">New plan</Button></div>
    {error ? <p role="alert" className="rounded border border-red-300 p-3 text-red-700">{error}</p> : null}
    {!rows && !error ? <LoadingState label="Loading the plan library…" /> : null}
    {rows ? <div className="overflow-x-auto rounded-lg border border-background-200 bg-background-50"><table className="w-full text-sm">
      <thead className="bg-background-100 text-left text-xs text-foreground-600"><tr><th className="px-3 py-2">Plan</th><th className="px-3 py-2">Schedule</th><th className="px-3 py-2">Courses</th>
        <th className="px-3 py-2">Agreement</th><th className="px-3 py-2">Students</th><th className="px-3 py-2" /></tr></thead>
      <tbody>
        {rows.length === 0 ? <tr><td colSpan={6} className="px-3 py-6 text-center text-foreground-500">No plans yet. Add the plans SLIT offers (upfront, quarterly, per term, monthly).</td></tr> : null}
        {rows.map((t) => <tr key={t.id} className="border-t border-background-200">
          <td className="px-3 py-2 font-semibold">{t.name}{!t.active ? <span className="ml-2"><Badge>Archived</Badge></span> : null}</td><td className="px-3 py-2">{scheduleText(t)}</td>
          <td className="px-3 py-2">{t.courseIds.length ? `${t.courseIds.length} course(s)` : "All courses"}</td><td className="px-3 py-2">{t.agreementTemplateName ?? "None"}</td>
          <td className="px-3 py-2">{t.students}</td><td className="px-3 py-2 text-right">{t.schedule === "custom" ? <span className="text-xs text-foreground-500">Edit in Course instalments</span> : <Button size="sm" variant="ghost" onClick={() => setEdit(t)}>Edit</Button>}</td></tr>)}
      </tbody></table></div> : null}
    <TemplateEditor value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />
  </div>;
}

function TemplateEditor({ value, onClose, onSaved }: { value: PlanTemplate | "new" | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(""); const [schedule, setSchedule] = useState<PlanSchedule>("months"); const [instalments, setInstalments] = useState("4");
  const [intervalCount, setIntervalCount] = useState("3"); const [agreement, setAgreement] = useState(""); const [notes, setNotes] = useState(""); const [active, setActive] = useState(true);
  const [courseIds, setCourseIds] = useState<string[]>([]); const [courses, setCourses] = useState<{ id: string; code: string | null; name: string | null }[]>([]);
  const [signTemplates, setSignTemplates] = useState<{ id: string; name: string }[]>([]); const [courseQ, setCourseQ] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  useEffect(() => {
    if (!value) return;
    const t = value === "new" ? null : value;
    setName(t?.name ?? ""); setSchedule(t?.schedule ?? "months"); setInstalments(String(t?.instalments ?? 4)); setIntervalCount(String(t?.intervalCount ?? 3));
    setAgreement(t?.agreementTemplateId ?? ""); setNotes(t?.notes ?? ""); setActive(t?.active ?? true); setCourseIds(t?.courseIds ?? []); setError(""); setCourseQ("");
    studentSignTemplates().then(setSignTemplates).catch(() => setSignTemplates([]));
    supabase.from("cms_courses").select("id, code, name").order("code").then(({ data }) => setCourses((data ?? []) as { id: string; code: string | null; name: string | null }[]));
  }, [value]);
  if (!value) return null;
  const save = async () => {
    setBusy(true); setError("");
    try {
      await planAdmin("template_save", { id: value === "new" ? null : value.id, name, schedule, instalments: Number(instalments), intervalCount: Number(intervalCount),
        agreementTemplateId: agreement || null, notes, active, courseIds });
      onSaved();
    } catch (e) { setError(errorText(e, "The plan could not be saved.")); } finally { setBusy(false); }
  };
  const shown = courses.filter((c) => !courseQ.trim() || `${c.code ?? ""} ${c.name ?? ""}`.toLowerCase().includes(courseQ.trim().toLowerCase()));
  return <Modal open title={value === "new" ? "New plan" : `Edit ${value.name}`} onClose={onClose} width="max-w-2xl" footer={<div className="flex justify-end gap-2">
    <Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={() => void save()} data-testid="plans-template-save">{busy ? "Saving…" : "Save plan"}</Button></div>}>
    <div className="space-y-4">
      <Field label="Plan name" required><TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="4 × quarterly" /></Field>
      <Field label="Schedule" required><Select value={schedule} onChange={(e) => setSchedule(e.target.value as PlanSchedule)}>
        {Object.entries(SCHEDULE_LABEL).filter(([k]) => k !== "custom").map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
      {schedule !== "upfront" ? <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Number of instalments" required><TextInput type="number" min={1} max={60} value={instalments} onChange={(e) => setInstalments(e.target.value)} /></Field>
        <Field label={schedule === "weeks" ? "Every how many weeks" : "Every how many months"} required hint="Counted from the commencement date (instalment 1 is due on it)."><TextInput type="number" min={1} max={52} value={intervalCount} onChange={(e) => setIntervalCount(e.target.value)} /></Field>
      </div> : null}
      <Field label="Payment plan agreement (Signing template)" hint="Sent to the student to sign when the plan is assigned; invoices start once it is signed. Leave empty for no agreement.">
        <Select value={agreement} onChange={(e) => setAgreement(e.target.value)}><option value="">No agreement</option>{signTemplates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
      <Field label="Courses" hint="None ticked = offered for every course.">
        <TextInput value={courseQ} onChange={(e) => setCourseQ(e.target.value)} placeholder="Filter courses" />
        <div className="mt-2 max-h-48 space-y-1 overflow-y-auto rounded border border-background-200 p-2">
          {shown.map((c) => <label key={c.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={courseIds.includes(c.id)}
            onChange={(e) => setCourseIds((ids) => e.target.checked ? [...ids, c.id] : ids.filter((x) => x !== c.id))} />{c.code} {c.name}</label>)}
        </div>
      </Field>
      <Field label="Notes"><TextArea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Offered (untick to archive)</label>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}

// ---------------------------------------------------------------- report and wording
function DailyReport() {
  const [date, setDate] = useState(today()); const [rows, setRows] = useState<ReportRow[] | null>(null); const [error, setError] = useState("");
  useEffect(() => {
    let live = true; setRows(null);
    planAdmin<ReportRow[]>("report", { date }).then((r) => { if (live) { setRows(r); setError(""); } }).catch((e) => { if (live) setError(errorText(e, "The report could not be loaded.")); });
    return () => { live = false; };
  }, [date]);
  return <div className="space-y-3">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="w-48"><Field label="Day"><TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field></div>
      <Button variant="outline" icon="ri-file-excel-2-line" disabled={!rows?.length} onClick={() => void downloadReport(date, rows ?? [])} data-testid="plans-report-xlsx">Download .xlsx</Button>
    </div>
    <p className="text-sm text-foreground-600">Invoices issued that day and invoices that gained a late fee line that day (Student Support; also on the CMS dashboard).</p>
    {error ? <p role="alert" className="rounded border border-red-300 p-3 text-red-700">{error}</p> : null}
    {!rows && !error ? <LoadingState label="Loading the report…" /> : null}
    {rows ? <ReportTable rows={rows} /> : null}
  </div>;
}

export function ReportTable({ rows }: { rows: ReportRow[] }) {
  return <div className="overflow-x-auto rounded-lg border border-background-200 bg-background-50"><table className="w-full text-sm">
    <thead className="bg-background-100 text-left text-xs text-foreground-600"><tr>{["Student ID", "Name", "Course", "Invoice no", "Type", "Issue date", "Due date", "Owing", "Stage"].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead>
    <tbody>
      {rows.length === 0 ? <tr><td colSpan={9} className="px-3 py-6 text-center text-foreground-500">No invoices issued or changed that day.</td></tr> : null}
      {rows.map((r, n) => <tr key={n} className="border-t border-background-200"><td className="px-3 py-2">{r.studentNumber ?? ""}</td><td className="px-3 py-2">{r.studentName}</td>
        <td className="px-3 py-2">{r.courseCode ?? ""}</td><td className="px-3 py-2">{r.invoiceNumber}</td><td className="px-3 py-2">{r.type}</td><td className="px-3 py-2">{day(r.issueDate)}</td>
        <td className="px-3 py-2">{day(r.dueDate)}</td><td className="px-3 py-2">{money(r.amountCents)}</td><td className="px-3 py-2"><StageBadge stage={r.stage} /></td></tr>)}
    </tbody></table></div>;
}

function WordingList() {
  const [rows, setRows] = useState<Wording[] | null>(null); const [error, setError] = useState("");
  useEffect(() => { planAdmin<Wording[]>("wording").then(setRows).catch((e) => setError(errorText(e, "The wording could not be loaded."))); }, []);
  return <div className="max-w-3xl space-y-3">
    <p className="text-sm text-foreground-600">What the student sees on the portal dashboard. Words in [brackets] are filled in for each student. Check it against the Fees and Refund Policy; the late fee and the days are Business Rules (Finance &amp; Payments).</p>
    {error ? <p role="alert" className="rounded border border-red-300 p-3 text-red-700">{error}</p> : null}
    {rows?.map((w) => <section key={w.kind} className="rounded-lg border border-background-200 p-4">
      <div className="text-xs font-semibold uppercase text-foreground-500">{NOTICE_LABEL[w.kind]}</div>
      <h3 className="mt-1 font-semibold">{w.title}</h3><p className="mt-1 text-sm leading-relaxed">{w.body}</p></section>)}
  </div>;
}
