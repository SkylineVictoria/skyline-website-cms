import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { PortalError, PortalLoading } from "@/pages/agency/components/PortalUI";

// MY-WEEK-GRID (owner, 2026-12-04: "I can't see units and master table with weekly"; chose "My batch's weekly class grid"): the student's
// classes of one week in the admin's weekly layout (days across, Morning / Afternoon / Evening down), read-only, from my_class_schedule
// (the student's own units). Earlier and later weeks with the arrows.
// MY-WEEK-MASTER (owner, 2026-12-04: "mix it with the master calendar so the student sees his weekly calendar on one page"): above the
// grid, the units the student's CoE / VoE master calendar runs that week, with their batch and dates (portal_my_enrolment).
// rule-policy: technical my-week-grid 2026-12-04 owner (MY-WEEK-GRID): Morning before 12:00, Afternoon to 17:00, Evening from 17:00 place a box (as SESSION-WEEK-GRID); display only, no configurable value.
type Session = { id: string; date: string; start: string; end: string; type: string | null; status: string; batchName: string | null; unitCode: string | null; unitName: string | null; room: string | null; campus: string | null; trainers: string };
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const PERIODS = [{ label: "Morning", from: 0 }, { label: "Afternoon", from: 12 * 60 }, { label: "Evening", from: 17 * 60 }];
const KIND: Record<string, string> = { theory: "Theory", practical: "Practical", assessment: "Assessment" };
const TONE: Record<string, string> = { theory: "border-sky-300 bg-sky-50", practical: "border-emerald-300 bg-emerald-50", assessment: "border-amber-300 bg-amber-50" };
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const monday = (d: Date) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
const clock = (t: string) => { const m = toMin(t); const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };
const period = (t: string) => (toMin(t) >= PERIODS[2].from ? 2 : toMin(t) >= PERIODS[1].from ? 1 : 0);
const dayLabel = (d: Date) => d.toLocaleDateString("en-AU", { day: "numeric", month: "short" });
type CalUnit = { unitId: string; code: string; name: string; state: string; label: string; batchType: string | null; batch: string | null; start: string | null; end: string | null; nextStart: string | null; nextEnd: string | null };
const BATCH_TONE: Record<string, string> = { prerequisite: "border-violet-300 bg-violet-50 text-violet-900", regular: "border-primary-300 bg-primary-50 text-primary-900", catch_up: "border-sky-300 bg-sky-50 text-sky-900" };

