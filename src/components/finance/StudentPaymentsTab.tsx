// STUDENT-PAYMENTS (owner 2026-12-09): Student drawer › Payments (Admins and RTO Managers). Each Qualification's plan: the lines (course
// fee, offer discount, "Paid: initial deposit", concession, total payable), every instalment with its status and invoice (PDF, email,
// reminder), Edit plan (amounts, dates, added / removed instalments, total; a reduction needs a concession type and reason; the sum must
// balance; CoE 50% up front needs the student's choice), Record payment / refund, Create invoice, and the plan history.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { Badge, Button, Card, Field, Modal, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import {
  createCharge, downloadInvoice, downloadReceipt, emailInvoice, generatePlan, recordPayment, recordRefund, savePlan, sendReminder, studentPayments,
  type PlanChange, type PlanInstalment, type PlanPayment, type StudentPayments, type StudentPlan,
} from "@/lib/studentPayments";
import {
  CONCESSION_TYPES, INSTALMENT_STATUS, PAYMENT_METHODS, PLAN_STATUS, amountEditable, centsToInput, concessionFor, concessionLabel, methodLabel, money,
  nextDueDate, outOfOrder, parseMoney, planDifference, prepaidCheck, spreadDifference, type ConcessionType, type EditRow, type PaymentMethod,
} from "@/lib/studentPaymentsRules";

const day = (value: string | null | undefined) => (value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { dateStyle: "medium" }) : "—");
const when = (value: string | null | undefined) => (value ? new Date(value).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" }) : "—");
const melbourneToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne" }).format(new Date());
const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

export default function StudentPaymentsTab({ studentId }: { studentId: string }) {
  const [data, setData] = useState<StudentPayments | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => studentPayments(studentId).then((d) => { setData(d); setError(""); }).catch((e) => setError(errorText(e, "Payments could not be loaded."))), [studentId]);
  useEffect(() => { void load(); }, [load]);
  if (error && !data) return <p role="alert" className="rounded-lg border border-background-300 p-3 text-sm text-foreground-700">{error}</p>;
  if (!data) return <LoadingState label="Loading payments…" />;
  const noPlan = data.qualifications.filter((q) => !q.hasPlan && ["tentative", "active"].includes(q.status));
  return <div className="space-y-5" data-testid="student-payments">
    {noPlan.map((q) => <GeneratePlanCard key={q.enrolmentId} q={q} onDone={load} />)}
    {data.plans.length === 0 && noPlan.length === 0 ? <Card className="p-4 text-sm text-foreground-600">No payment plan yet. A plan is generated from the course plan when the induction is recorded.</Card> : null}
    {data.plans.map((p) => <PlanCard key={p.id} plan={p} onChanged={load} />)}
  </div>;
}

