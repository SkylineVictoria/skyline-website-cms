// INITIAL-FEES part 2 (owner 2026-12-11): "Fees summary" on Student › Fees & payments (staff) and in the Student portal: tuition,
// non-tuition (enrolment and material) and other fees with invoiced, paid, credited, outstanding and overdue (tuition also what the plan
// has scheduled but not invoiced yet), the total dues outstanding, and every invoice with something left to pay. In the portal a charged
// library or custom fee has Pay now (onPay); initial fees keep their pay link and tuition its instalment / overdue payment.
import { ddmmyyyy, money } from "@/lib/portalPayments";
import { SECTION_SHORT, type FeeDue, type FeeSummary } from "@/lib/feeSummary";

const ORDER = ["non_tuition", "tuition", "other"];
const payBtn = "rounded-md bg-primary-600 px-3 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60";

export default function FeeSummaryCard({ summary, onPay, busy = null, testId = "fee-summary" }: {
  summary: FeeSummary; onPay?: (due: FeeDue) => void; busy?: string | null; testId?: string;
}) {
  const any = summary.sections.some((s) => s.invoices > 0 || s.scheduledCents > 0) || summary.dues.length > 0;
  if (!any) return null;
  const line = (label: string, cents: number, cls = "") => <div className={`flex justify-between gap-3 py-0.5 ${cls}`}><span>{label}</span><span>{money(cents)}</span></div>;
  return <section className="rounded-xl border border-background-200 bg-white p-4 text-sm" data-testid={testId}>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-base font-semibold text-foreground-900">Fees summary</h2>
      <span className="text-xs text-foreground-600">As of {ddmmyyyy(summary.today)}</span>
    </div>
    <div className="mt-3 grid gap-3 sm:grid-cols-3">
      {/* PAYMENTS-LAYOUT (owner 2026-12-18): non-tuition, tuition, then other fees */}{[...summary.sections].sort((x, y) => ORDER.indexOf(x.key) - ORDER.indexOf(y.key)).map((s) => <div key={s.key} className="rounded-lg border border-background-200 bg-background-50 p-3" data-testid={`${testId}-${s.key}`}>
        <p className="mb-1 font-semibold text-foreground-900">{SECTION_SHORT[s.key] ?? s.label}</p>
        {/* PAYMENTS-DECLUTTER (owner 2026-12-18): credited, overdue and scheduled show only when there is an amount. */}
        {s.invoicedCents === 0 && s.scheduledCents === 0 ? <p className="py-0.5 text-foreground-500">Nothing invoiced yet</p> : <>
          {line("Invoiced", s.invoicedCents)}
          {line("Paid", s.paidCents)}
          {s.creditedCents > 0 ? line("Credited", s.creditedCents) : null}
          {line("Outstanding", s.balanceCents, "font-semibold")}
          {s.overdueCents > 0 ? line("Overdue", s.overdueCents, "font-semibold text-red-800") : null}
          {s.key === "tuition" && s.scheduledCents > 0 ? line("Scheduled, not invoiced yet", s.scheduledCents, "text-foreground-600") : null}
        </>}
      </div>)}
    </div>
    <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-background-200 p-3" data-testid={`${testId}-total`}>
      {summary.outstandingCents > 0 || summary.overdueCents > 0 ? <>
        <span className="font-semibold text-foreground-900">Dues outstanding: {money(summary.outstandingCents)}</span>
        <span className={summary.overdueCents > 0 ? "font-semibold text-red-800" : "text-foreground-600"}>Overdue: {money(summary.overdueCents)}</span>
      </> : <span className="text-foreground-700"><i className="ri-checkbox-circle-line mr-1 text-emerald-600" aria-hidden="true" />Nothing is owing right now.</span>}
    </div>
    {summary.dues.length ? <div className="mt-3 overflow-x-auto"><table className="w-full">
      <thead className="text-left text-xs uppercase tracking-wide text-foreground-600"><tr><th className="py-1 pr-2">Invoice</th><th className="pr-2">Description</th>
        <th className="pr-2">Course</th><th className="pr-2">Due</th><th className="pr-2 text-right">Balance</th><th /></tr></thead>
      <tbody>{summary.dues.map((d) => <tr key={d.invoiceId} className={`border-t border-background-100 ${d.overdue ? "bg-red-50/50" : ""}`} data-testid={`${testId}-due`} data-section={d.section}>
        <td className="py-1.5 pr-2 font-mono text-xs">{d.number ?? "—"}</td>
        <td className="pr-2">{d.description || SECTION_SHORT[d.section] || "Invoice"}</td>
        <td className="pr-2">{d.courseCode ?? "—"}</td>
        <td className="whitespace-nowrap pr-2">{ddmmyyyy(d.dueDate)}</td>
        <td className="whitespace-nowrap pr-2 text-right">{money(d.balanceCents)}</td>
        <td className="whitespace-nowrap py-1 text-right">
          {d.overdue ? <span className="mr-2 inline-block rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">Overdue</span> : null}
          {onPay && d.otherFee ? <button type="button" className={payBtn} disabled={!!busy} onClick={() => onPay(d)} data-testid={`${testId}-pay`}>
            {busy === `fee-${d.invoiceId}` ? "Opening…" : "Pay now"}</button> : null}
        </td>
      </tr>)}</tbody></table></div>
      : null}
  </section>;
}
