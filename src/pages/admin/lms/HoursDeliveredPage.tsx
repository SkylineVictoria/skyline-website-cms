// CLASS-DELIVERY (owner, 2026-12-02: "a unit completes only when SLIT has taught the subject for the required days, and the assessment is done";
// "the teacher just clicks a button and it's done"; the mock-up approved: "make it a vertical view as other pages and give it a link on the
// menu"). Courses › Batches › Units › the unit's class days (delivered once they end, else Reschedule) and its students (hours delivered to each, unit state).
// The hours come from the timetable (each class's planned length); nothing is typed. Admin / RTO Manager see every batch, a trainer their own.
import { brandText } from "@/lib/brandText";
import LoadingState from "@/components/ui/LoadingState";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import { Column, FourColumn, Pick } from "@/pages/admin/lms/FourColumn";
import { fmtDate, inputClass } from "@/pages/admin/lms/fourColumnKit";
import RescheduleClassDialog from "@/pages/admin/lms/RescheduleClassDialog";

interface BatchRow { id: string; name: string; type: string; calendar: string | null; start: string | null; end: string | null; units: number; toMark: number }
interface CourseRow { id: string; code: string; name: string; batches: BatchRow[] }
interface Numbers { needed: number | null; planned: number; delivered: number; classCount: number; done: number; toMark: number }
interface UnitRow extends Numbers { id: string; unitId: string; code: string; name: string; start: string | null; end: string | null }
interface BatchDetail { id: string; name: string; type: string; calendar: string | null; students: number; units: UnitRow[] }
interface ClassRow { id: string; date: string; start: string; end: string; hours: number; cancelled: boolean; trainer: string | null; done: boolean; auto: boolean;
  doneBy: string | null; doneAt: string | null; started: boolean; canMark: boolean; trainerOff?: string | null }
interface StudentRow { enrolmentId: string; studentId: string; name: string; enrolmentStatus: string; pause: { kind: string; start: string; back: string | null } | null;
  delivered: number; needed: number | null; missedPaused: number; exempt: boolean; outcome: string | null; officeUse: string | null; assessment: string | null; waiting: boolean }
interface UnitDetail extends Numbers { id: string; code: string; name: string; start: string | null; end: string | null; ruleFrom: string; canUndo: boolean; classes: ClassRow[]; students: StudentRow[] }

const TYPE: Record<string, string> = { regular: "Regular", prerequisite: "PreReq", catch_up: "Catch-up" };
const h = (n: number | null | undefined) => `${Number(n ?? 0).toLocaleString("en-AU", { maximumFractionDigits: 2 })} h`;
const pct = (a: number, b: number | null) => (b && b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);
const tag = "inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold";

function Bar({ value, of }: { value: number; of: number | null }) {
  const p = pct(value, of);
  return <div className="h-2 overflow-hidden rounded-full bg-background-200"><div className={`h-full ${p >= 100 ? "bg-green-600" : "bg-primary-500"}`} style={{ width: `${p}%` }} /></div>;
}

/** A student's unit state: the delivered-hours rule and the assessment together. */
function unitState(s: StudentRow): { label: string; cls: string; note?: string } {
  if (s.exempt) return { label: "Exempt (aXcelerate result)", cls: "bg-background-100 text-foreground-700" };
  if (s.outcome === "20" || s.outcome === "30") return { label: `Complete · ${s.outcome}`, cls: "bg-green-100 text-green-800" };
  const short = s.needed ? Math.max(0, Number(s.needed) - Number(s.delivered)) : 0;
  if (s.missedPaused > 0 && short > 0) return { label: `Catch-up needed: ${h(s.missedPaused)}`, cls: "bg-red-100 text-red-800", note: "missed while deferred / suspended; give it in a catch-up batch" };
  if (s.waiting) return { label: `Waiting for hours (${h(short)})`, cls: "bg-amber-100 text-amber-900", note: "assessment and office use done; completes by itself when the hours are delivered" };
  return { label: "In progress", cls: "bg-primary-100 text-primary-900" };
}

/** STAFF-PORTAL (owner 2026-12-02: "for a trainer show cohort / intake too so he can mark days; only his assigned batches"): the same screen in the
 * Staff Portal with its own title. The batches are scoped in the database (delivery_overview / delivery_can_see: a trainer sees and marks
 * only the batches whose classes they teach; Undo stays Admin / RTO Manager). */