function GeneratePlanCard({ q, onDone }: { q: StudentPayments["qualifications"][number]; onDone: () => void }) {
  const [start, setStart] = useState(q.inductedOn ?? ""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const go = async () => { setBusy(true); setError(""); try { await generatePlan(q.enrolmentId, start); onDone(); } catch (e) { setError(errorText(e, "The plan could not be generated.")); } finally { setBusy(false); } };
  return <Card className="p-4" data-testid="payments-generate">
    <p className="font-semibold text-foreground-900">{q.courseCode} {q.courseTitle} · no payment plan</p>
    <p className="text-sm text-foreground-600">{q.inductedOn ? `Inducted ${day(q.inductedOn)}. ` : "Not inducted yet: the plan is generated when the induction is recorded. "}
      Generate it now from the course plan: monthly instalments from the first due date.</p>
    <div className="mt-3 flex flex-wrap items-end gap-3">
      <Field label="First due date"><TextInput type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
      <Button onClick={() => void go()} disabled={busy || !start} icon="ri-calendar-check-line">{busy ? "Generating…" : "Generate from the course plan"}</Button>
    </div>
    {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}
  </Card>;
}

function StatusBadge({ status }: { status: string }) {
  const s = INSTALMENT_STATUS[status as keyof typeof INSTALMENT_STATUS];
  return <Badge tone={s?.tone ?? "muted"}>{s?.label ?? status}</Badge>;
}

function PlanLines({ plan }: { plan: StudentPlan }) {
  const l = plan.lines;
  const row = (label: string, value: string, extra?: ReactNode, strong = false) => <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-background-100 py-1 text-sm">
    <span className={strong ? "font-semibold" : "text-foreground-700"}>{label}{extra ? <span className="ml-2 text-xs text-foreground-500">{extra}</span> : null}</span>
    <span className={strong ? "font-semibold" : ""}>{value}</span></div>;
  return <div className="rounded-lg border border-background-200 p-3" data-testid="payments-lines">
    {row("Course fee", money(l.courseFeeCents), l.gstCents > 0 ? `incl. GST ${money(l.gstCents)}` : "GST-free")}
    {l.discountCents > 0 ? row("Offer letter discount", `-${money(l.discountCents)}`) : null}
    {l.depositCents > 0 ? row("Paid: initial deposit", `-${money(l.depositCents)}`, <>{l.depositPaidAt ? `paid ${day(l.depositPaidAt)}` : ""}{l.depositReceiptUrl
      ? <> · <a className="text-primary-700 hover:underline" href={l.depositReceiptUrl} target="_blank" rel="noreferrer">Stripe receipt</a></> : null}</>) : null}
    {l.concessionCents > 0 ? row(concessionLabel(l.concessionType), `-${money(l.concessionCents)}`, l.concessionReason ?? undefined) : null}
    {row("Total payable", money(l.totalPayableCents), undefined, true)}
    {l.chargesCents > 0 ? row("Other charges", money(l.chargesCents)) : null}
    {row("Paid on the plan", money(l.paidCents))}
    {row("Balance", money(l.balanceCents), l.overdueCents > 0 ? `${money(l.overdueCents)} overdue` : undefined, true)}
    {l.creditCents > 0 ? row("Credit (applied to the next instalment)", money(l.creditCents)) : null}
  </div>;
}

function PlanCard({ plan, onChanged }: { plan: StudentPlan; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [paying, setPaying] = useState(false); const [charging, setCharging] = useState(false); const [refunding, setRefunding] = useState<PlanPayment | null>(null);
  const [message, setMessage] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState<string | null>(null);
  const ps = PLAN_STATUS[plan.status] ?? { label: plan.status, tone: "muted" as const };
  const act = async (key: string, run: () => Promise<unknown>, done: string) => {
    setBusy(key); setError(""); setMessage("");
    try { await run(); setMessage(done); onChanged(); } catch (e) { setError(errorText(e, "That did not work.")); } finally { setBusy(null); }
  };
  const canEdit = !["cancelled", "awaiting_signature"].includes(plan.status);
  return <Card className="space-y-4 p-4" data-testid="payment-plan-card">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="font-heading text-[15px] font-semibold text-foreground-900">{plan.courseCode} {plan.courseTitle} <Badge tone={ps.tone}>{ps.label}</Badge></p>
        <p className="text-sm text-foreground-600">{[plan.planName, plan.enrolmentType ? `${plan.enrolmentType}${plan.coeNumber ? ` ${plan.coeNumber}` : ""}` : "",
          plan.courseStartDate ? `course starts ${day(plan.courseStartDate)}` : "", `version ${plan.version}`, plan.pausedOn ? `on hold since ${day(plan.pausedOn)}` : ""].filter(Boolean).join(" · ")}</p>
      </div>
      {!editing ? <div className="flex flex-wrap gap-2">
        {canEdit ? <Button size="sm" variant="outline" icon="ri-edit-line" onClick={() => setEditing(true)} data-testid="payments-edit">Edit plan</Button> : null}
        <Button size="sm" icon="ri-hand-coin-line" onClick={() => setPaying(true)} data-testid="payments-record">Record payment</Button>
        {plan.status !== "cancelled" ? <Button size="sm" variant="outline" icon="ri-file-add-line" onClick={() => setCharging(true)}>Create invoice</Button> : null}
      </div> : null}
    </div>
    {message ? <p role="status" className="rounded-md bg-primary-50 p-2 text-sm text-primary-800">{message}</p> : null}
    {error ? <p role="alert" className="rounded-md border border-red-200 p-2 text-sm text-red-700">{error}</p> : null}
    <PlanLines plan={plan} />
    {editing ? <PlanEditor plan={plan} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); setMessage("Plan saved as a new version."); onChanged(); }} />
      : <InstalmentTable plan={plan} busy={busy}
          onPdf={(i) => void act(`pdf-${i.id}`, () => downloadInvoice(i.invoiceId!), `Invoice ${i.invoiceNumber} downloaded.`)}
          onEmail={(i) => void act(`email-${i.id}`, () => emailInvoice(i.invoiceId!), `Invoice ${i.invoiceNumber} emailed to the student.`)}
          onRemind={(i) => void act(`remind-${i.id}`, () => sendReminder(i.id), "Reminder sent (portal notice and email).")} />}
    <PaymentsList plan={plan} onReceipt={(p) => void act(`receipt-${p.id}`, () => downloadReceipt(p.id), "Receipt downloaded.")} onRefund={setRefunding} />
    <History plan={plan} />
    {paying ? <RecordPaymentModal plan={plan} onClose={() => setPaying(false)} onDone={(r) => { setPaying(false); setMessage(r); onChanged(); }} /> : null}
    {charging ? <CreateInvoiceModal plan={plan} onClose={() => setCharging(false)} onDone={() => { setCharging(false); setMessage("Invoice created and added to the plan."); onChanged(); }} /> : null}
    {refunding ? <RefundModal payment={refunding} onClose={() => setRefunding(null)} onDone={() => { setRefunding(null); setMessage("Refund recorded."); onChanged(); }} /> : null}
  </Card>;
}

