// STUDENT-PAYMENTS (owner 2026-12-09): the student plan's statuses, labels and the editor's checks (the database checks the same on
// save: public.student_payment_plan_admin). No Supabase client here (tests load it).

export type InstalmentStatus = "upcoming" | "due" | "overdue" | "partially_paid" | "paid" | "waived" | "on_hold" | "cancelled";
export type BadgeTone = "primary" | "accent" | "secondary" | "success" | "muted" | "warn";

// rule-policy: technical student-payments 2026-12-09 owner (STUDENT-PAYMENTS): the eight instalment statuses and their labels; no configurable value.
export const INSTALMENT_STATUS: Record<InstalmentStatus, { label: string; tone: BadgeTone }> = {
  upcoming: { label: "Upcoming", tone: "muted" },
  due: { label: "Due", tone: "warn" },
  overdue: { label: "Overdue", tone: "accent" },
  partially_paid: { label: "Partially paid", tone: "secondary" },
  paid: { label: "Paid", tone: "success" },
  waived: { label: "Waived", tone: "muted" },
  on_hold: { label: "On hold", tone: "secondary" },
  cancelled: { label: "Cancelled", tone: "muted" },
};
export const statusLabel = (s: string) => INSTALMENT_STATUS[s as InstalmentStatus]?.label ?? s;

export type ConcessionType = "concession" | "scholarship" | "fee_waiver" | "hardship" | "other";
export const CONCESSION_TYPES: { value: ConcessionType; label: string }[] = [
  { value: "concession", label: "Concession" }, { value: "scholarship", label: "Scholarship" }, { value: "fee_waiver", label: "Fee waiver" },
  { value: "hardship", label: "Hardship" }, { value: "other", label: "Other" },
];
export const concessionLabel = (t: string | null | undefined) => CONCESSION_TYPES.find((c) => c.value === t)?.label ?? "Concession / waiver";

// PAYMENT-CHARTS: staff record only bank transfer or EFTPOS (no cash); older methods stay for past payments.
export type PaymentMethod = "bank_transfer" | "eftpos" | "cash" | "card_reception" | "stripe" | "other";
export const PAYMENT_METHODS: Record<PaymentMethod, string> = {
  bank_transfer: "Bank transfer", eftpos: "EFTPOS", cash: "Cash", card_reception: "Card at reception", stripe: "Card online (Stripe)", other: "Other",
};
export const methodLabel = (m: string | null | undefined) => (m ? PAYMENT_METHODS[m as PaymentMethod] ?? m : "—");

export const PLAN_STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  active: { label: "Active", tone: "primary" }, on_hold: { label: "On hold", tone: "secondary" }, completed: { label: "Paid in full", tone: "success" },
  cancelled: { label: "Cancelled", tone: "muted" }, awaiting_signature: { label: "Awaiting signature", tone: "warn" },
};

