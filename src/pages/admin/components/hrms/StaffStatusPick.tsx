// EMPLOYEES-TEACHES-STATUS (owner 2026-12-09): an Active / Inactive drop-down for an employee (hr_admin_staff_deactivate / _activate).
// TRAINER-STATUS-COURSES (owner 2026-12-09: "Trainirs status must be drop-down before activating trainor we must select subject he teaches or
// don't activate him"): choosing Active for a Trainer with no course opens the course tick list first; "Save courses and activate" links the
// ticked courses (staff_courses_set) and only then activates. Cancel leaves them Inactive. The database refuses a Trainer without a course too.
// rule-policy: technical trainer-status-courses 2026-12-09 owner (TRAINER-STATUS-COURSES): status drop-down and course picker; the database decides. No configurable value.
import { useState } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { Button } from "@/pages/admin/components/ui";
import { adminReactivateStaff } from "@/lib/staffApi";
import DeactivateStaff from "@/components/staff/DeactivateStaff";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";
import { forgetCourseTrainers, staffCoursesGet, staffCoursesSet } from "@/pages/admin/lib/courseTrainers";
import { CoursesMultiSelect } from "@/pages/admin/lib/courseTrainersUi";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { JobTypeField } from "./JobType";

const NEEDS_COURSES = /Pick the courses this trainer teaches/;
// HR-CASUAL-LEAVE (owner 2026-12-30): nobody is made active without a job type; it is asked here when they have none.
const NEEDS_TYPE = /Choose their job type/;

interface Props { id: string; name?: string; status: string; /** Known to be a Trainer: courses are checked before activating. */ isTrainer?: boolean; onDone: (message: string) => void; onError: (message: string) => void }
/** The change itself, and the drawers it needs. */
function useStatusChange({ id, name, status, isTrainer, onDone, onError }: Props, onStop?: () => void) {
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<{ ids: string[]; suggested: string[] } | null>(null);
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [pickError, setPickError] = useState("");
  const [leaving, setLeaving] = useState(false);
  const [needType, setNeedType] = useState(false), [type, setType] = useState(""), [typeError, setTypeError] = useState("");

  const openPicker = async () => {
    const [mine, list] = await Promise.all([staffCoursesGet(id).catch(() => []), courses.length ? Promise.resolve(courses) : rto<RtoCourse[]>("course_list").catch(() => [] as RtoCourse[])]);
    setCourses(list); setPickError(""); setNeedType(false);
    setPick({ ids: mine.filter((c) => c.status === "confirmed").map((c) => c.courseId), suggested: mine.filter((c) => c.status === "suggested").map((c) => c.courseId) });
  };
  const activate = () => adminReactivateStaff(id, "", type).then(() => { setNeedType(false); onDone(`${name ?? "They"} ${name ? "is" : "are"} active again.`); });

  const change = async (next: string) => {
    if (next === status) return;
    // INACTIVE-PULLED (owner 2026-12-09): an inactive trainer is taken off their courses and upcoming classes (the database does it).
    if (next === "inactive") { setLeaving(true); return; }
    setBusy(true);
    try {
      if (isTrainer) {
        const mine = await staffCoursesGet(id).catch(() => []);
        if (!mine.some((c) => c.status === "confirmed")) { await openPicker(); return; }
      }
      await activate();
    } catch (e) {
      const m = e instanceof Error ? e.message : "That could not be done.";
      if (NEEDS_COURSES.test(m)) await openPicker(); else if (NEEDS_TYPE.test(m)) setNeedType(true); else if (needType) setTypeError(m); else onError(m);
    } finally { setBusy(false); }
  };
  const saveAndActivate = async () => {
    if (!pick?.ids.length) { setPickError("Tick at least one course this trainer teaches."); return; }
    setBusy(true); setPickError("");
    try { await staffCoursesSet(id, pick.ids, "manual"); forgetCourseTrainers(); await activate(); setPick(null); }
    catch (e) { const m = e instanceof Error ? e.message : "Not saved."; if (NEEDS_TYPE.test(m)) { setPick(null); setNeedType(true); } else setPickError(m); }
    finally { setBusy(false); }
  };

  const stop = (close: () => void) => () => { close(); onStop?.(); };
  const drawers = <>
    {needType ? <Modal open title={`Make ${name ?? "this person"} active?`} width="max-w-md" closable={!busy} onClose={() => { if (!busy) stop(() => setNeedType(false))(); }}
      footer={<><Button variant="outline" disabled={busy} onClick={stop(() => setNeedType(false))}>Cancel</Button><Button disabled={busy || !type} title={type ? undefined : "Choose the job type first"} onClick={() => { setTypeError(""); void change("active"); }} data-testid="staff-status-type-save">{busy ? "Saving…" : "Make active"}</Button></>}>
      <p className="mb-3 text-sm text-foreground-700">Everybody who works here has a job type. It decides which leave they build up, and it goes to Xero.</p>
      <JobTypeField value={type} disabled={busy} onChange={setType} testId="staff-status-type" />
      {typeError ? <p role="alert" className="mt-2 rounded-md border border-background-300 bg-background-100 px-3 py-2 text-sm text-foreground-950">{typeError}</p> : null}</Modal> : null}
    {leaving ? <DeactivateStaff id={id} name={name} isTrainer={isTrainer} onClose={stop(() => setLeaving(false))} onDone={(m) => { setLeaving(false); onDone(m); }} /> : null}
    {pick ? <Modal open title={`Courses ${name ? `${name} teaches` : "this trainer teaches"}`} width="max-w-lg" closable={!busy} onClose={() => { if (!busy) stop(() => setPick(null))(); }}
      footer={<><Button variant="outline" disabled={busy} onClick={stop(() => setPick(null))}>Cancel (stay inactive)</Button>
        <Button disabled={busy || !pick.ids.length} onClick={() => void saveAndActivate()} data-testid="staff-status-courses-save">{busy ? "Saving…" : "Save courses and activate"}</Button></>}>
      <p className="mb-2 text-sm text-foreground-700">A trainer is activated only with the courses they teach. Tick at least one: they can then be put on those courses' classes and batches (CoE, VoE, catch-up), and on no other course.</p>
      {pickError ? <p role="alert" className="mb-2 rounded-md border border-background-300 bg-background-100 px-3 py-2 text-sm text-foreground-950">{pickError}</p> : null}
      <CoursesMultiSelect courses={courses} value={pick.ids} onChange={(ids) => setPick({ ...pick, ids })} suggested={pick.suggested} disabled={busy} emptyNote="None ticked: pick at least one" />
    </Modal> : null}
  </>;
  return { change, busy, drawers, asking: leaving || !!pick || needType };
}

