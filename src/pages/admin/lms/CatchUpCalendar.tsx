// CATCH-UP-FREE-TIME (owner, 2026-12-04: "give me a month-wise calendar to plan each unit's missing hours"): one month at a time, Monday to
// Sunday. Each day shows the student's own classes (grey) and the catch-up classes of each missed unit in its own colour, laid out as the
// database will lay them out (catch_up_week_create): the week of classes repeats from the start day, a class is left out at a time the
// student already has a class, on a term break, and for a CoE student in any week it would take over the weekly cap. Click a day to start there.
// Read only; the database makes the real classes and also leaves out times the trainer or room is busy.
// rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): catch-up only in the student's free time; a CoE week is lms.coe_weekly_study_hours (20) h at most; checked again by the database.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { toMin, type WeekRow } from "@/pages/admin/lib/weekClasses";

export interface CatchUpUnit { unitId: string; code: string; hours: number }
export interface CatchUpResult { done: boolean; end: string | null; perUnit: Record<string, number> }
interface Busy { date: string; start: string; end: string }
interface Placed { date: string; unitId: string; start: string; end: string; h: number }

// rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): colours to tell the units apart; no configurable value.
const TONES = ["bg-sky-500", "bg-violet-500", "bg-emerald-500", "bg-amber-500", "bg-rose-500", "bg-teal-500", "bg-indigo-500", "bg-lime-600"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value.
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const isoDow = (d: string) => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
// rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value.
const mondayOf = (d: string) => addDays(d, 1 - isoDow(d));
const hrs = (h: number) => `${Math.round(h * 10) / 10} h`;
const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }) => toMin(a.start) < toMin(b.end) && toMin(b.start) < toMin(a.end);

