import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { Button, Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";
import DeliveryDeleteDialog from "./DeliveryDeleteDialog";

type CohortType = "regular" | "prerequisite" | "catch_up";
interface Slot { name: string; days: number[]; start: string; end: string }
interface Cohort {
  id: string; code: string; name: string; type: CohortType; calendar: "coe" | "voe" | null; status: string; courseId: string | null; courseCode: string | null; courseName: string | null;
  start: string | null; end: string | null; capacity: number | null; members: number; units: number; currentUnit: { index: number; code: string } | null; slot: Slot | null;
}
interface PlanUnit { unitId: string; code: string; name: string; start: string; end: string; cycle: number | null; classDays: number | null; prerequisites: string[]; holidays: { label: string }[] }
interface Plan { units: PlanUnit[]; missingUnits: { code: string }[]; warnings: string[]; roomClashes: { date: string; unit: string | null }[]; start: string | null; end: string | null }
interface DetailUnit { batchId: string; unitId: string; code: string; name: string; start: string; end: string; sessions: number; status: string; trainer: string | null; current: boolean; done: boolean; fromMaster: boolean; prerequisites: string[]; holidays: string[] }
interface DetailStudent { enrolmentId: string; name: string; role: "home" | "add_on" | "guest"; unitId: string | null; status: string; onBreak: boolean; units: Record<string, string> }
interface Detail { units: DetailUnit[]; students: DetailStudent[]; candidates: { enrolmentId: string; name: string; homeCohort: string | null }[] }

const TYPES: { id: CohortType; label: string }[] = [{ id: "regular", label: "Regular" }, { id: "prerequisite", label: "Prerequisite" }, { id: "catch_up", label: "Catch-up" }];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const STATUS_TONE: Record<string, string> = { planned: "bg-primary-100 text-primary-800", running: "bg-green-100 text-green-800", completed: "bg-background-200 text-foreground-700", closed: "bg-background-200 text-foreground-600" };
const DOT: Record<string, { cls: string; label: string }> = {
  completed: { cls: "bg-green-500", label: "Competent" }, recognised: { cls: "bg-purple-500", label: "CT / RPL" }, in_progress: { cls: "bg-blue-500", label: "In progress" },
  scheduled: { cls: "bg-background-300", label: "Planned" }, not_yet_competent: { cls: "bg-amber-500", label: "NYC" }, not_scheduled: { cls: "border border-red-400 bg-background-50", label: "Missed or not placed" },
  withdrawn: { cls: "bg-background-400", label: "Withdrawn" },
};
const fmt = (s: string | null) => (s ? new Date(s.slice(0, 10) + "T00:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
const slotText = (s: Slot | null) => (s ? `${s.days.map((d) => DAYS[d - 1]).join(", ")} ${s.start.slice(0, 5)}–${s.end.slice(0, 5)}` : "No class time");
const input = "w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm";
const btn = "rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold hover:bg-background-100 disabled:opacity-50";
const btnPrimary = "rounded-md bg-primary-500 px-3 py-1.5 text-sm font-semibold text-background-50 disabled:opacity-50";

/** LMS › Cohorts (LMS-RESTRUCTURE phase 2): every student has one home cohort; a regular cohort takes its units and dates from the course's CoE or
 * VoE master calendar and its class days, times and room from a weekly class time. Prerequisite and catch-up cohorts are add-ons. */
export default function CohortsPage() {
  const [rows, setRows] = useState<Cohort[]>([]);
  const [type, setType] = useState<CohortType>("regular");
  const [selected, setSelected] = useState("");
  const [canManage, setCanManage] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("cohorts_overview");
    if (e) { setError(e.message); return; }
    setRows((data ?? []) as Cohort[]);
  }, []);
  useEffect(() => { void load(); rto<{ rtoManager: boolean; admin: boolean }>("me").then((me) => setCanManage(me.rtoManager || me.admin)).catch(() => undefined); }, [load]);
  const counts = useMemo(() => Object.fromEntries(TYPES.map((t) => [t.id, rows.filter((r) => r.type === t.id).length])), [rows]);
  const shown = rows.filter((r) => r.type === type);
  const current = rows.find((r) => r.id === selected) ?? null;

  return (
    <div className="mx-auto max-w-[1300px] space-y-5 pb-12">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Learning Management</p>
          <h1 className="mt-1 font-heading text-3xl font-bold text-foreground-950">Cohorts</h1>
          <p className="mt-1 max-w-3xl text-sm text-foreground-600">A cohort is the group studying a course together. Its unit batches are the individual units those students attend. A prerequisite or catch-up unit batch can also run on its own.</p></div>
        {canManage ? <button className={`${btnPrimary} px-4 py-2`} onClick={() => { setCreating((v) => !v); setNotice(""); }} aria-expanded={creating}>New cohort</button> : null}
      </header>
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p> : null}
      {creating ? <NewCohort onCreated={async (id, label) => { setCreating(false); setNotice(label); await load(); setType("regular"); setSelected(id); }} onCancel={() => setCreating(false)} /> : null}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Cohort type">
        {TYPES.map((t) => <button key={t.id} role="tab" aria-selected={type === t.id} onClick={() => { setType(t.id); setSelected(""); }}
          className={`rounded-full px-4 py-1.5 text-sm font-semibold ${type === t.id ? "bg-primary-500 text-background-50" : "bg-background-100 text-foreground-700"}`}>{t.label} <span className="opacity-75">{counts[t.id] ?? 0}</span></button>)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((c) => <button key={c.id} onClick={() => setSelected(c.id === selected ? "" : c.id)} aria-pressed={c.id === selected}
          className={`rounded-xl border p-4 text-left ${c.id === selected ? "border-primary-500 bg-primary-50" : "border-background-200 bg-background-50 hover:border-primary-300"}`}>
          <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="truncate font-semibold text-foreground-950">{c.name}</div>
            <div className="text-xs text-foreground-500">{c.courseCode ?? "—"} · {c.calendar ? c.calendar.toUpperCase() : "—"} · {c.code}</div></div>
            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${STATUS_TONE[c.status] ?? STATUS_TONE.planned}`}>{c.status}</span></div>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
            <div><dt className="text-foreground-500">Current unit</dt><dd className="font-semibold">{c.currentUnit ? `${c.currentUnit.index} of ${c.units} · ${c.currentUnit.code}` : `${c.units} units`}</dd></div>
            <div><dt className="text-foreground-500">Seats</dt><dd className="font-semibold">{c.members}{c.capacity ? ` / ${c.capacity}` : ""}</dd></div>
            <div className="col-span-2"><dt className="text-foreground-500">Class time</dt><dd>{slotText(c.slot)}</dd></div>
            <div className="col-span-2"><dt className="text-foreground-500">Dates</dt><dd>{fmt(c.start)} – {fmt(c.end)}</dd></div>
          </dl>
        </button>)}
        {!shown.length ? <p className="rounded-xl border border-dashed border-background-300 p-6 text-sm text-foreground-500 sm:col-span-2 lg:col-span-3">
          {type === "regular" ? "No regular cohorts yet. Press New cohort to plan one from a master calendar." : "No cohorts of this type yet. Single-unit prerequisite and catch-up batches are on Unit batches."}</p> : null}
      </div>
      {current ? <CohortDetail key={current.id} cohort={current} canManage={canManage} onChanged={load}
        onDeleted={() => { setRows((previous) => previous.filter((item) => item.id !== current.id)); setSelected(""); setNotice("Cohort deleted."); }} /> : null}
    </div>
  );
}

function NewCohort({ onCreated, onCancel }: { onCreated: (id: string, label: string) => void; onCancel: () => void }) {
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [slots, setSlots] = useState<{ id: string; name: string; days_of_week: number[]; start_time: string; end_time: string }[]>([]);
  const [f, setF] = useState({ course: "", calendar: "voe" as "coe" | "voe", start: new Date().toISOString().slice(0, 10), slot: "", name: "", capacity: "20", reason: "" });
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    rto<RtoCourse[]>("course_list").then((c) => { setCourses(c); setF((x) => ({ ...x, course: x.course || c[0]?.id || "" })); }).catch((e: Error) => setError(e.message));
    void supabase.from("timetable_slots").select("id, name, days_of_week, start_time, end_time").eq("is_active", true).order("name").then(({ data }) => setSlots((data ?? []) as typeof slots));
  }, []);
  useEffect(() => { setPlan(null); }, [f.course, f.calendar, f.start, f.slot]);
  const course = courses.find((c) => c.id === f.course);
  const preview = async () => {
    setBusy(true); setError("");
    const { data, error: e } = await supabase.rpc("cohort_plan", { p_course: f.course, p_calendar: f.calendar, p_start: f.start, p_slot: f.slot || null });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const p = data as Plan; setPlan(p);
    if (!f.name && course && p.start) setF((x) => ({ ...x, name: `${course.code} ${f.calendar.toUpperCase()} ${new Date(p.start + "T00:00:00Z").toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" })}` }));
  };
  const create = async () => {
    setBusy(true); setError("");
    const { data, error: e } = await supabase.rpc("cohort_create", { p_course: f.course, p_calendar: f.calendar, p_start: f.start, p_slot: f.slot || null, p_name: f.name,
      p_capacity: f.capacity ? Number(f.capacity) : null, p_trainer: null, p_override_reason: f.reason || null });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as { cohortId: string; code: string; units: number };
    onCreated(r.cohortId, `Cohort ${f.name} created with ${r.units} units${f.slot ? " and its class sessions" : ""}.`);
  };
  const clashes = plan?.roomClashes.length ?? 0;
  return (
    <section aria-label="New cohort" className="space-y-4 rounded-xl border border-primary-200 bg-primary-50 p-4">
      <h2 className="font-heading text-lg font-semibold text-foreground-950">New regular cohort</h2>
      <div className="grid gap-3 md:grid-cols-4">
        <label className="text-sm font-medium text-foreground-700 md:col-span-2">Course<SearchableSelect className={`${input} mt-1`} value={f.course} onChange={(e) => setF({ ...f, course: e.target.value })}>
          {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</SearchableSelect></label>
        <fieldset className="text-sm font-medium text-foreground-700"><legend>Master calendar</legend><div className="mt-1 flex gap-1">
          {(["voe", "coe"] as const).map((c) => <button key={c} type="button" aria-pressed={f.calendar === c} onClick={() => setF({ ...f, calendar: c })}
            className={`flex-1 rounded-md border px-3 py-2 font-semibold ${f.calendar === c ? "border-primary-500 bg-primary-500 text-background-50" : "border-background-300 bg-background-50"}`}>{c.toUpperCase()}</button>)}</div></fieldset>
        <label className="text-sm font-medium text-foreground-700">Starts on or after<input id="cohort-start" type="date" className={`${input} mt-1`} value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></label>
        <label className="text-sm font-medium text-foreground-700 md:col-span-2">Weekly class time<SearchableSelect className={`${input} mt-1`} value={f.slot} onChange={(e) => setF({ ...f, slot: e.target.value })}>
          <option value="">None yet (no class sessions made)</option>{slots.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.days_of_week.map((d) => DAYS[d - 1]).join(", ")} {s.start_time.slice(0, 5)}–{s.end_time.slice(0, 5)}</option>)}</SearchableSelect></label>
        <label className="text-sm font-medium text-foreground-700">Name<input id="cohort-name" className={`${input} mt-1`} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Filled in by the preview" /></label>
        <label className="text-sm font-medium text-foreground-700">Seats<input id="cohort-seats" type="number" min={1} className={`${input} mt-1`} value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></label>
      </div>
      {!slots.length ? <p className="text-xs text-foreground-600">No weekly class times yet: add them under Setup › Weekly class times to have class sessions made.</p> : null}
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      <div className="flex gap-2"><button disabled={busy || !f.course || !f.start} className={btn} onClick={() => void preview()}>Preview</button><button className={btn} onClick={onCancel}>Cancel</button></div>
      {plan ? <div className="space-y-3 rounded-lg border border-background-200 bg-background-50 p-3">
        <p className="text-sm"><b>{plan.units.length} units</b> from the {f.calendar.toUpperCase()} master calendar · {fmt(plan.start)} – {fmt(plan.end)}</p>
        {plan.missingUnits.length ? <p className="rounded bg-amber-50 p-2 text-sm text-amber-900">No {f.calendar.toUpperCase()} master start after this date for: {plan.missingUnits.map((u) => u.code).join(", ")}.</p> : null}
        {plan.warnings.length ? <ul className="list-disc rounded bg-amber-50 p-2 pl-6 text-sm text-amber-900">{plan.warnings.map((w) => <li key={w}>{w}</li>)}</ul> : null}
        <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm"><thead className="text-xs uppercase text-foreground-500"><tr><th className="py-1 pr-2">#</th><th className="py-1 pr-2">Unit</th><th className="py-1 pr-2">Dates</th><th className="py-1 pr-2">Class days</th><th className="py-1">Notes</th></tr></thead>
          <tbody>{plan.units.map((u, i) => <tr key={u.unitId} className="border-t border-background-200"><td className="py-1.5 pr-2 tabular-nums">{i + 1}</td><td className="py-1.5 pr-2"><b>{u.code}</b> <span className="text-foreground-500">{u.name}</span></td>
            <td className="py-1.5 pr-2 whitespace-nowrap">{fmt(u.start)} – {fmt(u.end)}</td><td className="py-1.5 pr-2">{u.classDays ?? "—"}</td>
            <td className="py-1.5 text-xs text-foreground-600">{u.prerequisites.length ? `Needs ${u.prerequisites.join(", ")}. ` : ""}{u.holidays.length ? `Holiday: ${u.holidays.map((h) => h.label).join(", ")}.` : ""}</td></tr>)}</tbody></table></div>
        {clashes ? <div className="space-y-2 rounded bg-red-50 p-2 text-sm text-red-800"><p>The room is already booked on {clashes} class day(s), for example {fmt(plan.roomClashes[0].date)}. Choose another class time, or give a reason to go ahead (recorded in the audit log).</p>
          <input aria-label="Reason to go ahead despite the room clash" className={input} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Reason" /></div> : null}
        <button disabled={busy || !plan.units.length || !f.name.trim() || (clashes > 0 && !f.reason.trim())} className={`${btnPrimary} px-4 py-2`} onClick={() => void create()}>Create cohort</button>
      </div> : null}
    </section>
  );
}

function CohortDetail({ cohort, canManage, onChanged, onDeleted }: { cohort: Cohort; canManage: boolean; onChanged: () => Promise<void>; onDeleted: () => void }) {
  const [tab, setTab] = useState<"units" | "students">("units");
  const [d, setD] = useState<Detail | null>(null);
  const [add, setAdd] = useState<{ enrolment: string; role: "home" | "add_on" | "guest"; unit: string; reason: string } | null>(null);
  const [editing, setEditing] = useState<{ name: string; capacity: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("cohort_detail", { p_cohort: cohort.id });
    if (e) { setError(e.message); return; }
    setD(data as Detail);
  }, [cohort.id]);
  useEffect(() => { setD(null); setAdd(null); setNotice(""); setError(""); void load(); }, [load]);
  const run = async (label: string, fn: () => PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(true); setError(""); setNotice("");
    const r = await fn(); setBusy(false);
    if (r.error) { setError(r.error.message); return false; }
    setNotice(label); await load(); await onChanged(); return true;
  };
  const noTrainer = d?.units.filter((u) => !u.trainer && !u.done).length ?? 0;
  const onCatchUp = d?.students.filter((s) => Object.values(s.units).includes("not_scheduled") || Object.values(s.units).includes("not_yet_competent")).length ?? 0;
  const saveCohort = async () => {
    if (!editing?.name.trim() || busy) return;
    const saved = await run("Cohort saved.", () => supabase.rpc("cohort_update", {
      p_cohort: cohort.id, p_name: editing.name, p_capacity: editing.capacity ? Number(editing.capacity) : null,
    }));
    if (saved) setEditing(null);
  };
  return (
    <section aria-label={`Cohort ${cohort.name}`} className="space-y-4 rounded-xl border border-background-200 bg-background-50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h2 className="font-heading text-xl font-semibold text-foreground-950">{cohort.name}</h2>
          <p className="text-sm text-foreground-600">{cohort.courseCode} · {TYPES.find((t) => t.id === cohort.type)?.label} · {cohort.calendar ? `${cohort.calendar.toUpperCase()} master calendar` : "no master calendar"}</p></div>
        {canManage ? <div className="flex gap-2">
          {/* rule-policy: security cohort-edit Menu access follows the existing batch manager role; the server rechecks it. */}
          <Button variant="outline" size="sm" disabled={busy} onClick={() => { setError(""); setEditing({ name: cohort.name, capacity: cohort.capacity?.toString() ?? "" }); }}>Edit cohort</Button>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setDeleting(true)}>Delete cohort</Button>
        </div> : null}
      </div>
      {editing ? <Modal open title="Edit cohort" keepOpen={busy} onClose={() => { if (!busy) setEditing(null); }} footer={<>
        <Button variant="outline" disabled={busy} onClick={() => setEditing(null)}>Cancel</Button>
        {/* rule-policy: technical cohort-edit Basic field validation mirrors the existing cohort schema. */}
        <Button disabled={busy || !editing.name.trim() || (editing.capacity !== "" && (!Number.isInteger(Number(editing.capacity)) || Number(editing.capacity) < 1))}
          onClick={() => void saveCohort()}>Save cohort</Button>
      </>}>
        <div className="space-y-3">
          {/* rule-policy: technical cohort-edit Edits to the cohort name and capacity use the existing field types. */}
          <label className="block text-sm">Cohort name<input maxLength={120} className={`${input} mt-1`} value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} /></label>
          <label className="block text-sm">Seats<input type="number" min={1} className={`${input} mt-1`} value={editing.capacity} onChange={(event) => setEditing({ ...editing, capacity: event.target.value })} /></label>
          <p className="text-sm text-foreground-600">The seat limit also updates open and planned unit batches using the cohort’s previous limit.</p>
          {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
        </div>
      </Modal> : null}
      {deleting ? <DeliveryDeleteDialog kind="cohort" id={cohort.id} name={cohort.name} onClose={() => setDeleting(false)} onDeleted={onDeleted} /> : null}
      <div className="grid gap-2 sm:grid-cols-4">
        <div className="rounded-lg bg-background-100 p-3"><p className="text-xs text-foreground-500">Dates</p><p className="text-sm font-semibold">{fmt(cohort.start)} – {fmt(cohort.end)}</p></div>
        <div className="rounded-lg bg-background-100 p-3"><p className="text-xs text-foreground-500">Class time</p><p className="text-sm font-semibold">{slotText(cohort.slot)}</p></div>
        <div className="rounded-lg bg-background-100 p-3"><p className="text-xs text-foreground-500">Students</p><p className="text-sm font-semibold">{cohort.members}{cohort.capacity ? ` of ${cohort.capacity} seats` : ""}</p></div>
        <div className="rounded-lg bg-background-100 p-3"><p className="text-xs text-foreground-500">Missing or NYC units</p><p className="text-sm font-semibold">{onCatchUp} student{onCatchUp === 1 ? "" : "s"}</p></div>
      </div>
      {noTrainer ? <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">{noTrainer} unit{noTrainer === 1 ? " has" : "s have"} no trainer yet. Set one on Unit batches (Edit batch).</p> : null}
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{notice}</p> : null}
      <div className="flex gap-2" role="tablist" aria-label="Cohort tabs">
        {([["units", "Units plan"], ["students", `Students (${d?.students.length ?? 0})`]] as const).map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
          className={`rounded-md px-3 py-1.5 text-sm font-semibold ${tab === id ? "bg-primary-500 text-background-50" : "bg-background-100 text-foreground-700"}`}>{label}</button>)}
      </div>
      {!d ? <p className="text-sm text-foreground-500">Loading…</p> : tab === "units" ? <ol className="space-y-2">
        {d.units.map((u, i) => <li key={u.batchId} className={`flex flex-wrap items-start gap-3 rounded-lg border p-3 ${u.current ? "border-primary-500 bg-primary-50" : "border-background-200"}`}>
          <span aria-label={u.done ? "Finished" : u.current ? "Running now" : "Upcoming"} className={`mt-0.5 flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${u.done ? "bg-green-500 text-white" : u.current ? "bg-primary-500 text-white" : "bg-background-200 text-foreground-700"}`}>{u.done ? "✓" : i + 1}</span>
          <div className="min-w-[200px] flex-1"><div className="font-semibold">{u.code} <span className="font-normal text-foreground-600">{u.name}</span></div>
            <div className="text-xs text-foreground-600">{fmt(u.start)} – {fmt(u.end)} · {u.sessions} session{u.sessions === 1 ? "" : "s"} · {u.trainer ?? <span className="font-semibold text-amber-800">No trainer</span>}{u.fromMaster ? " · from the master calendar" : ""}</div>
            {u.prerequisites.length || u.holidays.length ? <div className="text-xs text-foreground-500">{u.prerequisites.length ? `Needs ${u.prerequisites.join(", ")} first. ` : ""}{u.holidays.length ? `Holiday inside: ${u.holidays.join(", ")}.` : ""}</div> : null}</div>
          {cohort.courseId ? <Link className={btn} to={`/admin/lms/unit-batches?${new URLSearchParams({ course: cohort.courseId, unit: u.unitId, batch: u.batchId })}`}>Open unit batch</Link> : null}
          </li>)}
        {!d.units.length ? <li className="text-sm text-foreground-500">No units in this cohort.</li> : null}
      </ol> : <div className="space-y-3">
        <div className="flex flex-wrap gap-3 text-xs text-foreground-600">{Object.entries(DOT).map(([k, v]) => <span key={k} className="flex items-center gap-1"><span className={`inline-block h-3 w-3 rounded-full ${v.cls}`} />{v.label}</span>)}</div>
        <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-sm"><thead className="text-xs uppercase text-foreground-500"><tr><th className="py-1 pr-2">Student</th><th className="py-1 pr-2">Units</th><th className="py-1 pr-2">Tags</th><th className="py-1" /></tr></thead>
          <tbody>{d.students.map((s) => { const off = s.status === "suspended" || s.status === "deferred" || s.onBreak;
            return <tr key={s.enrolmentId} className={`border-t border-background-200 ${off ? "text-foreground-400" : ""}`}>
              <td className="py-2 pr-2"><div className="font-semibold">{s.name}</div><div className="text-xs capitalize text-foreground-500">{s.role.replace("_", "-")}{s.role !== "home" && s.unitId ? ` · ${d.units.find((u) => u.unitId === s.unitId)?.code ?? ""}` : ""}</div></td>
              <td className="py-2 pr-2"><div className="flex flex-wrap gap-1">{d.units.map((u) => { const st = s.units[u.unitId] ?? "not_scheduled"; const dot = DOT[st] ?? DOT.not_scheduled;
                return <span key={u.unitId} title={`${u.code}: ${dot.label}`} aria-label={`${u.code}: ${dot.label}`} className={`inline-block h-3.5 w-3.5 rounded-full ${dot.cls}`} />; })}</div></td>
              <td className="py-2 pr-2 text-xs">{s.status === "suspended" ? <span className="rounded-full bg-background-200 px-2 py-0.5">Suspended</span> : s.status === "deferred" ? <span className="rounded-full bg-background-200 px-2 py-0.5">Deferred</span> : null}
                {s.onBreak ? <span className="ml-1 rounded-full bg-background-200 px-2 py-0.5">On break</span> : null}
                {Object.values(s.units).some((x) => x === "not_scheduled" || x === "not_yet_competent") ? <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-amber-800">Catch-up</span> : null}</td>
              <td className="py-2 text-right">{canManage ? <button disabled={busy} className="text-xs font-semibold text-red-700 hover:underline"
                onClick={() => { if (window.confirm(`Take ${s.name} out of this cohort? Their places in units that have not finished are released.`)) void run(`${s.name} removed from the cohort.`, () => supabase.rpc("cohort_remove_member", { p_cohort: cohort.id, p_enrolment: s.enrolmentId, p_reason: "Removed by staff" })); }}>Remove</button> : null}</td>
            </tr>; })}
            {!d.students.length ? <tr><td colSpan={4} className="py-4 text-center text-foreground-500">No students in this cohort yet.</td></tr> : null}</tbody></table></div>
        {canManage ? (add ? <div className="grid gap-2 rounded-lg border border-background-200 p-3 md:grid-cols-4" aria-label="Add a student">
          <label className="text-xs font-medium text-foreground-700 md:col-span-2">Student (enrolled in {cohort.courseCode})<SearchableSelect className={`${input} mt-1`} value={add.enrolment} onChange={(e) => setAdd({ ...add, enrolment: e.target.value })}>
            <option value="">Choose a student</option>{d.candidates.map((c) => <option key={c.enrolmentId} value={c.enrolmentId}>{c.name}{c.homeCohort ? ` (home cohort now: ${c.homeCohort})` : ""}</option>)}</SearchableSelect></label>
          <label className="text-xs font-medium text-foreground-700">Joins as<SearchableSelect className={`${input} mt-1`} value={add.role} onChange={(e) => setAdd({ ...add, role: e.target.value as "home" | "add_on" | "guest" })}>
            <option value="home">Home cohort (all units)</option><option value="add_on">Add-on (one unit)</option><option value="guest">Guest (one unit)</option></SearchableSelect></label>
          {add.role !== "home" ? <label className="text-xs font-medium text-foreground-700">Unit<SearchableSelect className={`${input} mt-1`} value={add.unit} onChange={(e) => setAdd({ ...add, unit: e.target.value })}>
            <option value="">Choose the unit</option>{d.units.map((u) => <option key={u.unitId} value={u.unitId}>{u.code}</option>)}</SearchableSelect></label> : <div />}
          <label className="text-xs font-medium text-foreground-700 md:col-span-3">Reason<input id="cohort-add-reason" className={`${input} mt-1`} value={add.reason} onChange={(e) => setAdd({ ...add, reason: e.target.value })} placeholder="Optional" /></label>
          <div className="flex items-end gap-2"><button disabled={busy || !add.enrolment || (add.role !== "home" && !add.unit)} className={btnPrimary}
            onClick={() => void run("Student added to the cohort.", () => supabase.rpc("cohort_add_member", { p_cohort: cohort.id, p_enrolment: add.enrolment, p_role: add.role, p_unit: add.role === "home" ? null : add.unit, p_reason: add.reason || null })).then((ok) => { if (ok) setAdd(null); })}>Add</button>
            <button className={btn} onClick={() => setAdd(null)}>Cancel</button></div>
          {!d.candidates.length ? <p className="text-xs text-foreground-500 md:col-span-4">Every student enrolled in this course is already in this cohort.</p> : null}
        </div> : <button className={btn} onClick={() => setAdd({ enrolment: "", role: "home", unit: "", reason: "" })}>Add student</button>) : null}
      </div>}
    </section>
  );
}