export default function StaffStatusPick({ size = "sm", ...props }: Props & { size?: "sm" | "md" }) {
  const { change, busy, drawers } = useStatusChange(props), { id, status } = props;
  return <>
    <SearchableSelect aria-label="Status" value={status} disabled={busy} onChange={(e) => void change(e.target.value)} data-testid={`staff-status-${id}`}
      className={`cursor-pointer rounded-full border px-2.5 py-1 font-semibold ${size === "md" ? "text-sm" : "text-xs"} ${status === "active" ? "border-accent-300 bg-accent-50 text-accent-900" : "border-background-300 bg-background-100 text-foreground-700"}`}>
      <option value="active">Active</option><option value="inactive">Inactive</option>
    </SearchableSelect>{drawers}</>;
}

/** The same change from a menu (HR-PEOPLE-CLEAR): making somebody inactive asks what happens to their work, making them active asks once. */
export function StaffStatusChange({ onClose, ...props }: Props & { onClose: () => void }) {
  const { change, busy, drawers, asking } = useStatusChange({ ...props, onError: (m) => { onClose(); props.onError(m); } }, onClose), who = props.name ?? "this person";
  if (props.status === "active") return <DeactivateStaff id={props.id} name={props.name} isTrainer={props.isTrainer} onClose={onClose} onDone={props.onDone} />;
  return <>{drawers}{asking ? null : <Modal open title={`Make ${who} active?`} width="max-w-md" closable={!busy} onClose={onClose} footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={() => void change("active")} data-testid="staff-status-confirm">{busy ? "Saving…" : "Make active"}</Button></>}>
    <p className="text-sm text-foreground-700">They can be put on classes, punch in and be paid again. Their record and documents are as they were.</p></Modal>}</>;
}
