// COURSE-TRAINERS (owner, 2026-12-08): the courses a staff member teaches, on their HR profile. Edit opens the same course checklist as
// onboarding; Save sends the ticked courses (staff_courses_set, source manual): ticked = confirmed, the rest removed. Suggested courses
// (from class history) start ticked with a Suggested tag.
// rule-policy: technical course-trainers 2026-12-08 owner (COURSE-TRAINERS): display and staff_courses_set; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { Button, Card, Modal } from "@/pages/admin/components/ui";
import { rto, shortDate, type RtoCourse } from "@/pages/admin/lib/rto";
import { CoursesMultiSelect, SourceBadge, SuggestedTag, staffCoursesGet, staffCoursesSet, forgetCourseTrainers, type StaffCourse } from "@/pages/admin/lib/courseTrainers";

export default function StaffCoursesCard({ profileId, onSaved }: { profileId: string; onSaved?: (message: string) => void }) {
  const [rows, setRows] = useState<StaffCourse[] | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string[] | null>(null);
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    staffCoursesGet(profileId).then((r) => { setRows(r); setError(""); })
      .catch((e) => { setRows([]); setError(e instanceof Error ? e.message : "The courses could not be read."); });
  }, [profileId]);
  useEffect(() => { load(); }, [load]);

  const open = () => {
    setEditing((rows ?? []).filter((r) => r.status !== "removed").map((r) => r.courseId));
    if (!courses.length) rto<RtoCourse[]>("course_list").then(setCourses).catch(() => setCourses([]));
  };
  const save = async () => {
    if (!editing) return;
    setBusy(true); setError("");
    try { setRows(await staffCoursesSet(profileId, editing, "manual")); forgetCourseTrainers(); setEditing(null); onSaved?.("The courses they teach were saved."); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(false); }
  };

  const live = (rows ?? []).filter((r) => r.status !== "removed");
  return <Card className="p-5"><div data-testid="employee-courses">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-semibold text-foreground-950">Courses</h2>
      <Button size="sm" variant="outline" onClick={open} disabled={rows === null} data-testid="employee-courses-edit">Edit</Button>
    </div>
    {error ? <p role="alert" className="mb-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    {rows === null ? <p className="text-sm text-foreground-500">Loading…</p> : live.length ? <ul className="divide-y divide-background-200 rounded-md border border-background-200">
      {live.map((r) => <li key={r.courseId} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
        {r.isMain ? <i className="ri-star-fill text-amber-500" title="Main trainer" aria-label="Main trainer" /> : null}
        <span className="min-w-0 flex-1"><b className="text-foreground-950">{r.code}</b> <span className="text-foreground-600">{r.title}</span>
          <span className="block text-xs text-foreground-500">{r.classesTaught} class{r.classesTaught === 1 ? "" : "es"} taught · last {r.lastTaught ? shortDate(r.lastTaught) : "never"}</span></span>
        {r.status === "suggested" ? <SuggestedTag /> : null}<SourceBadge source={r.source} />
      </li>)}</ul>
      : <p className="text-sm text-foreground-500">No courses yet. Use Edit to pick the courses they teach.</p>}
    {editing ? <Modal open title="Courses they teach" width="max-w-lg" closable={!busy} onClose={() => { if (!busy) setEditing(null); }}
      footer={<><Button variant="outline" disabled={busy} onClick={() => setEditing(null)}>Cancel</Button><Button disabled={busy} onClick={() => void save()} data-testid="employee-courses-save">{busy ? "Saving…" : "Save"}</Button></>}>
      <p className="mb-2 text-sm text-foreground-600">Ticked courses are confirmed; an unticked course is removed (the nightly history refresh keeps your choice).</p>
      <CoursesMultiSelect courses={courses} value={editing} onChange={setEditing} disabled={busy}
        suggested={(rows ?? []).filter((r) => r.status === "suggested").map((r) => r.courseId)} />
    </Modal> : null}
  </div></Card>;
}
