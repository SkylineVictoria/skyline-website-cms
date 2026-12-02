import { useEffect, useState } from "react";
import { awaitingLabel, doneLabel } from "@/pages/admin/lib/officeUse";
import AttemptPdfButton from "./AttemptPdfButton";
import { Link } from "react-router-dom";
import { Badge, Button, Field, Modal, Select, TextArea, TextInput, Toggle } from "@/pages/admin/components/ui";
import { Drawer } from "@/pages/admin/components/rto/shared";
import { Empty } from "@/pages/admin/components/rto/overlay";
import { useToast } from "@/pages/admin/components/toastContext";
import { fmtDateTime, fromLocalInput, STATE_LABEL, toLocalInput } from "@/lib/assessment/api";
import { ruleNumber } from "@/lib/businessRules";
import { supabase } from "@/pages/admin/lib/supabase";

/** LMS-BATCHES (2026-11-25): an assignment's window comes from the intake's Master unit dates (CoE / VoE), not class sessions. */
type MasterWindow = { intake_unit_id: string; opens_at: string; closes_at: string; master_kind: string | null; master_cycle: number | null; start_date: string; end_date: string };
async function masterWindow(assessmentId: string, intakeId: string): Promise<MasterWindow | null> {
  const { data, error } = await supabase.rpc("asm_master_window", { p_assessment: assessmentId, p_intake: intakeId });
  if (error) return null;
  return ((data as MasterWindow[] | null) ?? [])[0] ?? null;
}
/**
 * ASM-DATES (owner 2026-11-27): when late work is allowed for the assessment, an assignment needs "Late until" (the last moment late
 * work is accepted); the database refuses an assignment without it (asm_assignments_late_until). null while asking.
 */
function useLateAllowed(assessmentId: string): boolean | null {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  useEffect(() => {
    let off = false;
    // rule-policy: technical asm-late-setting-read Reads the existing late_submission setting (allow / block, block when none); the owner's rule adds no new value.
    void supabase.rpc("asm_late_allowed", { p_assessment: assessmentId }).then(({ data, error }) => { if (!off) setAllowed(error ? false : data === true); });
    return () => { off = true; };
  }, [assessmentId]);
  return allowed;
}
// rule-policy: technical asm-late-setting-read Reads the existing late_submission setting (allow / block, block when none); the owner's rule adds no new value.
const lateHint = (allowed: boolean | null) => (allowed ? "Late work is allowed for this assessment: the last moment it is accepted, after the due date." : "Optional: late work is accepted until then.");

const windowText = (w: MasterWindow | null | undefined) => (w ? `${fmtDateTime(w.opens_at)} – ${fmtDateTime(w.closes_at)} (${(w.master_kind ?? "coe").toUpperCase()} Master${w.master_cycle ? `, cycle ${w.master_cycle}` : ""})` : "No Master dates for this unit in the intake");
import { asmAdmin, ATTEMPT_REASON_PRESETS, notCountedLine, type AssignmentRow, type AssignmentStudent, type AttemptChip, type BatchOption, type ResetPreview, type StaffOption, type UnitBatchOption } from "@/pages/admin/lib/assessments";

const dayText = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
const batchWindowText = (b: UnitBatchOption | undefined) => (b ? `${dayText(b.startDate)} 00:00 – ${dayText(b.endDate)} 23:59 (the batch's dates)` : "");

const fail = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

/** Assignments of one assessment: intakes, dates, trainers, practical sessions, and the students with their attempts. */
export default function AssignmentsPanel({ assessmentId, courseId, assignments, canAssign, onChanged, onOpenAttempt }: {
  assessmentId: string; courseId: string; assignments: AssignmentRow[]; canAssign: boolean; onChanged: () => void; onOpenAttempt: (attemptId: string) => void;
}) {
  const { push } = useToast();
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<AssignmentRow | null>(null);
  return (
    <div className="space-y-3">
      <section className="overflow-hidden rounded-xl border border-background-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-background-200 bg-background-50 px-4 py-2.5">
          <p className="text-sm font-semibold text-foreground-900">Assignments <span className="font-normal text-foreground-500">· students come from the unit batch (or the intake), assessors from its trainer</span></p>
          <span className="flex flex-wrap items-center gap-3"><AutoAssignSwitch assessmentId={assessmentId} canAssign={canAssign} onChanged={onChanged} />
            <Button size="sm" icon="ri-send-plane-line" disabled={!canAssign} title={canAssign ? "" : "Publish a version first"} onClick={() => setCreating(true)}>Assign</Button></span>
        </div>
        {assignments.length === 0 ? <div className="p-4"><Empty icon="ri-group-line" title="Not assigned yet" text="Once published, assign the assessment to one or more batches of its unit." /></div> : (
          <ul className="divide-y divide-background-100" data-testid="assignments-list">{assignments.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm hover:bg-background-50">
              <button type="button" className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left" onClick={() => setOpen(a)}>
                <span className="min-w-0 flex-1 truncate font-semibold text-foreground-900">{a.onlyStudent ? `One student: ${a.onlyStudent.name} (exception)` : a.unitBatch ? `Batch ${a.unitBatch.name}` : a.intake || a.batchName}</span>
                <span className="hidden shrink-0 text-xs text-foreground-600 sm:inline">v{a.versionNo} · due {fmtDateTime(a.dueAt)}{a.lateUntil ? ` · late until ${fmtDateTime(a.lateUntil)}` : ""}</span>
                <span className="shrink-0 text-xs text-foreground-600">{a.eligibleCount} student{a.eligibleCount === 1 ? "" : "s"}</span>
              </button>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-2xs font-semibold ${a.status === "open" ? "bg-green-100 text-green-900" : a.status === "cancelled" ? "bg-amber-100 text-amber-900" : "bg-background-100 text-foreground-600"}`}>{a.status === "open" ? "Open" : a.status === "cancelled" ? "Cancelled" : "Closed"}</span>
              {a.unitBatch ? <Link to="/admin/lms/unit-batches" className="shrink-0 text-xs font-semibold text-primary-700 hover:underline">Batches</Link>
                : <Link to={`/admin/lms/intakes#${a.intakeId || a.batchId}`} className="shrink-0 text-xs font-semibold text-primary-700 hover:underline">Intake page</Link>}
            </li>))}</ul>
        )}
      </section>
      {creating ? <CreateDrawer assessmentId={assessmentId} courseId={courseId} assignments={assignments} onClose={() => setCreating(false)} onDone={() => { setCreating(false); onChanged(); push("Assigned."); }} /> : null}
      {open ? <AssignmentDrawer assignment={open} onClose={() => setOpen(null)} onChanged={() => { onChanged(); }} onOpenAttempt={onOpenAttempt} /> : null}
    </div>
  );
}

