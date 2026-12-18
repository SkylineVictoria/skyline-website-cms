// ENROL-IN-BATCH, short form (STUDENT-PLACE screens, owner 2026-12-16: "a short Assign drawer"; "everything follows the master").
// Add to batch: the student's missing AVETMISS details and USI first (the database refuses a placement without them), the course and
// CoE / VoE side, then the one placement form (StudentPlace: student_start_options -> student_place -> student_timeline).
// rule-policy: technical student-place-screens 2026-12-16 owner (STUDENT-PLACE): layout and wording only; the database checks every rule; no configurable value.
import { useContext, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ToastContext } from "@/pages/admin/components/toastContext";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { friendlyDbError } from "@/pages/admin/lib/rto";
import StudentAvetmissPanel from "@/pages/admin/components/avetmiss/StudentAvetmissPanel";
import UsiPanel from "@/components/shared/application-form/UsiPanel";
import StudentPlace from "@/pages/admin/components/StudentPlace";
import SearchableSelect from "@/components/ui/SearchableSelect";

// rule-policy: technical missing-fill-in 2026-12-03 owner (MISSING-FILL-IN): the missing items kept on the Profile, not in the AVETMISS panel; wording only, no configurable value.
const PROFILE_ONLY = ["name", "date of birth", "street", "suburb", "postcode", "state", "residency"];

interface Side { groupId: string | null; courseId: string; calendar: "coe" | "voe"; hasPrereq: boolean }
interface Student { studentId: string; calendar: "coe" | "voe"; courses: string[]; applications: string[]; missing: string[];
  chosen?: Record<string, { calendar: "coe" | "voe" | null; start: string | null; prereq: string | null }> }
interface Options { canDirect: boolean; students: Student[]; sides: Side[] }
interface Course { id: string; code: string; name: string }
type App = { id: string; status: string; reference: string | null; courses: string[] };

