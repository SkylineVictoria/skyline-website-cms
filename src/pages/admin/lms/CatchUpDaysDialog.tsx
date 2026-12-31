// CATCH-UP-ONE-SCREEN (owner, 2026-12-07: "allow me to schedule day-wise hours, not a weekly schedule, and freedom to adjust the missing hours";
// "allow me to schedule all missing hours on one screen with freedom"): one popup with every unit the deferral missed. Each unit has its
// hours to catch up (the missed hours to begin with; the Admin can change them or leave a unit out), and the month calendar books its
// classes day by day (CatchUpDaysPlanner: pick a unit, click a day, set times, room and trainer). Nothing is filled in and no hour total is
// enforced; the database (catch_up_days_create) makes exactly these classes and refuses only a day before the student is back, a past
// day, a break or a clash.
// rule-policy: technical catch-up-one-screen 2026-12-07 owner (CATCH-UP-ONE-SCREEN): catch-up classes booked day by day by the Admin, hours to catch up set by the Admin; no configurable value.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { Modal } from "@/pages/admin/components/ui";
import CatchUpDaysPlanner, { type CatchUpDay, type WeekException } from "@/pages/admin/lms/CatchUpDaysPlanner";
import { toMin } from "@/pages/admin/lib/weekClasses";
import { institutionToday } from "@/lib/timeZone";

const hrs = (h: number) => `${Math.round(h * 10) / 10} h`;
const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const btn = "rounded-md border border-background-300 bg-white px-3 py-1.5 text-sm font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50";

