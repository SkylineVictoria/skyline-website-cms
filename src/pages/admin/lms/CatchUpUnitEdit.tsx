// CATCH-UP-EDIT (owner, 2026-12-02: "edit dates not allowed in catch-up batches also"; chose "Allow editing"): a catch-up unit's start / end
// dates and its weekly classes (day, times, kind, room, trainer). catch_up_unit_edit lays the classes out again from tomorrow; classes already
// held, hand-changed ones and any with attendance stay. Only free rooms and trainers are offered (its own classes do not count as busy).
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import WeekClassesTable from "@/pages/admin/lms/WeekClassesEditor";
import { useWeekAvailability, weekProblems, type Reserved, type WeekRow } from "@/pages/admin/lib/weekClasses";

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
  // its own classes are not busy while they are changed
  const own = useMemo<Reserved[]>(() => (data?.week ?? []).map((w) => ({ weekday: w.weekday, start: w.start, end: w.end, roomId: w.roomId ?? "", trainerId: w.trainerId ?? "" })), [data]);
  const av = useWeekAvailability(week, start, end, [], own);
  const problems = [
    ...(!start || !end || end < start ? ["Choose the start date and an end date on or after it."] : []),
    ...(data?.firstHeld && start > data.firstHeld.slice(0, 10) ? [`Classes were already held from ${fmt(data.firstHeld)}: the start can't be after that.`] : []),
    ...(!week.length ? ["Add at least one class in the week."] : weekProblems(week, av)),
  ];
  const save = async () => {
    setBusy(true); setError("");
    const p_week = week.map((w) => ({ weekday: w.weekday, start: w.start, end: w.end, type: w.type, roomId: w.roomId || null, trainerId: w.trainerId || null }));
    const { data: r, error: e } = await supabase.rpc("catch_up_unit_edit", { p_unit_batch: unitBatchId, p_start: start, p_end: end, p_week });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const x = r as { made: number; removed: number; classes: number; from: string };
    onDone(`${data?.code ?? "Unit"}: ${fmt(start)} – ${fmt(end)}, ${x.classes} class${x.classes === 1 ? "" : "es"} (${x.made} laid out from ${fmt(x.from)}; earlier classes stay).`);
  };
  if (!data) return <p className="text-sm text-foreground-500">{error || "Loading…"}</p>;
  return <div className="w-full space-y-3 rounded-lg border border-primary-200 bg-background-50 p-3" data-testid="catch-up-unit-edit">
    <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">Classes from tomorrow are laid out again from these dates and this week. Classes already held, hand-changed ones and attendance stay.{data.students ? ` ${data.students} student${data.students === 1 ? " is" : "s are"} in this unit: their dates follow.` : ""}</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-xs font-medium text-foreground-700">Start date<input type="date" className={`${input} mt-1`} value={start} max={data.firstHeld?.slice(0, 10) ?? undefined}
        min={data.firstHeld ? undefined : data.today.slice(0, 10)} onChange={(e) => setStart(e.target.value)} /></label>
      <label className="text-xs font-medium text-foreground-700">End date<input type="date" className={`${input} mt-1`} value={end} min={start || data.today.slice(0, 10)} onChange={(e) => setEnd(e.target.value)} /></label>
    </div>
    <WeekClassesTable week={week} onChange={setWeek} av={av} disabled={busy} />
    {problems.length ? <ul className="list-disc rounded-lg border border-amber-200 bg-amber-50 py-2 pl-8 pr-3 text-xs text-amber-900">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
    <div className="flex justify-end gap-2">
      <button type="button" disabled={busy} onClick={onCancel} className="rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold hover:bg-background-100 disabled:opacity-50">Cancel</button>
      <button type="button" disabled={busy || problems.length > 0} onClick={() => void save()} className="rounded-md bg-primary-500 px-3 py-1.5 text-sm font-semibold text-background-50 disabled:opacity-50">{busy ? "Saving…" : "Save dates and classes"}</button>
    </div>
  </div>;
}
