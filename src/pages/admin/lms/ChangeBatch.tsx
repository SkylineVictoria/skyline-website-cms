import { useEffect, useRef, useState } from "react";
import { Modal } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";
import BatchSlotPlanner from "@/pages/admin/lms/BatchSlotPlanner";
import { useRoomsStaff } from "@/pages/admin/lib/roomsStaff";
import { WeekMini } from "@/pages/admin/lms/NewBatchPanel";
import { ChangePlacementDrawer } from "@/pages/admin/components/StudentPlace";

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
  // TIMES-FIRST-SAME-WINDOW (owner 2026-12-11: "if time hasn't been selected by the admin, the admin must select the time once; once he
  // accepts the time, allow Change batch in the same window"; replaces CONFIRM-WAITING-TIMES' drawer, ONE-CLICK-CONFIRM and
  // SCHEDULE-WAITING-TIMES): picking a batch waiting for students opens its Session weekly timetable below it in this window (free trainer
  // and room suggested per box); Use these times, or Accept these times when they are already right, accepts them; only then the reason and
  // Change batch open. The server still refuses a waiting batch without a trainer and room on every class time.
  // rule-policy: technical times-first-same-window 2026-12-11 owner (TIMES-FIRST-SAME-WINDOW): the existing slot planner, batch_week_save and batch_change_student; no configurable value.
  const [reload, setReload] = useState(0);
  const [courseOf, setCourseOf] = useState<string | undefined>(undefined);
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});
  const [savedFor, setSavedFor] = useState("");
  useEffect(() => {
    void supabase.rpc("batch_change_options", { p_batch: from.id }).then(({ data, error: e }) => {
      if (e) { setError(e.message); setOpts([]); return; }
      setOpts((data ?? []) as ChangeOption[]);
    });
  }, [from.id, reload]);
  // MOVE-TO-DEACTIVATED (owner 2026-12-15: "allow me to change batch and make inactive batch to active plz"): the deactivated batches of the
  // same kind, course and calendar are listed too; picking one activates it (batch_set_active) and then moves the student (batch_change_student).
  // rule-policy: technical move-to-deactivated 2026-12-15 owner (MOVE-TO-DEACTIVATED): the existing activate and change calls; the database checks both; no configurable value.
  // OFF-WEEK + OFF-DELETE (owner 2026-12-15: "show weekly schedule of Deactivated batches too also allow to delete deactivated batch too"):
  // each deactivated batch shows its weekly class times (day, time, trainer, room) and its dates, and has Delete (asked first; cohort_delete
  // refuses a batch with students, attendance or a Regular batch using it).
  // rule-policy: technical off-week-calendar 2026-12-15 owner (OFF-WEEK-CALENDAR): a deactivated batch's week as the Mon–Sun boxes (WeekMini); display only.
  // rule-policy: technical off-week-delete 2026-12-15 owner (OFF-WEEK-DELETE): display and the existing cohort_delete; no configurable value.
  type OffWeek = { weekday: number; start_time: string; end_time: string; room_id: string | null; trainer_id: string | null };
  const [offOpts, setOffOpts] = useState<{ id: string; name: string; week: OffWeek[]; start: string | null; end: string | null }[]>([]);
  const { rooms: roomList, staff: staffList } = useRoomsStaff();
  const [delOff, setDelOff] = useState<string | null>(null); const [delBusy, setDelBusy] = useState(false);
  useEffect(() => { let live = true;
    void (async () => {
      const { data: f } = await supabase.from("intake_batches").select("course_id, calendar, cohort_type").eq("id", from.id).maybeSingle();
      const row = f as { course_id: string | null; calendar: string | null; cohort_type: string | null } | null;
      if (!row?.course_id) return;
      let qy = supabase.from("intake_batches").select("id, name, code").eq("course_id", row.course_id).eq("is_active", false).is("archived_at", null).neq("id", from.id);
      if (row.cohort_type) qy = qy.eq("cohort_type", row.cohort_type);
      if (row.calendar) qy = qy.eq("calendar", row.calendar);
      const { data } = await qy.order("name");
      const list = (data ?? []) as { id: string; name: string | null; code: string | null }[];
      const ids = list.map((x) => x.id);
      const [{ data: wk }, { data: un }] = ids.length ? await Promise.all([
        supabase.from("batch_week_times").select("batch_id, weekday, start_time, end_time, room_id, trainer_id").in("batch_id", ids),
        supabase.from("intake_batch_units").select("batch_id, start_date, end_date").in("batch_id", ids)]) : [{ data: [] }, { data: [] }];
      const weeks = (wk ?? []) as (OffWeek & { batch_id: string })[], units = (un ?? []) as { batch_id: string; start_date: string | null; end_date: string | null }[];
      if (live) setOffOpts(list.map((x) => { const u = units.filter((y) => y.batch_id === x.id);
        return { id: x.id, name: x.name ?? x.code ?? "A batch", week: weeks.filter((y) => y.batch_id === x.id).sort((a, z) => a.weekday - z.weekday || a.start_time.localeCompare(z.start_time)),
          start: u.map((y) => y.start_date ?? "").filter(Boolean).sort()[0] ?? null, end: u.map((y) => y.end_date ?? "").filter(Boolean).sort().slice(-1)[0] ?? null }; }));
    })();
    return () => { live = false; }; }, [from.id, reload]);
  const pickedOff = offOpts.find((o) => o.id === pick) ?? null;
  const nm = (list: { id: string; name: string }[], id: string | null) => (id ? list.find((x) => x.id === id)?.name ?? "" : "");
  const deleteOff = async (id: string) => {
    setDelBusy(true); setError("");
    const { error: e } = await supabase.rpc("cohort_delete", { p_cohort: id });
    setDelBusy(false); setDelOff(null);
    if (e) { setError(e.message); return; }
    if (pick === id) setPick("");
    setReload((n) => n + 1);
  };
  const picked = opts?.find((o) => o.id === pick) ?? null;
  // OFF-BATCH-TIMES (owner 2026-12-15, on R1 with "480 classes have students but no room or trainer" after a move: "manage state properly
  // so this doesnt happen"): a deactivated batch whose week has no trainer or room (let go when its last student left) is not moved into
  // straight away: Activate it first (it then waits for students, as any empty batch), and its times, trainer and room are picked in the
  // same slot planner as a waiting batch; only then Change batch opens. So no student lands on classes without a trainer and room.
  // rule-policy: technical off-batch-times 2026-12-15 owner (OFF-BATCH-TIMES): batch_set_active and the existing waiting-batch steps; no configurable value.
  const offNoStaff = !!pickedOff && pickedOff.week.length > 0 && pickedOff.week.some((w) => !w.room_id || !w.trainer_id);
  const [activating, setActivating] = useState(false);
  const activateFirst = async () => {
    if (!pickedOff) return;
    setActivating(true); setError("");
    const a = await supabase.rpc("batch_set_active", { p_batch: pickedOff.id, p_active: true });
    setActivating(false);
    if (a.error) { setError(`${pickedOff.name}: ${a.error.message}`); return; }
    setReload((n) => n + 1); // it comes back as an active batch waiting for students: its times step opens below
  };
  const needTimes = !!picked?.waiting && !accepted[picked.id];
  // REASON-HINT (owner 2026-12-11: "why?" at a greyed Change batch): once the batch (and its times) are chosen the cursor goes to the reason,
  // and the button says what it still needs.
  // rule-policy: technical reason-hint 2026-12-11 owner (REASON-HINT): display only; the reason stays required by the server. No configurable value.
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (pick && !needTimes) reasonRef.current?.focus(); }, [pick, needTimes]);
  const missing = !pick ? "Pick the new batch." : offNoStaff ? `Activate ${pickedOff?.name ?? "the batch"} and pick its trainer and room first.` : needTimes ? "Accept the batch's times first." : !reason.trim() ? "Type the reason to change the batch." : "";
  // the week just saved is accepted once the batch has its trainer and room on every class time
  useEffect(() => { if (savedFor && opts?.some((o) => o.id === savedFor && o.staffReady)) { setAccepted((m) => ({ ...m, [savedFor]: true })); setSavedFor(""); } }, [savedFor, opts]);
  useEffect(() => {
    if (!picked?.waiting) return;
    void supabase.from("intake_batches").select("course_id").eq("id", picked.id).maybeSingle().then(({ data }) => setCourseOf((data as { course_id: string | null } | null)?.course_id ?? undefined));
  }, [picked?.id, picked?.waiting]);
  const kind = from.type === "regular" ? "Regular" : from.type === "prerequisite" ? "PreReq" : "Catch-up";
  const save = async () => {
    if (!pick || !reason.trim() || busy || needTimes || offNoStaff) return;
    setBusy(true); setError("");
    if (pickedOff) {
      const a = await supabase.rpc("batch_set_active", { p_batch: pickedOff.id, p_active: true });
      if (a.error) { setBusy(false); setError(`${pickedOff.name}: ${a.error.message}`); return; }
    }
    // rule-policy: technical batch-change-student 2026-12-06 owner (BATCH-CHANGE-STUDENT): the student's batch changed to another of the same kind, with a reason; the server checks it.
    const { data, error: e } = await supabase.rpc("batch_change_student", { p_enrolment: student.enrolmentId, p_from: from.id, p_to: pick, p_reason: reason.trim() });
    setBusy(false);
    if (e) { setError(pickedOff ? `${pickedOff.name} is now active, but the student was not moved: ${e.message}` : e.message); if (pickedOff) setReload((n) => n + 1); return; }
    const r = data as { to: string; units: number };
    await onDone(`${student.name} moved to ${r.to}: ${r.units} unit${r.units === 1 ? "" : "s"} still to come moved with them.`);
  };
  const step = (n: number, text: string, done: boolean) => <p className="flex items-center gap-2 font-semibold text-foreground-900">
    <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold text-white ${done ? "bg-emerald-600" : "bg-primary-600"}`}>{done ? <i className="ri-check-line" aria-hidden="true" /> : n}</span>{text}</p>;
  return <Modal open width={picked?.waiting && needTimes ? "max-w-6xl" : "max-w-lg"} onClose={() => { if (!busy) onClose(); }} title={`Change ${kind} batch · ${student.name}`}>
      {/* // rule-policy: technical batch-change-student 2026-12-06 owner (BATCH-CHANGE-STUDENT): what moves and what stays; the server checks it. No configurable value. */}
    <form className="space-y-3 text-sm" data-testid="batch-change-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <p className="text-foreground-700">Now in <b>{from.name}</b>. Pick another {kind} batch of {from.courseCode ?? "this course"} {from.calendar ? from.calendar.toUpperCase() : ""}: the units still to come move with the student; finished units and results stay.</p>
      {!opts ? <LoadingState variant="panel" rows={3} label="Loading the batches" /> : !opts.length && !offOpts.length ? <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">
        There is no other active {kind} batch for this course and calendar. Make one with <b>+ Batch</b> (Another {kind} batch, its own times), then change the batch here.</p>
        : <fieldset className="space-y-1.5"><legend className="mb-1">{step(1, "New batch", !!pick)}</legend>
          {opts.map((o) => {
            const full = o.allowed !== null && o.filled >= o.allowed;
            return <label key={o.id} className={`flex items-start gap-2 rounded-lg border p-2 ${pick === o.id ? "border-primary-400 bg-primary-50" : "border-background-200"} ${full ? "opacity-60" : "cursor-pointer"}`}>
              <input type="radio" name="change-batch" className="mt-1" disabled={busy || full} checked={pick === o.id} onChange={() => setPick(o.id)} />
              <span className="min-w-0"><b>{o.name}</b>{o.ownCalendar ? <span className="ml-1.5 rounded-full bg-background-200 px-1.5 py-px text-2xs font-semibold">Own calendar</span> : null}
                {o.waiting ? <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-px text-2xs font-semibold text-amber-900">Waiting for students</span> : null}
                <span className="block text-xs text-foreground-600">{o.week ?? "No class times yet"}{o.start ? ` · ${fmt(o.start)} – ${fmt(o.end)}` : ""}</span>
                {/* // rule-policy: technical batch-change-student 2026-12-06 owner (BATCH-CHANGE-STUDENT): seats shown and reason asked; the server checks them. No configurable value. */}
                <span className={`block text-xs ${full ? "font-semibold text-red-700" : "text-foreground-500"}`}>{o.filled} of {o.allowed ?? "—"} seats taken{full ? " · full" : ""}</span>
                {o.waiting ? <span className="block text-xs text-foreground-500">No student yet: pick it, then confirm its times; the student becomes its first and the batch active.</span> : null}</span>
            </label>;
          })}
          {offOpts.map((o) => <label key={o.id} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2 ${pick === o.id ? "border-primary-400 bg-primary-50" : "border-dashed border-background-300"}`} data-testid="batch-change-off">
            <input type="radio" name="change-batch" className="mt-1" disabled={busy} checked={pick === o.id} onChange={() => setPick(o.id)} />
            <span className="min-w-0"><b>{o.name}</b><span className="ml-1.5 rounded-full bg-background-200 px-1.5 py-px text-2xs font-semibold text-foreground-700">Deactivated</span>
              <span className="mt-0.5 block" data-testid="batch-change-off-week"><WeekMini empty="No class times yet" rows={o.week.map((r) => ({ wd: r.weekday, start: r.start_time.slice(0, 5), end: r.end_time.slice(0, 5),
                room: nm(roomList, r.room_id) || null, trainer: nm(staffList, r.trainer_id) || null }))} /></span>
              {o.start ? <span className="block text-xs text-foreground-500">{fmt(o.start)} – {fmt(o.end)}</span> : null}
              <span className="block text-xs text-foreground-600">Picking it activates {o.name} and moves the student into it when you save.</span>
              {delOff === o.id ? <span className="mt-1 flex flex-wrap items-center gap-2 rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs text-red-900" role="alert">Delete {o.name}? Its planned classes go with it.
                <button type="button" disabled={delBusy} onClick={(e) => { e.preventDefault(); void deleteOff(o.id); }} className="rounded bg-red-600 px-2 py-0.5 font-semibold text-white hover:bg-red-700 disabled:opacity-50">{delBusy ? "Deleting…" : "Yes, delete"}</button>
                <button type="button" onClick={(e) => { e.preventDefault(); setDelOff(null); }} className="font-semibold underline">No</button></span>
                : <button type="button" disabled={busy} onClick={(e) => { e.preventDefault(); setDelOff(o.id); }} data-testid="batch-change-off-delete"
                  className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-foreground-500 hover:text-red-700"><i className="ri-delete-bin-line" aria-hidden="true" />Delete {o.name}</button>}</span></label>)}</fieldset>}
      {offNoStaff && pickedOff ? <section className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950" data-testid="batch-change-off-nostaff">
        {step(2, `Trainer and room of ${pickedOff.name}`, false)}
        <p>{pickedOff.name} has no trainer or room (they were let go when its last student left). Activate it, then pick its times, trainer and room here before the student moves in.</p>
        <button type="button" disabled={activating || busy} onClick={() => void activateFirst()} data-testid="batch-change-off-activate"
          className="rounded-md bg-primary-600 px-3 py-1.5 font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{activating ? `Activating ${pickedOff.name}…` : `Activate ${pickedOff.name} and pick its times`}</button>
      </section> : null}
      {picked?.waiting ? <section className="space-y-2 rounded-lg border border-background-200 p-3" data-testid="batch-change-times">
        {step(2, `Times of ${picked.name}`, !needTimes)}
        {needTimes ? <>
          <p className="text-xs text-foreground-600">Pick the days and times, accept or change the suggested trainer and room, then <b>Use these times</b>. If the times shown are already right, <b>Accept these times</b>.</p>
          <BatchSlotPlanner key={picked.id} batchId={picked.id} courseId={courseOf} from={picked.start} onSaved={() => { setSavedFor(picked.id); setReload((n) => n + 1); }} />
          <div className="flex flex-wrap items-center gap-2 border-t border-background-200 pt-2">
            <button type="button" disabled={!picked.staffReady} onClick={() => setAccepted((m) => ({ ...m, [picked.id]: true }))} data-testid="batch-change-accept-times"
              className="rounded-md bg-primary-600 px-3 py-1.5 font-semibold text-white hover:bg-primary-700 disabled:opacity-50">Accept these times</button>
            {!picked.staffReady ? <span className="text-xs text-amber-900">Every class time needs a trainer and room: Use these times saves the suggested ones.</span> : null}
          </div></>
          : <p className="flex flex-wrap items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-900" data-testid="batch-change-times-accepted">
            <i className="ri-checkbox-circle-fill text-emerald-600" aria-hidden="true" />Times accepted: {picked.week ?? ""}
            <button type="button" onClick={() => setAccepted((m) => ({ ...m, [picked.id]: false }))} className="ml-auto font-semibold underline">Change times</button></p>}
      </section> : null}
      <fieldset disabled={needTimes} className={`space-y-3 ${needTimes ? "opacity-50" : ""}`}>
      <label className="block" htmlFor="change-batch-reason">{step(picked?.waiting || offNoStaff ? 3 : 2, "Reason (kept with the student's history)", !!reason.trim())}</label>
      {/* // rule-policy: technical batch-change-student 2026-12-06 owner (BATCH-CHANGE-STUDENT): seats shown and reason asked; the server checks them. No configurable value. */}
      <textarea ref={reasonRef} id="change-batch-reason" rows={2} maxLength={500} value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} placeholder="For example: the student asked for evening classes"
        className="w-full rounded-md border border-background-300 px-3 py-2" />
      </fieldset>
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-red-700">{error}</p> : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {missing && !busy ? <span className="mr-auto text-xs text-amber-800" data-testid="batch-change-missing">{missing}</span> : null}
        <button type="button" disabled={busy} onClick={onClose} className="rounded-md border border-background-300 bg-background-50 px-3 py-1.5 font-semibold">Cancel</button>
        <button type="submit" disabled={busy || !pick || !reason.trim() || needTimes || offNoStaff} data-testid="batch-change-save"
          className="rounded-md bg-primary-600 px-3 py-1.5 font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Moving…" : pickedOff ? `Activate ${pickedOff.name} and move` : "Change batch"}</button>
      </div>
    </form>
  </Modal>;
}

