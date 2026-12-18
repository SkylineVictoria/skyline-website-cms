// PAYMENT-CHARTS (owner 2026-12-09): the dialogs of Student › Fees & payments: staff note, exceptional payment (bank transfer or EFTPOS with
// evidence; no cash), bank transfer by exception, a charge invoice, a fee (from the library, invoiced at once, or custom, approved first), a fee waiver / reversal request,
// a hold and a refund request. Each sends one call; the database checks the role and the values and its message is shown as it is.
import { useState, type ReactNode } from "react";
import { Button, Field, Modal, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import { financeRpc } from "@/lib/financeAdmin";
import {
  createPlanCharge, recordStaffPayment, setBankTransfer, setInstalmentCommission, uploadPaymentEvidence, withAttachment, writeNote, type CommissionScope, type FeeCharge, type FeeTypeOption,
  type StaffInstalment, type StaffPlan, type StaffQualification,
} from "@/lib/studentPayments";
import { centsToInput, day, errorText, money, parseMoney, today } from "./format";

/** A dialog with one submit: busy state and the database's error under the fields. */
function ActionModal({ title, submit, ready, run, onClose, children, width }: {
  title: string; submit: string; ready: boolean; run: () => Promise<string>; onClose: () => void; children: ReactNode; width?: string;
}) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const go = async () => {
    setBusy(true); setError("");
    try { await run(); } catch (e) { setError(errorText(e, "That did not work.")); setBusy(false); }
  };
  return <Modal open title={title} onClose={onClose} width={width} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button>
    <Button onClick={() => void go()} disabled={busy || !ready} data-testid="payments-dialog-submit">{busy ? "Saving…" : submit}</Button></>}>
    <div className="space-y-3">{children}{error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}</div>
  </Modal>;
}
type Done = (message: string) => void;

