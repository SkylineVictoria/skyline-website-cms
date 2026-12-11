import { useEffect, useState } from "react";
import { Modal } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";
import Drawer from "@/components/ui/Drawer";
import BatchSlotPlanner from "@/pages/admin/lms/BatchSlotPlanner";

/** The batch a student is in now. */
export interface BatchRef { id: string; name: string; type: string; courseCode?: string | null; calendar?: string | null }
const fmt = (s: string | null) => (s ? new Date(s.slice(0, 10) + "T00:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");

// BATCH-CHANGE-STUDENT (owner, 2026-12-06: "allow admin to change his regular, prereq and catch-up batch in case the student wants custom timing,
// anytime"): the other active batches of the same kind, course and calendar, with their class times and seats; a reason is required. The
// units still to come move to the new batch; finished units and results stay.
interface ChangeOption { id: string; name: string; type: string; ownCalendar: boolean; filled: number; allowed: number | null; start: string | null; end: string | null; week: string | null;
  /** CHANGE-TO-WAITING-BATCH (owner 2026-12-11): a batch waiting for its first student; it takes one once it has a trainer and room. */
  waiting?: boolean; staffReady?: boolean }
export default function ChangeBatch({ from, student, onClose, onDone }: { from: BatchRef; student: { enrolmentId: string; name: string }; onClose: () => void; onDone: (message: string) => Promise<void> }) {
  const [opts, setOpts] = useState<ChangeOption[] | null>(null);
  const [pick, setPick] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // CONFIRM-WAITING-TIMES (owner 2026-12-11: "allow admin to confirm time for that batch and add student in it"): a waiting batch without its
  // trainer and room opens its Session weekly timetable here (free trainer and room suggested per box); once saved it is picked for the student.
  // rule-policy: technical confirm-waiting-times 2026-12-11 owner (CONFIRM-WAITING-TIMES): the existing slot planner and batch_week_save; the server checks the move. No configurable value.
  const [confirmFor, setConfirmFor] = useState<ChangeOption | null>(null);
  const [courseOf, setCourseOf] = useState<string | undefined>(undefined);
  const [reload, setReload] = useState(0);
  const [pending, setPending] = useState("");
  // the batch whose times were just confirmed is picked once it can take the student
  useEffect(() => { if (pending && opts?.some((o) => o.id === pending && o.staffReady)) { setPick(pending); setPending(""); } }, [pending, opts]);
  // ONE-CLICK-CONFIRM (owner 2026-12-11: "Use these times must be selected once the admin clicks one time"): once the saved week gives the
  // batch its trainer and room, the timetable closes by itself and the batch is picked for the student.
  // rule-policy: technical one-click-confirm 2026-12-11 owner (ONE-CLICK-CONFIRM): display only; no configurable value.
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (saved && confirmFor && opts?.some((o) => o.id === confirmFor.id && o.staffReady)) { setSaved(false); setPick(confirmFor.id); setConfirmFor(null); } }, [saved, opts, confirmFor]);
  const closeConfirm = () => { if (confirmFor) setPending(confirmFor.id); setConfirmFor(null); setReload((n) => n + 1); };
  useEffect(() => {
    void supabase.rpc("batch_change_options", { p_batch: from.id }).then(({ data, error: e }) => {
      if (e) { setError(e.message); setOpts([]); return; }
      const list = (data ?? []) as ChangeOption[];
      setOpts(list);
    });
  }, [from.id, reload]);
  useEffect(() => {
    if (!confirmFor) return;
    void supabase.from("intake_batches").select("course_id").eq("id", confirmFor.id).maybeSingle().then(({ data }) => setCourseOf((data as { course_id: string | null } | null)?.course_id ?? undefined));
  }, [confirmFor]);
  const kind = from.type === "regular" ? "Regular" : from.type === "prerequisite" ? "PreReq" : "Catch-up";
  const save = async () => {
    if (!pick || !reason.trim() || busy) return;
    setBusy(true); setError("");
    // rule-policy: technical batch-change-student 2026-12-06 owner (BATCH-CHANGE-STUDENT): the student's batch changed to another of the same kind, with a reason; the server checks it.
    const { data, error: e } = await supabase.rpc("batch_change_student", { p_enrolment: student.enrolmentId, p_from: from.id, p_to: pick, p_reason: reason.trim() });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as { to: string; units: number };
    await onDone(`${student.name} moved to ${r.to}: ${r.units} unit${r.units === 1 ? "" : "s"} still to come moved with them.`);
  };
  return <Modal open width="max-w-lg" onClose={() => { if (!busy) onClose(); }} title={`Change ${kind} batch · ${student.name}`}>
      {/* // rule-policy: technical batch-change-student 2026-12-06 owner (BATCH-CHANGE-STUDENT): what moves and what stays; the server checks it. No configurable value. */}
    <form className="space-y-3 text-sm" data-testid="batch-change-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <p className="text-foreground-700">Now in <b>{from.name}</b>. Pick another {kind} batch of {from.courseCode ?? "this course"} {from.calendar ? from.calendar.toUpperCase() : ""}: the units still to come move with the student; finished units and results stay.</p>
      {!opts ? <LoadingState variant="panel" rows={3} label="Loading the batches" /> : !opts.length ? <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">
        There is no other active {kind} batch for this course and calendar. Make one with <b>+ Batch</b> (Another {kind} batch, its own times), then change the batch here.</p>
        : <fieldset className="space-y-1.5"><legend className="mb-1 font-semibold text-foreground-900">New batch</legend>
          {opts.map((o) => {
            // rule-policy: technical change-to-waiting-batch 2026-12-11 owner (CHANGE-TO-WAITING-BATCH): a waiting batch without its trainer and room can't be picked yet; the server checks it. No configurable value.
            const full = o.allowed !== null && o.filled >= o.allowed, noStaff = !!o.waiting && o.staffReady === false;
            return <label key={o.id} className={`flex items-start gap-2 rounded-lg border p-2 ${pick === o.id ? "border-primary-400 bg-primary-50" : "border-background-200"} ${full || noStaff ? "opacity-60" : "cursor-pointer"}`}>
              <input type="radio" name="change-batch" className="mt-1" disabled={busy || full || noStaff} checked={pick === o.id} onChange={() => setPick(o.id)} />
              <span className="min-w-0"><b>{o.name}</b>{o.ownCalendar ? <span className="ml-1.5 rounded-full bg-background-200 px-1.5 py-px text-2xs font-semibold">Own calendar</span> : null}
                {o.waiting ? <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-px text-2xs font-semibold text-amber-900">Waiting for students</span> : null}
                <span className="block text-xs text-foreground-600">{o.week ?? "The intake's class times"}{o.start ? ` · ${fmt(o.start)} – ${fmt(o.end)}` : ""}</span>
                {/* // rule-policy: technical batch-change-student 2026-12-06 owner (BATCH-CHANGE-STUDENT): seats shown and reason asked; the server checks them. No configurable value. */}
                <span className={`block text-xs ${full ? "font-semibold text-red-700" : "text-foreground-500"}`}>{o.filled} of {o.allowed ?? "—"} seats taken{full ? " · full" : ""}</span>
                {noStaff ? <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-amber-900">Its times need a trainer and room first.
                    <button type="button" onClick={(e) => { e.preventDefault(); setConfirmFor(o); }} data-testid="batch-change-confirm-times"
                      className="rounded-md bg-primary-600 px-2 py-1 font-semibold text-white hover:bg-primary-700">Confirm its times</button></span>
                  // SCHEDULE-WAITING-TIMES (owner 2026-12-11: "allow me to schedule time since batch time is not scheduled"): a waiting batch's times
                  // can be set again here before its first student joins.
                  // rule-policy: technical schedule-waiting-times 2026-12-11 owner (SCHEDULE-WAITING-TIMES): opens the existing timetable; no configurable value.
                  : o.waiting ? <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-foreground-500">The student is its first: the batch becomes active with them.
                    <button type="button" onClick={(e) => { e.preventDefault(); setConfirmFor(o); }} data-testid="batch-change-schedule-times"
                      className="rounded-md border border-primary-300 bg-white px-2 py-1 font-semibold text-primary-800 hover:bg-primary-50">Change its times</button></span> : null}</span>
            </label>;
          })}</fieldset>}
      <label className="block font-semibold text-foreground-900" htmlFor="change-batch-reason">Reason (kept with the student's history)</label>
      {/* // rule-policy: technical batch-change-student 2026-12-06 owner (BATCH-CHANGE-STUDENT): seats shown and reason asked; the server checks them. No configurable value. */}
      <textarea id="change-batch-reason" rows={2} maxLength={500} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} placeholder="For example: the student asked for evening classes"
        className="w-full rounded-md border border-background-300 px-3 py-2" />
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-red-700">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <button type="button" disabled={busy} onClick={onClose} className="rounded-md border border-background-300 bg-background-50 px-3 py-1.5 font-semibold">Cancel</button>
        <button type="submit" disabled={busy || !pick || !reason.trim()} data-testid="batch-change-save"
          className="rounded-md bg-primary-600 px-3 py-1.5 font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Moving…" : "Change batch"}</button>
      </div>
    </form>
    {confirmFor ? <Drawer title={`Confirm times · ${confirmFor.name}`} onClose={closeConfirm} layer="z-[85]" testId="batch-change-times"
      actions={<div className="flex items-center justify-end gap-2">
        {opts?.find((o) => o.id === confirmFor.id)?.staffReady ? <span className="text-xs font-semibold text-emerald-800">Times confirmed: Done picks the batch for {student.name}.</span> : null}
        <button type="button" onClick={closeConfirm} className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700">Done</button></div>}>
      <p className="mb-3 text-sm text-foreground-700">Pick the days and times, accept or change the suggested trainer and room, then <b>Use these times</b>: the batch is picked and you come back here to give the reason and Change batch; {student.name} becomes the batch&rsquo;s first student.</p>
      <BatchSlotPlanner batchId={confirmFor.id} courseId={courseOf} from={confirmFor.start} onSaved={() => { setSaved(true); setReload((n) => n + 1); }} />
    </Drawer> : null}
  </Modal>;
}

