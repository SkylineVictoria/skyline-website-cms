// PAYMENT-CHARTS (2026-12-09): one Qualification's payment plan in the Student portal (Fees & payments): summary, the instalments with
// their status and "Pay early" for an upcoming one (its exact amount), invoices and receipts (PDF), credit notes, fees charged and the
// initial fees (non-tuition, never deducted from tuition). PlanSchedule without handlers is the agents' view-only schedule.
import type { ReactNode } from "react";
import {
  INSTALMENT_STATUS, INVOICE_STATUS, METHOD_LABEL, PLAN_STATUS, canPayCharge, ddmmyyyy, money, tsDay,
  type PortalInstalment, type PortalInvoice, type PortalPlan,
} from "@/lib/portalPayments";
import { minus } from "@/lib/scholarships";
import { overdueLabel } from "@/lib/studentPaymentsRules";

const link = "text-xs font-semibold text-primary-700 hover:underline disabled:opacity-50";
// rule-policy: technical overdue-part-paid OVERDUE-PART-PAID (client 2026-12-14): a display label only (overdue with any amount paid); no configurable value.
export const Pill = ({ status, paidCents }: { status: string; paidCents?: number | null }) => { const s = INSTALMENT_STATUS[status];
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${s?.cls ?? "bg-background-200 text-foreground-700"}`}>{overdueLabel(status, s?.label ?? status, paidCents)}</span>; };
const Sub = ({ title, children }: { title: string; children: ReactNode }) => <div className="mt-4"><h3 className="font-semibold text-foreground-900">{title}</h3>{children}</div>;
const instalmentName = (i: PortalInstalment) => (i.kind === "charge" ? i.label || "Charge" : `Instalment ${i.n}`);

export interface PlanHandlers { busy: string | null; onPayEarly: (i: PortalInstalment) => void; onInvoice: (invoiceId: string) => void; onReceipt: (paymentId: string) => void;
  /** SCHOLARSHIPS: downloads a Qualification document shown to the student (the scholarship letter). */ onDocument?: (documentId: string) => void;
  /** INITIAL-FEES part 2: Pay now on a charged other fee (library or custom), its invoice's full balance. */ onPayFee?: (invoiceId: string) => void }

/** The instalments. Without handlers (agents): status only, no invoice numbers, PDFs or buttons. */
export function PlanSchedule({ plan, h }: { plan: PortalPlan; h?: PlanHandlers }) {
  const rows = plan.instalments.filter((i) => i.status !== "cancelled" && i.status !== "excluded");
  if (!rows.length) return <p className="mt-3 text-foreground-600">No instalments yet.</p>;
  return <div className="mt-3 overflow-x-auto"><table className="w-full">
    <thead className="text-left text-xs uppercase tracking-wide text-foreground-600"><tr><th className="py-1 pr-2">Instalment</th><th className="pr-2">Due</th>
      <th className="pr-2 text-right">Amount</th>{h ? <th className="pr-2 text-right">Paid</th> : null}<th className="pr-2">Status</th>{h ? <th /> : null}</tr></thead>
    <tbody>{rows.map((i) => <tr key={i.id} className={`border-t border-background-100 ${i.status === "overdue" ? "bg-red-50/50" : ""}`} data-testid="my-instalment" data-status={i.status}>
      <td className="py-1.5 pr-2">{instalmentName(i)}{h && i.invoiceNumber ? <span className="block font-mono text-xs text-foreground-500">{i.invoiceNumber}</span> : null}</td>
      <td className="pr-2">{ddmmyyyy(i.payBy)}</td><td className="pr-2 text-right">{money(i.amountCents)}</td>
      {h ? <td className="pr-2 text-right">{i.paidCents ? money(i.paidCents) : "—"}</td> : null}
      {/* // rule-policy: technical overdue-part-paid OVERDUE-PART-PAID (client 2026-12-14): a display label only (overdue with any amount paid); no configurable value. */}
      <td className="pr-2"><Pill status={i.status} paidCents={i.paidCents} /></td>
      {h ? <td className="whitespace-nowrap py-1 text-right">
        {i.invoiceId ? <button type="button" className={`${link} mr-3`} disabled={h.busy === `inv-${i.invoiceId}`} onClick={() => h.onInvoice(i.invoiceId!)}>Invoice PDF</button> : null}
        {i.canPayEarly && i.status !== "overdue" ? <button type="button" disabled={!!h.busy} onClick={() => h.onPayEarly(i)} data-testid="pay-early"
          className="rounded-md border border-primary-600 px-3 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-50 disabled:opacity-60">{h.busy === `early-${i.id}` ? "Opening…" : "Pay early"}</button> : null}
        {i.status === "overdue" ? <span className="text-xs text-red-800">Pay with the overdue payment above</span> : null}
      </td> : null}
    </tr>)}</tbody></table></div>;
}

/** Invoices outside the schedule (initial fees, other invoices of the course): status and PDF. */
export function InvoiceRows({ invoices, h }: { invoices: PortalInvoice[]; h: Pick<PlanHandlers, "busy" | "onInvoice"> }) {
  return <ul className="mt-1 divide-y divide-background-100">{invoices.map((v) => <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5" data-testid="my-other-invoice">
    <span>{v.description || "Invoice"}{v.number ? <span className="ml-1 font-mono text-xs text-foreground-500">{v.number}</span> : null}
      <span className="block text-xs text-foreground-600">{v.items.filter((x) => !x.waived).map((x) => `${x.description} ${money(x.totalCents)}`).join(" · ")}</span></span>
    <span className="flex items-center gap-3">
      <span className="text-right">{money(v.totalCents)}{v.balanceCents > 0 ? <span className="block text-xs text-foreground-600">to pay {money(v.balanceCents)}{v.dueDate ? ` by ${ddmmyyyy(v.dueDate)}` : ""}</span> : null}</span>
      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${INVOICE_STATUS[v.status]?.cls ?? ""}`}>{INVOICE_STATUS[v.status]?.label ?? v.status}</span>
      <button type="button" className={link} disabled={h.busy === `inv-${v.id}`} onClick={() => h.onInvoice(v.id)}>PDF</button>
    </span></li>)}</ul>;
}

