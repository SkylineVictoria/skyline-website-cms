// ATTENDANCE-TABLE (owner 2026-12-24): what a day of attendance still misses, in plain words, and the counts, order and dates of the attendance table.
// Nothing here decides anything: every figure comes from the database (hr_att_board / hr_att_grid).
// rule-policy: technical attendance-table 2026-12-24 owner (ATTENDANCE-TABLE): wording and order of the table; no configurable value.
import type { BoardRow, BoardStatus, ComputerStart, DayRow } from "./attendance";
import { STATUS_LABEL } from "./attendanceWords";
import { addDays, fmtTime } from "./hrTime";

/** "17:00" -> "5:00 pm" */
export const showTime12 = (t: string | null | undefined): string => { const m = /^(\d{2}):(\d{2})/.exec(t ?? ""); return m ? `${+m[1] % 12 || 12}:${m[2]} ${+m[1] < 12 ? "am" : "pm"}` : t ?? ""; };

export type CheckState = "done" | "not" | "wait";
export interface Check { key: "in" | "breaks" | "hours" | "out" | "agent"; label: string; state: CheckState; /** What is missing; empty when done. */ text: string }
/** 135 -> "2 h 15 min" */
const span = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`);

/** "9:00 am to 9:08 am (8 min)": from the punch in until the computer was on, or the person punched out. */
// rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
export const gapWords = (g: ComputerStart["gaps"][number], zone: string): string => `${fmtTime(g.from, zone)} to ${g.to ? fmtTime(g.to, zone) : "now"} (${span(g.minutes)})`;

/** Punched in on time, breaks within the limit, full hours, punched out, desktop app running (only while Settings has it on). Nothing is expected on a day
 *  off, on leave, on a public holiday (worked or not) or on a day to come. */
/** HR-PORTAL-TIDY: somebody who worked on a public holiday is never late and misses nothing. */
export const workedHoliday = (r: DayRow): boolean => !!r.holiday && !!r.firstIn;
export function dayChecks(r: DayRow, agentOn: boolean): Check[] {
  if (workedHoliday(r)) return [];
  if (!r.firstIn) {
    if (r.status === "not_in") return [{ key: "in", label: "Punched in on time", state: "wait", text: "Not in yet" }];
    if (r.status === "late" || r.status === "absent") return [{ key: "in", label: "Punched in on time", state: "not", text: "No punch in" }];
    return [];
  }
  const missing = r.status === "missing" && !r.open, over = r.breaks.filter((b) => b.overBy > 0), short = r.expectedMinutes == null ? 0 : r.expectedMinutes - (r.netMinutes ?? 0);
  const checks: Check[] = [
    { key: "in", label: "Punched in on time", state: r.lateBy ? "not" : "done", text: r.lateBy ? `Late by ${span(r.lateBy)}` : "" },
    { key: "breaks", label: "Breaks within the limit", state: over.length ? "not" : "done", text: over.map((b) => `${b.name} over by ${span(b.overBy)}`).join(", ") },
    // without a punch out the hours are not known, so nothing is said about them
    ...(missing ? [] : [{ key: "hours" as const, label: "Full hours", state: short <= 0 ? "done" as const : r.open ? "wait" as const : "not" as const, text: short <= 0 ? "" : r.open ? `${span(short)} to go` : `${span(short)} short` }]),
    { key: "out", label: "Punched out", state: missing ? "not" : r.open ? "wait" : "done", text: missing ? "No punch out" : r.open ? "Not punched out yet" : "" },
  ];
  // nobody is measured by a computer they do not have
  const noComputer = r.today ? r.hasApp === false : r.computer?.linked === false;
  if (agentOn && !noComputer) {
    const gaps = r.computer?.gaps ?? [], ran = r.open ? r.online : r.activeMinutes != null;
    // rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
    if (r.status === "starting") checks.push({ key: "agent", label: "Computer started", state: "wait", text: "Starting computer" });
    else if (gaps.length) checks.push({ key: "agent", label: "Computer started", state: "not", text: `Computer not started ${gaps.map((g) => gapWords(g, r.timeZone)).join(", ")}` });
    else checks.push({ key: "agent", label: "Desktop app running", state: ran ? "done" : "not", text: ran ? "" : r.open ? "Desktop app is not running" : "Desktop app did not run" });
  }
  return checks;
}
export type DayResult = "done" | "not" | "wait" | "none";
export const dayResult = (checks: Check[]): DayResult => (!checks.length ? "none" : checks.some((c) => c.state === "not") ? "not" : checks.some((c) => c.state === "wait") ? "wait" : "done");

/** Minutes late; nobody is late on a public holiday. */
export const lateOf = (r: DayRow): number | null => (workedHoliday(r) ? null : r.lateBy || null);
export const minutes = span;

/** The cards above the table. A person can be in more than one (present and late). */
export type CardKey = "present" | "break" | "late" | "leave" | "missing" | "no_out";
export const CARDS: { key: CardKey; label: string; has: (r: DayRow) => boolean }[] = [
  { key: "present", label: "Present", has: (r) => !!r.firstIn }, { key: "break", label: "On break", has: (r) => r.status === "break" }, { key: "late", label: "Late", has: (r) => lateOf(r) != null },
  { key: "leave", label: "On leave", has: (r) => r.status === "leave" }, { key: "missing", label: "No punch in", has: (r) => r.status === "late" || r.status === "absent" },
  { key: "no_out", label: "No punch out", has: (r) => r.status === "missing" || !!r.missingDate },
];
/** A card, a status or "waiting" (a request to decide). */
export const matchesStatus = (r: DayRow, waiting: number, wanted: string): boolean =>
  !wanted || (wanted === "waiting" ? waiting > 0 : CARDS.find((c) => c.key === wanted)?.has(r) ?? r.status === wanted);

/** Without a punch out the hours are not known. */
export const netOf = (r: DayRow): number | null => (r.firstIn && r.status !== "missing" ? r.netMinutes : null);
export type SortKey = "name" | "status" | "in" | "out" | "net" | "active" | "idle" | "activity" | "shots" | "done";
// rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
const ORDER: BoardStatus[] = ["missing", "late", "absent", "not_started", "starting", "break", "idle", "in", "not_in", "out", "leave", "holiday", "off", "unused", "future"];
export function sortRows(rows: BoardRow[], key: SortKey, down: boolean, agentOn: boolean): BoardRow[] {
  const value = (r: BoardRow): string | number | null => key === "name" ? r.name.toLowerCase() : key === "status" ? ORDER.indexOf(r.status) : key === "in" ? r.firstIn && Date.parse(r.firstIn) : key === "out" ? r.lastOut && Date.parse(r.lastOut)
    : key === "net" ? netOf(r) : key === "active" ? r.activeMinutes : key === "idle" ? r.idleMinutes : key === "activity" ? r.activityPercent : key === "shots" ? r.shots : dayChecks(r, agentOn).filter((c) => c.state === "not").length;
  return [...rows].sort((a, b) => {
    const x = value(a), y = value(b);
    if (x === y || (x == null && y == null)) return a.name.localeCompare(b.name);
    if (x == null) return 1; // nothing to compare: always last
    if (y == null) return -1;
    return (x < y ? -1 : 1) * (down ? -1 : 1);
  });
}

/** People with a public holiday or a day off go under one line ("Christmas Day - 7 staff off"); who worked is listed first. */
export function groupRows(rows: BoardRow[]): { main: BoardRow[]; off: { name: string; rows: BoardRow[] }[] } {
  const off = new Map<string, BoardRow[]>(), main: BoardRow[] = [];
  for (const r of rows) { const name = r.status === "holiday" ? r.holiday ?? "Public holiday" : r.status === "off" ? "Day off" : ""; if (name) off.set(name, [...(off.get(name) ?? []), r]); else main.push(r); }
  return { main: off.size ? [...main.filter((r) => r.firstIn), ...main.filter((r) => !r.firstIn)] : main, off: [...off].map(([name, list]) => ({ name, rows: list })) };
}

export type Span = "day" | "week" | "month";
export const monday = (iso: string): string => addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));
/** First and last day shown for a date. */
export function rangeOf(span: Span, date: string): [string, string] {
  if (span === "day") return [date, date];
  if (span === "week") { const m = monday(date); return [m, addDays(m, 6)]; }
  const [y, m] = date.split("-").map(Number);
  return [`${date.slice(0, 7)}-01`, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)];
}
/** The same view one step earlier or later. */
export function stepDate(span: Span, date: string, by: number): string {
  if (span !== "month") return addDays(date, by * (span === "week" ? 7 : 1));
  const [y, m] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 10);
}

export const statusText = (r: DayRow): string => r.status === "break" && r.breakName ? `On ${r.breakName.toLowerCase()}` : r.status === "leave" && r.leave ? r.leave : r.status === "holiday" && r.holiday ? r.holiday : STATUS_LABEL[r.status];
/** What the colours of a week or month mean. */
export const LEGEND: { name: string; tone: string; icon: string }[] = [
  { name: "Done", tone: "bg-background-300 text-foreground-900", icon: "ri-check-line" }, { name: "Something missing", tone: "border border-foreground-600 bg-background-50 text-foreground-950", icon: "ri-error-warning-line" },
  { name: "No punch in or out", tone: "border border-foreground-400 bg-background-200 text-foreground-950", icon: "ri-close-line" }, { name: "Working now", tone: "border border-foreground-500 text-foreground-800", icon: "ri-time-line" },
  { name: "Leave", tone: "bg-background-200 text-foreground-800", icon: "ri-suitcase-line" }, { name: "Public holiday", tone: "bg-background-200 text-foreground-800", icon: "ri-sun-line" }, { name: "Nothing expected", tone: "border border-dashed border-background-300 text-foreground-500", icon: "" },
  { name: "Worked on public holiday", tone: "bg-background-300 text-foreground-900", icon: "ri-sun-line" },
];
