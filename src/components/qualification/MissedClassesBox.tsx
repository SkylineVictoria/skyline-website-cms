/* eslint-disable react-refresh/only-export-components -- the box and the hook that reads its data, one file (DEFERRAL-VIEW-SPEED) */
// DEFERRAL-VIEW-SPEED (owner, 2026-12-04: "after selecting Back on, the small window the admin sees, how many days with units, should come
// for the student too"): the days away and the classes / hours each unit would miss between "from" and "Back on". Admins read
// qualification_status_missed; the student reads their own through portal_deferral_missed. Shown only; the database checks the request.
// rule-policy: technical deferral-view-speed 2026-12-04 owner (DEFERRAL-VIEW-SPEED): the classes a break would miss, shown only; no configurable value.
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { formatQualificationDate } from "@/lib/qualification";

export interface MissedClasses {
  units: { unitId: string; code: string; name: string; classes: number; hours: number; from: string; to: string; unitHours: number | null }[];
  classes: number; hours: number;
}

const round = (n: number) => Math.round(Number(n) * 10) / 10;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** The classes a deferral from `from` to `to` (Back on) would miss; null while not both dates are known or the read is not allowed. */
export function useDeferralMissed(enrolmentId: string, from: string, to: string, mode: "admin" | "student", enabled = true) {
  const [missed, setMissed] = useState<MissedClasses | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    setMissed(null);
    if (!enabled || !from || !to || to <= from) { setLoading(false); return; }
    let live = true;
    setLoading(true);
    const t = window.setTimeout(async () => {
      const { data, error } = mode === "student"
        ? await supabase.rpc("portal_deferral_missed", { p_enrolment: enrolmentId, p_effective: from, p_resume: to })
        : await supabase.rpc("qualification_status_missed", { p_enrolment: enrolmentId, p_status: "deferred", p_effective: from, p_resume: to });
      if (!live) return;
      setLoading(false);
      setMissed(error ? null : (data as MissedClasses));
    }, 250);
    return () => { live = false; window.clearTimeout(t); };
  }, [enrolmentId, from, to, mode, enabled]);
  return { missed, loading };
}

/** The amber box: days away, then each unit with its classes and hours missed. */
export default function MissedClassesBox({ from, to, missed, loading, student = false }: { from: string; to: string; missed: MissedClasses | null; loading?: boolean; student?: boolean }) {
  if (!from || !to || to <= from) return null;
  const days = daysBetween(from, to);
  const hours = Number(missed?.hours ?? 0);
  return <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950" data-testid="deferral-missed">
    <p className="text-sm font-semibold">{days} day{days === 1 ? "" : "s"} away · {formatQualificationDate(from)} to {formatQualificationDate(to)}</p>
    {loading && !missed ? <p className="mt-1">Working out the classes…</p>
      : !missed ? null
      : hours > 0 ? <>
        <p className="mt-1">{student ? "You would miss" : "The student would miss"} {missed.classes} class{missed.classes === 1 ? "" : "es"} · {round(hours)} h in {missed.units.length} unit{missed.units.length === 1 ? "" : "s"}{student ? "; they are planned for catch-up when you come back." : "."}</p>
        <table className="mt-2 w-full text-left"><thead className="text-[10px] uppercase text-amber-900/70"><tr><th className="py-1 pr-2">Unit</th><th className="py-1 pr-2">Classes</th><th className="py-1 pr-2">Hours missed</th><th className="py-1">Dates</th></tr></thead>
          <tbody>{missed.units.map((u) => <tr key={u.unitId} className="border-t border-amber-200 align-top">
            <td className="py-1 pr-2"><b>{u.code}</b> {u.name}</td><td className="py-1 pr-2">{u.classes}</td>
            <td className="py-1 pr-2 font-semibold">{round(u.hours)} h{u.unitHours ? <span className="font-normal"> of {u.unitHours} h</span> : null}</td>
            <td className="py-1">{formatQualificationDate(u.from)} – {formatQualificationDate(u.to)}</td></tr>)}</tbody></table>
      </> : <p className="mt-1">No class of {student ? "your" : "the student's"} units falls in these dates.</p>}
  </div>;
}
