// CATCH-UP-DAYS (owner, 2026-12-04: "one simple view which says missed units and allow me to click each unit and schedule his missed hrs
// daywise ... give me full calendar view"; then "don't put rule for hrs on weekly calendar for catchup batch, give admin free hand for each
// unit where and when to schedule hrs, no AI help"): the missed units on the left, a month calendar on the right. Pick a unit, click a day,
// then set that class's start, end, room and trainer yourself; nothing is suggested or filled in, and no hour totals are enforced (the missed
// hours are shown for reference only). The student's own classes show in grey and term breaks are closed. Click a booked class to remove it.
// The database (catch_up_days_create) makes exactly these classes and refuses only what cannot be held (a past day, a break, a clash).
// COE-WEEK-EXCEPTION (owner, 2026-12-04: "student get more than 20 hrs per week but 2 exceptions are allowed per student, so add exception when
// it's exceeding"): for a CoE student, each week the student's own classes plus the catch-up go over lms.coe_weekly_study_hours (20) h is
// listed; the Admin allows it as one of the student's 2 week exceptions (with a reason) or moves classes. The database checks it again.
// rule-policy: technical catch-up-days 2026-12-04 owner (CATCH-UP-DAYS): catch-up classes booked one by one by the Admin; no configurable value.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto, rtoFlow, type LocationRooms, type StaffOption } from "@/pages/admin/lib/rto";
import { toMin } from "@/pages/admin/lib/weekClasses";
import { ruleNumber } from "@/lib/businessRules";

export interface CatchUpDay { unitId: string; date: string; start: string; end: string; roomId: string; trainerId: string }
export interface PlannerUnit { unitId: string; code: string; name?: string; missedHours: number }
interface Own { date: string; start: string; end: string }
export interface WeekException { week: string; reason: string }

// rule-policy: technical catch-up-days 2026-12-04 owner (CATCH-UP-DAYS): colours to tell the units apart; no configurable value.
const TONES = ["bg-sky-600", "bg-violet-600", "bg-emerald-600", "bg-amber-600", "bg-rose-600", "bg-teal-600", "bg-indigo-600", "bg-lime-700"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const isoDow = (d: string) => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
const hrs = (h: number) => `${Math.round(h * 10) / 10} h`;
const len = (a: { start: string; end: string }) => (toMin(a.end) - toMin(a.start)) / 60;
const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }) => toMin(a.start) < toMin(b.end) && toMin(b.start) < toMin(a.end);
const control = "rounded-lg border border-background-300 bg-white px-2 py-1.5 text-sm";