export default function CatchUpCalendar({ enrolmentId, coe, cap, units, week, start, minStart, afterUnits, onStart, onResult }: {
  enrolmentId: string; coe: boolean; cap: number; units: CatchUpUnit[]; week: WeekRow[]; start: string; minStart: string; afterUnits: string | null;
  onStart: (d: string) => void; onResult: (r: CatchUpResult) => void;
}) {
  const [busy, setBusy] = useState<Busy[] | null>(null);
  const [breaks, setBreaks] = useState<{ start_date: string; end_date: string }[]>([]);
  const [month, setMonth] = useState(start.slice(0, 7));
  const unitKey = units.map((u) => u.unitId).join(",");

  // the student's own classes: every unit run they have an active place in, except the units being caught up
  useEffect(() => {
    let live = true;
    setBusy(null);
    void (async () => {
      // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value.
      const { data: enr } = await supabase.from("intake_enrolments").select("course_id").eq("id", enrolmentId).maybeSingle();
      // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value.
      const { data: al } = await supabase.from("batch_allocations").select("batch_id,unit_id").eq("enrolment_id", enrolmentId).eq("allocation_status", "active");
      const ids = [...new Set(((al ?? []) as { batch_id: string; unit_id: string }[]).filter((a) => !units.some((u) => u.unitId === a.unit_id)).map((a) => a.batch_id))];
      // rule-policy: technical catch-up-free-time 2026-12-04 owner (CATCH-UP-FREE-TIME): two years read, as the database looks two years ahead; no configurable value.
      const until = addDays(minStart, 800);
      const { data: cs } = ids.length ? await supabase.from("class_sessions").select("session_date,start_time,end_time").in("unit_batch_id", ids)
        // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value.
        .neq("status", "cancelled").gte("session_date", minStart).lte("session_date", until).range(0, 9999) : { data: [] };
      const course = (enr as { course_id: string } | null)?.course_id;
      const { data: br } = await supabase.from("academic_breaks").select("start_date,end_date").or(course ? `course_id.is.null,course_id.eq.${course}` : "course_id.is.null");
      if (!live) return;
      setBreaks((br ?? []) as { start_date: string; end_date: string }[]);
      setBusy(((cs ?? []) as { session_date: string; start_time: string; end_time: string }[]).map((s) => ({ date: s.session_date, start: s.start_time.slice(0, 5), end: s.end_time.slice(0, 5) })));
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when the student, units or first day change
  }, [enrolmentId, unitKey, minStart]);

  const busyByDay = useMemo(() => { const m = new Map<string, Busy[]>(); for (const b of busy ?? []) m.set(b.date, [...(m.get(b.date) ?? []), b]); return m; }, [busy]);
  const weekLoad = useMemo(() => { const m = new Map<string, number>(); for (const b of busy ?? []) { const k = mondayOf(b.date); m.set(k, (m.get(k) ?? 0) + (toMin(b.end) - toMin(b.start)) / 60); } return m; }, [busy]);
  const onBreak = (d: string) => breaks.some((b) => d >= b.start_date && d <= b.end_date);

  // lay the units out one after another, as catch_up_week_create does
  const sim = useMemo(() => {
    const placed: Placed[] = [];
    const perUnit: Record<string, number> = {};
    const classes = week.filter((w) => toMin(w.end) > toMin(w.start)).sort((a, b) => toMin(a.start) - toMin(b.start));
    if (!busy || !classes.length) return { placed, perUnit, done: false, end: null as string | null };
    const extra = new Map<string, number>();
    let d = start; let end: string | null = null; let done = true;
    for (const u of units) {
      // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value.
      let got = 0; const limit = addDays(d, 730);
      // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value.
      for (; got < u.hours - 0.001 && d <= limit; d = addDays(d, 1)) {
        if (onBreak(d)) continue;
        for (const c of classes) {
          // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value.
          if (c.weekday !== isoDow(d) || got >= u.hours - 0.001) continue;
          if ((busyByDay.get(d) ?? []).some((b) => overlaps(b, c))) continue;
          const h = (toMin(c.end) - toMin(c.start)) / 60; const m = mondayOf(d);
          if (coe && (weekLoad.get(m) ?? 0) + (extra.get(m) ?? 0) + h > cap + 0.001) continue;
          extra.set(m, (extra.get(m) ?? 0) + h);
          placed.push({ date: d, unitId: u.unitId, start: c.start, end: c.end, h: Math.min(h, u.hours - got) });
          got += h; end = d;
        }
        // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value.
        if (got >= u.hours - 0.001) { d = addDays(d, 1); break; }
      }
      perUnit[u.unitId] = Math.min(got, u.hours);
      // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value.
      if (got < u.hours - 0.001) { done = false; break; }
    }
    return { placed, perUnit, done, end };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- breaks read through onBreak
  }, [busy, busyByDay, weekLoad, breaks, week, start, unitKey, coe, cap]);
  useEffect(() => { onResult({ done: sim.done, end: sim.end, perUnit: sim.perUnit }); }, [sim, onResult]);
  const placedByDay = useMemo(() => { const m = new Map<string, Placed[]>(); for (const p of sim.placed) m.set(p.date, [...(m.get(p.date) ?? []), p]); return m; }, [sim]);
  const tone = (unitId: string) => TONES[Math.max(0, units.findIndex((u) => u.unitId === unitId)) % TONES.length];

  const first = `${month}-01`;
  const gridStart = mondayOf(first);
  const rows: string[][] = [];
  // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value.
  for (let w = gridStart; w.slice(0, 7) <= month || rows.length === 0; w = addDays(w, 7)) rows.push(Array.from({ length: 7 }, (_, i) => addDays(w, i)));
  const shift = (n: number) => { const x = new Date(`${first}T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + n); setMonth(x.toISOString().slice(0, 7)); };
  const monthName = new Date(`${first}T00:00:00Z`).toLocaleDateString("en-AU", { month: "long", year: "numeric", timeZone: "UTC" });

  return <div className="space-y-2" data-testid="catch-up-calendar">
    {/* // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value. */}
    <ul className="flex flex-wrap gap-1.5 text-xs">{units.map((u) => { const got = sim.perUnit[u.unitId] ?? 0; const ok = got >= u.hours - 0.001;
      return <li key={u.unitId} className="inline-flex items-center gap-1.5 rounded-full border border-background-200 bg-white px-2 py-0.5">
        <span className={`h-2.5 w-2.5 rounded-full ${tone(u.unitId)}`} aria-hidden="true" /><b>{u.code}</b>
        {/* // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value. */}
        <span className={ok ? "text-green-700" : "text-amber-700"}>{hrs(got)} of {hrs(u.hours)}{ok ? " ✓" : ""}</span></li>; })}</ul>
    {/* // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value. */}
    {!busy ? <p className="text-xs text-foreground-500">Loading the student&rsquo;s classes…</p> : !week.length ? <p className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">Set the catch-up class times below first (days, times, room, trainer); the calendar then shows where each unit lands.</p>
      : <p className={`rounded px-2 py-1 text-xs ${sim.done ? "bg-green-50 text-green-900" : "bg-amber-50 text-amber-900"}`} data-testid="catch-up-summary">{sim.done && sim.end
        // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value.
        ? <>All missed hours fit: {fmt(start)} – <b>{fmt(sim.end)}</b>{afterUnits && sim.end >= afterUnits ? " (runs past the last unit)" : ""}.</>
        : <>The student&rsquo;s free time does not hold every hour with these class times: add classes on other days (weekends) or times.</>}</p>}
    <div className="flex items-center justify-between">
      <button type="button" onClick={() => shift(-1)} className="rounded p-1 hover:bg-background-100" aria-label="Previous month"><i className="ri-arrow-left-s-line" aria-hidden="true" /></button>
      <b className="text-sm">{monthName}</b>
      <button type="button" onClick={() => shift(1)} className="rounded p-1 hover:bg-background-100" aria-label="Next month"><i className="ri-arrow-right-s-line" aria-hidden="true" /></button>
    </div>
    {/* // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value. */}
    <div className="grid grid-cols-[repeat(7,minmax(0,1fr))_3.5rem] gap-px overflow-hidden rounded-lg border border-background-200 bg-background-200 text-[11px]">
      {/* // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value. */}
      {DAYS.map((d) => <div key={d} className="bg-background-50 px-1 py-0.5 text-center font-semibold text-foreground-600">{d}</div>)}
      <div className="bg-background-50 px-1 py-0.5 text-center font-semibold text-foreground-600">Week</div>
      {rows.map((r) => { const m = r[0]; const booked = weekLoad.get(m) ?? 0; const cu = sim.placed.filter((p) => mondayOf(p.date) === m).reduce((t, p) => t + p.h, 0);
        const full = coe && booked >= cap - 0.001;
        // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value.
        return [...r.map((d) => { const out = d.slice(0, 7) !== month; const own = busyByDay.get(d) ?? []; const mine = placedByDay.get(d) ?? [];
          // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value.
          const ownH = own.reduce((t, b) => t + (toMin(b.end) - toMin(b.start)) / 60, 0); const early = d < minStart; const isStart = d === start;
          return <button key={d} type="button" disabled={early} onClick={() => onStart(d)} title={early ? "Before the return" : `Start the catch-up on ${fmt(d)}`}
            // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value.
            className={`min-h-[3.6rem] p-1 text-left align-top ${out ? "bg-background-50 text-foreground-400" : full ? "bg-background-100" : "bg-white"} ${early ? "cursor-not-allowed opacity-50" : "hover:bg-primary-50"} ${isStart ? "ring-2 ring-inset ring-primary-500" : ""}`}>
            <span className="font-semibold">{Number(d.slice(8))}</span>{onBreak(d) ? <span className="ml-1 text-[10px] text-green-700">break</span> : null}
            {ownH ? <span className="mt-0.5 block rounded bg-background-300 px-1 text-[10px] text-foreground-700">Class {hrs(ownH)}</span> : null}
            {/* // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value. */}
            {mine.map((p, i) => <span key={i} className={`mt-0.5 block truncate rounded px-1 text-[10px] font-semibold text-white ${tone(p.unitId)}`}>{units.find((u) => u.unitId === p.unitId)?.code} {hrs(p.h)}</span>)}
          </button>; }),
        <div key={`${m}-w`} className={`flex flex-col items-center justify-center bg-background-50 px-0.5 text-center text-[10px] ${coe && booked + cu > cap + 0.001 ? "text-red-700" : "text-foreground-600"}`}>
          <b>{hrs(booked + cu)}</b>{coe ? <span>{full ? "full" : `of ${cap}`}</span> : null}</div>]; })}
    </div>
    <div className="flex flex-wrap items-center gap-2 text-[11px] text-foreground-500">
      {/* // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value. */}
      <span>Grey = the student&rsquo;s own classes; colours = catch-up per unit{coe ? `; full weeks (${cap} h) are skipped` : ""}. Click a day to start there.</span>
      {/* // rule-policy: technical catch-up-calendar 2026-12-04 owner (CATCH-UP-CALENDAR): a month calendar of where each missed unit's catch-up lands, the way the database lays it out; no configurable value. */}
      <button type="button" onClick={() => { onStart(minStart); setMonth(minStart.slice(0, 7)); }} className="rounded border border-background-300 px-2 py-0.5 hover:bg-background-100">From the return</button>
      {afterUnits ? <button type="button" onClick={() => { onStart(afterUnits); setMonth(afterUnits.slice(0, 7)); }} className="rounded border border-background-300 px-2 py-0.5 hover:bg-background-100" data-testid="return-after-units">After the last unit ({fmt(afterUnits)})</button> : null}
      {sim.placed.length ? <button type="button" onClick={() => setMonth(sim.placed[0].date.slice(0, 7))} className="rounded border border-background-300 px-2 py-0.5 hover:bg-background-100">Go to the first catch-up class</button> : null}
    </div>
  </div>;
}
