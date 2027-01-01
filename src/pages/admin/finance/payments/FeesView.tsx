// PAYMENT-CHARTS chart 05F (owner 2026-12-09): conditional fees. The fee library (Admins draft, RTO Manager then CEO approve, the CEO
// deactivates); a fee is raised for a student's Qualification from the library (the amount is the library's) by the Admin or RTO Manager
// and invoiced at once (INITIAL-FEES part 2, owner 2026-12-11; a custom fee, added on the student's Qualification, waits for the RTO
// Manager or CEO); a charged fee is waived or reversed (charged in error) with the RTO Manager's or CEO's approval
// (a credit note). Late payment fees are raised by the daily run at the Business Rules amounts (finance.late_fee_*), never by hand.
// rule-policy: technical payment-charts-ui 2026-12-09 owner (PAYMENT-CHARTS): the fees screen; every rule is checked by finance_fee_admin.
import { useDataChanged, useKept } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import LoadingState from "@/components/ui/LoadingState";
import Drawer from "@/components/ui/Drawer";
import { Button, Field, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import { centsToDollars, financeRpc } from "@/lib/financeAdmin";
import { centsInput, day, errorText, statusOf, toCents, todayIso, useLoad, useOpenItem, when, whyNot, type ApprovalStep, type RoleState, type Tone } from "./model";
import { ApprovalTrail, CommentAction, Details, Empty, ErrorBox, MoneyInput, Pill, QualificationPicker, RunButton, Section, StudentLink, Table, rowClass, type PickedQualification } from "./shared";

interface FeeType { id: string; code: string; name: string; category: string; amountCents: number; gst: string; description: string | null; status: string; createdBy: string | null;
  approvedAt: string | null; approvals: ApprovalStep[] }
interface FeeCharge { id: string; code: string; name: string; category: string; studentId: string; studentName: string; studentNumber: string | null; enrolmentId: string;
  caseId: string | null; stage: string | null; amountCents: number; gstCents: number; dueDate: string; reason: string | null; status: string; waiverPending: boolean;
  waiverReason: string | null; invoiceId: string | null; invoiceNumber: string | null; balanceCents: number | null; raisedBy: string | null; raisedAt: string;
  decidedBy: string | null; decidedAt: string | null; approvals: ApprovalStep[] }
interface FeeList { types: FeeType[]; charges: FeeCharge[] }

const CATEGORY: Record<string, string> = { late_fee: "Late payment fee (system)", reassessment: "Reassessment", contractual: "Contractual", other: "Other" };
const TYPE_STATUS: Record<string, { label: string; tone: Tone }> = { draft: { label: "Draft", tone: "muted" }, pending_rto: { label: "Waiting for the RTO Manager", tone: "warn" },
  pending_ceo: { label: "Waiting for the CEO", tone: "warn" }, returned: { label: "Returned", tone: "accent" }, rejected: { label: "Rejected", tone: "secondary" },
  active: { label: "Active", tone: "success" }, inactive: { label: "Inactive", tone: "muted" } };
const CHARGE_STATUS: Record<string, { label: string; tone: Tone }> = { pending: { label: "Waiting for approval", tone: "warn" }, charged: { label: "Charged", tone: "primary" },
  waived: { label: "Waived", tone: "muted" }, reversed: { label: "Reversed", tone: "muted" }, cancelled: { label: "Cancelled", tone: "muted" } };
const STAGE: Record<string, string> = { warning_1: "First warning", warning_2: "Second warning", final: "Final warning" };
const fee = <T,>(action: string, data: Record<string, unknown> = {}) => financeRpc<T>("finance_fee_admin", action, data);

export default function FeesView({ roles }: { roles: RoleState }) {
  const [open, setOpen] = useOpenItem();
  const list = useLoad(() => fee<FeeList>("list"), []);
  const [which, setWhich] = useState<"charges" | "types">("charges");
  const adminWhy = whyNot(roles, roles.admin, "Admin");
  const raiseWhy = whyNot(roles, roles.admin || roles.rto, "Admin or RTO Manager");
  // ?open= is "type:<id>", "charge:<id>", "raise", or a bare id from an approval or notice link (a fee type or a fee charge)
  const [kind, ref]: [string | null, string] = !open ? [null, ""] : open.includes(":") ? open.split(":") as [string, string] : open === "raise" ? ["raise", ""]
    : list.data ? [list.data.types.some((t) => t.id === open) ? "type" : "charge", open] : ["loading", open];
  return <div className="space-y-4" data-testid="finance-fees">
    <p className="text-sm text-foreground-600">A fee from the fee library, added for a student by the Admin or RTO Manager, is invoiced at once on its own invoice. A custom fee (added on the student's Qualification in Fees &amp; payments) is approved by the RTO Manager or the CEO before it is invoiced. A waiver or a reversal (charged in error) is approved the same way and becomes a credit note. Late payment fees are added by the daily run at the amounts in <Link to="/admin/business-rules" className="text-primary-700 underline">Business Rules</Link> (Finance &amp; Payments › late payment fees) and are never raised by hand.</p>
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-background-300 bg-background-50 p-3">
      <div className="inline-flex overflow-hidden rounded-lg border border-background-300 text-sm font-semibold" role="group" aria-label="View">
        {([["charges", "Fees raised"], ["types", "Fee library"]] as const).map(([v, label]) => <button key={v} type="button" aria-pressed={which === v} onClick={() => setWhich(v)}
          className={`px-4 py-2 ${which === v ? "bg-primary-600 text-white" : "bg-background-50 text-foreground-700 hover:bg-background-100"}`}>{label}</button>)}
      </div>
      <span className="flex-1" />
      <Button variant="outline" disabled={list.busy} onClick={() => void list.reload()}>Refresh</Button>
      {which === "types" ? <Button icon="ri-add-line" disabled={Boolean(adminWhy)} title={adminWhy ?? undefined} onClick={() => setOpen("type:new")}>New fee type</Button>
        : <Button icon="ri-add-line" disabled={Boolean(raiseWhy)} title={raiseWhy ?? undefined} onClick={() => setOpen("raise")} data-testid="fee-raise">Add fee</Button>}
    </div>
    <ErrorBox text={list.error} />
    {!list.data ? (list.error ? null : <LoadingState variant="table" columns={6} label="Loading fees" />)
      : which === "types" ? !list.data.types.length ? <Empty text="The fee library is empty." />
        : <Table testId="fee-types-table" head={["Code", "Name", "Category", "Amount", "GST", "Status", "Approved"]}>
          {list.data.types.map((t) => { const s = statusOf(TYPE_STATUS, t.status); return <tr key={t.id} className={rowClass} onClick={() => setOpen(`type:${t.id}`)}>
            <td className="px-3 py-2 font-mono text-xs">{t.code}</td><td className="px-3">{t.name}</td><td className="px-3">{CATEGORY[t.category] ?? t.category}</td>
            <td className="px-3 text-right">{centsToDollars(t.amountCents)}</td><td className="px-3">{t.gst === "inclusive" ? "GST included" : "GST-free"}</td>
            <td className="px-3"><Pill label={s.label} tone={s.tone} /></td><td className="px-3">{day(t.approvedAt)}</td></tr>; })}
        </Table>
      : !list.data.charges.length ? <Empty text="No fees raised yet." />
        : <Table testId="fee-charges-table" head={["Raised", "Fee", "Student", "Stage", "Amount", "Due", "Status", "Invoice"]}>
          {list.data.charges.map((c) => { const s = statusOf(CHARGE_STATUS, c.status); return <tr key={c.id} className={rowClass} onClick={() => setOpen(`charge:${c.id}`)}>
            <td className="px-3 py-2 whitespace-nowrap">{day(c.raisedAt)}</td><td className="px-3">{c.name}</td>
            <td className="px-3"><StudentLink id={c.studentId} name={c.studentName} number={c.studentNumber} /></td><td className="px-3">{c.stage ? STAGE[c.stage] ?? c.stage : "—"}</td>
            <td className="px-3 text-right whitespace-nowrap">{centsToDollars(c.amountCents)}</td><td className="px-3 whitespace-nowrap">{day(c.dueDate)}</td>
            <td className="px-3"><Pill label={s.label} tone={s.tone} />{c.waiverPending ? <span className="block text-xs text-amber-800">waiver / reversal waiting</span> : null}</td>
            <td className="px-3">{c.invoiceNumber ?? "—"}{c.balanceCents ? <span className="block text-xs text-foreground-500">owing {centsToDollars(c.balanceCents)}</span> : null}</td></tr>; })}
        </Table>}
    {open ? <Drawer title={kind === "type" ? "Fee type" : kind === "raise" ? "Add fee" : "Fee"} width="narrow" onClose={() => setOpen(null)} testId="fee-drawer">
      {kind === "loading" ? <div className="py-4"><LoadingState label="Loading" /></div> : kind === "type" ? <FeeTypePanel id={ref} roles={roles} onOpen={setOpen} onChanged={() => void list.reload()} />
        : kind === "raise" ? <RaiseFee roles={roles} types={(list.data?.types ?? []).filter((t) => t.status === "active" && t.category !== "late_fee")} onDone={(id) => { void list.reload(); setOpen(`charge:${id}`); }} />
        : <FeeChargePanel id={ref} roles={roles} onChanged={() => void list.reload()} />}
    </Drawer> : null}
  </div>;
}

/** A fee of the library: its editor (draft / returned, Admins), approvals and deactivation (CEO). */
export function FeeTypePanel({ id, roles, onOpen, onChanged }: { id: string; roles: RoleState; onOpen?: (id: string | null) => void; onChanged: () => void }) {
  const isNew = id === "new";
  const [t, setT] = useState<FeeType | null>(null); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ code: "", name: "", category: "reassessment", amount: "", gst: "gst_free", description: "" });
  const fillForm = useKept(setForm);
  const load = useCallback(async (live = false) => {
    if (isNew) return;
    try { const x = (await fee<FeeList>("list")).types.find((y) => y.id === id); if (!x) { setError("Fee type not found."); return; }
      setT(x); fillForm({ code: x.code, name: x.name, category: x.category, amount: centsInput(x.amountCents), gst: x.gst, description: x.description ?? "" }, live); }
    catch (e) { setError(errorText(e, "The fee type could not be loaded.")); }
  }, [id, isNew, fillForm]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(() => load(true)); // LIVE-DATA: reload when data changes; what is typed and not saved stays
  const adminWhy = whyNot(roles, roles.admin, "Admin");
  const editable = (isNew || ["draft", "returned"].includes(t?.status ?? "")) && !adminWhy;
  const save = async (submit: boolean) => {
    setBusy(true); setError("");
    try {
      const saved = await fee<{ id: string }>("type_save", { id: isNew ? null : id, code: form.code.trim().toUpperCase(), name: form.name, category: form.category,
        amountCents: String(toCents(form.amount) ?? ""), gst: form.gst, description: form.description });
      if (submit) await fee("type_submit", { id: saved.id });
      onChanged();
      if (isNew && onOpen) onOpen(`type:${saved.id}`); else await load();
    } catch (e) { setError(errorText(e, "The fee type could not be saved.")); } finally { setBusy(false); }
  };
  if (!isNew && !t) return <div className="py-4">{error ? <ErrorBox text={error} /> : <LoadingState label="Loading the fee type" />}</div>;
  const s = t ? statusOf(TYPE_STATUS, t.status) : null;
  return <div className="space-y-4 py-4" data-testid="fee-type-panel">
    {t && s ? <div className="flex items-center gap-2"><h2 className="text-base font-semibold">{t.name}</h2><Pill label={s.label} tone={s.tone} /></div> : null}
    {t?.category === "late_fee" ? <p className="text-sm text-foreground-600">The late payment fee is managed by the system: its stage amounts and cap are Business Rules values.</p> : null}
    <fieldset disabled={!editable || busy} className="grid gap-3">
      <Field label="Code" hint="2-40 capital letters, digits or _." required><TextInput value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} /></Field>
      <Field label="Name" required><TextInput value={form.name} maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
      <Field label="Category" required><Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
        {Object.entries(CATEGORY).filter(([k]) => k !== "late_fee" || form.category === "late_fee").map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
      <Field label="Amount" required><MoneyInput value={form.amount} onChange={(v) => setForm({ ...form, amount: v })} /></Field>
      <Field label="GST"><Select value={form.gst} onChange={(e) => setForm({ ...form, gst: e.target.value })}><option value="gst_free">GST-free</option><option value="inclusive">GST included</option></Select></Field>
      <Field label="Description"><TextArea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
    </fieldset>
    <ErrorBox text={error} />
    <div className="flex flex-wrap gap-2">
      {isNew || ["draft", "returned"].includes(t?.status ?? "") ? <>
        <Button variant="outline" disabled={busy || !editable} title={adminWhy ?? undefined} onClick={() => void save(false)}>Save draft</Button>
        <Button disabled={busy || !editable} title={adminWhy ?? undefined} onClick={() => void save(true)}>Save and submit</Button></> : null}
      {t?.status === "active" ? <RunButton label="Deactivate" disabledWhy={whyNot(roles, roles.ceo, "CEO")} onRun={async () => { await fee("type_deactivate", { id: t.id }); onChanged(); await load(); }} /> : null}
    </div>
    {t ? <Section title="Approvals"><ApprovalTrail steps={t.approvals} /></Section> : null}
  </div>;
}

/** A fee raised for a student: details, approvals, waiver / reversal requests. */
export function FeeChargePanel({ id, roles, onChanged }: { id: string; roles: RoleState; onChanged: () => void }) {
  const [c, setC] = useState<FeeCharge | null>(null); const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { const x = (await fee<FeeList>("list")).charges.find((y) => y.id === id); if (x) setC(x); else setError("Fee not found."); }
    catch (e) { setError(errorText(e, "The fee could not be loaded.")); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  if (!c) return <div className="py-4">{error ? <ErrorBox text={error} /> : <LoadingState label="Loading the fee" />}</div>;
  const s = statusOf(CHARGE_STATUS, c.status);
  const why = whyNot(roles, roles.admin || roles.rto || roles.ceo, "Admin, RTO Manager or CEO");
  const act = async (action: "waive" | "reverse", reason: string) => { setC(await fee<FeeCharge>(action, { id: c.id, reason })); onChanged(); };
  const open = ["charged", "pending"].includes(c.status) && !c.waiverPending;
  return <div className="space-y-4 py-4" data-testid="fee-charge-panel">
    <div className="flex items-center gap-2"><h2 className="text-base font-semibold">{c.name}</h2><Pill label={s.label} tone={s.tone} /></div>
    <Details items={[["Student", <StudentLink id={c.studentId} name={c.studentName} number={c.studentNumber} />], ["Amount", `${centsToDollars(c.amountCents)}${c.gstCents ? ` (GST ${centsToDollars(c.gstCents)})` : ""}`],
      ["Due", day(c.dueDate)], ["Stage", c.stage ? STAGE[c.stage] ?? c.stage : "—"], ["Invoice", c.invoiceNumber ? `${c.invoiceNumber} · owing ${centsToDollars(c.balanceCents)}` : "Not invoiced yet"],
      ["Raised", `${when(c.raisedAt)}${c.raisedBy ? ` by ${c.raisedBy}` : ""}`], ["Decided", c.decidedAt ? `${when(c.decidedAt)} by ${c.decidedBy ?? "—"}` : "—"],
      ["Reason", c.reason ?? "—"], ["Waiver / reversal", c.waiverReason ? `${c.waiverPending ? "Waiting for approval: " : ""}${c.waiverReason}` : "—"]]} />
    {open ? <div className="flex flex-wrap gap-2">
      <CommentAction label={c.status === "pending" ? "Withdraw the fee" : "Ask to waive"} prompt="Reason (required)" disabledWhy={why} onRun={(r) => act("waive", r)} />
      {c.status === "charged" ? <CommentAction label="Ask to reverse (charged in error)" prompt="Reason (required)" disabledWhy={why} onRun={(r) => act("reverse", r)} /> : null}
    </div> : null}
    <Section title="Approvals"><ApprovalTrail steps={c.approvals} /></Section>
  </div>;
}

function RaiseFee({ roles, types, onDone }: { roles: RoleState; types: FeeType[]; onDone: (id: string) => void }) {
  const [q, setQ] = useState<PickedQualification | null>(null); const [typeId, setTypeId] = useState(""); const [reason, setReason] = useState("");
  const [due, setDue] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const why = whyNot(roles, roles.admin || roles.rto, "Admin or RTO Manager");
  const raise = async () => {
    setBusy(true); setError("");
    try { const c = await fee<FeeCharge>("raise", { feeTypeId: typeId, enrolmentId: q?.enrolmentId, reason, dueDate: due || null }); onDone(c.id); }
    catch (e) { setError(errorText(e, "The fee could not be raised.")); } finally { setBusy(false); }
  };
  return <div className="space-y-3 py-4" data-testid="fee-raise-form">
    <p className="text-sm text-foreground-600">A fee from the library is invoiced to the student at once (no approval) at the library's amount. A custom fee is added on the student's Qualification (Fees &amp; payments) and waits for the RTO Manager or CEO.</p>
    <QualificationPicker onPick={setQ} />
    <Field label="Fee" required><Select value={typeId} onChange={(e) => setTypeId(e.target.value)}><option value="">Choose a fee from the library</option>
      {types.map((t) => <option key={t.id} value={t.id}>{t.name} · {centsToDollars(t.amountCents)}</option>)}</Select></Field>
    <Field label="Reason" required><TextArea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    <Field label="Due date" hint="Empty: 14 days from today."><TextInput type="date" min={todayIso()} value={due} onChange={(e) => setDue(e.target.value)} /></Field>
    <ErrorBox text={error} />
    <Button disabled={busy || Boolean(why) || !q || !typeId || !reason.trim()} title={why ?? undefined} onClick={() => void raise()}>{busy ? "Adding…" : "Add and invoice"}</Button>
    {why ? <p className="text-xs text-foreground-500">{why}</p> : null}
  </div>;
}
