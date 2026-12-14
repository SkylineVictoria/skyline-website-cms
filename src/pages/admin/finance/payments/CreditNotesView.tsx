// PAYMENT-CHARTS chart 05B (owner 2026-12-09): the credit note register. Admins draft a credit note on a ledger invoice (correction,
// conditional waiver, reduction, refund) and submit it; corrections and conditional waivers are approved by the RTO Manager or CEO,
// reductions and refunds by the CEO (finance_credit_note_roles); it is applied on approval. Write-offs come from Bad debt.
// rule-policy: technical payment-charts-ui 2026-12-09 owner (PAYMENT-CHARTS): the credit note screen; every rule is checked by finance_credit_note_admin.
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import Drawer from "@/components/ui/Drawer";
import { Button, Field, Select, TextArea } from "@/pages/admin/components/ui";
import { centsToDollars, financeRpc } from "@/lib/financeAdmin";
import { centsInput, day, errorText, statusOf, toCents, useLoad, useOpenItem, when, whyNot, type ApprovalStep, type RoleState, type Tone } from "./model";
import { ApprovalTrail, CommentAction, Details, Empty, ErrorBox, MoneyInput, Pill, QualificationPicker, RunButton, Section, StudentLink, Table, rowClass, type PickedQualification } from "./shared";

export interface CreditNote { id: string; number: string | null; studentId: string; studentName: string; studentNumber: string | null; enrolmentId: string | null; courseCode: string | null;
  invoiceId: string; invoiceNumber: string; invoiceTotalCents: number; kind: string; amountCents: number; reason: string; refundDesignated: boolean; status: string; sourceType: string;
  freedCents: number; createdBy: string | null; createdAt: string; submittedAt: string | null; appliedAt: string | null; creditableCents: number; approvals: ApprovalStep[] }

const CN_KIND: Record<string, { label: string; approver: string }> = {
  correction: { label: "Correction", approver: "RTO Manager or CEO" }, conditional_waiver: { label: "Conditional fee waiver", approver: "RTO Manager or CEO" },
  reduction: { label: "Reduction", approver: "CEO" }, refund: { label: "Refund", approver: "CEO" }, write_off: { label: "Bad debt write-off", approver: "CEO" },
};
const CN_STATUS: Record<string, { label: string; tone: Tone }> = { draft: { label: "Draft", tone: "muted" }, pending: { label: "Waiting for approval", tone: "warn" },
  returned: { label: "Returned", tone: "accent" }, rejected: { label: "Rejected", tone: "secondary" }, applied: { label: "Applied", tone: "success" }, cancelled: { label: "Cancelled", tone: "muted" } };
const cn = <T,>(action: string, data: Record<string, unknown> = {}) => financeRpc<T>("finance_credit_note_admin", action, data);

export default function CreditNotesView({ roles }: { roles: RoleState }) {
  const [open, setOpen] = useOpenItem();
  const [status, setStatus] = useState("");
  const list = useLoad(() => cn<CreditNote[]>("list", { status }), [status]);
  const newWhy = whyNot(roles, roles.admin, "Admin");
  return <div className="space-y-4" data-testid="finance-credit-notes">
    <p className="text-sm text-foreground-600">Credit notes reduce what a ledger invoice asks for. Admins draft and submit them; a correction or a conditional fee waiver is approved by the RTO Manager or the CEO (by the CEO alone on an invoice of a payment plan instalment), a reduction or a refund credit by the CEO. A credit note is applied to the invoice when it is approved; what was already paid becomes the Qualification's credit.</p>
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-background-300 bg-background-50 p-3">
      <Field label="Status"><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{Object.entries(CN_STATUS).map(([v, s]) => <option key={v} value={v}>{s.label}</option>)}</Select></Field>
      <span className="flex-1" />
      <Button variant="outline" disabled={list.busy} onClick={() => void list.reload()}>Refresh</Button>
      <Button icon="ri-add-line" disabled={Boolean(newWhy)} title={newWhy ?? undefined} onClick={() => setOpen("new")} data-testid="credit-note-new">New credit note</Button>
    </div>
    <ErrorBox text={list.error} />
    {!list.data ? (list.error ? null : <LoadingState variant="table" columns={6} label="Loading credit notes" />) : !list.data.length ? <Empty text="No credit notes." />
      : <Table testId="credit-notes-table" head={["Number", "Created", "Student", "Course", "Invoice", "Type", "Amount", "Status"]}>
        {list.data.map((c) => { const s = statusOf(CN_STATUS, c.status); return <tr key={c.id} className={rowClass} onClick={() => setOpen(c.id)}>
          <td className="px-3 py-2 font-medium">{c.number ?? "Draft"}</td><td className="px-3 whitespace-nowrap">{day(c.createdAt)}</td>
          <td className="px-3"><StudentLink id={c.studentId} name={c.studentName} number={c.studentNumber} /></td><td className="px-3">{c.courseCode ?? "—"}</td>
          <td className="px-3">{c.invoiceNumber}</td><td className="px-3">{CN_KIND[c.kind]?.label ?? c.kind}</td><td className="px-3 text-right whitespace-nowrap">{centsToDollars(c.amountCents)}</td>
          <td className="px-3"><Pill label={s.label} tone={s.tone} /></td></tr>; })}
      </Table>}
    {open ? <Drawer title={open === "new" ? "New credit note" : "Credit note"} width="narrow" onClose={() => setOpen(null)} testId="credit-note-drawer">
      <CreditNotePanel id={open} roles={roles} onOpen={setOpen} onChanged={() => void list.reload()} /></Drawer> : null}
  </div>;
}

