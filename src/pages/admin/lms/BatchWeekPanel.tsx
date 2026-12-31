// BATCH-WEEK-EDIT (owner, 2026-12-02: "allow me to edit and add entries in the calendar"; chose "Full edit, Regular too"): a batch's week on
// Cohort / Intake. A Regular batch shows its course's booked CoE / VoE week and an Admin or RTO Manager can change it (days, times, kind,
// room, trainer; add or remove classes): batch_week_save lays the batch's classes out again from tomorrow. PreReq / Catch-up batches show
// their classes' weekly pattern per unit (their classes are set per unit).
import LoadingState from "@/components/ui/LoadingState";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { LOAD_HOURS } from "@/pages/admin/lib/rto";
import WeekClassesTable from "@/pages/admin/lms/WeekClassesEditor";
import CatchUpUnitEdit from "@/pages/admin/lms/CatchUpUnitEdit";
import BatchResourcesNote from "@/pages/admin/lms/BatchResourcesNote";
import BatchWeekGrid from "@/pages/admin/lms/BatchWeekGrid";
import BatchSlotPlanner from "@/pages/admin/lms/BatchSlotPlanner";
import BatchResourcesPanel from "@/pages/admin/lms/BatchResourcesPanel";
import { Modal } from "@/pages/admin/components/ui";
import { timesOnlyAvailability, toMin, useWeekAvailability, weekHours, weekProblems, WEEK_DAYS, type Reserved, type WeekRow } from "@/pages/admin/lib/weekClasses";
import { institutionToday } from "@/lib/timeZone";
import { addDays } from "@/lib/hrTime";

interface WeekSession { weekday: number; startTime: string; endTime: string; type: WeekRow["type"]; roomId: string | null; room: string | null; trainerId: string | null; trainer: string | null; unitCode?: string }
interface BatchWeek { batchId: string; type: string; editable: boolean; active: boolean; calendar: "coe" | "voe" | null; weeklyHours?: number | null; sessions: WeekSession[] }

