// PAYMENT-CHARTS chart 05C (owner 2026-12-09): enrolment changes. A withdrawal, visa refusal / cancellation, cancellation, transfer,
// deferment, suspension, early completion, fee-impacting RPL / credit transfer or provider default opens a financial assessment (from the
// Qualification's status, or by staff); the Qualification's invoices, reminders, late fees and escalation pause until it is closed. The RTO
// Manager (or CEO) assesses, decides where it goes next (variation, credit note, refund, bad debt, conditional fee or none) and records the
// clearance. Nothing is cancelled or moved automatically.
// rule-policy: technical payment-charts-ui 2026-12-09 owner (PAYMENT-CHARTS): the enrolment change screen; every rule is checked by finance_assessment_admin.
import { useDataChanged, useKept } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import Drawer from "@/components/ui/Drawer";
import { Button, Field, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import { centsToDollars, financeRpc } from "@/lib/financeAdmin";
import { day, errorText, statusOf, todayIso, useLoad, useOpenItem, when, whyNot, type RoleState, type Tone } from "./model";
import { Details, Empty, ErrorBox, Pill, QualificationPicker, Section, StudentLink, Table, rowClass, type PickedQualification } from "./shared";

interface Assessment { id: string; enrolmentId: string; studentId: string; studentName: string; studentNumber: string | null; courseCode: string | null; event: string; eventLabel: string;
  eventOn: string; source: string; note: string | null; status: string; targetOn: string; decisionTargetOn: string | null; late: boolean; findings: string | null; decision: string | null;
  routes: string[]; clearance: string; openedBy: string | null; openedAt: string; assessedBy: string | null; assessedAt: string | null; decidedBy: string | null; decidedRole: string | null;
  decidedAt: string | null; closedBy: string | null; closedAt: string | null; creditCents: number; overdueCents: number; balanceCents: number }

const EVENTS: Record<string, string> = { withdrawal: "Withdrawal", visa_refusal: "Visa refusal", visa_cancellation: "Visa cancellation", cancellation: "Cancellation", transfer: "Transfer",
  deferment: "Deferment", suspension: "Suspension", early_completion: "Early completion", rpl_ct: "Fee-impacting RPL / credit transfer", provider_default: "Provider default" };
const ROUTES: Record<string, string> = { variation: "Plan variation", credit_note: "Credit note", refund: "Refund", bad_debt: "Bad debt", conditional_fee: "Conditional fee", none: "None" };
const CLEARANCE: Record<string, string> = { pending: "Pending", cleared: "Cleared", cleared_with_balance: "Cleared with a balance", not_cleared: "Not cleared" };
const A_STATUS: Record<string, { label: string; tone: Tone }> = { open: { label: "To assess", tone: "warn" }, assessed: { label: "To decide", tone: "warn" },
  decided: { label: "Decided · to clear", tone: "primary" }, closed: { label: "Closed", tone: "muted" } };
const fa = <T,>(action: string, data: Record<string, unknown> = {}) => financeRpc<T>("finance_assessment_admin", action, data);

export default function AssessmentsView({ roles }: { roles: RoleState }) {
  const [open, setOpen] = useOpenItem();
  const [all, setAll] = useState(false);
  const list = useLoad(() => fa<Assessment[]>("list", { all }), [all]);
  const openWhy = whyNot(roles, roles.admin || roles.rto || roles.ceo, "Admin, RTO Manager or CEO");
  return <div className="space-y-4" data-testid="finance-assessments">
    <p className="text-sm text-foreground-600">An enrolment change opens a financial assessment and pauses the Qualification's new invoices, reminders, late fees and escalation (what is owed stays owed) until it is closed. The RTO Manager assesses it, decides where it goes next and records the clearance; nothing is cancelled automatically.</p>
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-background-300 bg-background-50 p-3">
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Include every closed assessment (otherwise the last 90 days)</label>
      <span className="flex-1" />
      <Button variant="outline" disabled={list.busy} onClick={() => void list.reload()}>Refresh</Button>
      <Button icon="ri-add-line" disabled={Boolean(openWhy)} title={openWhy ?? undefined} onClick={() => setOpen("new")}>Open an assessment</Button>
    </div>
    <ErrorBox text={list.error} />
    {!list.data ? (list.error ? null : <LoadingState variant="table" columns={6} label="Loading enrolment changes" />) : !list.data.length ? <Empty text="No enrolment changes to assess." />
      : <Table testId="assessments-table" head={["Event", "Date", "Student", "Course", "Status", "Target", "Clearance"]}>
        {list.data.map((a) => { const s = statusOf(A_STATUS, a.status); return <tr key={a.id} className={rowClass} onClick={() => setOpen(a.id)}>
          <td className="px-3 py-2">{a.eventLabel}</td><td className="px-3 whitespace-nowrap">{day(a.eventOn)}</td>
          <td className="px-3"><StudentLink id={a.studentId} name={a.studentName} number={a.studentNumber} /></td><td className="px-3">{a.courseCode ?? "—"}</td>
          <td className="px-3"><Pill label={s.label} tone={s.tone} />{a.late ? <span className="ml-1 text-xs font-semibold text-red-700">late</span> : null}</td>
          <td className="px-3 whitespace-nowrap">{day(a.status === "assessed" ? a.decisionTargetOn : a.targetOn)}</td><td className="px-3">{CLEARANCE[a.clearance] ?? a.clearance}</td></tr>; })}
      </Table>}
    {open ? <Drawer title={open === "new" ? "Open a financial assessment" : "Financial assessment"} width="narrow" onClose={() => setOpen(null)} testId="assessment-drawer">
      {open === "new" ? <OpenAssessment roles={roles} onDone={(id) => { void list.reload(); setOpen(id); }} /> : <AssessmentPanel id={open} roles={roles} onChanged={() => void list.reload()} />}
    </Drawer> : null}
  </div>;
}

function OpenAssessment({ roles, onDone }: { roles: RoleState; onDone: (id: string) => void }) {
  const [q, setQ] = useState<PickedQualification | null>(null); const [event, setEvent] = useState(""); const [on, setOn] = useState(todayIso()); const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const why = whyNot(roles, roles.admin || roles.rto || roles.ceo, "Admin, RTO Manager or CEO");
  const run = async () => {
    setBusy(true); setError("");
    try { const a = await fa<Assessment>("open", { enrolmentId: q?.enrolmentId, event, eventOn: on, note }); onDone(a.id); }
    catch (e) { setError(errorText(e, "The assessment could not be opened.")); } finally { setBusy(false); }
  };
  return <div className="space-y-3 py-4">
    <QualificationPicker onPick={setQ} />
    <Field label="Event" required><Select value={event} onChange={(e) => setEvent(e.target.value)}><option value="">Choose the event</option>{Object.entries(EVENTS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
    <Field label="Event date"><TextInput type="date" value={on} onChange={(e) => setOn(e.target.value)} /></Field>
    <Field label="Note"><TextArea rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    <ErrorBox text={error} />
    <Button disabled={busy || Boolean(why) || !q || !event} title={why ?? undefined} onClick={() => void run()}>{busy ? "Opening…" : "Open the assessment"}</Button>
  </div>;
}

export function AssessmentPanel({ id, roles, onChanged }: { id: string; roles: RoleState; onChanged: () => void }) {
  const [a, setA] = useState<Assessment | null>(null); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const [findings, setFindings] = useState(""); const [decision, setDecision] = useState(""); const [routes, setRoutes] = useState<string[]>([]); const [clearance, setClearance] = useState("");
  const fillFindings = useKept(setFindings), fillDecision = useKept(setDecision), fillRoutes = useKept(setRoutes);
  const load = useCallback(async (live = false) => {
    try { const x = (await fa<Assessment[]>("list", { all: true })).find((y) => y.id === id); if (!x) { setError("Assessment not found."); return; }
      setA(x); fillFindings(x.findings ?? "", live); fillDecision(x.decision ?? "", live); fillRoutes(x.routes ?? [], live); }
    catch (e) { setError(errorText(e, "The assessment could not be loaded.")); }
  }, [id, fillFindings, fillDecision, fillRoutes]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(() => load(true)); // LIVE-DATA: reload when data changes; what is typed and not saved stays
  if (!a) return <div className="py-4">{error ? <ErrorBox text={error} /> : <LoadingState label="Loading the assessment" />}</div>;
  const why = whyNot(roles, roles.rto || roles.ceo, "RTO Manager or CEO");
  const run = async (action: string, data: Record<string, unknown>) => {
    setBusy(true); setError("");
    try { setA(await fa<Assessment>(action, { id: a.id, ...data })); onChanged(); } catch (e) { setError(errorText(e, "That did not work.")); } finally { setBusy(false); }
  };
  const s = statusOf(A_STATUS, a.status);
  return <div className="space-y-4 py-4" data-testid="assessment-panel">
    <div className="flex items-center gap-2"><h2 className="text-base font-semibold">{a.eventLabel}</h2><Pill label={s.label} tone={s.tone} />{a.late ? <span className="text-xs font-semibold text-red-700">Late</span> : null}</div>
    <Details items={[["Student", <StudentLink id={a.studentId} name={a.studentName} number={a.studentNumber} />], ["Course", a.courseCode ?? "—"], ["Event date", day(a.eventOn)],
      ["Opened", `${when(a.openedAt)} · ${a.source === "staff" ? `by ${a.openedBy ?? "staff"}` : "from the Qualification's status"}`], ["Assess by", day(a.targetOn)], ["Decide by", day(a.decisionTargetOn)],
      ["Balance", centsToDollars(a.balanceCents)], ["Overdue", centsToDollars(a.overdueCents)], ["Credit", centsToDollars(a.creditCents)], ["Note", a.note ?? "—"],
      ["Assessed", a.assessedAt ? `${when(a.assessedAt)} by ${a.assessedBy ?? "—"}` : "—"], ["Decided", a.decidedAt ? `${when(a.decidedAt)} by ${a.decidedBy ?? "—"} (${a.decidedRole ?? ""})` : "—"],
      ["Routes", a.routes.length ? a.routes.map((r) => ROUTES[r] ?? r).join(", ") : "—"], ["Clearance", `${CLEARANCE[a.clearance] ?? a.clearance}${a.closedAt ? ` · closed ${when(a.closedAt)} by ${a.closedBy ?? "—"}` : ""}`]]} />
    <ErrorBox text={error} />
    {["open", "assessed"].includes(a.status) ? <Section title="Assessment">
      <Field label="Findings" required><TextArea rows={4} value={findings} disabled={Boolean(why)} onChange={(e) => setFindings(e.target.value)} /></Field>
      <Button size="sm" disabled={busy || Boolean(why) || !findings.trim()} title={why ?? undefined} onClick={() => void run("assess", { findings })}>Save the assessment</Button>
    </Section> : a.findings ? <Section title="Findings"><p className="whitespace-pre-line text-sm">{a.findings}</p></Section> : null}
    {["assessed", "decided"].includes(a.status) ? <Section title="Decision">
      <Field label="Decision" required><TextArea rows={3} value={decision} disabled={Boolean(why)} onChange={(e) => setDecision(e.target.value)} /></Field>
      <fieldset disabled={Boolean(why)} className="flex flex-wrap gap-3 text-sm"><legend className="mb-1 text-label font-medium">Where it goes next</legend>
        {Object.entries(ROUTES).map(([k, l]) => <label key={k} className="flex items-center gap-1"><input type="checkbox" checked={routes.includes(k)}
          onChange={(e) => setRoutes((r) => (e.target.checked ? [...r, k] : r.filter((x) => x !== k)))} />{l}</label>)}</fieldset>
      <Button size="sm" disabled={busy || Boolean(why) || !decision.trim() || !routes.length} title={why ?? undefined} onClick={() => void run("decide", { decision, routes })}>Save the decision</Button>
    </Section> : null}
    {a.status === "decided" ? <Section title="Clearance">
      <p className="text-xs text-foreground-600">Record it once the routes are done (variation, credit note, refund, ...). Closing resumes the Qualification's finance.</p>
      <Field label="Clearance" required><Select value={clearance} disabled={Boolean(why)} onChange={(e) => setClearance(e.target.value)}><option value="">Choose</option>
        {["cleared", "cleared_with_balance", "not_cleared"].map((k) => <option key={k} value={k}>{CLEARANCE[k]}</option>)}</Select></Field>
      <Button size="sm" disabled={busy || Boolean(why) || !clearance} title={why ?? undefined} onClick={() => void run("close", { clearance })}>Close the assessment</Button>
    </Section> : null}
  </div>;
}