export default function PortalPlanCard({ plan, initialFees, otherInvoices, h, top }: {
  plan: PortalPlan; initialFees: PortalInvoice[]; otherInvoices: PortalInvoice[]; h: PlanHandlers; top?: ReactNode;
}) {
  const l = plan.lines;
  const line = (label: string, value: string, strong = false) => <div className={`flex justify-between gap-3 py-0.5 ${strong ? "font-semibold" : ""}`}><span>{label}</span><span>{value}</span></div>;
  const payments = plan.payments ?? [];
  const charges = plan.charges.filter((c) => c.status !== "reversed");
  // SCHOLARSHIPS (client 2026-12-10): course fee, each scholarship as its own line, then the tuition payable.
  const scholarships = (plan.scholarships ?? []).filter((s) => s.status === "applied");
  const sch = l.scholarshipCents ?? scholarships.reduce((n, s) => n + s.amountCents, 0);
  return <section className="rounded-xl border border-background-200 bg-white p-4 text-sm" data-testid="my-payment-plan-schedule">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-base font-semibold">{[plan.courseCode, plan.courseTitle].filter(Boolean).join(" ")}</h2>
      <span className="text-xs font-semibold text-foreground-600">{plan.planName ? `${plan.planName} · ` : ""}{PLAN_STATUS[plan.status] ?? plan.status}</span>
    </div>
    {top}
    {plan.paused ? <p className="mt-2 rounded-md bg-sky-50 p-2 text-sky-900">Payments are paused while your enrolment change is assessed. Contact Student Services if you have questions.</p>
      : plan.status === "on_hold" ? <p className="mt-2 rounded-md bg-sky-50 p-2 text-sky-900">Your plan is on hold. The due dates move when it resumes.</p> : null}
    <div className="mt-3 grid gap-x-8 sm:grid-cols-2">
      <div>{scholarships.length ? <div data-testid="my-scholarship-lines">{line("Course fee", money(l.courseFeeCents ?? l.totalPayableCents + sch))}
        {scholarships.map((s) => <div key={s.id} className="flex justify-between gap-3 py-0.5 text-emerald-800"><span>Scholarship: {s.typeLabel}{s.name ? <span className="block text-xs text-foreground-600">{s.name}</span> : null}</span><span>{minus(s.amountCents)}</span></div>)}</div> : null}
        {line("Tuition (payment plan)", money(l.totalPayableCents), true)}{l.chargesCents > 0 ? line("Other charges in the plan", money(l.chargesCents)) : null}
        {line("Paid so far", money(l.paidCents))}</div>
      <div>{line("Still to pay", money(l.balanceCents), true)}{l.overdueCents > 0 ? <div className="flex justify-between gap-3 py-0.5 font-semibold text-red-800"><span>Overdue now</span><span>{money(l.overdueCents)}</span></div> : null}
        {l.creditCents > 0 ? line("Credit on your account", money(l.creditCents)) : null}</div>
    </div>
    <PlanSchedule plan={plan} h={h} />
    {scholarships.length ? <Sub title="Scholarships"><ul className="mt-1 divide-y divide-background-100">{scholarships.map((s) => <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5" data-testid="my-scholarship">
      <span>{s.name} · {s.typeLabel}<span className="block text-xs text-foreground-600">{minus(s.amountCents)}{s.appliedAt ? ` · applied ${tsDay(s.appliedAt)}` : ""}</span></span>
      {s.letterDocumentId && h.onDocument ? <button type="button" className={link} disabled={h.busy === `doc-${s.letterDocumentId}`} onClick={() => h.onDocument!(s.letterDocumentId!)} data-testid="my-scholarship-letter">Scholarship letter</button>
        : <span className="text-xs text-foreground-600">Letter on its way</span>}</li>)}</ul></Sub> : null}
    {initialFees.length ? <Sub title="Initial fees (not part of tuition)"><p className="text-xs text-foreground-600">Application / enrolment and material fees. They are separate from your tuition and never deducted from it.</p>
      <InvoiceRows invoices={initialFees} h={h} /></Sub> : null}
    {otherInvoices.length ? <Sub title="Other invoices"><InvoiceRows invoices={otherInvoices} h={h} /></Sub> : null}
    {charges.length ? <Sub title="Fees charged"><ul className="mt-1 divide-y divide-background-100">{charges.map((c) => <li key={c.id} className="flex flex-wrap justify-between gap-2 py-1.5">
      <span>{c.name}{c.invoiceNumber ? <span className="ml-1 font-mono text-xs text-foreground-500">{c.invoiceNumber}</span> : null}{c.reason ? <span className="block text-xs text-foreground-600">{c.reason}</span> : null}</span>
      <span className="flex items-center gap-3"><span>{money(c.amountCents)}</span><span className="text-xs text-foreground-600">{c.status === "waived" ? "Waived" : c.waiverPending ? "Waiver being considered" : c.balanceCents === 0 ? "Paid" : "Charged"}</span>
        {c.invoiceId ? <button type="button" className={link} disabled={h.busy === `inv-${c.invoiceId}`} onClick={() => h.onInvoice(c.invoiceId!)}>PDF</button> : null}
        {h.onPayFee && canPayCharge(c) ? <button type="button" disabled={!!h.busy} onClick={() => h.onPayFee!(c.invoiceId!)} data-testid="pay-fee"
          className="rounded-md bg-primary-600 px-3 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60">
          {h.busy === `fee-${c.invoiceId}` ? "Opening…" : `Pay now ${money(c.balanceCents)}`}</button> : null}</span></li>)}</ul></Sub> : null}
    {plan.creditNotes.length ? <Sub title="Credit notes"><ul className="mt-1 divide-y divide-background-100">{plan.creditNotes.map((c) => <li key={c.id} className="flex flex-wrap justify-between gap-2 py-1.5" data-testid="my-credit-note">
      <span>{c.number ?? "Credit note"}{c.invoiceNumber ? ` · on ${c.invoiceNumber}` : ""}{c.reason ? <span className="block text-xs text-foreground-600">{c.reason}</span> : null}</span>
      <span>-{money(c.amountCents)}{c.appliedAt ? <span className="block text-right text-xs text-foreground-600">{tsDay(c.appliedAt)}</span> : null}</span></li>)}</ul></Sub> : null}
    {payments.length ? <Sub title="Payments and receipts"><ul className="mt-1 divide-y divide-background-100">{payments.map((y) => <li key={y.id} className="flex flex-wrap justify-between gap-2 py-1.5" data-testid="my-payment">
      <span>{tsDay(y.paidAt)} · {money(y.amountCents)} · {METHOD_LABEL[y.method ?? ""] ?? y.method ?? "—"}{y.refundedCents > 0 ? ` · refunded ${money(y.refundedCents)}` : ""}</span>
      <span>{y.receiptNumber ? <button type="button" className={`${link} mr-3`} disabled={h.busy === `rec-${y.id}`} onClick={() => h.onReceipt(y.id)}>Receipt {y.receiptNumber}</button> : null}
        {y.receiptUrl ? <a className={link} href={y.receiptUrl} target="_blank" rel="noreferrer">Card receipt</a> : null}</span>
    </li>)}</ul></Sub> : null}
  </section>;
}