function InstalmentTable({ plan, busy, onPdf, onEmail, onRemind }: { plan: StudentPlan; busy: string | null;
  onPdf: (i: PlanInstalment) => void; onEmail: (i: PlanInstalment) => void; onRemind: (i: PlanInstalment) => void }) {
  const open = (s: string) => ["due", "overdue", "partially_paid", "upcoming"].includes(s);
  return <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="payments-instalments">
    <thead className="text-left text-xs uppercase tracking-wide text-foreground-600"><tr>
      <th className="py-1.5 pr-2">#</th><th className="pr-2">Due</th><th className="pr-2 text-right">Amount</th><th className="pr-2 text-right">Paid</th>
      <th className="pr-2 text-right">Balance</th><th className="pr-2">Status</th><th className="pr-2">Invoice</th><th /></tr></thead>
    <tbody>{plan.instalments.filter((i) => i.status !== "cancelled" || i.paidCents > 0).map((i) => <tr key={i.id} className="border-t border-background-100" data-testid="payments-instalment-row">
      <td className="py-1.5 pr-2">{i.kind === "charge" ? <span title={i.label ?? ""}>{i.label}</span> : i.n}</td>
      <td className="pr-2">{day(i.payBy)}{i.payBy !== i.dueDate ? <span className="block text-xs text-foreground-500">was {day(i.dueDate)}</span> : null}</td>
      <td className="pr-2 text-right">{money(i.amountCents)}</td><td className="pr-2 text-right">{i.paidCents ? money(i.paidCents) : "—"}</td>
      <td className="pr-2 text-right">{i.balanceCents ? money(i.balanceCents) : "—"}</td>
      <td className="pr-2"><StatusBadge status={i.status} /></td>
      <td className="pr-2 font-mono text-xs">{i.invoiceNumber ?? "—"}</td>
      <td className="whitespace-nowrap text-right">{i.invoiceId ? <>
        <button type="button" className="mr-2 text-xs font-semibold text-primary-700 hover:underline disabled:opacity-50" disabled={busy === `pdf-${i.id}`} onClick={() => onPdf(i)}>PDF</button>
        <button type="button" className="mr-2 text-xs font-semibold text-primary-700 hover:underline disabled:opacity-50" disabled={busy === `email-${i.id}`} onClick={() => onEmail(i)}>Email</button>
        {open(i.status) && i.balanceCents > 0 && plan.status !== "on_hold" ? <button type="button" className="text-xs font-semibold text-primary-700 hover:underline disabled:opacity-50"
          disabled={busy === `remind-${i.id}`} onClick={() => onRemind(i)} data-testid="payments-remind">Send reminder now</button> : null}
      </> : null}</td>
    </tr>)}</tbody></table></div>;
}

