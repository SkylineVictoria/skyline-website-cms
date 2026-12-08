// CATCH-UP-EDIT (owner, 2026-12-02: "edit dates not allowed in catch-up batches also"; chose "Allow editing"): a catch-up unit's start / end
// dates and its weekly classes (day, times, kind, room, trainer). catch_up_unit_edit lays the classes out again from tomorrow; classes already
// held, hand-changed ones and any with attendance stay. Only free rooms and trainers are offered (its own classes do not count as busy).
import LoadingState from "@/components/ui/LoadingState";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { BreakDateField } from "@/pages/admin/components/rto/BreakDatePicker";
import { useClosedDays } from "@/pages/admin/lib/closedDays";
import WeekClassesTable from "@/pages/admin/lms/WeekClassesEditor";
import { autoWeek, useWeekAvailability, weekHours, weekProblems, type Reserved, type WeekRow } from "@/pages/admin/lib/weekClasses";

interface UnitWeek { code: string; start: string; end: string; firstHeld: string | null; today: string; students: number;
  week: { weekday: number; start: string; end: string; type: WeekRow["type"]; roomId: string | null; trainerId: string | null }[] }

const input = "w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm";
const fmt = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });

export default function CatchUpUnitEdit({ unitBatchId, onDone, onCancel }: { unitBatchId: string; onDone: (message: string) => void; onCancel: () => void }) {
  const [data, setData] = useState<UnitWeek | null>(null);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [week, setWeek] = useState<WeekRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void supabase.rpc("catch_up_unit_get", { p_unit_batch: unitBatchId }).then(({ data: d, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); return; }
      const u = d as UnitWeek;
      setData(u); setStart(u.start.slice(0, 10)); setEnd(u.end.slice(0, 10));
      setWeek(u.week.map((w) => ({ weekday: w.weekday, start: w.start, end: w.end, type: w.type, roomId: w.roomId ?? "", trainerId: w.trainerId ?? "" })));
    });
    return () => { live = false; };
  }, [unitBatchId]);
  // CATCH-UP-END-FROM-HOURS (owner, 2026-12-03: "catch-up batches can't have an open calendar: they are need based"): the admin picks the
  // start and the weekly sessions; the end date follows from the hours to teach (the hours the student missed, else the whole unit).
  const [plan, setPlan] = useState<{ hours: number | null; held: number; left: number; end: string | null } | null>(null);
  useEffect(() => {
    if (!start || !week.length) { setPlan(null); return; }
    let live = true;
    const t = window.setTimeout(() => {
      // rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): the end date follows from the hours to teach (catch_up_unit_plan; the database refuses another); the suggested week comes from free rooms and trainers. No configurable value.
      void supabase.rpc("catch_up_unit_plan", { p_unit_batch: unitBatchId, p_start: start,
        p_week: week.map((w) => ({ weekday: w.weekday, start: w.start, end: w.end, type: w.type, roomId: w.roomId || null, trainerId: w.trainerId || null })) })
        // rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught; the database refuses another end. No configurable value.
        .then(({ data: d }) => { if (!live) return; const x = d as { hours: number | null; held: number; left: number; end: string | null } | null; setPlan(x); setEnd(x?.end?.slice(0, 10) ?? ""); });
    }, 300);
    return () => { live = false; window.clearTimeout(t); };
  }, [unitBatchId, start, week]);
  // rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): the end date follows from the hours to teach (catch_up_unit_plan; the database refuses another); the suggested week comes from free rooms and trainers. No configurable value.
  const [perWeek, setPerWeek] = useState(8);
  // its own classes are not busy while they are changed
  const own = useMemo<Reserved[]>(() => (data?.week ?? []).map((w) => ({ weekday: w.weekday, start: w.start, end: w.end, roomId: w.roomId ?? "", trainerId: w.trainerId ?? "" })), [data]);
  // rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): the end date follows from the hours to teach (catch_up_unit_plan; the database refuses another); the suggested week comes from free rooms and trainers. No configurable value.
  const avUntil = (() => { if (end) return end; if (!start) return ""; const d = new Date(`${start}T00:00:00`); d.setDate(d.getDate() + 84); return d.toISOString().slice(0, 10); })();
  const av = useWeekAvailability(week, start, avUntil, [], own);
  const problems = [
    // rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): the end date follows from the hours to teach (catch_up_unit_plan; the database refuses another); the suggested week comes from free rooms and trainers. No configurable value.
    ...(!start ? ["Choose the start date."] : week.length && plan && !plan.end ? [`These sessions don't teach the ${Math.round((plan.left ?? 0) * 10) / 10} hours left within a year: add sessions.`] : []),
    ...(data?.firstHeld && start > data.firstHeld.slice(0, 10) ? [`Classes were already held from ${fmt(data.firstHeld)}: the start can't be after that.`] : []),
    ...(!week.length ? ["Add at least one class in the week."] : weekProblems(week, av)),
  ];
  const save = async () => {
    setBusy(true); setError("");
    const p_week = week.map((w) => ({ weekday: w.weekday, start: w.start, end: w.end, type: w.type, roomId: w.roomId || null, trainerId: w.trainerId || null }));
    const { data: r, error: e } = await supabase.rpc("catch_up_unit_edit", { p_unit_batch: unitBatchId, p_start: start, p_end: null, p_week });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const x = r as { made: number; removed: number; classes: number; from: string; end: string };
    onDone(`${data?.code ?? "Unit"}: ${fmt(start)} – ${fmt(x.end)}, ${x.classes} class${x.classes === 1 ? "" : "es"} (${x.made} laid out from ${fmt(x.from)}; earlier classes stay).`);
  };
  const closed = useClosedDays(data?.today?.slice(0, 10) ?? "", 365);
  if (!data) return error ? <p role="alert" className="text-sm text-red-700">{error}</p> : <LoadingState variant="panel" label="Loading the unit" />;
  // CATCH-UP-CLEAN-VIEW (owner, 2026-12-03: "fix the catch-up batch also"): numbered steps (dates, weekly sessions), the hours in one line,
  // what still blocks the save under it, and one short line on what stays.
  // rule-policy: technical catch-up-clean-view 2026-12-03 owner (CATCH-UP-CLEAN-VIEW): layout and wording only; no configurable value.
  const step = (n: number, label: string, done: boolean, extra?: React.ReactNode) => <div className="mb-2 flex flex-wrap items-center gap-2">
    <span className={`grid h-5 w-5 place-items-center rounded-full text-[11px] font-semibold ${done ? "bg-green-600 text-white" : "bg-background-200 text-foreground-700"}`}>{done ? "✓" : n}</span>
    <span className="text-xs font-semibold uppercase tracking-wide text-foreground-600">{label}</span>{extra}</div>;
  const hoursWeek = weekHours(week);
  return <div className="w-full space-y-4" data-testid="catch-up-unit-edit">
    <section>{step(1, "Dates", !!start && !!end)}
      <div className="grid gap-3 sm:grid-cols-2">
        {/* // rule-policy: technical closed-days 2026-12-03 owner (CLOSED-DAYS): only teaching days can be picked (no holiday, no term break, not past); no configurable value. */}
        <div className="text-xs font-medium text-foreground-700">Start date<div className="mt-1"><BreakDateField label="Start date" value={start} onChange={setStart} breaks={closed}
          breakNote="no class that day" today={data.firstHeld ? undefined : data.today.slice(0, 10)} max={data.firstHeld?.slice(0, 10) ?? undefined} lateNote="after the first class already held" /></div></div>
        {/* // rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): the end date follows from the hours to teach (catch_up_unit_plan; the database refuses another); the suggested week comes from free rooms and trainers. No configurable value. */}
        <div className="text-xs font-medium text-foreground-700">End date <span className="font-normal text-foreground-500">· worked out from the hours</span>
          <p className="mt-1 rounded-lg border border-background-200 bg-background-100 px-3 py-2 text-sm font-semibold text-foreground-900" data-testid="catch-up-end">{end ? fmt(end) : "—"}</p></div>
      </div>
      {/* // rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): the end date follows from the hours to teach (catch_up_unit_plan; the database refuses another); the suggested week comes from free rooms and trainers. No configurable value. */}
      {plan ? <div className="mt-2 grid grid-cols-2 gap-1.5 text-center sm:grid-cols-4" data-testid="catch-up-hours">
        {([["To make up", plan.hours ?? "—"], ["Already held", plan.held], ["Left", plan.left], ["A week", hoursWeek]] as const).map(([k, v]) =>
          <div key={k} className="rounded-md bg-background-100 px-2 py-1.5"><p className="text-sm font-semibold text-foreground-950">{v} h</p><p className="text-[11px] text-foreground-500">{k}</p></div>)}
      </div> : null}
    </section>
    <section>{step(2, "Weekly sessions", week.length > 0 && weekProblems(week, av).length === 0,
      /* // rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): the end date follows from the hours to teach (catch_up_unit_plan; the database refuses another); the suggested week comes from free rooms and trainers. No configurable value. */
      <span className="ml-auto inline-flex items-center gap-1.5 text-xs">
        <label className="inline-flex items-center gap-1 text-foreground-700"><input type="number" min={1} max={40} value={perWeek} aria-label="Hours a week" onChange={(e) => setPerWeek(Math.max(1, Math.min(40, Number(e.target.value) || 1)))} className="w-12 rounded border border-background-300 bg-white px-1 py-0.5 text-center" />h a week</label>
        <button type="button" disabled={busy || !av.loaded} title="Picks free rooms and trainers from Bookings; change anything after" onClick={() => { const w = autoWeek(av, perWeek); if (w.length) { setWeek(w); setError(""); } else setError("No free room and trainer were found for those hours: try fewer hours a week."); }}
          className="inline-flex items-center gap-1 rounded-md border border-primary-300 bg-primary-50 px-2.5 py-1 font-semibold text-primary-800 hover:bg-primary-100 disabled:opacity-50"><i className="ri-magic-line" aria-hidden="true" />{av.loaded ? "Suggest sessions" : "Reading Bookings…"}</button>
      </span>)}
      <WeekClassesTable week={week} onChange={setWeek} av={av} disabled={busy} fitKey={start} course={{ unitBatchId }} />
    </section>
    {problems.length ? <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"><p className="font-semibold">Before saving</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul></div> : null}
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-background-200 pt-3">
      <p className="mr-auto text-[11px] text-foreground-500">Laid out again from tomorrow; held classes, hand-changed ones and attendance stay.{data.students ? ` ${data.students} student${data.students === 1 ? "'s" : "s'"} dates follow.` : ""}</p>
      <button type="button" disabled={busy} onClick={onCancel} className="rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold hover:bg-background-100 disabled:opacity-50">Cancel</button>
      <button type="button" disabled={busy || problems.length > 0} onClick={() => void save()} className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : "Save dates and classes"}</button>
    </div>
  </div>;
}
