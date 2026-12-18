// EMPLOYEES-TEACHES-STATUS (owner 2026-12-09): an Active / Inactive drop-down for an employee (hr_admin_staff_deactivate / _activate).
// TRAINER-STATUS-COURSES (owner 2026-12-09: "Trainirs status must be drop-down before activating trainor we must select subject he teaches or
// don't activate him"): choosing Active for a Trainer with no course opens the course tick list first; "Save courses and activate" links the
// ticked courses (staff_courses_set) and only then activates. Cancel leaves them Inactive. The database refuses a Trainer without a course too.
// rule-policy: technical trainer-status-courses 2026-12-09 owner (TRAINER-STATUS-COURSES): status drop-down and course picker; the database decides. No configurable value.
import { useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { adminDeactivateStaff, adminReactivateStaff } from "@/lib/staffApi";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";
import { forgetCourseTrainers, staffCoursesGet, staffCoursesSet } from "@/pages/admin/lib/courseTrainers";
import { CoursesMultiSelect } from "@/pages/admin/lib/courseTrainersUi";
import SearchableSelect from "@/components/ui/SearchableSelect";

const NEEDS_COURSES = /Pick the courses this trainer teaches/;

export default function StaffStatusPick({ id, name, status, isTrainer, onDone, onError, size = "sm" }: {
  id: string; name?: string; status: string; /** Known to be a Trainer: courses are checked before activating. */ isTrainer?: boolean;
  onDone: (message: string) => void; onError: (message: string) => void; size?: "sm" | "md";
}) {
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<{ ids: string[]; suggested: string[] } | null>(null);
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [pickError, setPickError] = useState("");

  const openPicker = async () => {
    const [mine, list] = await Promise.all([staffCoursesGet(id).catch(() => []), courses.length ? Promise.resolve(courses) : rto<RtoCourse[]>("course_list").catch(() => [] as RtoCourse[])]);
    setCourses(list); setPickError("");
    setPick({ ids: mine.filter((c) => c.status === "confirmed").map((c) => c.courseId), suggested: mine.filter((c) => c.status === "suggested").map((c) => c.courseId) });
  };
  const activate = () => adminReactivateStaff(id, "").then(() => onDone(`${name ?? "They"} ${name ? "is" : "are"} active again.`));

  const change = async (next: string) => {
    if (next === status) return;
    setBusy(true);
    try {
      // INACTIVE-PULLED (owner 2026-12-09): an inactive trainer is taken off their courses and upcoming classes (the database does it).
      if (next === "inactive") {
        if (!window.confirm(`Make ${name ?? "this person"} inactive?${isTrainer ? " They are taken off all their courses and out of every upcoming class (those classes show \"No trainer\" until one is picked)." : ""} Past classes keep them.`)) return;
        await adminDeactivateStaff(id, ""); onDone(isTrainer ? "Marked inactive, and taken off their courses and upcoming classes." : "Marked inactive."); return;
      }
      if (isTrainer) {
        const mine = await staffCoursesGet(id).catch(() => []);
        if (!mine.some((c) => c.status === "confirmed")) { await openPicker(); return; }
      }
      await activate();
    } catch (e) {
      const m = e instanceof Error ? e.message : "That could not be done.";
      if (NEEDS_COURSES.test(m)) await openPicker(); else onError(m);
    } finally { setBusy(false); }
  };
  const saveAndActivate = async () => {
    if (!pick?.ids.length) { setPickError("Tick at least one course this trainer teaches."); return; }
    setBusy(true); setPickError("");
    try { await staffCoursesSet(id, pick.ids, "manual"); forgetCourseTrainers(); await activate(); setPick(null); }
    catch (e) { setPickError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(false); }
  };

  const text = size === "md" ? "text-sm" : "text-xs";
  return <>
    <SearchableSelect aria-label="Status" value={status} disabled={busy} onChange={(e) => void change(e.target.value)} data-testid={`staff-status-${id}`}
      className={`cursor-pointer rounded-full border px-2.5 py-1 font-semibold ${text} ${status === "active" ? "border-accent-300 bg-accent-50 text-accent-900" : "border-background-300 bg-background-100 text-foreground-700"}`}>
      <option value="active">Active</option><option value="inactive">Inactive</option>
    </SearchableSelect>
    {pick ? <Modal open title={`Courses ${name ? `${name} teaches` : "this trainer teaches"}`} width="max-w-lg" closable={!busy} onClose={() => { if (!busy) setPick(null); }}
      footer={<><Button variant="outline" disabled={busy} onClick={() => setPick(null)}>Cancel (stay inactive)</Button>
        <Button disabled={busy || !pick.ids.length} onClick={() => void saveAndActivate()} data-testid="staff-status-courses-save">{busy ? "Saving…" : "Save courses and activate"}</Button></>}>
      <p className="mb-2 text-sm text-foreground-700">A trainer is activated only with the courses they teach. Tick at least one: they can then be put on those courses' classes and batches (CoE, VoE, catch-up), and on no other course.</p>
      {pickError ? <p role="alert" className="mb-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{pickError}</p> : null}
      <CoursesMultiSelect courses={courses} value={pick.ids} onChange={(ids) => setPick({ ...pick, ids })} suggested={pick.suggested} disabled={busy} emptyNote="None ticked: pick at least one" />
    </Modal> : null}
  </>;
}