function CreateDrawer({ assessmentId, courseId, assignments, onClose, onDone }: { assessmentId: string; courseId: string; assignments: AssignmentRow[]; onClose: () => void; onDone: () => void }) {
  // ASM-ASSIGN-SIMPLE (owner 2026-12-01): the unit's batches, all ticked; dates and trainer come from the batch; late work until the batch's
  // last day + lms.assessment_late_days_after_batch_end days (set by the database); the rest under "Advanced". Intakes only for older courses
  // (no unit batches).
  const [mode, setMode] = useState<"group" | "single">("group");
  const [unitBatches, setUnitBatches] = useState<UnitBatchOption[] | null>(null);
  const [pickedUnit, setPickedUnit] = useState<string[]>([]);
  const [batches, setBatches] = useState<BatchOption[]>([]);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [trainers, setTrainers] = useState<string[]>([]);
  const [ownDates, setOwnDates] = useState(false);
  const [availableFrom, setAvailableFrom] = useState(toLocalInput(new Date().toISOString()));
  const [dueAt, setDueAt] = useState(toLocalInput(new Date(Date.now() + ruleNumber("lms.assessment_assignment_default_days", 7) * 86400000).toISOString()));
  const [lateUntil, setLateUntil] = useState("");
  const lateAllowed = useLateAllowed(assessmentId);
  // rule-policy: business lms.assessment_late_days_after_batch_end ASM-ASSIGN-SIMPLE (owner 2026-12-01): shows the database's late-until default (batch end + the rule's days)
  const lateDays = ruleNumber("lms.assessment_late_days_after_batch_end", 7);
  const [rule, setRule] = useState<"follow_master" | "keep">("follow_master");
  const [windows, setWindows] = useState<Record<string, MasterWindow | null>>({});
  const [notes, setNotes] = useState("");
  const [events, setEvents] = useState<{ kind: string; title: string; startsAt: string; endsAt: string }[]>([]);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  // batches that already have a live assignment of this assessment are shown, not ticked
  // rule-policy: technical asm-assign-simple ASM-ASSIGN-SIMPLE (owner 2026-12-01): the simplified Assign dialog (batch dates, late-until from the database); no value of its own.
  const assigned = new Set(assignments.filter((a) => a.status !== "cancelled" && a.unitBatchId).map((a) => a.unitBatchId as string));
  useEffect(() => {
    void supabase.rpc("asm_unit_batches", { p_assessment: assessmentId }).then(({ data, error }) => {
      const list = error ? [] : ((data ?? []) as UnitBatchOption[]);
      setUnitBatches(list);
      setPickedUnit(list.filter((b) => !assigned.has(b.id)).map((b) => b.id));
    });
  }, [assessmentId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void asmAdmin<BatchOption[]>("batch_list", { courseId }).then(setBatches).catch(() => setBatches([])); void asmAdmin<StaffOption[]>("staff_list").then(setStaff).catch(() => setStaff([])); }, [courseId]);
  const target: "batch" | "intake" = unitBatches === null || unitBatches.length > 0 ? "batch" : "intake";
  useEffect(() => {
    if (target !== "intake") return;
    for (const id of picked) if (!(id in windows)) void masterWindow(assessmentId, batches.find((b) => b.id === id)?.intakeId ?? id).then((w) => setWindows((x) => ({ ...x, [id]: w })));
  }, [target, picked, assessmentId, batches, windows]);
  // ASM-NO-ASSESSOR (owner 2026-12-01): warn (not block) when a picked batch / intake has no trainer and no extra assessor is chosen
  const [intakeTrainers, setIntakeTrainers] = useState<Record<string, number>>({});
  useEffect(() => {
    const ids = [...new Set(picked.map((id) => batches.find((b) => b.id === id)?.intakeId ?? id))].filter((id) => !(id in intakeTrainers));
    if (target !== "intake" || ids.length === 0) return;
    void supabase.rpc("asm_intake_trainer_counts", { p_intakes: ids }).then(({ data, error }) => { if (!error) setIntakeTrainers((x) => ({ ...x, ...((data ?? {}) as Record<string, number>) })); });
  }, [target, picked, batches, intakeTrainers]);
  const noAssessor = trainers.length > 0 ? [] : target === "batch"
    ? (unitBatches ?? []).filter((b) => pickedUnit.includes(b.id) && !assigned.has(b.id) && !b.trainer).map((b) => b.name)
    : picked.filter((id) => intakeTrainers[batches.find((b) => b.id === id)?.intakeId ?? id] === 0).map((id) => batches.find((b) => b.id === id)?.name ?? "An intake");
  const useBatchDates = !ownDates;
  const missingMaster = target === "intake" && useBatchDates && picked.some((id) => windows[id] === null);
  const chosen = target === "batch" ? pickedUnit : picked;
  // rule-policy: technical asm-late-setting-read Reads the existing late_submission setting (allow / block, block when none); the owner's rule adds no new value.
  const lateMissing = lateAllowed === true && !lateUntil && (target === "intake" || ownDates);
  const submit = async () => {
    setBusy(true); setError("");
    try {
      // rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): an assessment is assigned to a unit batch or an intake; fixed, no configurable value.
      const out = await asmAdmin<{ ok: boolean; created: number; errors: { message: string }[] }>("assignment_create", { assessmentId, ...(target === "batch" ? { unitBatchIds: pickedUnit } : { batchIds: picked }),
        availableFrom: useBatchDates ? undefined : fromLocalInput(availableFrom), dueAt: useBatchDates ? undefined : fromLocalInput(dueAt), lateUntil: lateUntil ? fromLocalInput(lateUntil) : undefined,
        trainerStaffIds: trainers, reassignRule: rule, notes, events: events.filter((e) => e.startsAt).map((e) => ({ ...e, startsAt: fromLocalInput(e.startsAt), endsAt: fromLocalInput(e.endsAt) })) });
      if (out.errors?.length) setError(out.errors.map((e) => e.message).join(" "));
      if (out.created > 0) onDone();
    } catch (e) { setError(fail(e)); } finally { setBusy(false); }
  };
  const lateLine = (b: UnitBatchOption) => {
    // rule-policy: business lms.assessment_late_days_after_batch_end ASM-ASSIGN-SIMPLE (owner 2026-12-01): late work until the batch's last day + the rule's days
    const d = new Date(`${b.endDate}T00:00:00`); d.setDate(d.getDate() + lateDays);
    return `late work until ${d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })} 23:59`;
  };
  return (
    // rule-policy: technical asm-assign-simple ASM-ASSIGN-SIMPLE (owner 2026-12-01): the simplified Assign dialog (batch dates, late-until from the database); no value of its own.
    <Drawer open title="Assign" onClose={onClose} width="max-w-2xl" footer={<><Button variant="outline" onClick={onClose}>Cancel</Button>{mode === "group" ? <Button data-testid="assign-submit" disabled={busy || !chosen.length || (ownDates && !dueAt) || missingMaster || lateMissing} onClick={() => void submit()}>Assign{chosen.length > 1 ? ` to ${chosen.length} ${target === "batch" ? "batches" : "intakes"}` : ""}</Button> : null}</>}>
      <div className="space-y-4">
        {/* // rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): the Assign dialog's targets (batches / intakes, or one student as an exception); no value of its own. */}
        <div className="inline-flex rounded-lg border border-background-200 bg-background-50 p-0.5 text-sm" role="tablist" data-testid="assign-mode">
          <button type="button" role="tab" aria-selected={mode === "group"} className={`rounded-md px-3 py-1 ${mode === "group" ? "bg-white font-semibold text-foreground-900 shadow-sm" : "text-foreground-600"}`} onClick={() => setMode("group")}>{target === "batch" ? "Batches" : "Intakes"}</button>
          <button type="button" role="tab" aria-selected={mode === "single"} className={`rounded-md px-3 py-1 ${mode === "single" ? "bg-white font-semibold text-foreground-900 shadow-sm" : "text-foreground-600"}`} onClick={() => setMode("single")} data-testid="assign-mode-single">A single student (exception)</button>
        </div>
        {/* // rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): the single-student exception form (manual dates, reason, assessor); no value of its own. */}
        {mode === "single" ? <SingleStudentPanel assessmentId={assessmentId} staff={staff} lateAllowed={lateAllowed} lateDays={lateDays} onDone={onDone} /> : <>
        {target === "batch" ? <div data-testid="assign-unit-batches"><span className="mb-1.5 block text-label font-medium text-foreground-800">Batches of this unit <span className="font-normal text-foreground-500">· the students allocated to a batch take it; it opens on the batch's first day, is due at the end of its last day, and its trainer marks it</span></span>
          {unitBatches === null ? <p className="text-sm text-foreground-600">Loading…</p>
            : <ul className="grid gap-1">{unitBatches.map((b) => {
              const done = assigned.has(b.id);
              return <li key={b.id}><label className={`flex items-center gap-2 rounded-lg border border-background-200 bg-white px-2.5 py-1.5 text-sm ${done ? "opacity-60" : "cursor-pointer hover:border-primary-300"}`} data-testid="assign-batch-row" data-assigned={done ? "true" : "false"}>
                <input type="checkbox" disabled={done} checked={!done && pickedUnit.includes(b.id)} onChange={(e) => setPickedUnit(e.target.checked ? [...pickedUnit, b.id] : pickedUnit.filter((x) => x !== b.id))} />
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{b.name}{b.load ? <span className="ml-1.5 text-2xs font-semibold uppercase text-foreground-500">{b.load}</span> : null}<span className="ml-1.5 text-2xs text-foreground-500">{b.type}</span>{done ? <span className="ml-1.5 text-2xs font-semibold text-foreground-600">already assigned</span> : null}</span>
                  {/* // rule-policy: technical asm-assign-simple ASM-ASSIGN-SIMPLE (owner 2026-12-01): the simplified Assign dialog (batch dates, late-until from the database); no value of its own. */}
                  <span className="block text-xs text-foreground-600">{batchWindowText(b)}{lateAllowed && !ownDates ? ` · ${lateLine(b)}` : ""}</span></span>
                <span className="text-right text-xs text-foreground-600">{b.students} student{b.students === 1 ? "" : "s"}<br />{b.trainer ?? "no trainer yet"}</span></label></li>;
            })}</ul>}
        </div> : <>
        <p className="rounded-md border border-background-200 bg-background-50 px-3 py-2 text-sm text-foreground-700">This unit has no batches: assign to intakes (older courses).</p>
        <div><span className="mb-1.5 block text-label font-medium text-foreground-800">Intakes on this course</span>
          {batches.length === 0 ? <p className="text-sm text-foreground-600">No intakes on this course yet (Courses › Intakes).</p> : <ul className="grid gap-1 sm:grid-cols-2">{batches.map((b) => <li key={b.id}><label className="flex cursor-pointer items-center gap-2 rounded-lg border border-background-200 bg-white px-2.5 py-1.5 text-sm hover:border-primary-300"><input type="checkbox" checked={picked.includes(b.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, b.id] : picked.filter((x) => x !== b.id))} /><span className="min-w-0 flex-1 truncate">{b.name}</span><span className="text-xs text-foreground-500">{b.students}</span></label></li>)}</ul>}</div>
        <div className="rounded-xl border border-background-200 bg-white p-3" data-testid="assignment-master-window">
          <p className="text-sm font-medium text-foreground-900">Dates: the Master unit dates (opens on the unit's start, due at the end of its last day)</p>
          {picked.length ? <ul className="mt-2 space-y-0.5 text-xs text-foreground-700">{picked.map((id) => <li key={id}><span className="font-medium">{batches.find((b) => b.id === id)?.name ?? "Intake"}:</span> {id in windows ? windowText(windows[id]) : "Loading…"}</li>)}</ul> : <p className="mt-1 text-xs text-foreground-600">Pick intakes to see their Master window.</p>}
          {missingMaster ? <p className="mt-1 text-xs text-red-700">An intake has no Master dates for this unit: set your own dates under Advanced.</p> : null}
        </div>
        {/* // rule-policy: technical asm-late-setting-read Reads the existing late_submission setting (allow / block, block when none); the owner's rule adds no new value. */}
        <Field label="Late submissions until" required={lateAllowed === true} hint={lateHint(lateAllowed)}><TextInput type="datetime-local" value={lateUntil} onChange={(e) => setLateUntil(e.target.value)} data-testid="assignment-late-until" /></Field></>}
        {/* // rule-policy: technical asm-late-setting-read Reads the existing late_submission setting (allow / block, block when none); the owner's rule adds no new value. */}
        {target === "batch" && lateAllowed && !ownDates ? <p className="text-xs text-foreground-600" data-testid="assign-late-rule">Late work is allowed: each batch accepts it until its last day + {lateDays} day{lateDays === 1 ? "" : "s"} (Business rule "Late work accepted for").</p> : null}
        {noAssessor.length ? <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status" data-testid="assign-no-assessor">
          No assessor: {noAssessor.join(", ")} {noAssessor.length === 1 ? "has" : "have"} no trainer. Until one is set, only an Admin or RTO Manager can mark it and no trainer is told about submissions. Choose an extra assessor under Advanced, or set the {target === "batch" ? "batch's trainer" : "intake's trainers"} first.
        </p> : null}
        <details className="rounded-xl border border-background-200 bg-white" data-testid="assign-advanced">
          <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-foreground-900">Advanced <span className="font-normal text-foreground-500">· extra assessors, own dates, sessions, notes</span></summary>
          <div className="space-y-4 border-t border-background-200 p-3">
            <Field label={target === "batch" ? "Extra assessors (the batch's trainer is always an assessor)" : "Extra assessors (the intake's trainers are always assessors)"}><Select multiple size={4} value={trainers} onChange={(e) => setTrainers([...e.target.selectedOptions].map((o) => o.value))}>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}{s.email ? ` · ${s.email}` : ""}{s.isTrainer ? "" : " (no trainer role)"}</option>)}</Select></Field>
            <label className="flex items-center gap-2 text-sm text-foreground-800"><input type="checkbox" checked={ownDates} onChange={(e) => setOwnDates(e.target.checked)} data-testid="assign-own-dates" /> Set my own dates (they then no longer follow the {target === "batch" ? "batch" : "Master"})</label>
            {ownDates ? <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Available from"><TextInput type="datetime-local" value={availableFrom} onChange={(e) => setAvailableFrom(e.target.value)} /></Field>
              {/* // rule-policy: technical asm-assign-simple ASM-ASSIGN-SIMPLE (owner 2026-12-01): the simplified Assign dialog (batch dates, late-until from the database); no value of its own. */}
              <Field label="Due" required><TextInput type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} /></Field>
              {/* // rule-policy: technical asm-late-setting-read Reads the existing late_submission setting (allow / block, block when none); the owner's rule adds no new value. */}
              {target === "batch" ? <Field label="Late submissions until" required={lateAllowed === true}><TextInput type="datetime-local" value={lateUntil} onChange={(e) => setLateUntil(e.target.value)} data-testid="assignment-late-until" /></Field> : null}
            </div> : null}
            {target === "intake" ? <Field label="When a student leaves or joins the intake"><Select value={rule} onChange={(e) => setRule(e.target.value as "follow_master" | "keep")}><option value="follow_master">Follow the Master: dates move with the Master unit dates; leavers lose open drafts, joiners are added and told</option><option value="keep">Keep: existing attempts stay as they are</option></Select></Field> : null}
            <div><span className="mb-1.5 block text-label font-medium text-foreground-800">Practical / observation sessions (calendar)</span>
              <ul className="space-y-1.5">{events.map((ev, i) => <li key={i} className="grid gap-1.5 sm:grid-cols-[7rem_1fr_1fr_1fr_auto]"><Select value={ev.kind} onChange={(e) => setEvents(events.map((x, k) => (k === i ? { ...x, kind: e.target.value } : x)))}><option value="practical">Practical</option><option value="observation">Observation</option><option value="other">Other</option></Select><TextInput placeholder="Title" value={ev.title} onChange={(e) => setEvents(events.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)))} /><TextInput type="datetime-local" value={ev.startsAt} onChange={(e) => setEvents(events.map((x, k) => (k === i ? { ...x, startsAt: e.target.value } : x)))} /><TextInput type="datetime-local" value={ev.endsAt} onChange={(e) => setEvents(events.map((x, k) => (k === i ? { ...x, endsAt: e.target.value } : x)))} /><Button size="sm" variant="ghost" icon="ri-delete-bin-line" aria-label="Remove" onClick={() => setEvents(events.filter((_, k) => k !== i))} /></li>)}</ul>
              <Button size="sm" variant="outline" icon="ri-add-line" className="mt-2" onClick={() => setEvents([...events, { kind: "practical", title: "", startsAt: "", endsAt: "" }])}>Add session</Button></div>
            <Field label="Notes for students"><TextArea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          </div>
        </details>
        {error ? <p className="text-sm text-primary-700" role="alert">{error}</p> : null}
        </>}
      </div>
    </Drawer>
  );
}

