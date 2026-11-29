import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { Column, CourseColumn, FourColumn, Pick } from "./FourColumn";
import { btn, btnPrimary, fmtDate, fmtTime, inputClass, useCoursesAndRole } from "./fourColumnKit";

interface UnitRow { unitId: string; code: string; name: string; status: string; outcome: string | null; attempts: number; batchStart: string | null; batchEnd: string | null; batchType: string | null }
interface Exc { id: string; unitId: string | null; kind: string; detail: { unit?: string; earliest?: string } | null }
interface Brk { id: string; status: string; start: string; end: string; returned: string | null; review: string | null }
interface Enrolment {
  enrolmentId: string; studentName: string; studentNumber: string | null; status: string; type: string; plannedStart: string | null; expectedEnd: string | null; originalEnd: string | null;
  units: UnitRow[]; exceptions: Exc[]; breaks: Brk[];
}
interface CalRow { id: string; date: string; start: string; end: string; unit: string; batchType: string; status: string }
const STATUS: Record<string, { label: string; cls: string }> = {
  completed: { label: "Completed", cls: "bg-green-100 text-green-800" }, recognised: { label: "Recognised", cls: "bg-green-100 text-green-800" },
  in_progress: { label: "In progress", cls: "bg-blue-100 text-blue-800" }, scheduled: { label: "Scheduled", cls: "bg-primary-100 text-primary-800" },
  not_yet_competent: { label: "Not yet competent", cls: "bg-amber-100 text-amber-800" }, withdrawn: { label: "Withdrawn", cls: "bg-background-200 text-foreground-600" },
  not_scheduled: { label: "Not scheduled", cls: "bg-red-100 text-red-800" },
};
const KIND: Record<string, string> = {
  no_prerequisite_batch: "No prerequisite batch available", no_regular_batch: "No regular batch available", no_catchup_batch: "Catch-up batch needed", capacity_full: "Batches are full",
  student_conflict: "Timetable clash or too many weekly hours", break_review: "Break needs compliance review", calendar_extended: "Master timetable extended", trainer_conflict: "Trainer clash", other: "Scheduler problem",
};

