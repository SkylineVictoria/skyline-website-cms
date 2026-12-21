// PAYMENTS-ROWS (owner 2026-12-21): the Payments tab's fee sections as plain rows, like the tuition instalments: one row per invoice
// (number, what it is, issued, due, amount, paid, balance, status, View / Download), one row per other fee (its details and decisions in
// a drawer). The fee lines (application fee, material fee, GST) are on the invoice PDF, not repeated on screen.
// rule-policy: technical payments-rows 2026-12-21 owner (PAYMENTS-ROWS): layout of the fee sections; display only, no configurable value.
import { useState, type ReactNode } from "react";
import Drawer from "@/components/ui/Drawer";
import { usePdfActions } from "./usePdfActions";
import { Badge } from "@/pages/admin/components/ui";
import { invoicePdfFile, type FeeCharge } from "@/lib/studentPayments";
import ApprovalSteps from "./ApprovalSteps";
import { day, linkButton, money, statusWords, today, when, type Can } from "./format";
import { invoiceLabel, invoicePill, type LedgerInvoice } from "./ledger";

type Tone = "success" | "accent" | "warn" | "muted" | "secondary" | "primary";

/** The small icon actions of a row (they never open the row's drawer). */
export function IconAction({ icon, label, onClick, disabled, testId }: { icon: string; label: string; onClick: () => void; disabled?: boolean; testId?: string }) {
  return <button type="button" aria-label={label} title={label} disabled={disabled} data-testid={testId}
    onClick={(e) => { e.stopPropagation(); onClick(); }}
    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-foreground-600 hover:bg-background-100 hover:text-primary-700 disabled:cursor-not-allowed disabled:opacity-40">
    <i className={`${icon} text-base`} aria-hidden="true" /></button>;
}

const th = "py-1.5 pr-2";
/** One row per invoice: number, what it is, issued, due, amount, paid, balance, status, View / Download (and Email when given). */
export function InvoiceRows({ invoices, testId, onEmail }: { invoices: LedgerInvoice[]; testId: string; onEmail?: (i: LedgerInvoice) => void }) {
  const pdf = usePdfActions(); const now = today();
  return <div className="overflow-x-auto" data-testid={testId}>
    <table className="w-full text-sm">
      <thead className="text-left text-xs uppercase tracking-wide text-foreground-600"><tr>
        <th className={th}>Invoice</th><th className={th}>Description</th><th className={th}>Issued</th><th className={th}>Due</th>
        <th className={`${th} text-right`}>Amount</th><th className={`${th} text-right`}>Paid</th><th className={`${th} text-right`}>Balance</th><th className={th}>Status</th><th /></tr></thead>
      <tbody>{invoices.map((i) => { const pill = invoicePill(i, now); const name = `Invoice ${i.number ?? ""}`.trim(); return <tr key={i.id}
        className={`border-t border-background-100 ${i.isVoid ? "text-foreground-400" : ""}`} data-testid="payments-invoice-row" data-status={pill.label}>
        <td className="py-1.5 pr-2 font-mono text-xs">{i.number ?? "—"}</td>
        <td className="pr-2">{invoiceLabel(i)}</td>
        <td className="whitespace-nowrap pr-2">{day(i.date)}</td><td className="whitespace-nowrap pr-2">{day(i.dueDate)}</td>
        <td className="pr-2 text-right">{money(i.totalCents)}</td>
        <td className="pr-2 text-right">{i.paidCents ? money(i.paidCents) : "—"}{i.creditedCents ? <span className="block text-xs text-foreground-500">credited {money(i.creditedCents)}</span> : null}</td>
        <td className="pr-2 text-right">{i.balanceCents ? money(i.balanceCents) : "—"}</td>
        <td className="pr-2"><Badge tone={pill.tone}>{pill.label}</Badge></td>
        <td className="whitespace-nowrap text-right">
          <IconAction icon="ri-eye-line" label={`View ${name}`} testId="payments-invoice-view" onClick={() => pdf.view({ title: name, load: () => invoicePdfFile(i.id) })} />
          <IconAction icon="ri-download-2-line" label={`Download ${name}`} testId="payments-invoice-download" disabled={pdf.busy === i.id} onClick={() => void pdf.download(i.id, () => invoicePdfFile(i.id))} />
          {onEmail && !i.isVoid ? <IconAction icon="ri-mail-send-line" label={`Email ${name} to the student`} onClick={() => onEmail(i)} /> : null}
        </td></tr>; })}</tbody>
    </table>
    {pdf.error ? <p role="alert" className="text-sm text-red-700">{pdf.error}</p> : null}
    {pdf.drawer}
  </div>;
}

const chargeTone = (f: FeeCharge): Tone => f.waiverPending ? "secondary" : f.status === "charged" ? "warn" : f.status === "pending" ? "secondary" : "muted";

