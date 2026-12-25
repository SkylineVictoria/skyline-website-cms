// HR-PORTAL-TIDY (owner 2026-12-25): what Approve hours says about a timesheet: warnings in plain words, the steps of a period and the days of one person.
// Display only: every figure comes from the database (hr_period_timesheets) and nothing here changes or decides one.
// rule-policy: technical hr-portal-tidy 2026-12-25 owner (HR-PORTAL-TIDY): wording of the screen; no configurable value.
import type { HolidayDay, LeaveDay, PayPeriod, PaySchedule, Shift, TimeEvent, TimesheetRow } from "./hrmsApi";

export interface HoursWarning { key: "punch_out" | "break" | "still_in" | "hours" | "rate"; text: string; /** It cannot be approved until this is put right. */ blocks: boolean }
const n = (v: number | string | null | undefined) => Number(v ?? 0);

export function hoursWarnings(r: Pick<TimesheetRow, "flags" | "openShifts" | "workedHours" | "paidLeaveHours" | "unpaidLeaveHours" | "holidayHours" | "unpaidHolidayHours" | "ordinaryHours" | "rate">): HoursWarning[] {
  const list: HoursWarning[] = [];
  if (r.flags.includes("missing_punch_out")) list.push({ key: "punch_out", text: "Missing punch-out", blocks: true });
  else if (r.openShifts) list.push({ key: "still_in", text: "Still punched in", blocks: true });
  if (r.flags.includes("unclosed_break")) list.push({ key: "break", text: "Break not ended", blocks: true });
  const missing = n(r.ordinaryHours) - (n(r.workedHours) + n(r.paidLeaveHours) + n(r.unpaidLeaveHours) + n(r.holidayHours) + n(r.unpaidHolidayHours));
  if (missing > 0.005) list.push({ key: "hours", text: `Hours missing: ${missing.toFixed(2)} h`, blocks: false });
  if (r.rate === null || r.rate === undefined) list.push({ key: "rate", text: "No pay rate", blocks: false });
  return list;
}

/** "Fortnightly" stays "Fortnightly"; "Head office" becomes "Head office (monthly)". */
export const scheduleLabel = (s: Pick<PaySchedule, "name" | "frequency">): string => (s.name.toLowerCase().includes(s.frequency) ? s.name : `${s.name} (${s.frequency})`);

export type StepState = "done" | "current" | "todo";
/** Open > Approved > Locked > Ready for Xero. */
export function periodSteps(period: Pick<PayPeriod, "status">, rows: Pick<TimesheetRow, "approval" | "xeroEmployeeId">[]): { label: string; hint: string; state: StepState }[] {
  const approved = rows.filter((r) => r.approval?.status === "approved").length, all = rows.length > 0 && approved === rows.length;
  const locked = period.status !== "open", ready = locked && all && rows.every((r) => r.xeroEmployeeId), sent = period.status === "exported";
  const steps: [string, string, boolean][] = [
    ["Open", "Times can be corrected", all || locked], ["Approved", `${approved} of ${rows.length}`, all],
    ["Locked", "Leave added to balances", locked], [sent ? "Exported to Xero" : "Ready for Xero", sent ? "Final" : locked && all && !ready ? "Xero employee ID missing" : "", ready || sent],
  ];
  const now = steps.findIndex(([, , done]) => !done);
  return steps.map(([label, hint, done], i) => ({ label, hint, state: done ? "done" : i === now ? "current" : "todo" }));
}

export interface HoursDay { date: string; shifts: Shift[]; events: TimeEvent[]; leave: LeaveDay[]; holidays: HolidayDay[] }
/** One person's days with something on them, first to last. */
export function hoursDays(row: Pick<TimesheetRow, "shifts" | "leave" | "holidays">, events: TimeEvent[]): HoursDay[] {
  const days = new Map<string, HoursDay>();
  const day = (date: string) => { const d = days.get(date) ?? { date, shifts: [], events: [], leave: [], holidays: [] }; days.set(date, d); return d; };
  row.shifts.forEach((s) => day(s.workDate).shifts.push(s)); row.leave.forEach((l) => day(l.day).leave.push(l)); row.holidays.forEach((h) => day(h.day).holidays.push(h));
  events.filter((e) => e.kind !== "void" && !e.supersededBy).forEach((e) => day(e.workDate).events.push(e));
  return [...days.values()].map((d) => ({ ...d, events: d.events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) })).sort((a, b) => (a.date < b.date ? -1 : 1));
}
