// HR-HOURS-DESK / HOURS-BULK-APPROVAL (owner 2026-12-25): what Approve hours says about a timesheet: ready or not and why, in plain words, and what a fix of a day
// needs. Display only: ready or not, every figure and every change come from the database (hr_period_timesheets, hr_timesheet_fix); nothing here decides one.
// rule-policy: technical hours-bulk-approval 2026-12-25 owner (HOURS-BULK-APPROVAL): wording and form of the screen; the rules are checked in the database.
import type { DayProblem, HolidayDay, HoursFix, LeaveDay, PaySchedule, PeriodSummary, Shift, TimeEvent, TimesheetRow } from "./hrmsApi";
import { reasonMissing } from "./reason";

/** "Fortnightly" stays "Fortnightly"; "Head office" becomes "Head office (monthly)". */
export const scheduleLabel = (s: Pick<PaySchedule, "name" | "frequency">): string => (s.name.toLowerCase().includes(s.frequency) ? s.name : `${s.name} (${s.frequency})`);
const h = (n: number) => `${Number(n).toFixed(2).replace(/\.?0+$/, "")} h`;

/** The ordinary hours that are paid: the hours worked, without the overtime. The same figure goes to Xero (hr.period_day_lines). "ordinaryHours" from the database is the normal hours of the period. */
export const ordinaryPaid = (r: Pick<PeriodSummary, "workedHours" | "overtimeHours">): number => Math.max(0, Math.round((Number(r.workedHours) - Number(r.overtimeHours)) * 100) / 100);

type StateRow = Pick<TimesheetRow, "state" | "running" | "approval">;
export type HoursState = "ready" | "look" | "approved" | "running";
/** Ready, Needs a look or Approved; "running" is a period that has not ended with nothing wrong so far. */
export const hoursState = (r: StateRow): HoursState => (r.state === "look" && r.running ? "running" : r.state);
export const STATE_LABEL: Record<HoursState, string> = { ready: "Ready", look: "Needs a look", approved: "Approved", running: "Period not ended" };

/** Why somebody needs a look, one short phrase each. */
export function whyLook(r: Pick<TimesheetRow, "problems" | "missingHours" | "approval" | "state">): string[] {
  if (r.state !== "look") return [];
  const words = { punch_out: "missing punch-out", still_in: "still punched in", break: "break not ended", hours: `${h(r.missingHours)} missing`, rate: "no pay rate", changed: "changed after approval" };
  return [...(r.approval?.status === "rejected" ? ["rejected"] : []), ...r.problems.map((p) => words[p])];
}
/** What is wrong with a day. */
export function dayProblem(p: DayProblem): string {
  if (p.problem === "punch_out") return "Punched in but never punched out.";
  if (p.problem === "still_in") return "Still punched in.";
  if (p.problem === "break") return "A break was started but never ended.";
  if (p.problem === "absent") return "No punch, leave or public holiday.";
  return `${h(p.missing)} short: ${h(Number(p.worked) + Number(p.away))} of ${h(p.expected)}.`;
}

export type FixKind = HoursFix["kind"];
export const FIX_LABEL: Record<FixKind, string> = { punch: "Worked, forgot to punch", leave: "Paid leave", unpaid: "Unpaid time off", other: "Other" };
/** What can be said about a day. A missing punch-out or break end is put right with the time; in a running period only what changes the hours can be saved. */
export const fixKinds = (p: Pick<DayProblem, "problem">, ended: boolean): FixKind[] =>
  p.problem === "punch_out" || p.problem === "break" ? ["punch"] : p.problem === "still_in" ? [] : ended ? ["punch", "leave", "unpaid", "other"] : ["punch", "leave"];