// BATCH-CHANGE-STUDENT-WINDOW (owner, 2026-12-06: "allow me to change the student's batch from the student window"): the Qualification's
// whole-batch places (Regular, PreReq, Catch-up) with Change batch on each, above the Qualification on the student page.
const KIND: Record<string, string> = { regular: "Regular", prerequisite: "PreReq", catch_up: "Catch-up" };
// MOVE-CLOSES-DRAWERS (owner 2026-12-11: "saving batch should close all drawers too"): onMoved gets the message; the caller closes its drawer.
// rule-policy: technical move-closes-drawers 2026-12-11 owner (MOVE-CLOSES-DRAWERS): display only; no configurable value.
export function StudentBatches({ enrolmentId, studentName, onChanged, onMoved }: { enrolmentId: string; studentName: string; onChanged?: () => void; onMoved?: (message: string) => void }) {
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
    {/* // rule-policy: technical student-place-screens 2026-12-16 owner (STUDENT-PLACE): STUDENT-PLACE screens (owner 2026-12-16): a Regular / PreReq batch changes through the one Change start / batch drawer; Catch-up keeps its own. */}
    {changing && changing.type !== "catch_up" ? <ChangePlacementDrawer enrolmentId={enrolmentId} title={`Change start / batch · ${studentName}`} onClose={() => setChanging(null)}
      onDone={(m) => { setChanging(null); setNotice(m); setN((x) => x + 1); onChanged?.(); onMoved?.(m); }} /> : null} {changing && changing.type === "catch_up" ? <ChangeBatch from={changing} student={{ enrolmentId, name: studentName }} onClose={() => setChanging(null)}
      onDone={async (m) => { setChanging(null); setNotice(m); setN((x) => x + 1); onChanged?.(); onMoved?.(m); }} /> : null}
  </div>;
}
