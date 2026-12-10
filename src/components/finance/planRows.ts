// PAYMENT-PLAN-ROWS (owner 2026-12-09): the editable instalment rows shared by the library plan form and the student plan editors, and their
// arithmetic: a drag moves a row's amount (the due dates stay where they are, in date order), the row checks the database repeats (amount
// above $0, due dates in order and not before the course start, no invoice after its due date) and the instalments total against the tuition.
import { centsToDollars } from "@/lib/financeAdmin";
import { centsToInput, monthAdd, parseMoney } from "@/lib/studentPaymentsRules";

export interface PlanRow {
  key: string; id?: string; amountText: string; dueDate: string; issueDate: string; label: string | null;
  /** Paid or credited (student plans): never changes, never dragged. */
  locked: boolean;
  /** Waived (student plans): sent as excluded with its reason; out of the totals and the date order. */
  excluded: boolean; excludeReason: string | null;
  /** The row that takes the remainder (moves with its amount when dragged). */
  balance?: boolean;
  status: string | null; invoiceNumber: string | null; paidCents: number; selected: boolean;
  /** The due date before any change (a student row; null for a new row). */
  originalDue: string | null;
  /** Library rows: the k-th frequency date from the course start, or (an edited date) days after the start. */
  k?: number | null; dueDays?: number | null;
}

let seq = 0;
export const newRowKey = () => `row-${++seq}`;
export const emptyRow = (dueDate: string, cents = 0): PlanRow => ({
  key: newRowKey(), amountText: centsToInput(cents), dueDate, issueDate: "", label: null, locked: false, excluded: false, excludeReason: null,
  status: null, invoiceNumber: null, paidCents: 0, selected: false, originalDue: null,
});

export const rowCents = (r: PlanRow) => parseMoney(r.amountText);
/** A row whose amount can be dragged, moved or receive another row's amount. */
export const movable = (r: PlanRow) => !r.locked && !r.excluded;

/** The sum of the rows that count (not waived); null when an amount is not a number. */
export function rowsSum(rows: PlanRow[]): number | null {
  let s = 0;
  for (const r of rows) { if (r.excluded) continue; const c = rowCents(r); if (c === null) return null; s += c; }
  return s;
}

/** Moves the amount at display position `from` to position `to`; the movable rows between shift by one. Dates, ids and locked rows stay. */
export function moveAmount(rows: PlanRow[], from: number, to: number): PlanRow[] {
  const slots = rows.map((r, i) => (movable(r) ? i : -1)).filter((i) => i >= 0);
  const a = slots.indexOf(from), b = slots.indexOf(to);
  if (a < 0 || b < 0 || a === b) return rows;
  const values = slots.map((i) => ({ amountText: rows[i].amountText, balance: rows[i].balance }));
  const [moved] = values.splice(a, 1);
  values.splice(b, 0, moved);
  const next = [...rows];
  slots.forEach((i, n) => { next[i] = { ...rows[i], ...values[n] }; });
  return next;
}
/** The display position of the next movable row above (-1) or below (+1), or null. */
export function neighbour(rows: PlanRow[], index: number, step: -1 | 1): number | null {
  for (let i = index + step; i >= 0 && i < rows.length; i += step) if (movable(rows[i])) return i;
  return null;
}

