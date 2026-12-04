// MY-UNITS-WITH-CLASSES (owner, 2026-12-04: "needed same view but needed to expanding units and day wise schedule needed to be fit there with
// day wise 7 day plan"): the student's Units table stays as it is; a unit row opens to its classes as a 7-day plan (Mon to Sun), one week at a
// time with Previous / Next week, opening at this week. Classes come from my_class_schedule (the student's own classes, 120 days per call).
// rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

type Session = { id: string; date: string; start: string; end: string; type: string; status: string; unitCode: string | null; room: string | null; campus: string | null; trainers: string };

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parse = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (s: string, n: number) => { const x = parse(s); x.setDate(x.getDate() + n); return iso(x); };
const monday = (s: string) => addDays(s, -((parse(s).getDay() + 6) % 7));
const short = (s: string) => parse(s).toLocaleDateString("en-AU", { day: "numeric", month: "short" });
const clock = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`; };
const KIND: Record<string, string> = { theory: "border-l-primary-500", practical: "border-l-amber-500", assessment: "border-l-indigo-500" };

/** The student's classes from `from` to `to`, in pieces of at most 120 days (the limit of my_class_schedule). */
async function classesBetween(from: string, to: string): Promise<Session[]> {
  const out: Session[] = [];
  // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
  for (let a = from, n = 0; a <= to && n < 6; a = addDays(a, 121), n++) {
    const b = addDays(a, 120) < to ? addDays(a, 120) : to;
    const { data, error } = await supabase.rpc("my_class_schedule", { p_from: a, p_to: b });
    if (error) throw new Error(error.message);
    out.push(...(((data as { sessions?: Session[] } | null)?.sessions) ?? []));
  }
  return out.sort((x, y) => (x.date + x.start).localeCompare(y.date + y.start));
}

/** One unit's classes as a 7-day plan, a week at a time. */
export default function UnitWeekPlan({ code, start, end, batch }: { code: string; start: string | null; end: string | null; batch?: string | null }) {
  const today = iso(new Date());
  const [days, setDays] = useState<Session[] | null>(null);
  const [error, setError] = useState("");
  const first = start ? monday(start) : "";
  const last = end ? monday(end) : "";
  const [week, setWeek] = useState(() => (start && end && start <= today && today <= end ? monday(today) : first));
  useEffect(() => {
    if (!start || !end) return;
    let live = true;
    void classesBetween(start, end).then((list) => { if (live) setDays(list.filter((s) => s.unitCode === code)); }, (e: Error) => { if (live) { setError(e.message); setDays([]); } });
    return () => { live = false; };
  }, [start, end, code]);
  const byDay = useMemo(() => {
    const m = new Map<string, Session[]>();
    for (const s of days ?? []) m.set(s.date, [...(m.get(s.date) ?? []), s]);
    return m;
  }, [days]);
  const box = "rounded-lg border border-background-200 bg-background-50 p-3";
  // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
  if (!start || !end) return <p className={`${box} text-sm text-foreground-600`}>Your class days show here once the college places you in a class for this unit.</p>;
  if (days === null) return <p className={`${box} text-sm text-foreground-500`} role="status">Loading your class days…</p>;
  if (error) return <p className={`${box} text-sm text-red-700`} role="alert">{error}</p>;
  const weeks = Math.round((parse(last).getTime() - parse(first).getTime()) / 6048e5) + 1;
  const n = Math.round((parse(week).getTime() - parse(first).getTime()) / 6048e5) + 1;
  const seven = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const nav = "inline-flex h-8 items-center gap-1 rounded-md border border-background-300 bg-white px-2 text-xs font-semibold text-foreground-700 hover:bg-background-100 disabled:opacity-40";
  // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
  return (
    <div className={box} data-testid="unit-week-plan">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <button type="button" className={nav} disabled={week <= first} onClick={() => setWeek(addDays(week, -7))} aria-label="Previous week"><i className="ri-arrow-left-s-line" aria-hidden="true" /></button>
        <p className="text-sm font-semibold text-foreground-900">Week {n} of {weeks} <span className="font-normal text-foreground-600">· {short(seven[0])} – {short(seven[6])}</span></p>
        <button type="button" className={nav} disabled={week >= last} onClick={() => setWeek(addDays(week, 7))} aria-label="Next week"><i className="ri-arrow-right-s-line" aria-hidden="true" /></button>
        {start <= today && today <= end && week !== monday(today) ? <button type="button" className={nav} onClick={() => setWeek(monday(today))}>This week</button> : null}
        <span className="ml-auto text-xs text-foreground-500">{days.filter((s) => s.status !== "cancelled").length} class days{batch ? ` · ${batch}` : ""}</span>
      </div>
      {/* // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value. */}
      <ol className="grid gap-1.5 sm:grid-cols-7">
        {seven.map((d) => {
          const list = byDay.get(d) ?? []; const now = d === today; const outside = d < start || d > end;
          return <li key={d} className={`min-w-0 rounded-md border bg-white p-2 ${now ? "border-primary-400 ring-1 ring-primary-300" : "border-background-200"} ${outside ? "opacity-50" : ""}`}>
            <p className={`flex items-center gap-1 text-xs font-semibold ${now ? "text-primary-800" : "text-foreground-700"}`}>
              {parse(d).toLocaleDateString("en-AU", { weekday: "short" })} <span className="font-normal text-foreground-500">{short(d)}</span>
              {now ? <span className="ml-auto rounded-full bg-primary-600 px-1.5 text-[10px] text-white">Today</span> : null}</p>
            {list.length ? list.map((s) => {
              const cancelled = s.status === "cancelled"; const past = d < today;
              return <div key={s.id} className={`mt-1 rounded border-l-4 bg-background-50 px-1.5 py-1 text-[11px] leading-tight ${KIND[s.type] ?? "border-l-background-400"} ${past || cancelled ? "text-foreground-400" : "text-foreground-800"}`}>
                <p className={`font-semibold tabular-nums ${cancelled ? "line-through" : ""}`}>{clock(s.start)} – {clock(s.end)}</p>
                <p className="capitalize">{cancelled ? <span className="font-semibold text-red-700">Cancelled</span> : s.type}</p>
                {s.room ? <p className="truncate" title={s.campus ? `${s.room}, ${s.campus}` : s.room}>{s.room}</p> : null}
                {s.trainers ? <p className="truncate" title={s.trainers}>{s.trainers}</p> : null}
              </div>;
            }) : <p className="mt-1 text-[11px] text-foreground-400">No class</p>}
          </li>;
        })}
      </ol>
    </div>
  );
}
