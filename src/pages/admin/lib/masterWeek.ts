// MASTER-WEEKLY-TIMETABLE (owner, 2026-12-03: "a weekly calendar inheriting the master calendars: if a unit has 96 h it makes a daily
// timetable starting and ending at the same time"; "hours must always match the master"). A master calendar's weekly timetable (class days,
// one start and end time, a room and a trainer; a unit may have its own) lays each unit's classes out from its start date until its hours are
// reached: term breaks and public holidays are skipped and the last class is cut short so the total is exactly the unit's hours. The unit
// ends on its last class; the next unit starts the day after. Stored by public.master_week (migration 20261203180000).
// rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): classes laid out from hours and a weekly timetable; no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";
import { COE_HOURS, VOE_MAX_HOURS } from "@/pages/admin/lib/masterDates";

export type MasterCalendar = "coe" | "voe" | "coe_prereq" | "voe_prereq";
/** ISO weekdays (1 = Monday), one start and end time ("HH:MM") for every class day, a room and a trainer. */
export interface MasterWeek { weekdays: number[]; start: string; end: string; roomId: string; trainerId: string }
/** MASTER-DAY-CLASSES (owner, 2026-12-03: "click a day: kind, room, start, end, trainer in a popup; copy to every Monday"): one date's own
 *  sessions in place of the weekly timetable (an empty list = no class that day). */
// rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
export interface DaySession { kind: "theory" | "practical" | "assessment"; start: string; end: string; roomId: string; trainerId: string; /** VoE: the unit it is for (two units can share a day). */ unitId?: string }
export interface MasterWeekSet { canEdit: boolean; week: MasterWeek | null; units: (MasterWeek & { unitId: string })[]; days: Record<string, DaySession[]>; missing?: boolean }
// rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
export interface MasterClass { date: string; start: string; end: string; hours: number; last: boolean; kind: DaySession["kind"]; roomId: string; trainerId: string; edited: boolean }
export interface UnitLayout { startDate: string; endDate: string; classes: MasterClass[]; planned: number; skipped: { date: string; why: string }[] }

// rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): the starting timetable before one is saved (4 h a day, Mon–Fri = 20 h a week).
export const DEFAULT_WEEK: MasterWeek = { weekdays: [1, 2, 3, 4, 5], start: "09:00", end: "13:00", roomId: "", trainerId: "" };

