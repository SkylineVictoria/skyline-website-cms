// MY-UNITS-WITH-CLASSES (owner, 2026-12-04: "Merge my timetable with units and expanding units should give daywise allocation show. unit must be
// expanding timetable is not needed"): the student's units on My Qualification, in the order of their calendar. Each unit opens to show its
// classes day by day (grouped by week: day, date, time, kind, room, trainer), so My timetable is no longer a separate page. The current unit
// (on now) starts open, the rest closed; each opens on a tap (owner 2026-12-04: "Current unit must be open rest should be closed"). Classes come from my_class_schedule (the student's own units, 120 days per call), units from portal_my_enrolment.
// rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

export type StudentUnit = {
  unitId: string; code: string; name: string; order: number; state: "finished" | "placed" | "missing"; label: string;
  batch: string | null; start: string | null; end: string | null; nextStart: string | null; nextEnd: string | null;
};
type Session = { id: string; date: string; start: string; end: string; type: string; status: string; unitCode: string | null; room: string | null; campus: string | null; trainers: string };

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parse = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const monday = (s: string) => { const x = parse(s); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return iso(x); };
const dayDate = (s: string) => parse(s).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
const short = (s: string) => parse(s).toLocaleDateString("en-AU", { day: "numeric", month: "short" });
const range = (a: string | null, b: string | null) => (a && b ? `${short(a)} – ${parse(b).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}` : null);
const clock = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`; };
const KIND: Record<string, string> = { theory: "bg-primary-100 text-primary-800", practical: "bg-amber-100 text-amber-800", assessment: "bg-indigo-100 text-indigo-800" };

/** The student's classes from `from` to `to`, in pieces of at most 120 days (the limit of my_class_schedule). */
async function classesBetween(from: string, to: string): Promise<Session[]> {
  const out: Session[] = [];
  // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
  for (let a = parse(from), n = 0; iso(a) <= to && n < 6; a = addDays(a, 121), n++) {
    const b = iso(addDays(a, 120)) < to ? iso(addDays(a, 120)) : to;
    // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
    const { data, error } = await supabase.rpc("my_class_schedule", { p_from: iso(a), p_to: b });
    if (error) throw new Error(error.message);
    out.push(...(((data as { sessions?: Session[] } | null)?.sessions) ?? []));
  }
  return out.sort((x, y) => (x.date + x.start).localeCompare(y.date + y.start));
}

function status(u: StudentUnit, today: string): { text: string; tone: string } {
  if (u.state === "finished") return { text: u.label || "Completed", tone: "bg-emerald-50 text-emerald-800 border-emerald-200" };
  // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
  if (u.state === "missing" || !u.start || !u.end) return { text: "Not scheduled yet", tone: "bg-background-100 text-foreground-600 border-background-200" };
  if (u.start <= today && today <= u.end) return { text: "On now", tone: "bg-primary-600 text-white border-primary-600" };
  // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
  if (u.start > today) return { text: "Coming up", tone: "bg-sky-50 text-sky-800 border-sky-200" };
  return { text: "Awaiting result", tone: "bg-amber-50 text-amber-900 border-amber-200" };
}

export default function StudentUnits({ units }: { units: StudentUnit[] }) {
  const today = iso(new Date());
  const ordered = useMemo(() => [...units].sort((a, b) => a.order - b.order), [units]);
  const onNow = ordered.find((u) => u.state === "placed" && u.start && u.end && u.start <= today && today <= u.end);
  const [open, setOpen] = useState<Set<string>>(() => new Set(onNow ? [onNow.unitId] : []));
  // the units can arrive after the first render: the current unit opens once it is known
  const [opened, setOpened] = useState(onNow?.unitId ?? "");
  if (onNow && opened !== onNow.unitId) { setOpened(onNow.unitId); setOpen((o) => new Set(o).add(onNow.unitId)); }
  const [next, setNext] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
    void classesBetween(today, iso(addDays(new Date(), 60))).then((list) => { if (live) setNext(list.find((s) => s.status !== "cancelled") ?? null); }, () => { if (live) setNext(null); });
    return () => { live = false; };
  }, [today]);
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
  if (!ordered.length) return <p className="rounded-lg border border-background-200 bg-white p-4 text-sm text-foreground-600">Your units show here once you are enrolled.</p>;
  return (
    <div className="space-y-3" data-testid="my-units">
      {next ? <p className="flex flex-wrap items-center gap-x-1.5 rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-950" data-testid="my-next-class">
        <i className="ri-time-line text-primary-600" aria-hidden="true" />Next class: <b>{parse(next.date).toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "short" })}</b>
        <span>{clock(next.start)} – {clock(next.end)}</span>{next.unitCode ? <span>· {next.unitCode}</span> : null}{next.room ? <span>· {next.room}</span> : null}</p> : null}
      <ul className="divide-y divide-background-200 overflow-hidden rounded-lg border border-background-200 bg-white">
        {ordered.map((u) => {
          const s = status(u, today);
          const isOpen = open.has(u.unitId);
          const dates = range(u.start, u.end) ?? (u.nextStart ? `Next run from ${short(u.nextStart)}` : null);
          return <li key={u.unitId} data-testid="my-unit">
            <button type="button" onClick={() => toggle(u.unitId)} aria-expanded={isOpen} className="flex w-full items-start gap-3 px-3 py-3 text-left hover:bg-background-50 sm:px-4">
              <i className={`ri-arrow-${isOpen ? "down" : "right"}-s-line mt-0.5 text-lg text-foreground-500`} aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-foreground-950">{u.code}</span>
                <span className="block text-sm text-foreground-700">{u.name}</span>
                {dates ? <span className="mt-0.5 block text-xs tabular-nums text-foreground-500">{dates}</span> : null}
              </span>
              <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-semibold ${s.tone}`}>{s.text}</span>
            </button>
            {isOpen ? <UnitDays unit={u} today={today} /> : null}
          </li>;
        })}
      </ul>
    </div>
  );
}