/** Accountant / Admin note on an instalment or on the plan: staff only, never shown to the student. */
export function NoteModal({ target, current, label, onClose, onDone }: {
  target: { planId: string } | { instalmentId: string }; current: string | null; label: string; onClose: () => void; onDone: Done;
}) {
  const [note, setNote] = useState(current ?? "");
  return <ActionModal title={`Staff note · ${label}`} submit={note.trim() ? "Save note" : "Remove note"} ready={note.trim() !== (current ?? "").trim()} onClose={onClose}
    run={async () => { await writeNote(target, note); onDone(note.trim() ? "Note saved." : "Note removed."); return ""; }}>
    <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-950"><strong>Staff only.</strong> Accountant and Admin notes are never shown to the student or the consultant.</p>
    <Field label="Note"><TextArea rows={4} maxLength={"instalmentId" in target ? 2000 : 4000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
  </ActionModal>;
}

/** COMMISSION-IN-PLANS (owner 2026-12-11): turn commission off (or back on) for this instalment, this and the later ones, or every unbatched one;
 *  CEO / RTO Manager, with a required reason and optional evidence. Logged in the plan's and the agency's history.
 *  CEO-PLAN-CHANGES (client 2026-12-14): the CEO's switch applies at once; the RTO Manager's is sent to the CEO and applies when approved. */
const COMMISSION_SCOPE: Record<CommissionScope, string> = {
  this: "This instalment only", later: "This and all later instalments", unbatched: "All unbatched instalments",
};
export function CommissionModal({ plan, instalment, onClose, onDone }: { plan: StaffPlan; instalment: StaffInstalment; onClose: () => void; onDone: Done }) {
  const on = plan.commission?.find((x) => x.id === instalment.id)?.on ?? false; const enable = !on;
  const [scope, setScope] = useState<CommissionScope>("this"); const [reason, setReason] = useState(""); const [evidence, setEvidence] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const label = instalment.kind === "charge" ? instalment.label ?? "charge" : `instalment ${instalment.n}`;
  const missing = reason.trim().length < 3 ? "Reason" : "";
  return <ActionModal title={`Commission ${enable ? "on" : "off"} · ${label}`} submit={enable ? "Turn commission on" : "Turn commission off"} ready={!missing} onClose={onClose}
    run={async () => {
      // COMMISSION-ATTACHMENT (owner 2026-12-18): the attached file goes to the staff-only finance evidence store; its place is kept with the evidence text
      const path = file ? await uploadPaymentEvidence(plan.studentId, file) : null;
      const r = await setInstalmentCommission(instalment.id, scope, enable, reason.trim(), withAttachment(evidence, path));
      if (r.requested) { onDone(`Sent to the CEO for approval: commission stays ${on ? "on" : "off"} until the CEO approves.`); return ""; }
      onDone([`Commission ${enable ? "on" : "off"} for ${r.changed} instalment${r.changed === 1 ? "" : "s"}.`,
        r.skipped.length ? `Not changed: ${r.skipped.map((s) => `instalment ${s.seq} (${s.why})`).join(", ")}.` : "",
        r.batches.length ? `Draft commission batch recalculated: ${r.batches.map((b) => `${b.displayName}${b.status === "cancelled" ? " (nothing left: cancelled)" : ""}`).join(", ")}; it is sent to the agency again.` : ""].filter(Boolean).join(" "));
      return "";
    }}>
    <p className="text-sm text-foreground-700" data-testid="payments-commission-agency">{plan.commissionAgency ? `Agency: ${plan.commissionAgency}.` : "No agency on this enrolment: no commission is paid either way."}
      {" "}Commission is now <strong>{on ? "on" : "off"}</strong> for this {instalment.kind === "charge" ? "charge" : "instalment"}.</p>
    <fieldset className="space-y-1.5" data-testid="payments-commission-scope"><legend className="mb-1 text-sm font-semibold text-foreground-800">Which instalments</legend>
      {(Object.keys(COMMISSION_SCOPE) as CommissionScope[]).map((k) => <label key={k} className="flex items-center gap-2 text-sm">
        <input type="radio" name="commission-scope" value={k} checked={scope === k} onChange={() => setScope(k)} data-testid={`payments-commission-scope-${k}`} />{COMMISSION_SCOPE[k]}</label>)}
    </fieldset>
    <Field label="Reason" required hint='For example "Visa status changed". Logged with your name and the time.'>
      <TextInput value={reason} maxLength={2000} onChange={(e) => setReason(e.target.value)} data-testid="payments-commission-reason" /></Field>
    <Field label="Evidence (optional)"><TextArea rows={2} maxLength={2000} value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="Document, letter or check this rests on"
      data-testid="payments-commission-evidence" /></Field>
    <Field label="Attachment (optional)" hint="The letter, email or document this rests on (PDF or image). Staff only; opened from the plan's Commission changes.">
      <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block text-sm" data-testid="payments-commission-file" />
    </Field>
    <p className="text-xs text-foreground-600">Instalments already in a locked commission batch never change: a correction goes through a variation. A draft batch holding a changed instalment is recalculated and must be sent to the agency again. The Standard 4 regulatory hold (Commission tab) still applies when commission is on.</p>
    {missing ? <p className="text-sm text-red-700" data-testid="payments-commission-missing">Fill in: {missing}</p> : null}
  </ActionModal>;
}

/** An exceptional payment (bank transfer or EFTPOS) with its evidence file; no cash. Allocation follows the ledger's priority unless an invoice is chosen. */
export function RecordPaymentModal({ q, studentId, onClose, onDone }: { q: StaffQualification; studentId: string; onClose: () => void; onDone: Done }) {
  const open = (q.plan?.instalments ?? []).filter((i) => i.invoiceId && i.balanceCents > 0);
  const [amount, setAmount] = useState(""); const [paidOn, setPaidOn] = useState(today()); const [method, setMethod] = useState<"bank_transfer" | "eftpos">("bank_transfer");
  const [reference, setReference] = useState(""); const [note, setNote] = useState(""); const [invoiceId, setInvoiceId] = useState(""); const [file, setFile] = useState<File | null>(null);
  const cents = parseMoney(amount);
  return <ActionModal title={`Record payment · ${q.courseCode ?? "Qualification"}`} submit="Record payment" onClose={onClose}
    ready={cents !== null && cents >= 50 && Boolean(paidOn) && Boolean(reference.trim()) && Boolean(file)}
    run={async () => {
      const evidencePath = await uploadPaymentEvidence(studentId, file!);
      const r = await recordStaffPayment({ enrolmentId: q.enrolmentId, amountCents: cents!, paidOn, method, reference: reference.trim(), evidencePath,
        evidenceNote: note.trim() || undefined, invoiceId: invoiceId || null });
      onDone(`Payment of ${money(cents)} recorded${r.receiptNumber ? `: receipt ${r.receiptNumber}` : ""}.`); return "";
    }}>
    <p className="rounded-md border border-background-200 bg-background-100 p-2 text-xs text-foreground-700">Only by exception: students pay by card in Fees & payments or through the pay link.
      Staff record a bank transfer or an EFTPOS payment with its evidence. Cash is not accepted.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Method" required><Select value={method} onChange={(e) => setMethod(e.target.value as "bank_transfer" | "eftpos")}>
        <option value="bank_transfer">Bank transfer</option><option value="eftpos">EFTPOS</option></Select></Field>
      <Field label="Date received" required><TextInput type="date" value={paidOn} max={today()} onChange={(e) => setPaidOn(e.target.value)} /></Field>
      <Field label="Amount received" required hint="A part payment is fine; more than owed becomes Qualification credit."><TextInput inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="payments-record-amount" /></Field>
      <Field label="Bank or EFTPOS reference" required><TextInput value={reference} maxLength={200} onChange={(e) => setReference(e.target.value)} /></Field>
    </div>
    <Field label="Apply first to" hint="Otherwise the ledger's order: overdue tuition oldest first, current tuition, other fees, late fees."><Select value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)}>
      <option value="">The ledger's order</option>
      {open.map((i) => <option key={i.id} value={i.invoiceId!}>{i.invoiceNumber} · {i.kind === "charge" ? i.label : `Instalment ${i.n}`} · due {day(i.payBy)} · {money(i.balanceCents)} owing</option>)}</Select></Field>
    <Field label="Evidence (bank statement line or EFTPOS receipt)" required>
      <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block text-sm" data-testid="payments-evidence" />
    </Field>
    <Field label="Evidence note"><TextInput value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></Field>
  </ActionModal>;
}

