// PAYMENT-CHARTS (owner 2026-12-09): a Qualification's ledger on Student › Fees & payments: payments (receipt, how they were allocated,
// refunded, the evidence of a staff-recorded one), invoices (tuition instalments, the initial fees invoice with its enrolment and material
// lines, late fees, other charges) with GST per line, credit notes, conditional fees with their approvals, refund requests, and every
// transaction in date order. The initial fees are non-tuition fees: they are never shown as taken off the tuition.
import { useState, type ReactNode } from "react";
import { Badge } from "@/pages/admin/components/ui";
import {
  downloadCreditNote, downloadInvoice, downloadReceipt, paymentEvidenceUrl, type FeeCharge, type PlanCreditNote, type RefundRequest, type StaffPayment,
} from "@/lib/studentPayments";
import ApprovalSteps from "./ApprovalSteps";
import { CREDIT_KIND, day, errorText, linkButton, methodName, money, statusWords, today, type Can } from "./format";
import { invoiceKind, invoiceStatus, type LedgerInvoice } from "./ledger";

function Section({ title, count, children, open = false, testId }: { title: string; count: number; children: ReactNode; open?: boolean; testId?: string }) {
  if (!count) return null;
  return <details className="rounded-lg border border-background-200 p-2 text-sm" open={open} data-testid={testId}>
    <summary className="cursor-pointer font-semibold text-foreground-900">{title} ({count})</summary>
    <div className="mt-2">{children}</div>
  </details>;
}
/** Runs a document download and reports a failure (the database's message). */
function useDoc() {
  const [busy, setBusy] = useState(""); const [error, setError] = useState("");
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setError("");
    try { await fn(); } catch (e) { setError(errorText(e, "The document could not be made.")); } finally { setBusy(""); }
  };
  return { busy, error, run };
}

export function PaymentsList({ payments }: { payments: StaffPayment[] }) {
  const d = useDoc();
  return <Section title="Payments" count={payments.length} open testId="payments-list">
    <ul className="divide-y divide-background-100">{payments.map((p) => <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
      <span>{day(p.paidAt)} · <strong>{money(p.amountCents)}</strong> · {methodName(p.method)}{p.reference ? ` · ${p.reference}` : ""}{p.receiptNumber ? ` · receipt ${p.receiptNumber}` : ""}
        {p.refundedCents > 0 ? <span className="ml-1 text-red-700">· refunded {money(p.refundedCents)}{p.refundedAt ? ` on ${day(p.refundedAt)}` : ""}</span> : null}
        {p.recordedBy ? <span className="ml-1 text-foreground-500">· recorded by {p.recordedBy}</span> : null}
        <span className="block text-xs text-foreground-500">{p.allocations.length ? p.allocations.map((a) => `${a.invoiceNumber ?? "invoice"} ${money(a.amountCents)}${a.reason ? ` (${a.reason})` : ""}`).join(" · ") : "Not allocated yet"}
          {p.unallocatedCents > 0 ? ` · credit ${money(p.unallocatedCents)}` : ""}</span>
        {p.evidenceNote || p.exception ? <span className="block text-xs text-amber-900">{[p.evidenceNote, p.exception].filter(Boolean).join(" · ")}</span> : null}</span>
      <span className="whitespace-nowrap">
        {p.receiptNumber ? <button type="button" className={`${linkButton} mr-3`} disabled={d.busy === p.id} onClick={() => void d.run(p.id, () => downloadReceipt(p.id))}>Receipt PDF</button> : null}
        {p.receiptUrl ? <a className={`${linkButton} mr-3`} href={p.receiptUrl} target="_blank" rel="noreferrer">Stripe receipt</a> : null}
        {p.evidencePath ? <button type="button" className={linkButton} onClick={() => void d.run(`e-${p.id}`, async () => { window.open(await paymentEvidenceUrl(p.evidencePath!), "_blank", "noopener"); })}>Evidence</button> : null}
      </span></li>)}</ul>
    {d.error ? <p role="alert" className="text-red-700">{d.error}</p> : null}
  </Section>;
}