/**
 * ASM-SINGLE-STUDENT + ASM-DATES-OVERRIDE (owner 2026-12-01): one student as an exception (manual start and end, reason required,
 * audited, Admin / RTO Manager). A student who already takes the assessment gets their dates changed on that assignment instead.
 */
type SingleOption = {
  id: string; name: string; email: string | null; intakeId: string; intake: string;
  batch: { id: string; name: string; trainerId: string | null; trainer: string | null } | null;
  existing: { assignmentId: string; label: string; availableFrom: string | null; dueAt: string | null; lateUntil: string | null; classDueAt: string | null; override: boolean; single: boolean }[] | null;
};
function SingleStudentPanel({ assessmentId, staff, lateAllowed, lateDays, onDone }: { assessmentId: string; staff: StaffOption[]; lateAllowed: boolean | null; lateDays: number; onDone: () => void }) {
  const { push } = useToast();
  const [q, setQ] = useState("");
  const [list, setList] = useState<SingleOption[] | null>(null);
  const [pick, setPick] = useState<SingleOption | null>(null);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [assessor, setAssessor] = useState("");
  const [reason, setReason] = useState("");
  const [confirmEarlier, setConfirmEarlier] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const term = q.trim();
    if (pick || term.length < 2) { if (!pick) setList(null); return; }
    let off = false;
    const timer = setTimeout(() => {
      void supabase.rpc("asm_single_student_options", { p_assessment: assessmentId, p_query: term }).then(({ data, error: e }) => {
        if (off) return;
        if (e) { setError(e.message); setList([]); } else { setError(""); setList((data ?? []) as SingleOption[]); }
      });
    }, 250);
    return () => { off = true; clearTimeout(timer); };
  }, [q, pick, assessmentId]);
  const existing = pick?.existing?.[0] ?? null;
  const choose = (o: SingleOption) => {
    const ex = o.existing?.[0] ?? null;
    // rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): the single-student exception form (manual dates, reason, assessor); no value of its own.
    setPick(o); setStart(ex?.availableFrom ? toLocalInput(ex.availableFrom) : ""); setEnd(ex?.dueAt ? toLocalInput(ex.dueAt) : ""); setReason(""); setConfirmEarlier(false); setError("");
    setAssessor(o.batch?.trainerId ?? "");
  };
  const endIso = end ? fromLocalInput(end) : null;
  const startIso = start ? fromLocalInput(start) : null;
  // rule-policy: technical asm-dates-override ASM-DATES-OVERRIDE (owner 2026-12-01 decision B): an end earlier than the class's due date is allowed after a confirmation; no value of its own.
  const earlier = !!existing?.classDueAt && !!endIso && new Date(endIso).getTime() < new Date(existing.classDueAt).getTime();
  const lateText = () => {
    if (!endIso || !lateAllowed) return null;
    // rule-policy: business lms.assessment_late_days_after_batch_end ASM-SINGLE-STUDENT (owner 2026-12-01): late work until the end + the rule's days (set by the database)
    const d = new Date(endIso); d.setDate(d.getDate() + lateDays);
    return `Late work is accepted until ${fmtDateTime(d.toISOString())} (the end + ${lateDays} day${lateDays === 1 ? "" : "s"}, Business rule "Late work accepted for").`;
  };
  const datesOk = !!startIso && !!endIso && new Date(endIso).getTime() >= new Date(startIso).getTime();
  const ready = !!pick && datesOk && reason.trim().length >= 3 && (!earlier || confirmEarlier) && !busy;
  const save = async () => {
    if (!pick) return;
    setBusy(true); setError("");
    try {
      if (existing) {
        // rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): the single-student exception form (manual dates, reason, assessor); no value of its own.
        const { error: e } = await supabase.rpc("asm_student_dates_override", { p_data: { assignmentId: existing.assignmentId, studentId: pick.id, availableFrom: startIso, dueAt: endIso, reason: reason.trim() } });
        if (e) throw new Error(e.message);
        push(`${pick.name}'s dates changed on ${existing.label}.`);
      } else {
        // rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): the single-student exception form (manual dates, reason, assessor); no value of its own.
        const { error: e } = await supabase.rpc("asm_assign_single_student", { p_data: { assessmentId, studentId: pick.id, availableFrom: startIso, dueAt: endIso, reason: reason.trim(), ...(assessor ? { trainerStaffId: assessor } : {}) } });
        if (e) throw new Error(e.message);
        push(`Assigned to ${pick.name} as an exception.`);
      }
      onDone();
    } catch (e) { setError(fail(e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3" data-testid="assign-single">
      {/* // rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): the single-student exception form (manual dates, reason, assessor); no value of its own. */}
      <p className="rounded-md border border-background-200 bg-background-50 px-3 py-2 text-sm text-foreground-700">A manual exception for one student: you set the start and end, it never follows batch date changes, and the reason is recorded. Only students with an active enrolment in this course are offered.</p>
      {!pick ? <>
        <Field label="Student" hint="Search by name or email (at least 2 characters)."><TextInput autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or email" data-testid="single-search" /></Field>
        {/* // rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): the single-student exception form (manual dates, reason, assessor); no value of its own. */}
        {list === null ? null : list.length === 0 ? <p className="text-sm text-foreground-600">No matching student with an active enrolment in this course.</p> : (
          <ul className="divide-y divide-background-100 overflow-hidden rounded-lg border border-background-200 bg-white">{list.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-sm" data-testid="single-row">
              <span className="min-w-0 flex-1 break-words"><span className="font-medium text-foreground-900">{o.name}</span>{o.email ? <span className="text-foreground-600"> · {o.email}</span> : null}
                <span className="block text-xs text-foreground-500">{o.intake}{o.batch ? ` · ${o.batch.name}${o.batch.trainer ? ` (${o.batch.trainer})` : ""}` : " · no batch for this unit"}{o.existing?.length ? ` · already takes it: ${o.existing[0].label}` : ""}</span></span>
              <Button size="sm" variant="outline" onClick={() => choose(o)}>Choose</Button>
            </li>))}</ul>
        )}
      </> : <div className="space-y-3 rounded-xl border border-background-200 bg-white p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><p className="text-sm"><span className="font-semibold text-foreground-900">{pick.name}</span>{pick.email ? <span className="text-foreground-600"> · {pick.email}</span> : null}<span className="text-foreground-500"> · {pick.intake}</span></p>
          <Button size="sm" variant="ghost" onClick={() => { setPick(null); setError(""); }}>Change student</Button></div>
        {existing ? <p className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900" data-testid="single-existing">
          {/* // rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): the single-student exception form (manual dates, reason, assessor); no value of its own. */}
          Already takes this assessment through <strong>{existing.label}</strong>{existing.availableFrom ? <>: {fmtDateTime(existing.availableFrom)} – {fmtDateTime(existing.dueAt)}</> : null}{existing.override ? " (dates already overridden)" : ""}. No second assignment is made: change their dates on that assignment below. Extensions stay available from the assignment.
        </p> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          {/* // rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): the single-student exception form (manual dates, reason, assessor); no value of its own. */}
          <Field label="Start (Melbourne time)" required><TextInput type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} data-testid="single-start" /></Field>
          <Field label="End (Melbourne time)" required><TextInput type="datetime-local" value={end} onChange={(e) => { setEnd(e.target.value); setConfirmEarlier(false); }} data-testid="single-end" /></Field>
        </div>
        {startIso && endIso && !datesOk ? <p className="text-sm text-primary-700" role="alert">The end is before the start.</p> : null}
        {lateText() ? <p className="text-xs text-foreground-600" data-testid="single-late">{lateText()}</p> : null}
        {earlier ? <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="single-earlier">
          <input type="checkbox" className="mt-0.5" checked={confirmEarlier} onChange={(e) => setConfirmEarlier(e.target.checked)} data-testid="single-earlier-confirm" />
          <span>This end is earlier than the class's due date ({fmtDateTime(existing?.classDueAt ?? null)}): {pick.name} will be due before the rest of the class. Confirm to continue.</span>
        </label> : null}
        {!existing ? (pick.batch?.trainerId ? <p className="text-sm text-foreground-700" data-testid="single-assessor">Assessor: <strong>{pick.batch.trainer}</strong> (their batch trainer).</p> : <>
          <Field label="Assessor" hint="The student has no batch trainer for this unit: pick who marks it. The intake's trainers do not mark a one-student assignment.">
            <Select value={assessor} onChange={(e) => setAssessor(e.target.value)} data-testid="single-assessor-pick"><option value="">No assessor yet</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}{s.email ? ` · ${s.email}` : ""}{s.isTrainer ? "" : " (no trainer role)"}</option>)}</Select>
          </Field>
          {/* // rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): the single-student exception form (manual dates, reason, assessor); no value of its own. */}
          {!assessor ? <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status" data-testid="assign-no-assessor">No assessor: until one is set, only an Admin or RTO Manager can mark it and no trainer is told about the submission.</p> : null}
        </>) : null}
        {/* // rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): the single-student exception form (manual dates, reason, assessor); no value of its own. */}
        <Field label="Reason" required hint="Recorded in the audit with who made the change."><TextArea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="single-reason" /></Field>
        <p className="text-xs text-foreground-500">The student is told (held for review while assessment notices are held).</p>
        {error ? <p className="text-sm text-primary-700" role="alert">{error}</p> : null}
        <div className="flex justify-end"><Button data-testid="single-submit" disabled={!ready} onClick={() => void save()}>{busy ? "Saving…" : existing ? "Change their dates" : `Assign to ${pick.name}`}</Button></div>
      </div>}
    </div>
  );
}