const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(Math.round(m % 60)).padStart(2, "0")}`;
// rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
// MASTER-WEEK-LOAD (owner, 2026-12-03: "VoE is 40 hours a week: VoE master and VoE PreReq have a 40 h week; CoE and CoE PreReq are right").
// rule-policy: technical master-week-load 2026-12-03 owner (MASTER-WEEK-LOAD): CoE weeks at lms.coe_weekly_study_hours (20), VoE at lms.voe_weekly_study_hours (40); no value of its own.
export const isVoe = (cal: MasterCalendar) => cal === "voe" || cal === "voe_prereq";
export const weeklyTarget = (cal: MasterCalendar) => (isVoe(cal) ? VOE_MAX_HOURS : COE_HOURS);
/** The starting timetable of a calendar: Mon–Fri from 09:00, its weekly hours shared over the five days (CoE 09:00–13:00, VoE 09:00–17:00). */
// rule-policy: technical master-week-load 2026-12-03 owner (MASTER-WEEK-LOAD): CoE weeks at lms.coe_weekly_study_hours (20), VoE at lms.voe_weekly_study_hours (40); no value of its own.
export const defaultWeekFor = (cal: MasterCalendar): MasterWeek => ({ ...DEFAULT_WEEK, end: hhmm(9 * 60 + Math.round((weeklyTarget(cal) / 5) * 60)) });
export const addDays = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const isoDow = (iso: string) => { const d = new Date(iso + "T00:00:00Z").getUTCDay(); return d === 0 ? 7 : d; };
/** Class hours of one day of this timetable. */
// rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
export const dayHours = (w: MasterWeek) => (w.end > w.start ? (toMin(w.end) - toMin(w.start)) / 60 : 0);
export const weekHoursOf = (w: MasterWeek) => dayHours(w) * w.weekdays.length;
export const sameWeek = (a: MasterWeek, b: MasterWeek) => a.start === b.start && a.end === b.end && a.roomId === b.roomId && a.trainerId === b.trainerId
  && [...a.weekdays].sort().join() === [...b.weekdays].sort().join();

/**
 * One unit's classes from `from`: every class day of the timetable that is not in a term break or a public holiday, until the hours are
 * reached; the last class is cut short to land on the hours exactly (to the minute).
 */
export function unitClasses(hours: number, from: string, w: MasterWeek, off: (date: string) => string | null, dayOf: (date: string) => DaySession[] | undefined = () => undefined): UnitLayout {
  const per = dayHours(w);
  const classes: MasterClass[] = []; const skipped: { date: string; why: string }[] = [];
  // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
  let left = Math.round(hours * 60);
  // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
  if (!(left > 0)) return { startDate: from, endDate: from, classes, planned: 0, skipped };
  let d = from;
  // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
  for (let guard = 0; left > 0 && guard < 3700; guard++, d = addDays(d, 1)) {
    // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a class day edited on its own; no configurable value.
    const own = dayOf(d);
    if (own) {
      // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
      if (!own.length) { if (w.weekdays.includes(isoDow(d))) skipped.push({ date: d, why: "No class (changed)" }); continue; }
      for (const s of [...own].sort((a, b) => a.start.localeCompare(b.start))) {
        if (left <= 0) break;
        // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
        const mins = Math.min(left, Math.max(0, toMin(s.end) - toMin(s.start)));
        if (!mins) continue;
        left -= mins;
        // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
        classes.push({ date: d, start: s.start, end: hhmm(toMin(s.start) + mins), hours: mins / 60, last: left === 0, kind: s.kind, roomId: s.roomId, trainerId: s.trainerId, edited: true });
      }
      continue;
    }
    // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
    if (!(per > 0) || !w.weekdays.includes(isoDow(d))) continue;
    const why = off(d);
    if (why) { skipped.push({ date: d, why }); continue; }
    // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
    const mins = Math.min(left, Math.round(per * 60));
    left -= mins;
    // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
    classes.push({ date: d, start: w.start, end: hhmm(toMin(w.start) + mins), hours: mins / 60, last: left === 0, kind: "theory", roomId: w.roomId, trainerId: w.trainerId, edited: false });
  }
  const endDate = classes.length ? classes[classes.length - 1].date : from;
  // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
  return { startDate: classes[0]?.date ?? from, endDate, classes, planned: classes.reduce((n, c) => n + c.hours, 0), skipped: skipped.filter((s) => s.date <= endDate) };
}

/**
 * VOE-DAY-SCHEDULE (owner, 2026-12-03: "the old VoE calendar was right: add the day-wise schedule only"). A unit's classes day by day at the
 * pace its calendar already gives it: on each weekday (Mon–Fri) not in a term break or a public holiday, `slot` says when it starts and how many
 * hours it has that day (its hours a week over five days); until its hours are reached, the last class cut short. Nothing is saved.
 */
// rule-policy: technical voe-day-schedule 2026-12-03 owner (VOE-DAY-SCHEDULE): the VoE calendar's units shown day by day at their own pace; no configurable value.
export function paceClasses(hours: number, from: string, slot: (date: string) => { start: string; hours: number } | null, off: (date: string) => string | null,
  dayOf: (date: string) => DaySession[] | undefined = () => undefined): UnitLayout {
  const classes: MasterClass[] = []; const skipped: { date: string; why: string }[] = [];
  // rule-policy: technical voe-day-schedule 2026-12-03 owner (VOE-DAY-SCHEDULE): the VoE units shown day by day from 09:00 at their own pace; no configurable value.
  let left = Math.round(hours * 60);
  let d = from;
  // rule-policy: technical voe-day-schedule 2026-12-03 owner (VOE-DAY-SCHEDULE): the VoE calendar's units shown day by day at their own pace; no configurable value.
  for (let guard = 0; left > 0 && guard < 3700; guard++, d = addDays(d, 1)) {
    // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a class day edited on its own; no configurable value.
    const own = dayOf(d);
    if (own) {
      for (const x of [...own].sort((a, b) => a.start.localeCompare(b.start))) {
        if (left <= 0) break;
        const m = Math.min(left, Math.max(0, toMin(x.end) - toMin(x.start)));
        if (!m) continue;
        left -= m;
        // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a VoE class day edited on its own, saved at once; no configurable value.
        classes.push({ date: d, start: x.start, end: hhmm(toMin(x.start) + m), hours: m / 60, last: left === 0, kind: x.kind, roomId: x.roomId, trainerId: x.trainerId, edited: true });
      }
      if (!own.length && isoDow(d) <= 5) skipped.push({ date: d, why: "No class (changed)" });
      continue;
    }
    if (isoDow(d) > 5) continue;
    const why = off(d);
    if (why) { skipped.push({ date: d, why }); continue; }
    // rule-policy: technical voe-day-schedule 2026-12-03 owner (VOE-DAY-SCHEDULE): the VoE units shown day by day from 09:00 at their own pace; no configurable value.
    const s = slot(d);
    if (!s || !(s.hours > 0)) continue;
    // rule-policy: technical voe-day-schedule 2026-12-03 owner (VOE-DAY-SCHEDULE): the VoE units shown day by day from 09:00 at their own pace; no configurable value.
    const mins = Math.min(left, Math.round(s.hours * 60));
    left -= mins;
    // rule-policy: technical voe-day-schedule 2026-12-03 owner (VOE-DAY-SCHEDULE): the VoE units shown day by day from 09:00 at their own pace; no configurable value.
    classes.push({ date: d, start: s.start, end: hhmm(toMin(s.start) + mins), hours: mins / 60, last: left === 0, kind: "theory", roomId: "", trainerId: "", edited: false });
  }
  const endDate = classes.length ? classes[classes.length - 1].date : from;
  // rule-policy: technical voe-day-schedule 2026-12-03 owner (VOE-DAY-SCHEDULE): the VoE units shown day by day from 09:00 at their own pace; no configurable value.
  return { startDate: classes[0]?.date ?? from, endDate, classes, planned: classes.reduce((n, c) => n + c.hours, 0), skipped: skipped.filter((x) => x.date <= endDate) };
}
// rule-policy: technical voe-day-schedule 2026-12-03 owner (VOE-DAY-SCHEDULE): the VoE units shown day by day from 09:00 at their own pace; no configurable value.
export const timeAfter = (start: string, hours: number) => hhmm(toMin(start) + Math.round(hours * 60));

/** Weeks as the master stores them (to 0.1): the calendar days the unit spans with term-break days not counted, over 7. */
export function weeksFor(from: string, to: string, inBreak: (date: string) => boolean) {
  let n = 0;
  // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
  for (let d = from; d <= to; d = addDays(d, 1)) if (!inBreak(d)) n++;
  return Math.max(0.1, Math.round((n / 7) * 10) / 10);
}

/**
 * Every unit one after another from the course start: unit i starts the day after unit i-1 ends (term-break days skipped as the master
 * does) and ends on its last class. Returns each unit's layout and its weeks, so the master's own dates land on the same days.
 */
export function layoutMaster(start: string, units: { unitId: string; hours: number | null }[], weekOf: (unitId: string) => MasterWeek,
  inBreak: (date: string) => boolean, off: (date: string) => string | null, dayOf: (date: string) => DaySession[] | undefined = () => undefined) {
  const out = new Map<string, UnitLayout & { weeks: number }>();
  let from = start;
  for (const u of units) {
    // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
    while (inBreak(from)) from = addDays(from, 1);
    // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
    const lay = unitClasses(u.hours ?? 0, from, weekOf(u.unitId), off, dayOf);
    const weeks = weeksFor(from, lay.endDate, inBreak);
    out.set(u.unitId, { ...lay, startDate: from, weeks });
    // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
    from = addDays(lay.endDate, 1);
  }
  return out;
}

// rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
export async function masterWeekCall(action: "get" | "save", data: Record<string, unknown>): Promise<MasterWeekSet> {
  const { data: out, error } = await supabase.rpc("master_week", { p_action: action, p_data: data });
  if (error) {
    // Not released to this database yet: the screen works with the starting timetable, nothing is stored.
    // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
    if (error.code === "PGRST202" || /master_week/.test(error.message) && /not find|does not exist/i.test(error.message)) return { canEdit: false, week: null, units: [], days: {}, missing: true };
    throw new Error(error.message);
  }
  const set = out as MasterWeekSet;
  const norm = (w: MasterWeek) => ({ ...w, roomId: w.roomId ?? "", trainerId: w.trainerId ?? "" });
  // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
  const days = Object.fromEntries(Object.entries(set.days ?? {}).map(([d, list]) => [d, (list ?? []).map((s) => ({ ...s, roomId: s.roomId ?? "", trainerId: s.trainerId ?? "", unitId: s.unitId ?? undefined }))]));
  return { canEdit: set.canEdit, week: set.week ? norm(set.week) : null, units: (set.units ?? []).map((u) => ({ ...norm(u), unitId: u.unitId })), days };
}
