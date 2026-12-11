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
export interface MasterWeek { weekdays: number[]; start: string; end: string; roomId: string; trainerId: string;
  /** WEEKLY-HOURS (owner, 2026-12-03: "CoE is 20 h a week and VoE 40 h at most a week, not daily hours"): the week's sessions, each day with
   *  its own times; when set, they replace the one start / end of every class day (weekdays, start, end, room and trainer follow from them). */
  sessions?: WeekSession[] }
/** One session of the weekly timetable (the same shape as a batch's week row). */
export interface WeekSession { weekday: number; start: string; end: string; type: "theory" | "practical" | "assessment"; roomId: string; trainerId: string }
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
/** The week's sessions: its own list, else one session on every class day from start to end. */
export const sessionsOf = (w: MasterWeek): WeekSession[] => (w.sessions?.length ? w.sessions
  : w.weekdays.map((d) => ({ weekday: d, start: w.start, end: w.end, type: "theory" as const, roomId: w.roomId, trainerId: w.trainerId })));
/** A week from its sessions: class days, the earliest start, the latest end, the first room and trainer (for the summary and the server). */
export const weekFromSessions = (list: WeekSession[]): MasterWeek => {
  const ok = list.filter((x) => x.start && x.end && x.end > x.start).sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
  return { weekdays: [...new Set(ok.map((x) => x.weekday))].sort((a, b) => a - b), start: ok.reduce((m, x) => (x.start < m ? x.start : m), ok[0]?.start ?? "09:00"),
    end: ok.reduce((m, x) => (x.end > m ? x.end : m), ok[0]?.end ?? "13:00"), roomId: ok.find((x) => x.roomId)?.roomId ?? "", trainerId: ok.find((x) => x.trainerId)?.trainerId ?? "", sessions: list };
};
const sessionMinutes = (x: { start: string; end: string }) => (x.start && x.end && x.end > x.start ? toMin(x.end) - toMin(x.start) : 0);
/** Class hours of one weekday of this timetable (all its sessions). */
export const hoursOn = (w: MasterWeek, weekday: number) => sessionsOf(w).filter((x) => x.weekday === weekday).reduce((n, x) => n + sessionMinutes(x), 0) / 60;
/** Class hours of the timetable's longest day (shown when a day is changed on its own). */
export const dayHours = (w: MasterWeek) => Math.max(0, ...[1, 2, 3, 4, 5, 6, 7].map((d) => hoursOn(w, d)));
// WEEKLY-HOURS: the week counts, as the sum of its sessions; no hours a day.
export const weekHoursOf = (w: MasterWeek) => sessionsOf(w).reduce((n, x) => n + sessionMinutes(x), 0) / 60;
const sessionKey = (w: MasterWeek) => sessionsOf(w).map((x) => [x.weekday, x.start, x.end, x.type, x.roomId, x.trainerId].join("|")).sort().join(";");
export const sameWeek = (a: MasterWeek, b: MasterWeek) => sessionKey(a) === sessionKey(b);

/**
 * One unit's classes from `from`: every class day of the timetable that is not in a term break or a public holiday, until the hours are
 * reached; the last class is cut short to land on the hours exactly (to the minute).
 */
