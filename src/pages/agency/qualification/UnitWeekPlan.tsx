// MY-UNITS-WITH-CLASSES (owner, 2026-12-04: "needed same view but needed to expanding units and day wise schedule needed to be fit there with
// day wise 7 day plan"; "check student unit plan in admin find and copy same"): the student's Units table stays as it is; a unit row opens to
// its classes laid out as the admin's master calendar shows a unit (UnitClassesPanel): one row per week, Mon to Sun, and the week's hours. Classes come from my_class_schedule (the student's own classes, 120 days per call).
// rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { institutionToday } from "@/lib/timeZone";

type Session = { id: string; date: string; start: string; end: string; type: string; status: string; unitCode: string | null; room: string | null; campus: string | null; trainers: string;
  movedFrom?: { date: string; start: string; end: string; reason: string | null } | null; waiting?: boolean };

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parse = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (s: string, n: number) => { const x = parse(s); x.setDate(x.getDate() + n); return iso(x); };
const monday = (s: string) => addDays(s, -((parse(s).getDay() + 6) % 7));
const short = (s: string) => parse(s).toLocaleDateString("en-AU", { day: "numeric", month: "short" });
const hm = (t: string) => t.slice(0, 5);
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const dayLabel = (s: string) => parse(s).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
const hoursOf = (s: Session) => { const [a, b] = [s.start, s.end].map((t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; }); return Math.max(0, b - a) / 60; };
const fmtH = (n: number) => (Math.round(n * 100) / 100).toString();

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

/** One unit's classes, one row per week (Mon to Sun) with the week's hours, as the admin's master calendar shows a unit. */
export default function UnitWeekPlan({ code, start, end, batch }: { code: string; start: string | null; end: string | null; batch?: string | null }) {
  const today = institutionToday();
  const [days, setDays] = useState<Session[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!start || !end) return;
    let live = true;
    void classesBetween(start, end).then((list) => { if (live) setDays(list.filter((s) => s.unitCode === code)); }, (e: Error) => { if (live) { setError(e.message); setDays([]); } });
    return () => { live = false; };
  }, [start, end, code]);
  const weeks = useMemo(() => {
    const m = new Map<string, Session[]>();
    for (const s of days ?? []) { const k = monday(s.date); m.set(k, [...(m.get(k) ?? []), s]); }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [days]);
  // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
  if (!start || !end) return <p className="text-sm text-foreground-500">Your class days show here once the college places you in a class for this unit.</p>;
  if (days === null) return <p className="text-sm text-foreground-500" role="status">Loading your class days…</p>;
  if (error) return <p className="text-sm text-red-700" role="alert">{error}</p>;
  if (!days.length) return <p className="text-sm text-foreground-500">No classes are set for this unit yet{batch ? ` (${batch})` : ""}.</p>;
  const held = days.filter((s) => s.status !== "cancelled");
  const thisWeek = monday(today);
  // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
  return <div className="space-y-2" data-testid="unit-week-plan">
    <div className="overflow-x-auto"><div className="min-w-[760px] space-y-1.5">
      <div className="grid grid-cols-[7.5rem_repeat(7,minmax(0,1fr))_3.5rem] gap-1.5 text-[11px] font-semibold uppercase text-foreground-500">
        <span />{DAYS.map((d) => <span key={d} className="px-1.5">{d}</span>)}<span className="text-right">Hours</span></div>
      {weeks.map(([k, list], n) => {
        const total = list.filter((s) => s.status !== "cancelled").reduce((t, s) => t + hoursOf(s), 0);
        // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
        return <div key={k} className={`grid grid-cols-[7.5rem_repeat(7,minmax(0,1fr))_3.5rem] items-stretch gap-1.5 ${k === thisWeek ? "rounded-md bg-primary-50/60 ring-1 ring-primary-200" : ""}`}>
          <span className={`self-center text-xs font-semibold ${k === thisWeek ? "text-primary-800" : "text-foreground-600"}`}>Week {n + 1} · {short(k)}{k === thisWeek ? <span className="block text-[10px] uppercase">This week</span> : null}</span>
          {DAYS.map((_, i) => {
            const day = addDays(k, i);
            const cs = list.filter((x) => x.date === day);
            if (!cs.length) return <span key={day} />;
            const cancelled = cs.every((c) => c.status === "cancelled"); const past = day < today; const now = day === today;
            const look = cancelled ? "border-background-200 bg-background-100 text-foreground-500" : now ? "border-primary-500 border-2 bg-primary-100 text-primary-950" : past ? "border-primary-100 bg-primary-50/50 text-foreground-500" : "border-primary-200 bg-primary-50 text-primary-950";
            // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
            return <span key={day} className={`rounded-md border px-1.5 py-1 text-xs leading-tight ${look}`} title={cs.map((c) => [c.room ? `${c.room}${c.campus ? `, ${c.campus}` : ""}` : "", c.trainers].filter(Boolean).join(" · ")).filter(Boolean).join("\n") || undefined}>
              <b className="block font-semibold">{dayLabel(day)}{now ? " · today" : ""}</b>
              {/* // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value. */}
              {cs.map((c) => <span key={c.id} className={`block ${c.status === "cancelled" ? "line-through" : ""}`}>{hm(c.start)}–{hm(c.end)}{c.status === "cancelled" ? (c.waiting ? " · being rescheduled" : " · moved") : c.movedFrom ? <b className="text-amber-800"> · Rescheduled (was {short(c.movedFrom.date)} {hm(c.movedFrom.start)})</b> : c.type !== "theory" ? ` · ${c.type === "practical" ? "Practical" : c.type === "assessment" ? "Assessment" : c.type}` : ""}</span>)}
              {cs[0].room ? <span className="block truncate text-2xs text-foreground-600">{cs[0].room}</span> : null}
            </span>;
          })}
          <span className="self-center text-right text-xs font-bold tabular-nums">{fmtH(total)} h</span>
        </div>;
      })}
    </div></div>
    {/* // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value. */}
    <p className="text-xs text-foreground-500">{held.length} classes = {fmtH(held.reduce((t, s) => t + hoursOf(s), 0))} h{batch ? ` · ${batch}` : ""}{[...new Set(held.map((s) => s.trainers).filter(Boolean))].length ? ` · Trainer: ${[...new Set(held.map((s) => s.trainers).filter(Boolean))].join(", ")}` : ""}.</p>
  </div>;
}
