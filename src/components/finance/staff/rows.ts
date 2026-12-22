// PAYMENT-CHARTS (owner 2026-12-09): the editable instalment rows of the draft editor and of Propose change: a student instalment as an
// editable row and the rows sent to save_draft / propose. PAYMENT-PLAN-ROWS: the row model and its arithmetic are shared with the library
// form (../planRows); rows are always sent in display order, which is date order.
import type { PlanRowInput, RecalcResult, StaffInstalment } from "@/lib/studentPayments";
import { centsToInput } from "./format";
import { emptyRow, rowCents, type PlanRow } from "../planRows";

export type Row = PlanRow;
export { emptyRow as blankRow, nextMonth, rowCents, rowsSum } from "../planRows";

export const rowFrom = (i: StaffInstalment): Row => ({
  key: i.id, id: i.id, amountText: centsToInput(i.amountCents), dueDate: i.dueDate, issueDate: i.issueDate ?? "", label: i.label, locked: i.locked, excluded: i.excluded,
  excludeReason: i.excludeReason, status: i.status, invoiceNumber: i.invoiceNumber, paidCents: i.paidCents + i.creditedCents, selected: false, originalDue: i.dueDate,
});
export const byDate = (rows: Row[]) => [...rows].sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999"));

/** The rows a recalculation returns, as editable rows: a row that keeps an instalment's id keeps its status, invoice and original date. */
export function rowsFromRecalc(result: RecalcResult, instalments: StaffInstalment[]): Row[] {
  const byId = new Map(instalments.map((i) => [i.id, i]));
  return result.rows.map((x) => {
    const i = x.id ? byId.get(x.id) : undefined;
    const base = i ? rowFrom(i) : emptyRow(x.dueDate);
    return { ...base, amountText: centsToInput(x.amountCents), dueDate: x.dueDate, issueDate: x.issueDate ?? "", locked: x.locked, excluded: false, excludeReason: null };
  });
}

/** Rows for save_draft / propose, in display order (date order): a waived row is sent excluded with its reason. */
export const toInput = (rows: Row[], withIssue: boolean): PlanRowInput[] => rows.map((r) => ({
  ...(r.id ? { id: r.id } : {}), amountCents: rowCents(r) ?? 0, dueDate: r.dueDate,
  ...(withIssue ? { issueDate: r.issueDate || null, label: r.label } : {}),
  ...(r.excluded ? { excluded: true, excludeReason: r.excludeReason } : {}),
}));

/** The amount most rows have (the calculator's starting amount). */
export function commonAmount(rows: Row[]): number | null {
  const counts = new Map<number, number>();
  rows.filter((r) => !r.locked && !r.excluded).forEach((r) => { const c = rowCents(r); if (c !== null && c > 0) counts.set(c, (counts.get(c) ?? 0) + 1); });
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? null;
}

/** PLAN-LAST-INSTALMENT (owner 2026-12-22): the rows being edited, fitted to the latest allowed date by the database (payment_plan_fit_preview):
 *  new amounts and dates by instalment id; rows dropped by "fewer instalments" are removed from a draft and waived (with the reason) on a live plan. */
export function rowsFromFit(rows: Row[], fit: { rows: { id: string; amountCents: number; dueDate: string; excluded: boolean }[] }, live: boolean, reason: string): Row[] {
  const byId = new Map(fit.rows.map((x) => [x.id, x]));
  return rows.flatMap((r) => {
    const x = r.id ? byId.get(r.id) : undefined;
    if (!x) return [r];
    if (x.excluded) return live ? [{ ...r, excluded: true, excludeReason: reason }] : [];
    const moved = x.dueDate !== r.dueDate;
    return [{ ...r, amountText: centsToInput(x.amountCents), dueDate: x.dueDate, issueDate: moved ? "" : r.issueDate }];
  });
}
