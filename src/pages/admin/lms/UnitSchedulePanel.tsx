// UNIT-SCHEDULE (owner 2026-12-08: "once the master calendar is created show the full calendar for all unit schedule to the user and allow to
// change it in case he wants"): every created calendar (CoE, VoE, and the PreReq ones when the course has them) with each unit's dates in
// order, read from the saved calendars; Change opens that calendar's own editor.
// rule-policy: technical unit-schedule 2026-12-08 owner (UNIT-SCHEDULE): display of saved calendar dates; no configurable value.
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { shortDate } from "@/pages/admin/lib/rto";
import type { MasterCalendar } from "@/pages/admin/lib/masterWeek";

interface Line { cycle: number; code: string; name: string; startDate: string; endDate: string }
const NAMES: Record<MasterCalendar, string> = { coe: "Master CoE", voe: "Master VoE", coe_prereq: "CoE PreReq", voe_prereq: "VoE PreReq" };
const weeks = (a: string, b: string) => Math.round(((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000 + 1) / 7 * 10) / 10;

async function loadAll(courseId: string): Promise<Partial<Record<MasterCalendar, Line[]>>> {
  const [m, v, p] = await Promise.all([
    supabase.rpc("rto_master_timetable", { p_action: "get", p_data: { courseId } }),
    supabase.rpc("rto_voe_calendar", { p_action: "get", p_data: { courseId } }),
    supabase.rpc("prereq_calendar", { p_action: "get", p_data: { courseId } }),
  ]);
  const master = (m.data ?? { rows: [] }) as { rows: { unitId: string; code: string; name: string; startDate: string | null; endDate: string | null }[] };
  const byId = new Map(master.rows.map((r) => [r.unitId, r]));
  const out: Partial<Record<MasterCalendar, Line[]>> = {};
  out.coe = master.rows.filter((r) => r.startDate && r.endDate).map((r) => ({ cycle: 1, code: r.code, name: r.name, startDate: r.startDate as string, endDate: r.endDate as string }));
  const voe = (v.error ? null : v.data) as { rows?: { unitId: string; cycle?: number; startDate: string; endDate: string }[] } | null;
  out.voe = (voe?.rows ?? []).map((r) => ({ cycle: r.cycle ?? 1, code: byId.get(r.unitId)?.code ?? r.unitId, name: byId.get(r.unitId)?.name ?? "", startDate: r.startDate, endDate: r.endDate }));
  const pre = (p.error ? null : p.data) as Record<string, { rows?: { cycle: number; code: string; name: string; startDate: string; endDate: string }[] } | undefined> | null;
  out.coe_prereq = (pre?.coe?.rows ?? []).map((r) => ({ cycle: r.cycle, code: r.code, name: r.name, startDate: r.startDate, endDate: r.endDate }));
  out.voe_prereq = (pre?.voe?.rows ?? []).map((r) => ({ cycle: r.cycle, code: r.code, name: r.name, startDate: r.startDate, endDate: r.endDate }));
  for (const k of Object.keys(out) as MasterCalendar[]) out[k] = (out[k] ?? []).sort((a, b) => a.startDate.localeCompare(b.startDate));
  return out;
}

export default function UnitSchedulePanel({ courseId, reloadKey, onChange, disabled }: { courseId: string; reloadKey: string; onChange: (cal: MasterCalendar) => void; disabled?: boolean }) {
  const [data, setData] = useState<Partial<Record<MasterCalendar, Line[]>> | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<MasterCalendar>("coe");
  const [cycle, setCycle] = useState(1);
  useEffect(() => {
    let live = true;
    setData(null); setError("");
    void loadAll(courseId).then((d) => { if (live) setData(d); }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [courseId, reloadKey]);
  useEffect(() => { setCycle(1); }, [tab]);
  if (error) return <p role="alert" className="text-sm text-red-700">The unit schedule could not be read: {error}</p>;
  if (!data) return <p className="text-sm text-foreground-500" role="status">Reading the unit schedule…</p>;
  const cals = (Object.keys(NAMES) as MasterCalendar[]).filter((c) => (data[c] ?? []).length);
  if (!cals.length) return null;
  const cur = cals.includes(tab) ? tab : cals[0];
  const all = data[cur] ?? [];
  const cycles = [...new Set(all.map((l) => l.cycle))].sort((a, b) => a - b);
  const lines = all.filter((l) => l.cycle === cycle);
  return <section className="rounded-xl border border-background-200 bg-white" data-testid="unit-schedule">
    <header className="flex flex-wrap items-center gap-2 border-b border-background-200 px-3 py-2.5">
      <h3 className="text-sm font-semibold text-foreground-900"><i className="ri-calendar-2-line mr-1" aria-hidden="true" />Unit schedule</h3>
      <span className="text-xs text-foreground-500">Every unit&rsquo;s dates in each calendar. Change one if you want; nothing else moves until you save there.</span>
    </header>
    <div className="flex flex-wrap items-center gap-1.5 px-3 pt-2.5" role="tablist">
      {cals.map((c) => <button key={c} type="button" role="tab" aria-selected={c === cur} onClick={() => setTab(c)}
        className={"rounded-full px-3 py-1 text-xs font-semibold " + (c === cur ? "bg-primary-600 text-white" : "bg-background-100 text-foreground-700 hover:bg-background-200")}>{NAMES[c]}</button>)}
      {cycles.length > 1 ? <label className="ml-auto text-xs text-foreground-600">Cycle <select className="ml-1 rounded-md border border-background-300 bg-white px-1.5 py-0.5 text-xs" value={cycle} onChange={(e) => setCycle(Number(e.target.value))}>
        {cycles.map((n) => <option key={n} value={n}>{n} of {cycles.length}</option>)}</select></label> : null}
    </div>
    <div className="max-h-72 overflow-auto px-3 py-2">
      <table className="w-full text-left text-sm"><thead className="sticky top-0 bg-white text-[11px] uppercase text-foreground-500"><tr>
        <th className="py-1.5 pr-2">#</th><th className="py-1.5 pr-2">Unit</th><th className="py-1.5 pr-2">Starts</th><th className="py-1.5 pr-2">Ends</th><th className="py-1.5 text-right">Weeks</th></tr></thead>
        <tbody>{lines.map((l, i) => <tr key={`${l.code}-${i}`} className="border-t border-background-100">
          <td className="py-1.5 pr-2 text-foreground-500">{i + 1}</td>
          <td className="py-1.5 pr-2"><b className="font-semibold">{l.code}</b>{l.name ? <span className="block text-xs text-foreground-500">{l.name}</span> : null}</td>
          <td className="py-1.5 pr-2 whitespace-nowrap">{shortDate(l.startDate)}</td><td className="py-1.5 pr-2 whitespace-nowrap">{shortDate(l.endDate)}</td>
          <td className="py-1.5 text-right">{weeks(l.startDate, l.endDate)}</td></tr>)}</tbody></table>
    </div>
    <footer className="flex flex-wrap items-center gap-2 border-t border-background-200 px-3 py-2">
      <span className="text-xs text-foreground-500">{lines.length} unit{lines.length === 1 ? "" : "s"}{lines.length ? ` · ${shortDate(lines[0].startDate)} – ${shortDate(lines[lines.length - 1].endDate)}` : ""}</span>
      <button type="button" disabled={disabled} onClick={() => onChange(cur)} data-testid={`unit-schedule-change-${cur}`}
        className="ml-auto inline-flex items-center gap-1 rounded-md border border-primary-300 bg-primary-50 px-2.5 py-1 text-xs font-semibold text-primary-800 hover:bg-primary-100 disabled:opacity-50"><i className="ri-pencil-line" aria-hidden="true" />Change the {NAMES[cur]} calendar</button>
    </footer>
  </section>;
}