const KIND: Record<string, string> = { theory: "Theory", practical: "Practical", assessment: "Assessment" };
const clock = (t: string) => { const m = toMin(t); const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`; };
const hoursOf = (s: { startTime: string; endTime: string }) => (toMin(s.endTime) - toMin(s.startTime)) / 60;
const fmtD = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
// rule-policy: technical multi-tenant 2026-12-31 owner (MULTI-TENANT): the day in the organisation's own time zone instead of London's; the rule itself is unchanged.
const tomorrow = () => addDays(institutionToday(), 1);

// BATCH-STAFF-ONCE (owner 2026-12-09: "don't display room and trainer at 2 places in batch"): hideResources when the screen shows the panel itself.
export default function BatchWeekPanel({ batchId, canManage, end, onSaved, hideResources = false }: { batchId: string; canManage: boolean; end: string | null; onSaved?: () => void | Promise<void>; hideResources?: boolean }) {
  const [data, setData] = useState<BatchWeek | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState<WeekRow[] | null>(null);
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    const { data: d, error: e } = await supabase.rpc("batch_week_get", { p_batch: batchId });
    if (e) { setError(e.message); return; }
    setData(d as BatchWeek);
  }, [batchId]);
  useEffect(() => { setData(null); setDraft(null); setNotice(""); setError(""); void load(); }, [load]);
  // WEEK-EDIT-DEFAULT (owner, 2026-12-03: "make this Edit view the default for all batches; + Add a Session"): whoever can change the
  // week sees it as its edit view straight away (Regular: the course week; Catch-up: each unit's own editor); Cancel puts the saved week back.
  const fromSaved = (d: BatchWeek) => d.sessions.map((s) => ({ weekday: s.weekday, start: s.startTime, end: s.endTime, type: s.type, roomId: s.roomId ?? "", trainerId: s.trainerId ?? "" }));
  const editsHere = !!data && canManage && data.editable && data.active;
  // BATCH-WEEK-PLANNER (owner 2026-12-10: "the student already joined the batch, so give the exact same view we just made for the batch, so
  // in future it can be changed the same way"): a Regular batch's week is changed in the slot planner (who is free in each box, per-class
  // trainer and room) instead of the old editor; the batch's students are listed under it.
  // rule-policy: technical batch-week-planner 2026-12-10 owner (BATCH-WEEK-PLANNER): the slot planner and batch_week_save; no configurable value.
  const [courseId, setCourseId] = useState<string | null>(null);
  useEffect(() => { void supabase.from("intake_batches").select("course_id").eq("id", batchId).maybeSingle().then(({ data: b }) => setCourseId((b as { course_id: string } | null)?.course_id ?? null)); }, [batchId]);
  const planner = !!data && data.type === "regular" && canManage && data.editable && data.active && !!courseId;
  useEffect(() => { if (data && canManage && data.editable && data.active && data.type !== "regular") setDraft(fromSaved(data)); }, [data, canManage]);
  // CATCH-UP-WEEK-EDIT (owner, 2026-12-03: "allow editing this view"): a catch-up batch's unit (dates, days, times, room, trainer) is
  // edited from its row here, with the same editor as in Units & students (catch_up_unit_edit lays its classes out again from tomorrow).
  const [unitIds, setUnitIds] = useState<{ code: string; id: string; start: string; end: string }[]>([]);
  // CATCH-UP-CLEAN-VIEW (owner, 2026-12-03: "fix the catch-up batch also"): each unit is a short card (dates, hours a week, its sessions)
  // with Edit; one unit's editor is open at a time.
  // rule-policy: technical catch-up-clean-view 2026-12-03 owner (CATCH-UP-CLEAN-VIEW): layout only; no configurable value.
  const [openUnit, setOpenUnit] = useState<string | null>(null);
  const [editUnit, setEditUnit] = useState<{ id: string; code: string } | null>(null);
  const [editKey, setEditKey] = useState(0);
  useEffect(() => {
    if (data?.type !== "catch_up" || !canManage) return;
    let live = true;
    // rule-policy: technical catch-up-week-edit 2026-12-03 owner (CATCH-UP-WEEK-EDIT): the batch's unit rows read to edit them; no configurable value.
    void supabase.from("intake_batch_units").select("id, unit_id, status, start_date, end_date").eq("batch_id", batchId).neq("status", "cancelled").order("start_date").then(async ({ data: rows }) => {
      const list = (rows ?? []) as { id: string; unit_id: string; start_date: string; end_date: string }[];
      if (!list.length) return;
      const { data: units } = await supabase.from("cms_course_units").select("id, code").in("id", [...new Set(list.map((r) => r.unit_id))]);
      const code = new Map(((units ?? []) as { id: string; code: string }[]).map((u) => [u.id, u.code]));
      if (live) setUnitIds(list.map((r) => ({ code: code.get(r.unit_id) ?? "", id: r.id, start: r.start_date, end: r.end_date })).filter((u) => u.code));
    });
    return () => { live = false; };
  }, [data?.type, batchId, canManage]);

  const own: Reserved[] = useMemo(() => (data?.sessions ?? []).map((s) => ({ weekday: s.weekday, start: s.startTime, end: s.endTime, roomId: s.roomId ?? "", trainerId: s.trainerId ?? "" })), [data]);
  const from = tomorrow();
  // RESOURCES-FOLLOW-STUDENTS (owner 2026-12-08): the week is changed by days, times and type only; the batch's classes get their room
  // and trainer from the students in them (one trainer and room for the student's units; empty classes hold none).
  const bookings = useWeekAvailability(draft ?? [], draft ? from : "", end ?? "", [], own);
  const av = timesOnlyAvailability(bookings, draft ?? []);
  const problems = draft ? weekProblems(draft, av, true) : [];
  // WEEKLY-HOURS-ONLY (owner 2026-12-12): a Regular or PreReq batch's week adds up to exactly its side's hours (batch_week_get weeklyHours).
  const target = data?.weeklyHours != null ? Number(data.weeklyHours) : data?.calendar ? LOAD_HOURS[data.calendar] : null;

  const save = async () => {
    if (!draft) return;
    setSaving(true); setError(""); setNotice("");
    const { data: out, error: e } = await supabase.rpc("batch_week_save", { p_batch: batchId, p_week: draft.map((w) => ({ weekday: w.weekday, startTime: w.start, endTime: w.end, type: w.type, roomId: null, trainerId: null })) });
    setSaving(false);
    if (e) { setError(e.message); return; }
    const res = out as { classes: number; from: string; week: BatchWeek };
    setData(res.week);
    setNotice(`Week saved. ${res.classes} class${res.classes === 1 ? "" : "es"} laid out again from ${new Date(res.from + "T00:00:00").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}; earlier classes stay as they were.`);
    await onSaved?.();
  };

  if (!data) return error ? <p role="alert" className="text-sm text-red-700">{error}</p> : <LoadingState variant="table" rows={4} columns={6} label="Loading the week" />;
  const total = (draft ? weekHours(draft) : data.sessions.reduce((n, s) => n + hoursOf(s), 0));
  const perUnit = data.type === "catch_up";
  // COE-WEEK-CAP (owner, 2026-12-04: "we can't allow 24 hrs at all anywhere for a CoE week"): a CoE week over 20 h is shown red and is not saved
  // (the database refuses it too, intake_class_times_coe_cap).
  // rule-policy: technical coe-week-cap 2026-12-04 owner (COE-WEEK-CAP): a CoE week is lms.coe_weekly_study_hours (20) h at most; checked again by the database.
  const over = target != null && total > target + 0.001;
  const off = !perUnit && target != null && Math.abs(total - target) > 0.01;
  return <div className="space-y-3">
    {!hideResources && (data.calendar === "coe" || data.calendar === "voe") ? <BatchResourcesPanel batchId={batchId} canManage={canManage} onChanged={() => { void load(); void onSaved?.(); }} /> : null}
    {planner ? <>
      <BatchSlotPlanner key={batchId} batchId={batchId} courseId={courseId ?? undefined} from={null} onSaved={() => { void load(); void onSaved?.(); }} />
      <BatchWeekGrid batchId={batchId} sessions={data.sessions} showWeek={false} />
    </> : data.type === "regular" && !draft ? <BatchWeekGrid batchId={batchId} sessions={data.sessions} /> : null}
    <BatchResourcesNote batchId={batchId} onFixed={() => { void load(); void onSaved?.(); }} />
    {planner ? null : <>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-background-200 bg-background-100/60 px-3 py-2 text-sm">
      {/* // rule-policy: technical batch-week-detail 2026-12-02 owner (BATCH-WEEK-DETAIL): the week's hours, shown only; the server checks what the master needs. */}
      {!perUnit ? <span className={over ? "font-semibold text-red-700" : total === target ? "font-semibold text-green-800" : "font-semibold text-foreground-900"}>{Math.round(total * 100) / 100} h a week{target != null ? ` (exactly ${target} h)` : ""}{over ? ` · ${Math.round((total - target) * 100) / 100} h too many` : off ? ` · ${Math.round((target - total) * 100) / 100} h short` : ""}</span>
        : <span className="text-foreground-700">This batch&rsquo;s classes are set per unit; this is their weekly pattern.</span>}
      {canManage && data.editable && !draft ? <button type="button" disabled={!data.active} title={data.active ? "Change days, times, rooms and trainers; add or remove classes" : "Resume the batch first"}
        onClick={() => { setNotice(""); setError(""); setDraft(data.sessions.map((s) => ({ weekday: s.weekday, start: s.startTime, end: s.endTime, type: s.type, roomId: s.roomId ?? "", trainerId: s.trainerId ?? "" }))); }}
        className="ml-auto inline-flex items-center gap-1 rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50"><i className="ri-edit-line" aria-hidden="true" />Edit week</button> : null}
    </div>
    {notice ? <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p> : null}
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
    {/* // rule-policy: technical week-edit-default 2026-12-03 owner (WEEK-EDIT-DEFAULT): the batch week opens as its edit view; layout and wording only, no configurable value. */}
    {data.type === "catch_up" && canManage && unitIds.length ? <div className="space-y-2" data-testid="catch-up-week-edit">
      {unitIds.map((u) => {
        const mine = data.sessions.filter((x) => x.unitCode === u.code);
        const hrs = mine.reduce((n, x) => n + hoursOf(x), 0);
        const isOpen = openUnit === u.id;
        return <section key={u.id} className={`rounded-lg border ${isOpen ? "border-primary-300 shadow-sm" : "border-background-200"}`}>
          <div className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-foreground-950">{u.code}</p>
              <p className="text-xs text-foreground-600">{fmtD(u.start)} – {fmtD(u.end)} · {hrs} h a week · {mine.length} session{mine.length === 1 ? "" : "s"}</p>
            </div>
            <button type="button" onClick={() => { setOpenUnit(isOpen ? null : u.id); setNotice(""); }} aria-expanded={isOpen}
              className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-semibold ${isOpen ? "border border-background-300 text-foreground-800 hover:bg-background-100" : "bg-primary-600 text-white hover:bg-primary-700"}`}>
              <i className={isOpen ? "ri-close-line" : "ri-edit-line"} aria-hidden="true" />{isOpen ? "Close" : "Edit"}</button>
          </div>
          {!isOpen && mine.length ? <ul className="flex flex-wrap gap-1.5 border-t border-background-100 px-3 py-2">{mine.map((x, k) =>
            <li key={k} className="rounded-md border border-background-200 bg-background-100/60 px-2 py-1 text-[11px] leading-tight">
              <span className="font-semibold text-foreground-900">{WEEK_DAYS[x.weekday - 1]} {clock(x.startTime)}–{clock(x.endTime)}</span>
              <span className="block text-foreground-600">{x.room ?? "No room"} · {x.trainer ?? "No trainer"}</span></li>)}</ul> : null}
          {isOpen ? <div className="border-t border-background-200 p-3">
            <CatchUpUnitEdit key={`${u.id}-${editKey}`} unitBatchId={u.id} onCancel={() => { setOpenUnit(null); setEditKey((k) => k + 1); }}
              onDone={(msg) => { setNotice(msg); setOpenUnit(null); setEditKey((k) => k + 1); void load(); void onSaved?.(); }} />
          </div> : null}
        </section>;
      })}
    </div> : draft ? <>
      <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">Changing this week changes this batch only: its classes are laid out again from tomorrow inside the master unit dates (no class in a term break or on a public holiday). Today&rsquo;s and past classes, hand-changed ones and attendance stay.</p>
      {/* // rule-policy: technical week-no-hours-no-add 2026-12-07 owner (WEEK-NO-HOURS-NO-ADD): + is off when the CoE week has no hours left (COE-WEEK-CAP); no configurable value. */}
      <WeekClassesTable course={{ batchId }} week={draft} onChange={setDraft} av={av} disabled={saving} timesOnly
        noAdd={target != null && total >= target - 0.001 ? `No hours left: this week needs exactly ${target} h and has ${Math.round(total * 100) / 100} h. Shorten or remove a session first.` : ""} />
      {problems.length ? <ul className="list-disc rounded-lg border border-amber-200 bg-amber-50 py-2 pl-8 pr-3 text-xs text-amber-900">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" disabled={saving} onClick={() => { setDraft(editsHere && data ? fromSaved(data) : null); setError(""); }} className="rounded-md border border-background-300 bg-background-50 px-3 py-1.5 text-sm font-semibold text-foreground-800 hover:bg-background-100">{editsHere ? "Undo changes" : "Cancel"}</button>
        <button type="button" disabled={saving || !draft.length || problems.length > 0 || over || (!perUnit && target != null && Math.abs(weekHours(draft) - target) > 0.01)} title={target != null ? `The week must add up to exactly ${target} h` : undefined} onClick={() => void save()}
          className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{saving ? "Saving…" : "Save the week"}</button>
      </div>
    </> : <>
      {/* SESSION-WEEK-GRID: the saved week, shown only; a box opens that session's details. */}
      <WeekClassesTable course={{ batchId }} week={fromSaved(data)} onChange={() => undefined} av={bookings} readOnly autoFit={false}
        labels={(i) => ({ room: data.sessions[i]?.room, trainer: data.sessions[i]?.trainer, unit: perUnit ? data.sessions[i]?.unitCode ?? null : null })} />
      {!data.sessions.length ? <p className="text-sm text-foreground-500">No classes in this week.</p> : null}
    </>}
    </>}
    {/* // rule-policy: technical catch-up-week-edit 2026-12-03 owner (CATCH-UP-WEEK-EDIT): a catch-up unit edited from the weekly view (catch_up_unit_edit checks it); no configurable value. */}
    {editUnit ? <Modal open title={`Edit ${editUnit.code} · catch-up`} width="max-w-5xl" onClose={() => setEditUnit(null)}>
      <CatchUpUnitEdit unitBatchId={editUnit.id} onCancel={() => setEditUnit(null)}
        onDone={(msg) => { setEditUnit(null); setNotice(msg); void load(); void onSaved?.(); }} />
    </Modal> : null}
  </div>;
}