export default function MyWeekGrid({ enrolmentId }: { enrolmentId: string }) {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [master, setMaster] = useState<{ calendar: string; units: CalUnit[] } | null>(null);
  useEffect(() => {
    let live = true;
    void supabase.rpc("portal_my_enrolment", { p_enrolment: enrolmentId }).then(({ data }) => {
      const cal = (data as { cal?: { calendar: string; units: CalUnit[] } } | null)?.cal;
      if (live && cal) setMaster({ calendar: cal.calendar, units: cal.units ?? [] });
    });
    return () => { live = false; };
  }, [enrolmentId]);
  const [error, setError] = useState("");
  const [week, setWeek] = useState(() => monday(new Date()));
  useEffect(() => {
    let live = true;
    const from = monday(new Date());
    void supabase.rpc("my_class_schedule", { p_from: iso(from), p_to: iso(addDays(from, 119)) }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); setSessions([]); return; }
      const list = (((data as { sessions?: Session[] } | null)?.sessions) ?? []).filter((s) => s.status !== "cancelled");
      setSessions(list);
      // open on this week, else the first week that has a class
      const thisWeek = iso(from), next = list.find((s) => s.date >= thisWeek);
      if (next && !list.some((s) => s.date >= thisWeek && s.date <= iso(addDays(from, 6)))) setWeek(monday(new Date(`${next.date}T00:00:00`)));
    });
    return () => { live = false; };
  }, []);
  const days = useMemo(() => DAYS.map((_, k) => addDays(week, k)), [week]);
  const inWeek = useMemo(() => (sessions ?? []).filter((s) => s.date >= iso(days[0]) && s.date <= iso(days[6])), [sessions, days]);
  const first = monday(new Date());
  // the units the master calendar runs this week: the student's own dates (placed), else the master calendar's next run
  const weekUnits = useMemo(() => (master?.units ?? []).filter((u) => u.state !== "finished").map((u) => ({ u, from: u.start ?? u.nextStart, to: u.end ?? u.nextEnd, placed: Boolean(u.start) }))
    .filter((x) => x.from && x.to && x.from <= iso(days[6]) && (x.to as string) >= iso(days[0])).sort((a, b) => (a.from as string).localeCompare(b.from as string)), [master, days]);
  const last = addDays(first, 119);
  const at = (d: Date, p: number) => inWeek.filter((s) => s.date === iso(d) && period(s.start) === p).sort((a, b) => a.start.localeCompare(b.start));
  const box = (s: Session) => <div key={s.id} data-testid="my-week-session" title={[s.unitCode && `${s.unitCode} ${s.unitName ?? ""}`, s.batchName, s.room, s.trainers].filter(Boolean).join("\n")}
    className={`rounded-md border px-1.5 py-1 text-[11px] leading-tight shadow-sm ${TONE[s.type ?? ""] ?? "border-background-300 bg-background-50"}`}>
    <span className="block font-semibold text-foreground-900">{clock(s.start)}–{clock(s.end)}</span>
    <span className="block truncate text-foreground-700">{s.unitCode ?? KIND[s.type ?? ""] ?? "Class"}</span>
    <span className="block truncate text-foreground-600">{s.room ?? "No room"}</span>
    <span className="block truncate text-foreground-600">{s.trainers || "No trainer"}</span>
  </div>;
  const empty = <div className="min-h-[3.25rem] rounded-md bg-background-100/60" />;
  return (
    <section className="rounded-card border border-background-200 bg-background-50 p-4 sm:p-5" data-testid="my-week-grid">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="font-heading text-sm font-semibold text-foreground-900">My week of classes</h2>
        <span className="text-xs text-foreground-600">{dayLabel(days[0])} – {dayLabel(days[6])} · {inWeek.length} class{inWeek.length === 1 ? "" : "es"}</span>
        <div className="ml-auto flex gap-1">
          <button type="button" aria-label="Previous week" disabled={week <= first} onClick={() => setWeek((w) => addDays(w, -7))} className="rounded-md border border-background-300 px-2 py-1 text-sm disabled:opacity-40"><i className="ri-arrow-left-s-line" aria-hidden="true" /></button>
          <button type="button" onClick={() => setWeek(monday(new Date()))} className="rounded-md border border-background-300 px-2 py-1 text-xs font-semibold">This week</button>
          <button type="button" aria-label="Next week" disabled={addDays(week, 7) > last} onClick={() => setWeek((w) => addDays(w, 7))} className="rounded-md border border-background-300 px-2 py-1 text-sm disabled:opacity-40"><i className="ri-arrow-right-s-line" aria-hidden="true" /></button>
        </div>
      </div>
      {master ? <div className="mb-3 rounded-lg border border-background-200 bg-white p-2.5" data-testid="my-week-master">
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-foreground-500">{master.calendar.toUpperCase()} master calendar · units this week</p>
        {weekUnits.length ? <div className="flex flex-wrap gap-1.5">{weekUnits.map(({ u, from, to, placed }) => <span key={u.unitId} title={u.name}
          className={`rounded-md border px-2 py-1 text-xs ${BATCH_TONE[u.batchType ?? ""] ?? "border-background-300 bg-background-50 text-foreground-800"}`}>
          <b>{u.code}</b> {u.name} <span className="opacity-75">· {u.batch ?? u.label} · {dayLabel(new Date(`${from}T00:00:00`))} – {dayLabel(new Date(`${to}T00:00:00`))}{placed ? "" : " (planned)"}</span></span>)}</div>
          : <p className="text-xs text-foreground-500">No unit in the master calendar this week (a break, or the course has not started).</p>}
      </div> : null}
      {error ? <PortalError message={error} /> : sessions === null ? <PortalLoading label="Loading your classes…" /> : <>
        {/* Phone: days down, the three parts of the day across. */}
        <div className="overflow-hidden rounded-lg border border-background-200 sm:hidden">
          <table className="w-full table-fixed text-sm"><thead className="bg-background-100 text-[11px] uppercase text-foreground-500"><tr>
            <th className="w-14 px-1 py-1.5" />{PERIODS.map((p) => <th key={p.label} className="px-1 py-1.5 text-left">{p.label}</th>)}</tr></thead>
            <tbody>{days.map((d, k) => <tr key={k} className="border-t border-background-200 align-top">
              <th className="px-1 py-1.5 text-left text-xs font-semibold text-foreground-800">{DAYS[k]}<span className="block font-normal text-foreground-500">{dayLabel(d)}</span></th>
              {PERIODS.map((p, pi) => <td key={p.label} className="px-0.5 py-1"><div className="flex flex-col gap-1">{at(d, pi).length ? at(d, pi).map(box) : empty}</div></td>)}
            </tr>)}</tbody></table>
        </div>
        {/* Wider screens: days across, Morning / Afternoon / Evening down (as the admin's weekly grid). */}
        <div className="hidden overflow-x-auto rounded-lg border border-background-200 sm:block">
          <table className="w-full min-w-[640px] table-fixed text-sm"><thead className="bg-background-100 text-[11px] uppercase text-foreground-500"><tr>
            <th className="w-20 px-2 py-1.5" />{days.map((d, k) => <th key={k} className="px-1 py-1.5 text-left">{DAYS[k]}<span className="block font-normal normal-case text-foreground-500">{dayLabel(d)}</span></th>)}</tr></thead>
            <tbody>{PERIODS.map((p, pi) => <tr key={p.label} className="border-t border-background-200 align-top">
              <th className="px-2 py-1.5 text-left text-xs font-semibold text-foreground-800">{p.label}</th>
              {days.map((d, k) => <td key={k} className="px-1 py-1"><div className="flex flex-col gap-1">{at(d, pi).length ? at(d, pi).map(box) : empty}</div></td>)}
            </tr>)}</tbody></table>
        </div>
        {!sessions.length ? <p className="mt-2 text-xs text-foreground-500">No classes in the next four months yet.</p> : null}
      </>}
    </section>
  );
}