function PlanEditor({ plan, onCancel, onSaved }: { plan: StudentPlan; onCancel: () => void; onSaved: () => void }) {
  const tuition = plan.instalments.filter((i) => i.kind === "tuition" && i.status !== "cancelled");
  const maxCents = Math.max(plan.lines.courseFeeCents - plan.lines.discountCents - plan.lines.depositCents, 0);
  const [rows, setRows] = useState<(EditRow & { text: string })[]>(() => tuition.map((i) => ({ id: i.id, amountCents: i.amountCents, dueDate: i.dueDate,
    locked: i.locked, paidCents: i.paidCents, status: i.status, text: centsToInput(i.amountCents) })));
  const [totalText, setTotalText] = useState(centsToInput(plan.lines.totalPayableCents));
  const [ctype, setCtype] = useState<ConcessionType | "">(plan.lines.concessionType ?? ""); const [creason, setCreason] = useState(plan.lines.concessionReason ?? "");
  const [reason, setReason] = useState(""); const [upfront, setUpfront] = useState(plan.upfrontChoice); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const total = parseMoney(totalText);
  const amountsOk = rows.every((r) => parseMoney(r.text) !== null);
  const diff = total === null ? 0 : planDifference(total, rows);
  const order = outOfOrder(rows);
  const conc = total === null ? 0 : concessionFor(maxCents, total);
  const pre = useMemo(() => prepaidCheck({ depositCents: plan.lines.depositCents, totalCents: total ?? 0, rows, courseStartDate: plan.courseStartDate, coe: plan.enrolmentType === "CoE" }), [plan, total, rows]);
  const tooHigh = total !== null && total > maxCents;
  const problems = [
    total === null ? "Enter the total payable." : "", tooHigh ? `The total cannot be more than the course amount (${money(maxCents)}). Add other charges with Create invoice.` : "",
    !amountsOk ? "Enter every amount (0 or more)." : "", rows.some((r) => !r.dueDate) ? "Enter every due date." : "", order >= 0 ? `Put the due dates in order (row ${order + 1}).` : "",
    diff !== 0 ? `The instalments must add up to the total payable (difference ${money(diff)}).` : "",
    conc > 0 && (!ctype || !creason.trim()) ? `The total is ${money(conc)} below the course amount: choose the concession type and enter its reason.` : "",
    pre.over && !upfront ? "More than 50% of tuition is due before the course starts: tick the student's choice or move the dates." : "",
    !reason.trim() ? "Enter the reason for the change." : "",
  ].filter(Boolean);
  const set = (k: number, patch: Partial<EditRow & { text: string }>) => setRows((rs) => rs.map((r, n) => n === k ? { ...r, ...patch, ...(patch.text !== undefined ? { amountCents: parseMoney(patch.text) ?? 0 } : {}) } : r));
  const spread = () => { if (total === null) return; const out = spreadDifference(rows, total); if (!out) { setError("The unpaid instalments cannot take the difference."); return; } setRows(out.map((r) => ({ ...r, text: centsToInput(r.amountCents) }))); };
  const add = () => setRows((rs) => [...rs, { amountCents: 0, text: "0.00", dueDate: nextDueDate(rs, plan.anchorDay, melbourneToday()), locked: false, paidCents: 0, status: "upcoming" }]);
  const save = async () => {
    if (total === null) return;
    setBusy(true); setError("");
    try {
      await savePlan({ planId: plan.id, version: plan.version, totalCents: total, instalments: rows.map((r) => ({ id: r.id, amountCents: r.amountCents, dueDate: r.dueDate })),
        concessionType: conc > 0 ? (ctype || null) : null, concessionReason: conc > 0 ? creason.trim() : "", reason: reason.trim(), upfrontChoice: upfront });
      onSaved();
    } catch (e) { setError(errorText(e, "The plan could not be saved.")); } finally { setBusy(false); }
  };
  return <div className="space-y-3 rounded-lg border border-primary-200 bg-primary-50/40 p-3" data-testid="payments-editor">
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Total payable" hint={`Course amount after discount and deposit: ${money(maxCents)}`}><TextInput inputMode="decimal" value={totalText} onChange={(e) => setTotalText(e.target.value)} data-testid="payments-total" /></Field>
      {conc > 0 ? <>
        <Field label={`Concession / waiver ${money(conc)}`} required><Select value={ctype} onChange={(e) => setCtype(e.target.value as ConcessionType)} data-testid="payments-concession-type">
          <option value="">Choose the type</option>{CONCESSION_TYPES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select></Field>
        <Field label="Concession reason" required><TextInput value={creason} maxLength={1000} onChange={(e) => setCreason(e.target.value)} data-testid="payments-concession-reason" /></Field>
      </> : null}
    </div>
    <table className="w-full text-sm"><thead className="text-left text-xs uppercase tracking-wide text-foreground-600"><tr><th className="py-1">#</th><th>Due date</th><th>Amount</th><th>Status</th><th /></tr></thead>
      <tbody>{rows.map((r, k) => <tr key={r.id ?? `new-${k}`} className="border-t border-background-100">
        <td className="py-1 pr-2">{k + 1}</td>
        <td className="pr-2"><TextInput type="date" value={r.dueDate} disabled={r.locked} onChange={(e) => set(k, { dueDate: e.target.value })} className="max-w-[11rem]" data-testid="payments-row-date" /></td>
        <td className="pr-2"><TextInput inputMode="decimal" value={r.text} disabled={!amountEditable(r)} onChange={(e) => set(k, { text: e.target.value })} className="max-w-[9rem]" data-testid="payments-row-amount" />
          {r.amountCents === 0 && amountEditable(r) ? <span className="ml-1 text-xs text-foreground-500">Waived</span> : null}</td>
        <td className="pr-2">{r.locked ? <Badge tone="success">Paid · locked</Badge> : r.paidCents > 0 ? <Badge tone="secondary">Part paid {money(r.paidCents)}</Badge> : r.status ? <StatusBadge status={r.status} /> : null}</td>
        <td className="text-right">{!r.locked && r.paidCents === 0 ? <button type="button" className="text-xs font-semibold text-red-700 hover:underline" onClick={() => setRows((rs) => rs.filter((_, n) => n !== k))}>Remove</button> : null}</td>
      </tr>)}</tbody></table>
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <Button size="sm" variant="outline" icon="ri-add-line" onClick={add}>Add instalment</Button>
      <span className={diff === 0 ? "text-primary-800" : "font-semibold text-red-700"} data-testid="payments-difference">
        {diff === 0 ? "Balanced: the instalments add up to the total payable." : `Difference ${money(diff)} (${diff > 0 ? "still to place" : "too much"})`}</span>
      {diff !== 0 && total !== null ? <Button size="sm" variant="ghost" onClick={spread} data-testid="payments-spread">Spread the difference across unpaid instalments</Button> : null}
    </div>
    {pre.over ? <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm" data-testid="payments-50">
      <p>ESOS / National Code: {money(pre.prepaidCents)} of {money(pre.tuitionCents)} tuition (more than 50%) is due before the course starts on {day(plan.courseStartDate)}.</p>
      <label className="mt-1 flex items-center gap-2"><input type="checkbox" checked={upfront} onChange={(e) => setUpfront(e.target.checked)} /> Student chose to pay more than 50% up front</label>
    </div> : null}
    <Field label="Reason for the change" required hint="Kept in the plan history with who and when."><TextArea rows={2} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} data-testid="payments-reason" /></Field>
    {problems.length ? <ul className="list-disc pl-5 text-xs text-foreground-600">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    <div className="flex gap-2"><Button onClick={() => void save()} disabled={busy || problems.length > 0} data-testid="payments-save">{busy ? "Saving…" : "Save as new version"}</Button>
      <Button variant="outline" onClick={onCancel}>Cancel</Button></div>
    <p className="text-xs text-foreground-500">Paid instalments are locked. Saving voids and reissues only the invoices of instalments whose amount or date changed.</p>
  </div>;
}

function PaymentsList({ plan, onReceipt, onRefund }: { plan: StudentPlan; onReceipt: (p: PlanPayment) => void; onRefund: (p: PlanPayment) => void }) {
  const list = plan.payments ?? [];
  if (!list.length) return null;
  return <div><h3 className="mb-1 text-sm font-semibold">Payments</h3><ul className="divide-y divide-background-100 text-sm" data-testid="payments-list">
    {list.map((p) => <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
      <span>{day(p.paidAt)} · <strong>{money(p.amountCents)}</strong> · {methodLabel(p.method)}{p.reference ? ` · ${p.reference}` : ""}{p.receiptNumber ? ` · receipt ${p.receiptNumber}` : ""}
        {p.refundedCents > 0 ? <span className="ml-1 text-red-700">· refunded {money(p.refundedCents)}</span> : null}
        <span className="block text-xs text-foreground-500">{p.allocations.map((a) => `${a.invoiceNumber}: ${money(a.amountCents)}`).join(" · ")}{p.unallocatedCents > 0 ? ` · credit ${money(p.unallocatedCents)}` : ""}</span></span>
      <span className="whitespace-nowrap">
        {p.receiptNumber ? <button type="button" className="mr-3 text-xs font-semibold text-primary-700 hover:underline" onClick={() => onReceipt(p)}>Receipt PDF</button> : null}
        {p.receiptUrl ? <a className="mr-3 text-xs font-semibold text-primary-700 hover:underline" href={p.receiptUrl} target="_blank" rel="noreferrer">Stripe receipt</a> : null}
        {p.netCents > 0 ? <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => onRefund(p)}>Record refund</button> : null}
      </span></li>)}</ul></div>;
}

