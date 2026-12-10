// PAYMENT-CHARTS (owner 2026-12-09, chart 03): the plan's instalments as they stand: amount, invoice issue date, due date, status, invoice
// number, paid and balance, with the invoice PDF, Email and Send reminder; the Accountant / Admin note of each instalment is staff only.
import type { StaffInstalment, StaffPlan } from "@/lib/studentPayments";
import { Badge } from "@/pages/admin/components/ui";
import { INSTALMENT, day, linkButton, money } from "./format";

export default function InstalmentTable({ plan, busy, canRemind, canNote, onPdf, onEmail, onRemind, onNote }: {
  plan: StaffPlan; busy: string | null; canRemind: boolean; canNote: boolean;
  onPdf: (i: StaffInstalment) => void; onEmail: (i: StaffInstalment) => void; onRemind: (i: StaffInstalment) => void; onNote: (i: StaffInstalment) => void;
}) {
  const rows = plan.instalments.filter((i) => i.status !== "cancelled" || i.paidCents > 0);
  const tuition = rows.filter((i) => i.kind === "tuition" && !i.excluded);
  const excluded = rows.filter((i) => i.excluded);
  const charges = rows.filter((i) => i.kind === "charge" && !i.excluded);
  const open = (s: string) => ["due", "overdue", "partially_paid"].includes(s);
  const line = (i: StaffInstalment) => <tr key={i.id} className={`border-t border-background-100 align-top ${i.excluded ? "text-foreground-500" : ""}`} data-testid="payments-instalment-row">
    <td className="py-1.5 pr-2">{i.kind === "charge" ? i.label : i.excluded ? "—" : i.n}{i.kind !== "charge" && i.label ? <span className="block text-xs text-foreground-500">{i.label}</span> : null}</td>
    <td className="pr-2 text-right">{money(i.amountCents)}</td>
    <td className="pr-2">{day(i.issueDate)}{i.issuedEarly ? <span className="block text-xs text-foreground-500">issued early (credit)</span> : null}</td>
    <td className="pr-2">{day(i.payBy)}{i.payBy !== i.dueDate ? <span className="block text-xs text-foreground-500">was {day(i.dueDate)}</span> : null}</td>
    <td className="pr-2"><Badge tone={INSTALMENT[i.status]?.tone ?? "muted"}>{INSTALMENT[i.status]?.label ?? i.status}</Badge>
      {i.excluded && i.excludeReason ? <span className="block text-xs">{i.excludeReason}{i.excludedBy ? ` · ${i.excludedBy}` : ""}</span> : null}</td>
    <td className="pr-2 font-mono text-xs">{i.invoiceNumber ?? "—"}</td>
    <td className="pr-2 text-right">{i.paidCents ? money(i.paidCents) : "—"}{i.creditedCents ? <span className="block text-xs text-foreground-500">credited {money(i.creditedCents)}</span> : null}</td>
    <td className="pr-2 text-right">{i.balanceCents ? money(i.balanceCents) : "—"}</td>
    <td className="whitespace-nowrap text-right">
      {i.invoiceId ? <>
        <button type="button" className={`${linkButton} mr-2`} disabled={busy === `pdf-${i.id}`} onClick={() => onPdf(i)}>PDF</button>
        {canRemind ? <button type="button" className={`${linkButton} mr-2`} disabled={busy === `email-${i.id}`} onClick={() => onEmail(i)}>Email</button> : null}
        {canRemind && open(i.status) && i.balanceCents > 0 && !plan.paused ? <button type="button" className={`${linkButton} mr-2`} disabled={busy === `remind-${i.id}`}
          onClick={() => onRemind(i)} data-testid="payments-remind">Send reminder</button> : null}
      </> : null}
      {canNote ? <button type="button" className={linkButton} onClick={() => onNote(i)} data-testid="payments-note-instalment">{i.accountantNote ? "Edit note" : "Add note"}</button> : null}
    </td>
  </tr>;
  const note = (i: StaffInstalment) => i.accountantNote ? <tr key={`${i.id}-note`}><td />
    <td colSpan={8} className="pb-1.5 pr-2"><p className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-xs text-amber-950">
      <span className="mr-1 rounded bg-amber-200 px-1 font-semibold uppercase tracking-wide">Staff only</span>{i.accountantNote}{i.accountantNoteBy ? <span className="text-amber-800"> · {i.accountantNoteBy}</span> : null}</p></td></tr> : null;
  const body = (list: StaffInstalment[]) => list.flatMap((i) => [line(i), note(i)]);
  if (!rows.length) return <p className="rounded-lg border border-dashed border-background-300 p-4 text-center text-sm text-foreground-600">No instalments.</p>;
  return <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="payments-instalments">
    <thead className="text-left text-xs uppercase tracking-wide text-foreground-600"><tr>
      <th className="py-1.5 pr-2">#</th><th className="pr-2 text-right">Amount</th><th className="pr-2">Issue date</th><th className="pr-2">Due date</th><th className="pr-2">Status</th>
      <th className="pr-2">Invoice</th><th className="pr-2 text-right">Paid</th><th className="pr-2 text-right">Balance</th><th /></tr></thead>
    <tbody>
      {body(tuition)}
      {charges.length ? <tr><td colSpan={9} className="pt-3 text-xs font-semibold uppercase tracking-wide text-foreground-500">Other charges (non-tuition)</td></tr> : null}
      {body(charges)}
      {excluded.length ? <tr><td colSpan={9} className="pt-3 text-xs font-semibold uppercase tracking-wide text-foreground-500">Excluded (not part of the plan)</td></tr> : null}
      {body(excluded)}
    </tbody></table></div>;
}
