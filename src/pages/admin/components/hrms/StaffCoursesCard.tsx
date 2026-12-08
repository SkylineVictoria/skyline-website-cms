// COURSE-TRAINERS (owner, 2026-12-08): the courses a staff member teaches, on their HR profile. Edit opens the same course checklist as
// onboarding; Save sends the ticked courses (staff_courses_set, source manual): ticked = confirmed, the rest removed. Suggested courses
// (from class history) start ticked with a Suggested tag.
// rule-policy: technical course-trainers 2026-12-08 owner (COURSE-TRAINERS): display and staff_courses_set; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { Button, Card, Modal } from "@/pages/admin/components/ui";
import { rto, shortDate, type RtoCourse } from "@/pages/admin/lib/rto";
import { staffCoursesGet, staffCoursesSet, forgetCourseTrainers, hoursText, trainersWeekHours, trainerWorkloadSet, type StaffCourse, type WeekHours } from "@/pages/admin/lib/courseTrainers";
import { CoursesMultiSelect, SourceBadge, SuggestedTag } from "@/pages/admin/lib/courseTrainersUi";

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
  // AUTO-TRAINER (owner, 2026-12-08): the most teaching hours a week (trainer_workload_set) and this week's hours; automatic trainer
  // swaps never go over it. No row = 38 h.
  // rule-policy: technical auto-trainer 2026-12-08 owner (AUTO-TRAINER): the limit is stored per trainer (0-60, checked by the database).
  const [week, setWeek] = useState<WeekHours | null>(null);
  const [maxDraft, setMaxDraft] = useState("");
  const [savingMax, setSavingMax] = useState(false);
  useEffect(() => {
    trainersWeekHours([profileId]).then((r) => { setWeek(r[0] ?? null); setMaxDraft(r[0] ? String(r[0].maxHours) : ""); }).catch(() => setWeek(null));
  }, [profileId]);
  const saveMax = async () => {
    const n = Number(maxDraft);
    if (!maxDraft.trim() || !Number.isFinite(n) || n < 0 || n > 60) { setError("Teaching hours per week must be between 0 and 60."); return; }
    setSavingMax(true); setError("");
    try { const r = await trainerWorkloadSet(profileId, n); setWeek(r); setMaxDraft(String(r.maxHours)); forgetCourseTrainers(); onSaved?.("Teaching hours per week saved."); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setSavingMax(false); }
  };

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
    <div className="mb-3 flex flex-wrap items-end gap-2 rounded-md border border-background-200 bg-background-50 px-3 py-2" data-testid="employee-workload">
      <label className="text-sm font-semibold text-foreground-800">Teaching hours per week
        <input type="number" inputMode="decimal" min={0} max={60} step={0.5} value={maxDraft} onChange={(e) => setMaxDraft(e.target.value)} disabled={savingMax || week === null}
          className="mt-1 block w-28 rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm font-normal" data-testid="employee-workload-hours" /></label>
      <Button size="sm" variant="outline" disabled={savingMax || week === null || maxDraft === String(week?.maxHours ?? "")} onClick={() => void saveMax()} data-testid="employee-workload-save">{savingMax ? "Saving…" : "Save"}</Button>
      <span className={`text-xs ${week && week.weekHours > week.maxHours ? "font-semibold text-amber-800" : "text-foreground-600"}`} data-testid="employee-workload-week">
        {week ? `This week: ${hoursText(week).replace(" / ", " of ")}${week.isDefault ? " (default limit)" : ""}` : "Loading…"}</span>
    </div>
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
