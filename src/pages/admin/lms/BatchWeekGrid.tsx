// BATCH-CALENDAR-STUDENTS (owner 2026-12-10: "we already have the batch and students with a proper timetable, so just show that calendar
// view here with the student names"): a Regular batch's week, Mon-Sun, each class with its time, trainer and room, and the batch's students.
// rule-policy: technical batch-calendar-students 2026-12-10 owner (BATCH-CALENDAR-STUDENTS): display of the batch week and its students; no configurable value.
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { toMin } from "@/pages/admin/lib/weekClasses";
import { useDataVersion } from "@/lib/liveData";
import StudentScheduleDrawer from "@/pages/admin/lms/StudentScheduleDrawer";

type S = { weekday: number; startTime: string; endTime: string; room: string | null; trainer: string | null };
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const clock = (t: string) => { const m = toMin(t); const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };

export default function BatchWeekGrid({ batchId, sessions, showWeek = true }: { batchId: string; sessions: S[]; showWeek?: boolean }) {
  const [students, setStudents] = useState<{ id: string; name: string; number: string | null; enrolmentId: string }[] | null>(null);
  // STUDENT-UNIT-SCHEDULE (owner 2026-12-10): a student opens a drawer with their units and day-wise classes.
  const [shown, setShown] = useState<{ id: string; name: string; number: string | null; enrolmentId: string } | null>(null);
  const live = useDataVersion();
  const [bump, setBump] = useState(0);
  useEffect(() => {
    let on = true;
    void (async () => {
      const [{ data: bs }, { data: home }] = await Promise.all([
        supabase.from("batch_students").select("enrolment_id").eq("batch_id", batchId).is("archived_at", null).is("unit_id", null),
        supabase.from("intake_enrolments").select("id").eq("home_cohort_id", batchId).is("archived_at", null).in("status", ["tentative", "active", "deferred", "suspended", "completed"])]);
      const ids = [...new Set([...((bs ?? []) as { enrolment_id: string }[]).map((x) => x.enrolment_id), ...((home ?? []) as { id: string }[]).map((x) => x.id)])];
      if (!ids.length) { if (on) setStudents([]); return; }
      const { data: en } = await supabase.from("intake_enrolments").select("id, student_id").in("id", ids);
      const enrolOf = new Map(((en ?? []) as { id: string; student_id: string }[]).map((x) => [x.student_id, x.id]));
      const sids = [...new Set(((en ?? []) as { student_id: string }[]).map((x) => x.student_id))];
      const { data: st } = sids.length ? await supabase.from("enrollment_students").select("id, full_name, student_number").in("id", sids) : { data: [] };
      if (on) setStudents(((st ?? []) as { id: string; full_name: string | null; student_number: string | null }[])
        .map((x) => ({ id: x.id, name: x.full_name ?? "Student", number: x.student_number, enrolmentId: enrolOf.get(x.id) ?? "" })).sort((a, b) => a.name.localeCompare(b.name)));
    })();
    return () => { on = false; };
  }, [batchId, live, bump]);

  return <section className="space-y-3 rounded-lg border border-background-200 bg-white p-3" data-testid="batch-week-grid">
    {showWeek ? <div className="grid grid-cols-7 gap-1.5 text-[11px]">
      {DAYS.map((d, i) => { const list = sessions.filter((s) => s.weekday === i + 1).sort((a, b) => a.startTime.localeCompare(b.startTime));
        return <div key={d} className="min-w-0">
          <p className="mb-1 text-center font-semibold uppercase tracking-wide text-foreground-500">{d}</p>
          {list.length ? list.map((s) => <div key={s.startTime} className="mb-1 rounded-md border border-emerald-300 bg-emerald-50 p-1.5">
            <b className="block text-foreground-900">{clock(s.startTime)}–{clock(s.endTime)}</b>
            <span className="block truncate text-foreground-800" title={s.trainer ?? ""}><i className="ri-user-star-line mr-0.5" aria-hidden="true" />{s.trainer ?? "No trainer"}</span>
            <span className="block truncate text-foreground-800" title={s.room ?? ""}><i className="ri-door-open-line mr-0.5" aria-hidden="true" />{s.room ?? "No room"}</span>
          </div>) : <p className="rounded-md border border-dashed border-background-200 py-3 text-center text-foreground-400">No class</p>}
        </div>; })}
    </div> : null}
    <div className="text-xs">
      <p className="mb-1 font-semibold text-foreground-800">Students in this batch{students ? ` · ${students.length}` : ""}</p>
      {students === null ? <p className="text-foreground-500">Loading…</p> : students.length ? <ul className="flex flex-wrap gap-1.5" data-testid="batch-week-students">
        {students.map((s) => <li key={s.id}><button type="button" onClick={() => setShown(s)} disabled={!s.enrolmentId} title="See the student's units and classes" data-testid="batch-week-student"
          className="inline-flex items-center gap-1 rounded-full border border-background-200 bg-background-50 px-2.5 py-1 font-semibold text-foreground-900 hover:border-primary-300 hover:text-primary-800">
          <i className="ri-user-line" aria-hidden="true" />{s.name}{s.number ? <span className="font-normal text-foreground-500">{s.number}</span> : null}<i className="ri-calendar-schedule-line text-primary-600" aria-hidden="true" /></button></li>)}</ul>
        : <p className="text-foreground-500">No students yet.</p>}
    </div>
    {shown ? <StudentScheduleDrawer enrolmentId={shown.enrolmentId} studentId={shown.id} name={shown.name} number={shown.number} onClose={() => setShown(null)} onChanged={() => setBump((n) => n + 1)} /> : null}
  </section>;
}