/** One row per other fee (library / custom / late / reassessment fee); the reason, waiver and approvals open in a drawer. */
export function ChargeRows({ charges, can, onAsk, onDecided }: { charges: FeeCharge[]; can: Can; onAsk: (fee: FeeCharge, mode: "waive" | "reverse") => void; onDecided: () => void }) {
  const pdf = usePdfActions(); const [open, setOpen] = useState<string | null>(null);
  const current = charges.find((c) => c.id === open) ?? null;
  return <div className="overflow-x-auto" data-testid="payments-fees">
    <table className="w-full text-sm">
      <thead className="text-left text-xs uppercase tracking-wide text-foreground-600"><tr>
        <th className={th}>Fee</th><th className={th}>Due</th><th className={`${th} text-right`}>Amount</th><th className={`${th} text-right`}>Balance</th>
        <th className={th}>Invoice</th><th className={th}>Status</th><th /></tr></thead>
      <tbody>{charges.map((f) => <tr key={f.id} className="cursor-pointer border-t border-background-100 hover:bg-background-100/60" onClick={() => setOpen(f.id)} data-testid="payments-fee-row">
        <td className="py-1.5 pr-2 font-medium">{f.name}</td>
        <td className="whitespace-nowrap pr-2">{day(f.dueDate)}</td>
        <td className="pr-2 text-right">{money(f.amountCents)}</td>
        <td className="pr-2 text-right">{f.balanceCents ? money(f.balanceCents) : "—"}</td>
        <td className="pr-2 font-mono text-xs">{f.invoiceNumber ?? "—"}</td>
        <td className="pr-2"><Badge tone={chargeTone(f)}>{f.waiverPending ? "Waiver asked" : statusWords(f.status)}</Badge></td>
        <td className="whitespace-nowrap text-right">{f.invoiceId ? <>
          <IconAction icon="ri-eye-line" label={`View invoice ${f.invoiceNumber ?? ""}`} onClick={() => pdf.view({ title: `Invoice ${f.invoiceNumber ?? ""}`, load: () => invoicePdfFile(f.invoiceId!) })} />
          <IconAction icon="ri-download-2-line" label={`Download invoice ${f.invoiceNumber ?? ""}`} disabled={pdf.busy === f.id} onClick={() => void pdf.download(f.id, () => invoicePdfFile(f.invoiceId!))} />
        </> : null}
          <IconAction icon="ri-arrow-right-s-line" label={`Details of ${f.name}`} onClick={() => setOpen(f.id)} /></td>
      </tr>)}</tbody>
    </table>
    {pdf.error ? <p role="alert" className="text-sm text-red-700">{pdf.error}</p> : null}
    {pdf.drawer}
    {current ? <Drawer title={`${current.name} · fee`} width="narrow" onClose={() => setOpen(null)} testId="payments-fee-drawer">
      <div className="space-y-4 py-4 text-sm">
        <Facts items={[
          ["Amount", `${money(current.amountCents)}${current.gstCents ? ` (GST ${money(current.gstCents)})` : " (GST-free)"}`], ["Due", day(current.dueDate)],
          ["Status", current.waiverPending ? "Waiver asked" : statusWords(current.status)], ["Invoice", current.invoiceNumber ?? "Not invoiced yet"],
          ["Reason", current.reason ?? "—"], ["Raised by", `${current.raisedBy ?? "—"} · ${when(current.raisedAt)}`],
          ...(current.decidedAt ? [["Decided", `${current.decidedBy ?? "—"} · ${when(current.decidedAt)}`] as [string, ReactNode]] : []),
          ...(current.waiverReason ? [["Waiver", current.waiverReason] as [string, ReactNode]] : []),
        ]} />
        <ApprovalSteps steps={current.approvals} can={can} onDecided={() => { setOpen(null); onDecided(); }} />
        {can.waiveFee && !current.waiverPending && (current.status === "charged" || current.status === "pending") ? <div className="flex flex-wrap gap-3">
          <button type="button" className={linkButton} onClick={() => { setOpen(null); onAsk(current, "waive"); }}>{current.status === "pending" ? "Withdraw" : "Request waiver"}</button>
          {current.status === "charged" ? <button type="button" className={linkButton} onClick={() => { setOpen(null); onAsk(current, "reverse"); }}>Charged in error</button> : null}
        </div> : null}
      </div>
    </Drawer> : null}
  </div>;
}

/** Label / value pairs in a drawer. */
export function Facts({ items }: { items: [string, ReactNode][] }) {
  return <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">{items.map(([k, v]) => <div key={k}>
    <dt className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{k}</dt><dd className="mt-0.5 whitespace-pre-line text-foreground-900">{v}</dd></div>)}</dl>;
}