export type TimeKey = "in" | "from" | "to" | "out";
export interface FixDraft { kind: FixKind | ""; times: Partial<Record<TimeKey, string>>; leaveTypeId: string; reason: string }
export const emptyFix = (p?: Pick<DayProblem, "problem">): FixDraft => ({ kind: p && (p.problem === "punch_out" || p.problem === "break") ? "punch" : "", times: {}, leaveTypeId: "", reason: "" });
/** The times to ask for. On a day with a punch-in only the missing ones; a break is optional on a day without punches. */
export function fixTimes(p: Pick<DayProblem, "problem">, onBreak = false): { key: TimeKey; label: string; optional?: boolean }[] {
  if (p.problem === "break") return [{ key: "to", label: "Break ended" }];
  if (p.problem === "punch_out") return [...(onBreak ? [{ key: "to" as const, label: "Break ended" }] : []), { key: "out", label: "Punched out" }];
  return [{ key: "in", label: "Punched in" }, { key: "from", label: "Break from", optional: true }, { key: "to", label: "Break to", optional: true }, { key: "out", label: "Punched out" }];
}
/** What is still missing ("" when the day can be saved). */
export function fixMissing(d: FixDraft, p: Pick<DayProblem, "problem">, onBreak = false): string {
  if (!d.kind) return "what happened";
  if (d.kind === "punch") {
    if (fixTimes(p, onBreak).some((t) => !t.optional && !d.times[t.key])) return "the missing times";
    if (p.problem !== "break" && !onBreak && Boolean(d.times.from) !== Boolean(d.times.to)) return "both times of the break";
  }
  if (d.kind === "leave" && !d.leaveTypeId) return "the leave type";
  return reasonMissing(d.reason);
}
const KIND_OF: Record<TimeKey, "punch_in" | "break_start" | "break_end" | "punch_out"> = { in: "punch_in", from: "break_start", to: "break_end", out: "punch_out" };
/** The answer for one day as the database takes it. There is no way to give a total. */
export function toFix(date: string, d: FixDraft, p: Pick<DayProblem, "problem">, onBreak = false): HoursFix {
  const kind = d.kind || "other", reason = d.reason.trim();
  return { date, kind, reason, ...(kind === "punch" ? { times: fixTimes(p, onBreak).flatMap((t) => (d.times[t.key] ? [{ kind: KIND_OF[t.key], at: d.times[t.key] as string }] : [])) } : {}), ...(kind === "leave" ? { leaveTypeId: d.leaveTypeId } : {}) };
}
/** The days on which the chosen people have the same problem, the most shared first. */
export function sharedDays(rows: Pick<TimesheetRow, "profileId" | "problemDays">[]): { key: string; day: DayProblem; people: string[] }[] {
  const days = new Map<string, { key: string; day: DayProblem; people: string[] }>();
  for (const r of rows) for (const p of r.problemDays) {
    if (p.problem === "still_in") continue;
    const key = `${p.date} ${p.problem}`, d = days.get(key) ?? { key, day: p, people: [] };
    d.people.push(r.profileId); days.set(key, d);
  }
  return [...days.values()].sort((a, b) => b.people.length - a.people.length || (a.key < b.key ? -1 : 1));
}
/** Milliseconds between two status chips changing down a list: about 90 each, never more than about a second in all. */
export const waveStep = (count: number): number => (count > 1 ? Math.min(90, 1000 / (count - 1)) : 0);

export interface HoursDay { date: string; shifts: Shift[]; events: TimeEvent[]; leave: LeaveDay[]; holidays: HolidayDay[] }
/** One person's days with something on them, first to last. */
export function hoursDays(row: Pick<TimesheetRow, "shifts" | "leave" | "holidays">, events: TimeEvent[]): HoursDay[] {
  const days = new Map<string, HoursDay>();
  const day = (date: string) => { const d = days.get(date) ?? { date, shifts: [], events: [], leave: [], holidays: [] }; days.set(date, d); return d; };
  row.shifts.forEach((s) => day(s.workDate).shifts.push(s)); row.leave.forEach((l) => day(l.day).leave.push(l)); row.holidays.forEach((x) => day(x.day).holidays.push(x));
  events.filter((e) => e.kind !== "void" && !e.supersededBy).forEach((e) => day(e.workDate).events.push(e));
  return [...days.values()].map((d) => ({ ...d, events: d.events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) })).sort((a, b) => (a.date < b.date ? -1 : 1));
}