export function InvoicesList({ invoices, canEmail, onEmail, open = false }: { invoices: LedgerInvoice[]; canEmail: boolean; onEmail: (invoice: LedgerInvoice) => void; open?: boolean }) {
  const d = useDoc(); const now = today();
  return <Section title="Invoices" count={invoices.length} open={open} testId="payments-invoices">
    <ul className="space-y-2">{invoices.map((i) => { const status = invoiceStatus(i, now); return <li key={i.id} className={`rounded-md border border-background-200 p-2 ${i.isVoid ? "opacity-60" : ""}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span><span className="font-mono text-xs">{i.number ?? "—"}</span> · {invoiceKind(i)}{i.description ? ` · ${i.description}` : ""} · issued {day(i.date)} · due {day(i.dueDate)}
          {" "}<Badge tone={status === "paid" || status === "credited" ? "success" : status === "overdue" ? "accent" : "muted"}>{statusWords(status)}</Badge></span>
        <span className="whitespace-nowrap">
          <button type="button" className={`${linkButton} mr-3`} disabled={d.busy === i.id} onClick={() => void d.run(i.id, () => downloadInvoice(i.id))}>PDF</button>
          {canEmail && !i.isVoid ? <button type="button" className={linkButton} onClick={() => onEmail(i)}>Email</button> : null}
        </span>
      </div>
      <table className="mt-1 w-full text-xs"><tbody>
        {i.items.map((x, n) => <tr key={n} className={x.waived ? "text-foreground-400 line-through" : ""}><td className="py-0.5 pr-2">{x.description}</td>
          <td className="pr-2 text-right text-foreground-500">{x.gstCents > 0 ? `GST ${money(x.gstCents)}` : "GST-free"}</td><td className="text-right">{money(x.totalCents)}</td></tr>)}
        <tr className="border-t border-background-100 font-semibold"><td className="py-0.5">Total</td><td /><td className="text-right">{money(i.totalCents)}</td></tr>
        <tr><td>Paid{i.creditedCents ? ` · credited ${money(i.creditedCents)}` : ""}</td><td /><td className="text-right">{money(i.paidCents)}</td></tr>
        <tr className="font-semibold"><td>Balance</td><td /><td className="text-right">{money(i.balanceCents)}</td></tr>
      </tbody></table>
    </li>; })}</ul>
    {d.error ? <p role="alert" className="text-red-700">{d.error}</p> : null}
  </Section>;
}

export function CreditNotesList({ notes, studentId }: { notes: PlanCreditNote[]; studentId: string }) {
  const d = useDoc();
  return <Section title="Credit notes" count={notes.length} testId="payments-credit-notes">
    <ul className="divide-y divide-background-100">{notes.map((c) => <li key={c.id} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
      <span><span className="font-mono text-xs">{c.number ?? "draft"}</span> · {CREDIT_KIND[c.kind] ?? c.kind} · <strong>{money(c.amountCents)}</strong> on {c.invoiceNumber ?? "—"}
        {" "}<Badge tone={c.status === "applied" ? "success" : "muted"}>{statusWords(c.status)}</Badge><span className="block text-xs text-foreground-500">{c.reason}{c.appliedAt ? ` · applied ${day(c.appliedAt)}` : ""}</span></span>
      <button type="button" className={linkButton} disabled={d.busy === c.id} onClick={() => void d.run(c.id, () => downloadCreditNote(studentId, c.id))}>PDF</button>
    </li>)}</ul>
    <p className="mt-1 text-xs text-foreground-500">Credit notes are drafted and approved in Finance › Payments › Credit notes.</p>
    {d.error ? <p role="alert" className="text-red-700">{d.error}</p> : null}
  </Section>;
}

export function FeesList({ charges, can, onAsk, onDecided, open = false }: { open?: boolean; charges: FeeCharge[]; can: Can; onAsk: (fee: FeeCharge, mode: "waive" | "reverse") => void; onDecided: () => void }) {
  return <Section title="Conditional fees" count={charges.length} open={open || charges.some((c) => c.status === "pending" || c.waiverPending)} testId="payments-fees">
    <ul className="divide-y divide-background-100">{charges.map((f) => <li key={f.id} className="py-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span>{f.name} · <strong>{money(f.amountCents)}</strong>{f.gstCents ? ` (GST ${money(f.gstCents)})` : ""} · due {day(f.dueDate)}{f.invoiceNumber ? ` · ${f.invoiceNumber}` : ""}
          {" "}<Badge tone={f.status === "charged" ? "warn" : f.status === "pending" ? "secondary" : "muted"}>{f.waiverPending ? "waiver asked" : statusWords(f.status)}</Badge>
          <span className="block text-xs text-foreground-500">{f.reason}{f.waiverReason ? ` · waiver: ${f.waiverReason}` : ""}{f.raisedBy ? ` · raised by ${f.raisedBy}` : ""}</span></span>
        {can.waiveFee && !f.waiverPending && (f.status === "charged" || f.status === "pending") ? <span className="whitespace-nowrap">
          <button type="button" className={`${linkButton} mr-3`} onClick={() => onAsk(f, "waive")}>{f.status === "pending" ? "Withdraw" : "Request waiver"}</button>
          {f.status === "charged" ? <button type="button" className={linkButton} onClick={() => onAsk(f, "reverse")}>Charged in error</button> : null}
        </span> : null}
      </div>
      <ApprovalSteps steps={f.approvals} can={can} onDecided={onDecided} />
    </li>)}</ul>
  </Section>;
}

export function RefundsList({ refunds, can, onDecided }: { refunds: RefundRequest[]; can: Can; onDecided: () => void }) {
  return <Section title="Refund requests" count={refunds.length} open={refunds.some((r) => !["completed", "rejected", "cancelled"].includes(r.status))} testId="payments-refunds">
    <ul className="divide-y divide-background-100">{refunds.map((r) => <li key={r.id} className="py-1.5">
      <p><span className="font-mono text-xs">{r.number}</span> · asked {r.requestedCents != null ? money(r.requestedCents) : "no amount given"}{r.assessedCents != null ? ` · assessed ${money(r.assessedCents)}` : ""}
        {r.approvedCents != null ? ` · approved ${money(r.approvedCents)}` : ""}{r.executedCents ? ` · paid ${money(r.executedCents)}` : ""}
        {" "}<Badge tone={r.late ? "accent" : "muted"}>{statusWords(r.status)}{r.late ? " · late" : ""}</Badge></p>
      <p className="text-xs text-foreground-500">{r.reason} · {day(r.createdAt)}{r.deadlineOn ? ` · pay by ${day(r.deadlineOn)}` : ""}</p>
      <ApprovalSteps steps={r.approvals} can={can} onDecided={onDecided} />
    </li>)}</ul>
    <p className="mt-1 text-xs text-foreground-500">The RTO Manager assesses and the Accountant pays refunds in Finance › Payments › Refunds.</p>
  </Section>;
}

/** Every money event of the Qualification in date order with the running balance (invoices raise it; payments and credit notes lower it). */
export function Transactions({ invoices, payments, notes }: { invoices: LedgerInvoice[]; payments: StaffPayment[]; notes: PlanCreditNote[] }) {
  const events = [
    ...invoices.filter((i) => !i.isVoid).map((i) => ({ at: i.date ?? "", what: `Invoice ${i.number ?? ""}${i.description ? ` · ${i.description}` : ""}`, cents: i.totalCents })),
    ...payments.map((p) => ({ at: (p.paidAt ?? "").slice(0, 10), what: `Payment${p.receiptNumber ? ` ${p.receiptNumber}` : ""} · ${methodName(p.method)}`, cents: -p.amountCents })),
    ...payments.filter((p) => p.refundedCents > 0).map((p) => ({ at: (p.refundedAt ?? p.paidAt ?? "").slice(0, 10), what: `Refund of ${p.receiptNumber ?? "a payment"}`, cents: p.refundedCents })),
    ...notes.filter((c) => c.status === "applied").map((c) => ({ at: (c.appliedAt ?? "").slice(0, 10), what: `Credit note ${c.number ?? ""} (${CREDIT_KIND[c.kind] ?? c.kind})`, cents: -c.amountCents })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  let running = 0;
  return <Section title="Transactions" count={events.length} testId="payments-transactions">
    <table className="w-full text-xs"><thead className="text-left uppercase tracking-wide text-foreground-500"><tr><th className="py-1 pr-2">Date</th><th className="pr-2">What</th>
      <th className="pr-2 text-right">Amount</th><th className="text-right">Balance</th></tr></thead>
      <tbody>{events.map((e, n) => { running += e.cents; return <tr key={n} className="border-t border-background-100"><td className="py-0.5 pr-2">{day(e.at)}</td><td className="pr-2">{e.what}</td>
        <td className={`pr-2 text-right ${e.cents < 0 ? "text-primary-800" : ""}`}>{money(e.cents)}</td><td className="text-right">{money(running)}</td></tr>; })}</tbody></table>
    <p className="mt-1 text-xs text-foreground-500">A balance below zero is credit on the Qualification.</p>
  </Section>;
}