export default function HoursDeliveredPage({ view }: { view?: { title: string; eyebrow: string; intro: string } } = {}) {
  const [courses, setCourses] = useState<CourseRow[]>([]);
  const [search, setSearch] = useState("");
  const [courseId, setCourseId] = useState("");
  const [batchId, setBatchId] = useState("");
  const [unitId, setUnitId] = useState("");
  const [batch, setBatch] = useState<BatchDetail | null>(null);
  const [unit, setUnit] = useState<UnitDetail | null>(null);
  const [tab, setTab] = useState<"classes" | "students">("classes");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [moving, setMoving] = useState("");

  const loadOverview = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("delivery_overview");
    if (e) { setError(e.message); return; }
    const list = (data ?? []) as CourseRow[];
    setCourses(list); setLoaded(true);
    setCourseId((c) => c && list.some((x) => x.id === c) ? c : list[0]?.id ?? "");
  }, []);
  useEffect(() => { void loadOverview(); }, [loadOverview]);

  const course = courses.find((c) => c.id === courseId) ?? null;
  const shownCourses = useMemo(() => { const q = search.trim().toLowerCase(); return q ? courses.filter((c) => `${c.code} ${c.name}`.toLowerCase().includes(q)) : courses; }, [courses, search]);
  useEffect(() => { setBatchId((b) => course?.batches.some((x) => x.id === b) ? b : course?.batches[0]?.id ?? ""); }, [course]);

  const loadBatch = useCallback(async () => {
    if (!batchId) { setBatch(null); return; }
    const { data, error: e } = await supabase.rpc("delivery_batch", { p_batch: batchId });
    if (e) { setError(e.message); return; }
    const b = data as BatchDetail; setBatch(b);
    setUnitId((u) => b.units.some((x) => x.id === u) ? u : (b.units.find((x) => x.toMark > 0) ?? b.units.find((x) => x.delivered < (x.needed ?? 0)) ?? b.units[0])?.id ?? "");
  }, [batchId]);
  useEffect(() => { void loadBatch(); }, [loadBatch]);

  const loadUnit = useCallback(async () => {
    if (!unitId) { setUnit(null); return; }
    const { data, error: e } = await supabase.rpc("delivery_unit", { p_unit_batch: unitId });
    if (e) { setError(e.message); return; }
    setUnit(data as UnitDetail);
  }, [unitId]);
  useEffect(() => { void loadUnit(); }, [loadUnit]);
  useDataChanged(() => Promise.all([loadUnit(), loadBatch(), loadOverview()]));

  const reloadAll = async () => { await Promise.all([loadUnit(), loadBatch(), loadOverview()]); };
  // rule-policy: technical reschedule-only 2026-12-06 owner (RESCHEDULE-ONLY): no mark delivered; a class not run yet is rescheduled; no configurable value.
  const reschedLabel = (c: ClassRow) => `Reschedule the class on ${c.date} ${c.start}`;
  // rule-policy: technical reschedule-only 2026-12-06 owner (RESCHEDULE-ONLY): no mark delivered; a class not run yet is rescheduled; no configurable value.
  const resched = (c: ClassRow) => <button type="button" data-testid="hours-class-reschedule" onClick={() => { setNotice(""); setMoving(c.id); }} aria-label={reschedLabel(c)} className="inline-flex items-center gap-1 rounded-md border border-primary-500 bg-background-50 px-3 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-50"><i className="ri-calendar-event-line" aria-hidden="true" />Reschedule</button>;
  const short = unit && unit.needed ? Math.max(0, Number(unit.needed) - Number(unit.planned)) : 0;
  return (
    // rule-policy: technical staff-portal 2026-12-02 owner (STAFF-PORTAL): Cohort / Intake for trainers, their own batches only (scoped in the database); text shown only, no configurable value.
    <FourColumn title={view?.title ?? "Hours delivered"} eyebrow={view?.eyebrow} intro={view?.intro ?? brandText("A unit is complete only when SLIT has delivered its RTO hours to the student and the assessment and office use are done. Every class counts as delivered once it ends; a class that cannot run is rescheduled, never cancelled. The hours come from the timetable. Student attendance does not change the hours; classes while a student is deferred or suspended don't count for them (their catch-up does).")}>
      <Column n={1} title="Courses">
        <input aria-label="Search courses" placeholder="Search courses" className={`${inputClass} mb-1`} value={search} onChange={(e) => setSearch(e.target.value)} />
        {shownCourses.map((c) => <Pick key={c.id} active={c.id === courseId} onClick={() => { setCourseId(c.id); setNotice(""); setError(""); }}>
          <div className="flex items-center justify-between gap-2"><span className="font-semibold">{c.code}</span>
            {/* // rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): classes delivered once they end, only rescheduled, never cancelled; text only, no configurable value. */}
            {c.batches.reduce((n, b) => n + b.toMark, 0) ? <span className={`${tag} bg-amber-100 text-amber-900`}>{c.batches.reduce((n, b) => n + b.toMark, 0)} to reschedule</span> : null}</div>
          <div className="truncate text-xs text-foreground-500">{c.name}</div></Pick>)}
        {!loaded ? (error ? null : <LoadingState variant="list" rows={6} label="Loading courses" />) : !shownCourses.length ? <p className="p-2 text-sm text-foreground-500">No batches with classes yet.</p> : null}
      </Column>
      <Column n={2} title="Batches">
        {(course?.batches ?? []).map((b) => <Pick key={b.id} active={b.id === batchId} onClick={() => { setBatchId(b.id); setNotice(""); setError(""); }}>
          <div className="flex items-center justify-between gap-2"><span className={`${tag} bg-background-100 text-foreground-700`}>{TYPE[b.type] ?? b.type}{b.calendar ? ` · ${b.calendar.toUpperCase()}` : ""}</span>
            {b.toMark ? <span className={`${tag} bg-amber-100 text-amber-900`}>{b.toMark}</span> : null}</div>
          <div className="mt-1 truncate text-sm font-semibold">{b.name}</div>
          <div className="text-xs text-foreground-500">{fmtDate(b.start)} – {fmtDate(b.end)} · {b.units} unit{b.units === 1 ? "" : "s"}</div></Pick>)}
        {course && !course.batches.length ? <p className="p-2 text-sm text-foreground-500">No batches.</p> : null}
      </Column>
      <Column n={3} title={batch ? `Units · ${batch.students} student${batch.students === 1 ? "" : "s"}` : "Units"}>
        {(batch?.units ?? []).map((u) => <Pick key={u.id} active={u.id === unitId} onClick={() => { setUnitId(u.id); setNotice(""); setError(""); }}>
          <div className="flex items-center justify-between gap-2"><span className="font-semibold">{u.code}</span>
            {u.needed && u.delivered >= u.needed ? <span className="inline-flex items-center gap-1 text-xs font-medium text-foreground-400" aria-disabled="true"><i className="ri-check-line" aria-hidden="true" />Delivered</span>
              // rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): classes delivered once they end, only rescheduled, never cancelled; text only, no configurable value.
              : u.toMark ? <span className={`${tag} bg-amber-100 text-amber-900`}>{u.toMark} to reschedule</span>
              : u.done ? <span className={`${tag} bg-primary-100 text-primary-900`}>Running</span> : <span className={`${tag} bg-background-100 text-foreground-600`}>Not started</span>}</div>
          <div className="my-1"><Bar value={u.delivered} of={u.needed} /></div>
          <div className="text-xs text-foreground-500">{h(u.delivered)} of {u.needed ? h(u.needed) : "— (no RTO hours set)"} · {u.done} of {u.classCount} classes</div></Pick>)}
        {batch && !batch.units.length ? <p className="p-2 text-sm text-foreground-500">No units in this batch.</p> : null}
      </Column>
      <Column n={4} title="Class days and students">
        {error ? <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
        {notice ? <p role="status" className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{notice}</p> : null}
        {!unit ? <p className="p-2 text-sm text-foreground-500">Choose a unit.</p> : <div className="space-y-3 p-1 text-sm" data-testid="hours-delivered-unit">
          <div>
            <div className="font-semibold text-foreground-950">{unit.code} · {unit.name}</div>
            <div className="text-xs text-foreground-500">Your RTO hours: <b>{unit.needed ? h(unit.needed) : "not set"}</b> · {fmtDate(unit.start)} – {fmtDate(unit.end)} · timetable {h(unit.planned)} in {unit.classCount} classes</div>
            <div className="mt-2 flex items-center justify-between text-xs"><span><b>{h(unit.delivered)}</b> delivered</span><span className="text-foreground-500">{unit.needed ? (unit.delivered >= unit.needed ? "all delivered" : `${h(Number(unit.needed) - unit.delivered)} to go`) : ""}</span></div>
            <div className="mt-1"><Bar value={unit.delivered} of={unit.needed} /></div>
          </div>
          {short > 0 ? <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">The timetable gives {h(unit.planned)}, short of the {h(unit.needed)} needed by {h(short)}. An Admin adds a class to this batch (Intake / Batches › Edit week, or Edit dates &amp; classes for a catch-up).</p> : null}
          <div className="flex gap-1" role="tablist">
            {([["classes", `Class days (${unit.classCount})`], ["students", `Students (${unit.students.length})`]] as const).map(([k, l]) =>
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-md px-3 py-1.5 text-xs font-semibold ${tab === k ? "bg-primary-500 text-background-50" : "bg-background-100 text-foreground-700"}`}>{l}</button>)}
          </div>
          {tab === "classes" ? <ul className="divide-y divide-background-200 rounded-lg border border-background-200">
            {unit.classes.map((c) => <li key={c.id} className={`flex flex-wrap items-center gap-2 px-2 py-2 ${c.cancelled ? "opacity-50" : ""}`}>
              <div className="min-w-[140px] flex-1"><div className="font-semibold">{new Date(`${c.date}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" })}</div>
                <div className="text-xs text-foreground-500">{c.start}–{c.end} · {h(c.hours)}{c.trainer ? ` · ${c.trainer}` : ""}</div></div>
              {/* CLASS-NEVER-CANCELLED (owner 2026-12-06): no Class done / Mark delivered / Undo; a class is delivered once it ends,
                  only a class waiting for a new time is not delivered. */}
              {/* // rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): classes delivered once they end, only rescheduled, never cancelled; text only, no configurable value. */}
              {c.cancelled ? <span className={`${tag} bg-amber-100 text-amber-900`}>Rescheduled · not delivered</span>
                // rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): classes delivered once they end, only rescheduled, never cancelled; text only, no configurable value.
                : c.done ? <span className="flex items-center gap-2"><span className="inline-flex items-center gap-1 text-xs font-medium text-foreground-400" aria-disabled="true"><i className="ri-check-line" aria-hidden="true" />Delivered</span>
                    <span className="text-xs text-foreground-500">{c.auto ? "before automatic delivery started" : "when it ended"}</span></span>
                // rule-policy: technical class-never-cancelled 2026-12-06 owner (CLASS-NEVER-CANCELLED): classes delivered once they end, only rescheduled, never cancelled; text only, no configurable value.
                // RESCHEDULE-ONLY (owner 2026-12-06: "remove mark delivered everywhere; in admin view only reschedule"): a class that has not run yet,
                // or whose trainer is off, has one action: Reschedule.
                : c.trainerOff ? <span className="flex flex-wrap items-center gap-2"><span className={`${tag} bg-red-100 text-red-800`} title={c.trainerOff}>Trainer off</span>{resched(c)}</span>
                : c.started ? <span className={`${tag} bg-background-100 text-foreground-700`}>In class</span>
                : resched(c)}
            </li>)}
            {!unit.classes.length ? <li className="p-3 text-center text-sm text-foreground-500">No classes in this unit batch.</li> : null}
          </ul> : <ul className="divide-y divide-background-200 rounded-lg border border-background-200">
            {unit.students.map((s) => { const st = unitState(s); return <li key={s.enrolmentId} className="space-y-1 px-2 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold">{s.name}
                {s.pause ? <span className={`${tag} ml-1 bg-red-50 text-red-800`}>{s.pause.kind === "deferral" ? "Deferred" : "Suspended"} {fmtDate(s.pause.start)}{s.pause.back ? ` – ${fmtDate(s.pause.back)}` : ""}</span> : null}</span>
                <span className={`${tag} ${st.cls}`}>{st.label}</span></div>
              {!s.exempt ? <><div className="flex items-center gap-2 text-xs"><span className="w-28 shrink-0">{h(s.delivered)} of {s.needed ? h(s.needed) : "—"}</span><div className="flex-1"><Bar value={s.delivered} of={s.needed} /></div></div>
                <div className="text-xs text-foreground-500">Assessment: {s.assessment === "C" ? "Competent" : s.assessment === "NYC" ? "Not yet competent" : "not signed off"}{s.officeUse ? ` · office use ${s.officeUse}` : ""}{st.note ? ` · ${st.note}` : ""}</div></> : null}
            </li>; })}
            {!unit.students.length ? <li className="p-3 text-center text-sm text-foreground-500">No students in this unit batch.</li> : null}
          </ul>}
          {unit.ruleFrom && !Number.isNaN(new Date(unit.ruleFrom).getTime()) ? <p className="text-xs text-foreground-500">Classes before {fmtDate(unit.ruleFrom)} count as delivered; later ones once they end.</p> : null}
        </div>}
      </Column>
      {/* // rule-policy: technical reschedule-only 2026-12-06 owner (RESCHEDULE-ONLY): no mark delivered; a class not run yet is rescheduled; no configurable value. */}
      {moving ? <RescheduleClassDialog sessionId={moving} onClose={() => setMoving("")} onDone={(msg) => { setMoving(""); setNotice(msg); void reloadAll(); }} /> : null}
    </FourColumn>
  );
}
