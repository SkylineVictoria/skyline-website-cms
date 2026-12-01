import { useCallback, useEffect, useMemo, useState } from "react";
import { splitBySetup } from "@/pages/admin/lms/setupGate";
import UnfinishedSetup from "@/pages/admin/lms/UnfinishedSetup";
import ListPane from "@/pages/admin/components/ListPane";
import { useListPane } from "@/pages/admin/lib/listPane";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";
import { institutionToday } from "@/lib/timeZone";

/**
 * LMS › Attendance (CONTINUOUS-ENROLMENT 6 F2, owner 2026-11-29): course → unit batch → class. The class list is the batch's allocated
 * students (class_session_roll); the register is the unit batch's (trainer_session_attendance / _save, CMS staff may mark; a final
 * register is changed by an RTO Manager). Percentages and alerts read the marks per enrolment, as before.
 */
type Mark = "present" | "absent" | "late" | "excused";
type Batch = { id: string; unitCode: string; unitName: string; type: string; name: string | null; start: string; end: string; status: string; allocated: number; master: string | null };
type ClassRow = { id: string; date: string; start: string; end: string; status: string; room: string | null; register: string | null };
type Sheet = { sessionId: string; date: string; state: string; canChangeFinal: boolean; students: { enrolmentId: string; name: string; status: Mark | null }[] };

const statuses: Mark[] = ["present", "absent", "late", "excused"];
const today = () => institutionToday();
const card = "rounded-2xl border border-background-200 bg-background-50 shadow-sm";
const heading = "text-xs font-semibold uppercase tracking-wide text-foreground-500";
// rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): attendance by unit batch and class; fixed, no configurable value.
const itemClass = (active: boolean) => `block w-full truncate rounded-lg px-3 py-2 text-left text-sm transition-colors ${active ? "bg-primary-50 font-semibold text-foreground-950 ring-1 ring-primary-300" : "text-foreground-700 hover:bg-background-100"}`;
const markClass: Record<Mark, string> = { present: "bg-green-100 text-green-800 ring-green-300", absent: "bg-red-100 text-red-700 ring-red-300", late: "bg-amber-100 text-amber-800 ring-amber-300", excused: "bg-background-200 text-foreground-700 ring-background-300" };
const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" });

