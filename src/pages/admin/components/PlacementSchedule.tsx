// SCHEDULE-VIEW (owner 2026-12-13: "show all scheduled dates for prereqs; for regular batches do same; give me proper UI so admin can see
// the weekly schedule and also the upcoming units schedule"): the week (days, times, trainer, room) and each unit with every class date,
// laid the way batch_lay_classes lays them (the week's times on teaching days, term breaks and holidays skipped; PreReq units back to back,
// Regular units sharing the week). A preview: Save makes the real classes.
// rule-policy: technical schedule-view 2026-12-13 owner (SCHEDULE-VIEW): display only; the same laying order as batch_lay_classes; no configurable value.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataVersion } from "@/lib/liveData";
import { rangeLabel } from "@/pages/admin/lib/placement";

export interface SchedWeekRow { weekday: number; start: string; end: string; trainer?: string | null; room?: string | null }
export interface SchedUnit { code: string; name?: string | null; start: string | null; end: string | null; hours?: number | string | null }
interface Cls { date: string; start: string; end: string; hours: number }

const WD = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const hm = (t: string) => t.slice(0, 5);
const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
const fromMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(Math.round(m % 60)).padStart(2, "0")}`;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDay = (s: string) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return iso(d); };
const isoDow = (s: string) => { const w = new Date(`${s}T00:00:00Z`).getUTCDay(); return w === 0 ? 7 : w; };
const shortDay = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const num = (h: number | string | null | undefined) => (h === null || h === undefined || h === "" ? null : Number(h));

/** The classes each unit gets, in batch_lay_classes order. */
function layClasses(units: SchedUnit[], week: SchedWeekRow[], off: Set<string>, prereq: boolean): { classes: Cls[][]; short: number[] } {
  const n = units.length;
  const s = units.map((u) => u.start ?? ""), e = units.map((u) => u.end ?? "");
  if (prereq && n) { const lo = s.filter(Boolean).sort()[0] ?? "", hi = e.filter(Boolean).sort().slice(-1)[0] ?? ""; s.fill(lo); e.fill(hi); }
  const total = units.map((u) => num(u.hours));
  const left = total.map((h) => h ?? 0);
  const out: Cls[][] = units.map(() => []);
  const lo = s.filter(Boolean).sort()[0], hi = e.filter(Boolean).sort().slice(-1)[0];
  if (!lo || !hi || !week.length) return { classes: out, short: left };
  const rows = [...week].sort((a, b) => a.weekday - b.weekday || toMin(a.start) - toMin(b.start));
  // rule-policy: technical schedule-view 2026-12-13 owner (SCHEDULE-VIEW): the loop limit only guards a broken date range; no configurable value.
  for (let d = lo, k = 0; d <= hi && k < 2000; d = addDay(d), k++) {
    if (off.has(d)) continue;
    const wd = isoDow(d);
    for (const r of rows) {
      if (r.weekday !== wd) continue;
      const h = (toMin(r.end) - toMin(r.start)) / 60;
      let pick = -1, best = Infinity;
      for (let i = 0; i < n; i++) {
        if (d < s[i] || d > e[i] || (total[i] !== null && left[i] <= 0.0001)) continue;
        if (prereq) { pick = i; break; }
        // units running together share the week: the one with the most of its hours still to go first
        const ratio = total[i] ? 1 - left[i] / (total[i] as number) : 1;
        if (ratio < best) { best = ratio; pick = i; }
      }
      if (pick < 0) continue;
      const take = total[pick] === null ? h : Math.min(h, left[pick]);
      if (take <= 0.0001) continue;
      left[pick] -= take;
      out[pick].push({ date: d, start: hm(r.start), end: fromMin(toMin(r.start) + take * 60), hours: take });
    }
  }
  return { classes: out, short: left.map((x, i) => (total[i] === null ? 0 : Math.max(0, Math.round(x * 10) / 10))) };
}

export default function PlacementSchedule({ courseId, week, units, prereq, title, testId, open: openAll = false }: {
  courseId: string; week: SchedWeekRow[]; units: SchedUnit[]; prereq: boolean; title: string; testId: string; open?: boolean }) {
  const [off, setOff] = useState<Set<string>>(new Set());
  const ver = useDataVersion();
  const lo = units.map((u) => u.start).filter(Boolean).sort()[0] ?? null;
  const hi = units.map((u) => u.end).filter(Boolean).sort().slice(-1)[0] ?? null;
  useEffect(() => {
    if (!courseId || !lo || !hi) return;
    let live = true;
    void supabase.rpc("course_off_days", { p_course: courseId, p_lo: lo, p_hi: hi }).then(({ data }) => { if (live) setOff(new Set(((data as string[] | null) ?? []).map(String))); });
    return () => { live = false; };
  }, [courseId, lo, hi, ver]);
  const laid = useMemo(() => layClasses(units, week, off, prereq), [units, week, off, prereq]);
  const [shown, setShown] = useState<Record<number, boolean>>({});
  const days = [...new Set(week.map((w) => Number(w.weekday)))].sort((a, b) => a - b);
  const weekHours = week.reduce((t, w) => t + (toMin(w.end) - toMin(w.start)) / 60, 0);
  return <section className="space-y-2 rounded-xl border border-background-200 bg-white p-3" data-testid={testId}>
    <h4 className="text-sm font-semibold text-foreground-900"><i className="ri-calendar-schedule-line mr-1 text-primary-600" aria-hidden="true" />{title}</h4>
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">Every week{weekHours ? ` · ${Math.round(weekHours * 10) / 10} h` : ""}</p>
      {days.length ? <ul className="mt-1 divide-y divide-background-100 rounded-lg border border-background-200" data-testid={`${testId}-week`}>
        {days.map((d) => <li key={d} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-2.5 py-1.5 text-xs">
          <b className="w-9 shrink-0 text-foreground-950">{WD[d]}</b>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            {week.filter((w) => Number(w.weekday) === d).sort((a, b) => toMin(a.start) - toMin(b.start)).map((w, i) => <span key={i} className="break-words text-foreground-800">
              {hm(w.start)}–{hm(w.end)}{w.trainer ? <> · <i className="ri-user-line" aria-hidden="true" /> {w.trainer}</> : null}{w.room ? <> · <i className="ri-door-line" aria-hidden="true" /> {w.room}</> : null}</span>)}
          </span>
        </li>)}
      </ul> : <p className="mt-1 text-xs text-foreground-500">No class days picked yet.</p>}
    </div>
    {units.length ? <div>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">Units and class dates</p>
      <ul className="mt-1 space-y-1.5" data-testid={`${testId}-units`}>
        {units.map((u, i) => { const cls = laid.classes[i] ?? [], open = shown[i] ?? openAll, short = laid.short[i] ?? 0;
          return <li key={`${u.code}-${i}`} className="rounded-lg border border-background-200 px-2.5 py-1.5 text-xs">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <b className="text-foreground-950">{u.code}</b>
              {/* a PreReq run's units go back to back: each shows its first and last class */}
              <span className="text-foreground-700">{prereq && cls.length && week.length ? rangeLabel(cls[0].date, cls[cls.length - 1].date) : rangeLabel(u.start, u.end)}</span>
              {num(u.hours) !== null ? <span className="text-foreground-600">{num(u.hours)} h</span> : null}
              {week.length ? <button type="button" onClick={() => setShown((x) => ({ ...x, [i]: !open }))} className="ml-auto font-semibold text-primary-700 hover:underline" aria-expanded={open}>
                {open ? "Hide dates" : `${cls.length} class${cls.length === 1 ? "" : "es"} · show dates`}</button> : null}
            </div>
            {u.name ? <p className="break-words text-foreground-500">{u.name}</p> : null}
            {short > 0 && week.length ? <p className="mt-0.5 text-amber-800" role="status"><i className="ri-error-warning-line mr-1" aria-hidden="true" />{short} h don&rsquo;t fit in these dates with this week.</p> : null}
            {open && week.length ? <ol className="mt-1 grid grid-cols-1 gap-x-3 gap-y-0.5 text-foreground-800 sm:grid-cols-2" data-testid={`${testId}-dates`}>
              {cls.map((c) => <li key={`${c.date}-${c.start}`} className="flex gap-2"><span className="w-24 shrink-0">{shortDay(c.date)}</span><span>{c.start}–{c.end}</span></li>)}
              {!cls.length ? <li className="text-foreground-500">No class falls in these dates.</li> : null}
            </ol> : null}
          </li>; })}
      </ul>
      <p className="mt-1 text-[11px] text-foreground-500">Term breaks and holidays have no class{off.size ? ` (${off.size} day${off.size === 1 ? "" : "s"} in these dates)` : ""}.</p>
    </div> : null}
  </section>;
}