export function unitClasses(hours: number, from: string, w: MasterWeek, off: (date: string) => string | null, dayOf: (date: string) => DaySession[] | undefined = () => undefined): UnitLayout {
  const list = sessionsOf(w);
  const days = new Set(list.map((x) => x.weekday));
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
      if (!own.length) { if (days.has(isoDow(d))) skipped.push({ date: d, why: "No class (changed)" }); continue; }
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
    const today = list.filter((x) => x.weekday === isoDow(d) && sessionMinutes(x) > 0).sort((x, y) => x.start.localeCompare(y.start));
    if (!today.length) continue;
    const why = off(d);
    if (why) { skipped.push({ date: d, why }); continue; }
    // rule-policy: technical weekly-hours 2026-12-03 owner (WEEKLY-HOURS): each session of the weekly timetable on its day until the unit's hours are reached; no configurable value.
    for (const x of today) {
      if (left <= 0) break;
      const mins = Math.min(left, sessionMinutes(x));
      left -= mins;
      classes.push({ date: d, start: x.start, end: hhmm(toMin(x.start) + mins), hours: mins / 60, last: left === 0, kind: x.type, roomId: x.roomId, trainerId: x.trainerId, edited: false });
    }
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
/**
 * VOE-FROM-WEEKLY (owner, 2026-12-03: "make master VoE use the weekly VoE calendar for the daily schedule"): a unit's classes day by day from
 * the sessions `segs` gives it on each date (null = not a class day for it), any day of the week; dates in a term break or a public holiday
 * are skipped; until its hours are reached, the last class cut short. A date changed on its own (dayOf) keeps its own sessions.
 */
// rule-policy: technical voe-from-weekly 2026-12-03 owner (VOE-FROM-WEEKLY): VoE units laid out from the Weekly VoE calendar's sessions; no configurable value.
export function sessionClasses(hours: number, from: string, segs: (date: string) => DaySession[] | null, off: (date: string) => string | null,
  dayOf: (date: string) => DaySession[] | undefined = () => undefined): UnitLayout {
  const classes: MasterClass[] = []; const skipped: { date: string; why: string }[] = [];
  let left = Math.round(hours * 60);
  let d = from;
  for (let guard = 0; left > 0 && guard < 3700; guard++, d = addDays(d, 1)) {
    const own = dayOf(d);
    const list = own ?? segs(d);
    if (!list) continue;
    if (!own) { const why = off(d); if (why) { skipped.push({ date: d, why }); continue; } }
    if (own && !own.length) { skipped.push({ date: d, why: "No class (changed)" }); continue; }
    for (const x of [...list].sort((a, b) => a.start.localeCompare(b.start))) {
      if (left <= 0) break;
      const m = Math.min(left, sessionMinutes(x));
      if (!m) continue;
      left -= m;
      classes.push({ date: d, start: x.start, end: hhmm(toMin(x.start) + m), hours: m / 60, last: left === 0, kind: x.kind, roomId: x.roomId, trainerId: x.trainerId, edited: !!own });
    }
  }
  const endDate = classes.length ? classes[classes.length - 1].date : from;
  return { startDate: classes[0]?.date ?? from, endDate, classes, planned: classes.reduce((n, c) => n + c.hours, 0), skipped: skipped.filter((x) => x.date <= endDate) };
}

/**
 * VOE-FROM-WEEKLY: a date's sessions of the Weekly VoE calendar shared by the units running that day, in order: each unit takes its hours a
 * week over the week's hours of the day's class time (one unit at 40 h takes all of it, two at 20 h take half each), the sessions cut where
 * one unit's share ends and the next begins.
 */
// rule-policy: technical voe-from-weekly 2026-12-03 owner (VOE-FROM-WEEKLY): the day's weekly sessions shared by the units by their hours a week; no configurable value.
export function shareDay(week: MasterWeek, weekday: number, units: { key: string; rate: number }[]): Map<string, DaySession[]> {
  const out = new Map<string, DaySession[]>();
  const day = sessionsOf(week).filter((x) => x.weekday === weekday && sessionMinutes(x) > 0).sort((a, b) => a.start.localeCompare(b.start));
  const total = day.reduce((n, x) => n + sessionMinutes(x), 0);
  const per = Math.max(weekHoursOf(week), units.reduce((n, u) => n + u.rate, 0));
  if (!total || !(per > 0)) return out;
  let si = 0, used = 0;
  for (const u of units) {
    let want = Math.round((total * u.rate) / per);
    const mine: DaySession[] = [];
    while (want > 0 && si < day.length) {
      const x = day[si], take = Math.min(want, sessionMinutes(x) - used);
      const start = hhmm(toMin(x.start) + used);
      mine.push({ kind: x.type, start, end: hhmm(toMin(start) + take), roomId: x.roomId, trainerId: x.trainerId });
      want -= take; used += take;
      if (used >= sessionMinutes(x)) { si++; used = 0; }
    }
    if (mine.length) out.set(u.key, mine);
  }
  return out;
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
 * MASTER-BLOCKS (owner, 2026-12-04): units of one block start together and share the block's week by their hours a week; the next block
 * starts the day after the block's last unit ends, later by its gap days; extra days move a block's end (and every later block).
 */
export function layoutMaster(start: string, units: LayoutUnit[], weekOf: (unitId: string) => MasterWeek,
  inBreak: (date: string) => boolean, off: (date: string) => string | null, dayOf: (date: string) => DaySession[] | undefined = () => undefined) {
  const out = new Map<string, UnitLayout & { weeks: number; blockStart: string; naturalStart: string; lastClass: string }>();
  let prevEnd: string | null = null;
  // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
  for (const group of blockGroups(units)) {
    const gap = Math.max(0, ...group.map((u) => u.gapDays ?? 0));
    // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
    const ext = Math.max(0, ...group.map((u) => u.extDays ?? 0));
    // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
    const natural = prevEnd ? addDays(prevEnd, 1) : start;
    let from = addDays(natural, gap);
    // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
    // UNIT-WEEK-ALIGN (owner 2026-12-11: "every unit must start on Monday and end on Sunday"): a block starts on a Monday outside the breaks.
    // rule-policy: technical unit-week-align 2026-12-11 owner (UNIT-WEEK-ALIGN): Monday to Sunday units; no configurable value.
    while (inBreak(from) || isoDow(from) !== 1) from = addDays(from, 1);
    const shared = group.length > 1 || group[0].hoursWeek != null;
    const lays = shared ? blockClasses(group, from, weekOf(group[0].unitId), off, dayOf)
      // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
      : new Map([[group[0].unitId, unitClasses(group[0].hours ?? 0, from, weekOf(group[0].unitId), off, dayOf)]]);
    let end = from;
    for (const u of group) {
      const lay = lays.get(u.unitId) ?? { startDate: from, endDate: from, classes: [], planned: 0, skipped: [] };
      const weeks = weeksFor(from, lay.endDate, inBreak);
      // UNIT-WEEK-ALIGN: the unit ends on the Sunday of its last class's week (after its extra days)
      const last = addDays(lay.endDate, ext), unitEnd = addDays(last, (7 - isoDow(last)) % 7);
      out.set(u.unitId, { ...lay, startDate: from, endDate: unitEnd, weeks, blockStart: from, naturalStart: natural, lastClass: lay.endDate });
      if (unitEnd > end) end = unitEnd;
    }
    prevEnd = end;
  }
  return out;
}

/** MASTER-BLOCKS: one master row as laid out: its block (units with the same number start together), hours a week, gap and extra days. */
export interface LayoutUnit { unitId: string; hours: number | null; block?: number | null; hoursWeek?: number | null; gapDays?: number; extDays?: number }
/** Units next to each other with the same block number form one block; a unit without one is a block of its own (as the server lays them out). */
export function blockGroups<T extends { block?: number | null }>(units: T[]): T[][] {
  const out: T[][] = [];
  units.forEach((u, i) => {
    const prev = units[i - 1];
    if (i > 0 && u.block != null && prev?.block === u.block) out[out.length - 1].push(u); else out.push([u]);
  });
  return out;
}
// rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
const mondayOf = (iso: string) => addDays(iso, 1 - isoDow(iso));
/**
 * MASTER-BLOCKS: the classes of a block's units from `from`, as a batch's classes are made (public.course_master_classes): each class of the
 * week goes to the units in order; a unit takes classes until it has its hours a week (cut at that point), the next unit starting where it
 * stopped; each unit until its own hours are reached.
 */
// rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block share the week by their hours a week; no configurable value.
export function blockClasses(units: LayoutUnit[], from: string, w: MasterWeek, off: (date: string) => string | null,
  dayOf: (date: string) => DaySession[] | undefined = () => undefined): Map<string, UnitLayout> {
  const list = sessionsOf(w);
  // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
  const left = new Map(units.map((u) => [u.unitId, Math.round((u.hours ?? 0) * 60)]));
  const used = new Map<string, number>();
  const classes = new Map<string, MasterClass[]>(units.map((u) => [u.unitId, []]));
  const skipped: { date: string; why: string }[] = [];
  let d = from;
  // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
  for (let guard = 0; [...left.values()].some((m) => m > 0) && guard < 3700; guard++, d = addDays(d, 1)) {
    const own = dayOf(d);
    // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
    let slots: { start: string; end: string; kind: DaySession["kind"]; roomId: string; trainerId: string }[];
    if (own) {
      if (!own.length) { skipped.push({ date: d, why: "No class (changed)" }); continue; }
      slots = own.map((x) => ({ start: x.start, end: x.end, kind: x.kind, roomId: x.roomId, trainerId: x.trainerId }));
    } else {
      // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
      const today = list.filter((x) => x.weekday === isoDow(d) && sessionMinutes(x) > 0);
      if (!today.length) continue;
      const why = off(d);
      if (why) { skipped.push({ date: d, why }); continue; }
      slots = today.map((x) => ({ start: x.start, end: x.end, kind: x.type, roomId: x.roomId, trainerId: x.trainerId }));
    }
    const wk = mondayOf(d);
    for (const x of slots.sort((a, b) => a.start.localeCompare(b.start))) {
      let at = toMin(x.start); const stop = toMin(x.end);
      for (const u of units) {
        if (at >= stop) break;
        const rest = left.get(u.unitId) ?? 0;
        if (rest <= 0) continue;
        const key = `${u.unitId}|${wk}`;
        // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
        const cap = u.hoursWeek != null ? Math.round(u.hoursWeek * 60) - (used.get(key) ?? 0) : Infinity;
        const take = Math.min(stop - at, rest, cap);
        if (!(take > 0)) continue;
        left.set(u.unitId, rest - take); used.set(key, (used.get(key) ?? 0) + take);
        // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
        classes.get(u.unitId)?.push({ date: d, start: hhmm(at), end: hhmm(at + take), hours: take / 60, last: rest - take === 0, kind: x.kind, roomId: x.roomId, trainerId: x.trainerId, edited: !!own });
        at += take;
      }
    }
  }
  const out = new Map<string, UnitLayout>();
  for (const u of units) {
    const c = classes.get(u.unitId) ?? [];
    const endDate = c.length ? c[c.length - 1].date : from;
    // rule-policy: technical master-blocks 2026-12-04 owner (MASTER-BLOCKS): units of one block start together and share the week; no configurable value.
    out.set(u.unitId, { startDate: c[0]?.date ?? from, endDate, classes: c, planned: c.reduce((n, k) => n + k.hours, 0), skipped: skipped.filter((x) => x.date <= endDate) });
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
  const norm = (w: MasterWeek) => ({ ...w, roomId: w.roomId ?? "", trainerId: w.trainerId ?? "",
    sessions: Array.isArray(w.sessions) && w.sessions.length ? w.sessions.map((x) => ({ ...x, roomId: x.roomId ?? "", trainerId: x.trainerId ?? "" })) : undefined });
  // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
  const days = Object.fromEntries(Object.entries(set.days ?? {}).map(([d, list]) => [d, (list ?? []).map((s) => ({ ...s, roomId: s.roomId ?? "", trainerId: s.trainerId ?? "", unitId: s.unitId ?? undefined }))]));
  return { canEdit: set.canEdit, week: set.week ? norm(set.week) : null, units: (set.units ?? []).map((u) => ({ ...norm(u), unitId: u.unitId })), days };
}

// HOLIDAYS-STEP (owner, 2026-12-08): the course setup step after the weekly timetables (labels used by QuickCalendarsSetup).
// rule-policy: technical holidays-step 2026-12-08 owner (HOLIDAYS-STEP): screen labels only; no configurable value.
export const OFF_PANE = "holidays" as const;
// rule-policy: technical holidays-step 2026-12-08 owner (HOLIDAYS-STEP): screen labels only; no configurable value.
export const OFF_LABELS = { title: "Holidays", next: "Next: holidays", rebuilt: "The calendars will be rebuilt around these days when you press Next." } as const;

// PREREQ-SAME-ROOM (owner, 2026-12-08: "make diff time for pre req so coe regular and prereq same room same trainer diff time will do
// the trick"): Fill with AI for a PreReq week takes 4-hour blocks (morning, afternoon, evening; weekdays first) in its regular week's rooms
// with its regular week's trainers, at the times the regular week does not use; then the course's other rooms and trainers. Each block
// needs the room and the trainer open then (Bookings, pencilled classes shared, the course's other weeks at other times).
// rule-policy: technical prereq-same-room 2026-12-08 owner (PREREQ-SAME-ROOM): PreReq week fill order; no configurable value.
const PREREQ_BLOCKS = [["09:00", "13:00"], ["13:00", "17:00"], ["18:00", "22:00"]] as const;
type FillAv = { rooms: { id: string }[]; staff: { id: string }[]; roomOpen: (id: string, wd: number, s: number, e: number) => boolean; trainerOpen: (id: string, wd: number, s: number, e: number) => boolean };
export function prereqFill(av: FillAv, regular: { roomId: string; trainerId: string }[], hours: number) {
  // rule-policy: technical prereq-same-room 2026-12-08 owner (PREREQ-SAME-ROOM): PreReq week fill order; no configurable value.
  const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const first = <T extends { id: string }>(list: T[], ids: string[]) => [...ids.flatMap((id) => list.filter((x) => x.id === id)), ...list.filter((x) => !ids.includes(x.id))];
  const rooms = first(av.rooms, [...new Set(regular.map((r) => r.roomId).filter(Boolean))]);
  const staff = first(av.staff, [...new Set(regular.map((r) => r.trainerId).filter(Boolean))]);
  const out: { weekday: number; start: string; end: string; type: "theory"; roomId: string; trainerId: string }[] = [];
  // rule-policy: technical prereq-same-room 2026-12-08 owner (PREREQ-SAME-ROOM): weekdays before the weekend, 4-hour blocks; no configurable value.
  for (const wd of [1, 2, 3, 4, 5, 6, 7]) {
    for (const [a, b] of PREREQ_BLOCKS) {
  // rule-policy: technical prereq-same-room 2026-12-08 owner (PREREQ-SAME-ROOM): PreReq week fill order; no configurable value.
      if (out.length * 4 >= hours) return out;
      const s = mins(a), e = mins(b);
      const room = rooms.find((r) => av.roomOpen(r.id, wd, s, e));
      const trainer = room ? staff.find((t) => av.trainerOpen(t.id, wd, s, e)) : undefined;
      if (room && trainer) out.push({ weekday: wd, start: a, end: b, type: "theory", roomId: room.id, trainerId: trainer.id });
    }
  }
  return out;
}