/** Offer bank transfer to the student by exception (bank details on the invoices), or take it away. */
export function BankTransferModal({ plan, onClose, onDone }: { plan: StaffPlan; onClose: () => void; onDone: Done }) {
  const [reason, setReason] = useState(""); const allow = !plan.bankTransferAllowed;
  return <ActionModal title={allow ? "Allow bank transfer" : "Stop offering bank transfer"} submit={allow ? "Allow bank transfer" : "Stop offering it"} ready={!allow || Boolean(reason.trim())}
    onClose={onClose} run={async () => { await setBankTransfer(plan.id, allow, reason.trim()); onDone(allow ? "Bank transfer is offered to the student." : "Bank transfer is no longer offered."); return ""; }}>
    <p className="text-sm text-foreground-700">{allow ? "Exceptional: students normally pay by card. The bank details are then shown to the student for this plan." : `Offered since: ${plan.bankTransferReason ?? "—"}`}</p>
    {allow ? <Field label="Reason" required><TextInput value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /></Field> : null}
  </ActionModal>;
}

/** A contractual non-tuition charge on an active plan (its own invoice). */
export function ChargeModal({ plan, onClose, onDone }: { plan: StaffPlan; onClose: () => void; onDone: Done }) {
  const [description, setDescription] = useState(""); const [amount, setAmount] = useState(""); const [due, setDue] = useState(today());
  const [gst, setGst] = useState<"gst_free" | "inclusive">("gst_free"); const [feeType, setFeeType] = useState("other");
  const cents = parseMoney(amount);
  return <ActionModal title="Create invoice for a charge" submit="Create invoice" ready={Boolean(description.trim()) && cents !== null && cents >= 50 && Boolean(due)} onClose={onClose}
    run={async () => { const r = await createPlanCharge({ planId: plan.id, description: description.trim(), amountCents: cents!, dueDate: due, gst, feeType });
      onDone(r.requested ? "Charge sent to the CEO for approval: it is added and invoiced when the CEO approves." : "Invoice created."); return ""; }}>
    <Field label="What it is for" required hint="For example: Replacement ID card"><TextInput value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} /></Field>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Amount" required><TextInput inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      <Field label="Due date" required><TextInput type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      <Field label="GST (this line)"><Select value={gst} onChange={(e) => setGst(e.target.value as "gst_free" | "inclusive")}><option value="gst_free">GST-free</option><option value="inclusive">Taxable (GST included)</option></Select></Field>
      <Field label="Fee type"><Select value={feeType} onChange={(e) => setFeeType(e.target.value)}><option value="other">Other</option><option value="materials">Materials</option><option value="enrolment">Enrolment</option><option value="oshc">OSHC</option></Select></Field>
    </div>
    {cents !== null && gst === "inclusive" ? <p className="text-xs text-foreground-600">GST included: {money(Math.round(cents / 11))}</p> : null}
  </ActionModal>;
}