/** One unit's classes, day by day, grouped by week. */
function UnitDays({ unit, today }: { unit: StudentUnit; today: string }) {
  const [days, setDays] = useState<Session[] | null>(null);
  const [error, setError] = useState("");
  const [earlier, setEarlier] = useState(false);
  useEffect(() => {
    if (!unit.start || !unit.end) return;
    let live = true;
    void classesBetween(unit.start, unit.end).then((list) => { if (live) setDays(list.filter((s) => s.unitCode === unit.code)); }, (e: Error) => { if (live) { setError(e.message); setDays([]); } });
    return () => { live = false; };
  }, [unit.start, unit.end, unit.code]);
  const weeks = useMemo(() => {
    const m = new Map<string, Session[]>();
    for (const s of days ?? []) { const k = monday(s.date); m.set(k, [...(m.get(k) ?? []), s]); }
    return [...m.entries()].map(([week, list], i) => ({ week, list, n: i + 1, done: list.every((x) => x.date < today) }));
  }, [days, today]);
  // weeks already over fold away, so the unit opens at this week
  const done = weeks.filter((w) => w.done).length;
  const shown = earlier || done === weeks.length ? weeks : weeks.filter((w) => !w.done);
  const box = "border-t border-background-100 bg-background-50 px-3 py-3 sm:px-4 sm:pl-11";
  // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
  if (!unit.start || !unit.end) return <p className={`${box} text-sm text-foreground-600`}>Your class days show here once the college places you in a class for this unit.</p>;
  // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
  if (days === null) return <p className={`${box} text-sm text-foreground-500`} role="status">Loading your class days…</p>;
  if (error) return <p className={`${box} text-sm text-red-700`} role="alert">{error}</p>;
  // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
  if (!days.length) return <p className={`${box} text-sm text-foreground-600`}>No class days are set for this unit yet{unit.batch ? ` (${unit.batch})` : ""}.</p>;
  // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
  return (
    <div className={box} data-testid="my-unit-days">
      {/* // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value. */}
      <p className="mb-2 text-xs text-foreground-500">{days.filter((s) => s.status !== "cancelled").length} class days{unit.batch ? ` · ${unit.batch}` : ""}</p>
      {/* // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value. */}
      {done && done < weeks.length ? <button type="button" onClick={() => setEarlier((v) => !v)} className="mb-2 text-xs font-semibold text-primary-700 underline" data-testid="my-unit-earlier">
        {earlier ? "Hide earlier weeks" : `Show ${done} earlier week${done === 1 ? "" : "s"}`}</button> : null}
      <div className="space-y-3">
        {shown.map(({ week, list, n }) => <section key={week} aria-label={`Week ${n}`}>
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-foreground-500">Week {n} · {short(week)}</p>
          <ul className="overflow-hidden rounded-md border border-background-200 bg-white">
            {list.map((s) => {
              // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
              const past = s.date < today; const now = s.date === today; const cancelled = s.status === "cancelled";
              return <li key={s.id} className={`flex flex-wrap items-center gap-x-3 gap-y-0.5 border-t border-background-100 px-3 py-2 text-sm first:border-t-0 ${now ? "bg-primary-50" : ""} ${past || cancelled ? "text-foreground-400" : "text-foreground-800"}`}>
                <span className={`w-28 font-semibold ${cancelled ? "line-through" : ""}`}>{dayDate(s.date)}{now ? <span className="ml-1 rounded-full bg-primary-600 px-1.5 text-[10px] text-white">Today</span> : null}</span>
                <span className="tabular-nums">{clock(s.start)} – {clock(s.end)}</span>
                {cancelled ? <span className="text-xs font-semibold text-red-700">Cancelled</span>
                  : <span className={`rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${KIND[s.type] ?? "bg-background-200 text-foreground-700"}`}>{s.type}</span>}
                <span className="w-full text-xs text-foreground-500 sm:w-auto">{[s.room ? `${s.room}${s.campus ? `, ${s.campus}` : ""}` : null, s.trainers || null].filter(Boolean).join(" · ")}</span>
              </li>;
            })}
          </ul>
        </section>)}
      </div>
    </div>
  );
}