/** ASM-AUTO-ASSIGN (owner 2026-12-01): per assessment, off by default. On: every batch of the unit gets the current version, now and later. */
function AutoAssignSwitch({ assessmentId, canAssign, onChanged }: { assessmentId: string; canAssign: boolean; onChanged: () => void }) {
  const { push } = useToast();
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void supabase.from("asm_assessments").select("auto_assign").eq("id", assessmentId).maybeSingle().then(({ data }) => setOn((data as { auto_assign?: boolean } | null)?.auto_assign === true));
  }, [assessmentId]);
  const set = async (v: boolean) => {
    setBusy(true);
    try {
      const out = await asmAdmin<{ autoAssign: boolean; created: number; moved: number }>("auto_assign_set", { assessmentId, enabled: v });
      setOn(out.autoAssign);
      push(out.autoAssign ? `Auto-assign on${out.created ? `: assigned to ${out.created} more batch${out.created === 1 ? "" : "es"}` : ""}.` : "Auto-assign off: new batches are not assigned automatically.");
      onChanged();
    } catch (e) { push(fail(e)); } finally { setBusy(false); }
  };
  if (on === null) return null;
  return (
    <span className="flex items-center gap-2 text-xs text-foreground-700" data-testid="auto-assign" data-on={on ? "true" : "false"} title={canAssign ? "" : "Publish a version first"}>
      <Toggle label="Assign automatically to every batch of this unit" checked={on} disabled={busy || (!canAssign && !on)} onChange={(v) => void set(v)} />
    </span>
  );
}

