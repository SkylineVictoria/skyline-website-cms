// HR-PEOPLE-CLEAR (owner 2026-12-30): leave in plain words, the same on an employee's Leave tab and in HR › Leave.
// rule-policy: technical hr-people-clear 2026-12-30 owner (HR-PEOPLE-CLEAR): words and rounding on the screen; balances, rules and entries come from the database; no configurable value.
import type { CasualSpan, LeaveBalance, LeaveType, LedgerEntry } from "@/lib/hrmsApi";
import { fmtDate, isoToday } from "@/lib/hrTime";

export const STARTING_REASON = "Starting balance from the old payroll";
export const round2 = (n: number) => Math.round(n * 100) / 100;
const count = (n: number, digits: number) => String(Number(n.toFixed(digits))).replace(/^-/, "−");
/** "12 h", "3.08 h" */
export const plainHours = (h: number | string | null | undefined) => `${count(Number(h ?? 0), 2)} h`;
/** "8.3 days" of their own working day. */
export const plainDays = (h: number | string | null | undefined, daily: number) => { const n = count(daily > 0 ? Number(h ?? 0) / daily : 0, 1); return `${n} ${n === "1" ? "day" : "days"}`; };
/** "14 to 27 Dec", "30 Nov to 13 Dec", "4 Jan 2027": the year only when it is not this one. */
export function dayRange(from: string, to: string): string {
  const year = to.slice(0, 4) === isoToday().slice(0, 4) && from.slice(0, 4) === to.slice(0, 4) ? {} : { year: "numeric" as const }, end = fmtDate(to, { day: "numeric", month: "short", ...year });
  return from === to ? end : from.slice(0, 7) === to.slice(0, 7) ? `${Number(from.slice(8, 10))} to ${end}` : `${fmtDate(from, { day: "numeric", month: "short", ...(from.slice(0, 4) === to.slice(0, 4) ? {} : year) })} to ${end}`;
}
/** One entry of the history: "+3.08 h" and "earned, 14 to 27 Dec". */
export function historyLine(l: LedgerEntry): { amount: string; words: string } {
  const h = Number(l.hours), amount = `${h > 0 ? "+" : ""}${plainHours(h)}`, dates = /(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})/.exec(l.reason), when = dates ? dayRange(dates[1], dates[2]) : dayRange(l.effectiveDate, l.effectiveDate), said = l.reason.replace(STARTING_REASON, "").replace(/\s*\(set to [\d.]+ h\)$/, "").trim(), why = said ? `. ${said}` : "";
  if (l.entryKind === "accrual") return { amount, words: `earned, ${when}` };
  if (l.entryKind === "taken") return { amount, words: `taken, ${when}` };
  if (l.requestId && dates) return { amount, words: `given back, leave ${when} was cancelled` };
  return { amount, words: l.entryKind === "opening" ? `starting balance, ${when}${why}` : `${h > 0 ? "added" : "taken off"}, ${when}${why}` };
}
export const UNPAID_CASUAL = "Unpaid for casual staff";
/** Is this leave unpaid because the person is casual on those days? The database decides the same way when it is saved (hr.leave_casual_unpaid). */
export function unpaidForCasual(type: { casualUnpaid?: boolean } | undefined, spans: CasualSpan[] | undefined, from: string, to: string): boolean {
  // rule-policy: technical hr-casual-leave-2 2026-12-30 owner (HR-CASUAL-LEAVE-2): the words before saving; the database decides per day and refuses leave over a change of job type.
  const first = from || isoToday(), last = to || first;
  return !!type?.casualUnpaid && (spans ?? []).some((s) => (!s.from || s.from <= last) && (!s.to || s.to >= first));
}
/** What a leave type gives, in one sentence. */
export function leaveLine(b: LeaveBalance, type: LeaveType | undefined, daily: number, casual = false): string {
  if (casual && b.casualUnpaid) return `${UNPAID_CASUAL}${type?.policy?.daysPerOccasion ? `. ${count(Number(type.policy.daysPerOccasion), 1)} days each time it is needed` : ", when needed"}`;
  const p = type?.policy, days = (n: number, paid = b.isPaid) => `${count(n, 1)} ${paid ? "paid " : ""}${n === 1 ? "day" : "days"}`;
  if (b.accrualMethod === "long_service") return `${plainHours(b.balanceHours)} built up${b.qualifyingYears === null ? "" : `. It can be taken after ${count(Number(b.qualifyingYears), 1)} years here (${count(Number(b.serviceYears ?? 0), 1)} so far)`}`;
  if (b.requiresBalance) return `${plainDays(b.availableHours ?? b.balanceHours, daily)} available`;
  if (b.accrualMethod === "entitlement" && p?.daysPerYear) { const full = Number(p.daysPerYear), left = b.availableHours === null || !daily ? full : Number(b.availableHours) / daily; return `${days(full)} a year, when needed${left < full - 0.05 ? `. ${days(left, false)} left` : ""}`; }
  if (p?.daysPerOccasion) return `${days(Number(p.daysPerOccasion))} each time it is needed`;
  if (p?.paidDaysPerOccasion) return `When needed. The first ${days(Number(p.paidDaysPerOccasion), false)} each time are paid`;
  return b.isPaid ? "Paid, when needed" : "No pay, agreed each time";
}

const pad = (n: number) => String(n).padStart(2, "0");
export const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayIso = () => isoOf(new Date());
/** The Australian financial year (1 July to 30 June) that contains the date. */
export function financialYear(d = new Date()): { from: string; to: string } {
  const y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1;
  return { from: `${y}-07-01`, to: `${y + 1}-06-30` };
}