export default function CatchUpDaysPlanner({ enrolmentId, studentId, coe, units, minStart, days, onChange, exceptions, onExceptions, onOverCap, disabled }: {
  enrolmentId: string; studentId: string; coe: boolean; units: PlannerUnit[]; minStart: string; days: CatchUpDay[]; onChange: (d: CatchUpDay[]) => void;
  /** New week exceptions to record with the classes; onOverCap reports the weeks still over the cap without one. */
  exceptions: WeekException[]; onExceptions: (x: WeekException[]) => void; onOverCap: (weeks: string[]) => void; disabled?: boolean;
}) {
  const [unitId, setUnitId] = useState(units[0]?.unitId ?? "");
  const [month, setMonth] = useState(minStart.slice(0, 7));
  const [own, setOwn] = useState<Own[] | null>(null);
  const [breaks, setBreaks] = useState<{ start_date: string; end_date: string }[]>([]);
  const [rooms, setRooms] = useState<{ id: string; name: string }[]>([]);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  // the class being added: the day clicked and the times, room and trainer the Admin types / picks (blank until they do)
  const [draft, setDraft] = useState<{ date: string; start: string; end: string; roomId: string; trainerId: string } | null>(null);
  const [warn, setWarn] = useState("");
  const unitKey = units.map((u) => u.unitId).join(",");
  const [granted, setGranted] = useState<WeekException[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!coe) return;
    void supabase.rpc("coe_week_exceptions_list", { p_student: studentId }).then(({ data }) => setGranted(((data ?? []) as WeekException[])));
  }, [coe, studentId]);

  useEffect(() => {
    rtoFlow<LocationRooms[]>("locations_rooms").then((l) => setRooms(l.flatMap((x) => x.rooms.filter((r) => r.isActive).map((r) => ({ id: r.id, name: `${r.name} · ${x.name}` }))))).catch(() => undefined);
    rto<StaffOption[]>("staff_list").then(setStaff).catch(() => undefined);
  }, []);
  // the student's own classes (every unit they hold an active place in, except the ones being caught up) and the term breaks
  useEffect(() => {
    let live = true;
    void (async () => {
      const { data: enr } = await supabase.from("intake_enrolments").select("course_id").eq("id", enrolmentId).maybeSingle();
      const { data: al } = await supabase.from("batch_allocations").select("batch_id,unit_id").eq("enrolment_id", enrolmentId).eq("allocation_status", "active");
      const ids = [...new Set(((al ?? []) as { batch_id: string; unit_id: string }[]).filter((a) => !unitKey.split(",").includes(a.unit_id)).map((a) => a.batch_id))];
      // rule-policy: technical catch-up-days 2026-12-04 owner (CATCH-UP-DAYS): the student's classes read for two years ahead, shown only; no configurable value.
      const { data: cs } = ids.length ? await supabase.from("class_sessions").select("session_date,start_time,end_time").in("unit_batch_id", ids)
        .neq("status", "cancelled").gte("session_date", minStart).lte("session_date", addDays(minStart, 800)).range(0, 9999) : { data: [] };
      const course = (enr as { course_id: string } | null)?.course_id;
      const { data: br } = await supabase.from("academic_breaks").select("start_date,end_date").or(course ? `course_id.is.null,course_id.eq.${course}` : "course_id.is.null");
      if (!live) return;
      setBreaks((br ?? []) as { start_date: string; end_date: string }[]);
      setOwn(((cs ?? []) as { session_date: string; start_time: string; end_time: string }[]).map((s) => ({ date: s.session_date, start: s.start_time.slice(0, 5), end: s.end_time.slice(0, 5) })));
    })();
    return () => { live = false; };
  }, [enrolmentId, unitKey, minStart]);

  const ownByDay = useMemo(() => { const m = new Map<string, Own[]>(); for (const b of own ?? []) m.set(b.date, [...(m.get(b.date) ?? []), b]); return m; }, [own]);
  // rule-policy: technical coe-week-exception 2026-12-04 owner (COE-WEEK-EXCEPTION): the CoE weekly hours and 2 exceptions per student, shown; the database checks them again.
  const cap = ruleNumber("lms.coe_weekly_study_hours", 20);
  const ALLOWED = 2;
  const mondayOf = (d: string) => addDays(d, 1 - isoDow(d));
  const over = useMemo(() => {
    if (!coe) return [] as { week: string; hours: number }[];
    const weeks = [...new Set(days.map((c) => mondayOf(c.date)))].sort();
    return weeks.map((week) => ({ week, hours: [...(own ?? []), ...days].filter((c) => mondayOf(c.date) === week).reduce((t, c) => t + len(c), 0) }))
      .filter((w) => w.hours > cap + 0.001);
  }, [coe, days, own, cap]);
  const covered = (week: string) => granted.some((g) => g.week === week) || exceptions.some((x) => x.week === week);
  const left = ALLOWED - granted.length - exceptions.length;
  const unresolved = over.filter((w) => !covered(w.week)).map((w) => w.week);
  const unresolvedKey = unresolved.join(",");
  useEffect(() => { onOverCap(unresolvedKey ? unresolvedKey.split(",") : []); }, [unresolvedKey, onOverCap]);
  // a new exception for a week no longer over the cap is dropped
  useEffect(() => {
    const keep = exceptions.filter((x) => over.some((w) => w.week === x.week));
    if (keep.length !== exceptions.length) onExceptions(keep);
  }, [over, exceptions, onExceptions]);
  const onBreak = (d: string) => breaks.some((b) => d >= b.start_date && d <= b.end_date);
  const tone = (id: string) => TONES[Math.max(0, units.findIndex((u) => u.unitId === id)) % TONES.length];
  const code = (id: string) => units.find((u) => u.unitId === id)?.code ?? "";
  const booked = (id: string) => days.filter((d) => d.unitId === id).reduce((t, d) => t + len(d), 0);
  const sorted = (list: CatchUpDay[]) => [...list].sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));

  const pick = (date: string) => {
    if (disabled || !unitId || date < minStart || onBreak(date)) return;
    setWarn("");
    setDraft({ date, start: "", end: "", roomId: "", trainerId: "" });
  };
  const add = () => {
    if (!draft) return;
    const c = { ...draft, unitId };
    if (!c.start || !c.end || c.end <= c.start) { setWarn("Set an end time after the start time."); return; }
    if (!c.roomId || !c.trainerId) { setWarn("Choose a room and a trainer."); return; }
    if (days.some((d) => d.date === c.date && overlaps(d, c))) { setWarn("Another catch-up class is already booked at that time on this day."); return; }
    if ((ownByDay.get(c.date) ?? []).some((o) => overlaps(o, c))) { setWarn("The student has their own class at that time on this day."); return; }
    onChange(sorted([...days, c]));
    setDraft(null); setWarn("");
  };
  const remove = (c: CatchUpDay) => onChange(days.filter((d) => d !== c));

  // the month grid, Monday to Sunday
  const first = `${month}-01`;
  const gridStart = addDays(first, 1 - isoDow(first));
  const rows: string[][] = [];
  for (let w = gridStart; w.slice(0, 7) <= month; w = addDays(w, 7)) rows.push(Array.from({ length: 7 }, (_, i) => addDays(w, i)));
  const shift = (n: number) => { const d = new Date(`${month}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); setMonth(d.toISOString().slice(0, 7)); };
  const title = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-AU", { month: "long", year: "numeric", timeZone: "UTC" });

  return <div className="grid gap-3 md:grid-cols-[220px_1fr]">
    <div className="space-y-2" data-testid="catch-up-units">
      <p className="text-xs font-semibold text-foreground-700">Missed units: pick one, then click a day</p>
      {units.map((u) => {
        const mine = sorted(days.filter((d) => d.unitId === u.unitId));
        return <div key={u.unitId} className={`rounded-lg border p-2 ${unitId === u.unitId ? "border-primary-500 bg-primary-50" : "border-background-200"}`}>
          <button type="button" disabled={disabled} onClick={() => setUnitId(u.unitId)} className="flex w-full items-start gap-2 text-left">
            <span className={`mt-1 h-3 w-3 flex-none rounded-full ${tone(u.unitId)}`} aria-hidden="true" />
            <span className="min-w-0"><b className="block text-sm">{u.code}</b>{u.name ? <span className="block truncate text-xs text-foreground-600">{u.name}</span> : null}
              <span className="block text-xs text-foreground-600">Missed {hrs(u.missedHours)} · booked {hrs(booked(u.unitId))}</span></span>
          </button>
          {mine.length ? <ul className="mt-1 flex flex-wrap gap-1">{mine.map((c) => <li key={c.date + c.start}>
            <button type="button" disabled={disabled} onClick={() => remove(c)} title="Remove this class" className="rounded bg-background-100 px-1.5 py-0.5 text-[11px] hover:bg-red-100">
              {fmt(c.date)} {c.start}–{c.end} <span aria-hidden="true">×</span></button></li>)}</ul> : null}
        </div>;
      })}
    </div>
    <div className="min-w-0 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <button type="button" className={control} onClick={() => shift(-1)} aria-label="Previous month"><i className="ri-arrow-left-s-line" aria-hidden="true" /></button>
        <b className="text-sm">{title}</b>
        <button type="button" className={control} onClick={() => shift(1)} aria-label="Next month"><i className="ri-arrow-right-s-line" aria-hidden="true" /></button>
      </div>
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border border-background-200 bg-background-200 text-[11px]" data-testid="catch-up-month">
        {DAYS.map((d) => <div key={d} className="bg-background-100 p-1 text-center font-semibold text-foreground-600">{d}</div>)}
        {rows.flat().map((d) => {
          const closed = d < minStart || onBreak(d);
          const out = d.slice(0, 7) !== month;
          const mine = days.filter((c) => c.date === d);
          return <div key={d} role="button" tabIndex={closed ? -1 : 0} aria-disabled={closed}
            onClick={() => pick(d)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(d); } }}
            className={`min-h-[72px] space-y-0.5 p-1 ${closed ? "cursor-not-allowed bg-background-100 text-foreground-400" : "cursor-pointer bg-white hover:bg-primary-50"} ${out ? "opacity-50" : ""} ${draft?.date === d ? "ring-2 ring-inset ring-primary-500" : ""}`}>
            <div className="flex justify-between"><span className="font-semibold">{Number(d.slice(8))}</span>{onBreak(d) ? <span>Break</span> : null}</div>
            {(ownByDay.get(d) ?? []).map((o, i) => <div key={`o${i}`} className="truncate rounded bg-background-300 px-1 text-foreground-700" title="The student's own class">{o.start}–{o.end}</div>)}
            {mine.map((c) => <button key={c.start} type="button" disabled={disabled} title={`${code(c.unitId)} ${c.start}–${c.end}: click to remove`}
              onClick={(e) => { e.stopPropagation(); remove(c); }} className={`block w-full truncate rounded px-1 text-left text-white ${tone(c.unitId)}`}>{c.start}–{c.end} {code(c.unitId)}</button>)}
          </div>;
        })}
      </div>
      <p className="text-[11px] text-foreground-500">Grey: the student&rsquo;s own classes. Coloured: catch-up classes (click to remove). Days before the return and term breaks are closed.</p>
      {over.length ? <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-sm" data-testid="catch-up-over">
        <p className="font-semibold text-amber-900">Over {cap} h a week (CoE) · exceptions left for this student: {Math.max(left, 0)} of {ALLOWED}</p>
        {over.map((w) => {
          const mine = exceptions.find((x) => x.week === w.week);
          return <div key={w.week} className="flex flex-wrap items-center gap-2">
            <span>Week of {fmt(w.week)}: <b>{hrs(w.hours)}</b></span>
            {granted.some((g) => g.week === w.week) ? <span className="text-green-800">exception already granted</span>
              : mine ? <><span className="text-green-800">exception: {mine.reason}</span>
                <button type="button" className="underline" disabled={disabled} onClick={() => onExceptions(exceptions.filter((x) => x !== mine))}>Undo</button></>
              : left > 0 ? <>
                <input className={`${control} min-w-48 flex-1`} placeholder="Reason for the exception" value={reasons[w.week] ?? ""} disabled={disabled}
                  onChange={(e) => setReasons({ ...reasons, [w.week]: e.target.value })} aria-label={`Reason for the week of ${fmt(w.week)}`} />
                <button type="button" className="rounded-lg bg-amber-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                  disabled={disabled || (reasons[w.week] ?? "").trim().length < 3} onClick={() => onExceptions([...exceptions, { week: w.week, reason: (reasons[w.week] ?? "").trim() }])}>Allow as exception</button></>
              : <span className="text-red-700">No exceptions left: move classes out of this week.</span>}
          </div>;
        })}
      </div> : null}
      {draft ? <div className="space-y-2 rounded-lg border border-primary-300 bg-primary-50 p-2" data-testid="catch-up-add">
        <p className="text-sm font-semibold">Add a {code(unitId)} class on {fmt(draft.date)}</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs">Start<input type="time" step={900} className={`${control} block`} value={draft.start} onChange={(e) => setDraft({ ...draft, start: e.target.value })} /></label>
          <label className="text-xs">End<input type="time" step={900} className={`${control} block`} value={draft.end} onChange={(e) => setDraft({ ...draft, end: e.target.value })} /></label>
          <label className="text-xs">Room<select className={`${control} block`} value={draft.roomId} onChange={(e) => setDraft({ ...draft, roomId: e.target.value })}>
            <option value="">Choose room</option>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          <label className="text-xs">Trainer<select className={`${control} block`} value={draft.trainerId} onChange={(e) => setDraft({ ...draft, trainerId: e.target.value })}>
            <option value="">Choose trainer</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <button type="button" className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700" onClick={add}>Add class</button>
          <button type="button" className="rounded-lg px-2 py-1.5 text-sm underline" onClick={() => { setDraft(null); setWarn(""); }}>Cancel</button>
        </div>
        {draft.start && draft.end && draft.end > draft.start ? <p className="text-xs text-foreground-600">{hrs(len(draft))}</p> : null}
        {warn ? <p role="alert" className="text-xs text-red-700">{warn}</p> : null}
      </div> : null}
    </div>
  </div>;
}
