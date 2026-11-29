import { useCallback, useEffect, useState } from "react";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";

interface UnitRow { unitId: string; code: string; name: string; status: string; outcome: string | null; attempts: number; batchStart: string | null; batchEnd: string | null; batchType: string | null }
interface Exc { id: string; unitId: string | null; kind: string; detail: { unit?: string; earliest?: string } | null; createdAt: string }
interface Brk { id: string; status: string; start: string; end: string; returned: string | null; review: string | null }
interface Enrolment {
  enrolmentId: string; studentName: string; studentNumber: string | null; status: string; type: string; plannedStart: string | null; expectedEnd: string | null; originalEnd: string | null;
  units: UnitRow[]; exceptions: Exc[]; breaks: Brk[];
}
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
const fmt = (s: string | null) => (s ? new Date(s + "T00:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
const input = "rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm";

/** LMS > Enrolments: each student's units, the batch they are in, open scheduling exceptions and breaks. The scheduler runs here on demand. */
export default function LmsEnrolmentsPage() {
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [courseId, setCourseId] = useState("");
  const [rows, setRows] = useState<Enrolment[]>([]);
  const [role, setRole] = useState({ rtoManager: false });
  const [open, setOpen] = useState<string | null>(null);
  const [catchup, setCatchup] = useState<{ id: string; start: string; end: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    Promise.all([rto<RtoCourse[]>("course_list"), rto<{ rtoManager: boolean }>("me")])
      .then(([c, me]) => { setCourses(c); setRole(me); setCourseId(c[0]?.id ?? ""); })
      .catch((e: Error) => setError(e.message));
  }, []);
  const load = useCallback(async () => {
    if (!courseId) return;
    const { data, error: e } = await supabase.rpc("lms_enrolments_overview", { p_course: courseId });
    if (e) { setError(e.message); return; }
    setRows((data ?? []) as Enrolment[]);
  }, [courseId]);
  useEffect(() => { void load(); }, [load]);

  const run = async (label: string, fn: () => PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(true); setError(""); setNotice("");
    const res = await fn();
    setBusy(false);
    if (res.error) { setError(res.error.message); return; }
    setNotice(label); await load();
  };
  const schedule = (id: string) => run("Scheduler run finished.", () => supabase.rpc("scheduling_run", { p_enrolment: id }));
  const resolve = (id: string, status: "resolved" | "dismissed") => run(`Exception ${status}.`, () => supabase.rpc("scheduling_exception_resolve", { p_id: id, p_status: status }));
  const makeCatchup = () => catchup && run("Catch-up batch created; waiting students were placed.", () => supabase.rpc("scheduling_exception_create_catchup", { p_exception: catchup.id, p_start: catchup.start, p_end: catchup.end })).then(() => setCatchup(null));
  const progress = (u: UnitRow[]) => { const done = u.filter((x) => x.status === "completed" || x.status === "recognised").length; return u.length ? Math.round((done / u.length) * 100) : 0; };

  return (
    <div className="mx-auto max-w-[1300px] space-y-5 pb-12">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Learning Management</p>
        <h1 className="mt-1 font-heading text-3xl font-bold text-foreground-950">Enrolments</h1>
        <p className="mt-1 max-w-3xl text-sm text-foreground-600">Each student is enrolled in the course and placed unit by unit. Anything the scheduler could not place is listed as an exception for you to resolve.</p>
      </header>
      <label className="block max-w-xl text-sm font-medium text-foreground-700">Course
        <SearchableSelect className={`mt-1 ${input}`} value={courseId} onChange={(e) => setCourseId(e.target.value)}>{courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</SearchableSelect>
      </label>
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p> : null}
      <div className="space-y-3">
        {rows.map((r) => <section key={r.enrolmentId} className="rounded-xl border border-background-200 bg-background-50">
          <button className="flex w-full flex-wrap items-center gap-4 p-4 text-left" onClick={() => setOpen(open === r.enrolmentId ? null : r.enrolmentId)} aria-expanded={open === r.enrolmentId}>
            <div className="min-w-[200px] flex-1"><div className="font-semibold text-foreground-950">{r.studentName}</div><div className="text-xs text-foreground-500">{r.studentNumber ?? "No student number"} · {r.type} · <span className="capitalize">{r.status}</span></div></div>
            <div className="w-40"><div className="h-2 rounded-full bg-background-200"><div className="h-2 rounded-full bg-primary-500" style={{ width: `${progress(r.units)}%` }} /></div><div className="mt-1 text-xs text-foreground-500">{progress(r.units)}% of units done</div></div>
            <div className="text-xs text-foreground-600">Expected end <b>{fmt(r.expectedEnd)}</b>{r.originalEnd && r.originalEnd !== r.expectedEnd ? <span className="text-amber-700"> (was {fmt(r.originalEnd)})</span> : null}</div>
            {r.exceptions.length ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">{r.exceptions.length} to resolve</span> : null}
            {r.breaks.some((b) => b.status === "requested") ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Break requested</span> : null}
          </button>
          {open === r.enrolmentId ? <div className="space-y-4 border-t border-background-200 p-4">
            {r.exceptions.map((x) => <div key={x.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-red-50 p-3 text-sm">
              <div className="flex-1"><b>{KIND[x.kind] ?? x.kind}</b>{x.detail?.unit ? ` · ${x.detail.unit}` : ""}{x.detail?.earliest ? ` · earliest start ${fmt(x.detail.earliest)}` : ""}</div>
              {role.rtoManager ? <>
                {x.kind === "no_catchup_batch" ? <button disabled={busy} onClick={() => setCatchup({ id: x.id, start: x.detail?.earliest ?? "", end: "" })} className="rounded-md bg-primary-500 px-3 py-1.5 text-xs font-semibold text-background-50">Create catch-up batch</button> : null}
                <button disabled={busy} onClick={() => void resolve(x.id, "resolved")} className="rounded-md border border-background-300 px-3 py-1.5 text-xs font-semibold">Mark resolved</button>
                <button disabled={busy} onClick={() => void resolve(x.id, "dismissed")} className="rounded-md border border-background-300 px-3 py-1.5 text-xs font-semibold">Dismiss</button>
              </> : null}
            </div>)}
            {catchup && r.exceptions.some((x) => x.id === catchup.id) ? <div className="flex flex-wrap items-end gap-3 rounded-lg border border-background-200 p-3">
              <label className="text-xs font-medium">Start<input type="date" className={`${input} mt-1 block`} value={catchup.start} onChange={(e) => setCatchup({ ...catchup, start: e.target.value })} /></label>
              <label className="text-xs font-medium">End<input type="date" className={`${input} mt-1 block`} value={catchup.end} onChange={(e) => setCatchup({ ...catchup, end: e.target.value })} /></label>
              <button disabled={busy || !catchup.start || !catchup.end} onClick={() => void makeCatchup()} className="rounded-md bg-primary-500 px-3 py-2 text-sm font-semibold text-background-50 disabled:opacity-50">Create and place students</button>
              <button onClick={() => setCatchup(null)} className="px-2 py-2 text-sm text-foreground-600">Cancel</button>
            </div> : null}
            <div className="overflow-x-auto"><table className="w-full text-left text-sm">
              <thead className="text-xs uppercase text-foreground-500"><tr><th className="py-2 pr-3">Unit</th><th className="py-2 pr-3">Progress</th><th className="py-2 pr-3">Batch</th><th className="py-2 pr-3">Attempts</th></tr></thead>
              <tbody>{r.units.map((u) => { const s = STATUS[u.status] ?? STATUS.not_scheduled; return <tr key={u.unitId} className="border-t border-background-200">
                <td className="py-2 pr-3"><b>{u.code}</b> <span className="text-foreground-500">{u.name}</span></td>
                <td className="py-2 pr-3"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${s.cls}`}>{s.label}</span></td>
                <td className="py-2 pr-3">{u.batchStart ? <>{fmt(u.batchStart)} – {fmt(u.batchEnd)} <span className="text-xs capitalize text-foreground-500">({u.batchType})</span></> : "—"}</td>
                <td className="py-2 pr-3">{u.attempts}</td></tr>; })}</tbody>
            </table></div>
            {r.breaks.length ? <div className="text-sm"><b>Breaks:</b> {r.breaks.map((b) => `${fmt(b.start)} – ${fmt(b.end)} (${b.status}${b.review ? `, review ${b.review}` : ""})`).join("; ")}</div> : null}
            {role.rtoManager ? <button disabled={busy} onClick={() => void schedule(r.enrolmentId)} className="rounded-md border border-background-300 px-3 py-2 text-sm font-semibold hover:bg-background-100 disabled:opacity-50">Run the scheduler for this student</button> : null}
          </div> : null}
        </section>)}
        {!rows.length ? <p className="rounded-xl border border-background-200 p-6 text-center text-sm text-foreground-500">No active enrolments in this course.</p> : null}
      </div>
    </div>
  );
}