/** "$1,234.50" from cents. */
export const money = (cents: number | null | undefined) =>
  `${(cents ?? 0) < 0 ? "-" : ""}$${(Math.abs(cents ?? 0) / 100).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Cents from what staff type ("1,000", "$500.5", "12.25"); null when it is not an amount. */
export function parseMoney(value: string): number | null {
  const v = value.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  return Math.round(Number(v) * 100);
}
export const centsToInput = (cents: number) => (cents / 100).toFixed(2);

/** The day of a month, or its last day when the month is shorter (as public.payment_month_add): 31 Jan + 1 month = 28/29 Feb. */
export function monthAdd(iso: string, months: number, day: number): string {
  const [y, m] = iso.slice(0, 10).split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const d = Math.min(Math.max(day, 1), last);
  return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export interface EditRow { id?: string; amountCents: number; dueDate: string; locked: boolean; paidCents: number; status?: string }

export const rowsTotal = (rows: readonly EditRow[]) => rows.reduce((s, r) => s + r.amountCents, 0);
/** What is still to place: the total payable less the instalments (positive: add; negative: too much). */
export const planDifference = (totalCents: number, rows: readonly EditRow[]) => totalCents - rowsTotal(rows);
/** The first row whose date comes before the previous one, else -1. */
export function outOfOrder(rows: readonly EditRow[]): number {
  for (let k = 1; k < rows.length; k++) if (rows[k].dueDate && rows[k - 1].dueDate && rows[k].dueDate < rows[k - 1].dueDate) return k;
  return -1;
}
/** An instalment whose amount may change: not paid, nothing paid on it. */
export const amountEditable = (r: EditRow) => !r.locked && r.paidCents === 0;

/**
 * "Spread the difference across unpaid instalments": the difference is shared equally over the instalments whose amount may change
 * (the last of them takes the cents); an amount never goes below 0. null when nothing can take it.
 */
export function spreadDifference(rows: readonly EditRow[], totalCents: number): EditRow[] | null {
  const diff = planDifference(totalCents, rows);
  const out = rows.map((r) => ({ ...r }));
  const editable = out.map((r, k) => (amountEditable(r) ? k : -1)).filter((k) => k >= 0);
  if (diff === 0) return out;
  if (diff > 0) {
    if (!editable.length) return null;
    const share = Math.floor(diff / editable.length);
    editable.forEach((k) => { out[k].amountCents += share; });
    out[editable[editable.length - 1]].amountCents += diff - share * editable.length;
    return out;
  }
  let need = -diff;
  while (need > 0) {
    const open = editable.filter((k) => out[k].amountCents > 0);
    if (!open.length) return null;
    const share = Math.floor(need / open.length);
    if (share === 0) { open.slice(-need).forEach((k) => { out[k].amountCents -= 1; }); need = 0; break; }
    for (const k of open) { const take = Math.min(share, out[k].amountCents); out[k].amountCents -= take; need -= take; }
  }
  return out;
}

/** The ESOS / National Code 2018 Standard 7.3 check: what is paid before the course starts (deposit + instalments due before it) against half the tuition. */
export function prepaidCheck(input: { depositCents: number; totalCents: number; rows: readonly EditRow[]; courseStartDate: string | null; coe: boolean }) {
  const before = input.courseStartDate ? input.rows.filter((r) => r.dueDate && r.dueDate < input.courseStartDate!).reduce((s, r) => s + r.amountCents, 0) : 0;
  const prepaid = input.depositCents + before;
  const tuition = input.depositCents + input.totalCents;
  return { prepaidCents: prepaid, tuitionCents: tuition, over: input.coe && !!input.courseStartDate && prepaid * 2 > tuition };
}

/** The next instalment's date when staff add one: a month after the last, on the plan's day of the month. */
export function nextDueDate(rows: readonly EditRow[], anchorDay: number | null, today: string): string {
  const last = [...rows].reverse().find((r) => r.dueDate)?.dueDate;
  if (!last) return today;
  return monthAdd(last, 1, anchorDay ?? Number(last.slice(8, 10)));
}

/** What the change means for the concession line: the course amount (after discount and deposit) less the total payable. */
export const concessionFor = (maxCents: number, totalCents: number) => Math.max(maxCents - totalCents, 0);

/** OVERDUE-PART-PAID (client 2026-12-14): the label of an overdue instalment that has a part payment is "Overdue (partially paid)".
 *  Display only: the status stays "overdue", so filters, totals and Pay now are unchanged. */
// rule-policy: technical overdue-part-paid OVERDUE-PART-PAID (client 2026-12-14): a display label only (overdue with any amount paid); no configurable value.
export const overdueLabel = (status: string, label: string, paidCents: number | null | undefined) =>
  status === "overdue" && (paidCents ?? 0) > 0 ? "Overdue (partially paid)" : label;

/** Pay now is offered on an instalment that is due, overdue or partly paid (an upcoming one is paid when it comes due). */
export const canPayNow = (status: string, balanceCents: number) => balanceCents >= 50 && ["due", "overdue", "partially_paid"].includes(status);