const changeText = (c: PlanChange) => {
  const v = (x: unknown) => { const o = (x ?? {}) as { amountCents?: number; dueDate?: string; cents?: number; type?: string }; return [o.amountCents !== undefined ? money(o.amountCents) : o.cents !== undefined ? money(o.cents) : "", o.dueDate ? day(o.dueDate) : "", o.type ? concessionLabel(o.type) : ""].filter(Boolean).join(" ") || "—"; };
  switch (c.field) {
    case "totalPayable": return `Total payable ${money(c.old as number)} → ${money(c.new as number)}`;
    case "concession": return `Concession ${v(c.old)} → ${v(c.new)}`;
    case "changed": return `Instalment ${v(c.old)} → ${v(c.new)}`;
    case "added": return `Instalment added: ${v(c.new)}`;
    case "removed": return `Instalment removed: ${v(c.old)}`;
    case "charge": return `Invoice added: ${v(c.new)}`;
    case "dueDate": return `Due date ${day(c.old as string)} → ${day(c.new as string)}`;
    case "upfrontChoice": return `Student chose more than 50% up front: ${c.new ? "yes" : "no"}`;
    case "cancelled": return `${c.instalments ?? 0} future instalment(s) cancelled (${money(c.cents ?? 0)})`;
    default: return c.field;
  }
};

