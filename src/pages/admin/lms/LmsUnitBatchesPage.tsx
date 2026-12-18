import { useLiveLocation } from "@/router/recordDrawerCore";
import LoadingState from "@/components/ui/LoadingState";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { supabase } from "@/pages/admin/lib/supabase";
import { Column, CourseColumn, FourColumn, Pick } from "./FourColumn";
import { btn, btnPrimary, fmtDate, fmtTime, inputClass, useCoursesAndRole } from "./fourColumnKit";
import UnitDocumentsPanel from "./UnitDocumentsPanel";
import { BreakDateField } from "@/pages/admin/components/rto/BreakDatePicker";
import { useClosedDays } from "@/pages/admin/lib/closedDays";
import { InheritSign } from "@/components/ui/InheritSign";
import { sign } from "@/components/ui/inheritSigns";

type BType = "prerequisite" | "regular" | "catchup";
interface Batch {
  id: string; unitId: string; unitCode: string; unitName: string; type: BType; name: string | null; start: string; end: string;
  // rule-policy: technical batch-active-by-students 2026-12-02 owner (BATCH-ACTIVE-BY-STUDENTS): active follows the allocations (lms_batches_overview); fixed.
  status: "planned" | "open" | "closed" | "cancelled"; capacity: number | null; allocated: number; master: "coe" | "voe" | null; deviations: number; trainer: string | null; cohort: string | null; active?: boolean;
}
interface Detail {
  trainer: string | null;
  students: { enrolmentId: string; name: string; allocation: string; outcome: string | null; unitStatus: string | null }[];
  sessions: { id: string; date: string; start: string; end: string; status: string; room: string | null }[];
  deviations: { kind: string; plannedStart: string | null; plannedEnd: string | null; actualStart: string | null; actualEnd: string | null; at: string }[];
}
const LABEL: Record<BType, string> = { prerequisite: "Prerequisite", regular: "Regular", catchup: "Catch-up" };
const STYLE: Record<BType, string> = { prerequisite: "bg-amber-100 text-amber-800", regular: "bg-primary-100 text-primary-800", catchup: "bg-purple-100 text-purple-800" };

