// ENROL-IN-BATCH (owner, 2026-12-03: "Enrol in batch should look good; no application drop-down; the course read only; Starts on shows the
// upcoming Regular unit starts; with prerequisites the PreReq batch is picked first, and the Regular starts shown are only those after it
// ends; a Catch-up batch can't be picked here"). The student page's enrol dialog, on the same data and call as the Cohorts "Assign batch"
// popup (intake_enrol_options / intake_enrol_student): the student's calendar (CoE / VoE) is known, the course comes from their
// application or aXcelerate qualification, and only Regular / PreReq batch starts are offered.
import { useContext, useEffect, useMemo, useState } from "react";
import { ToastContext } from "@/pages/admin/components/toastContext";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { friendlyDbError } from "@/pages/admin/lib/rto";
import { Link } from "react-router-dom";
import StudentAvetmissPanel from "@/pages/admin/components/avetmiss/StudentAvetmissPanel";

// rule-policy: technical missing-fill-in 2026-12-03 owner (MISSING-FILL-IN): the missing items kept on the Profile, not in the AVETMISS panel; wording only, no configurable value.
const PROFILE_ONLY = ["name", "date of birth", "street", "suburb", "postcode", "state", "residency"];

interface Start { date: string; end?: string; units: string }
interface Side { groupId: string; courseId: string; calendar: "coe" | "voe"; regularStarts: Start[]; prereqStarts: Start[]; hasPrereq: boolean }
interface Student { studentId: string; calendar: "coe" | "voe"; courses: string[]; applications: string[]; missing: string[];
  chosen?: Record<string, { calendar: "coe" | "voe" | null; start: string | null; prereq: string | null }> }
interface Options { canDirect: boolean; students: Student[]; sides: Side[] }
interface Course { id: string; code: string; name: string }

// rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): the starts of the next 3 months offered (as ASSIGN-3-MONTHS); no configurable value.
const in3 = (from: string) => { const d = new Date(`${from}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 3); return d.toISOString().slice(0, 10); };
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** ENROL-PICK-BATCH (owner, 2026-12-05): a Regular / PreReq batch of the intake side, as intake_enrol_batches returns it. */
interface BatchUnit { code: string | null; name: string | null; start: string; end: string; cycle: number | null }
interface BatchSession { weekday: number; startTime: string; endTime: string; type?: string; room?: string | null; trainer?: string | null; unitCode?: string }
interface PickBatch { id: string; code: string; name: string; parallel: boolean; active: boolean; start: string | null; end: string | null; room: string | null;
  filled: number; allowed: number | null; upcoming: BatchUnit[]; week: BatchSession[] }
const WD = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" });
const full = (b: PickBatch) => b.allowed !== null && b.filled >= b.allowed;
const weekText = (w: BatchSession[]) => {
  // rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): one line per weekday with its class times; layout only, no configurable value.
  const days = [...new Set(w.map((x) => x.weekday))].sort((a, b) => a - b);
  return days.map((d) => `${WD[d] ?? d} ${[...new Set(w.filter((x) => x.weekday === d).map((x) => `${x.startTime}–${x.endTime}`))].join(", ")}`);
};

function BatchCards({ kind, batches, picked, onPick, disabled, onToggle, toggling }: { kind: "Regular" | "PreReq"; batches: PickBatch[]; picked: string;
  onPick: (id: string) => void; disabled: boolean; onToggle: (b: PickBatch, active: boolean) => void; toggling: string }) {
  // rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the admin picks the Regular / PreReq batch; Disabled only without students (database); wording and layout only, no configurable value.
  if (!batches.length) return <p className="text-xs text-foreground-500">This intake has no {kind} batch.</p>;
  return <div className="grid gap-2" data-testid={`enrol-batches-${kind.toLowerCase()}`}>{batches.map((b) => {
    // rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the admin picks the Regular / PreReq batch; Disabled only without students (database); wording and layout only, no configurable value.
    const can = b.active && !full(b);
    const on = picked === b.id;
    const rooms = [...new Set(b.week.map((x) => x.room).filter(Boolean))];
    // rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the admin picks the Regular / PreReq batch; Disabled only without students (database); wording and layout only, no configurable value.
    return <div key={b.id} className={`rounded-lg border-2 p-3 transition ${on ? "border-primary-500 bg-primary-50" : can ? "border-background-200" : "border-background-200 bg-background-100 opacity-80"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        {/* // rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the admin picks the Regular / PreReq batch; Disabled only without students (database); wording and layout only, no configurable value. */}
        <label className={`flex min-w-0 flex-1 items-start gap-2 ${can && !disabled ? "cursor-pointer" : "cursor-not-allowed"}`}>
          {/* // rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the admin picks the Regular / PreReq batch; Disabled only without students (database); wording and layout only, no configurable value. */}
          <input type="radio" name={`enrol-batch-${kind}`} checked={on} disabled={!can || disabled} onChange={() => onPick(b.id)} className="mt-1 accent-primary-600" />
          <span className="min-w-0">
            <b className="block text-sm text-foreground-950">{b.name}</b>
            <span className="block text-xs text-foreground-600">{b.code}{b.parallel ? " · second batch" : ""}{b.start ? ` · ${short(b.start)}${b.end ? ` – ${short(b.end)}` : ""}` : ""}{b.room ? ` · ${b.room}` : rooms.length ? ` · ${rooms.join(", ")}` : ""}</span>
          </span>
        </label>
        <div className="flex items-center gap-2">
          {/* // rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the admin picks the Regular / PreReq batch; Disabled only without students (database); wording and layout only, no configurable value. */}
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${full(b) ? "bg-red-100 text-red-800" : "bg-background-200 text-foreground-800"}`} title="Students in this batch / seats">
            <i className="ri-group-line mr-1" aria-hidden="true" />{b.filled}{b.allowed !== null ? ` / ${b.allowed}` : ""} student{b.filled === 1 ? "" : "s"}</span>
          {/* // rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the admin picks the Regular / PreReq batch; Disabled only without students (database); wording and layout only, no configurable value. */}
          <select aria-label={`${b.name} status`} value={b.active ? "active" : "disabled"} disabled={disabled || toggling === b.id}
            onChange={(e) => onToggle(b, e.target.value === "active")} data-testid="enrol-batch-status"
            className={`rounded-md border px-2 py-1 text-xs font-semibold ${b.active ? "border-green-300 bg-green-50 text-green-800" : "border-background-300 bg-background-100 text-foreground-700"}`}>
            <option value="active">Active</option>
            <option value="disabled" disabled={b.active && b.filled > 0}>Disabled{b.active && b.filled > 0 ? " (has students)" : ""}</option>
          </select>
        </div>
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">Next 3 units</p>
          {/* // rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the admin picks the Regular / PreReq batch; Disabled only without students (database); wording and layout only, no configurable value. */}
          {b.upcoming.length ? <ul className="mt-0.5 space-y-0.5 text-xs text-foreground-800">{b.upcoming.map((u, i) => <li key={i}>
            <b>{u.code ?? "Unit"}</b> <span className="text-foreground-600">{short(u.start)} – {short(u.end)}</span>{u.name ? <span className="block truncate text-foreground-500" title={u.name}>{u.name}</span> : null}</li>)}</ul>
            : <p className="text-xs text-foreground-500">No unit ahead.</p>}
        </div>
        <div>
          {/* // rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the admin picks the Regular / PreReq batch; Disabled only without students (database); wording and layout only, no configurable value. */}
          <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">Weekly schedule</p>
          {b.week.length ? <ul className="mt-0.5 space-y-0.5 text-xs text-foreground-800">{weekText(b.week).map((l) => <li key={l}>{l}</li>)}</ul>
            : <p className="text-xs text-foreground-500">No weekly times set.</p>}
        </div>
      </div>
      {/* // rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the admin picks the Regular / PreReq batch; Disabled only without students (database); wording and layout only, no configurable value. */}
      {/* ENROL-ACTIVATE-OR-CREATE (owner, 2026-12-07: "allow me to activate; if no batch exists, create the batch first, and once it's selected the
          student gets placed"): a disabled batch is activated here (its held classes come back when rooms and trainers are free), then picked. */}
      {/* // rule-policy: technical enrol-activate-or-create 2026-12-07 owner (ENROL-ACTIVATE-OR-CREATE): Enrol in batch can activate a disabled batch or open the new-batch form for the course; the server checks both. No configurable value. */}
      {!b.active ? <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-950">
        <span>Disabled: its classes are on hold. Activate it to enrol the student in it.</span>
        {/* // rule-policy: technical enrol-activate-or-create 2026-12-07 owner (ENROL-ACTIVATE-OR-CREATE): Enrol in batch can activate a disabled batch or open the new-batch form for the course; the server checks both. No configurable value. */}
        <button type="button" disabled={disabled || toggling === b.id} onClick={() => onToggle(b, true)} data-testid="enrol-batch-activate"
          className="rounded-md bg-primary-600 px-2.5 py-1 font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{toggling === b.id ? "Activating…" : "Activate this batch"}</button></div>
        : full(b) ? <p className="mt-1 text-xs text-red-700">Full: give it more seats in Cohorts, or pick another batch.</p> : null}
    </div>;
  })}</div>;
}

export default function EnrolInBatch({ studentId, onDone, onProfile, open: opened, onClose }: { studentId: string; onDone?: () => void; onProfile?: () => void;
  /** IMPORTED-ADD-TO-BATCH: kept for callers; since ENROL-SETS-ACTIVE every student is added with a warning and the application set to Active. */
  imported?: boolean;
  /** Opened from outside (the Students list's Assign batch): no button of its own; onClose when it closes. */
  open?: boolean; onClose?: () => void }) {
  const [ownOpen, setOwnOpen] = useState(false);
  const toast = useContext(ToastContext);
  const open = opened ?? ownOpen;
  const setOpen = (v: boolean) => { if (opened === undefined) setOwnOpen(v); else if (!v) onClose?.(); };
  const [options, setOptions] = useState<Options | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseId, setCourseId] = useState("");
  const [pre, setPre] = useState("");
  const [reg, setReg] = useState("");
  // ENROL-PICK-BATCH: the side's batches and the admin's pick
  const [batches, setBatches] = useState<{ regular: PickBatch[]; prerequisite: PickBatch[] } | null>(null);
  const [regBatch, setRegBatch] = useState("");
  const [preBatch, setPreBatch] = useState("");
  const [toggling, setToggling] = useState("");
  const [batchKey, setBatchKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  useEffect(() => {
    if (!open) return;
    let live = true;
    setOptions(null); setError(""); setDone(""); setPre(""); setReg("");
    // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value.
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
      const known = (st?.courses ?? []).find((c) => o.sides.some((s) => s.courseId === c && s.calendar === (st?.chosen?.[c]?.calendar ?? st?.calendar)));
      setCourseId(known ?? "");
    });
    return () => { live = false; };
  }, [open, studentId]);

  // MISSING-FILL-IN: after a detail is saved, the missing list is read again (the course and picks stay).
  const [checking, setChecking] = useState(false);
  const recheck = async () => {
    setChecking(true);
    // rule-policy: technical missing-fill-in 2026-12-03 owner (MISSING-FILL-IN): missing details filled in the dialog, then the list is read again; no configurable value.
    const { data } = await supabase.rpc("intake_enrol_options");
    setChecking(false);
    if (data) setOptions(data as Options);
  };
  const st = options?.students.find((s) => s.studentId === studentId);
  // ENROL-SETS-ACTIVE (owner, 2026-12-05: "Enrol in batch should change the application's status to Active: just give a warning to the admin
  // and allow"; replaces STUDENTS-APP-STATUS-ALL's block): the student's applications are read to warn which one becomes Active.
  type App = { id: string; status: string; reference: string | null; courses: string[] };
  const [apps, setApps] = useState<App[] | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    void supabase.from("enrollment_applications").select("id, status, reference, created_at, enrollment_application_courses(course_id)").eq("student_id", studentId)
      .order("created_at", { ascending: false }).then(({ data }) => {
        if (live) setApps(((data ?? []) as { id: string; status: string; reference: string | null; enrollment_application_courses: { course_id: string }[] | null }[])
          .map((a) => ({ id: a.id, status: a.status, reference: a.reference, courses: (a.enrollment_application_courses ?? []).map((c) => c.course_id) })));
      });
    return () => { live = false; };
  }, [open, studentId]);
  const cal = (courseId && st?.chosen?.[courseId]?.calendar) || st?.calendar || "voe";
  const known = !!st && st.courses.includes(courseId);
  const side = options?.sides.find((s) => s.courseId === courseId && s.calendar === cal);
  useEffect(() => {
    if (!open || !side) { setBatches(null); return; }
    let live = true;
    // rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the admin picks the Regular / PreReq batch; Disabled only without students (database); wording and layout only, no configurable value.
    void supabase.rpc("intake_enrol_batches", { p_group: side.groupId }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(friendlyDbError(e)); return; }
      const d = data as { regular: PickBatch[]; prerequisite: PickBatch[] };
      setBatches(d);
      const first = (l: PickBatch[]) => l.find((b) => b.active && !full(b))?.id ?? "";
      setRegBatch((cur) => (d.regular.some((b) => b.id === cur && b.active && !full(b)) ? cur : first(d.regular)));
      setPreBatch((cur) => (d.prerequisite.some((b) => b.id === cur && b.active && !full(b)) ? cur : first(d.prerequisite)));
    });
    return () => { live = false; };
  }, [open, side, batchKey]);
  const toggleBatch = async (b: PickBatch, active: boolean) => {
    setToggling(b.id); setError("");
    // rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the admin picks the Regular / PreReq batch; Disabled only without students (database); wording and layout only, no configurable value.
    const { error: e } = await supabase.rpc("batch_set_active", { p_batch: b.id, p_active: active });
    setToggling("");
    if (e) { const m = friendlyDbError(e); setError(m); toast?.push(`${b.name} was not changed: ${m}`, "error"); return; }
    toast?.push(`${b.name} is now ${active ? "Active" : "Disabled"}${active ? ": pick it and the start to place the student" : ""}.`, "success");
    setBatchKey((k) => k + 1);
  };
  const course = courses.find((c) => c.id === courseId);
  const today = todayIso();

  // PreReq first: the PreReq runs of the next 3 months (the next one when none); nothing preselected, the admin picks one.
  const pres = useMemo(() => {
    const all = side?.hasPrereq ? side.prereqStarts : [];
    const inWindow = all.filter((x) => x.date <= in3(today));
    return inWindow.length ? inWindow : all.slice(0, 1);
  }, [side, today]);
  const needsPre = pres.length > 0;
  const preStart = pres.find((x) => x.date === pre);
  // Regular: only the unit starts after the chosen PreReq run ends; the next 3 months from then (the next one when none).
  const regs = useMemo(() => {
    if (needsPre && !preStart) return [];
    const from = preStart?.end && preStart.end > today ? preStart.end : today;
    const all = (side?.regularStarts ?? []).filter((x) => x.date >= today && (!preStart?.end || x.date > preStart.end));
    const inWindow = all.filter((x) => x.date <= in3(from));
    return inWindow.length ? inWindow : all.slice(0, 1);
  }, [side, needsPre, preStart, today]);
  useEffect(() => { setReg(regs[0]?.date ?? ""); }, [regs]);

  // rule-policy: technical enrol-sets-active 2026-12-05 owner (ENROL-SETS-ACTIVE): the application of the course (else the latest) is set to Active after enrolling; Completed, Withdrawn and Rejected stay as they are; no configurable value.
  const app = (apps ?? []).find((a) => !!courseId && a.courses.includes(courseId)) ?? (apps ?? [])[0];
  // A Draft is never set Active here: the student submits the Student Application Wizard first (signature, AVETMISS check); the enrolment goes ahead.
  // rule-policy: technical enrol-sets-active 2026-12-05 owner (ENROL-SETS-ACTIVE): Draft never set Active (wizard first); Active / Completed / Withdrawn / Rejected unchanged; no configurable value.
  const draft = !!app && app.status === "draft";
  // rule-policy: technical enrol-sets-active 2026-12-05 owner (ENROL-SETS-ACTIVE): Draft never set Active (wizard first); Active / Completed / Withdrawn / Rejected unchanged; no configurable value.
  const toActive = !!app && !draft && !["active", "completed", "withdrawn", "rejected"].includes(app.status);
  const statusLabel = (v: string) => v.split("_").map((w, i) => (i ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(" ").replace(/^Coe /, "CoE / VoE ");
  const noApp = !!st && !!courseId && !st.applications.includes(courseId) && !options?.canDirect;
  // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): what blocks Enrol, as the database checks it; no configurable value.
  const why = !st ? "" : st.missing.length ? "" : !courseId ? "Pick the course." : noApp ? "The student needs an application for this course." : !side ? `${course?.code ?? "This course"} has no ${cal === "coe" ? "CoE" : "VoE"} batch yet.`
    // rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the admin picks the Regular / PreReq batch; Disabled only without students (database); wording and layout only, no configurable value.
    : batches && !regBatch ? "Pick an active Regular batch with a free seat." : needsPre && batches && batches.prerequisite.length > 0 && !preBatch ? "Pick an active PreReq batch with a free seat."
    : needsPre && !preStart ? "Pick the PreReq batch first." : !reg ? "No Regular start ahead." : "";

  const submit = async () => {
    if (!st || !side || why || st.missing.length) return;
    setBusy(true); setError("");
    // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value.
    const { data, error: e } = await supabase.rpc("intake_enrol_student", { p_group: side.groupId, p_student: studentId, p_regular_from: reg || null, p_prereq_from: preStart?.date ?? null,
      p_regular_batch: regBatch || null, p_prereq_batch: needsPre ? preBatch || null : null });
    setBusy(false);
    if (e) { setError(friendlyDbError(e)); return; }
    const r = data as { prerequisite?: number; regular?: number; nextCycle?: number; waiting?: number };
    const n = (r.regular ?? 0) + (r.nextCycle ?? 0);
    // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value.
    // ENROL-SETS-ACTIVE: the application moves to Active through the status rules' Set to Active move (Admin; logged in its history).
    let activated = "";
    if (toActive && app) {
      // rule-policy: technical enrol-sets-active 2026-12-05 owner (ENROL-SETS-ACTIVE): Set to Active after Enrol in batch, no email to the student; no configurable value.
      const { error: ae } = await supabase.rpc("change_application_status", { p_application: app.id, p_action: "set_active", p_payload: { notify: false, note: "Enrolled in a batch (Enrol in batch)" } });
      // rule-policy: technical enrol-sets-active 2026-12-05 owner (ENROL-SETS-ACTIVE): the result is shown; Draft never set Active (wizard first); Active / Completed / Withdrawn / Rejected unchanged; no configurable value.
      activated = ae ? ` The application ${app.reference ?? ""} was not set to Active: ${friendlyDbError(ae)}` : ` Application ${app.reference ?? ""} is now Active.`;
    }
    // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value.
    const msg = `Enrolled in the ${course?.code ?? ""} ${cal === "coe" ? "CoE" : "VoE"} batch: ${r.prerequisite ? `${r.prerequisite} PreReq unit${r.prerequisite === 1 ? "" : "s"}, then ` : ""}${n} Regular unit${n === 1 ? "" : "s"} from ${day(reg)}${r.waiting ? ` (${r.waiting} waiting for a later cycle)` : ""}.${activated}`;
    // ENROL-CLOSE-ON-DONE (owner, 2026-12-03: "close the popup once finished"): the dialog closes and the result shows as a message.
    // rule-policy: technical enrol-close-on-done 2026-12-03 owner (ENROL-CLOSE-ON-DONE): the dialog closes after enrolling; no configurable value.
    if (toast) { toast.push(msg, activated.includes("was not set") ? "info" : "success"); setOpen(false); } else setDone(msg);
    onDone?.();
  };

  const calBadge = <span className={`rounded-md px-2 py-0.5 text-xs font-bold text-white ${cal === "coe" ? "bg-primary-600" : "bg-sky-700"}`}>{cal === "coe" ? "CoE" : "VoE"}</span>;
  const option = (name: string, x: Start, checked: boolean, onPick: () => void, tag: string) =>
    // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value.
    <label key={x.date} className={`flex cursor-pointer items-start gap-3 rounded-lg border-2 px-3 py-2.5 transition ${checked ? "border-primary-500 bg-primary-50 shadow-sm" : "border-background-200 hover:border-primary-200 hover:bg-background-50"}`}>
      <input type="radio" name={name} checked={checked} onChange={onPick} disabled={busy || !!done} className="mt-1 accent-primary-600" />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2"><b className="text-sm text-foreground-950">{day(x.date)}</b>{x.end ? <span className="text-xs text-foreground-600">to {day(x.end)}</span> : null}
          <span className="rounded bg-background-200 px-1.5 py-px text-[10px] font-semibold uppercase text-foreground-700">{tag}</span></span>
        <span className="mt-0.5 block truncate text-xs text-foreground-600" title={x.units}>{x.units}</span>
      </span>
    </label>;
  const step = (n: number, title: string, note?: string) => <p className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-foreground-900">
    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary-600 text-[11px] font-bold text-white">{n}</span>{title}{note ? <span className="text-xs font-normal text-foreground-500">{note}</span> : null}</p>;

  return <>
    {/* // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value. */}
    {opened === undefined ? <Button icon="ri-user-add-line" onClick={() => setOpen(true)}>Enrol in batch</Button> : null}
    {/* // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value. */}
    <Modal closable={!busy} open={open} title="Enrol in batch" width={st?.missing.length ? "max-w-4xl" : "max-w-xl"} onClose={() => { if (!busy) setOpen(false); }}
      footer={<div className="flex items-center justify-between gap-3">
        <span className="text-xs text-amber-800">{done ? "" : why}</span>
        <div className="flex gap-2">
          <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>{done ? "Close" : "Cancel"}</Button>
          {/* // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value. */}
          {done || !st || st.missing.length ? null : <Button disabled={busy || !!why} onClick={() => void submit()}>{busy ? "Enrolling…" : "Enrol in batch"}</Button>}
        </div>
      </div>}>
      {/* // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value. */}
      <div className="space-y-4 text-sm" data-testid="enrol-in-batch">
        {options === null && !error ? <LoadingState variant="spinner" label="Loading batches" /> : null}
        {options && !st ? <p className="rounded-lg border border-background-200 bg-background-100 p-3 text-foreground-700">Nothing to place: this student has no course waiting for a batch. Either they are already in a batch (change it from the Qualification tab or the batch's Students tab), or every Qualification they have is withdrawn or completed.</p> : null}
        {st ? <>
          <div className="rounded-xl border border-background-200 bg-background-50 p-3">
            <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-foreground-500"><i className="ri-lock-line" aria-hidden="true" />Course</p>
            {known || (courseId && !options?.canDirect) ? <p className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-foreground-900 px-2 py-0.5 text-xs font-bold text-white">{course?.code ?? "—"}</span>
              <span className="font-semibold text-foreground-950">{course?.name ?? ""}</span>{calBadge}</p>
              : <>
                <select aria-label="Course" value={courseId} disabled={busy || !!done} onChange={(e) => { setCourseId(e.target.value); setPre(""); }}
                  className="w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm">
                  <option value="">Pick the course…</option>
                  {courses.filter((c) => options?.sides.some((s) => s.courseId === c.id && s.calendar === cal)).map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
                </select>
                {/* // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value. */}
                <p className="mt-1 text-xs text-foreground-500">The student has no application or aXcelerate qualification naming a course. {calBadge}</p></>}
          </div>

          {/* MISSING-FILL-IN (owner, 2026-12-03: "instead of a warning, show every missing item and let the admin fill them in, then assign the batch"):
              the student's AVETMISS details are edited right here; after each save the list is checked again and Enrol in batch appears once it is empty. */}
          {/* // rule-policy: technical missing-fill-in 2026-12-03 owner (MISSING-FILL-IN): missing details filled in the dialog, then the list is read again; no configurable value. */}
          {/* // rule-policy: technical enrol-sets-active 2026-12-05 owner (ENROL-SETS-ACTIVE): a warning, not a block; wording only, no configurable value. */}
          {toActive && app ? <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950" data-testid="enrol-sets-active">
            <i className="ri-error-warning-line mr-1 text-amber-600" aria-hidden="true" /><b>The application {app.reference ?? ""} is {statusLabel(app.status)}.</b> Enrolling in the batch sets it to <b>Active</b> (no email to the student).</p>
            // rule-policy: technical enrol-sets-active 2026-12-05 owner (ENROL-SETS-ACTIVE): a Draft stays Draft (wizard first); a warning, not a block; wording only, no configurable value.
            : draft && app ? <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950" data-testid="enrol-draft-application">
            <i className="ri-error-warning-line mr-1 text-amber-600" aria-hidden="true" /><b>The application {app.reference ?? ""} is still a Draft.</b> You can enrol the student in the batch now; the application stays Draft until the student submits the Student Application Wizard, then set it to Active from Application status.</p> : null}
          {/* // rule-policy: technical missing-fill-in 2026-12-03 owner (MISSING-FILL-IN): missing details filled in the dialog, then the list is read again; no configurable value. */}
          {st.missing.length ? <section className="space-y-3" data-testid="enrol-missing">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950">
              <p className="font-semibold">Fill in {st.missing.length} missing detail{st.missing.length === 1 ? "" : "s"}, then assign the batch</p>
              <ul className="mt-1.5 flex flex-wrap gap-1.5">{st.missing.map((m) => <li key={m} className="rounded-full border border-amber-300 bg-white px-2 py-0.5 text-xs font-medium">
                <i className="ri-error-warning-line mr-1 text-amber-600" aria-hidden="true" />{m}</li>)}</ul>
              {st.missing.some((m) => PROFILE_ONLY.some((x) => m.includes(x))) ? <p className="mt-2 text-xs">Name, date of birth, address and residency are on the student&rsquo;s Profile:{" "}
                {onProfile ? <button type="button" className="font-semibold text-primary-700 hover:underline" onClick={() => { setOpen(false); onProfile(); }}>open Profile &amp; applications</button>
                  : <Link to={`/admin/students/${studentId}`} className="font-semibold text-primary-700 hover:underline">open the student page</Link>}.</p> : null}
            </div>
            <div className="max-h-[55vh] overflow-y-auto rounded-lg border border-background-200 p-3">
              <StudentAvetmissPanel studentId={studentId} onSaved={() => void recheck()} />
            </div>
            {checking ? <p className="text-xs text-foreground-500">Checking again…</p> : null}
          </section> : side ? <>
            {needsPre ? <section>
              {step(1, "PreReq batch", "pick the batch, then its run")}
              {batches ? <div className="mb-2"><BatchCards kind="PreReq" batches={batches.prerequisite} picked={preBatch} onPick={setPreBatch} disabled={busy || !!done} onToggle={(b, a) => void toggleBatch(b, a)} toggling={toggling} /></div> : null}
              {/* // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value. */}
              <div className="grid gap-2">{pres.map((x) => option("enrol-pre", x, pre === x.date, () => setPre(x.date), "PreReq"))}</div>
            </section> : null}
            <section>
              {/* // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value. */}
              {step(needsPre ? 2 : 1, "Regular batch", "pick the batch, then the start")}
              {batches ? <div className="mb-2"><BatchCards kind="Regular" batches={batches.regular} picked={regBatch} onPick={setRegBatch} disabled={busy || !!done} onToggle={(b, a) => void toggleBatch(b, a)} toggling={toggling} /></div> : <LoadingState variant="spinner" label="Loading batches" />}
              {/* // rule-policy: technical enrol-activate-or-create 2026-12-07 owner (ENROL-ACTIVATE-OR-CREATE): Enrol in batch can activate a disabled batch or open the new-batch form for the course; the server checks both. No configurable value. */}
              {batches && !done && !batches.regular.some((b) => b.active && !full(b)) ? <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-xs" data-testid="enrol-create-batch">
                <span className="text-primary-900">{batches.regular.length ? "No active Regular batch with a free seat." : "This intake has no Regular batch yet."} Create one first{batches.regular.some((b) => !b.active) ? " (or activate the one above)" : ""}; then refresh and pick it to place the student.</span>
                <span className="flex gap-1.5">
                  <a href={`/admin/lms/cohorts?newBatch=${encodeURIComponent(side.courseId)}&cal=${side.calendar}`} target="_blank" rel="noreferrer"
                    className="rounded-md bg-primary-600 px-2.5 py-1 font-semibold text-white hover:bg-primary-700"><i className="ri-add-line mr-0.5" aria-hidden="true" />Create a Regular batch</a>
                  <button type="button" onClick={() => setBatchKey((k) => k + 1)} className="rounded-md border border-primary-300 bg-white px-2.5 py-1 font-semibold text-primary-800 hover:bg-primary-100">
                    <i className="ri-refresh-line mr-0.5" aria-hidden="true" />Refresh batches</button></span>
              </div> : null}
              {/* // rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the admin picks the Regular / PreReq batch; Disabled only without students (database); wording and layout only, no configurable value. */}
              <p className="mb-1.5 text-xs font-semibold text-foreground-700">Start {preStart?.end ? `(after the PreReq ends ${day(preStart.end)})` : "(the upcoming unit starts)"}</p>
              {needsPre && !preStart ? <p className="rounded-lg border border-dashed border-background-300 px-3 py-4 text-center text-xs text-foreground-500">Pick the PreReq batch above: the Regular starts after it ends show here.</p>
                // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value.
                : regs.length ? <div className="grid max-h-72 gap-2 overflow-y-auto pr-1">{regs.map((x) => option("enrol-reg", x, reg === x.date, () => setReg(x.date), "Regular"))}</div>
                : <p className="text-xs text-foreground-500">No Regular start ahead: use Keep running on the course's batches in Cohorts.</p>}
            </section>
            {/* // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value. */}
            <p className="text-xs text-foreground-500"><i className="ri-information-line mr-1" aria-hidden="true" />Catch-up batches are not offered here: add one from the student's units once they are enrolled.</p>
          </> : null}
        </> : null}
        {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">{error}</p> : null}
        {/* // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value. */}
        {done ? <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-green-800">{done}</p> : null}
      </div>
    </Modal>
  </>;
}