/** LMS > Enrolments: courses | enrolled students | selected student progress | units, batch allocations and personal calendar. */
export default function LmsEnrolmentsPage() {
  const { courses, role, courseId, setCourseId, search, setSearch, error, setError } = useCoursesAndRole();
  const [rows, setRows] = useState<Enrolment[]>([]);
  const [studentSearch, setStudentSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [calendar, setCalendar] = useState<CalRow[]>([]);
  const [catchup, setCatchup] = useState<{ id: string; start: string; end: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    if (!courseId) return;
    const { data, error: e } = await supabase.rpc("lms_enrolments_overview", { p_course: courseId });
    if (e) { setError(e.message); return; }
    setRows((data ?? []) as Enrolment[]);
  }, [courseId, setError]);
  useEffect(() => { setSelected(""); void load(); }, [load]);
  const list = useMemo(() => rows.filter((r) => `${r.studentName} ${r.studentNumber ?? ""}`.toLowerCase().includes(studentSearch.toLowerCase())), [rows, studentSearch]);
  useEffect(() => { if (!selected && rows[0]) setSelected(rows[0].enrolmentId); }, [rows, selected]);
  const cur = rows.find((r) => r.enrolmentId === selected);
  useEffect(() => {
    setCalendar([]);
    if (!selected) return;
    let live = true;
    void supabase.rpc("lms_enrolment_calendar", { p_enrolment: selected }).then(({ data, error: e }) => { if (!live) return; if (e) setError(e.message); else setCalendar((data ?? []) as CalRow[]); });
    return () => { live = false; };
  }, [selected, rows, setError]);

  const run = async (label: string, fn: () => PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(true); setError(""); setNotice("");
    const res = await fn();
    setBusy(false);
    if (res.error) { setError(res.error.message); return false; }
    setNotice(label); await load(); return true;
  };
  const schedule = () => cur && run("Scheduler run finished.", () => supabase.rpc("scheduling_run", { p_enrolment: cur.enrolmentId }));
  const resolve = (id: string, status: "resolved" | "dismissed") => run(`Exception ${status}.`, () => supabase.rpc("scheduling_exception_resolve", { p_id: id, p_status: status }));
  const makeCatchup = async () => { if (catchup && await run("Catch-up batch created; waiting students were placed.", () => supabase.rpc("scheduling_exception_create_catchup", { p_exception: catchup.id, p_start: catchup.start, p_end: catchup.end }))) setCatchup(null); };

  const done = cur?.units.filter((u) => u.status === "completed" || u.status === "recognised") ?? [];
  const outstanding = cur?.units.filter((u) => !done.includes(u)) ?? [];
  const pct = cur?.units.length ? Math.round((done.length / cur.units.length) * 100) : 0;
  const today = new Date().toISOString().slice(0, 10);
  const current = cur?.units.filter((u) => u.batchStart && u.batchEnd && u.batchStart <= today && u.batchEnd >= today) ?? [];
  const upcoming = cur?.units.filter((u) => u.batchStart && u.batchStart > today).sort((a, b) => (a.batchStart ?? "").localeCompare(b.batchStart ?? "")) ?? [];
  const months = useMemo(() => { const m = new Map<string, CalRow[]>(); calendar.forEach((c) => { const k = c.date.slice(0, 7); m.set(k, [...(m.get(k) ?? []), c]); }); return [...m.entries()]; }, [calendar]);

  return (
    <FourColumn title="Enrolments" intro="Each student is enrolled in the course and placed unit by unit. Anything the scheduler could not place is listed as an exception for you to resolve.">
      <CourseColumn courses={courses} courseId={courseId} setCourseId={setCourseId} search={search} setSearch={setSearch} />
      <Column n={2} title="Enrolled students">
        <input aria-label="Search students" placeholder="Search students" className={`${inputClass} mb-1`} value={studentSearch} onChange={(e) => setStudentSearch(e.target.value)} />
        {list.map((r) => <Pick key={r.enrolmentId} active={r.enrolmentId === selected} onClick={() => setSelected(r.enrolmentId)}>
          <div className="font-semibold">{r.studentName}</div>
          <div className="text-xs text-foreground-500">{r.type} · <span className="capitalize">{r.status}</span>{r.exceptions.length ? <span className="font-semibold text-red-700"> · {r.exceptions.length} to resolve</span> : null}</div>
        </Pick>)}
        {!list.length ? <p className="p-2 text-sm text-foreground-500">No enrolled students.</p> : null}
      </Column>
      <Column n={3} title="Selected student progress">
        {error ? <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
        {notice ? <p role="status" className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{notice}</p> : null}
        {cur ? <div className="space-y-3 p-2 text-sm">
          <div><div className="font-semibold text-foreground-950">{cur.studentName}</div><div className="text-xs text-foreground-500">{cur.studentNumber ?? "No student number"} · {cur.type}</div></div>
          <div><div className="h-2 rounded-full bg-background-200"><div className="h-2 rounded-full bg-primary-500" style={{ width: `${pct}%` }} /></div><div className="mt-1 text-xs text-foreground-500">{done.length} of {cur.units.length} units completed ({pct}%) · {outstanding.length} outstanding</div></div>
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <div><dt className="text-foreground-500">Original completion</dt><dd className="font-semibold">{fmtDate(cur.originalEnd)}</dd></div>
            <div><dt className="text-foreground-500">Projected completion</dt><dd className="font-semibold">{fmtDate(cur.expectedEnd)}</dd></div>
          </dl>
          <div><h3 className="text-xs font-semibold uppercase text-foreground-500">Current batch</h3>{current.length ? current.map((u) => <div key={u.unitId}>{u.code} · {fmtDate(u.batchStart)} – {fmtDate(u.batchEnd)}</div>) : <p className="text-foreground-500">None right now.</p>}</div>
          <div><h3 className="text-xs font-semibold uppercase text-foreground-500">Upcoming batches</h3>{upcoming.length ? upcoming.slice(0, 5).map((u) => <div key={u.unitId}>{u.code} · {fmtDate(u.batchStart)} <span className="text-xs capitalize text-foreground-500">({u.batchType})</span></div>) : <p className="text-foreground-500">None planned.</p>}</div>
          {cur.breaks.length ? <div><h3 className="text-xs font-semibold uppercase text-foreground-500">Breaks</h3>{cur.breaks.map((b) => <div key={b.id}>{fmtDate(b.start)} – {fmtDate(b.end)} <span className="text-xs capitalize text-foreground-500">({b.status}{b.review ? `, review ${b.review}` : ""})</span></div>)}</div> : null}
          <div><h3 className="text-xs font-semibold uppercase text-foreground-500">Scheduling exceptions</h3>
            {cur.exceptions.length ? cur.exceptions.map((x) => <div key={x.id} className="mt-1 space-y-1 rounded-lg bg-red-50 p-2">
              <div><b>{KIND[x.kind] ?? x.kind}</b>{x.detail?.unit ? ` · ${x.detail.unit}` : ""}{x.detail?.earliest ? ` · earliest ${fmtDate(x.detail.earliest)}` : ""}</div>
              {role.rtoManager ? <div className="flex flex-wrap gap-1">
                {x.kind === "no_catchup_batch" ? <button disabled={busy} className={btnPrimary} onClick={() => setCatchup({ id: x.id, start: x.detail?.earliest ?? "", end: "" })}>Create catch-up batch</button> : null}
                <button disabled={busy} className={btn} onClick={() => void resolve(x.id, "resolved")}>Resolved</button>
                <button disabled={busy} className={btn} onClick={() => void resolve(x.id, "dismissed")}>Dismiss</button>
              </div> : null}
              {catchup?.id === x.id ? <div className="grid grid-cols-2 gap-1"><input type="date" aria-label="Catch-up start" className={inputClass} value={catchup.start} onChange={(e) => setCatchup({ ...catchup, start: e.target.value })} /><input type="date" aria-label="Catch-up end" className={inputClass} value={catchup.end} onChange={(e) => setCatchup({ ...catchup, end: e.target.value })} /><button disabled={busy || !catchup.start || !catchup.end} className={`${btnPrimary} col-span-2`} onClick={() => void makeCatchup()}>Create and place students</button></div> : null}
            </div>) : <p className="text-foreground-500">None.</p>}</div>
          {role.rtoManager ? <button disabled={busy} className={btn} onClick={() => void schedule()}>Run the scheduler for this student</button> : null}
        </div> : <p className="p-2 text-sm text-foreground-500">Choose a student.</p>}
      </Column>
      <Column n={4} title="Student units, batch allocations and personal calendar">
        {cur ? <div className="space-y-3 p-2 text-sm">
          <table className="w-full text-left text-xs"><thead className="uppercase text-foreground-500"><tr><th className="py-1 pr-2">Unit</th><th className="py-1 pr-2">Status</th><th className="py-1 pr-2">Batch</th><th className="py-1">Att.</th></tr></thead>
            <tbody>{cur.units.map((u) => { const s = STATUS[u.status] ?? STATUS.not_scheduled; return <tr key={u.unitId} className="border-t border-background-200 align-top">
              <td className="py-1.5 pr-2"><b>{u.code}</b><div className="max-w-[160px] truncate text-foreground-500">{u.name}</div></td>
              <td className="py-1.5 pr-2"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold ${s.cls}`}>{s.label}</span></td>
              <td className="py-1.5 pr-2">{u.batchStart ? <>{fmtDate(u.batchStart)} – {fmtDate(u.batchEnd)}<div className="capitalize text-foreground-500">{u.batchType}</div></> : "—"}</td>
              <td className="py-1.5">{u.attempts}</td></tr>; })}</tbody></table>
          <div><h3 className="mb-1 text-xs font-semibold uppercase text-foreground-500">Personal calendar</h3>
            <div className="max-h-72 space-y-2 overflow-y-auto">{months.map(([m, items]) => <div key={m}>
              <div className="text-xs font-semibold text-foreground-600">{new Date(m + "-01T00:00:00Z").toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" })}</div>
              <ul className="text-xs">{items.map((c) => <li key={c.id} className={c.status === "cancelled" ? "text-foreground-400 line-through" : ""}>{fmtDate(c.date)} · {fmtTime(c.start)}–{fmtTime(c.end)} · {c.unit}</li>)}</ul></div>)}
              {!calendar.length ? <p className="text-foreground-500">No classes in the personal calendar yet.</p> : null}</div></div>
        </div> : null}
      </Column>
    </FourColumn>
  );
}
