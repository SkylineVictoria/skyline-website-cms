// MASTER-DAY-CLASSES (owner, 2026-12-03: "customise each day by clicking on it: kind, room, start and end time, trainer based on the
// selection, as a popup; copy a Monday to every Monday, a Tuesday to every Tuesday and so on"). One class day of a master calendar: its
// sessions picked one drop-down at a time from what is free (the session table of the batches), for that date, every same weekday of the
// unit, or every same weekday of the calendar. The unit keeps its hours: classes after a longer or shorter day move.
// rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a class day edited on its own; no configurable value.
import { useMemo, useState } from "react";
import { Modal } from "@/pages/admin/components/ui";
import WeekClassesTable from "@/pages/admin/lms/WeekClassesEditor";
import { useWeekAvailability, weekHours, weekProblems, type WeekRow } from "@/pages/admin/lib/weekClasses";
import { hoursOn, sessionsOf, type DaySession, type MasterClass, type MasterWeek } from "@/pages/admin/lib/masterWeek";

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const isoDow = (iso: string) => { const d = new Date(iso + "T00:00:00Z").getUTCDay(); return d === 0 ? 7 : d; };
const long = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const fmt = (h: number) => (Math.round(h * 100) / 100).toString();
type Scope = "one" | "unit" | "all";

export default function MasterDayDialog({ date, unitCode, unitHours, classes, week, edited, unitDates, calendarDates, onApply, onClose }: {
  date: string; unitCode: string; unitHours: number | null; classes: MasterClass[]; week: MasterWeek; edited: boolean;
  /** The same weekday's class days of this unit, and of every unit on the calendar (this date included). */
  unitDates: string[]; calendarDates: string[];
  /** sessions: the day's own classes ([] = no class); null = back to the weekly timetable. */
  onApply: (dates: string[], sessions: DaySession[] | null) => void; onClose: () => void;
}) {
  const wd = isoDow(date);
  const [rows, setRows] = useState<WeekRow[]>(() => classes.length
    ? classes.map((c) => ({ weekday: wd, start: c.start, end: c.end, type: c.kind, roomId: c.roomId, trainerId: c.trainerId }))
    // WEEKLY-HOURS: that weekday's sessions of the weekly timetable.
    : sessionsOf(week).filter((x) => x.weekday === wd).map((x) => ({ ...x, weekday: wd })));
  const [scope, setScope] = useState<Scope>("one");
  // MASTER-RESCHEDULE-ONLY (owner, 2026-12-04: "U can only reschedule class can't cancel plz also reschedule should ask u one time or all
  // future"): a day is rescheduled (new times, room, trainer) for this day only or for this and every later same weekday; no "no class".
  // rule-policy: technical master-reschedule-only 2026-12-04 owner (MASTER-RESCHEDULE-ONLY): one time or this and every later same weekday; no cancel; no configurable value.
  const later = (list: string[]) => list.filter((d) => d >= date);
  const dates = useMemo(() => [...new Set(scope === "one" ? [date] : scope === "unit" ? [date, ...later(unitDates)] : [date, ...later(calendarDates)])].sort(), [scope, date, unitDates, calendarDates]); // eslint-disable-line react-hooks/exhaustive-deps
  // Free for every date it is used on: Bookings and classes from the first to the last of them.
  const av = useWeekAvailability(rows, dates[0], dates[dates.length - 1]);
  const problems = av.loaded ? weekProblems(rows, av) : [];
  const incomplete = rows.some((r) => !r.start || !r.end);
  const hours = weekHours(rows), usual = hoursOn(week, wd);
  const name = DAY_NAMES[wd - 1];
  const apply = (sessions: DaySession[] | null) => { onApply(dates, sessions); onClose(); };
  const radio = "flex items-center gap-2.5 text-sm";

  // rule-policy: technical master-reschedule-only 2026-12-04 owner (MASTER-RESCHEDULE-ONLY): one time or this and every later same weekday; no cancel; no configurable value.
  return <Modal open title={`Reschedule · ${long(date)}`} width="max-w-3xl" onClose={onClose} footer={<div className="flex w-full flex-wrap items-center gap-2">
    {/* // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value. */}
    {edited ? <button type="button" onClick={() => apply(null)} className="rounded-lg px-3 py-2 text-sm font-semibold text-primary-700 hover:bg-primary-50">Back to the weekly timetable</button> : null}
    <span className="ml-auto" />
    <button type="button" onClick={onClose} className="rounded-lg border border-background-300 bg-white px-3 py-2 text-sm font-semibold text-foreground-700 hover:bg-background-100">Cancel</button>
    <button type="button" disabled={incomplete} onClick={() => apply(rows.map((r) => ({ kind: r.type, start: r.start, end: r.end, roomId: r.roomId, trainerId: r.trainerId })))}
      className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{dates.length > 1 ? `Apply to ${dates.length} ${name}s` : "Apply"}</button>
  </div>}>
    <div className="space-y-3">
      {/* // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value. */}
      <p className="text-sm text-foreground-600">{unitCode} · pick one at a time: changing one clears the ones after it, and each list shows only what is free{dates.length > 1 ? ` on all ${dates.length} days` : ""}.</p>
      <WeekClassesTable week={rows} onChange={setRows} av={av} autoFit={false} hideDay />
      <p className="rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-950">
        {/* // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value. */}
        {Math.abs(hours - usual) < 0.01 ? `${fmt(hours)} h, as the weekly timetable, so the unit's dates don't change.`
          // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): class days from hours, a weekly timetable and changed days; no configurable value.
          : `${fmt(hours)} h a day (the weekly timetable gives ${fmt(usual)} h): the classes after it move so ${unitCode} still adds up to exactly ${unitHours ?? "its"} h.`}</p>
      {problems.length ? <ul className="list-disc rounded-lg border border-amber-200 bg-amber-50 py-2 pl-7 pr-3 text-sm text-amber-900">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
      <fieldset className="space-y-2 rounded-lg border border-background-200 px-3 py-2.5">
        <legend className="px-1 text-xs font-bold text-foreground-700">One time or from here on</legend>
        <label className={radio}><input type="radio" name="scope" checked={scope === "one"} onChange={() => setScope("one")} className="h-4 w-4 accent-primary-600" />One time: only {long(date)}</label>
        <label className={radio}><input type="radio" name="scope" checked={scope === "unit"} onChange={() => setScope("unit")} className="h-4 w-4 accent-primary-600" />
          This and every later {name} of {unitCode} <span className="text-foreground-500">({new Set([date, ...later(unitDates)]).size} {name}s)</span></label>
        <label className={radio}><input type="radio" name="scope" checked={scope === "all"} onChange={() => setScope("all")} className="h-4 w-4 accent-primary-600" />
          This and every later {name} of the calendar <span className="text-foreground-500">({new Set([date, ...later(calendarDates)]).size} {name}s, all units)</span></label>
      </fieldset>
    </div>
  </Modal>;
}