/** One credit note (or a new one): its details, approvals and the actions the signed-in roles may take. */
export function CreditNotePanel({ id, roles, onOpen, onChanged }: { id: string; roles: RoleState; onOpen?: (id: string | null) => void; onChanged: () => void }) {
  const isNew = id === "new";
  const [note, setNote] = useState<CreditNote | null>(null); const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (isNew) return;
    try { const all = await cn<CreditNote[]>("list"); const x = all.find((c) => c.id === id); if (x) setNote(x); else setError("Credit note not found."); }
    catch (e) { setError(errorText(e, "The credit note could not be loaded.")); }
  }, [id, isNew]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const adminWhy = whyNot(roles, roles.admin, "Admin");
  const done = async (x: CreditNote) => { onChanged(); if (isNew && onOpen) onOpen(x.id); else setNote(x); };
  if (isNew) return <div className="space-y-4 py-4"><CreditNoteForm roles={roles} onSaved={done} /></div>;
  if (!note) return <div className="py-4">{error ? <ErrorBox text={error} /> : <LoadingState label="Loading the credit note" />}</div>;
  const s = statusOf(CN_STATUS, note.status);
  const editable = ["draft", "returned"].includes(note.status);
  return <div className="space-y-4 py-4" data-testid="credit-note-panel">
    <div className="flex flex-wrap items-center gap-2"><h2 className="text-base font-semibold">{note.number ?? "Draft credit note"}</h2><Pill label={s.label} tone={s.tone} /></div>
    <Details items={[["Student", <StudentLink id={note.studentId} name={note.studentName} number={note.studentNumber} />], ["Course", note.courseCode ?? "—"],
      ["Invoice", `${note.invoiceNumber} (${centsToDollars(note.invoiceTotalCents)})`], ["Type", `${CN_KIND[note.kind]?.label ?? note.kind} · approved by the ${CN_KIND[note.kind]?.approver ?? "CEO"}`],
      ["Amount", centsToDollars(note.amountCents)], ["Refund designated", note.refundDesignated ? "Yes: the credit is kept for a refund" : "No"],
      ["Still creditable on the invoice", centsToDollars(note.creditableCents)], ["Released to credit", centsToDollars(note.freedCents)],
      ["Created", `${when(note.createdAt)}${note.createdBy ? ` by ${note.createdBy}` : ""}`], ["Submitted", when(note.submittedAt)], ["Applied", when(note.appliedAt)],
      ["Source", note.sourceType === "staff" ? "Staff" : note.sourceType.replace(/_/g, " ")], ["Reason", note.reason]]} />
    {editable && roles.admin ? <CreditNoteForm roles={roles} existing={note} onSaved={done} /> : null}
    <div className="flex flex-wrap gap-2">
      {editable ? <RunButton label="Submit for approval" variant="primary" disabledWhy={adminWhy} onRun={async () => done(await cn<CreditNote>("submit", { id: note.id }))} testId="credit-note-submit" /> : null}
      {["draft", "returned", "pending"].includes(note.status) ? <CommentAction label="Cancel credit note" required={false} prompt="Note (optional, not stored)" disabledWhy={adminWhy}
        onRun={async () => done(await cn<CreditNote>("cancel", { id: note.id }))} /> : null}
    </div>
    <Section title="Approvals"><ApprovalTrail steps={note.approvals} /></Section>
  </div>;
}

