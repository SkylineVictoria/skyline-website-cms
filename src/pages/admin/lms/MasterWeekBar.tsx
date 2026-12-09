// MASTER-WEEKLY-TIMETABLE (owner, 2026-12-03): the weekly timetable bar of a master calendar (class days, one start and end time, room,
// trainer) and, under a unit, its classes week by week with its own timetable when it has one. Laid out by lib/masterWeek.ts.
// rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): the weekly timetable and a unit's classes; no configurable value.
import type { ReactNode } from "react";
import { shortDate } from "@/pages/admin/lib/rto";
import { addDays, sessionsOf, weekFromSessions, weekHoursOf, type MasterWeek, type UnitLayout } from "@/pages/admin/lib/masterWeek";
import { timesOnlyAvailability, useWeekAvailability } from "@/pages/admin/lib/weekClasses";
import WeekClassesTable from "@/pages/admin/lms/WeekClassesEditor";

// rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): class times offered every 30 minutes from 06:00 to 22:00.
const TIMES = Array.from({ length: 33 }, (_, i) => `${String(6 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
const fmt = (h: number) => (Math.round(h * 100) / 100).toString();
const field = "rounded-lg border border-background-300 bg-background-50 px-2 py-1.5 text-sm disabled:opacity-60";
type Opt = { id: string; name: string };

// WEEKLY-HOURS (owner, 2026-12-03: "CoE is 20 h weekly and VoE 40 h at most weekly, not daily hours"): the week is a set of sessions, each
// day with its own times (the session grid, one session open at a time); only the week's total counts.
function WeekGrid({ week, onChange, disabled }: { week: MasterWeek; onChange: (w: MasterWeek) => void; disabled: boolean }) {
  const rows = sessionsOf(week);
  // RESOURCES-FOLLOW-STUDENTS (owner 2026-12-08): days, times and type only; rooms and trainers are given when students join the batch.
  const av = timesOnlyAvailability(useWeekAvailability(rows, "", ""), rows);
  return <WeekClassesTable week={rows} onChange={(next) => onChange(weekFromSessions(next))} av={av} readOnly={disabled} autoFit={false} timesOnly />;
}

// rule-policy: technical master-week-load 2026-12-03 owner (MASTER-WEEK-LOAD): CoE weeks at lms.coe_weekly_study_hours (20), VoE at lms.voe_weekly_study_hours (40); no value of its own.
export default function MasterWeekBar({ week, onChange, rooms, staff, disabled, target, voe = false, action }: { week: MasterWeek; onChange: (w: MasterWeek) => void; rooms: Opt[]; staff: Opt[]; disabled: boolean;
  /** SUGGEST-WEEK: e.g. the "Suggest week" button, shown beside the hours. */ action?: ReactNode;
  /** WEEK-HOURS-EXACT: the calendar's hours a week (CoE 20, VoE 40); any other total cannot be saved. */ target?: number; voe?: boolean }) {
  // rule-policy: technical master-week-load 2026-12-03 owner (MASTER-WEEK-LOAD): CoE weeks at lms.coe_weekly_study_hours (20), VoE at lms.voe_weekly_study_hours (40); no value of its own.
  const hrs = weekHoursOf(week), off = target != null && Math.abs(hrs - target) > 0.01;
  // rule-policy: technical week-hours-exact 2026-12-03 owner (WEEK-HOURS-EXACT): a CoE week (Regular and PreReq) is exactly lms.coe_weekly_study_hours (20) h, a VoE week exactly lms.voe_weekly_study_hours (40) h; no value of its own.
  return <section aria-label="Weekly timetable" className="rounded-lg border border-background-200 bg-white px-3 py-3">
    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="text-sm font-semibold text-foreground-950">Weekly timetable: used by every unit below</h3>
      {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
      <p className="text-xs text-foreground-500">Any sessions on any day · only the week&rsquo;s hours count · term breaks and public holidays skipped</p>
    </div>
    <div className="flex flex-wrap items-end justify-between gap-3">
      {action ? <div>{action}</div> : null}
      <div className="ml-auto flex gap-2">
        {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
        <span className="rounded-lg border border-background-200 bg-background-100/60 px-3 py-1.5"><span className="block text-2xs font-semibold uppercase tracking-wide text-foreground-500">Per week</span><b className={"text-base " + (off ? "text-red-700" : "")}>{fmt(hrs)} h</b></span>
        {/* // rule-policy: technical master-week-load 2026-12-03 owner (MASTER-WEEK-LOAD): CoE weeks at lms.coe_weekly_study_hours (20), VoE at lms.voe_weekly_study_hours (40); no value of its own. */}
        {target != null ? <span className="rounded-lg border border-background-200 bg-background-100/60 px-3 py-1.5"><span className="block text-2xs font-semibold uppercase tracking-wide text-foreground-500">{voe ? "VoE" : "CoE"} week</span><b className="text-base">{fmt(target)} h</b></span> : null}
      </div>
    </div>
    {/* // rule-policy: technical master-week-load 2026-12-03 owner (MASTER-WEEK-LOAD): CoE weeks at lms.coe_weekly_study_hours (20), VoE at lms.voe_weekly_study_hours (40); no value of its own. */}
    <div className="mt-2"><WeekGrid week={week} onChange={onChange} disabled={disabled} /></div>
    {off ? <p role="alert" className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-700">A {voe ? "VoE" : "CoE"} week is {fmt(target!)} h: this timetable gives {fmt(hrs)} h. {hrs > target! ? "Shorten or remove" : "Lengthen or add"} a session to save.</p> : null}
  </section>;
}

const isoDow = (iso: string) => { const d = new Date(iso + "T00:00:00Z").getUTCDay(); return d === 0 ? 7 : d; };
// rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
const monday = (iso: string) => addDays(iso, 1 - isoDow(iso));
const dayLabel = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** A unit's classes week by week (Mon to Sun), skipped days named, and its own timetable when it has one. */
// rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a VoE class day edited on its own, saved at once; no configurable value.
export function UnitClassesPanel({ layout, hours, week, own, rooms, staff, disabled, onOwn, onPickDay, allowOwn = true }: {
  layout: UnitLayout | null; hours: number | null; week: MasterWeek; own: MasterWeek | null; rooms: Opt[]; staff: Opt[]; disabled: boolean; onOwn: (w: MasterWeek | null) => void;
  /** MASTER-DAY-CLASSES: a day of the unit's weeks was clicked (opens its popup). */ onPickDay?: (date: string) => void;
  /** false: no "own timetable" for the unit (the VoE calendar sets its pace itself). */ allowOwn?: boolean;
}) {
  // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
  const weeks = new Map<string, { classes: UnitLayout["classes"]; skipped: UnitLayout["skipped"] }>();
  for (const c of layout?.classes ?? []) { const k = monday(c.date); const w = weeks.get(k) ?? { classes: [], skipped: [] }; w.classes.push(c); weeks.set(k, w); }
  for (const s of layout?.skipped ?? []) { const k = monday(s.date); const w = weeks.get(k) ?? { classes: [], skipped: [] }; w.skipped.push(s); weeks.set(k, w); }
  const keys = [...weeks.keys()].sort();
  const lastCut = layout?.classes.at(-1);
  return <div className="space-y-3">
    {own ? <div className="rounded-lg border border-primary-200 bg-white p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><p className="text-xs font-semibold text-primary-800">This unit's own timetable</p>
        {disabled ? null : <button type="button" className="text-sm font-semibold text-primary-700 hover:underline" onClick={() => onOwn(null)}>Use the weekly timetable again</button>}</div>
      <p className="mb-2 text-xs text-foreground-600">{fmt(weekHoursOf(own))} h a week</p>
      <WeekGrid week={own} onChange={onOwn} disabled={disabled} />
      {/* // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a VoE class day edited on its own, saved at once; no configurable value. */}
    </div> : disabled || !allowOwn ? null : <button type="button" className="text-sm font-semibold text-primary-700 hover:underline" onClick={() => onOwn({ ...week })}>
      {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
      <i className="ri-calendar-schedule-line mr-1" aria-hidden="true" />Give this unit its own timetable (e.g. practical days)</button>}
    {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
    {!layout || !layout.classes.length ? <p className="text-sm text-foreground-500">No classes: set the start date, the hours and the class days.</p> : <>
      <div className="overflow-x-auto"><div className="min-w-[760px] space-y-1.5">
        {keys.map((k, n) => {
          const w = weeks.get(k)!;
          // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
          const total = w.classes.reduce((s, c) => s + c.hours, 0);
          // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
          return <div key={k} className="grid grid-cols-[7.5rem_repeat(7,minmax(0,1fr))_3.5rem] items-stretch gap-1.5">
            <span className="self-center text-xs font-semibold text-foreground-600">Week {n + 1} · {shortDate(k)}</span>
            {DAYS.map((_, i) => {
              const day = addDays(k, i);
              // rule-policy: technical master-day-classes 2026-12-03 owner (MASTER-DAY-CLASSES): a class day edited on its own; no configurable value.
              const cs = w.classes.filter((x) => x.date === day), s = w.skipped.find((x) => x.date === day);
              const pick = disabled || !onPickDay ? undefined : () => onPickDay(day);
              const look = cs.length ? (cs.some((c) => c.edited) ? "border-primary-500 border-2 bg-primary-50" : cs.some((c) => c.last) ? "border-primary-300 bg-primary-100" : "border-primary-200 bg-primary-50") + " text-primary-950"
                : s ? "border-background-200 bg-background-100 text-foreground-600" : "border-dashed border-background-200 text-foreground-400";
              const body = cs.length ? <><b className="block font-semibold">{dayLabel(day)}</b>{cs.map((c) => <span key={c.start} className="block">{c.start}–{c.end}{c.last ? " · last" : ""}{c.kind !== "theory" ? ` · ${c.kind === "practical" ? "Practical" : "Assessment"}` : ""}</span>)}
                {cs.some((c) => c.edited) ? <span className="block text-2xs font-semibold text-primary-700">changed</span> : null}</>
                : s ? <><b className="block font-semibold">{dayLabel(day)}</b><span className="line-clamp-1">{s.why}</span></> : <span className="block text-2xs">{pick ? `+ ${dayLabel(day)}` : ""}</span>;
              return pick ? <button key={day} type="button" onClick={pick} title="Change this day's class" className={`rounded-md border px-1.5 py-1 text-left text-xs leading-tight hover:ring-2 hover:ring-primary-300 ${look}`}>{body}</button>
                : cs.length || s ? <span key={day} className={`rounded-md border px-1.5 py-1 text-xs leading-tight ${look}`}>{body}</span> : <span key={day} />;
            })}
            <span className="self-center text-right text-xs font-bold tabular-nums">{fmt(total)} h</span>
          </div>;
        })}
      </div></div>
      {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
      <p className="text-xs text-foreground-500">{disabled ? "" : "Click a day to change its class. "}{layout.classes.length} classes = {fmt(layout.planned)} h{hours != null ? ` of ${hours} h` : ""}.
        {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
        {lastCut && lastCut.last && sessionsOf(own ?? week).some((x) => x.weekday === isoDow(lastCut.date) && x.start === lastCut.start && x.end !== lastCut.end) ? ` The last class is cut to ${lastCut.start}–${lastCut.end} so the total is exactly the unit's hours.` : ""}
        {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
        {layout.skipped.length ? ` Skipped: ${[...new Set(layout.skipped.map((s) => s.why))].map((why) => { const d = layout.skipped.filter((s) => s.why === why); return d.length === 1 ? `${why} (${dayLabel(d[0].date)})` : `${why} (${d.length} class days)`; }).join(", ")}.` : ""}</p>
    </>}
  </div>;
}