/** "Instalments total $7,900.00, $100.00 less than the tuition of $8,000.00." (null when they match), as public.payment_sum_message. */
export function sumMessage(sum: number, total: number): string | null {
  if (sum === total) return null;
  return `Instalments total ${centsToDollars(sum)}, ${centsToDollars(Math.abs(sum - total))} ${sum < total ? "less" : "more"} than the tuition of ${centsToDollars(total)}.`;
}

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
export interface RowCheckOptions {
  /** Not before this date (the course start, or the library's sample start). */
  courseStart?: string | null;
  /** "changed": only a new or changed due date is checked against the course start (student plans: an unchanged row keeps its date). */
  startCheck?: "all" | "changed";
  /** Student plans: a row of $0 is waived instead (the message says so). */
  waive?: boolean;
}
/** Each row's problems (shown in red under the row), keyed by row key; the same rules the database applies when the rows are saved. */
export function rowProblems(rows: PlanRow[], opts: RowCheckOptions = {}): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  let prev: string | null = null;
  for (const r of rows) {
    if (r.excluded) continue;
    const p: string[] = [];
    const c = rowCents(r);
    if (!r.locked) {
      if (c === null) p.push("Enter the amount as dollars and cents.");
      else if (c <= 0) p.push(opts.waive ? "Enter an amount of more than $0 (or waive the instalment)." : "Enter an amount of more than $0.");
    }
    if (!r.dueDate) p.push("Enter the due date.");
    else {
      const checkStart = opts.startCheck === "changed" ? r.dueDate !== r.originalDue : true;
      if (!r.locked && opts.courseStart && checkStart && r.dueDate < opts.courseStart) p.push(`Due before the course start (${dmy(opts.courseStart)}).`);
      if (prev && r.dueDate <= prev) p.push("Due on or before the instalment above: keep the due dates in order.");
      if (r.issueDate && r.issueDate > r.dueDate) p.push("The invoice date is after its due date.");
      prev = r.dueDate;
    }
    if (p.length) out[r.key] = p;
  }
  return out;
}

export interface RowsAssessment { problems: Record<string, string[]>; sum: number | null; difference: number | null; message: string | null; block: string | null }
/** The rows' state: their problems, the total, the difference from the tuition and (when the rows cannot be saved) why. */
export function assessRows(rows: PlanRow[], totalCents: number | null, opts: RowCheckOptions & { differenceBlocks?: boolean } = {}): RowsAssessment {
  const problems = rowProblems(rows, opts);
  const sum = rowsSum(rows);
  const difference = sum !== null && totalCents != null ? sum - totalCents : null;
  const message = sum !== null && totalCents != null ? sumMessage(sum, totalCents) : null;
  const block = Object.keys(problems).length ? "Fix the instalments marked in red." : sum === null ? "Enter every amount as dollars and cents."
    : opts.differenceBlocks && message ? message : null;
  return { problems, sum, difference, message, block };
}

/** The balance row: the one flagged as the balance, else the last row that can change. */
export function balanceRow(rows: PlanRow[]): PlanRow | undefined {
  const open = rows.filter(movable);
  return open.find((r) => r.balance) ?? open[open.length - 1];
}
/** Adds the difference to the tuition to the balance row; null when there is none or it would go to $0 or below. */
export function putDifference(rows: PlanRow[], totalCents: number): PlanRow[] | null {
  const sum = rowsSum(rows); const target = balanceRow(rows);
  if (sum === null || !target) return null;
  const next = (rowCents(target) ?? 0) + (totalCents - sum);
  if (next <= 0) return null;
  return rows.map((r) => (r.key === target.key ? { ...r, amountText: centsToInput(next) } : r));
}

/** "6 × $1,300.00 + $200.00": the regular amount and the others, in row order. */
export function scheduleSummary(rows: PlanRow[]): string {
  const amounts = rows.filter(movable).map(rowCents).filter((c): c is number => c !== null);
  if (!amounts.length) return "";
  const counts = new Map<number, number>();
  amounts.forEach((a) => counts.set(a, (counts.get(a) ?? 0) + 1));
  const regular = [...counts.entries()].sort((x, y) => y[1] - x[1] || y[0] - x[0])[0][0];
  const others = amounts.filter((a) => a !== regular).map((a) => centsToDollars(a));
  return [`${counts.get(regular)} × ${centsToDollars(regular)}`, ...others].join(" + ");
}

// ---------------------------------------------------------------- dates (ISO YYYY-MM-DD, UTC arithmetic)
export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / 86400000);
/** The k-th date of a frequency from a start date, as public.payment_freq_date. */
export function freqDate(start: string, frequency: string, customDays: number | null, k: number): string {
  const day = Number(start.slice(8, 10));
  switch (frequency) {
    case "weekly": return addDays(start, 7 * k);
    case "fortnightly": return addDays(start, 14 * k);
    case "quarterly": return monthAdd(start, 3 * k, day);
    case "half_yearly": return monthAdd(start, 6 * k, day);
    case "custom": return addDays(start, (customDays || 30) * k);
    default: return monthAdd(start, k, day);
  }
}
/** One month after an ISO date (the next added row's suggested due date). */
export const nextMonth = (iso: string) => monthAdd(iso, 1, Number(iso.slice(8, 10)));