/** Draft (or edit) a credit note: the student's Qualification, a ledger invoice of it, the type, amount and reason. */
function CreditNoteForm({ roles, existing, onSaved }: { roles: RoleState; existing?: CreditNote; onSaved: (x: CreditNote) => void }) {
  const [picked, setPicked] = useState<PickedQualification | null>(null);
  const [invoiceId, setInvoiceId] = useState(existing?.invoiceId ?? ""); const [kind, setKind] = useState(existing?.kind ?? "correction");
  const [amount, setAmount] = useState(centsInput(existing?.amountCents)); const [reason, setReason] = useState(existing?.reason ?? "");
  const [refund, setRefund] = useState(existing?.refundDesignated ?? false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  // ledger invoices only (a kind); a draft being changed keeps its invoice
  const invoices = (picked?.invoices ?? []).filter((v) => v.kind);
  const save = async (submit: boolean) => {
    setBusy(true); setError("");
    try {
      let x = await cn<CreditNote>("save", { id: existing?.id ?? null, invoiceId, kind, amountCents: String(toCents(amount) ?? ""), reason, refundDesignated: refund });
      if (submit) x = await cn<CreditNote>("submit", { id: x.id });
      onSaved(x);
    } catch (e) { setError(errorText(e, "The credit note could not be saved.")); } finally { setBusy(false); }
  };
  const why = whyNot(roles, roles.admin, "Admin");
  return <Section title={existing ? "Change the draft" : "Credit note"}>
    <fieldset disabled={busy || Boolean(why)} className="space-y-3">
      {!existing ? <QualificationPicker onPick={(q) => { setPicked(q); setInvoiceId(""); }} /> : null}
      {existing ? <p className="text-sm">Invoice <b>{existing.invoiceNumber}</b> ({centsToDollars(existing.invoiceTotalCents)}) · still creditable {centsToDollars(existing.creditableCents + existing.amountCents)}</p>
        : picked ? invoices.length ? <Field label="Invoice" required><Select value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} data-testid="credit-note-invoice">
          <option value="">Choose the invoice</option>{invoices.map((v) => <option key={v.id} value={v.id}>{v.number} · {(v.kind ?? "").replace(/_/g, " ")} · {centsToDollars(v.totalCents)} (balance {centsToDollars(v.balanceCents)}, credited {centsToDollars(v.creditedCents)})</option>)}</Select></Field>
          : <p className="text-sm text-foreground-600">This Qualification has no ledger invoice to credit.</p> : null}
      <Field label="Type" required><Select value={kind} onChange={(e) => { setKind(e.target.value); if (e.target.value === "refund") setRefund(true); }}>
        {["correction", "conditional_waiver", "reduction", "refund"].map((k) => <option key={k} value={k}>{CN_KIND[k].label} (approved by the {CN_KIND[k].approver})</option>)}</Select></Field>
      <Field label="Amount" required><MoneyInput value={amount} onChange={setAmount} testId="credit-note-amount" /></Field>
      <Field label="Reason" required><TextArea rows={3} value={reason} maxLength={2000} onChange={(e) => setReason(e.target.value)} /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={refund} onChange={(e) => setRefund(e.target.checked)} /> Keep the released credit for a refund</label>
    </fieldset>
    <ErrorBox text={error} />
    <div className="flex gap-2"><Button variant="outline" disabled={busy || Boolean(why) || !invoiceId} title={why ?? undefined} onClick={() => void save(false)}>Save draft</Button>
      {!existing ? <Button disabled={busy || Boolean(why) || !invoiceId} title={why ?? undefined} onClick={() => void save(true)} data-testid="credit-note-save-submit">Save and submit</Button> : null}</div>
  </Section>;
}