export default function EnrolInBatch({ studentId, onDone, onProfile, open: opened, onClose, start }: { studentId: string; onDone?: () => void; onProfile?: () => void;
  /** Opened from Cohorts with the course (and the batch / start picked there) already chosen. */
  start?: { courseId: string; regular?: string | null; prereq?: string | null; room?: string | null; trainer?: string | null; batch?: string | null; newBatch?: boolean };
  /** kept for callers */
  imported?: boolean;
  /** Opened from outside: no button of its own; onClose when it closes. */
  open?: boolean; onClose?: () => void }) {
  const [ownOpen, setOwnOpen] = useState(false);
  const toast = useContext(ToastContext);
  const open = opened ?? ownOpen;
  const setOpen = (v: boolean) => { if (opened === undefined) setOwnOpen(v); else if (!v) onClose?.(); };
  const [options, setOptions] = useState<Options | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseId, setCourseId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [placed, setPlaced] = useState(false);
  const [checking, setChecking] = useState(false);

  // ENROL-USI-FIRST (owner 2026-12-08): the Registry-verified USI is checked when the drawer opens.
  const [usiBlock, setUsiBlock] = useState(false);
  const [usiValue, setUsiValue] = useState("");
  const [usiChecking, setUsiChecking] = useState(false);
  const checkUsi = async () => {
    setUsiChecking(true);
    try {
      const [need, ok, det] = await Promise.all([
        supabase.rpc("student_usi_needs_verified", { p_student: studentId }),
        supabase.rpc("student_usi_verified", { p_student: studentId }),
        supabase.from("enrollment_students").select("usi:details->>usi_number").eq("id", studentId).maybeSingle(),
      ]);
      setUsiBlock(need.data === true && ok.data !== true);
      setUsiValue(((det.data as { usi: string | null } | null)?.usi ?? "").trim());
    } finally { setUsiChecking(false); }
  };
  useEffect(() => { if (open) void checkUsi(); else setUsiBlock(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening / student
  }, [open, studentId]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setOptions(null); setError(""); setPlaced(false);
    void supabase.rpc("intake_enrol_options").then(async ({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(friendlyDbError(e)); return; }
      const o = data as Options;
      const ids = [...new Set(o.sides.map((s) => s.courseId))];
      const { data: cs } = ids.length ? await supabase.from("cms_courses").select("id, code, name").in("id", ids) : { data: [] };
      if (!live) return;
      setCourses(((cs ?? []) as Course[]).sort((a, b) => a.code.localeCompare(b.code)));
      setOptions(o);
      const st = o.students.find((s) => s.studentId === studentId);
      const known = (st?.courses ?? []).find((c) => o.sides.some((s) => s.courseId === c));
      setCourseId(start?.courseId && o.sides.some((x) => x.courseId === start.courseId) ? start.courseId : known ?? "");
    });
    return () => { live = false; };
  }, [open, studentId, start?.courseId]);
  const recheck = async () => {
    setChecking(true);
    const { data } = await supabase.rpc("intake_enrol_options");
    setChecking(false);
    if (data) setOptions(data as Options);
  };
  const st = options?.students.find((s) => s.studentId === studentId);

  // ENROL-SETS-ACTIVE (owner 2026-12-05): the application of the course becomes Active after placing (a warning, not a block).
  const [apps, setApps] = useState<App[] | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    void supabase.from("enrollment_applications").select("id, status, reference, created_at, enrollment_application_courses!enrollment_application_courses_application_id_fkey(course_id)").eq("student_id", studentId)
      .order("created_at", { ascending: false }).then(({ data }) => {
        if (live) setApps(((data ?? []) as { id: string; status: string; reference: string | null; enrollment_application_courses: { course_id: string }[] | null }[])
          .map((a) => ({ id: a.id, status: a.status, reference: a.reference, courses: (a.enrollment_application_courses ?? []).map((c) => c.course_id) })));
      });
    return () => { live = false; };
  }, [open, studentId]);
  const app = (apps ?? []).find((a) => !!courseId && a.courses.includes(courseId)) ?? (apps ?? [])[0];
  const draft = !!app && app.status === "draft";
  const toActive = !!app && !draft && !["active", "completed", "withdrawn", "rejected"].includes(app.status);

  // the side: the student's calendar; a VoE student may join a CoE or VoE batch (VOE-MIX-SIDES)
  const stCal = (courseId && st?.chosen?.[courseId]?.calendar) || st?.calendar || "voe";
  const [pickSide, setPickSide] = useState<"coe" | "voe" | null>(null);
  useEffect(() => { setPickSide(null); }, [courseId, studentId]);
  const cal: "coe" | "voe" = stCal === "voe" ? (pickSide ?? "voe") : stCal;
  const side = options?.sides.find((s) => s.courseId === courseId && s.calendar === cal);
  const sideOn = (c: "coe" | "voe") => !!options?.sides.some((s) => s.courseId === courseId && s.calendar === c);

  // NO-INTAKE-UNTIL-STUDENT (owner 2026-12-12): the side's intake is made once a student is being placed on it.
  const [madeGroup, setMadeGroup] = useState<Record<string, string>>({});
  const sideKey = side ? `${side.courseId}|${side.calendar}` : "";
  const groupId = side ? side.groupId ?? madeGroup[sideKey] ?? null : null;
  useEffect(() => {
    if (!open || !side || side.groupId || madeGroup[sideKey] || st?.missing.length || usiBlock) return;
    let live = true;
    void supabase.rpc("course_side_group", { p_course: side.courseId, p_cal: side.calendar }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(friendlyDbError(e)); return; }
      if (!data) { setError("This course's intake cannot be made yet: finish the course setup (master calendar and its hours a week) first."); return; }
      setMadeGroup((m) => ({ ...m, [sideKey]: data as string }));
    });
    return () => { live = false; };
  }, [open, side, sideKey, madeGroup, st?.missing.length, usiBlock]);

  const course = courses.find((c) => c.id === courseId);
  const studentCourses = courses.filter((c) => (st?.courses ?? []).includes(c.id));
  const noApp = !!st && !!courseId && !st.applications.includes(courseId) && !options?.canDirect;
  const ready = !!st && !st.missing.length && !usiBlock && !!side && !!groupId && !noApp;

  const afterPlace = async (message: string) => {
    let activated = "";
    if (toActive && app) {
      // rule-policy: technical student-place-screens 2026-12-16 owner (STUDENT-PLACE): placing a student whose application is not Active sets it to Active, without email.
      const { error: ae } = await supabase.rpc("change_application_status", { p_application: app.id, p_action: "set_active", p_payload: { notify: false, note: "Enrolled in a batch (Add to batch)" } });
      activated = ae ? ` The application ${app.reference ?? ""} was not set to Active: ${friendlyDbError(ae)}` : ` Application ${app.reference ?? ""} is now Active.`;
    }
    setPlaced(true);
    toast?.push(`${message}${activated}`, activated.includes("was not set") ? "info" : "success");
  };
  // the drawer stays open on the student's new timeline; the screen behind loads again when it is closed
  const close = () => { if (busy) return; setOpen(false); if (placed) onDone?.(); };

  return <>
    {opened === undefined ? <Button icon="ri-user-add-line" onClick={() => setOpen(true)}>Enrol in batch</Button> : null}
    <Modal closable={!busy} open={open} title="Add to batch" width="max-w-3xl" onClose={close}
      footer={<div className="flex justify-end"><Button variant="outline" disabled={busy} onClick={close}>{placed ? "Close" : "Cancel"}</Button></div>}>
      <div className="space-y-4 text-sm" data-testid="enrol-in-batch">
        {options === null && !error ? <LoadingState variant="spinner" label="Loading" /> : null}
        {options && !st ? <p className="rounded-lg border border-background-200 bg-background-100 p-3 text-foreground-700">Nothing to place: this student has no course waiting for a batch. Already placed? Use Change start / batch on their Qualification or in the batch&rsquo;s Students tab.</p> : null}
        {st ? <>
          <section className="rounded-xl border border-background-200 bg-background-50 p-3" data-testid="placement-course">
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-foreground-500">Course</p>
            {studentCourses.length > 1 || !courseId ? <SearchableSelect aria-label="Course" value={courseId} disabled={busy || placed} onChange={(e) => setCourseId(e.target.value)}
              className="w-full rounded-lg border border-background-300 bg-white px-3 py-2">
              <option value="">Pick the course…</option>
              {(studentCourses.length ? studentCourses : options?.canDirect ? courses : []).map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
            </SearchableSelect> : <p className="font-semibold text-foreground-950"><span className="mr-2 rounded-md bg-foreground-900 px-2 py-0.5 text-xs font-bold text-white">{course?.code || courseId}</span>{course?.name}</p>}
            {courseId && stCal === "voe" ? <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="placement-sides">
              <span className="text-xs text-foreground-600">A VoE student can join a CoE or VoE batch:</span>
              {/* // rule-policy: technical student-place-screens 2026-12-16 owner (STUDENT-PLACE): a VoE student can join a CoE or VoE batch; a side not set up is greyed out. */}
              {(["coe", "voe"] as const).map((v) => <button key={v} type="button" disabled={busy || placed || !sideOn(v)} aria-pressed={cal === v} onClick={() => setPickSide(v)}
                title={sideOn(v) ? undefined : `The ${v === "coe" ? "CoE" : "VoE"} side of this course is not set up yet.`} data-testid={`placement-side-regular-${v}`} className={`rounded-md border px-2.5 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${cal === v ? "border-primary-600 bg-primary-600 text-white" : "border-background-300 bg-white"}`}>{v === "coe" ? "CoE" : "VoE"}</button>)}
            </div> : null}
            {noApp ? <p className="mt-1 text-xs text-amber-800">The student needs an application for this course.</p> : null}
            {courseId && !side ? <p className="mt-1 text-xs text-amber-800">{course?.code ?? "This course"} has no {cal === "coe" ? "CoE" : "VoE"} side set up.</p> : null}
          </section>
          {/* // rule-policy: technical student-place-screens 2026-12-16 owner (STUDENT-PLACE): the application status warnings before placing (Draft stays Draft; others become Active). */}
          {toActive && app && !placed ? <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950" data-testid="enrol-sets-active">
            {/* // rule-policy: technical student-place-screens 2026-12-16 owner (STUDENT-PLACE): placing sets the application to Active (no email). */}
            <b>The application {app.reference ?? ""} is {app.status.replace(/_/g, " ")}.</b> Placing the student sets it to <b>Active</b> (no email to the student).</p>
            : draft && app && !placed ? <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950" data-testid="enrol-draft-application">
            <b>The application {app.reference ?? ""} is still a Draft.</b> It stays Draft until the student submits the wizard.</p> : null}
          {st.missing.length ? <section className="space-y-3" data-testid="enrol-missing">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950">
              <p className="font-semibold">Fill in {st.missing.length} missing detail{st.missing.length === 1 ? "" : "s"} first</p>
              <ul className="mt-1.5 flex flex-wrap gap-1.5">{st.missing.map((m) => <li key={m} className="rounded-full border border-amber-300 bg-white px-2 py-0.5 text-xs font-medium">{m}</li>)}</ul>
              {st.missing.some((m) => PROFILE_ONLY.some((x) => m.includes(x))) ? <p className="mt-2 text-xs">Name, date of birth, address and residency are on the student&rsquo;s Profile:{" "}
                {onProfile ? <button type="button" className="font-semibold text-primary-700 hover:underline" onClick={() => { setOpen(false); onProfile(); }}>open Profile &amp; applications</button>
                  : <Link to={`/admin/students/${studentId}`} className="font-semibold text-primary-700 hover:underline">open the student page</Link>}.</p> : null}
            </div>
            <div className="max-h-[55vh] overflow-y-auto rounded-lg border border-background-200 p-3"><StudentAvetmissPanel studentId={studentId} onSaved={() => void recheck()} /></div>
            {/* // rule-policy: technical student-place-screens 2026-12-16 owner (STUDENT-PLACE): missing AVETMISS details first, then a Valid USI, before placing. */}
            {checking ? <p className="text-xs text-foreground-500">Checking again…</p> : null}
          </section> : usiBlock ? <section className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-3" data-testid="enrol-usi-first">
            <p className="text-sm font-semibold text-red-800">Verify the student&rsquo;s USI before placing</p>
            <p className="text-xs text-red-900">AVETMISS needs a USI the USI Registry says is Valid.{usiValue ? <> The student&rsquo;s USI is <b>{usiValue}</b>.</> : " The student has no USI yet."}</p>
            {app ? <div className="rounded-md bg-white"><UsiPanel applicationId={app.id} usi={usiValue} onUsi={(v) => setUsiValue(v)} /></div> : <p className="text-xs text-red-900">No application found: verify the USI on their application first.</p>}
            <Button variant="outline" disabled={usiChecking} onClick={() => void checkUsi()}>{usiChecking ? "Checking…" : "Check again"}</Button>
          </section> : null}
          {ready && side && groupId ? <StudentPlace key={`${courseId}|${cal}|${groupId}`} studentId={studentId} courseId={courseId} side={cal} groupId={groupId}
            initialBatch={start?.batch ?? null} initialNew={!!start?.newBatch} initialStart={start?.prereq ?? start?.regular ?? null} fixedStart={st?.chosen?.[courseId]?.start ?? null} onBusy={setBusy}
            onSaved={(_r, m) => void afterPlace(m)} /> : null}
        </> : null}
        {error ? <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">{error}</div> : null}
      </div>
    </Modal>
  </>;
}