// BATCH-CHANGE-STUDENT-WINDOW (owner, 2026-12-06: "allow me to change the student's batch from the student window"): the Qualification's
// whole-batch places (Regular, PreReq, Catch-up) with Change batch on each, above the Qualification on the student page.
const KIND: Record<string, string> = { regular: "Regular", prerequisite: "PreReq", catch_up: "Catch-up" };
export function StudentBatches({ enrolmentId, studentName, onChanged }: { enrolmentId: string; studentName: string; onChanged?: () => void }) {
  const [list, setList] = useState<BatchRef[] | null>(null);
  const [changing, setChanging] = useState<BatchRef | null>(null);
  const [notice, setNotice] = useState("");
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    void (async () => {
      const { data: rows } = await supabase.from("batch_students").select("batch_id").eq("enrolment_id", enrolmentId).is("archived_at", null).is("unit_id", null);
      const ids = [...new Set(((rows ?? []) as { batch_id: string }[]).map((r) => r.batch_id))];
      if (!ids.length) { if (live) setList([]); return; }
      const { data: bs } = await supabase.from("intake_batches").select("id, name, code, cohort_type, calendar, course_id").in("id", ids);
      const batches = (bs ?? []) as { id: string; name: string | null; code: string | null; cohort_type: string; calendar: string | null; course_id: string | null }[];
      const courseIds = [...new Set(batches.map((b) => b.course_id).filter((x): x is string => !!x))];
      const { data: cs } = courseIds.length ? await supabase.from("cms_courses").select("id, code").in("id", courseIds) : { data: [] };
      const code = new Map(((cs ?? []) as { id: string; code: string }[]).map((c) => [c.id, c.code]));
      const order = ["regular", "prerequisite", "catch_up"];
      if (live) setList(batches.map((b) => ({ id: b.id, name: b.name ?? b.code ?? "Batch", type: b.cohort_type, calendar: b.calendar, courseCode: b.course_id ? code.get(b.course_id) ?? null : null }))
        .sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || a.name.localeCompare(b.name)));
    })();
    return () => { live = false; };
  }, [enrolmentId, n]);
  if (!list?.length) return null;
  return <div className="mb-3 rounded-card border border-background-200 bg-background-50 px-4 py-3" data-testid="student-batches">
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Batches</span>
      {/* // rule-policy: technical batch-change-student 2026-12-06 owner (BATCH-CHANGE-STUDENT-WINDOW): the student's batches with Change batch; the server checks it. No configurable value. */}
      {list.map((b) => <span key={b.id} className="inline-flex items-center gap-1.5 rounded-full border border-background-300 bg-white py-0.5 pl-2.5 pr-1 text-xs">
        <b>{KIND[b.type] ?? b.type}</b> · {b.name}
        <button type="button" onClick={() => { setNotice(""); setChanging(b); }} data-testid="student-batch-change"
          className="rounded-full bg-primary-50 px-2 py-0.5 font-semibold text-primary-800 hover:bg-primary-100">Change batch</button></span>)}
    </div>
    {notice ? <p role="status" className="mt-2 text-xs text-green-800">{notice}</p> : null}
    {changing ? <ChangeBatch from={changing} student={{ enrolmentId, name: studentName }} onClose={() => setChanging(null)}
      onDone={async (m) => { setChanging(null); setNotice(m); setN((x) => x + 1); onChanged?.(); }} /> : null}
  </div>;
}
