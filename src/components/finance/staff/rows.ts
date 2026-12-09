// PAYMENT-CHARTS (owner 2026-12-09): the editable instalment rows of the draft editor and of Propose change, and their arithmetic.
import type { PlanRowInput, StaffInstalment } from "@/lib/studentPayments";
import { centsToInput, parseMoney } from "./format";

export interface Row {
  key: string; id?: string; amountText: string; dueDate: string; issueDate: string; label: string | null; locked: boolean; excluded: boolean;
  excludeReason: string | null; status: string | null; invoiceNumber: string | null; paidCents: number; selected: boolean;
  /** The due date before any change (a variation compares with it). */
  originalDue: string | null;
}
let seq = 0;
export const newKey = () => `new-${++seq}`;
export const rowFrom = (i: StaffInstalment): Row => ({
  key: i.id, id: i.id, amountText: centsToInput(i.amountCents), dueDate: i.dueDate, issueDate: i.issueDate ?? "", label: i.label, locked: i.locked, excluded: i.excluded,
  excludeReason: i.excludeReason, status: i.status, invoiceNumber: i.invoiceNumber, paidCents: i.paidCents + i.creditedCents, selected: false, originalDue: i.dueDate,
});
export const blankRow = (dueDate: string, cents = 0): Row => ({
  key: newKey(), amountText: centsToInput(cents), dueDate, issueDate: "", label: null, locked: false, excluded: false, excludeReason: null, status: null,
  invoiceNumber: null, paidCents: 0, selected: false, originalDue: null,
});
export const rowCents = (r: Row) => parseMoney(r.amountText);
/** The sum of the rows that count (not excluded); null when an amount is not a number. */
export function rowsSum(rows: Row[]): number | null {
  let s = 0;
  for (const r of rows) { if (r.excluded) continue; const c = rowCents(r); if (c === null) return null; s += c; }
  return s;
}
export const byDate = (rows: Row[]) => [...rows].sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999"));
/** One month after an ISO date (the next added row's suggested due date; the last day of a shorter month). */
export function nextMonth(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
}
/** Rows for save_draft / propose. */
export const toInput = (rows: Row[], withIssue: boolean): PlanRowInput[] => rows.map((r) => ({
  ...(r.id ? { id: r.id } : {}), amountCents: rowCents(r) ?? 0, dueDate: r.dueDate, ...(withIssue ? { issueDate: r.issueDate || null, label: r.label } : {}),
  ...(r.excluded ? { excluded: true } : {}),
}));
/** Puts a difference on the first or last unlocked row (balance top / bottom); false when there is none or it would go to 0 or below. */
export function putDifference(rows: Row[], diffCents: number, where: "first" | "last"): Row[] | null {
  const open = byDate(rows).filter((r) => !r.locked && !r.excluded);
  const target = where === "first" ? open[0] : open[open.length - 1];
  if (!target) return null;
  const next = (rowCents(target) ?? 0) + diffCents;
  if (next <= 0) return null;
  return rows.map((r) => (r.key === target.key ? { ...r, amountText: centsToInput(next) } : r));
}
