// PAYMENT-CHARTS (owner 2026-12-09, chart 03): the plan's instalments as they stand: amount, invoice issue date, due date, status, invoice
// number, paid and balance, with the invoice PDF, Email and Send reminder; the Accountant / Admin note of each instalment is staff only.
// COMMISSION-IN-PLANS (owner 2026-12-11): each instalment's commission switch (staff only); the CEO / RTO Manager change it, an instalment
// in a locked commission batch is greyed out (a variation corrects it). CEO-PLAN-CHANGES (client 2026-12-14): the CEO's switch applies at
// once, the RTO Manager's waits for the CEO; greyed out while another change to the plan waits for the CEO.
import type { StaffInstalment, StaffPlan } from "@/lib/studentPayments";
import { Badge } from "@/pages/admin/components/ui";
import { INSTALMENT, day, linkButton, money, when } from "./format";
import { overdueLabel } from "@/lib/studentPaymentsRules";
import { IconAction } from "./FeeRows";

export default function InstalmentTable({ plan, busy, canRemind, canNote, onView, onPdf, onEmail, onRemind, onNote, onCommission }: {
  plan: StaffPlan; busy: string | null; canRemind: boolean; canNote: boolean;
  /** PAYMENTS-ROWS (owner 2026-12-21): View opens the invoice in the PDF preview drawer; Download saves it. */
  onView: (i: StaffInstalment) => void; onPdf: (i: StaffInstalment) => void; onEmail: (i: StaffInstalment) => void; onRemind: (i: StaffInstalment) => void; onNote: (i: StaffInstalment) => void;
  onCommission?: (i: StaffInstalment) => void;
}) {
  const showCommission = Array.isArray(plan.commission);
  const commission = (i: StaffInstalment) => {
    const c = plan.commission?.find((x) => x.id === i.id);
    if (!c) return <td className="pr-2 text-xs text-foreground-500">—</td>;
    const why = c.locked ? `In locked commission batch ${c.batch ?? ""}: correct it with a variation (Commissions › Variations).`
      : !plan.commissionCanChange || !onCommission ? "Only the CEO (or the RTO Manager, with the CEO's approval) can turn commission on or off."
      : plan.pendingChange ? `A change waits for the CEO (${plan.pendingChange.label.toLowerCase()}): the switch opens when the CEO decides.` : undefined;
    return <td className="whitespace-nowrap pr-2">
      <button type="button" role="switch" aria-checked={c.on} aria-label={`Commission ${c.on ? "on" : "off"}`} disabled={Boolean(why)} title={why ?? (c.on ? "Turn commission off" : "Turn commission on")}
        onClick={() => onCommission?.(i)} data-testid="payments-commission-toggle"
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full align-middle transition ${c.on ? "bg-emerald-600" : "bg-background-300"} disabled:cursor-not-allowed disabled:opacity-50`}>
        <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition ${c.on ? "translate-x-4" : "translate-x-0.5"}`} /></button>
      <span className="ml-1.5 text-xs" data-testid="payments-commission-state">{c.on ? "On" : "Off"}</span>
      {c.locked ? <span className="block text-xs text-foreground-500">locked batch {c.batch ?? ""}</span> : c.inDraft ? <span className="block text-xs text-foreground-500">draft {c.batch ?? ""}</span> : null}
    </td>;
  };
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
    {/* // rule-policy: technical overdue-part-paid OVERDUE-PART-PAID (client 2026-12-14): a display label only (overdue with any amount paid); no configurable value. */}
    <td className="pr-2"><Badge tone={INSTALMENT[i.status]?.tone ?? "muted"}>{overdueLabel(i.status, INSTALMENT[i.status]?.label ?? i.status, i.paidCents)}</Badge>
      {i.excluded && i.excludeReason ? <span className="block text-xs">{i.excludeReason}{i.excludedBy ? ` · ${i.excludedBy}` : ""}</span> : null}</td>
    <td className="pr-2 font-mono text-xs">{i.invoiceNumber ?? "—"}</td>
    <td className="pr-2 text-right">{i.paidCents ? money(i.paidCents) : "—"}{i.creditedCents ? <span className="block text-xs text-foreground-500">credited {money(i.creditedCents)}</span> : null}</td>
    <td className="pr-2 text-right">{i.balanceCents ? money(i.balanceCents) : "—"}</td>
    {showCommission ? commission(i) : null}
    <td className="whitespace-nowrap text-right">
      {i.invoiceId ? <>
        <IconAction icon="ri-eye-line" label={`View invoice ${i.invoiceNumber ?? ""}`} testId="payments-instalment-view" onClick={() => onView(i)} />
        <IconAction icon="ri-download-2-line" label={`Download invoice ${i.invoiceNumber ?? ""}`} testId="payments-instalment-download" disabled={busy === `pdf-${i.id}`} onClick={() => onPdf(i)} />
        {canRemind ? <button type="button" className={`${linkButton} mr-2`} disabled={busy === `email-${i.id}`} onClick={() => onEmail(i)}>Email</button> : null}
        {canRemind && open(i.status) && i.balanceCents > 0 && !plan.paused ? <button type="button" className={`${linkButton} mr-2`} disabled={busy === `remind-${i.id}`}
          onClick={() => onRemind(i)} data-testid="payments-remind">Send reminder</button> : null}
      </> : null}
      {canNote ? <button type="button" className={linkButton} onClick={() => onNote(i)} data-testid="payments-note-instalment">{i.accountantNote ? "Edit note" : "Add note"}</button> : null}
    </td>
  </tr>;
  // PAYMENTS-LAYOUT (owner 2026-12-18): a note is a small muted line under its row (icon, text, author), staff only; the full text on hover.
  const note = (i: StaffInstalment) => i.accountantNote ? <tr key={`${i.id}-note`} data-testid="payments-instalment-note"><td />
    <td colSpan={showCommission ? 9 : 8} className="pb-1.5 pr-2"><p className="flex min-w-0 items-center gap-1.5 text-xs text-foreground-500" title={`Staff only note: ${i.accountantNote}`}>
      <i className="ri-sticky-note-line text-foreground-400" aria-hidden="true" /><span className="sr-only">Staff only note:</span>
      <span className="truncate">{i.accountantNote}</span>{i.accountantNoteAt || i.accountantNoteBy ? <span className="shrink-0">· {[i.accountantNoteAt ? when(i.accountantNoteAt) : "", i.accountantNoteBy ?? ""].filter(Boolean).join(", ")}</span> : null}</p></td></tr> : null;
  const body = (list: StaffInstalment[]) => list.flatMap((i) => [line(i), note(i)]);
  if (!rows.length) return <p className="rounded-lg border border-dashed border-background-300 p-4 text-center text-sm text-foreground-600">No instalments.</p>;
  return <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="payments-instalments">
    <thead className="text-left text-xs uppercase tracking-wide text-foreground-600"><tr>
      <th className="py-1.5 pr-2">#</th><th className="pr-2 text-right">Amount</th><th className="pr-2">Issue date</th><th className="pr-2">Due date</th><th className="pr-2">Status</th>
      <th className="pr-2">Invoice</th><th className="pr-2 text-right">Paid</th><th className="pr-2 text-right">Balance</th>{showCommission ? <th className="pr-2">Commission</th> : null}<th /></tr></thead>
    <tbody>
      {body(tuition)}
      {charges.length ? <tr><td colSpan={showCommission ? 10 : 9} className="pt-3 text-xs font-semibold uppercase tracking-wide text-foreground-500">Other charges (non-tuition)</td></tr> : null}
      {body(charges)}
      {excluded.length ? <tr><td colSpan={showCommission ? 10 : 9} className="pt-3 text-xs font-semibold uppercase tracking-wide text-foreground-500">Excluded (not part of the plan)</td></tr> : null}
      {body(excluded)}
    </tbody></table></div>;
}