/** INITIAL-FEES part 2 (owner 2026-12-11): Admin / RTO Manager add a fee to the Qualification. From the fee library: the library's amount
 *  (never typed), invoiced at once. A custom fee: name, amount and GST typed; it waits for the RTO Manager or CEO before it is invoiced. */
const plusDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export function RaiseFeeModal({ q, feeTypes, onClose, onDone }: { q: StaffQualification; feeTypes: FeeTypeOption[]; onClose: () => void; onDone: Done }) {
  const hasLibrary = feeTypes.length > 0;
  const [mode, setMode] = useState<"library" | "custom">(hasLibrary ? "library" : "custom");
  const [feeTypeId, setFeeTypeId] = useState(""); const [reason, setReason] = useState(""); const [due, setDue] = useState(() => plusDays(today(), 14));
  const [name, setName] = useState(""); const [amount, setAmount] = useState(""); const [gst, setGst] = useState<"gst_free" | "inclusive">("gst_free");
  const t = feeTypes.find((f) => f.id === feeTypeId);
  const cents = parseMoney(amount);
  const dueOk = Boolean(due) && due >= today();
  const ready = Boolean(reason.trim()) && dueOk && (mode === "library" ? Boolean(t) : Boolean(name.trim()) && cents !== null && cents > 0);
  return <ActionModal title={`Add fee · ${q.courseCode ?? "Qualification"}`} submit={mode === "library" ? "Add and invoice" : "Send for approval"} ready={ready} onClose={onClose}
    run={async () => {
      if (mode === "library") {
        const r = await financeRpc<FeeCharge>("finance_fee_admin", "raise", { feeTypeId, enrolmentId: q.enrolmentId, reason: reason.trim(), dueDate: due });
        onDone(`Fee added and invoiced${r?.invoiceNumber ? `: invoice ${r.invoiceNumber}` : ""}. The student is told and can pay it in Fees & payments.`);
      } else {
        await financeRpc<FeeCharge>("finance_fee_admin", "raise_custom", { enrolmentId: q.enrolmentId, name: name.trim(), amountCents: cents, gst, reason: reason.trim(), dueDate: due });
        onDone("Custom fee saved: it waits for the RTO Manager or CEO to approve it. It is invoiced to the student once approved.");
      }
      return "";
    }}>
    <fieldset className="space-y-1.5" data-testid="payments-fee-mode"><legend className="mb-1 text-sm font-semibold text-foreground-800">Which fee</legend>
      <label className={`flex items-start gap-2 text-sm ${hasLibrary ? "" : "cursor-not-allowed opacity-50"}`}>
        <input type="radio" name="fee-mode" value="library" className="mt-1" checked={mode === "library"} disabled={!hasLibrary} onChange={() => setMode("library")} data-testid="payments-fee-mode-library" />
        <span>From the fee library<span className="block text-xs text-foreground-600">{hasLibrary ? "The library's amount. Invoiced to the student at once, no approval needed."
          : "Add a fee to the fee library first (Finance › Payments › Fees)"}</span></span></label>
      <label className="flex items-start gap-2 text-sm">
        <input type="radio" name="fee-mode" value="custom" className="mt-1" checked={mode === "custom"} onChange={() => setMode("custom")} data-testid="payments-fee-mode-custom" />
        <span>Custom fee<span className="block text-xs text-foreground-600">Type the name, amount and GST. The RTO Manager or CEO approves it before it is invoiced.</span></span></label>
    </fieldset>
    {mode === "library" ? <>
      <Field label="Fee" required><Select value={feeTypeId} onChange={(e) => setFeeTypeId(e.target.value)} data-testid="payments-fee-type"><option value="">Choose a fee from the library</option>
        {feeTypes.map((f) => <option key={f.id} value={f.id}>{f.name} · {money(f.amountCents)}</option>)}</Select></Field>
      {t ? <p className="text-xs text-foreground-600">Amount from the library: <strong>{money(t.amountCents)}</strong> (not editable). It is invoiced to the student as soon as you add it.</p> : null}
    </> : <>
      <Field label="Fee name" required hint="For example: Replacement certificate"><TextInput value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="payments-fee-name" /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Amount" required hint="Up to $100,000.00."><TextInput inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="payments-fee-amount" /></Field>
        <Field label="GST"><Select value={gst} onChange={(e) => setGst(e.target.value as "gst_free" | "inclusive")} data-testid="payments-fee-gst">
          <option value="gst_free">GST free</option><option value="inclusive">GST inclusive</option></Select></Field>
      </div>
      {cents !== null && gst === "inclusive" ? <p className="text-xs text-foreground-600">GST included: {money(Math.round(cents / 11))}</p> : null}
      <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-950">A custom fee waits for the RTO Manager or CEO to approve it. It is invoiced to the student only once approved.</p>
    </>}
    <Field label="Reason" required><TextArea rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="payments-fee-reason" /></Field>
    <Field label="Due date" required hint="Not in the past. 14 days from today unless you change it."><TextInput type="date" value={due} min={today()} onChange={(e) => setDue(e.target.value)} data-testid="payments-fee-due" /></Field>
    {due && !dueOk ? <p className="text-xs text-red-700">The due date cannot be in the past.</p> : null}
  </ActionModal>;
}