export default function LmsAttendancePage() {
  const pane = useListPane("attendance");
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [unfinished, setUnfinished] = useState<RtoCourse[]>([]);
  const [courseId, setCourseId] = useState("");
  const [batches, setBatches] = useState<Batch[] | null>(null);
  const [batchId, setBatchId] = useState("");
  const [classes, setClasses] = useState<ClassRow[] | null>(null);
  const [sessionId, setSessionId] = useState("");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => { rto<RtoCourse[]>("course_list").then((all) => splitBySetup(all)).then(({ finished: c, unfinished: u }) => { setCourses(c); setUnfinished(u); setCourseId(c[0]?.id ?? ""); }).catch((e) => setError(e.message)); }, []);
  useEffect(() => {
    setBatches(null); setBatchId(""); if (!courseId) return; let live = true;
    void supabase.rpc("lms_batches_overview", { p_course: courseId }).then(({ data, error: e }) => {
      if (!live) return; if (e) { setError(e.message); setBatches([]); return; }
      // rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): attendance by unit batch and class; fixed, no configurable value.
      const list = ((data ?? []) as Batch[]).filter((b) => b.status !== "cancelled");
      setBatches(list);
      // The batch running today, else the next one, else the last.
      const t = today();
      setBatchId((list.find((b) => b.start <= t && b.end >= t) ?? list.find((b) => b.start > t) ?? list[list.length - 1])?.id ?? "");
    });
    return () => { live = false; };
  }, [courseId]);
  const loadClasses = useCallback(async () => {
    if (!batchId) { setClasses(null); return; }
    const { data, error: e } = await supabase.rpc("lms_unit_batch_classes", { p_unit_batch: batchId });
    if (e) { setError(e.message); setClasses([]); return; }
    const list = (data ?? []) as ClassRow[];
    setClasses(list);
    const t = today();
    // rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): attendance by unit batch and class; fixed, no configurable value.
    setSessionId((old) => (list.some((c) => c.id === old) ? old : ([...list].reverse().find((c) => c.date <= t && c.status !== "cancelled") ?? list[0])?.id ?? ""));
  }, [batchId]);
  useEffect(() => { setClasses(null); setSessionId(""); void loadClasses(); }, [loadClasses]);
  useEffect(() => {
    setSheet(null); setMarks({}); setMessage(""); if (!sessionId) return; let live = true;
    // rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): attendance by unit batch and class; fixed, no configurable value.
    void supabase.rpc("trainer_session_attendance", { p_session: sessionId }).then(({ data, error: e }) => {
      if (!live) return; if (e) { setError(e.message); return; }
      const s = data as Sheet; setSheet(s);
      const stored = Object.fromEntries(s.students.filter((x) => x.status).map((x) => [x.enrolmentId, x.status as Mark]));
      // rule-policy: technical ui-prefill A new register for today or earlier is pre-filled Present on screen only; saving still goes through the attendance checks.
      // Students not marked yet on a register that is not final start as Present (phase 4: registers default to Present).
      setMarks(s.state !== "final" && s.date <= today() ? { ...Object.fromEntries(s.students.map((x) => [x.enrolmentId, "present" as Mark])), ...stored } : stored);
    });
    return () => { live = false; };
  }, [sessionId]);

  const save = async (next: "draft" | "final") => {
    if (!sheet) return;
    // rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): attendance by unit batch and class; fixed, no configurable value.
    if (next === "final" && sheet.students.some((s) => !marks[s.enrolmentId])) { setError("Mark every student before finalising attendance."); return; }
    setBusy(true); setError(""); setMessage("");
    // rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): attendance by unit batch and class; fixed, no configurable value.
    const { error: e } = await supabase.rpc("trainer_session_attendance_save", { p_session: sheet.sessionId, p_state: next,
      p_marks: sheet.students.filter((s) => marks[s.enrolmentId]).map((s) => ({ enrolmentId: s.enrolmentId, status: marks[s.enrolmentId] })) });
    setBusy(false);
    if (e) { setError(e.message); return; }
    // rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): attendance by unit batch and class; fixed, no configurable value.
    setMessage(next === "final" ? "Attendance saved as final." : "Attendance saved as a draft.");
    setSheet({ ...sheet, state: next }); void loadClasses();
  };

  const batch = batches?.find((b) => b.id === batchId) ?? null;
  const cls = classes?.find((c) => c.id === sessionId) ?? null;
  const visible = useMemo(() => (sheet?.students ?? []).filter((s) => s.name.toLowerCase().includes(search.toLowerCase())), [sheet, search]);
  const locked = sheet?.state === "final" && !sheet.canChangeFinal;
  const future = !!cls && cls.date > today();
  const markedCount = (sheet?.students ?? []).filter((s) => marks[s.enrolmentId]).length;

  return <div className="mx-auto max-w-[1500px] space-y-5 pb-12">
    <header>
      <h1 className="font-heading text-2xl font-bold text-foreground-950">Attendance</h1>
      <p className="text-sm text-foreground-500">Choose a course, a unit batch and a class, then mark its students.</p>
    </header>
    <UnfinishedSetup courses={unfinished} />
    {error && <div role="alert" className="flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}<button className="underline" onClick={() => setError("")}>Dismiss</button></div>}
    {/* // rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): attendance by unit batch and class; fixed, no configurable value. */}
    {message && <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">{message}</p>}
    <div className={"grid items-start gap-5 " + pane.grid}>
      <ListPane pane={pane} label="Courses and batches">
        <aside className={card + " space-y-4 p-3"}>
          <section><h2 className={heading + " px-1"}>Course</h2>
            <div className="mt-2 max-h-48 space-y-0.5 overflow-auto">{courses.map((c) => <button key={c.id} type="button" className={itemClass(c.id === courseId)} onClick={() => setCourseId(c.id)} title={c.label}>{c.label}</button>)}</div></section>
          <section className="border-t border-background-200 pt-3"><h2 className={heading + " px-1"}>Unit batch</h2>
            {/* // rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): attendance by unit batch and class; fixed, no configurable value. */}
            <div className="mt-2 max-h-72 space-y-0.5 overflow-auto" data-testid="attendance-batches">{batches === null ? <p className="px-3 py-2 text-xs text-foreground-500">Loading…</p>
              : !batches.length ? <p className="px-3 py-2 text-xs text-foreground-500">No batches for this course yet.</p>
              : batches.map((b) => <button key={b.id} type="button" className={itemClass(b.id === batchId)} onClick={() => setBatchId(b.id)} title={`${b.unitCode} ${b.unitName}`}>
                <span className="font-medium">{b.unitCode}</span> · {day(b.start).replace(/^\w+ /, "")}{b.master ? ` · ${b.master.toUpperCase()}` : ""} <span className="text-xs text-foreground-500">({b.allocated})</span></button>)}</div></section>
        </aside>
      </ListPane>
      <section className={card + " min-w-0 p-5"}>
        {!batch ? <p className="py-10 text-center text-sm text-foreground-500">Choose a unit batch.</p> : <>
          <p className="text-sm font-semibold text-foreground-950">{batch.unitCode} {batch.unitName}</p>
          <p className="text-xs text-foreground-500">{day(batch.start)} – {day(batch.end)} · {batch.allocated} student{batch.allocated === 1 ? "" : "s"}</p>
          <label className="mt-3 block text-xs font-semibold text-foreground-500">Class
            {/* // rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): attendance by unit batch and class; fixed, no configurable value. */}
            <select className="mt-1 w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm" value={sessionId} onChange={(e) => setSessionId(e.target.value)} data-testid="attendance-class">
              {classes === null ? <option>Loading…</option> : !classes.length ? <option value="">No classes in this batch</option>
                // rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): attendance by unit batch and class; fixed, no configurable value.
                : classes.map((c) => <option key={c.id} value={c.id}>{day(c.date)} {c.start}–{c.end}{c.room ? ` · ${c.room}` : ""}{c.status === "cancelled" ? " · cancelled" : ""}{c.register ? ` · ${c.register}` : ""}</option>)}
            </select></label>
          {!sheet ? (sessionId ? <p className="py-10 text-center text-sm text-foreground-500">Loading the class…</p> : null) : <div className="pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <input className="min-w-48 flex-1 rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm" aria-label="Search students" placeholder="Search students" value={search} onChange={(e) => setSearch(e.target.value)} />
              <button type="button" disabled={locked || future} className="rounded-lg border border-background-300 px-3 py-2 text-sm font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50"
                /* // rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): attendance by unit batch and class; fixed, no configurable value. */
                onClick={() => setMarks(Object.fromEntries(sheet.students.map((s) => [s.enrolmentId, "present" as Mark])))}>All present</button>
            </div>
            {/* // rule-policy: technical prefill-hint Explains the on-screen pre-fill of a new register. */}
            {sheet.state === "new" && sheet.students.length > 0 && !future ? <p className="mt-3 rounded-lg bg-primary-50 px-3 py-2 text-xs text-primary-900">Everyone starts as Present. Change only the students who are absent, late or excused, then save.</p> : null}
            {future ? <p className="mt-3 rounded-lg bg-background-100 px-3 py-2 text-xs text-foreground-700">This class is in the future: attendance is marked on or after the class day.</p> : null}
            <div className="mt-3 max-h-[490px] divide-y divide-background-100 overflow-y-auto">{!sheet.students.length ? <p className="py-10 text-center text-sm text-foreground-500">No students are on this class's roll.</p>
              // rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): attendance by unit batch and class; fixed, no configurable value.
              : visible.map((s) => <div key={s.enrolmentId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <p className="min-w-0 truncate text-sm font-semibold text-foreground-950">{s.name}</p>
                {/* // rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): attendance by unit batch and class; fixed, no configurable value. */}
                <div className="flex flex-wrap gap-1">{statuses.map((st) => <label key={st} className={"cursor-pointer rounded-full px-2.5 py-1 text-xs font-semibold capitalize ring-1 " + (marks[s.enrolmentId] === st ? markClass[st] : "bg-background-50 text-foreground-600 ring-background-300")}>
                  {/* // rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): attendance by unit batch and class; fixed, no configurable value. */}
                  <input type="radio" className="sr-only" name={`m-${s.enrolmentId}`} disabled={locked || future} checked={marks[s.enrolmentId] === st} onChange={() => setMarks((m) => ({ ...m, [s.enrolmentId]: st }))} />{st}</label>)}</div>
              </div>)}</div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-foreground-500">{markedCount} / {sheet.students.length} marked · <span className="capitalize">{sheet.state === "new" ? "Unsaved" : sheet.state}</span>{locked ? " · final (an RTO Manager can change it)" : ""}</span>
              <div className="flex gap-2">
                <button type="button" disabled={busy || locked || future || !sheet.students.length} className="rounded-lg border border-background-300 px-3 py-2 text-sm font-semibold disabled:opacity-50" onClick={() => void save("draft")}>Save draft</button>
                {/* // rule-policy: technical continuous-enrolment-6-f2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F2): attendance by unit batch and class; fixed, no configurable value. */}
                <button type="button" disabled={busy || locked || future || !sheet.students.length} className="rounded-lg bg-primary-500 px-3 py-2 text-sm font-semibold text-background-50 disabled:opacity-50" onClick={() => void save("final")} data-testid="attendance-save-final">{busy ? "Saving…" : "Save attendance"}</button>
              </div>
            </div>
          </div>}
        </>}
      </section>
    </div>
  </div>;
}
