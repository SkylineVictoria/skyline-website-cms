// PAYMENT-CHARTS (owner 2026-12-09): the instalment rows editor shared by the draft editor (chart 03) and Propose change (05A): amounts,
// due dates (and issue dates on a draft), removed rows, selection for bulk actions. Paid or credited rows are locked. The database checks
// everything again when the rows are saved or proposed.
import { Badge, TextInput } from "@/pages/admin/components/ui";
import { INSTALMENT, day, linkButton, money } from "./format";
import { rowCents, type Row } from "./rows";

export default function RowEditor({ rows, onChange, showIssue, disabled }: {
  rows: Row[]; onChange: (rows: Row[]) => void; showIssue: boolean; disabled?: boolean;
}) {
  const set = (key: string, patch: Partial<Row>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const remove = (key: string) => onChange(rows.filter((r) => r.key !== key));
  const selectable = rows.filter((r) => !r.locked);
  const allOn = selectable.length > 0 && selectable.every((r) => r.selected);
  let n = 0;
  return <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="payments-row-editor">
    <thead className="text-left text-xs uppercase tracking-wide text-foreground-600"><tr>
      <th className="w-8 py-1"><input type="checkbox" aria-label="Select all" checked={allOn} disabled={disabled || !selectable.length}
        onChange={(e) => onChange(rows.map((r) => (r.locked ? r : { ...r, selected: e.target.checked })))} /></th>
      <th className="pr-2">#</th>{showIssue ? <th className="pr-2">Invoice issued</th> : null}<th className="pr-2">Due date</th><th className="pr-2">Amount</th><th className="pr-2">Status</th><th />
    </tr></thead>
    <tbody>{rows.map((r) => {
      const bad = !r.excluded && rowCents(r) === null;
      if (!r.excluded) n += 1;
      return <tr key={r.key} className={`border-t border-background-100 ${r.excluded ? "bg-background-100/60 text-foreground-500" : ""}`} data-testid="payments-edit-row">
        <td className="py-1"><input type="checkbox" aria-label="Select row" checked={r.selected} disabled={disabled || r.locked} onChange={(e) => set(r.key, { selected: e.target.checked })} /></td>
        <td className="pr-2">{r.excluded ? "—" : n}{r.label ? <span className="block text-xs text-foreground-500">{r.label}</span> : null}</td>
        {showIssue ? <td className="pr-2"><TextInput type="date" value={r.issueDate} disabled={disabled || r.locked || r.excluded} max={r.dueDate || undefined}
          onChange={(e) => set(r.key, { issueDate: e.target.value })} className="max-w-[10.5rem]" aria-label="Invoice issue date" /></td> : null}
        <td className="pr-2"><TextInput type="date" value={r.dueDate} disabled={disabled || r.locked || r.excluded} onChange={(e) => set(r.key, { dueDate: e.target.value })}
          className="max-w-[10.5rem]" aria-label="Due date" data-testid="payments-row-date" />
          {r.originalDue && r.dueDate && r.dueDate !== r.originalDue ? <span className="block text-xs text-foreground-500">was {day(r.originalDue)}</span> : null}</td>
        <td className="pr-2"><TextInput inputMode="decimal" value={r.amountText} disabled={disabled || r.locked || r.excluded} onChange={(e) => set(r.key, { amountText: e.target.value })}
          className={`max-w-[8.5rem] ${bad ? "border-red-400" : ""}`} aria-label="Amount" aria-invalid={bad} data-testid="payments-row-amount" /></td>
        <td className="pr-2">
          {r.locked ? <Badge tone="success">Paid {money(r.paidCents)} · locked</Badge>
            : r.excluded ? <span className="text-xs">Excluded{r.excludeReason ? `: ${r.excludeReason}` : ""}</span>
            : r.status ? <Badge tone={INSTALMENT[r.status]?.tone ?? "muted"}>{INSTALMENT[r.status]?.label ?? r.status}</Badge> : <Badge tone="primary">New</Badge>}
          {r.invoiceNumber ? <span className="ml-1 font-mono text-xs text-foreground-500">{r.invoiceNumber}</span> : null}
        </td>
        <td className="whitespace-nowrap text-right">{!r.locked && !r.excluded && !disabled ? <button type="button" className={`${linkButton} text-red-700`} onClick={() => remove(r.key)}>Remove</button> : null}</td>
      </tr>;
    })}</tbody>
  </table></div>;
}