/** Ask for a fee waiver (or a reversal of a fee charged in error); one approval by the RTO Manager or CEO. A pending fee is simply withdrawn. */
export function FeeDecisionModal({ fee, mode, onClose, onDone }: { fee: FeeCharge; mode: "waive" | "reverse"; onClose: () => void; onDone: Done }) {
  const [reason, setReason] = useState("");
  const pending = fee.status === "pending";
  return <ActionModal title={pending ? `Withdraw ${fee.name}` : mode === "waive" ? `Request a waiver · ${fee.name}` : `Reverse ${fee.name} (charged in error)`}
    submit={pending ? "Withdraw the fee" : "Ask for approval"} ready={Boolean(reason.trim())} onClose={onClose}
    run={async () => { await financeRpc("finance_fee_admin", mode, { id: fee.id, reason: reason.trim() }); onDone(pending ? "Fee withdrawn." : "Request sent to the RTO Manager or CEO."); return ""; }}>
    <p className="text-sm text-foreground-700">{fee.name} · {money(fee.amountCents)}{fee.invoiceNumber ? ` · invoice ${fee.invoiceNumber}` : ""}.
      {pending ? " It has not been charged yet: it is cancelled at once." : " Until it is approved the fee stays charged; a paid fee becomes credit when waived."}</p>
    <Field label="Reason" required><TextArea rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
  </ActionModal>;
}