/** LMS > Batches (one unit each): courses | units | available batches | batch details, students, trainer and delivery sessions. */
// RESOURCE-CALENDAR-POPUPS (owner, 2026-12-03: "don't move users to other screens, use popups"): the Resource calendar opens this page in a popup with `type`.
// rule-policy: technical resource-calendar-popups 2026-12-03 owner (RESOURCE-CALENDAR-POPUPS): the starting filter only; no configurable value.
export default function LmsUnitBatchesPage({ type }: { type?: BType } = {}) {
  const { courses, unfinished, role, courseId, setCourseId, search, setSearch, error, setError } = useCoursesAndRole();
  // STAY-ON-SCREEN: the address this screen is shown at (the drawer's own when it is in a record drawer)
  const liveLocation = useLiveLocation();
  const [rows, setRows] = useState<Batch[]>([]);
  const [loadedFor, setLoadedFor] = useState("");
  const [unitId, setUnitId] = useState("");
  // Cohort / Intake › Batches › Catch-up batches opens this page with ?type=catchup (MENU-REARRANGE, owner 2026-12-01).
  const [filter, setFilter] = useState<"all" | BType>(() => { if (type) return type; const q = new URLSearchParams(liveLocation().search).get("type"); return q === "catchup" || q === "prerequisite" || q === "regular" ? q : "all"; });
  const [batchId, setBatchId] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({ open: false, type: "catchup" as "prerequisite" | "catchup", start: "", end: "", capacity: "" });
  // CLOSED-DAYS: today (Melbourne date of this browser) and the closed days of the year ahead, for the batch date pickers
  const todayIso = useMemo(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }, []);
  const closed = useClosedDays(todayIso, 400, courseId || null);
  const [gen, setGen] = useState({ open: false, calendar: "both" as "voe" | "coe" | "both", months: "12" });
  // BATCH-ADMIN-CONTROL: Admins and RTO Managers edit a batch and place, move or remove students by hand (every change is recorded with its reason).
  const canManage = role.rtoManager || role.admin;
  const [edit, setEdit] = useState<{ name: string; start: string; end: string; trainer: string; room: string; capacity: string; reason: string } | null>(null);
  const [options, setOptions] = useState<{ trainers: { id: string; name: string }[]; rooms: { id: string; name: string }[] }>({ trainers: [], rooms: [] });
  const [adding, setAdding] = useState<{ enrolment: string; reason: string; override: boolean } | null>(null);
  const [candidates, setCandidates] = useState<{ enrolmentId: string; name: string; current: string | null; done: boolean }[]>([]);

  const load = useCallback(async () => {
    if (!courseId) return;
    const { data, error: e } = await supabase.rpc("lms_batches_overview", { p_course: courseId });
    if (e) { setError(e.message); return; }
    setRows((data ?? []) as Batch[]); setLoadedFor(courseId);
  }, [courseId, setError]);
  useEffect(() => { setUnitId(""); setBatchId(""); void load(); }, [load]);
  // a new list resets the batch detail and its open forms, so it waits while one of them is open
  useDataChanged(() => { if (!edit && !adding && !form.open && !gen.open) void load(); });

  const units = useMemo(() => {
    const m = new Map<string, { id: string; code: string; name: string; n: number }>();
    rows.filter((r) => r.status !== "cancelled").forEach((r) => { const u = m.get(r.unitId) ?? { id: r.unitId, code: r.unitCode, name: r.unitName, n: 0 }; u.n += 1; m.set(r.unitId, u); });
    return [...m.values()].sort((a, b) => a.code.localeCompare(b.code));
  }, [rows]);
  useEffect(() => { if (!unitId && units[0]) setUnitId(units[0].id); }, [units, unitId]);
  const batches = useMemo(() => rows.filter((r) => r.unitId === unitId && (filter === "all" || r.type === filter)), [rows, unitId, filter]);
  const batch = rows.find((r) => r.id === batchId);
  useEffect(() => {
    setDetail(null); setEdit(null); setAdding(null);
    if (!batchId) return;
    let live = true;
    void supabase.rpc("lms_batch_detail", { p_batch: batchId }).then(({ data, error: e }) => { if (!live) return; if (e) setError(e.message); else setDetail(data as Detail); });
    return () => { live = false; };
  }, [batchId, rows, setError]);

  const run = async (label: string, fn: () => PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(true); setError(""); setNotice("");
    const res = await fn();
    setBusy(false);
    if (res.error) { setError(res.error.message); return false; }
    setNotice(label); await load(); return true;
  };
  const create = async () => { if (await run("Batch created.", () => supabase.rpc("batch_create", { p_unit: unitId, p_type: form.type, p_start: form.start, p_end: form.end, p_capacity: form.capacity ? Number(form.capacity) : null }))) setForm((f) => ({ ...f, open: false })); };
  // Regular batches come from the course's CoE / VoE master calendar (batch_generate_regular: idempotent, never makes the same batch twice).
  // Each new batch wakes the scheduler, which places students waiting for that unit and closes their exceptions.
  const generate = async () => {
    const months = Math.min(36, Math.max(1, Number(gen.months) || 12));
    const calendars: ("voe" | "coe")[] = gen.calendar === "both" ? ["voe", "coe"] : [gen.calendar];
    setBusy(true); setError(""); setNotice("");
    const made: string[] = [];
    for (const c of calendars) {
      const { data, error: e } = await supabase.rpc("batch_generate_regular", { p_course: courseId, p_calendar: c, p_months: months });
      if (e) { setBusy(false); setError(`${c.toUpperCase()}: ${e.message}`); await load(); return; }
      made.push(`${Number(data ?? 0)} ${c.toUpperCase()}`);
    }
    setBusy(false);
    setNotice(`New regular batches for the next ${months} months: ${made.join(", ")}. Batches that already existed were kept, not repeated. Students waiting for these units were placed automatically.`);
    setGen((g) => ({ ...g, open: false }));
    await load();
  };
  const openEdit = async (b: Batch) => {
    // The current trainer and room ids are read so that saving keeps them unless they are changed.
    const [row, opts] = await Promise.all([supabase.from("intake_batch_units").select("trainer_id, classroom_id").eq("id", b.id).maybeSingle(), supabase.rpc("batch_edit_options")]);
    if (opts.error || row.error) { setError((opts.error ?? row.error)?.message ?? "Could not open the batch."); return; }
    const cur = (row.data ?? {}) as { trainer_id?: string | null; classroom_id?: string | null };
    setOptions(opts.data as typeof options);
    setEdit({ name: b.name ?? "", start: b.start, end: b.end, trainer: cur.trainer_id ?? "", room: cur.classroom_id ?? "", capacity: b.capacity ? String(b.capacity) : "", reason: "" });
  };
  const saveEdit = async (b: Batch) => {
    if (!edit) return;
    if (await run("Batch saved. Class sessions are not moved: change them in Timetable if the dates changed.", () => supabase.rpc("batch_update", {
      p_batch: b.id, p_name: edit.name, p_start: edit.start, p_end: edit.end, p_trainer: edit.trainer || null, p_classroom: edit.room || null,
      p_capacity: edit.capacity ? Number(edit.capacity) : null, p_reason: edit.reason || null }))) setEdit(null);
  };
  const openAdd = async (b: Batch) => {
    setAdding({ enrolment: "", reason: "", override: false });
    const { data, error: e } = await supabase.rpc("lms_enrolments_overview", { p_course: courseId });
    if (e) { setError(e.message); return; }
    type Row = { enrolmentId: string; studentName: string; units: { unitId: string; status: string; batchId: string | null; batchStart: string | null }[] };
    setCandidates(((data ?? []) as Row[]).map((r) => { const u = r.units.find((x) => x.unitId === b.unitId);
      return { enrolmentId: r.enrolmentId, name: r.studentName, current: u?.batchId && u.batchId !== b.id ? u.batchStart : null, done: u?.status === "completed" || u?.status === "recognised" || u?.batchId === b.id }; }));
  };
  const addStudent = async (b: Batch) => {
    if (!adding?.enrolment) return;
    if (await run("Student placed in this batch.", () => supabase.rpc("batch_move_student", { p_enrolment: adding.enrolment, p_batch: b.id, p_reason: adding.reason || null, p_override: adding.override }))) setAdding(null);
  };
  const removeStudent = async (b: Batch, enrolmentId: string, name: string) => {
    if (!window.confirm(`Remove ${name} from this batch? The scheduler will not place them again by itself; add them to another batch if needed.`)) return;
    const { data, error: e } = await supabase.from("batch_allocations").select("id").eq("enrolment_id", enrolmentId).eq("batch_id", b.id).in("allocation_status", ["active", "suspended"]).maybeSingle();
    if (e || !data) { setError(e?.message ?? "This student has no open place in the batch."); return; }
    await run(`${name} removed from the batch.`, () => supabase.rpc("batch_release", { p_allocation: (data as { id: string }).id, p_reason: "Removed by hand" }));
  };
  const setStatus = (b: Batch, status: Batch["status"]) => run(`Batch ${status}.`, () => supabase.rpc("batch_set_status", { p_batch: b.id, p_status: status }));

  return (
    <FourColumn title="Batches" intro="One batch is one unit. Regular batches come from the CoE or VoE master calendar; prerequisite and catch-up batches have their own dates. Students are placed by the scheduler."
      actions={canManage && courseId ? <button className={`${btnPrimary} px-4 py-2 text-sm`} onClick={() => setGen((g) => ({ ...g, open: !g.open }))} aria-expanded={gen.open}>
        <i className="ri-magic-line mr-1" aria-hidden="true" />Generate batches</button> : undefined}
      banner={gen.open ? <section aria-label="Generate regular batches" className="rounded-xl border border-primary-200 bg-primary-50 p-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-[240px] flex-1">
            <h2 className="font-heading text-base font-semibold text-foreground-950">Generate regular batches from the master calendar</h2>
            <p className="mt-1 text-sm text-foreground-700">Makes one batch for every unit start in the master calendar that has no batch yet. Running it again never makes a batch twice. Students waiting for those units are placed straight away.</p>
          </div>
          <fieldset className="flex gap-1" aria-label="Calendar">
            {([["voe", "VoE"], ["coe", "CoE"], ["both", "Both"]] as const).map(([v, l]) => <button key={v} type="button" aria-pressed={gen.calendar === v} onClick={() => setGen({ ...gen, calendar: v })}
              className={`rounded-md border px-3 py-2 text-sm font-semibold ${gen.calendar === v ? "border-primary-500 bg-primary-500 text-background-50" : "border-background-300 bg-background-50 text-foreground-700"}`}>{l}</button>)}
          </fieldset>
          <label className="text-sm font-medium text-foreground-700">Months ahead
            <input id="generate-months" type="number" min={1} max={36} className={`${inputClass} mt-1 block w-24`} value={gen.months} onChange={(e) => setGen({ ...gen, months: e.target.value })} />
          </label>
          <div className="flex gap-2">
            <button disabled={busy} onClick={() => void generate()} className={`${btnPrimary} px-4 py-2 text-sm`}>{busy ? "Generating…" : "Generate"}</button>
            <button onClick={() => setGen({ ...gen, open: false })} className={`${btn} px-4 py-2 text-sm`}>Cancel</button>
          </div>
        </div>
      </section> : undefined}>
      <CourseColumn courses={courses} unfinished={unfinished} courseId={courseId} setCourseId={setCourseId} search={search} setSearch={setSearch} />
      <Column n={2} title="Units">
        {units.map((u) => <Pick key={u.id} active={u.id === unitId} onClick={() => { setUnitId(u.id); setBatchId(""); }}><div className="font-semibold">{u.code}</div><div className="truncate text-xs text-foreground-500">{u.name} · {u.n} batch{u.n === 1 ? "" : "es"}</div></Pick>)}
        {!units.length && courseId && loadedFor !== courseId ? (error ? null : <LoadingState variant="list" rows={6} label="Loading unit batches" />) : !units.length ? <div className="space-y-2 p-2 text-sm text-foreground-500"><p>No batches for this course yet.</p>{canManage ? <button className={btnPrimary} onClick={() => setGen((g) => ({ ...g, open: true }))}>Generate batches</button> : null}</div> : null}
      </Column>
      <Column n={3} title="Available batches" actions={canManage && unitId ? <button className={btnPrimary} onClick={() => setForm((f) => ({ ...f, open: !f.open }))}>New</button> : undefined}>
        <div className="flex flex-wrap gap-1 p-1" role="group" aria-label="Filter by type">
          {(["all", "prerequisite", "regular", "catchup"] as const).map((f) => <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)} className={`rounded-full px-3 py-1 text-xs font-semibold ${filter === f ? "bg-primary-500 text-background-50" : "bg-background-100 text-foreground-700"}`}>{f === "all" ? "All" : LABEL[f]}</button>)}
        </div>
        {form.open ? <div className="space-y-2 rounded-lg border border-background-200 p-2">
          <SearchableSelect className={inputClass} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as "prerequisite" | "catchup" })}><option value="catchup">Catch-up batch</option><option value="prerequisite">Prerequisite batch</option></SearchableSelect>
          {/* // rule-policy: technical closed-days 2026-12-03 owner (CLOSED-DAYS): only teaching days from today can be picked; no configurable value. */}
          <div className="grid grid-cols-2 gap-2"><BreakDateField label="Start" value={form.start} onChange={(d) => setForm({ ...form, start: d, end: form.end && form.end < d ? "" : form.end })} breaks={closed} breakNote="no class that day" today={todayIso} />
            <BreakDateField label="End" value={form.end} onChange={(d) => setForm({ ...form, end: d })} breaks={closed} breakNote="no class that day" today={form.start || todayIso} earlyNote="before the start" /></div>
          <input className={inputClass} type="number" min={1} placeholder="Seats" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} />
          <button disabled={busy || !form.start || !form.end} onClick={() => void create()} className={btnPrimary}>Create for this unit</button>
        </div> : null}
        {batches.map((b) => <Pick key={b.id} active={b.id === batchId} onClick={() => setBatchId(b.id)}>
          <div className="flex items-center justify-between gap-2"><span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${STYLE[b.type]}`}>{LABEL[b.type]}</span>{/* // rule-policy: technical batch-active-by-students 2026-12-02 owner (BATCH-ACTIVE-BY-STUDENTS): Active while a student is allocated, else Inactive; fixed. */}<span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${b.status === "cancelled" ? "text-foreground-500" : b.active ? "bg-green-100 text-green-800" : "bg-background-100 text-foreground-500"}`} title={b.active ? "" : "No students yet: Active once the first student is assigned; trainers do not see its classes until then."}>{b.status === "cancelled" ? "Cancelled" : b.active ? "Active" : "Inactive"}</span></div>
          <div className="mt-1 text-xs">{fmtDate(b.start)} – {fmtDate(b.end)}</div>
          <div className="text-xs text-foreground-500">{b.allocated}{b.capacity ? ` / ${b.capacity}` : ""} students{/* INHERIT-SIGNS */}<InheritSign sign={b.deviations > 0 ? sign("changed", "Changed here", "Its dates differ from the master calendar.") : b.master ? sign("inherited", `Master ${b.master.toUpperCase()}`, "Dates come from the master calendar.")
            : b.type === "regular" ? sign("changed", "Not linked", "Not linked to a master calendar.") : b.type === "prerequisite" ? sign("inherited", "PreReq run", "Laid before the master calendar's unit start.") : sign("changed", "Own dates", "Its own dates.")} /></div>
        </Pick>)}
        {unitId && !batches.length ? <p className="p-2 text-sm text-foreground-500">No {filter === "all" ? "" : `${LABEL[filter].toLowerCase()} `}batches for this unit.</p> : null}
      </Column>
      <Column n={4} title="Batch details, students, trainer and sessions">
        {error ? <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
        {notice ? <p role="status" className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{notice}</p> : null}
        {batch ? <div className="space-y-3 p-2 text-sm">
          <div><div className="font-semibold">{batch.unitCode} · {batch.unitName}</div>
            <div className="text-foreground-600">{LABEL[batch.type]} · {fmtDate(batch.start)} – {fmtDate(batch.end)} · <span className="capitalize">{batch.status}</span></div>
            <div className="text-foreground-600">Trainer: {detail?.trainer ?? batch.trainer ?? "Not assigned"} · Seats {batch.allocated}{batch.capacity ? ` / ${batch.capacity}` : ""}</div>
            {batch.cohort ? <div className="text-xs text-foreground-500">Cohort: {batch.cohort}</div> : null}</div>
          {canManage ? <div className="flex flex-wrap gap-2">
            <button disabled={busy} className={btnPrimary} onClick={() => void openEdit(batch)}>Edit batch</button>
            {batch.status === "open" ? <button disabled={busy} className={btn} onClick={() => void setStatus(batch, "closed")}>Close</button> : null}
            {batch.status === "closed" || batch.status === "planned" ? <button disabled={busy} className={btn} onClick={() => void setStatus(batch, "open")}>Open</button> : null}
            {batch.status !== "cancelled" ? <button disabled={busy} className={`${btn} text-red-700`} onClick={() => { if (window.confirm(`Cancel this batch? ${batch.allocated} student(s) will be released and re-planned.`)) void setStatus(batch, "cancelled"); }}>Cancel batch</button> : null}
          </div> : null}
          {edit ? <div className="space-y-2 rounded-lg border border-background-200 p-3" aria-label="Edit batch">
            <label className="block text-xs font-medium text-foreground-700">Name<input id="batch-edit-name" className={`${inputClass} mt-1`} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Optional" /></label>
            <div className="grid grid-cols-2 gap-2">
              {/* // rule-policy: technical closed-days 2026-12-03 owner (CLOSED-DAYS): only teaching days can be picked; no configurable value. */}
              <div className="text-xs font-medium text-foreground-700">Start<div className="mt-1"><BreakDateField label="Start" value={edit.start} onChange={(d) => setEdit({ ...edit, start: d })} breaks={closed} breakNote="no class that day" /></div></div>
              <div className="text-xs font-medium text-foreground-700">End<div className="mt-1"><BreakDateField label="End" value={edit.end} onChange={(d) => setEdit({ ...edit, end: d })} breaks={closed} breakNote="no class that day" today={edit.start || undefined} earlyNote="before the start" /></div></div>
            </div>
            <label className="block text-xs font-medium text-foreground-700">Trainer<SearchableSelect id="batch-edit-trainer" className={`${inputClass} mt-1`} value={edit.trainer} onChange={(e) => setEdit({ ...edit, trainer: e.target.value })}>
              <option value="">Not assigned</option>{options.trainers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SearchableSelect></label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs font-medium text-foreground-700">Room<SearchableSelect id="batch-edit-room" className={`${inputClass} mt-1`} value={edit.room} onChange={(e) => setEdit({ ...edit, room: e.target.value })}>
                <option value="">No room</option>{options.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</SearchableSelect></label>
              <label className="text-xs font-medium text-foreground-700">Seats<input id="batch-edit-seats" type="number" min={1} className={`${inputClass} mt-1`} value={edit.capacity} onChange={(e) => setEdit({ ...edit, capacity: e.target.value })} placeholder="No limit" /></label>
            </div>
            <label className="block text-xs font-medium text-foreground-700">Reason for the change<input id="batch-edit-reason" className={`${inputClass} mt-1`} value={edit.reason} onChange={(e) => setEdit({ ...edit, reason: e.target.value })} placeholder="Shown in the batch history" /></label>
            {batch.master && (edit.start !== batch.start || edit.end !== batch.end) ? <p className="text-xs text-amber-800">This batch comes from the master calendar. Its new dates are recorded as a change from the master; the master itself is not changed.</p> : null}
            <div className="flex gap-2"><button disabled={busy || !edit.start || !edit.end} className={btnPrimary} onClick={() => void saveEdit(batch)}>Save</button><button className={btn} onClick={() => setEdit(null)}>Cancel</button></div>
          </div> : null}
          {detail?.deviations.length ? <div className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900"><InheritSign className="!ml-0 mr-1" sign={sign("changed", "Changed here", "These dates differ from the master calendar.")} /><b>Changed from the master calendar:</b> {detail.deviations.map((d) => `${fmtDate(d.plannedStart)} → ${fmtDate(d.actualStart)}`).join("; ")}</div> : null}
          <div><h3 className="mb-1 text-xs font-semibold uppercase text-foreground-500">Students ({detail?.students.length ?? 0})</h3>
            <ul className="space-y-0.5">{detail?.students.map((s) => <li key={s.enrolmentId} className="flex items-center justify-between gap-2"><span>{s.name}</span>
              <span className="flex items-center gap-2"><span className="text-xs capitalize text-foreground-500">{(s.unitStatus ?? s.allocation).replace(/_/g, " ")}</span>
              {canManage && s.allocation !== "completed" ? <button disabled={busy} className="text-xs font-semibold text-red-700 hover:underline" onClick={() => void removeStudent(batch, s.enrolmentId, s.name)}>Remove</button> : null}</span></li>)}</ul>
            {detail && !detail.students.length ? <p className="text-foreground-500">No students are allocated yet.</p> : null}
            {canManage && batch.status !== "cancelled" ? (adding ? <div className="mt-2 space-y-2 rounded-lg border border-background-200 p-3" aria-label="Add a student">
              <label className="block text-xs font-medium text-foreground-700">Student<SearchableSelect id="batch-add-student" className={`${inputClass} mt-1`} value={adding.enrolment} onChange={(e) => setAdding({ ...adding, enrolment: e.target.value })}>
                <option value="">Choose a student enrolled in this course</option>
                {candidates.map((c) => <option key={c.enrolmentId} value={c.enrolmentId} disabled={c.done}>{c.name}{c.done ? " (already done or in this batch)" : c.current ? ` (moves from the ${fmtDate(c.current)} batch)` : ""}</option>)}</SearchableSelect></label>
              <label className="block text-xs font-medium text-foreground-700">Reason<input id="batch-add-reason" className={`${inputClass} mt-1`} value={adding.reason} onChange={(e) => setAdding({ ...adding, reason: e.target.value })} placeholder="For example: catch-up, prerequisite, student request" /></label>
              <label className="flex items-center gap-2 text-xs text-foreground-700"><input id="batch-add-override" type="checkbox" checked={adding.override} onChange={(e) => setAdding({ ...adding, override: e.target.checked })} />Allow going over the seat limit</label>
              <div className="flex gap-2"><button disabled={busy || !adding.enrolment} className={btnPrimary} onClick={() => void addStudent(batch)}>Add to batch</button><button className={btn} onClick={() => setAdding(null)}>Cancel</button></div>
              {!candidates.length ? <p className="text-xs text-foreground-500">No students are enrolled in this course yet.</p> : null}
            </div> : batch.type === "catchup" ? <button className={`${btn} mt-2`} onClick={() => void openAdd(batch)}>Add student</button>
              /* // rule-policy: technical student-place-screens 2026-12-16 owner (STUDENT-PLACE): STUDENT-PLACE screens (owner 2026-12-16): Regular / PreReq units are never added one by one; the student's whole chain moves through Add to batch / Change start / batch. */
              : <span className="mt-2 block"><button type="button" disabled className={`${btn} cursor-not-allowed opacity-40`} title="Use Add to batch (Students) or Change start / batch (Enrolments)">Add student</button>
                <span className="mt-1 block text-xs text-foreground-500">Regular and PreReq units move together: use Add to batch on the Students list, or Change start / batch.</span></span>) : null}</div>
          {/* // rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): unit documents go to the students of a unit batch; fixed, no configurable value. */}
          {/* CONTINUOUS-ENROLMENT 6.3: the unit's documents to sign, sent to this batch's students. */}
          {batchId ? <UnitDocumentsPanel key={batchId} unitBatchId={batchId} batchName="this batch" /> : null}
          <div><h3 className="mb-1 text-xs font-semibold uppercase text-foreground-500">Delivery sessions ({detail?.sessions.length ?? 0})</h3>
            <ul className="max-h-56 space-y-0.5 overflow-y-auto text-xs">{detail?.sessions.map((x) => <li key={x.id} className={x.status === "cancelled" ? "text-foreground-400 line-through" : ""}>{fmtDate(x.date)} · {fmtTime(x.start)}–{fmtTime(x.end)}{x.room ? ` · ${x.room}` : ""}</li>)}</ul>
            {detail && !detail.sessions.length ? <p className="text-foreground-500">No sessions are scheduled yet.</p> : null}</div>
        </div> : <p className="p-2 text-sm text-foreground-500">Choose a batch to see its students, trainer and sessions.</p>}
      </Column>
    </FourColumn>
  );
}
