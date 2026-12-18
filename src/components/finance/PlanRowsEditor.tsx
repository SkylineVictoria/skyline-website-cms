// PAYMENT-PLAN-ROWS (owner 2026-12-09): the instalment rows of a payment plan, edited directly: on the library plan form and the student
// plan editors (draft and Propose change). Drag a row by its handle (or Move up / Move down) to move its amount to another place: the due
// dates stay where they are, in date order. Edit amounts and dates, add and remove rows; on a student plan a row can be waived (excluded,
// with a reason) and paid rows are locked. The totals under the table compare the instalments with the tuition; the database checks every
// rule again when the rows are saved.
import { useState, type ReactNode } from "react";
import { Badge, Button, Field, Modal, TextInput } from "@/pages/admin/components/ui";
import { centsToDollars } from "@/lib/financeAdmin";
import { REORDER_HANDLE_CLASS, usePointerReorder } from "@/components/ui/usePointerReorder";
import { INSTALMENT, day, linkButton } from "./staff/format";
import { assessRows, balanceRow, moveAmount, movable, neighbour, putDifference, rowCents, type PlanRow, type RowCheckOptions } from "./planRows";

export interface PlanRowsEditorProps {
  rows: PlanRow[];
  /** Every manual change (drag, move, amount, date, add, remove, waive): the plan is then "Custom". */
  onChange: (rows: PlanRow[]) => void;
  /** The tuition the instalments must add up to (null: unknown yet). */
  totalCents: number | null;
  totalLabel?: string;
  checks?: RowCheckOptions;
  /** true (library, student draft): a difference blocks saving and shows as an error; false (a variation): a warning. */
  differenceBlocks?: boolean;
  /** "edit": the invoice date is edited (student draft); "show": shown only (library); "none": not shown. */
  issue?: "edit" | "show" | "none";
  /** PLAN-NO-DATES (owner 2026-12-18): false = a course's payment plan: instalments only (number and amount); the dates are worked out when it is
   *  attached to a student (the first due on the student's start date). */
  dates?: boolean;
  /** Student plans: a row can be waived (excluded with a reason) instead of $0. */
  waive?: boolean;
  /** Selection checkboxes (split / combine). */
  selectable?: boolean;
  readOnly?: boolean;
  /** The row Add row appends after the last one. */
  newRow: (last: PlanRow | undefined) => PlanRow;
  /** A typed due date (the library also keeps it as days after the start). */
  dateChange?: (row: PlanRow, date: string) => PlanRow;
  testId?: string;
}

