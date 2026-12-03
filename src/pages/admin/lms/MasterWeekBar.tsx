// MASTER-WEEKLY-TIMETABLE (owner, 2026-12-03): the weekly timetable bar of a master calendar (class days, one start and end time, room,
// trainer) and, under a unit, its classes week by week with its own timetable when it has one. Laid out by lib/masterWeek.ts.
// rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): the weekly timetable and a unit's classes; no configurable value.
import { shortDate } from "@/pages/admin/lib/rto";
import { addDays, dayHours, weekHoursOf, type MasterWeek, type UnitLayout } from "@/pages/admin/lib/masterWeek";

// rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): class times offered every 30 minutes from 06:00 to 22:00.
const TIMES = Array.from({ length: 33 }, (_, i) => `${String(6 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
const fmt = (h: number) => (Math.round(h * 100) / 100).toString();
const field = "rounded-lg border border-background-300 bg-background-50 px-2 py-1.5 text-sm disabled:opacity-60";
type Opt = { id: string; name: string };

function WeekFields({ week, onChange, rooms, staff, disabled, compact = false }: { week: MasterWeek; onChange: (w: MasterWeek) => void; rooms: Opt[]; staff: Opt[]; disabled: boolean; compact?: boolean }) {
  const toggle = (d: number) => {
    const has = week.weekdays.includes(d);
    // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value.
    if (has && week.weekdays.length === 1) return;
    onChange({ ...week, weekdays: has ? week.weekdays.filter((x) => x !== d) : [...week.weekdays, d].sort((a, b) => a - b) });
  };
  const size = compact ? "h-9 w-10 text-xs" : "h-10 w-11 text-sm";
  return <div className="flex flex-wrap items-end gap-3">
    {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
    <fieldset className="flex flex-col gap-1"><legend className="mb-1 text-xs font-semibold text-foreground-700">Class days</legend>
      {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
      <div className="flex gap-1">{DAYS.map((n, i) => { const on = week.weekdays.includes(i + 1); return <button key={n} type="button" aria-pressed={on} disabled={disabled} onClick={() => toggle(i + 1)}
        className={`${size} rounded-lg border font-semibold disabled:opacity-60 ${on ? "border-primary-600 bg-primary-600 text-white" : "border-background-300 bg-background-50 text-foreground-600 hover:bg-background-100"}`}>{n}</button>; })}</div>
    </fieldset>
    <label className="flex flex-col gap-1 text-xs font-semibold text-foreground-700">Start<select className={field} disabled={disabled} value={week.start}
      onChange={(e) => { const start = e.target.value; onChange({ ...week, start, end: week.end > start ? week.end : TIMES.find((t) => t > start) ?? week.end }); }}>
      {TIMES.slice(0, -1).map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
    <label className="flex flex-col gap-1 text-xs font-semibold text-foreground-700">End<select className={field} disabled={disabled} value={week.end} onChange={(e) => onChange({ ...week, end: e.target.value })}>
      {TIMES.filter((t) => t > week.start).map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
    <label className="flex flex-col gap-1 text-xs font-semibold text-foreground-700">Room<select className={field + " min-w-40"} disabled={disabled} value={week.roomId} onChange={(e) => onChange({ ...week, roomId: e.target.value })}>
      <option value="">Not set</option>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
    <label className="flex flex-col gap-1 text-xs font-semibold text-foreground-700">Trainer<select className={field + " min-w-40"} disabled={disabled} value={week.trainerId} onChange={(e) => onChange({ ...week, trainerId: e.target.value })}>
      <option value="">Not set</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
  </div>;
}

// rule-policy: technical master-week-load 2026-12-03 owner (MASTER-WEEK-LOAD): CoE weeks at lms.coe_weekly_study_hours (20), VoE at lms.voe_weekly_study_hours (40); no value of its own.
export default function MasterWeekBar({ week, onChange, rooms, staff, disabled, target, voe = false }: { week: MasterWeek; onChange: (w: MasterWeek) => void; rooms: Opt[]; staff: Opt[]; disabled: boolean;
  /** MASTER-WEEK-LOAD: the calendar's hours a week (CoE 20, VoE 40); a VoE week above it cannot be saved. */ target?: number; voe?: boolean }) {
  // rule-policy: technical master-week-load 2026-12-03 owner (MASTER-WEEK-LOAD): CoE weeks at lms.coe_weekly_study_hours (20), VoE at lms.voe_weekly_study_hours (40); no value of its own.
  const hrs = weekHoursOf(week), off = target != null && Math.abs(hrs - target) > 0.01, over = voe && target != null && hrs > target + 0.01;
  return <section aria-label="Weekly timetable" className="rounded-lg border border-background-200 bg-white px-3 py-3">
    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="text-sm font-semibold text-foreground-950">Weekly timetable: used by every unit below</h3>
      {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
      <p className="text-xs text-foreground-500">Same start and end every class day · term breaks and public holidays skipped</p>
    </div>
    <div className="flex flex-wrap items-end justify-between gap-3">
      <WeekFields week={week} onChange={onChange} rooms={rooms} staff={staff} disabled={disabled} />
      <div className="flex gap-2">
        {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
        <span className="rounded-lg border border-background-200 bg-background-100/60 px-3 py-1.5"><span className="block text-2xs font-semibold uppercase tracking-wide text-foreground-500">Per day</span><b className="text-base">{fmt(dayHours(week))} h</b></span>
        {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
        <span className="rounded-lg border border-background-200 bg-background-100/60 px-3 py-1.5"><span className="block text-2xs font-semibold uppercase tracking-wide text-foreground-500">Per week</span><b className={"text-base " + (over ? "text-red-700" : off ? "text-amber-700" : "")}>{fmt(hrs)} h</b></span>
        {/* // rule-policy: technical master-week-load 2026-12-03 owner (MASTER-WEEK-LOAD): CoE weeks at lms.coe_weekly_study_hours (20), VoE at lms.voe_weekly_study_hours (40); no value of its own. */}
        {target != null ? <span className="rounded-lg border border-background-200 bg-background-100/60 px-3 py-1.5"><span className="block text-2xs font-semibold uppercase tracking-wide text-foreground-500">{voe ? "VoE" : "CoE"} week</span><b className="text-base">{fmt(target)} h</b></span> : null}
      </div>
    </div>
    {/* // rule-policy: technical master-week-load 2026-12-03 owner (MASTER-WEEK-LOAD): CoE weeks at lms.coe_weekly_study_hours (20), VoE at lms.voe_weekly_study_hours (40); no value of its own. */}
    {over ? <p role="alert" className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-700">A VoE week has {fmt(target!)} hours at most: this timetable gives {fmt(hrs)} h. Shorten the day or take a day out.</p>
      : off ? <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-sm text-amber-900">This timetable gives {fmt(hrs)} h a week; the {voe ? "VoE" : "CoE"} week is {fmt(target!)} h.</p> : null}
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
      <WeekFields week={own} onChange={onOwn} rooms={rooms} staff={staff} disabled={disabled} compact />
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
        {lastCut && lastCut.hours < dayHours(own ?? week) ? ` The last class is cut to ${lastCut.start}–${lastCut.end} so the total is exactly the unit's hours.` : ""}
        {/* // rule-policy: technical master-weekly-timetable 2026-12-03 owner (MASTER-WEEKLY-TIMETABLE): unit classes from hours and a weekly timetable; no configurable value. */}
        {layout.skipped.length ? ` Skipped: ${[...new Set(layout.skipped.map((s) => s.why))].map((why) => { const d = layout.skipped.filter((s) => s.why === why); return d.length === 1 ? `${why} (${dayLabel(d[0].date)})` : `${why} (${d.length} class days)`; }).join(", ")}.` : ""}</p>
    </>}
  </div>;
}