function History({ plan }: { plan: StudentPlan }) {
  if (!plan.versions.length) return null;
  return <details className="text-sm" data-testid="payments-history"><summary className="cursor-pointer font-semibold">Plan history ({plan.versions.length} version{plan.versions.length === 1 ? "" : "s"})</summary>
    <ol className="mt-2 space-y-2">{plan.versions.map((v) => <li key={v.version} className="rounded-md border border-background-200 p-2">
      <p><strong>Version {v.version}</strong> · {when(v.at)} · {v.by ?? "System"}</p><p className="text-foreground-700">{v.reason}</p>
      {v.changes.length ? <ul className="mt-1 list-disc pl-5 text-xs text-foreground-600">{v.changes.map((c, k) => <li key={k}>{changeText(c)}</li>)}</ul> : null}
    </li>)}</ol>
    {plan.voidedInvoices.length ? <p className="mt-2 text-xs text-foreground-500">Voided invoices: {plan.voidedInvoices.map((v) => `${v.number} (${money(v.totalCents)})`).join(", ")}</p> : null}
  </details>;
}

function RecordPaymentModal({ plan, onClose, onDone }: { plan: StudentPlan; onClose: () => void; onDone: (message: string) => void }) {
  const open = plan.instalments.filter((i) => i.balanceCents > 0);
  const [amount, setAmount] = useState(open[0] ? centsToInput(open[0].balanceCents) : ""); const [paidOn, setPaidOn] = useState(melbourneToday());
  const [method, setMethod] = useState<Exclude<PaymentMethod, "stripe">>("bank_transfer"); const [reference, setReference] = useState(""); const [note, setNote] = useState("");
  const [instalmentId, setInstalmentId] = useState(open[0]?.id ?? ""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const cents = parseMoney(amount); const owing = plan.instalments.reduce((s, i) => s + i.balanceCents, 0);
  const save = async () => {
    if (cents === null) return; setBusy(true); setError("");
    try {
      const r = await recordPayment({ planId: plan.id, amountCents: cents, paidOn, method, reference: reference.trim(), note: note.trim(), instalmentId: instalmentId || null });
      onDone(`Payment of ${money(cents)} recorded${r.receiptNumber ? `: receipt ${r.receiptNumber}` : ""}.`);
    } catch (e) { setError(errorText(e, "The payment could not be recorded.")); setBusy(false); }
  };
  return <Modal open title="Record payment" onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button>
    <Button onClick={() => void save()} disabled={busy || cents === null || cents < 50 || !paidOn} data-testid="payments-record-save">{busy ? "Saving…" : "Record payment"}</Button></>}>
    <div className="space-y-3">
      <Field label="Apply first to"><Select value={instalmentId} onChange={(e) => setInstalmentId(e.target.value)}>
        <option value="">The next instalment due</option>{open.map((i) => <option key={i.id} value={i.id}>{i.kind === "charge" ? i.label : `Instalment ${i.n}`} · due {day(i.payBy)} · {money(i.balanceCents)} owing</option>)}</Select></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Amount received" required hint={cents !== null && cents > owing ? `More than the ${money(owing)} owing: the rest is credit for the next instalment.` : "A part payment is fine."}>
          <TextInput inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="payments-record-amount" /></Field>
        <Field label="Date received" required><TextInput type="date" value={paidOn} max={melbourneToday()} onChange={(e) => setPaidOn(e.target.value)} /></Field>
        <Field label="Method" required><Select value={method} onChange={(e) => setMethod(e.target.value as Exclude<PaymentMethod, "stripe">)}>
          {(Object.keys(PAYMENT_METHODS) as PaymentMethod[]).filter((m) => m !== "stripe").map((m) => <option key={m} value={m}>{PAYMENT_METHODS[m]}</option>)}</Select></Field>
        <Field label="Reference" required={method === "bank_transfer" || method === "card_reception"} hint="Bank or card receipt reference"><TextInput value={reference} maxLength={200} onChange={(e) => setReference(e.target.value)} /></Field>
      </div>
      <Field label="Note"><TextInput value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></Field>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}