export default function CatchUpDaysDialog({ enrolmentId, groupId, studentId, coe, units, onClose, onDone }: {
  enrolmentId: string; groupId: string; studentId: string; coe: boolean; units: { unitId: string; code: string; name: string }[];
  onClose: () => void; onDone: (msg: string) => void;
}) {
  // each unit's missed hours and the first day the student is back (catch_up_need)
  const [need, setNeed] = useState<Record<string, { hours: number; earliest: string }>>({});
  const [target, setTarget] = useState<Record<string, string>>({});
  const [left, setLeft] = useState<Set<string>>(() => new Set());
  const [days, setDays] = useState<CatchUpDay[]>([]);
  const [exceptions, setExceptions] = useState<WeekException[]>([]);
  const [over, setOver] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void Promise.all(units.map(async (u) => {
      const { data } = await supabase.rpc("catch_up_need", { p_enrolment: enrolmentId, p_unit: u.unitId });
      const d = (data ?? {}) as { hours?: number; earliest?: string };
      return [u.unitId, { hours: Number(d.hours ?? 0), earliest: d.earliest ?? "" }] as const;
    })).then((rows) => {
      if (!live) return;
      setNeed(Object.fromEntries(rows));
      setTarget(Object.fromEntries(rows.map(([id, n]) => [id, String(Math.round(n.hours * 10) / 10)])));
    });
    return () => { live = false; };
  }, [enrolmentId, units]);
  const loaded = units.every((u) => need[u.unitId]);
  // the student is back from this day (the latest of the units' earliest days)
  const minStart = useMemo(() => units.reduce((m, u) => (need[u.unitId]?.earliest && need[u.unitId].earliest > m ? need[u.unitId].earliest : m), ""), [units, need]);
  const chosen = units.filter((u) => !left.has(u.unitId));
  const plannerUnits = useMemo(() => chosen.map((u) => ({ unitId: u.unitId, code: u.code, name: u.name, missedHours: Math.max(0, Number(target[u.unitId] ?? 0) || 0) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuilt when the units left out or the hours change
    [left, target, units]);
  const booked = (unitId: string) => days.filter((d) => d.unitId === unitId).reduce((t, d) => t + (toMin(d.end) - toMin(d.start)) / 60, 0);
  const sent = days.filter((d) => !left.has(d.unitId));
  const problems = !sent.length ? ["Book at least one catch-up class: pick a unit, then click a day on the calendar."]
    : over.length ? [`${over.length} week${over.length === 1 ? " is" : "s are"} over the CoE weekly hours: allow an exception or move classes.`] : [];
  const save = async () => {
    if (problems.length) return;
    setBusy(true); setError("");
    // rule-policy: technical catch-up-one-screen 2026-12-07 owner (CATCH-UP-ONE-SCREEN): the Admin's classes sent as booked; the database checks the rest. No configurable value.
    const { data, error: e } = await supabase.rpc("catch_up_days_create", { p_group: groupId, p_enrolment: enrolmentId, p_days: sent, p_exceptions: exceptions });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as { name: string; start: string; end: string; classes: number; hours: number };
    onDone(`${r.name}: ${r.classes} classes, ${hrs(r.hours)}, ${fmt(r.start)} – ${fmt(r.end)}.`);
  };
  return <Modal open keepOpen title="Catch-up for the missed hours" width="max-w-6xl" onClose={onClose}
    footer={<><button type="button" className={btn} onClick={onClose}>Cancel</button>
      <button type="button" data-testid="catch-up-days-save" className={`${btn} border-primary-600 bg-primary-600 text-white hover:bg-primary-700`} disabled={busy || !loaded || problems.length > 0} onClick={() => void save()}>
        {busy ? "Making…" : "Make it and assign"}</button></>}>
    <div className="space-y-3 text-sm">
      {!loaded ? <p className="text-foreground-600">Loading the missed hours…</p> : <>
        {minStart ? <p className="rounded-md bg-sky-50 px-3 py-2 text-sky-900">The student is back on <b>{fmt(minStart)}</b>: catch-up classes can be booked from that day.</p> : null}
        {/* // rule-policy: technical catch-up-one-screen 2026-12-07 owner (CATCH-UP-ONE-SCREEN): hours to catch up set by the Admin; shown for planning only. No configurable value. */}
        <table className="w-full text-left text-sm">
          <thead className="text-[11px] uppercase text-foreground-500"><tr><th className="py-1 pr-2">Include</th><th className="py-1 pr-2">Unit</th><th className="py-1 pr-2">Missed</th><th className="py-1 pr-2">Hours to catch up</th><th className="py-1">Booked</th></tr></thead>
          <tbody>{units.map((u) => {
            const out = left.has(u.unitId); const goal = Number(target[u.unitId] ?? 0) || 0; const got = booked(u.unitId);
            return <tr key={u.unitId} className={`border-t border-background-100 ${out ? "opacity-50" : ""}`}>
              <td className="py-1.5 pr-2"><input type="checkbox" checked={!out} aria-label={`Include ${u.code}`}
                onChange={(e) => setLeft((s) => { const n = new Set(s); if (e.target.checked) n.delete(u.unitId); else n.add(u.unitId); return n; })} /></td>
              <td className="py-1.5 pr-2"><b>{u.code}</b> <span className="text-foreground-600">{u.name}</span></td>
              <td className="py-1.5 pr-2">{hrs(need[u.unitId]?.hours ?? 0)}</td>
              <td className="py-1.5 pr-2"><input type="number" min={0} step={0.5} disabled={out} value={target[u.unitId] ?? ""} aria-label={`Hours to catch up for ${u.code}`}
                onChange={(e) => setTarget((t) => ({ ...t, [u.unitId]: e.target.value }))} className="w-24 rounded-md border border-background-300 px-2 py-1 text-sm" /></td>
              <td className={`py-1.5 ${!out && goal > 0 && got >= goal ? "font-semibold text-green-700" : ""}`}>{hrs(got)}{!out && goal > 0 ? ` of ${hrs(goal)}` : ""}</td>
            </tr>;
          })}</tbody>
        </table>
        {chosen.length ? <CatchUpDaysPlanner key={chosen.map((u) => u.unitId).join(",")} enrolmentId={enrolmentId} studentId={studentId} coe={coe} units={plannerUnits}
          minStart={minStart || institutionToday()} days={days} onChange={setDays} disabled={busy}
          exceptions={exceptions} onExceptions={setExceptions} onOverCap={setOver} />
          : <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">Tick at least one unit to book its catch-up classes.</p>}
        {problems.length && sent.length ? <ul className="list-disc rounded-md bg-amber-50 py-1.5 pl-7 pr-2 text-xs text-amber-900">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
        <p className="text-xs text-foreground-500">Book any day and any hours you want; the hours to catch up are for your planning only. The database checks only that each class is on or after the return day, not in the past or a term break, and that the student, trainer and room are free.</p>
      </>}
      {error ? <p role="alert" className="rounded-md bg-red-50 p-2 text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}
