// ENROL-IN-BATCH (owner, 2026-12-03: "Enrol in batch should look good; no application drop-down; the course read only; Starts on shows the
// upcoming Regular unit starts; with prerequisites the PreReq batch is picked first, and the Regular starts shown are only those after it
// ends; a Catch-up batch can't be picked here"). The student page's enrol dialog, on the same data and call as the Cohorts "Assign batch"
// popup (intake_enrol_options / intake_enrol_student): the student's calendar (CoE / VoE) is known, the course comes from their
// application or aXcelerate qualification, and only Regular / PreReq batch starts are offered.
import BatchWeekCalendar from "@/pages/admin/components/BatchWeekCalendar";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Drawer } from "@/pages/admin/components/rto/shared";
import { ToastContext } from "@/pages/admin/components/toastContext";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { friendlyDbError } from "@/pages/admin/lib/rto";
import { Link } from "react-router-dom";
import StudentAvetmissPanel from "@/pages/admin/components/avetmiss/StudentAvetmissPanel";
import EnrolAnyway from "@/pages/admin/components/EnrolAnyway";
import { pausedRefusal } from "@/pages/admin/lib/enrolmentPause";
import UsiPanel from "@/components/shared/application-form/UsiPanel";
import { usePlacement, prereqLine, resourcesMissing, stepsFor, type ResBlock, type StepKey } from "@/pages/admin/lib/placement";
import { ConfirmStep, PrereqStep, ResourcesStep, StepPills, Timeline, UnitsStep } from "@/pages/admin/components/PlacementSteps";
import NewBatchSlotGrid from "@/pages/admin/lms/NewBatchSlotGrid";
import BackupHoursStep from "@/pages/admin/components/BackupHoursStep";
import { backupReady, NEW_BATCH, pickOf, ruleOn, ruleOut, type BackupClass, type BackupMode, type BackupRule, type BackupRules, type PrereqRunHours, type ShortUnit } from "@/pages/admin/lib/placement";
import { useSideHours, weekJsonWithStaff, weekShort } from "@/pages/admin/lib/batchWeek";
import type { WeekRow } from "@/pages/admin/lib/weekClasses";
import PlacementSchedule, { type SchedUnit, type SchedWeekRow } from "@/pages/admin/components/PlacementSchedule";

/** SCHEDULE-VIEW: a trainer / room name from a ResBlock (its day choices first). */
const staffName = (block: ResBlock | null | undefined, kind: "trainers" | "rooms", id: string | null | undefined) =>
  !id || !block ? null : (block.days?.flatMap((d) => d[kind]).find((o) => o.id === id)?.name ?? block[kind].find((o) => o.id === id)?.name ?? null);
const namedWeek = (rows: WeekRow[], block: ResBlock | null | undefined): SchedWeekRow[] =>
  rows.map((r) => ({ weekday: r.weekday, start: r.start, end: r.end, trainer: staffName(block, "trainers", r.trainerId), room: staffName(block, "rooms", r.roomId) }));

// rule-policy: technical missing-fill-in 2026-12-03 owner (MISSING-FILL-IN): the missing items kept on the Profile, not in the AVETMISS panel; wording only, no configurable value.
const PROFILE_ONLY = ["name", "date of birth", "street", "suburb", "postcode", "state", "residency"];

interface Start { date: string; end?: string; units: string }
interface Side { groupId: string | null; courseId: string; calendar: "coe" | "voe"; regularStarts: Start[]; prereqStarts: Start[]; hasPrereq: boolean }
interface Student { studentId: string; calendar: "coe" | "voe"; courses: string[]; applications: string[]; missing: string[];
  chosen?: Record<string, { calendar: "coe" | "voe" | null; start: string | null; prereq: string | null }> }
interface Options { canDirect: boolean; students: Student[]; sides: Side[] }
interface Course { id: string; code: string; name: string }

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

// ENROL-DEFAULT-BATCH (owner, 2026-12-07: "on Activate it should not run in a circle; tell the user no Regular batch with a timetable was
// found; if one is found select it by default; with more than one show them with a small calendar icon to see its schedule and students,
// in a drawer, not a popup; a disabled batch can't show the master calendar"): only an active Regular batch with a free seat and a weekly
// timetable is ready to take the student; the first ready one is picked; the others wait under "Not ready" with Activate.
// rule-policy: technical enrol-default-batch 2026-12-07 owner (ENROL-DEFAULT-BATCH): ready = active, a free seat and (Regular) a weekly timetable; layout and wording only, no configurable value.
const hasWeek = (b: PickBatch) => b.week.length > 0;
// rule-policy: technical enrol-default-batch 2026-12-07 owner (ENROL-DEFAULT-BATCH): ready = active, a free seat and (Regular) a weekly timetable; layout and wording only, no configurable value.
// BATCH-FULL-PREREQ-HOLD (owner, 2026-12-07: "before any student to start regular batch he must finish prereq batch"): a student with PreReq
// to finish holds no Regular seat yet, so a full Regular batch can be picked for them (they join it, or another with a free seat, once Competent).
// rule-policy: technical batch-full-prereq-hold 2026-12-07 owner (BATCH-FULL-PREREQ-HOLD): a full Regular batch can be picked while the PreReq comes first; no configurable value.
const ready = (b: PickBatch, needWeek: boolean, canWait = false) => b.active && (!full(b) || canWait) && (!needWeek || hasWeek(b));
// rule-policy: technical enrol-default-batch 2026-12-07 owner (ENROL-DEFAULT-BATCH): ready = active, a free seat and (Regular) a weekly timetable; layout and wording only, no configurable value.
const notReady = (b: PickBatch, needWeek: boolean, canWait = false) => (!b.active ? "Disabled" : full(b) && !canWait ? "Full" : needWeek && !hasWeek(b) ? "No timetable" : "");
type Note = { id: string; text: string; tone: "error" | "info" };

