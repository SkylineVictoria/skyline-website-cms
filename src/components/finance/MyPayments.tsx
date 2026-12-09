// STUDENT-PAYMENTS (owner 2026-12-09): Student portal › My fees › Payments: the plan of each Qualification (course fee, discount, deposit
// paid, concession, total payable), the schedule with each instalment's status and invoice PDF, Pay now (Stripe Checkout for the stored
// balance of a due, overdue or part-paid instalment; the amount is never sent from the browser), payment history and receipts.
// A reminder email links here with ?pay=<invoice>: that instalment is highlighted with its Pay now button.
import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { downloadInvoice, downloadReceipt, myPayments, type MyPayments as MyPaymentsData, type StudentPlan } from "@/lib/studentPayments";
import { payInvoice } from "@/lib/paymentPlans";
import { INSTALMENT_STATUS, PLAN_STATUS, canPayNow, concessionLabel, methodLabel, money } from "@/lib/studentPaymentsRules";

const day = (value: string | null | undefined) => (value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { dateStyle: "medium" }) : "—");
const tone: Record<string, string> = {
  muted: "bg-background-200 text-foreground-700", warn: "bg-amber-100 text-amber-900", accent: "bg-red-100 text-red-800", secondary: "bg-sky-100 text-sky-900",
  success: "bg-emerald-100 text-emerald-800", primary: "bg-primary-100 text-primary-800",
};
const Pill = ({ status }: { status: string }) => { const s = INSTALMENT_STATUS[status as keyof typeof INSTALMENT_STATUS];
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${tone[s?.tone ?? "muted"]}`}>{s?.label ?? status}</span>; };

export default function MyPayments() {
  const [data, setData] = useState<MyPaymentsData | null>(null);
  const [error, setError] = useState(""); const [busy, setBusy] = useState<string | null>(null);
  const location = useLocation();
  const highlight = new URLSearchParams(location.search).get("pay");
  const load = useCallback(() => myPayments().then((d) => { setData(d); setError(""); }).catch((e) => setError(e instanceof Error ? e.message : "Your payments could not be loaded.")), []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (highlight && data) document.getElementById(`pay-${highlight}`)?.scrollIntoView({ block: "center" }); }, [highlight, data]);
  const pay = async (invoiceId: string) => {
    setBusy(invoiceId); setError("");
    try { window.location.assign(await payInvoice(invoiceId)); } catch (e) { setError(e instanceof Error ? e.message : "The card payment could not start."); setBusy(null); }
  };
  const pdf = async (key: string, run: () => Promise<void>) => { setBusy(key); setError(""); try { await run(); } catch (e) { setError(e instanceof Error ? e.message : "The PDF could not be made."); } finally { setBusy(null); } };
  if (!data && !error) return null;
  if (data && !data.plans.length) return null;
  return <div className="space-y-4" data-testid="my-payments">
    {error ? <p role="alert" className="rounded-lg border border-red-300 p-3 text-sm text-red-700">{error}</p> : null}
    {data?.plans.map((p) => <PlanSection key={p.id} plan={p} highlight={highlight} busy={busy} onPay={pay}
      onInvoice={(id) => void pdf(`inv-${id}`, () => downloadInvoice(id))} onReceipt={(id) => void pdf(`rec-${id}`, () => downloadReceipt(id))} />)}
    {data && (data.bank.accountName && data.bank.bsb && data.bank.accountNumber) ? <p className="rounded-xl border border-background-200 bg-white p-4 text-sm" data-testid="my-payments-bank">
      <strong>Pay by bank transfer:</strong> {data.bank.accountName} · BSB {data.bank.bsb} · Account {data.bank.accountNumber}. Use the invoice number as the reference.</p> : null}
  </div>;
}

/** One plan: lines, schedule, history. Without the handlers (agents, view only) there is no Pay now, PDF or receipt. */
export function PlanSection({ plan, highlight = null, busy = null, onPay, onInvoice, onReceipt }: { plan: StudentPlan; highlight?: string | null; busy?: string | null;
  onPay?: (invoiceId: string) => void; onInvoice?: (invoiceId: string) => void; onReceipt?: (paymentId: string) => void }) {
  const l = plan.lines; const ps = PLAN_STATUS[plan.status];
  const line = (label: string, value: string, strong = false) => <div className={`flex justify-between gap-3 py-0.5 ${strong ? "font-semibold" : ""}`}><span>{label}</span><span>{value}</span></div>;
  return <section className="rounded-xl border border-background-200 bg-white p-4 text-sm" data-testid="my-payment-plan-schedule">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-base font-semibold">Payment plan · {plan.courseCode} {plan.courseTitle}</h2>
      {ps ? <span className="text-xs font-semibold text-foreground-600">{ps.label}</span> : null}
    </div>
    {plan.status === "on_hold" ? <p className="mt-1 rounded-md bg-sky-50 p-2 text-sky-900">Your plan is on hold while your enrolment is paused. The due dates move when you resume.</p> : null}
    <div className="mt-2 max-w-md">
      {line("Course fee", money(l.courseFeeCents))}
      {l.discountCents > 0 ? line("Discount", `-${money(l.discountCents)}`) : null}
      {l.depositCents > 0 ? line(`Paid: initial deposit${l.depositPaidAt ? ` (${day(l.depositPaidAt)})` : ""}`, `-${money(l.depositCents)}`) : null}
      {l.concessionCents > 0 ? line(concessionLabel(l.concessionType), `-${money(l.concessionCents)}`) : null}
      {line("Total payable", money(l.totalPayableCents), true)}
      {l.chargesCents > 0 ? line("Other charges", money(l.chargesCents)) : null}
      {line("Paid", money(l.paidCents))}
      {line("Still to pay", money(l.balanceCents), true)}
    </div>
    <div className="mt-3 overflow-x-auto"><table className="w-full">
      <thead className="text-left text-xs uppercase tracking-wide text-foreground-600"><tr><th className="py-1 pr-2">Instalment</th><th className="pr-2">Due</th><th className="pr-2 text-right">Amount</th>
        <th className="pr-2 text-right">To pay</th><th className="pr-2">Status</th><th /></tr></thead>
      <tbody>{plan.instalments.filter((i) => i.status !== "cancelled").map((i) => <tr key={i.id} id={i.invoiceId ? `pay-${i.invoiceId}` : undefined}
        className={`border-t border-background-100 ${highlight && i.invoiceId === highlight ? "bg-amber-50" : ""}`} data-testid="my-instalment">
        <td className="py-1.5 pr-2">{i.kind === "charge" ? i.label : `Instalment ${i.n}`}{i.invoiceNumber ? <span className="block font-mono text-xs text-foreground-500">{i.invoiceNumber}</span> : null}</td>
        <td className="pr-2">{day(i.payBy)}</td><td className="pr-2 text-right">{money(i.amountCents)}</td>
        <td className="pr-2 text-right">{i.balanceCents ? money(i.balanceCents) : "—"}</td><td className="pr-2"><Pill status={i.status} /></td>
        <td className="whitespace-nowrap text-right">
          {i.invoiceId && onInvoice ? <button type="button" className="mr-2 text-xs font-semibold text-primary-700 hover:underline disabled:opacity-50" disabled={busy === `inv-${i.invoiceId}`}
            onClick={() => onInvoice?.(i.invoiceId!)}>Invoice PDF</button> : null}
          {i.invoiceId && onPay && plan.status !== "on_hold" && canPayNow(i.status, i.balanceCents) ? <button type="button" disabled={busy === i.invoiceId} onClick={() => onPay?.(i.invoiceId!)} data-testid="pay-now"
            className="rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60">{busy === i.invoiceId ? "Opening…" : `Pay now ${money(i.balanceCents)}`}</button> : null}
        </td></tr>)}</tbody></table></div>
    {plan.payments?.length ? <div className="mt-3"><h3 className="font-semibold">Payment history</h3><ul className="mt-1 divide-y divide-background-100">
      {plan.payments.map((y) => <li key={y.id} className="flex flex-wrap justify-between gap-2 py-1">
        <span>{day(y.paidAt)} · {money(y.amountCents)} · {methodLabel(y.method)}{y.refundedCents > 0 ? ` · refunded ${money(y.refundedCents)}` : ""}</span>
        <span>{y.receiptNumber && onReceipt ? <button type="button" className="mr-2 text-xs font-semibold text-primary-700 hover:underline" disabled={busy === `rec-${y.id}`} onClick={() => onReceipt?.(y.id)}>Receipt {y.receiptNumber}</button> : null}
          {y.receiptUrl ? <a className="text-xs font-semibold text-primary-700 hover:underline" href={y.receiptUrl} target="_blank" rel="noreferrer">Card receipt</a> : null}</span>
      </li>)}</ul></div> : null}
  </section>;
}