export function AssignmentDrawer({ assignment: a, onClose, onChanged, onOpenAttempt }: { assignment: AssignmentRow; onClose: () => void; onChanged: () => void; onOpenAttempt: (id: string) => void }) {
  const { push } = useToast();
  const [students, setStudents] = useState<AssignmentStudent[] | null>(null);
  const [extending, setExtending] = useState<AssignmentStudent | null>(null);
  const [resetting, setResetting] = useState<AssignmentStudent | null>(null);
  const [dueAt, setDueAt] = useState(toLocalInput(a.dueAt));
  const [lateUntil, setLateUntil] = useState(toLocalInput(a.lateUntil));
  const lateAllowed = useLateAllowed(a.assessmentId);
  const [status, setStatus] = useState(a.status);
  const [error, setError] = useState("");
  const [win, setWin] = useState<MasterWindow | null | undefined>(undefined);
  useEffect(() => { void masterWindow(a.assessmentId, a.intakeId).then(setWin); }, [a.assessmentId, a.intakeId]);
  const load = () => asmAdmin<AssignmentStudent[]>("assignment_students", { id: a.id }).then(setStudents).catch((e) => setError(fail(e)));
  useEffect(() => { void load(); }, [a.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => { try { await asmAdmin("assignment_update", { id: a.id, dueAt: fromLocalInput(dueAt), lateUntil: fromLocalInput(lateUntil), status }); push("Assignment saved."); onChanged(); } catch (e) { setError(fail(e)); } };
  const setStudent = async (studentId: string, data: Record<string, unknown>) => { try { await asmAdmin("assignment_student_set", { id: a.id, studentId, ...data }); await load(); onChanged(); } catch (e) { setError(fail(e)); } };
  // rule-policy: technical asm-late-setting-read Reads the existing late_submission setting (allow / block, block when none); the owner's rule adds no new value.
  return (
    <Drawer open title={`${a.assessmentTitle} · ${a.onlyStudent ? `One student: ${a.onlyStudent.name}` : a.unitBatch ? `Batch ${a.unitBatch.name}` : a.intake || a.batchName}`} onClose={onClose} width="max-w-3xl" footer={<><Button variant="outline" onClick={onClose}>Close</Button><Button disabled={lateAllowed === true && !lateUntil} onClick={() => void save()}>Save</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Due"><TextInput type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} /></Field>
          {/* // rule-policy: technical asm-late-setting-read Reads the existing late_submission setting (allow / block, block when none); the owner's rule adds no new value. */}
          <Field label="Late until" required={lateAllowed === true} hint={lateHint(lateAllowed)}><TextInput type="datetime-local" value={lateUntil} onChange={(e) => setLateUntil(e.target.value)} data-testid="assignment-late-until" /></Field>
          <Field label="Status"><Select value={status} onChange={(e) => setStatus(e.target.value as AssignmentRow["status"])}><option value="open">Open</option><option value="closed">Closed</option><option value="cancelled">Cancelled</option></Select></Field>
        </div>
        <p className="text-xs text-foreground-700" data-testid="assignment-master-line">{a.onlyStudent ? "One-student exception: its own dates, never follows the batch or the Master" : <>{a.unitBatch ? `Batch dates: ${dayText(a.unitBatch.startDate)} – ${dayText(a.unitBatch.endDate)}` : <>Master window: {win === undefined ? "Loading…" : windowText(win)}</>}{a.reassignRule === "follow_master" ? " · follows the Master" : " · kept as set"}</>}</p>
        <p className="text-xs text-foreground-600">Assessors: {a.trainers.map((t) => t.name).join(", ") || "none (add trainers to the intake's class setup)"}. Version {a.versionNo}.</p>
        {error ? <p className="text-sm text-primary-700" role="alert">{error}</p> : null}
        <div>
          <span className="mb-1.5 block text-label font-medium text-foreground-800">Students</span>
          {students === null ? <p className="text-sm text-foreground-600">Loading…</p> : students.length === 0 ? <p className="text-sm text-foreground-600">{a.unitBatch ? "No students allocated to this batch yet." : "No active students in this intake."}</p> : (
            <ul className="divide-y divide-background-100 overflow-hidden rounded-xl border border-background-200 bg-white">{students.map((s) => (
              <li key={s.studentId} className={`px-3 py-2 text-sm ${s.excluded ? "opacity-60" : ""}`}>
                {/* the name has its own line (never squeezed by the controls); the controls wrap on the line below */}
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5" data-testid="student-head">
                  <Link to={`/admin/students/${s.studentId}`} className="break-words font-medium text-foreground-900 hover:text-primary-700">{s.name}</Link>
                  <span className="text-xs text-foreground-600">due {fmtDateTime(s.dueAt)}</span>
                  {s.endAt ? <span className="text-xs text-foreground-600" data-testid="student-end">· ends {fmtDateTime(s.endAt)}</span> : null}
                  {/* // rule-policy: technical asm-single-student ASM-SINGLE-STUDENT (owner 2026-12-01): the single-student exception form (manual dates, reason, assessor); no value of its own. */}
                  {s.override ? <span title={s.overrideReason ?? ""} data-testid="student-override"><Badge tone="warn">override · opens {fmtDateTime(s.availableFrom ?? s.dueAt)}</Badge></span> : null}
                  {s.extensionNeeded ? <Badge tone="warn">extension needed</Badge> : null}
                  {s.addedManually ? <Badge tone="accent">added</Badge> : null}
                  {/* // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own. */}
                  {s.officeUse && s.officeUse.status !== "superseded" ? <span className={`text-[11px] ${s.officeUse.status === "awaiting" ? "font-semibold text-amber-800" : "text-foreground-600"}`} data-testid="student-office-use">{s.officeUse.status === "awaiting" ? awaitingLabel(s.officeUse) : doneLabel(s.officeUse)}</span> : null}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <Toggle label="Excluded" checked={s.excluded} onChange={(v) => void setStudent(s.studentId, { excluded: v })} />
                  <Button size="sm" variant="ghost" icon="ri-calendar-event-line" data-testid="student-extend" onClick={() => setExtending(s)}>Extend</Button>
                  <Button size="sm" variant="ghost" icon="ri-restart-line" data-testid="student-reset" disabled={s.attempts.length === 0} onClick={() => setResetting(s)}>Reset attempts</Button>
                </div>
                <AttemptChips student={s} onOpenAttempt={onOpenAttempt} />
              </li>))}</ul>
          )}
        </div>
      </div>
      {extending ? <ExtendDialog assignmentId={a.id} student={extending} onClose={() => setExtending(null)} onDone={async () => { setExtending(null); push("Extension saved for this student."); await load(); onChanged(); }} /> : null}
      {resetting ? <ResetDialog assignmentId={a.id} student={resetting} onClose={() => setResetting(null)} onDone={async (hard) => { setResetting(null); push(hard ? "Attempts reset; the test student's earlier attempts were deleted." : "Attempts reset: the student has a fresh set of attempts."); await load(); onChanged(); }} /> : null}
    </Drawer>
  );
}

/** ASM-END-DATE-RESET: the student's attempts, numbered within their round; each reset starts a new line ("Reset … · Keep / Remove"). */
function AttemptChips({ student: s, onOpenAttempt }: { student: AssignmentStudent; onOpenAttempt: (id: string) => void }) {
  if (s.attempts.length === 0) return <div className="mt-1 text-xs text-foreground-500">Not started</div>;
  const rounds = new Map<number, AttemptChip[]>();
  for (const t of s.attempts) rounds.set(t.round ?? 1, [...(rounds.get(t.round ?? 1) ?? []), t]);
  const resets = s.resets ?? [];
  return (
    <div className="mt-1 space-y-1" data-testid="attempt-rounds">{[...rounds.entries()].map(([round, list]) => {
      const reset = round > 1 ? resets[round - 2] : undefined;
      return (
        <div key={round} className="flex flex-wrap items-center gap-1.5" data-testid="attempt-round" data-round={round}>
          {reset ? <span className="text-2xs font-semibold uppercase text-foreground-500" title={reset.reason ?? ""}>Reset {fmtDateTime(reset.at)}{reset.by ? ` by ${reset.by}` : ""} · {reset.mode === "keep" ? "kept" : "removed"} ·</span> : null}
          {list.map((t) => <button key={t.id} type="button" data-testid="attempt-chip" data-removed={t.removed ? "true" : "false"}
            className={`rounded border px-2 py-0.5 text-xs hover:bg-background-100 ${t.removed ? "border-dashed border-background-300 text-foreground-500 line-through" : "border-background-300 text-foreground-800"}`}
            title={[t.removed ? "Removed by a reset: hidden from the student and the trainer (kept on record)" : null, notCountedLine(t)].filter(Boolean).join(" · ") || undefined}
            onClick={() => onOpenAttempt(t.id)}>Attempt {t.attemptNo}: {STATE_LABEL[t.state] ?? t.state}{t.outcome ? ` · ${t.outcome}` : ""}{t.counted === false ? " · not counted" : ""}</button>)}
          {/* OFFICIAL-PDF-DOWNLOAD (owner 2026-12-02): next to the chips, the official PDF of a Final attempt, the attempt PDF of a returned one */}
          {list.filter((t) => !t.removed && (t.state === "final" || t.state === "returned")).map((t) =>
            <AttemptPdfButton key={`pdf-${t.id}`} attemptId={t.id} state={t.state} compact fileStem={`${s.name.replace(/\W+/g, "-")}`} />)}
        </div>
      );
    })}</div>
  );
}

/** ASM-END-DATE-RESET: an extension for one student (admin only). A date after their end date needs a reason and moves only their end date. */
function ExtendDialog({ assignmentId, student, onClose, onDone }: { assignmentId: string; student: AssignmentStudent; onClose: () => void; onDone: () => Promise<void> }) {
  const [due, setDue] = useState(toLocalInput(student.endAt ?? student.dueAt));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const chosen = due ? fromLocalInput(due) : null;
  const later = !!chosen && !!student.endAt && new Date(chosen).getTime() > new Date(student.endAt).getTime();
  const save = async () => {
    setBusy(true); setError("");
    // rule-policy: technical asm-extension-reason ASM-END-DATE-RESET (owner 2026-11-30 decision 2): the reason goes with a later end date (the server requires and audits it).
    try { await asmAdmin("assignment_student_set", { id: assignmentId, studentId: student.studentId, dueAt: chosen, ...(reason.trim() ? { reason: reason.trim(), note: reason.trim() } : {}) }); await onDone(); }
    catch (e) { setError(fail(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={`Extend: ${student.name}`} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button data-testid="extend-submit" disabled={busy || !chosen || (later && reason.trim().length < 3)} onClick={() => void save()}>{busy ? "Saving…" : "Save extension"}</Button></>}>
      <div className="space-y-3 text-sm" data-testid="extend-dialog">
        {/* // rule-policy: technical asm-extension-wording ASM-END-DATE-RESET (owner 2026-11-30 decisions 1-2): explains the end date and the per-student extension; no value of its own. */}
        <p className="text-foreground-700">Current end date: <strong>{fmtDateTime(student.endAt ?? student.dueAt)}</strong>. An extension applies to this student only; the assignment and the batch keep their dates. The student is due on the later of this date and the assignment's due date (a batch that moves later moves them too), and is reminded again for the new date. Resubmissions are never due after the student's end date.</p>
        <Field label="New due date (Melbourne time)"><TextInput type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} data-testid="extend-date" /></Field>
        {/* // rule-policy: technical asm-extension-reason-field ASM-END-DATE-RESET (owner 2026-11-30 decision 2): the reason is required only for a later end date. */}
        <Field label="Reason" required={later} hint={later ? "Required: this moves the student's end date. Recorded in the audit with the old and new dates." : "Optional for an earlier date."}><TextArea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="extend-reason" /></Field>
        {error ? <p className="text-primary-700" role="alert">{error}</p> : null}
      </div>
    </Modal>
  );
}

/** ASM-END-DATE-RESET: reset one student's attempts (admin only): Keep (earlier attempts stay as history) or Remove (hidden; deleted only for a test student). */
function ResetDialog({ assignmentId, student, onClose, onDone }: { assignmentId: string; student: AssignmentStudent; onClose: () => void; onDone: (hardDeleted: boolean) => Promise<void> }) {
  const [preview, setPreview] = useState<ResetPreview | null>(null);
  const [mode, setMode] = useState<"keep" | "remove" | "">("");
  const [reason, setReason] = useState("");
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { void asmAdmin<ResetPreview>("assignment_attempt_reset_preview", { id: assignmentId, studentId: student.studentId }).then(setPreview).catch((e) => setError(fail(e))); }, [assignmentId, student.studentId]);
  const ready = !!preview && !preview.blocked && !!mode && reason.trim().length >= 3 && (mode === "keep" || word.trim().toUpperCase() === "RESET");
  const run = async () => {
    setBusy(true); setError("");
    try { const out = await asmAdmin<{ hardDeleted: boolean }>("assignment_attempt_reset", { id: assignmentId, studentId: student.studentId, mode, reason: reason.trim() }); await onDone(out.hardDeleted); }
    catch (e) { setError(fail(e)); } finally { setBusy(false); }
  };
  const option = (value: "keep" | "remove", title: string, body: string) => (
    <label className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${mode === value ? "border-primary-500 bg-primary-50" : "border-background-200 bg-white hover:border-primary-300"}`}>
      <input type="radio" name="reset-mode" className="mt-1" checked={mode === value} onChange={() => setMode(value)} data-testid={`reset-mode-${value}`} />
      <span><span className="block font-semibold text-foreground-950">{title}</span><span className="block text-foreground-700">{body}</span></span>
    </label>
  );
  return (
    <Modal open title={`Reset attempts: ${student.name}`} width="max-w-xl" onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button data-testid="reset-submit" disabled={busy || !ready} onClick={() => void run()}>{busy ? "Resetting…" : "Reset attempts"}</Button></>}>
      <div className="space-y-3 text-sm" data-testid="reset-dialog">
        {preview === null && !error ? <p className="text-foreground-600">Loading…</p> : null}
        {/* // rule-policy: technical asm-reset-summary ASM-END-DATE-RESET (owner 2026-11-30): counts from the reset preview and the max_attempts setting; no value of its own. */}
        {preview ? <p className="text-foreground-700" data-testid="reset-summary">{preview.attempts} attempt{preview.attempts === 1 ? "" : "s"} on record ({preview.roundAttempts} in the current round, of {preview.maxAttempts} allowed){preview.files ? `, ${preview.files} file${preview.files === 1 ? "" : "s"}` : ""}. After the reset the student has a fresh {preview.maxAttempts} attempts; attempt 1 opens at once, due by their end date {fmtDateTime(preview.endAt)}.</p> : null}
        {preview?.blocked ? <p className="rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-primary-900" role="alert" data-testid="reset-blocked">{preview.blocked}</p> : null}
        {preview && !preview.blocked ? <>
          <div className="grid gap-2">
            {option("keep", "Keep as history", "Earlier attempts, answers, marks and files stay visible to the student and the trainer as history and no longer count. Attempt 1 starts from the latest answers.")}
            {option("remove", "Remove", preview.testStudent
              // rule-policy: technical asm-reset-remove-wording ASM-END-DATE-RESET (owner 2026-11-30 decision 3): what Remove does for a test student / a real student, from the server's preview.
              ? "Test student: earlier attempts, answers, marks, signatures, receipts and files are deleted permanently. Attempt 1 starts blank."
              : "Earlier attempts are hidden from the student and the trainer. Their records and files are kept on record (only administrators see them, struck through). Attempt 1 starts blank.")}
          </div>
          {/* // rule-policy: technical asm-reset-reason ASM-END-DATE-RESET (owner 2026-11-30): a reset needs a reason (checked by the server too); no configurable value. */}
          <Field label="Reason" required hint="Kept on the attempts it covers and in the audit, with who and when."><TextArea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="reset-reason" /></Field>
          <div className="flex flex-wrap gap-1.5 text-xs">{ATTEMPT_REASON_PRESETS.map((p) => <button key={p} type="button" className="rounded-full border border-background-300 px-2 py-0.5 hover:bg-background-100" onClick={() => setReason(p)}>{p}</button>)}</div>
          {/* // rule-policy: technical asm-reset-confirm-word ASM-END-DATE-RESET (owner 2026-11-30): typing RESET confirms a Remove; a UI safeguard, no configurable value. */}
          {mode === "remove" ? <Field label='Type RESET to confirm' required><TextInput value={word} onChange={(e) => setWord(e.target.value)} data-testid="reset-confirm-word" /></Field> : null}
        </> : null}
        {error ? <p className="text-primary-700" role="alert">{error}</p> : null}
      </div>
    </Modal>
  );
}