export default function PlanRowsEditor({ rows, onChange, totalCents, totalLabel = "Tuition", checks, differenceBlocks = true, issue = "none", waive = false,
  selectable = false, readOnly = false, newRow, dateChange, testId = "plan-rows-editor", dates = true }: PlanRowsEditorProps) {
  const [waiving, setWaiving] = useState<PlanRow | null>(null); const [waiveReason, setWaiveReason] = useState("");
  const reorder = usePointerReorder((from, to) => onChange(moveAmount(rows, from, to)));
  const a = assessRows(rows, totalCents, { ...checks, waive, differenceBlocks });
  const set = (key: string, patch: Partial<PlanRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const setDate = (r: PlanRow, date: string) => onChange(rows.map((x) => (x.key === r.key ? (dateChange ? dateChange(x, date) : { ...x, dueDate: date }) : x)));
  const move = (index: number, step: -1 | 1) => { const to = neighbour(rows, index, step); if (to !== null) onChange(moveAmount(rows, index, to)); };
  const balance = balanceRow(rows);
  const fixed = totalCents != null ? putDifference(rows, totalCents) : null;
  const selectableRows = rows.filter(movable);
  const allOn = selectableRows.length > 0 && selectableRows.every((r) => r.selected);
  const cols = 4 + (dates ? 1 : 0) + (selectable ? 1 : 0) + (dates && issue !== "none" ? 1 : 0);
  let n = 0;

  return <div className="space-y-2" data-testid={testId}>
    {!readOnly ? <p className="text-xs text-foreground-600">Drag a row by its <span className="inline-flex h-5 w-4 items-center justify-center rounded border border-background-300 bg-white align-middle"><i className="ri-draggable" aria-hidden="true" /></span> handle
      (or use the arrows) to move its amount to another instalment{dates ? ": the due dates stay in date order" : ""}.</p> : null}
    <div className="overflow-x-auto rounded border border-background-200"><table className="w-full text-sm">
      <thead className="bg-background-100 text-left text-xs text-foreground-600"><tr>
        {selectable ? <th className="w-8 px-2 py-1.5"><input type="checkbox" aria-label="Select all" checked={allOn} disabled={readOnly || !selectableRows.length}
          onChange={(e) => onChange(rows.map((r) => (movable(r) ? { ...r, selected: e.target.checked } : r)))} /></th> : null}
        <th className="w-9 px-2 py-1.5"><span className="sr-only">Move</span></th><th className="px-2">#</th>
        {dates && issue !== "none" ? <th className="px-2">Invoice issued</th> : null}{dates ? <th className="px-2">Due date</th> : null}<th className="px-2">Amount</th><th className="px-2">Status</th>
      </tr></thead>
      <tbody>{rows.map((r, index) => {
        const canMove = movable(r) && !readOnly;
        const errs = a.problems[r.key] ?? [];
        if (!r.excluded) n += 1;
        const up = canMove ? neighbour(rows, index, -1) : null, down = canMove ? neighbour(rows, index, 1) : null;
        return <RowFragment key={r.key} errors={errs} cols={cols}>
          <tr {...reorder.target(index, canMove)} data-testid="plan-row"
            className={`border-t border-background-200 align-top ${r.excluded ? "bg-background-100/60 text-foreground-500" : ""}${reorder.rowClass(index)}`}>
            {selectable ? <td className="px-2 py-1.5"><input type="checkbox" aria-label={`Select instalment ${n}`} checked={r.selected} disabled={readOnly || !movable(r)}
              onChange={(e) => set(r.key, { selected: e.target.checked })} /></td> : null}
            <td className="px-2 py-1">{r.locked ? <span className="inline-flex h-9 w-7 items-center justify-center text-foreground-500" title="Paid or credited: this instalment cannot change or move (use a credit note)."
                aria-label="Locked: paid or credited"><i className="ri-lock-line" aria-hidden="true" /></span>
              : canMove ? <span role="button" tabIndex={-1} aria-label={`Drag instalment ${n} to move its amount`} title="Hold and slide to move this amount"
                  className={REORDER_HANDLE_CLASS} data-testid="plan-row-handle" {...reorder.handle(index)}><i className="ri-draggable" aria-hidden="true" /></span> : null}</td>
            <td className="px-2 py-2 tabular-nums">{r.excluded ? "—" : n}{r.label ? <span className="block text-xs text-foreground-500">{r.label}</span> : null}</td>
            {!dates ? null : issue === "edit" ? <td className="px-2 py-1"><TextInput type="date" value={r.issueDate} disabled={readOnly || r.locked || r.excluded} max={r.dueDate || undefined}
                onChange={(e) => set(r.key, { issueDate: e.target.value })} className="max-w-[10.5rem]" aria-label={`Instalment ${n}: invoice issue date`} /></td>
              : issue === "show" ? <td className="px-2 py-2 whitespace-nowrap">{day(r.issueDate)}</td> : null}
            {dates ? <td className="px-2 py-1"><TextInput type="date" value={r.dueDate} disabled={readOnly || r.locked || r.excluded} onChange={(e) => setDate(r, e.target.value)}
              className="max-w-[10.5rem]" aria-label={`Instalment ${n}: due date`} aria-invalid={errs.length > 0} data-testid="plan-row-date" />
              {r.originalDue && r.dueDate && r.dueDate !== r.originalDue ? <span className="block text-xs text-foreground-500">was {day(r.originalDue)}</span> : null}</td> : null}
            <td className="px-2 py-1"><div className="relative max-w-[9rem]"><span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-foreground-500">$</span>
              <TextInput inputMode="decimal" value={r.excluded ? "0.00" : r.amountText} disabled={readOnly || r.locked || r.excluded} onChange={(e) => set(r.key, { amountText: e.target.value })}
                className={`pl-6 ${rowCents(r) === null && !r.excluded ? "border-red-400" : ""}`} aria-label={`Instalment ${n}: amount`} aria-invalid={errs.length > 0} data-testid="plan-row-amount" /></div></td>
            <td className="px-2 py-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <RowStatus row={r} isBalance={!r.excluded && balance?.key === r.key && rows.filter(movable).length > 1} />
                {!readOnly ? <span className="ml-auto inline-flex items-center gap-0.5">
                  <IconButton icon="ri-arrow-up-line" label={`Move instalment ${n}'s amount up`} disabled={up === null} onClick={() => move(index, -1)} />
                  <IconButton icon="ri-arrow-down-line" label={`Move instalment ${n}'s amount down`} disabled={down === null} onClick={() => move(index, 1)} />
                  {waive && !r.locked ? (r.excluded
                    ? <button type="button" className={linkButton} onClick={() => set(r.key, { excluded: false, excludeReason: null })}>Restore</button>
                    : r.id ? <button type="button" className={linkButton} onClick={() => { setWaiving(r); setWaiveReason(""); }}>Waive</button> : null) : null}
                  {!r.locked && !r.excluded ? <button type="button" className={`${linkButton} ml-1 text-red-700`} aria-label={`Remove instalment ${n}`}
                    onClick={() => onChange(rows.filter((x) => x.key !== r.key))}>Remove</button> : null}
                </span> : null}
              </div>
            </td>
          </tr>
        </RowFragment>;
      })}</tbody>
    </table></div>
    {!readOnly ? <Button size="sm" variant="outline" icon="ri-add-line" onClick={() => onChange([...rows, newRow(rows[rows.length - 1])])} data-testid="plan-row-add">Add row</Button> : null}
    <p className="text-sm text-foreground-800" data-testid="plan-rows-totals">
      {totalLabel} {totalCents != null ? centsToDollars(totalCents) : "—"} · Instalments total {a.sum !== null ? centsToDollars(a.sum) : "—"} · Difference{" "}
      <span className={a.difference ? (differenceBlocks ? "font-semibold text-red-700" : "font-semibold text-amber-800") : "font-semibold text-primary-800"}>
        {a.difference !== null ? centsToDollars(a.difference) : "—"}</span></p>
    {a.message ? <div role={differenceBlocks ? "alert" : undefined} data-testid="plan-rows-sum"
      className={`flex flex-wrap items-center gap-2 rounded border p-2 text-sm ${differenceBlocks ? "border-red-300 bg-red-50 text-red-700" : "border-amber-300 bg-amber-50 text-amber-900"}`}>
      <span>{a.message}</span>
      {!readOnly ? <Button size="sm" variant="outline" disabled={!fixed} title={fixed ? undefined : "The balance row would go to $0 or below: change the amounts instead."}
        onClick={() => fixed && onChange(fixed)} data-testid="plan-rows-put-difference">Put the difference in the balance row</Button> : null}
    </div> : null}
    <Modal open={Boolean(waiving)} title="Waive this instalment" onClose={() => setWaiving(null)}
      footer={<><Button variant="outline" onClick={() => setWaiving(null)}>Cancel</Button>
        <Button disabled={!waiveReason.trim()} onClick={() => { if (waiving) set(waiving.key, { excluded: true, excludeReason: waiveReason.trim(), selected: false }); setWaiving(null); }}>Waive</Button></>}>
      <div className="space-y-3">
        <p className="text-sm text-foreground-700">The instalment due {day(waiving?.dueDate)} leaves the plan's totals and stays listed with the reason. A lower total follows the approval rules (a reduction needs the CEO).</p>
        <Field label="Reason" required><TextInput value={waiveReason} maxLength={1000} onChange={(e) => setWaiveReason(e.target.value)} autoFocus /></Field>
      </div>
    </Modal>
  </div>;
}

/** A row and, under it, its problems in red. */
function RowFragment({ children, errors, cols }: { children: ReactNode; errors: string[]; cols: number }) {
  return <>{children}{errors.length ? <tr><td colSpan={cols} className="px-2 pb-1.5 text-xs text-red-700" role="alert">{errors.join(" ")}</td></tr> : null}</>;
}

function IconButton({ icon, label, disabled, onClick }: { icon: string; label: string; disabled: boolean; onClick: () => void }) {
  return <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick}
    className="inline-flex h-7 w-7 items-center justify-center rounded text-foreground-600 hover:bg-background-100 hover:text-primary-700 disabled:cursor-not-allowed disabled:opacity-40">
    <i className={icon} aria-hidden="true" /></button>;
}

function RowStatus({ row: r, isBalance }: { row: PlanRow; isBalance: boolean }) {
  return <>
    {r.locked ? <Badge tone="success">Paid {centsToDollars(r.paidCents)} · locked</Badge>
      : r.excluded ? <span className="text-xs">Waived{r.excludeReason ? `: ${r.excludeReason}` : ""}</span>
      : r.status ? <Badge tone={INSTALMENT[r.status]?.tone ?? "muted"}>{INSTALMENT[r.status]?.label ?? r.status}</Badge>
      : r.originalDue === null && r.id === undefined && r.k === undefined ? <Badge tone="primary">New</Badge> : null}
    {isBalance ? <span className="text-xs text-foreground-500">(balance)</span> : null}
    {r.invoiceNumber ? <span className="font-mono text-xs text-foreground-500">{r.invoiceNumber}</span> : null}
  </>;
}