function RefundModal({ payment, onClose, onDone }: { payment: PlanPayment; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(centsToInput(payment.netCents)); const [on, setOn] = useState(melbourneToday()); const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const cents = parseMoney(amount);
  const save = async () => {
    if (cents === null) return; setBusy(true); setError("");
    try { await recordRefund({ paymentId: payment.id, amountCents: cents, refundedOn: on, reason: reason.trim() }); onDone(); } catch (e) { setError(errorText(e, "The refund could not be recorded.")); setBusy(false); }
  };
  return <Modal open title="Record refund" onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button>
    <Button onClick={() => void save()} disabled={busy || cents === null || cents <= 0 || cents > payment.netCents || !reason.trim()}>{busy ? "Saving…" : "Record refund"}</Button></>}>
    <div className="space-y-3">
      <p className="text-sm text-foreground-700">{money(payment.amountCents)} received {day(payment.paidAt)} ({methodLabel(payment.method)}). Up to {money(payment.netCents)} can be refunded.</p>
      {payment.method === "stripe" ? <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm">This records the refund only. Nothing is sent to Stripe: refund the card in the Stripe dashboard as well.</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Amount refunded" required><TextInput inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Refund date" required><TextInput type="date" value={on} max={melbourneToday()} onChange={(e) => setOn(e.target.value)} /></Field>
      </div>
      <Field label="Reason" required><TextInput value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></Field>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}

function CreateInvoiceModal({ plan, onClose, onDone }: { plan: StudentPlan; onClose: () => void; onDone: () => void }) {
  const [description, setDescription] = useState(""); const [amount, setAmount] = useState(""); const [due, setDue] = useState(melbourneToday());
  const [gst, setGst] = useState<"gst_free" | "inclusive">("gst_free"); const [feeType, setFeeType] = useState("other"); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const cents = parseMoney(amount);
  const save = async () => {
    if (cents === null) return; setBusy(true); setError("");
    try { await createCharge({ planId: plan.id, description: description.trim(), amountCents: cents, dueDate: due, gst, feeType }); onDone(); } catch (e) { setError(errorText(e, "The invoice could not be created.")); setBusy(false); }
  };
  return <Modal open title="Create invoice" onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button>
    <Button onClick={() => void save()} disabled={busy || !description.trim() || cents === null || cents < 50 || !due}>{busy ? "Creating…" : "Create invoice"}</Button></>}>
    <div className="space-y-3">
      <Field label="What it is for" required hint="For example: Replacement ID card"><TextInput value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Amount" required><TextInput inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Due date" required><TextInput type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        <Field label="GST"><Select value={gst} onChange={(e) => setGst(e.target.value as "gst_free" | "inclusive")}><option value="gst_free">GST-free</option><option value="inclusive">Taxable (GST included)</option></Select></Field>
        <Field label="Fee type"><Select value={feeType} onChange={(e) => setFeeType(e.target.value)}><option value="other">Other</option><option value="materials">Materials</option><option value="enrolment">Enrolment</option><option value="oshc">OSHC</option></Select></Field>
      </div>
      {cents !== null && gst === "inclusive" ? <p className="text-xs text-foreground-600">GST included: {money(Math.round(cents / 11))}</p> : null}
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}
