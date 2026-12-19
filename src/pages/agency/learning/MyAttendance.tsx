import { useEffect, useState } from "react";
import { useDataVersion } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import { attendanceRate, type AttendanceCounts } from "@/pages/admin/lms/attendanceRate";

type Mark = "present" | "late" | "absent" | "excused";
type ClassDay = { date: string; start: string; end: string; room: string | null; mark: Mark | null; when: "past" | "today" | "future" };
type UnitRow = { id: string; type: string; unitCode: string; unitName: string; start: string; end: string; counted: number; attended: number; classes: ClassDay[]; state: "done" | "now" | "upcoming" };
type Data = { threshold: number; counts: AttendanceCounts; next: { date: string; start: string; end: string; room: string | null; unitCode: string; unitName: string } | null; units: UnitRow[] };

const DOT: Record<Mark, string> = { present: "bg-green-600", late: "bg-amber-500", absent: "bg-red-600", excused: "bg-foreground-400" };
const PILL: Record<Mark, string> = { present: "bg-green-100 text-green-800", late: "bg-amber-100 text-amber-800", absent: "bg-red-100 text-red-700", excused: "bg-background-200 text-foreground-700" };
const TYPE: Record<string, string> = { prerequisite: "PreReq", regular: "Regular", catch_up: "Catch-up" };
const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
const pct = (u: UnitRow) => (u.counted ? Math.round((u.attended / u.counted) * 100) : null);

/** Student portal › My learning › My attendance (ATTENDANCE-VIEWS, owner 2026-12-02): overall rate, next class, each unit (PreReq first) class by class. */
export default function MyAttendance() {
  const [data, setData] = useState<Data | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const dataVersion = useDataVersion();
  useEffect(() => {
    // rule-policy: technical attendance-views 2026-12-02 owner (ATTENDANCE-VIEWS): the student's own attendance from final registers, read from student_my_attendance.
    void supabase.rpc("student_my_attendance").then(({ data: d, error }) => { if (!error && d) { const x = d as Data; setData(x); setOpen((old) => old && x.units.some((u) => u.id === old) ? old : x.units.find((u) => u.state === "now")?.id ?? null); } });
  }, [dataVersion]);
  if (!data || !data.units.length) return null;
  const rate = attendanceRate(data.counts);
  const ok = rate === null || rate >= data.threshold;
  const attended = data.counts.present + data.counts.late;
  return (
    <section className="mt-6 rounded-card border border-background-200 bg-background-50 p-4" data-testid="my-attendance">
      <h2 className="font-heading text-base font-semibold text-foreground-950">My attendance</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="flex items-center gap-4 rounded-xl bg-white p-4 ring-1 ring-background-200">
          <div className="grid h-20 w-20 shrink-0 place-items-center rounded-full" style={{ background: `conic-gradient(${ok ? "#15803d" : "#b91c1c"} 0 ${rate ?? 0}%, #e5e7eb 0)` }}>
            <div className="grid h-[62px] w-[62px] place-items-center rounded-full bg-white text-lg font-extrabold text-foreground-950">{rate === null ? "–" : `${rate}%`}</div></div>
          <div className="text-sm"><p className={`font-bold ${ok ? "text-green-800" : "text-red-700"}`}>{rate === null ? "No classes marked yet" : ok ? "On track" : "Below the minimum"}</p>
            <p className="text-foreground-600">{attended} of {data.counts.classes - data.counts.excused} classes attended</p>
            <p className="text-xs text-foreground-500">Required: at least {data.threshold}%</p></div>
        </div>
        {data.next ? <div className="rounded-xl bg-amber-50 p-4 text-sm ring-1 ring-amber-200"><p className="font-bold text-foreground-950">Next class</p>
          <p className="text-foreground-800">{fmt(data.next.date)}, {data.next.start} – {data.next.end}</p>
          <p className="text-foreground-600">{data.next.unitCode} {data.next.unitName}{data.next.room ? ` · Room ${data.next.room}` : ""}</p></div> : null}
      </div>
      <ul className="mt-3 space-y-2">{data.units.map((u) => {
        const p = pct(u); const isOpen = open === u.id;
        return <li key={u.id} className={`rounded-xl bg-white ring-1 ${u.state === "now" ? "ring-primary-300" : "ring-background-200"}`}>
          <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : u.id)} className="flex w-full items-start justify-between gap-3 p-3 text-left">
            <span className="min-w-0"><span className="block truncate font-semibold text-foreground-950">{u.unitCode} {u.unitName}</span>
              <span className="block text-xs text-foreground-500">{TYPE[u.type] ?? u.type} · {fmt(u.start)} – {fmt(u.end)}</span>
              {u.classes.length ? <span className="mt-1.5 flex flex-wrap gap-1" aria-hidden="true">{u.classes.map((c) => <span key={c.date} className={`h-3 w-3 rounded-full ${c.mark ? DOT[c.mark] : "border-2 border-background-300"}`} />)}</span> : null}</span>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${u.state === "upcoming" ? "bg-background-200 text-foreground-600" : p === null ? "bg-background-100 text-foreground-600" : p >= data.threshold ? "bg-green-100 text-green-800" : "bg-red-100 text-red-700"}`}>
              {u.state === "upcoming" ? `Starts ${fmt(u.start)}` : p === null ? "Not marked yet" : `${p}%`}</span>
          </button>
          {isOpen ? <ul className="border-t border-background-100 px-3 pb-2">{!u.classes.length ? <li className="py-2 text-sm text-foreground-500">No classes in the timetable yet.</li> : u.classes.map((c) =>
            <li key={c.date} className="flex items-center justify-between gap-2 border-b border-background-100 py-2 text-sm last:border-0">
              {/* // rule-policy: technical phone-app 2026-12-19 owner (PHONE-APP): fits a phone screen; layout only, no configurable value. */}
              <span><span className="font-semibold text-foreground-900">{fmt(c.date)}</span> <span className="text-xs text-foreground-500">{c.start} – {c.end}{c.room ? ` · Room ${c.room}` : ""}</span></span>
              <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold capitalize ${c.mark ? PILL[c.mark] : "bg-background-100 text-foreground-500"}`}>{c.mark ?? (c.when === "future" ? "Coming up" : "Not marked yet")}</span>
            </li>)}</ul> : null}
        </li>;
      })}</ul>
      <p className="mt-2 text-xs text-foreground-500">Present and late count as attended; excused classes are left out.</p>
    </section>
  );
}
