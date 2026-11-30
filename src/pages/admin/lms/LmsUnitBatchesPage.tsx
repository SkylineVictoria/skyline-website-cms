import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { Column, CourseColumn, FourColumn, Pick } from "./FourColumn";
import { btn, btnPrimary, fmtDate, fmtTime, inputClass, useCoursesAndRole } from "./fourColumnKit";
import UnitDocumentsPanel from "./UnitDocumentsPanel";

type BType = "prerequisite" | "regular" | "catchup";
interface Batch {
  id: string; unitId: string; unitCode: string; unitName: string; type: BType; name: string | null; start: string; end: string;
  status: "planned" | "open" | "closed" | "cancelled"; capacity: number | null; allocated: number; master: "coe" | "voe" | null; deviations: number; trainer: string | null; cohort: string | null;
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
export default function LmsUnitBatchesPage() {
  const { courses, role, courseId, setCourseId, search, setSearch, error, setError } = useCoursesAndRole();
  const [rows, setRows] = useState<Batch[]>([]);
  const [unitId, setUnitId] = useState("");
  const [filter, setFilter] = useState<"all" | BType>("all");
  const [batchId, setBatchId] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({ open: false, type: "catchup" as "prerequisite" | "catchup", start: "", end: "", capacity: "" });
  const [gen, setGen] = useState({ open: false, calendar: "both" as "voe" | "coe" | "both", months: "12" });

  const load = useCallback(async () => {
    if (!courseId) return;
    const { data, error: e } = await supabase.rpc("lms_batches_overview", { p_course: courseId });
    if (e) { setError(e.message); return; }
    setRows((data ?? []) as Batch[]);
  }, [courseId, setError]);
  useEffect(() => { setUnitId(""); setBatchId(""); void load(); }, [load]);

  const units = useMemo(() => {
    const m = new Map<string, { id: string; code: string; name: string; n: number }>();
    rows.filter((r) => r.status !== "cancelled").forEach((r) => { const u = m.get(r.unitId) ?? { id: r.unitId, code: r.unitCode, name: r.unitName, n: 0 }; u.n += 1; m.set(r.unitId, u); });
    return [...m.values()].sort((a, b) => a.code.localeCompare(b.code));
  }, [rows]);
  useEffect(() => { if (!unitId && units[0]) setUnitId(units[0].id); }, [units, unitId]);
  const batches = useMemo(() => rows.filter((r) => r.unitId === unitId && (filter === "all" || r.type === filter)), [rows, unitId, filter]);
  const batch = rows.find((r) => r.id === batchId);
  useEffect(() => {
    setDetail(null);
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
  // Regular batches come from the course's CoE / VoE master timetable (batch_generate_regular: idempotent, never makes the same batch twice).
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
  const setStatus = (b: Batch, status: Batch["status"]) => run(`Batch ${status}.`, () => supabase.rpc("batch_set_status", { p_batch: b.id, p_status: status }));

  return (
    <FourColumn title="Batches" intro="One batch is one unit. Regular batches come from the master timetable; prerequisite and catch-up batches have their own dates. Students are placed by the scheduler."
      actions={role.rtoManager && courseId ? <button className={`${btnPrimary} px-4 py-2 text-sm`} onClick={() => setGen((g) => ({ ...g, open: !g.open }))} aria-expanded={gen.open}>
        <i className="ri-magic-line mr-1" aria-hidden="true" />Generate batches</button> : undefined}
      banner={gen.open ? <section aria-label="Generate regular batches" className="rounded-xl border border-primary-200 bg-primary-50 p-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-[240px] flex-1">
            <h2 className="font-heading text-base font-semibold text-foreground-950">Generate regular batches from the master timetable</h2>
            <p className="mt-1 text-sm text-foreground-700">Makes one batch for every unit start in the course calendar that has no batch yet. Running it again never makes a batch twice. Students waiting for those units are placed straight away.</p>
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
      <CourseColumn courses={courses} courseId={courseId} setCourseId={setCourseId} search={search} setSearch={setSearch} />
      <Column n={2} title="Units">
        {units.map((u) => <Pick key={u.id} active={u.id === unitId} onClick={() => { setUnitId(u.id); setBatchId(""); }}><div className="font-semibold">{u.code}</div><div className="truncate text-xs text-foreground-500">{u.name} · {u.n} batch{u.n === 1 ? "" : "es"}</div></Pick>)}
        {!units.length ? <div className="space-y-2 p-2 text-sm text-foreground-500"><p>No batches for this course yet.</p>{role.rtoManager ? <button className={btnPrimary} onClick={() => setGen((g) => ({ ...g, open: true }))}>Generate batches</button> : null}</div> : null}
      </Column>
      <Column n={3} title="Available batches" actions={role.rtoManager && unitId ? <button className={btnPrimary} onClick={() => setForm((f) => ({ ...f, open: !f.open }))}>New</button> : undefined}>
        <div className="flex flex-wrap gap-1 p-1" role="group" aria-label="Filter by type">
          {(["all", "prerequisite", "regular", "catchup"] as const).map((f) => <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)} className={`rounded-full px-3 py-1 text-xs font-semibold ${filter === f ? "bg-primary-500 text-background-50" : "bg-background-100 text-foreground-700"}`}>{f === "all" ? "All" : LABEL[f]}</button>)}
        </div>
        {form.open ? <div className="space-y-2 rounded-lg border border-background-200 p-2">
          <select className={inputClass} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as "prerequisite" | "catchup" })}><option value="catchup">Catch-up batch</option><option value="prerequisite">Prerequisite batch</option></select>
          <div className="grid grid-cols-2 gap-2"><input className={inputClass} type="date" aria-label="Start" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} /><input className={inputClass} type="date" aria-label="End" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} /></div>
          <input className={inputClass} type="number" min={1} placeholder="Seats" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} />
          <button disabled={busy || !form.start || !form.end} onClick={() => void create()} className={btnPrimary}>Create for this unit</button>
        </div> : null}
        {batches.map((b) => <Pick key={b.id} active={b.id === batchId} onClick={() => setBatchId(b.id)}>
          <div className="flex items-center justify-between gap-2"><span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${STYLE[b.type]}`}>{LABEL[b.type]}</span><span className="text-xs capitalize text-foreground-500">{b.status}</span></div>
          <div className="mt-1 text-xs">{fmtDate(b.start)} – {fmtDate(b.end)}</div>
          <div className="text-xs text-foreground-500">{b.allocated}{b.capacity ? ` / ${b.capacity}` : ""} students{b.master ? ` · ${b.master.toUpperCase()} master` : b.type === "regular" ? " · not linked" : ""}</div>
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
          {role.rtoManager ? <div className="flex flex-wrap gap-2">
            {batch.status === "open" ? <button disabled={busy} className={btn} onClick={() => void setStatus(batch, "closed")}>Close</button> : null}
            {batch.status === "closed" || batch.status === "planned" ? <button disabled={busy} className={btn} onClick={() => void setStatus(batch, "open")}>Open</button> : null}
            {batch.status !== "cancelled" ? <button disabled={busy} className={`${btn} text-red-700`} onClick={() => { if (window.confirm(`Cancel this batch? ${batch.allocated} student(s) will be released and re-planned.`)) void setStatus(batch, "cancelled"); }}>Cancel batch</button> : null}
          </div> : null}
          {detail?.deviations.length ? <div className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900"><b>Changed from the master timetable:</b> {detail.deviations.map((d) => `${fmtDate(d.plannedStart)} → ${fmtDate(d.actualStart)}`).join("; ")}</div> : null}
          <div><h3 className="mb-1 text-xs font-semibold uppercase text-foreground-500">Students ({detail?.students.length ?? 0})</h3>
            <ul className="space-y-0.5">{detail?.students.map((s) => <li key={s.enrolmentId} className="flex justify-between gap-2"><span>{s.name}</span><span className="text-xs capitalize text-foreground-500">{(s.unitStatus ?? s.allocation).replace(/_/g, " ")}</span></li>)}</ul>
            {detail && !detail.students.length ? <p className="text-foreground-500">No students are allocated yet.</p> : null}</div>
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