/** A temporary hold: warnings and new late fees pause until it ends (the remaining working days resume then). */
export function HoldModal({ q, onClose, onDone }: { q: StaffQualification; onClose: () => void; onDone: Done }) {
  const [until, setUntil] = useState(""); const [reason, setReason] = useState("");
  return <ActionModal title={`Place a hold · ${q.courseCode ?? "Qualification"}`} submit="Place hold" ready={Boolean(until) && Boolean(reason.trim())} onClose={onClose}
    run={async () => { await financeRpc("finance_hold_admin", "place", { enrolmentId: q.enrolmentId, until, reason: reason.trim() }); onDone("Hold placed."); return ""; }}>
    <p className="text-sm text-foreground-700">Overdue warnings and new late fees pause until the hold ends; what is owed stays owed. A new hold replaces the current one.</p>
    <Field label="Hold until" required><TextInput type="date" value={until} min={today()} onChange={(e) => setUntil(e.target.value)} /></Field>
    <Field label="Reason" required><TextArea rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
  </ActionModal>;
}

/** A refund request: the RTO Manager assesses it, the CEO approves, the Accountant pays it (Finance › Payments › Refunds). */
// REFUND-RULES-2: also for an application with no Qualification yet (before the induction); the database calculates the amount.
export function RefundModal({ q, application, onClose, onDone }: { q?: StaffQualification; application?: { applicationId: string; label: string; studentId: string }; onClose: () => void; onDone: Done }) {
  const [amount, setAmount] = useState(q && q.creditCents > 0 ? centsToInput(q.creditCents) : ""); const [reason, setReason] = useState("");
  const cents = amount.trim() ? parseMoney(amount) : null;
  const target = q ? { enrolmentId: q.enrolmentId } : { applicationId: application?.applicationId };
  return <ActionModal title={`Refund request · ${q ? q.courseCode ?? "Qualification" : `application ${application?.label ?? ""}`}`} submit="Open refund request" ready={Boolean(reason.trim()) && (!amount.trim() || (cents !== null && cents > 0))} onClose={onClose}
    run={async () => { await financeRpc("finance_refund_admin", "create", { ...target, amountCents: cents, reason: reason.trim() }); onDone("Refund request opened: the RTO Manager assesses it."); return ""; }}>
    <p className="text-sm text-foreground-700">{q ? <>Qualification credit now: {money(q.creditCents)}{q.reservedCents > 0 ? ` (${money(q.reservedCents)} already reserved)` : ""}. </> : "No Qualification yet: the refund is calculated from what was paid for the application. "}The RTO Manager assesses the amount and the CEO approves it.</p>
    <Field label="Amount asked for" hint="Leave empty when the student did not name an amount."><TextInput inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
    <Field label="Reason" required><TextArea rows={3} maxLength={4000} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
  </ActionModal>;
}

/** A reason for a bulk exclusion on a draft. */
export function ReasonModal({ title, submit, intro, onClose, run }: { title: string; submit: string; intro: string; onClose: () => void; run: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState("");
  return <ActionModal title={title} submit={submit} ready={Boolean(reason.trim())} onClose={onClose} run={async () => { await run(reason.trim()); return ""; }}>
    <p className="text-sm text-foreground-700">{intro}</p>
    <Field label="Reason" required><TextInput value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /></Field>
  </ActionModal>;
}