function BatchPicker({ kind, batches, picked, onPick, disabled, onActivate, toggling, onView, note, canWait = false }: { kind: "Regular" | "PreReq"; batches: PickBatch[]; picked: string;
  onPick: (id: string) => void; disabled: boolean; onActivate: (b: PickBatch) => void; toggling: string; onView: (b: PickBatch) => void; note: Note | null; canWait?: boolean }) {
  const needWeek = kind === "Regular";
  if (!batches.length) return <p className="text-xs text-foreground-500">This intake has no {kind} batch.</p>;
  const ok = batches.filter((b) => ready(b, needWeek, canWait));
  const rest = batches.filter((b) => !ready(b, needWeek, canWait));
  const row = (b: PickBatch) => {
    // rule-policy: technical enrol-default-batch 2026-12-07 owner (ENROL-DEFAULT-BATCH): ready = active, a free seat and (Regular) a weekly timetable; layout and wording only, no configurable value.
    const can = ready(b, needWeek, canWait);
    const on = picked === b.id;
    const why = notReady(b, needWeek, canWait) || (canWait && full(b) ? "Full · joins after PreReq if a seat frees" : "");
    return <div key={b.id}>
      <div className={`flex flex-wrap items-center gap-2 rounded-lg border-2 px-3 py-2 transition ${on ? "border-primary-500 bg-primary-50" : can ? "border-background-200 hover:border-primary-200" : "border-background-200 bg-background-100"}`}>
        <label className={`flex min-w-[12rem] flex-1 items-center gap-2 ${can && !disabled ? "cursor-pointer" : "cursor-not-allowed"}`}>
          {/* // rule-policy: technical enrol-default-batch 2026-12-07 owner (ENROL-DEFAULT-BATCH): ready = active, a free seat and (Regular) a weekly timetable; layout and wording only, no configurable value. */}
          <input type="radio" name={`enrol-batch-${kind}`} checked={on} disabled={!can || disabled} onChange={() => onPick(b.id)} className="accent-primary-600" />
          <span className="min-w-0">
            <b className="block break-words text-sm text-foreground-950">{b.name}</b>
            <span className="block break-words text-xs text-foreground-600" title={hasWeek(b) ? weekText(b.week).join(" · ") : undefined}>{b.code}{b.parallel ? " · second batch" : ""}{b.start ? ` · ${short(b.start)}${b.end ? ` – ${short(b.end)}` : ""}` : ""}{hasWeek(b) ? ` · ${weekText(b.week).join(" · ")}` : ""}</span>
          </span>
        </label>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${full(b) ? "bg-red-100 text-red-800" : "bg-background-200 text-foreground-800"}`} title="Students in this batch / seats">
          <i className="ri-group-line mr-1" aria-hidden="true" />{b.filled}{b.allowed !== null ? ` / ${b.allowed}` : ""}</span>
        {why ? <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">{why}</span> : null}
        {/* // rule-policy: technical enrol-default-batch 2026-12-07 owner (ENROL-DEFAULT-BATCH): a disabled batch is activated from its row; layout and wording only, no configurable value. */}
        {!b.active ? <button type="button" disabled={disabled || !!toggling} onClick={() => onActivate(b)} data-testid="enrol-batch-activate"
          className="shrink-0 rounded-md bg-primary-600 px-2 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{toggling === b.id ? "Activating…" : "Activate"}</button> : null}
        <button type="button" onClick={() => onView(b)} title="Schedule and students" aria-label={`${b.name}: schedule and students`} data-testid="enrol-batch-view"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-background-300 bg-white text-primary-700 hover:bg-primary-50"><i className="ri-calendar-2-line text-base" aria-hidden="true" /></button>
      </div>
      {note && note.id === b.id ? <p role={note.tone === "error" ? "alert" : "status"} className={`mt-1 rounded-md border px-2.5 py-1.5 text-xs ${note.tone === "error" ? "border-red-200 bg-red-50 text-red-800" : "border-amber-200 bg-amber-50 text-amber-950"}`}>{note.text}</p> : null}
    </div>;
  };
  return <div className="space-y-1.5" data-testid={`enrol-batches-${kind.toLowerCase()}`}>
    {ok.map(row)}
    {/* // rule-policy: technical enrol-default-batch 2026-12-07 owner (ENROL-DEFAULT-BATCH): more than one ready batch: the first is picked, the calendar icon compares them; wording only, no configurable value. */}
    {ok.length > 1 ? <p className="text-[11px] text-foreground-500"><i className="ri-information-line mr-1" aria-hidden="true" />{ok.length} {kind} batches can take the student: the first is picked. Open <i className="ri-calendar-2-line" aria-hidden="true" /> to see a batch&rsquo;s schedule and students.</p> : null}
    {rest.length ? <details open={!ok.length} className="rounded-lg border border-dashed border-background-300 px-2.5 py-1.5">
      {/* // rule-policy: technical enrol-default-batch 2026-12-07 owner (ENROL-DEFAULT-BATCH): ready = active, a free seat and (Regular) a weekly timetable; layout and wording only, no configurable value. */}
      <summary className="cursor-pointer text-xs font-semibold text-foreground-700">Not ready ({rest.length}): disabled, full{needWeek ? " or without a timetable" : ""}</summary>
      <div className="mt-1.5 space-y-1.5">{rest.map(row)}</div>
    </details> : null}
  </div>;
}

interface Member { enrolmentId: string; name: string; role: string; status: string; onBreak: boolean; waitingPrereq?: boolean }
// rule-policy: technical enrol-default-batch 2026-12-07 owner (ENROL-DEFAULT-BATCH): who is in the batch, as cohort_detail sends it; layout only, no configurable value.
const ROLE: Record<string, string> = { home: "Home batch", add_on: "Unit place", guest: "Guest" };

/** ENROL-DEFAULT-BATCH: a batch's weekly timetable, next units and students, in a drawer over the Enrol in batch dialog. */
function BatchView({ batch, onClose, onDisable, busy }: { batch: PickBatch | null; onClose: () => void; onDisable: (b: PickBatch) => void; busy: boolean }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [error, setError] = useState("");
  const id = batch?.id ?? "";
  useEffect(() => {
    if (!id) return;
    let live = true;
    setMembers(null); setError("");
    // rule-policy: technical enrol-default-batch 2026-12-07 owner (ENROL-DEFAULT-BATCH): who is in the batch, as cohort_detail sends it; layout only, no configurable value.
    void supabase.rpc("cohort_detail", { p_cohort: id }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(friendlyDbError(e)); setMembers([]); return; }
      const seen = new Map<string, Member>();
      for (const s of ((data as { students?: Member[] } | null)?.students ?? [])) if (!seen.has(s.enrolmentId)) seen.set(s.enrolmentId, s);
      setMembers([...seen.values()].sort((a, b) => a.name.localeCompare(b.name)));
    });
    return () => { live = false; };
  }, [id]);
  const rows = useMemo(() => [...(batch?.week ?? [])].sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime)), [batch]);
  return <Drawer open={!!batch} title={batch ? batch.name : ""} onClose={onClose} width="max-w-xl" zIndex="z-[100]"
    footer={batch ? <div className="flex items-center justify-between gap-2">
      <Link to={`/admin/lms/cohorts?batch=${encodeURIComponent(batch.id)}`} target="_blank" rel="noreferrer" className="text-sm font-semibold text-primary-700 hover:underline">
        <i className="ri-external-link-line mr-1" aria-hidden="true" />Open in Cohorts</Link>
      {/* // rule-policy: technical enrol-default-batch 2026-12-07 owner (ENROL-DEFAULT-BATCH): Disable only without students (database: batch_set_active); wording only, no configurable value. */}
      {batch.active ? <Button variant="outline" size="sm" disabled={busy || batch.filled > 0} title={batch.filled > 0 ? "Students are in this batch: move them first" : undefined} onClick={() => onDisable(batch)}>Disable this batch</Button> : null}
    </div> : undefined}>
    {batch ? <div className="space-y-4 text-sm" data-testid="enrol-batch-drawer">
      <p className="flex flex-wrap items-center gap-2 text-xs text-foreground-700">
        <span className="rounded-md bg-foreground-900 px-2 py-0.5 font-bold text-white">{batch.code}</span>
        {batch.start ? <span>{short(batch.start)}{batch.end ? ` – ${short(batch.end)}` : ""}</span> : null}
        {batch.room ? <span>· {batch.room}</span> : null}
        <span className={`rounded-full px-2 py-0.5 font-semibold ${batch.active ? "bg-green-100 text-green-800" : "bg-background-200 text-foreground-700"}`}>{batch.active ? "Active" : "Disabled"}</span>
        <span className="rounded-full bg-background-200 px-2 py-0.5 font-semibold">{batch.filled}{batch.allowed !== null ? ` / ${batch.allowed}` : ""} students</span></p>
      <section>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-foreground-500">Weekly timetable</h3>
        {rows.length ? <table className="w-full text-xs"><thead><tr className="text-left text-foreground-500"><th className="py-1 pr-2">Day</th><th className="pr-2">Time</th><th className="pr-2">Unit</th><th className="pr-2">Room</th><th>Trainer</th></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-background-200"><td className="py-1 pr-2 font-semibold">{WD[r.weekday] ?? r.weekday}</td><td className="pr-2">{r.startTime}–{r.endTime}</td>
            <td className="pr-2">{r.unitCode ?? "—"}</td><td className="pr-2">{r.room ?? "—"}</td><td>{r.trainer ?? "—"}</td></tr>)}</tbody></table>
          // rule-policy: technical enrol-default-batch 2026-12-07 owner (ENROL-DEFAULT-BATCH): without a weekly timetable the student can't be placed here; wording only, no configurable value.
          : <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-950">No weekly timetable: set this batch&rsquo;s week in Cohorts before placing a student in it.</p>}
      </section>
      <section>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-foreground-500">Next units</h3>
        {batch.upcoming.length ? <ul className="space-y-1 text-xs">{batch.upcoming.map((u, i) => <li key={i}><b>{u.code ?? "Unit"}</b> <span className="text-foreground-600">{short(u.start)} – {short(u.end)}</span>
          {u.name ? <span className="block text-foreground-500">{u.name}</span> : null}</li>)}</ul> : <p className="text-xs text-foreground-500">No unit ahead.</p>}
      </section>
      <section>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-foreground-500">Students enrolled{members ? ` (${members.length})` : ""}</h3>
        {members === null ? <LoadingState variant="spinner" label="Loading students" /> : error ? <p role="alert" className="text-xs text-red-700">{error}</p>
          : members.length ? <ul className="divide-y divide-background-200 rounded-lg border border-background-200">{members.map((m) => <li key={m.enrolmentId} className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
            <span className="font-semibold text-foreground-900">{m.name}</span>
            <span className="text-foreground-600">{ROLE[m.role] ?? m.role}{m.onBreak ? " · on a break" : ""}{m.waitingPrereq ? " · waiting for PreReq (no seat yet)" : ""}{m.status ? ` · ${m.status}` : ""}</span></li>)}</ul>
          : <p className="text-xs text-foreground-500">No student in this batch yet.</p>}
      </section>
    </div> : null}
  </Drawer>;
}

// CHECK-LOADER (owner 2026-12-15: "put proper loader while waiting plz"): while Next runs the trial timetable (every class of the new
// batch laid out against holidays, breaks and unit dates), the drawer is covered by a spinner that says what is being checked and for how long.
// rule-policy: technical check-loader 2026-12-15 owner (CHECK-LOADER): display only; no configurable value.
function CheckingOverlay() {
  const [sec, setSec] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setSec((n) => n + 1), 1000); return () => window.clearInterval(t); }, []);
  return <div className="absolute inset-0 z-20 flex justify-center rounded-lg bg-white/75 backdrop-blur-[1px]" role="status" aria-live="polite" data-testid="placement-checking">
    <div className="sticky top-24 mt-24 flex h-fit max-w-xs flex-col items-center gap-2 rounded-xl border border-background-200 bg-white px-5 py-4 text-center shadow-lg">
      <span className="h-9 w-9 animate-spin rounded-full border-4 border-primary-200 border-t-primary-600" aria-hidden="true" />
      <p className="text-sm font-semibold text-foreground-900">Checking the timetable…</p>
      <p className="text-xs text-foreground-600">Laying out every class against public holidays, breaks and unit dates to work out any backup hours.</p>
      <p className="text-[11px] text-foreground-400">{sec < 3 ? "This takes a few seconds." : `${sec} s`}</p>
    </div>
  </div>;
}

export default function EnrolInBatch({ studentId, onDone, onProfile, open: opened, onClose, start }: { studentId: string; onDone?: () => void; onProfile?: () => void;
  /** ASSIGN-OPENS-STEPS (owner 2026-12-09: "Assign batch should move the student to the next steps"): opened from Cohorts › Assign batch with the
   *  course and the picked starts already chosen; the dialog opens on the step after Course. */
  start?: { courseId: string; regular?: string | null; prereq?: string | null; room?: string | null; trainer?: string | null;
    /** ASSIGN-BATCH-CARDS (owner 2026-12-11): the Regular batch picked on the Assign batch card. */
    batch?: string | null;
    /** ASSIGN-NEW-OR-EXISTING (owner 2026-12-14): the admin chose "Create a new batch" (a new Regular batch even while one has a seat). */
    newBatch?: boolean };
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
  // ENROL-PICK-BATCH: the side's batches and the admin's pick
  const [batches, setBatches] = useState<{ regular: PickBatch[]; prerequisite: PickBatch[] } | null>(null);
  const [regBatch, setRegBatch] = useState("");
  const [toggling, setToggling] = useState("");
  const [batchKey, setBatchKey] = useState(0);
  const [loadingBatches, setLoadingBatches] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [view, setView] = useState<PickBatch | null>(null);
  // ASSIGN-BATCH-CARDS: the Regular batch picked on the Assign batch card is picked here first when it can take the student.
  const wantPick = useRef(start?.batch ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [paused, setPaused] = useState("");
  const [done, setDone] = useState("");
  // ENROL-USI-FIRST (owner 2026-12-08, "fix" on "AVETMISS details missing: a USI verified with the USI Registry"): the placement rule
  // (USI-VERIFIED-PLACEMENT, intake_enrolments_avetmiss_required) is checked when the dialog opens, not only after Enrol fails: a student who
  // needs a Registry-verified USI and has none gets the USI panel here, and Enrol waits until the Registry says Valid. The rule is unchanged.
  // rule-policy: technical enrol-usi-first 2026-12-08 owner (ENROL-USI-FIRST): shows USI-VERIFIED-PLACEMENT before Enrol; the database keeps the rule; no configurable value.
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
    setOptions(null); setError(""); setDone("");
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
      setCourseId(start?.courseId && o.sides.some((x) => x.courseId === start.courseId) ? start.courseId : known ?? "");
    });
    return () => { live = false; };
  }, [open, studentId, start?.courseId]);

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
  type App = { id: string; status: string; reference: string | null; courses: string[]; preferred: string | null };
  const [apps, setApps] = useState<App[] | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    void supabase.from("enrollment_applications").select("id, status, reference, created_at, preferred:data->>preferred_batch_id, enrollment_application_courses!enrollment_application_courses_application_id_fkey(course_id)").eq("student_id", studentId)
      .order("created_at", { ascending: false }).then(({ data }) => {
        if (live) setApps(((data ?? []) as { id: string; status: string; reference: string | null; preferred: string | null; enrollment_application_courses: { course_id: string }[] | null }[])
          .map((a) => ({ id: a.id, status: a.status, reference: a.reference, preferred: a.preferred, courses: (a.enrollment_application_courses ?? []).map((c) => c.course_id) })));
      });
    return () => { live = false; };
  }, [open, studentId]);
  const stCal = (courseId && st?.chosen?.[courseId]?.calendar) || st?.calendar || "voe";
  // VOE-MIX-SIDES (owner 2026-12-12: "VoE student has option to select CoE PreReq and CoE batches because they can do up to 40 hrs"):
  // a VoE student picks the Regular side and the PreReq side (CoE or VoE) separately; a CoE student stays on CoE.
  // rule-policy: technical voe-mix-sides 2026-12-12 owner (VOE-MIX-SIDES): a VoE student may take CoE or VoE batches; a CoE student CoE only; no configurable value.
  const isVoe = stCal === "voe";
  const [regSide, setRegSide] = useState<"coe" | "voe" | null>(null);
  const [preSide, setPreSide] = useState<"coe" | "voe" | null>(null);
  useEffect(() => { setRegSide(null); setPreSide(null); }, [courseId, studentId]);
  const cal: "coe" | "voe" = isVoe ? (regSide ?? "voe") : stCal;
  const sideOn = (c: "coe" | "voe") => !!options?.sides.some((s) => s.courseId === courseId && s.calendar === c);
  const preCal: "coe" | "voe" = isVoe ? (preSide ?? cal) : cal;
  const side = options?.sides.find((s) => s.courseId === courseId && s.calendar === cal);
  // NO-INTAKE-UNTIL-STUDENT (owner 2026-12-12: "No intake until a student"): a set-up course side has no intake until its first student;
  // it is made here (course_side_group) once a student is being placed on it.
  // rule-policy: technical no-intake-until-student 2026-12-12 owner (NO-INTAKE-UNTIL-STUDENT): intake made with the first student; no configurable value.
  const [madeGroup, setMadeGroup] = useState<Record<string, string>>({});
  const sideKey = side ? `${side.courseId}|${side.calendar}` : "";
  const groupId = side ? side.groupId ?? madeGroup[sideKey] ?? null : null;
  useEffect(() => {
    if (!open || !side || side.groupId || madeGroup[sideKey]) return;
    let live = true;
    setLoadingBatches(true);
    void supabase.rpc("course_side_group", { p_course: side.courseId, p_cal: side.calendar }).then(({ data, error: e }) => {
      if (!live) return;
      setLoadingBatches(false);
      if (e) { setError(friendlyDbError(e)); return; }
      // rule-policy: technical weekly-hours-only 2026-12-13 owner (WEEKLY-HOURS-ONLY): wording only, the master keeps hours a week; no configurable value.
      if (!data) { setError("This course's intake cannot be made yet: finish the course setup (master calendar and its hours a week) first."); return; }
      setMadeGroup((m) => ({ ...m, [sideKey]: data as string }));
    });
    return () => { live = false; };
  }, [open, side, sideKey, madeGroup]);
  useEffect(() => {
    if (!open || !side || !groupId) { setBatches(null); return; }
    let live = true;
    // rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the admin picks the Regular / PreReq batch; Disabled only without students (database); wording and layout only, no configurable value.
    setLoadingBatches(true);
    void supabase.rpc("intake_enrol_batches", { p_group: groupId }).then(({ data, error: e }) => {
      if (!live) return;
      setLoadingBatches(false);
      if (e) { setError(friendlyDbError(e)); return; }
      const d = data as { regular: PickBatch[]; prerequisite: PickBatch[] };
      setBatches(d);
      // ENROL-DEFAULT-BATCH: the batch just activated when it is ready, else the current pick while still ready, else the first ready one.
      // rule-policy: technical enrol-default-batch 2026-12-07 owner (ENROL-DEFAULT-BATCH): ready = active, a free seat and (Regular) a weekly timetable; layout and wording only, no configurable value.
      const pickOf = (l: PickBatch[], needWeek: boolean, cur: string) => {
        // rule-policy: technical batch-full-prereq-hold 2026-12-07 owner (BATCH-FULL-PREREQ-HOLD): a free seat first; a full Regular batch only while the PreReq comes first; no configurable value.
        const ok = l.filter((b) => ready(b, needWeek, needWeek && !!side.hasPrereq)).sort((a, b) => Number(full(a)) - Number(full(b)));
        return ok.find((b) => b.id === wantPick.current)?.id ?? ok.find((b) => b.id === cur)?.id ?? ok[0]?.id ?? "";
      };
      setRegBatch((cur) => pickOf(d.regular, true, cur));
      wantPick.current = "";
    });
    return () => { live = false; };
  }, [open, side, groupId, batchKey]);
  const setActive = async (b: PickBatch, active: boolean) => {
    setToggling(b.id); setError(""); setNote(null);
    // rule-policy: technical enrol-default-batch 2026-12-07 owner (ENROL-DEFAULT-BATCH): the spinner stops after 30 s whatever the answer, so Activate never spins on; no configurable value.
    const slow = new Promise<"slow">((r) => setTimeout(() => r("slow"), 30000));
    const res = await Promise.race([supabase.rpc("batch_set_active", { p_batch: b.id, p_active: active }), slow]);
    setToggling("");
    if (res === "slow") { setNote({ id: b.id, tone: "info", text: `${b.name} is taking long to ${active ? "activate" : "disable"}. Use Refresh batches in a moment to see whether it changed.` }); return false; }
    if (res.error) { const m = friendlyDbError(res.error); setNote({ id: b.id, tone: "error", text: `${b.name} was not ${active ? "activated" : "disabled"}: ${m}` }); toast?.push(`${b.name} was not changed: ${m}`, "error"); return false; }
    toast?.push(`${b.name} is now ${active ? "Active" : "Disabled"}.`, "success");
    if (active) wantPick.current = b.id;
    setBatchKey((k) => k + 1);
    return true;
  };
  // ENROL-DEFAULT-BATCH: a Regular batch without a weekly timetable is not activated (the student could not be placed in it); the admin is told
  // that no Regular batch with a timetable was found, and where to set one up.
  const activate = (b: PickBatch, kind: "Regular" | "PreReq") => {
    // rule-policy: technical enrol-default-batch 2026-12-07 owner (ENROL-DEFAULT-BATCH): a Regular batch needs a weekly timetable to take a student; wording only, no configurable value.
    if (kind === "Regular" && !hasWeek(b)) {
      setNote({ id: b.id, tone: "info", text: `${b.name} has no weekly timetable, so the student can't be placed in it even when it is active. No Regular batch with a timetable was found${batches?.regular.some((x) => ready(x, true, canWait)) ? " apart from the ones above" : ""}: set this batch's week in Cohorts (calendar icon › Open in Cohorts), or create a Regular batch.` });
      return;
    }
    void setActive(b, true);
  };
  const course = courses.find((c) => c.id === courseId);
  const today = todayIso();
  const canWait = !!side?.hasPrereq;
  // BATCH-FULL-PREREQ-HOLD (owner, 2026-12-07: "when batch is full ... warn it's full; the new batch inherits the master calendar; ask admin to
  // pick a new weekly timetable, same UI as now"): a new Regular batch from here, with its own week (ParallelWeekForm) and seats.
  // AUTO-PARALLEL-BATCH (owner 2026-12-08): "Add batch" opens the suggested extra batch (Week preview); once made it is preselected here.
  const fullRegs = (batches?.regular ?? []).filter((b) => b.active && full(b));

  // STUDENT-PICKED-DATES (owner 2026-12-08): the application's PreReq / Regular dates are offered to the admin (PLACEMENT-DIALOG: "Use the student's date").
  // rule-policy: technical student-picked-dates 2026-12-08 owner (STUDENT-PICKED-DATES): the application's dates offered, the admin may change both; no configurable value.
  const studentPre = (courseId && st?.chosen?.[courseId]?.prereq) || "", studentReg = (courseId && st?.chosen?.[courseId]?.start) || "";
  // PLACEMENT-DIALOG (owner 2026-12-09): course, PreReq (one run, proposed or the admin's dates), units (first start after the PreReq, later only),
  // room and trainer (PreReq run and Regular batch), confirm. placement_plan works it out; placement_save makes / joins the run and places.
  // VOE-MIX-SIDES: a PreReq side other than the Regular side uses a ready PreReq batch of that side's intake.
  const [preOther, setPreOther] = useState<{ key: string; batch: string | null; note: string } | null>(null);
  const preKey = preCal !== cal && courseId ? `${courseId}|${preCal}` : "";
  useEffect(() => {
    if (!open || !preKey) { setPreOther(null); return; }
    let live = true;
    void (async () => {
      const g = await supabase.rpc("course_side_group", { p_course: courseId, p_cal: preCal });
      if (!live) return;
      if (g.error || !g.data) { setPreOther({ key: preKey, batch: null, note: g.error ? friendlyDbError(g.error) : `The ${preCal === "coe" ? "CoE" : "VoE"} side of this course is not set up yet.` }); return; }
      const b = await supabase.rpc("intake_enrol_batches", { p_group: g.data as string });
      if (!live) return;
      const list = ((b.data as { prerequisite?: PickBatch[] } | null)?.prerequisite ?? []).filter((x) => ready(x, false));
      setPreOther({ key: preKey, batch: list[0]?.id ?? null,
        note: list.length ? "" : `No ${preCal === "coe" ? "CoE" : "VoE"} PreReq batch can take the student yet (active, with a free seat): add or activate one in Cohorts, or keep the ${cal === "coe" ? "CoE" : "VoE"} PreReq.` });
    })();
    return () => { live = false; };
  }, [open, preKey, courseId, preCal, cal]);
  const otherPreBatch = preKey && preOther?.key === preKey ? preOther.batch : null;
  const otherPreWaiting = !!preKey && (preOther?.key !== preKey || !preOther.batch);
  const pl = usePlacement(open && side && !otherPreWaiting ? groupId : null, studentId, otherPreBatch);
  const { set: plSet, setGrid: plSetGrid } = pl;
  const regStaff = useCallback((b: ResBlock | null) => plSetGrid("regular", b), [plSetGrid]);
  const preStaff = useCallback((b: ResBlock | null) => plSetGrid("prereq", b), [plSetGrid]);
  // WEEKLY-HOURS-ONLY (owner 2026-12-12): a batch made with this student gets its own class days and times here, exactly the side's hours.
  // rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): a new batch's week entered with its first student; no configurable value.
  const [regWeek, setRegWeek] = useState<WeekRow[]>([]);
  const [preWeek, setPreWeek] = useState<WeekRow[]>([]);
  useEffect(() => { setRegWeek([]); }, [courseId, cal]);
  useEffect(() => { setPreWeek([]); }, [courseId, preCal]);
  const regHours = useSideHours(courseId || null, pl.plan?.newRegular ? cal : null);
  const preHours = useSideHours(courseId || null, pl.plan?.newPrereq ? (`${preCal}_prereq` as const) : null);
  // SCHEDULE-VIEW (owner 2026-12-13): the week and every class date of the PreReq run and of the Regular batch's upcoming units.
  const preSched = useMemo<{ week: SchedWeekRow[]; units: SchedUnit[] } | null>(() => {
    const p = pl.plan?.prereq;
    if (!p?.needed) return null;
    const week = pl.plan?.newPrereq ? namedWeek(preWeek, p.resources) : (p.week ?? []).map((w) => ({ weekday: Number(w.weekday), start: w.start, end: w.end }));
    return { week, units: p.run.map((u) => ({ code: u.code, start: u.start, end: u.end, hours: u.hours })) };
  }, [pl.plan, preWeek]);
  const regSched = useMemo<{ week: SchedWeekRow[]; units: SchedUnit[] } | null>(() => {
    if (!pl.plan) return null;
    const b = batches?.regular.find((x) => x.id === (regBatch || pl.plan?.regular.batchId));
    const week = pl.plan.newRegular ? namedWeek(regWeek, pl.plan.regular.resources)
      : (b?.week ?? []).map((w) => ({ weekday: Number(w.weekday), start: w.startTime, end: w.endTime, trainer: w.trainer ?? null, room: w.room ?? null }));
    const units = pl.plan.timeline.filter((t) => t.kind === "regular" && !!t.code).map((t) => ({ code: t.code as string, name: t.name ?? null, start: t.start, end: t.end, hours: t.hours ?? null }));
    return { week, units };
  }, [pl.plan, regWeek, batches, regBatch]);
  const regWeekShort = pl.plan?.newRegular ? weekShort(regWeek, regHours) : "";
  const preWeekShort = pl.plan?.newPrereq ? weekShort(preWeek, preHours) : "";
  // JOIN-OR-NEW-REGULAR (owner 2026-12-15: "second student need 2 option to select 2 regular batch or create new"): with a Regular batch
  // on file, the Regular step is always shown: join one of the Regular batches (each listed) or create a new one with this student.
  // rule-policy: technical join-or-new-regular 2026-12-15 owner (JOIN-OR-NEW-REGULAR): the choice only; the server checks seats and dates; no configurable value.
  const [newPick, setNewPick] = useState(!!start?.newBatch);
  const wantNew = newPick;
  useEffect(() => { plSet({ regularBatch: wantNew ? NEW_BATCH : regBatch || null }); }, [regBatch, plSet, wantNew]);
  const usedStudentReg = useRef("");
  useEffect(() => {
    // rule-policy: technical student-picked-dates 2026-12-08 owner (STUDENT-PICKED-DATES): the student's Regular start preselected when it is offered; no configurable value.
    if (!pl.plan || !studentReg || usedStudentReg.current === `${courseId}|${studentReg}`) return;
    usedStudentReg.current = `${courseId}|${studentReg}`;
    if (pl.plan.regular.starts.some((x) => x.date === studentReg) && studentReg !== pl.plan.regular.chosen) plSet({ regularStart: studentReg });
  }, [pl.plan, studentReg, courseId, plSet]);
  // SIMPLE-PREREQ (owner 2026-12-13): the PreReq run is the system's, the same for every PreReq student; the student's PreReq date is not applied.
  // MASTER-WEEK (owner 2026-12-13: "Prereq has to follow the master calendar always and can't run into the Regular start"): a student with no
  // PreReq run yet gets the master calendar's next run (it ends the week before a unit start).
  // rule-policy: technical master-week 2026-12-13 owner (MASTER-WEEK): the first planned PreReq run from today; no configurable value.
  const masterRun = side?.prereqStarts.find((x) => !!pl.plan && x.date >= pl.plan.today)?.date ?? null;
  useEffect(() => {
    const p = pl.plan?.prereq;
    if (!p || !p.needed || p.current || p.hasCurrent || !masterRun || pl.choices.prereqStart === masterRun || (!!start?.prereq && start.courseId === courseId)) return;
    plSet({ prereqStart: masterRun });
  }, [pl.plan, masterRun, pl.choices.prereqStart, plSet, start, courseId]);
  const [stepRaw, setStepAt] = useState<StepKey>("course");
  const usedStart = useRef("");
  useEffect(() => {
    if (!start || !pl.plan || courseId !== start.courseId || usedStart.current === `${studentId}|${courseId}`) return;
    usedStart.current = `${studentId}|${courseId}`;
    plSet({ ...(start.prereq ? { prereqStart: start.prereq } : {}), ...(start.regular && pl.plan.regular.starts.some((x) => x.date === start.regular) ? { regularStart: start.regular } : {}),
      // ASSIGN-SETS-STAFF: the Regular batch's trainer and room picked in Assign batch's step 1 (they become the batch's own with this placement)
      ...(start.room ? { regRoom: start.room } : {}), ...(start.trainer ? { regTrainer: start.trainer } : {}) });
    // CREATE-OR-ASSIGN (owner 2026-12-13): a batch made with this student opens on its week (the trainer / rooms check and the grid)
    setStepAt(pl.plan.prereq.needed && (!start.prereq || pl.plan.newPrereq) ? "prereq" : pl.plan.newRegular ? "units" : start.regular ? "backup" : "units");
  }, [start, pl.plan, courseId, studentId, plSet]);
  useEffect(() => { if (open && !start) setStepAt("course"); }, [open, courseId, start]);
  // ASSIGN-NO-REPEAT (owner 2026-12-10: "already selected batch so it can't ask the same again; also course name is a waste"): opened from
  // Cohorts › Assign batch, the Course step is not shown and the starts picked there are not asked again (the Units / PreReq steps are left
  // out once their start is picked and, for Units, the Regular batch is chosen); the steps begin at the first one still open.
  // rule-policy: technical assign-no-repeat 2026-12-10 owner (ASSIGN-NO-REPEAT): steps already answered in Assign batch are left out; no configurable value.
  const fromAssign = !!start && start.courseId === courseId;
  // ASSIGN-CHANGE-BATCH (owner 2026-12-11: "allow to change batch for student also"): with more than one Regular batch the Units step (its
  // batch picker) stays, so the admin can put the student in another batch than the first one picked.
  // rule-policy: technical assign-change-batch 2026-12-11 owner (ASSIGN-CHANGE-BATCH): the Regular batch is asked when there is a choice; no configurable value.
  const manyRegs = (batches?.regular.length ?? 0) > 1;
  // BACKUP-CLASSES (owner 2026-12-14): before Confirm, a new batch's choices get a trial run (placement_hours_check); a unit left short shows
  // in the Backup hours step, where backup classes are added until every unit has its hours; they are saved with the batch.
  // rule-policy: technical backup-classes 2026-12-14 owner (BACKUP-CLASSES): trial run and backup classes; the database checks; no configurable value.
  const [short, setShort] = useState<ShortUnit[] | null>(null);
  const [backups, setBackups] = useState<BackupClass[]>([]);
  const [bkChecking, setBkChecking] = useState(false);
  const [checkErr, setCheckErr] = useState("");
  // PREREQ-BACKUP-HOURS (owner 2026-12-14): the PreReq run's real hours from the trial run, shown on Confirm.
  const [preRun, setPreRun] = useState<PrereqRunHours | null>(null);
  // PREREQ-BACKUP-RULE (owner 2026-12-14): backups for every holiday week (the choice kept on the batch: add a day, or extra hours) or one
  // week at a time, for the PreReq and the Regular batch ("Ask same for regular batch also"; "two option adding day or extra hrs").
  const NO_RULE: BackupRule = { how: "day", slots: [] };
  // (owner 2026-12-14: "remove one week at time plz": every holiday week only)
  const backupMode: Record<"prerequisite" | "regular", BackupMode> = { prerequisite: "all", regular: "all" };
  const [backupRule, setBackupRule] = useState<Record<"prerequisite" | "regular", BackupRule>>({ prerequisite: NO_RULE, regular: NO_RULE });
  const [savedRules, setSavedRules] = useState<BackupRules>({});
  useEffect(() => { if (open) { setShort(null); setBackups([]); setCheckErr(""); setPreRun(null); setBackupRule({ prerequisite: { how: "day", slots: [] }, regular: { how: "day", slots: [] } }); setSavedRules({}); } }, [open]);
  // CREATE-OR-ASSIGN (owner 2026-12-13): the Units / PreReq step of a batch made with this student is never left out (its week is picked there).
  // rule-policy: technical create-or-assign 2026-12-13 owner (CREATE-OR-ASSIGN): a new batch's week step always shows; no configurable value.
  // NO-RESOURCES-STEP (owner 2026-12-14: "I see add room and trainer screen which need to be removed"): Add to batch has no Room and trainer
  // step: a new batch's trainer and room are picked per day on its week grid; an existing batch's are the free defaults (pickOf); a block
  // with nothing free is shown on Confirm and stops Save.
  // rule-policy: technical no-resources-step 2026-12-14 owner (NO-RESOURCES-STEP): step left out; the database checks the save; no configurable value.
  // JOIN-ONLY (owner 2026-12-15: "existing joining it should ask what he is joining for nothing else"): joining batches that already exist
  // asks only what the student joins: no Backup hours step (unless a unit really comes up short) and a short Confirm.
  // rule-policy: technical join-only 2026-12-15 owner (JOIN-ONLY): existing batches ask only what is joined; layout only, no configurable value.
  const joinOnly = !!pl.plan && !pl.plan.newRegular && !pl.plan.newPrereq;
  const skipStep = (k: StepKey) => k === "resources" || (k === "backup" && joinOnly && !short?.length) || fromAssign && ((k === "course" && !!st && !st.missing.length && !usiBlock) || (k === "units" && !pl.plan?.newRegular && !!start?.regular && !batches?.regular.length) || (k === "prereq" && !pl.plan?.newPrereq && !!start?.prereq));
  // PREREQ-BACKUP-HOURS (owner 2026-12-14): the Backup hours step is always in the step bar; greyed "None needed" once the check passed.
  // rule-policy: technical prereq-backup-hours 2026-12-14 owner (PREREQ-BACKUP-HOURS): Backup hours always shown, greyed when nothing is short; no configurable value.
  const steps = stepsFor(pl.plan, true).filter((x) => !skipStep(x.key));
  // rule-policy: technical weekend-backup-rule 2026-12-15 owner: choose the recurring backup slots whenever a new timetable is created.
  const newBackupSides = (["prerequisite", "regular"] as const).filter((side) =>
    side === "prerequisite" ? pl.plan?.newPrereq : pl.plan?.newRegular);
  const backupConfigured = newBackupSides.every((side) => ruleOn(backupRule[side]));
  const backupIdle = !!short && !short.length && !newBackupSides.length;
  const stepAt: StepKey = skipStep(stepRaw) && steps.length ? steps[0].key : stepRaw;
  const stepIdx = Math.max(0, steps.findIndex((x) => x.key === stepAt));
  const [changingCourse, setChangingCourse] = useState(false);
  const [reason, setReason] = useState("");
  useEffect(() => { if (open) { setReason(""); setChangingCourse(false); } }, [open]);

  // rule-policy: technical enrol-sets-active 2026-12-05 owner (ENROL-SETS-ACTIVE): the application of the course (else the latest) is set to Active after enrolling; Completed, Withdrawn and Rejected stay as they are; no configurable value.
  const app = (apps ?? []).find((a) => !!courseId && a.courses.includes(courseId)) ?? (apps ?? [])[0];
  // A Draft is never set Active here: the student submits the Student Application Wizard first (signature, AVETMISS check); the enrolment goes ahead.
  // rule-policy: technical enrol-sets-active 2026-12-05 owner (ENROL-SETS-ACTIVE): Draft never set Active (wizard first); Active / Completed / Withdrawn / Rejected unchanged; no configurable value.
  const draft = !!app && app.status === "draft";
  // rule-policy: technical enrol-sets-active 2026-12-05 owner (ENROL-SETS-ACTIVE): Draft never set Active (wizard first); Active / Completed / Withdrawn / Rejected unchanged; no configurable value.
  const toActive = !!app && !draft && !["active", "completed", "withdrawn", "rejected"].includes(app.status);
  const statusLabel = (v: string) => v.split("_").map((w, i) => (i ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(" ").replace(/^Coe /, "CoE / VoE ");
  // BATCH-FULL-PREREQ-HOLD 3: the batch the student or agent picked on the application is preselected when it can take them; when full the admin is told.
  const preferred = app?.preferred ?? "";
  const usedPreferred = useRef("");
  useEffect(() => {
    if (!batches || !preferred || usedPreferred.current === preferred) return;
    const b = batches.regular.find((x) => x.id === preferred);
    if (!b) return;
    usedPreferred.current = preferred;
    // rule-policy: technical batch-full-prereq-hold 2026-12-07 owner (BATCH-FULL-PREREQ-HOLD): the application's batch choice is preselected when it can take the student; wording only, no configurable value.
    if (ready(b, true, canWait)) setRegBatch(b.id);
    else setNote({ id: b.id, tone: "info", text: `The application asked for ${b.name}, but it is ${notReady(b, true, canWait).toLowerCase()}: another batch is picked. Add a new Regular batch or seats if the student needs this timetable.` });
  }, [batches, preferred, canWait]);
  const noApp = !!st && !!courseId && !st.applications.includes(courseId) && !options?.canDirect;
  // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): what blocks Enrol, as the database checks it; no configurable value.
  const why = !st ? "" : st.missing.length ? "" : usiBlock ? "Verify the student's USI first (above)." : !courseId ? "Pick the course." : noApp ? "The student needs an application for this course." : !side ? `${course?.code ?? "This course"} has no ${cal === "coe" ? "CoE" : "VoE"} batch yet.`
    // rule-policy: technical enrol-default-batch 2026-12-07 owner (ENROL-DEFAULT-BATCH): ready = active, a free seat and (Regular) a weekly timetable; layout and wording only, no configurable value.
    : batches && !regBatch && !pl.plan?.newRegular ? (batches.regular.some((b) => ready(b, true, canWait)) ? "Pick a Regular batch." : "No Regular batch with a timetable was found.")
    // rule-policy: technical placement-dialog 2026-12-09 owner (PLACEMENT-DIALOG): what blocks Save, as placement_plan works it out; no configurable value.
    : pl.error ? "Fix the problem above." : !pl.plan ? "Working out the placement…" : pl.plan.mode === "other" ? "The student is already in another intake." : pl.plan.prereq.clash ? "Pick other PreReq dates." : !pl.plan.regular.chosen ? "No Regular start ahead." : "";
  // rule-policy: technical placement-dialog 2026-12-09 owner (PLACEMENT-DIALOG): Change course lists only the courses the student has a Qualification or application for; no configurable value.
  const studentCourses = courses.filter((c) => (st?.courses ?? []).includes(c.id) && !!options?.sides.some((x) => x.courseId === c.id && (((st?.chosen?.[c.id]?.calendar) || st?.calendar) === "voe" || x.calendar === ((st?.chosen?.[c.id]?.calendar) || st?.calendar))));
  // rule-policy: technical placement-dialog 2026-12-09 owner (PLACEMENT-DIALOG): what each step needs before Next; no configurable value.
  const nextOk = stepAt === "course" ? !!st && !st.missing.length && !usiBlock && !!side && !noApp && !!pl.plan && !pl.error && pl.plan.mode !== "other"
    : stepAt === "prereq" ? !!pl.plan && !pl.plan.prereq.clash && !pl.loading && !preWeekShort
    : stepAt === "units" ? !!pl.plan && (!batches || !!regBatch || !!pl.plan.newRegular) && !!pl.plan.regular.chosen && !pl.loading && !regWeekShort
    : stepAt === "resources" ? !!pl.plan && !pl.loading && !resourcesMissing(pl.plan, pl.choices) : !!pl.plan && !pl.loading;

  // PREREQ-BACKUP-RULE: per side, the choice sent (every holiday week), or {slots: []} to drop a batch's choice when one week at a time is picked
  const ruleNow = (): BackupRules | null => {
    const out: BackupRules = {};
    for (const side of ["prerequisite", "regular"] as const) {
      if (backupMode[side] === "all" && ruleOn(backupRule[side])) out[side] = ruleOut(backupRule[side]);
    }
    return out.prerequisite || out.regular ? out : null;
  };
  const backupsNow = () => backups.filter((b) => !short?.some((u) => u.code === b.code && backupMode[u.type === "prerequisite" ? "prerequisite" : "regular"] === "all"));
  const classRows = () => ({
    prerequisite: (preWeek.length ? preWeek : (pl.plan?.prereq.week ?? [])).map((w) => ({ weekday: w.weekday, start: w.start, end: w.end, trainerId: w.trainerId, roomId: w.roomId })),
    regular: regWeek.length ? regWeek.map((w) => ({ weekday: w.weekday, start: w.start, end: w.end, trainerId: w.trainerId, roomId: w.roomId }))
      : (batches?.regular.find((b) => b.id === (regBatch || pl.plan?.regular.batchId))?.week ?? []).map((w) => ({ weekday: w.weekday, start: w.startTime.slice(0, 5), end: w.endTime.slice(0, 5) })),
  });
  // PREREQ-BACKUP-RULE: the name of a trainer / room (the plan's options, each class day's options), for "who takes the backup"
  const staffName = (kind: "trainer" | "room", id: string | null | undefined) => {
    if (!id || !pl.plan) return kind === "trainer" ? "the batch's trainer" : "the batch's room";
    const lists = [pl.plan.prereq.resources, pl.plan.regular.resources].flatMap((b) => (b ? [kind === "trainer" ? b.trainers : b.rooms, ...(b.days ?? []).map((d) => (kind === "trainer" ? d.trainers : d.rooms))] : []));
    return lists.flat().find((o) => o.id === id)?.name ?? (kind === "trainer" ? "the batch's trainer" : "the batch's room");
  };
  const weeksNow = () => ({ regular: pl.plan?.newRegular ? weekJsonWithStaff(regWeek) : null, prereq: pl.plan?.newPrereq ? weekJsonWithStaff(preWeek) : null });
  const goNext = async () => {
    const nextKey = steps[stepIdx + 1]?.key;
    // PREREQ-BACKUP-HOURS: a PreReq run the student joins (new or existing) is checked too: its classes are laid by the PreReq run itself,
    // so a holiday in it leaves its last unit short; the trial run lists it for backup classes.
    const needCheck = !!pl.plan && (pl.plan.newRegular || pl.plan.newPrereq || (pl.plan.prereq.needed && !pl.plan.prereq.current));
    if (!needCheck && nextKey === "backup") { setShort([]); setStepAt("confirm"); return; }
    if (!needCheck || (nextKey !== "backup" && nextKey !== "confirm" && stepAt !== "backup")) { if (nextKey) setStepAt(nextKey); return; }
    setBkChecking(true); setCheckErr("");
    const r = await pl.check(weeksNow(), backupsNow(), undefined, ruleNow());
    setBkChecking(false);
    setPreRun(r.prereqRun);
    // a batch that already has its backup choice: it is shown (and was used by the check)
    setSavedRules(r.rules);
    for (const side of ["prerequisite", "regular"] as const) {
      const got = r.rules[side];
      if (got && ruleOn(got) && !ruleOn(backupRule[side])) { setBackupRule((x) => ({ ...x, [side]: { how: got.how ?? "day", slots: got.slots ?? [], extra: got.extra } })); }
    }
    if (r.error) { setCheckErr(r.error); if (stepAt !== "backup" || short === null) { setShort(r.short); setStepAt("confirm"); } return; }
    // rule-policy: technical weekend-backup-rule 2026-12-15 owner: open the backup setup for a new timetable even when the first run has no public holiday.
    if (r.short.length || (newBackupSides.length && (stepAt !== "backup" || short === null))) {
      setShort(r.short); setStepAt("backup"); return;
    }
    if (stepAt !== "backup" || short === null) setShort([]);
    setStepAt("confirm");
  };
  // NO-RESOURCES-STEP: Backup hours opened first (Assign batch with its week already picked) runs its check on its own
  useEffect(() => {
    if (open && stepAt === "backup" && short === null && !bkChecking && pl.plan && !pl.loading) void goNext();
  }, [open, stepAt, short, bkChecking, pl.plan, pl.loading]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async (overrideReason?: string) => {
    if (!st || !side || why || st.missing.length || !pl.plan || !backupConfigured) return;
    setBusy(true); setError(""); setPaused("");
    // rule-policy: technical placement-dialog 2026-12-09 owner (PLACEMENT-DIALOG): one Save makes / joins the PreReq run, places the student and books the room / trainer; no configurable value.
    const res = await pl.save(reason.trim(), overrideReason, weeksNow(), backupsNow().filter((b) => short?.some((u) => u.code === b.code)), ruleNow());
    setBusy(false);
    if ("error" in res) {
      const e = "raw" in res ? res.raw : null;
      // rule-policy: technical course-enrolment-pause 2026-12-08 owner (COURSE-ENROLMENT-PAUSE): a paused course side shows its message; an Admin may enrol anyway with a reason; no configurable value.
      if (e && pausedRefusal(e)) { setPaused(pausedRefusal(e) ?? ""); return; }
      // BACKUP-CLASSES: a unit left short at save (any path) opens the Backup hours step with every short unit
      if (/hours short/.test(e?.message ?? res.error ?? "")) {
        const c = await pl.check(weeksNow(), backupsNow(), overrideReason, ruleNow());
        setPreRun(c.prereqRun);
        if (c.short.length) { setShort(c.short); setStepAt("backup"); return; }
      }
      // rule-policy: technical auto-parallel-batch 2026-12-08 owner (AUTO-PARALLEL-BATCH): a full Regular batch refused with the suggested extra batch; no configurable value.
      setError(res.error ?? ""); return;
    }
    const r = res.data;
    const n = (r.regular ?? 0) + (r.nextCycle ?? 0);
    // ENROL-SETS-ACTIVE: the application moves to Active through the status rules' Set to Active move (Admin; logged in its history).
    let activated = "";
    if (toActive && app) {
      // rule-policy: technical enrol-sets-active 2026-12-05 owner (ENROL-SETS-ACTIVE): Set to Active after Enrol in batch, no email to the student; no configurable value.
      const { error: ae } = await supabase.rpc("change_application_status", { p_application: app.id, p_action: "set_active", p_payload: { notify: false, note: "Enrolled in a batch (Enrol in batch)" } });
      // rule-policy: technical enrol-sets-active 2026-12-05 owner (ENROL-SETS-ACTIVE): the result is shown; Draft never set Active (wizard first); Active / Completed / Withdrawn / Rejected unchanged; no configurable value.
      activated = ae ? ` The application ${app.reference ?? ""} was not set to Active: ${friendlyDbError(ae)}` : ` Application ${app.reference ?? ""} is now Active.`;
    }
    const warn = r.warnings?.length ? ` ${r.warnings.join(" ")}` : "";
    // rule-policy: technical batch-full-prereq-hold 2026-12-07 owner (BATCH-FULL-PREREQ-HOLD): the PreReq first; the Regular batch is joined once it is Competent; wording only, no configurable value.
    const msg = r.waitingPrereq ? `Placed in the ${course?.code ?? ""} ${preCal === "coe" ? "CoE" : "VoE"} PreReq (${prereqLine(pl.plan.prereq)}). Joins Regular from ${day(r.regularStart ?? "")} only after the PreReq result and office use; if late, the next unit start.${warn}${activated}`
      : `Placed in the ${course?.code ?? ""} ${cal === "coe" ? "CoE" : "VoE"} batch: ${r.prerequisite ? `${r.prerequisite} PreReq unit${r.prerequisite === 1 ? "" : "s"}, then ` : ""}${n} Regular unit${n === 1 ? "" : "s"} from ${day(r.regularStart ?? "")}.${warn}${activated}`;
    // ENROL-CLOSE-ON-DONE (owner, 2026-12-03: "close the popup once finished"): the dialog closes and the result shows as a message.
    // rule-policy: technical enrol-close-on-done 2026-12-03 owner (ENROL-CLOSE-ON-DONE): the dialog closes after enrolling; no configurable value.
    if (toast) { toast.push(msg, activated.includes("was not set") ? "info" : "success"); setOpen(false); } else setDone(msg);
    onDone?.();
  };

  const calBadge = <span className={`rounded-md px-2 py-0.5 text-xs font-bold text-white ${cal === "coe" ? "bg-primary-600" : "bg-sky-700"}`}>{cal === "coe" ? "CoE" : "VoE"}</span>;

  return <>
    {/* // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value. */}
    {opened === undefined ? <Button icon="ri-user-add-line" onClick={() => setOpen(true)}>Enrol in batch</Button> : null}
    {/* // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value. */}
    <Modal closable={!busy} open={open} title="Add to batch" width={st?.missing.length ? "max-w-4xl" : "max-w-3xl"} onClose={() => { if (!busy && !view) setOpen(false); }}
      footer={<div className="flex flex-wrap items-center justify-between gap-2">
        {/* // rule-policy: technical weekend-backup-rule 2026-12-15 owner: Explain what unlocks the next step for a new timetable. */}
        <span className="min-w-0 flex-1 text-xs text-amber-800">{done ? "" : !backupConfigured && (stepAt === "backup" || stepAt === "confirm") ? "Choose weekend blocks or extra hours for each new batch." : stepAt === "confirm" || !!pl.error ? why : ""}</span>
        <div className="flex flex-wrap gap-2">
          {/* // rule-policy: technical placement-dialog 2026-12-09 owner (PLACEMENT-DIALOG): Back / Next between the steps, Save on Confirm; wording only, no configurable value. */}
          <Button variant="outline" disabled={busy} onClick={() => (stepIdx > 0 && !done ? setStepAt(steps[stepIdx - (steps[stepIdx - 1].key === "backup" && backupIdle && stepIdx > 1 ? 2 : 1)].key) : setOpen(false))}>{done ? "Close" : stepIdx > 0 ? "Back" : "Cancel"}</Button>
          {done || !st || st.missing.length ? null : stepAt === "confirm"
            ? <Button disabled={busy || !!why || !backupConfigured || pl.loading || (!!pl.plan && !!resourcesMissing(pl.plan, pl.choices))} title={pl.plan ? resourcesMissing(pl.plan, pl.choices) || undefined : undefined} onClick={() => void submit()} data-testid="placement-save">{busy ? "Saving…" : pl.plan?.newBatch ? "Create batch and assign" : "Save placement"}</Button>
            : <Button disabled={busy || bkChecking || !nextOk || (stepAt === "backup" && (!backupConfigured || (!!short && !!pl.plan && !backupReady(short, backups, backupMode, backupRule, classRows(), pl.plan.today))))} onClick={() => void goNext()} data-testid="placement-next">{bkChecking ? <><i className="ri-loader-4-line animate-spin text-base" aria-hidden="true" />Checking the timetable…</> : "Next"}</Button>}
        </div>
      </div>}>
      {/* // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value. */}
      <div className="relative space-y-4 text-sm" data-testid="enrol-in-batch">
        {bkChecking ? <CheckingOverlay /> : null}
        {options === null && !error ? <LoadingState variant="spinner" label="Loading batches" /> : null}
        {options && !st ? <p className="rounded-lg border border-background-200 bg-background-100 p-3 text-foreground-700">Nothing to place: this student has no course waiting for a batch. Either they are already in a batch (change it from the Qualification tab or the batch's Students tab), or every Qualification they have is withdrawn or completed.</p> : null}
        {st ? <>
          {side && !st.missing.length ? <StepPills steps={steps} at={stepAt} plan={pl.plan} onPick={setStepAt} idle={backupIdle ? { backup: "None needed" } : undefined} /> : null}
          {/* MASTER-CALENDAR-NOTE (owner 2026-12-14: "put wording on main page that this batch is following master calendar for schedule and we are
              only inserting weekly time for regular batch and prereq batch and backup also explain meaning on top"). */}
          {/* // rule-policy: technical master-calendar-note 2026-12-14 owner (MASTER-CALENDAR-NOTE): wording only, no configurable value. */}
          {side && !st.missing.length ? <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-950" data-testid="placement-master-note">
            <p className="font-semibold"><i className="ri-calendar-schedule-line" aria-hidden="true" /> This batch follows the course&rsquo;s master calendar for its schedule</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              <li><b>Master calendar</b>: which units run, in what order, their start and end dates and hours a week. It is set on the course and is not changed here.</li>
              <li><b>Weekly time</b>: the only thing entered here, for the Regular batch and the PreReq batch: the days and class times each week (with room and trainer).</li>
              <li><b>Backup hours</b>: when a public holiday falls on a scheduled class day, that week loses class hours. Backup makes them up, either by adding a class on another day or by extra hours after class on the class days left that week, so every unit still gets its hours inside its master dates.</li>
            </ul></div> : null}
          {stepAt === "course" ? <>
          <div className="rounded-xl border border-background-200 bg-background-50 p-3" data-testid="placement-course">
            <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-foreground-500"><i className="ri-book-2-line" aria-hidden="true" />Course</p>
            {courseId && !changingCourse ? <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-foreground-900 px-2 py-0.5 text-xs font-bold text-white">{course?.code ?? "—"}</span>
              <span className="min-w-0 break-words font-semibold text-foreground-950">{course?.name ?? ""}</span>{calBadge}
              {/* // rule-policy: technical placement-dialog 2026-12-09 owner (PLACEMENT-DIALOG): Change course lists only the courses the student has a Qualification or application for; wording only, no configurable value. */}
              {studentCourses.length > 1 ? <button type="button" disabled={busy || !!done} onClick={() => setChangingCourse(true)} className="ml-auto text-xs font-semibold text-primary-700 hover:underline" data-testid="placement-change-course">Change course</button> : null}
            </div> : <>
              <select aria-label="Course" value={courseId} disabled={busy || !!done} onChange={(e) => { setCourseId(e.target.value); setChangingCourse(false); }}
                className="w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm">
                <option value="">Pick the course…</option>
                {(studentCourses.length ? studentCourses : options?.canDirect ? courses.filter((c) => options?.sides.some((s) => s.courseId === c.id && (isVoe || s.calendar === cal))) : []).map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              </select>
              {!studentCourses.length ? <p className="mt-1 text-xs text-foreground-500">The student has no Qualification or application naming a course. {calBadge}</p> : null}</>}
            <p className="mt-1.5 text-[11px] text-foreground-500">Only the courses the student already has a Qualification or application for. A new course goes through Request a change or a new application.</p>
            {/* // rule-policy: technical voe-mix-sides 2026-12-12 owner (VOE-MIX-SIDES): a VoE student may take CoE or VoE batches, PreReq and Regular each; no configurable value. */}
            {courseId && isVoe ? <div className="mt-2 space-y-1.5 rounded-lg border border-background-200 bg-background-50 p-2.5" data-testid="placement-sides">
              <p className="text-[11px] text-foreground-600">A VoE student studies up to the VoE hours a week, so they can join CoE or VoE batches.</p>
              {([["Regular batch", cal, (v: "coe" | "voe") => { setRegSide(v); setPreSide((p) => p ?? cal); }], ...(side?.hasPrereq || pl.plan?.prereq.needed ? [["PreReq batch", preCal, (v: "coe" | "voe") => setPreSide(v)]] as const : [])] as const).map(([label, value, onPick]) =>
                <div key={label} className="flex flex-wrap items-center gap-2"><span className="w-28 text-xs font-semibold text-foreground-800">{label}</span>
                  {(["coe", "voe"] as const).map((v) => { const off = !sideOn(v); return <button key={v} type="button" disabled={busy || !!done || off} aria-pressed={value === v}
                    title={off ? `The ${v === "coe" ? "CoE" : "VoE"} side of this course is not set up yet.` : undefined} onClick={() => onPick(v)} data-testid={`placement-side-${label.startsWith("Reg") ? "regular" : "prereq"}-${v}`}
                    className={`rounded-md border px-2.5 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${value === v ? (v === "coe" ? "border-primary-600 bg-primary-600 text-white" : "border-sky-700 bg-sky-700 text-white") : "border-background-300 bg-white text-foreground-800 hover:bg-background-100"}`}>{v === "coe" ? "CoE" : "VoE"}</button>; })}
                </div>)}
              {preKey && preOther?.key === preKey && preOther.note ? <p role="status" className="text-xs text-amber-800">{preOther.note}</p> : null}
            </div> : null}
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
            {usiBlock && !done ? <section className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-3" data-testid="enrol-usi-first">
              <p className="text-sm font-semibold text-red-800"><i className="ri-shield-user-line mr-1" aria-hidden="true" />Verify the student&rsquo;s USI before enrolling</p>
              <p className="text-xs text-red-900">AVETMISS needs a USI the USI Registry says is Valid. {usiValue ? <>The student&rsquo;s USI is <b>{usiValue}</b>: verify it below.</> : "The student has no USI yet: find or create it below, or add it on the application."}</p>
              {app ? <div className="rounded-md bg-white"><UsiPanel applicationId={app.id} usi={usiValue} onUsi={(v) => setUsiValue(v)} /></div>
                : <p className="text-xs text-red-900">No application found for this student: verify the USI on their application first.</p>}
              <div className="flex flex-wrap items-center gap-3">
                <Button variant="outline" disabled={usiChecking} onClick={() => void checkUsi()}>{usiChecking ? "Checking…" : "Check again"}</Button>
                {app ? <Link to={`/admin/applications/${encodeURIComponent(app.id)}`} className="text-xs font-semibold text-primary-700 hover:underline">Open the application</Link> : null}
              </div>
            </section> : null}
          </> : null}
          </> : null}
          {stepAt !== "course" && pl.loading && !pl.plan ? <LoadingState variant="spinner" label="Working out the placement" /> : null}
          {pl.error && !st.missing.length && side ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700" data-testid="placement-error">{pl.error}</p> : null}
          {pl.plan && pl.plan.mode === "other" ? <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950">The student is already in another intake ({pl.plan.otherIntake ?? ""}): change it from their Qualification (Change placement).</p> : null}
          {pl.plan && stepAt === "prereq" ? <PrereqStep plan={pl.plan} studentId={studentId} week={pl.plan.newPrereq && preWeek.length ? preWeek : undefined}
            schedule={preSched && courseId && !pl.plan.newPrereq ? <PlacementSchedule courseId={courseId} week={preSched.week} units={preSched.units} prereq title="PreReq schedule" testId="prereq-schedule" open /> : undefined} /> : null}
          {/* PREREQ-LIKE-REGULAR (owner 2026-12-13: "Prereq also need to be setup like regular make sure it's free at that time also"): the run
              (dates) first, then its week grid checked from the run's start. */}
          {pl.plan?.newPrereq && stepAt === "prereq" && !done && courseId ? <div className="space-y-2 rounded-lg border border-primary-200 bg-primary-50/40 p-3" data-testid="enrol-new-prereq">
            <p className="text-sm font-semibold text-primary-900"><i className="ri-add-circle-line mr-1" aria-hidden="true" />New {preCal === "coe" ? "CoE" : "VoE"} PreReq batch</p>
            <NewBatchSlotGrid courseId={courseId} side={`${preCal}_prereq`} week={preWeek} onChange={setPreWeek} onStaff={preStaff} disabled={busy} from={pl.plan.prereq.start ?? ""} testId="enrol-new-prereq-week" masterDays /></div> : null}
          {pl.plan?.newPrereq && stepAt === "prereq" && preSched && courseId ? <PlacementSchedule courseId={courseId} week={preSched.week} units={preSched.units} prereq title="PreReq schedule" testId="prereq-schedule" open /> : null}
          {pl.plan && stepAt === "units" ? <UnitsStep plan={pl.plan} busy={busy || pl.loading} onStart={(d) => pl.set({ regularStart: d })} studentReg={studentReg}
            schedule={regSched && courseId ? <PlacementSchedule courseId={courseId} week={regSched.week} units={regSched.units} prereq={false} title={`Regular schedule${pl.plan.newRegular ? " · new batch" : ""}`} testId="regular-schedule" /> : undefined}
            batchPicker={<div className="space-y-2">
              {/* // rule-policy: technical enrol-default-batch 2026-12-07 owner (ENROL-DEFAULT-BATCH): ready = active, a free seat and (Regular) a weekly timetable; layout and wording only, no configurable value. */}
              {/* BATCH-AT-FIRST-STUDENT (owner 2026-12-11): no Regular batch with a seat: the batch is made with this student, its trainer and room
                  picked in the next step (no empty batch is made here). */}
              {/* // rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): a new batch only with its first student; wording only, no configurable value. */}
              {pl.plan?.newRegular && !done ? <div className="mb-2 rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-xs text-primary-900" data-testid="enrol-new-regular">
                <p className="font-semibold"><i className="ri-add-circle-line mr-1" aria-hidden="true" />New {cal === "coe" ? "CoE" : "VoE"} Regular batch{pl.plan.regular.next ? " (every batch is full)" : ""}</p>
              </div> : null}
              {pl.plan?.newRegular && !done && courseId ? <NewBatchSlotGrid courseId={courseId} side={cal} held={pl.plan?.newPrereq ? preWeek : []} heldBy="the new PreReq batch" week={regWeek} onChange={setRegWeek} onStaff={regStaff} disabled={busy} from={pl.plan.regular.chosen ?? ""} testId="enrol-new-regular-week" masterDays /> : null}
              {/* // rule-policy: technical batch-full-prereq-hold 2026-12-07 owner (BATCH-FULL-PREREQ-HOLD): a full Regular batch is warned about; a new one inherits the master calendar and gets its own week; wording only, no configurable value. */}
              {batches && batches.regular.length && !done ? <fieldset className="mb-2 grid gap-1.5 sm:grid-cols-2" data-testid="enrol-join-or-new">
                <legend className="mb-1 text-xs font-semibold text-foreground-800">Regular batch</legend>
                {([[false, "Join a Regular batch", `${batches.regular.length} Regular batch${batches.regular.length === 1 ? "" : "es"}: pick one below`], [true, "Create a new Regular batch", "Made with this student: you pick its trainer, room and class times"]] as [boolean, string, string][]).map(([v, label, help]) =>
                  <label key={label} className={`flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-xs ${wantNew === v ? "border-primary-400 bg-primary-50" : "border-background-200 bg-white"}`}>
                    {/* // rule-policy: technical join-or-new-regular 2026-12-15 owner (JOIN-OR-NEW-REGULAR): the choice only; no configurable value. */}
                    <input type="radio" name="enrol-join-or-new" className="mt-0.5" checked={wantNew === v} disabled={busy} onChange={() => setNewPick(v)} />
                    <span><b className="text-sm text-foreground-900">{label}</b><span className="block text-foreground-600">{help}</span></span></label>)}
              </fieldset> : null}
              {batches && !done && !wantNew && fullRegs.length ? <div className="mb-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950" data-testid="enrol-regular-full">
                <p className="font-semibold"><i className="ri-error-warning-line mr-1 text-amber-600" aria-hidden="true" />{fullRegs.map((b) => `${b.name} (${b.filled}/${b.allowed})`).join(", ")} {fullRegs.length === 1 ? "is" : "are"} full.</p>
                <p className="mt-0.5">{canWait ? "This student does the PreReq first and holds no Regular seat until it is Competent; then they join the batch picked, or another Regular batch with a free seat. " : ""}Otherwise the next Regular batch is made with this student, with the trainer and room you pick.</p>

              </div> : null}
              {wantNew ? null : batches ? <div className="mb-2"><BatchPicker kind="Regular" batches={batches.regular} picked={regBatch} onPick={setRegBatch} disabled={busy || !!done || loadingBatches} onActivate={(b) => activate(b, "Regular")} toggling={toggling} onView={setView} note={note} canWait={canWait} /></div> : <LoadingState variant="spinner" label="Loading batches" />}
          </div>} /> : null}
          {pl.plan && stepAt === "resources" ? <ResourcesStep plan={pl.plan} busy={busy || pl.loading} choices={pl.choices} set={pl.set} weeks={{ regular: pl.plan.newRegular ? regWeek : batches?.regular.find((b) => b.id === (regBatch || pl.plan?.regular.batchId))?.week.map((w) => ({ weekday: w.weekday, start: w.startTime.slice(0, 5), end: w.endTime.slice(0, 5) })), prereq: pl.plan.newPrereq ? preWeek : undefined }}
            onDay={(side, weekday, start, kind, id) => (side === "regular" ? setRegWeek : setPreWeek)((w) => w.map((r) => (r.weekday === weekday && r.start === start ? { ...r, [kind]: id } : r)))} /> : null}
          {/* // rule-policy: technical weekend-backup-rule 2026-12-15 owner: Show the backup setup for new timetables and placements with holiday losses. */}
          {pl.plan && stepAt === "backup" && short ? <BackupHoursStep short={short} configure={newBackupSides} nameOf={staffName} rule={backupRule} onRule={(side, r) => setBackupRule((x) => ({ ...x, [side]: r }))}
            classRows={classRows()} today={pl.plan.today} checking={bkChecking} error={checkErr} course={pl.plan.courseId} calendar={pl.plan.calendar}
            starts={{ prerequisite: pl.plan.prereq.start, regular: pl.choices.regularStart ?? pl.plan.regular.chosen ?? pl.plan.regular.first }}
            staff={{ regular: { trainer: regWeek.find((w) => w.trainerId)?.trainerId || pickOf(pl.choices.regTrainer, pl.plan.regular.resources, "trainer") || pl.plan.regular.resources?.trainers[0]?.id || "",
                room: regWeek.find((w) => w.roomId)?.roomId || pickOf(pl.choices.regRoom, pl.plan.regular.resources, "room") || pl.plan.regular.resources?.rooms[0]?.id || "" },
              prerequisite: { trainer: preWeek.find((w) => w.trainerId)?.trainerId || pickOf(pl.choices.preTrainer, pl.plan.prereq.resources, "trainer") || pl.plan.prereq.resources?.trainers[0]?.id || "",
                room: preWeek.find((w) => w.roomId)?.roomId || pickOf(pl.choices.preRoom, pl.plan.prereq.resources, "room") || pl.plan.prereq.resources?.rooms[0]?.id || "" } }} /> : null}
          {pl.plan && stepAt === "confirm" && !joinOnly && (backupsNow().length || ruleOn(ruleNow()?.prerequisite) || ruleOn(ruleNow()?.regular)) ? <section className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 text-xs" data-testid="confirm-backups">
            <p className="mb-1 text-sm font-bold text-foreground-950">Backup hours</p>
            {(["prerequisite", "regular"] as const).map((side) => { const r = ruleNow()?.[side];
              return r && ruleOn(r) ? <p key={side} data-testid="confirm-backup-rule">{side === "prerequisite" ? "PreReq, every holiday week (this run and the batch\u2019s later runs)" : "Regular, every holiday week"}:{" "}
                {r.how === "hours" ? `up to ${r.extra} h extra after the class on each class day left that week`
                  : r.slots.map((x, i) => `${i + 1}. ${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][x.weekday - 1]} ${x.start}–${x.end}`).join(" · ")}</p> : null; })}
            {backupsNow().map((b, i) => <p key={i}><b>{b.code}</b> · {day(b.date)} {b.start}–{b.end}</p>)}
            <p className="mt-1 text-foreground-600">Saved as one-off classes of their unit with the batch&rsquo;s trainer and room, counted in its hours (tag &ldquo;Backup&rdquo; on the batch calendar).</p></section> : null}
          {pl.plan && stepAt === "confirm" && resourcesMissing(pl.plan, pl.choices) ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800" data-testid="placement-resources-missing">{resourcesMissing(pl.plan, pl.choices)}</p> : null}
          {pl.plan && stepAt === "confirm" && checkErr ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">{checkErr}</p> : null}
          {pl.plan && stepAt === "confirm" ? <ConfirmStep plan={pl.plan} choices={pl.choices} courseLabel={`${course?.code ?? ""} · ${course?.name ?? ""} · ${cal === "coe" ? "CoE" : "VoE"}`} reason={reason} setReason={setReason} prereqRun={preRun} studentId={studentId} joinOnly={joinOnly} /> : null}
          {pl.loading && pl.plan && stepAt !== "course" ? <p className="text-xs text-foreground-500">Working it out again…</p> : null}
          {pl.plan && stepAt === "confirm" && !joinOnly && pl.plan.regular.batchId ? <BatchWeekCalendar batchId={pl.plan.regular.batchId} courseId={courseId}
            courseLabel={`${course?.code ?? ""} · ${course?.name ?? ""} · ${cal === "coe" ? "CoE" : "VoE"}`} room={pl.choices.regRoom || null} trainer={pl.choices.regTrainer || null} /> : null}
          {/* // rule-policy: technical confirm-units 2026-12-10 owner (CONFIRM-UNITS): "also show his unit-wise calendar": display of the placement plan's timeline; no configurable value. */}
          {pl.plan && stepAt === "confirm" && !joinOnly && pl.plan.timeline.length ? <section className="rounded-xl border border-background-200 bg-white p-3" data-testid="confirm-units">
            <h3 className="mb-2 text-sm font-semibold text-foreground-900">The student&rsquo;s units, in order</h3><Timeline plan={pl.plan} /></section> : null}
          {stepAt === "confirm" ? <p className="text-xs text-foreground-500"><i className="ri-information-line mr-1" aria-hidden="true" />Catch-up batches are not offered here: add one from the student&rsquo;s units once they are enrolled.</p> : null}
        </> : null}
        {paused ? <EnrolAnyway message={paused} busy={busy} onOverride={(reason) => submit(reason)} /> : null}
        {error ? <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">{error}
</div> : null}
        {/* // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value. */}
        {done ? <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-green-800">{done}</p> : null}
      </div>
    </Modal>
    <BatchView batch={view ? [...(batches?.regular ?? []), ...(batches?.prerequisite ?? [])].find((b) => b.id === view.id) ?? view : null} onClose={() => setView(null)} busy={!!toggling}
      onDisable={(b) => void setActive(b, false).then((okd) => { if (okd) setView(null); })} />
    {/* // rule-policy: technical auto-parallel-batch 2026-12-08 owner (AUTO-PARALLEL-BATCH): the extra Regular batch from the suggestion (Week preview); the server checks it. No configurable value. */}
  </>;
}
