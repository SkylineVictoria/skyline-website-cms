import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { Modal } from "@/pages/admin/components/ui";
import { roomAvailability, trainerAvailability, type AvailabilityRow, type RoomUse } from "@/lib/bookingApi";
import { onRules, ruleObject, weekdayIndex } from "@/lib/businessRules";
import { supabase } from "@/pages/admin/lib/supabase";
import PhaseProgress from "@/pages/admin/lms/PhaseProgress";
import { ImportSetupNotice } from "@/components/axcelerate/AxcelerateRecordImport";
import { rto, rtoFlow, type LocationRooms, type RtoCourse, type StaffOption } from "@/pages/admin/lib/rto";

type CohortType = "regular" | "prerequisite" | "catch_up";
interface Slot { name: string; days: number[]; start: string; end: string }
interface Cohort {
  id: string; code: string; name: string; type: CohortType; calendar: "coe" | "voe" | null; status: string; courseId: string | null; courseCode: string | null; courseName: string | null;
  start: string | null; end: string | null; capacity: number | null; members: number; units: number; classes?: number; intakeName?: string | null; unitCode?: string | null; currentUnit: { index: number; code: string } | null; slot: Slot | null;
}
/** COHORT CONTAINERS (owner, 2026-11-30): a cohort holds one Regular, one Prerequisite and one Catch-up batch; the cohort and its Regular batch start the same day. */
interface CohortGroup { id: string; courseId: string; calendar: "coe" | "voe"; name: string; start: string; capacity: number | null; batches: Partial<Record<CohortType, string>>;
  imported?: boolean; homeStudents?: number; unitsFinished?: number; unitsTotal?: number; catchUp?: number; catchUps?: string[] }
interface Exceptions {
  exempt: { enrolmentId: string; student: string; unit: string; unitName: string | null; outcome: string | null }[];
  ourAddOns: { enrolmentId: string; student: string; unit: string | null; batchId: string; cohort: string; cohortType: string | null; start: string | null; end: string | null; slot: string | null; progress: string }[];
  guests: { enrolmentId: string; student: string; role: string; unit: string | null; homeCohort: string | null; reason: string | null }[];
  attention: { enrolmentId: string; student: string; tag: string; canReturn: boolean; expectedReturn: string | null; problems: number }[];
}
interface CatchUpNeed { enrolmentId: string; student: string; unitId: string; code: string; name: string; kind: string | null; catchUpRow: string | null; catchUpStart: string | null; catchUpEnd: string | null }
interface IntakeCalendar {
  units: { unitId: string; code: string; name: string; order: number; intake: { type: CohortType; start: string; end: string }[] | null; nextStart: string | null }[];
  students: { enrolmentId: string; name: string; units: Record<string, { state: "finished" | "placed" | "missing"; label: string; start?: string; end?: string }>;
    outside?: { code: string; name: string | null; decision: "pending" | "credit_transfer" | "added_to_course" | "ignored"; courseUnit: string | null }[] }[];
}
type AssignTarget = { enrolmentId: string; unitId: string; student: string; code: string };
interface PlanUnit { unitId: string; code: string; name: string; start: string; end: string; cycle: number | null; classDays: number | null; prerequisites: string[]; holidays: { label: string }[] }
interface Plan { units: PlanUnit[]; missingUnits: { code: string }[]; warnings: string[]; roomClashes: { date: string; unit: string | null }[]; start: string | null; end: string | null }
interface DetailUnit { batchId: string; unitId: string; code: string; name: string; start: string; end: string; sessions: number; status: string; trainer: string | null; current: boolean; done: boolean; fromMaster: boolean; prerequisites: string[]; holidays: string[] }
interface DetailStudent { enrolmentId: string; name: string; role: "home" | "add_on" | "guest"; unitId: string | null; status: string; onBreak: boolean; units: Record<string, string> }
interface Detail { units: DetailUnit[]; students: DetailStudent[]; candidates: { enrolmentId: string; name: string; homeCohort: string | null }[] }

const TYPES: { id: CohortType; label: string }[] = [{ id: "regular", label: "Regular" }, { id: "prerequisite", label: "Prerequisite" }, { id: "catch_up", label: "Catch-up" }];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const STATUS_TONE: Record<string, string> = { planned: "bg-primary-100 text-primary-800", running: "bg-green-100 text-green-800", completed: "bg-background-200 text-foreground-700", closed: "bg-background-200 text-foreground-600" };
const fmt = (s: string | null) => (s ? new Date(s.slice(0, 10) + "T00:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
const slotText = (s: Slot | null) => (s ? `${s.days.map((d) => DAYS[d - 1]).join(", ")} ${s.start.slice(0, 5)}–${s.end.slice(0, 5)}` : "No class time");
const input = "w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm";
const btn = "rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold hover:bg-background-100 disabled:opacity-50";
const btnPrimary = "rounded-md bg-primary-500 px-3 py-1.5 text-sm font-semibold text-background-50 disabled:opacity-50";

/** LMS › Cohorts (owner, 2026-11-30): by course, three kinds of batch side by side. Regular follows the CoE / VoE master calendar and the
 * weekly class times; Prerequisite and Catch-up are made by hand for one unit with their own dates and classes. Students join any of them. */
export default function CohortsPage() {
  const [rows, setRows] = useState<Cohort[]>([]);
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [selected, setSelected] = useState("");
  const [canManage, setCanManage] = useState(false);
  const [creating, setCreating] = useState<{ type: CohortType; course: string; group?: CohortGroup; assign?: AssignTarget; batchId?: string } | null>(null);
  // CATCH-UP-ASSIGN (owner, 2026-12-01): per intake, the students and units that need a catch-up place.
  const [catchNeed, setCatchNeed] = useState<Record<string, CatchUpNeed[]>>({});
  // INTAKE-CALENDAR (owner, 2026-12-01): each intake's full calendar in master calendar order, with every student's units and the next run.
  const [calendars, setCalendars] = useState<Record<string, IntakeCalendar>>({});
  const [calOpen, setCalOpen] = useState<Record<string, boolean>>({});
  const [cohortGroups, setCohortGroups] = useState<CohortGroup[]>([]);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [ready, setReady] = useState<Record<string, boolean> | null>(null);
  // PREREQ-BATCH-AUTO (owner, 2026-11-30): a Prerequisite batch only for a course with prerequisite units.
  const [hasPrereq, setHasPrereq] = useState<Record<string, boolean>>({});
  // IMPORTED-INTAKE (owner, 2026-12-01): students imported from aXcelerate go to the course's Imported cohort / intake.
  const [importWaiting, setImportWaiting] = useState<Record<string, number>>({});
  const [placing, setPlacing] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const [{ data, error: e }, g, w] = await Promise.all([supabase.rpc("cohorts_overview"), supabase.rpc("cohort_groups_overview"), supabase.rpc("imported_waiting")]);
    setImportWaiting(w.error ? {} : (w.data ?? {}) as Record<string, number>);
    if (e || g.error) { setError((e ?? g.error)?.message ?? "Cohorts did not load."); return; }
    setRows((data ?? []) as Cohort[]);
    const list = (g.data ?? []) as CohortGroup[];
    setCohortGroups(list);
    const needs = await Promise.all(list.map(async (x) => [x.id, ((await supabase.rpc("cohort_catch_up_needed", { p_group: x.id })).data ?? []) as CatchUpNeed[]] as const));
    setCatchNeed(Object.fromEntries(needs));
    const cals = await Promise.all(list.map(async (x) => [x.id, ((await supabase.rpc("cohort_group_calendar", { p_group: x.id })).data ?? null) as IntakeCalendar | null] as const));
    setCalendars(Object.fromEntries(cals.filter(([, c]) => c)) as Record<string, IntakeCalendar>);
  }, []);
  useEffect(() => {
    void load();
    rto<{ rtoManager: boolean; admin: boolean }>("me").then((me) => setCanManage(me.rtoManager || me.admin)).catch(() => undefined);
    rto<RtoCourse[]>("course_list").then(async (list) => {
      setCourses(list);
      // Ready for a regular cohort: a CoE or VoE master calendar saved and that week booked (weekly / daily timetable).
      const out: Record<string, boolean> = {};
      const pres: Record<string, boolean> = {};
      await Promise.all(list.map(async (x) => {
        const [mc, mv, wc, wv, pre] = await Promise.all([
          supabase.rpc("rto_master_timetable", { p_action: "get", p_data: { courseId: x.id } }),
          supabase.rpc("rto_voe_calendar", { p_action: "get", p_data: { courseId: x.id } }),
          supabase.rpc("cohort_week", { p_course: x.id, p_calendar: "coe" }),
          supabase.rpc("cohort_week", { p_course: x.id, p_calendar: "voe" }),
          supabase.rpc("course_prereq_units", { p_course: x.id }),
        ]);
        const saved = (r: { data: unknown }) => !!(r.data as { saved?: boolean } | null)?.saved;
        const booked = (r: { data: unknown }) => ((r.data as { times?: unknown[] } | null)?.times?.length ?? 0) > 0;
        out[x.id] = (saved(mc) && booked(wc)) || (saved(mv) && booked(wv));
        pres[x.id] = ((pre.data as unknown[] | null) ?? []).length > 0;
      }));
      setReady(out);
      setHasPrereq(pres);
    }).catch(() => undefined);
  }, [load]);
  const current = rows.find((r) => r.id === selected) ?? null;
  const remove = async (c: Cohort) => {
    setError(""); setNotice("");
    const { error: e } = await supabase.rpc("cohort_delete", { p_cohort: c.id });
    if (e) { setError(e.message); return; }
    if (selected === c.id) setSelected("");
    setNotice(`${c.name} was removed.`);
    await load();
  };
  // Every course, with its batches; courses that have batches first.
  const groups = useMemo(() => {
    const ids = [...new Set([...rows.map((r) => r.courseId ?? ""), ...courses.map((c) => c.id)])].filter(Boolean);
    return ids.map((id) => {
      const c = courses.find((x) => x.id === id);
      const mine = rows.filter((r) => r.courseId === id);
      return { id, code: c?.code ?? mine[0]?.courseCode ?? "", name: c?.name ?? mine[0]?.courseName ?? "", rows: mine };
    }).sort((a, b) => Number(!a.rows.length) - Number(!b.rows.length) || a.code.localeCompare(b.code));
  }, [rows, courses]);
  const isOpen = (id: string, has: boolean) => open[id] ?? has;
  const grouped = useMemo(() => new Set(cohortGroups.flatMap((g) => Object.values(g.batches))), [cohortGroups]);
  const placeImported = async (course: string) => {
    setPlacing(course); setError(""); setNotice("");
    const { data, error: e } = await supabase.rpc("imported_place_course", { p_course: course });
    setPlacing("");
    if (e) { setError(e.message); return; }
    const r = data as { students: number; results: { error?: string; waiting?: string; reason?: string; placed?: number; finished?: number; catchUp?: number }[] };
    const failed = r.results.filter((x) => x.error);
    // IMPORT-SETUP-GATE: students wait while the course setup does not match the master calendar
    const waiting = r.results.filter((x) => x.waiting === "setup");
    const placed = r.students - failed.length - waiting.length;
    if (placed) setNotice(`${placed} of ${r.students} imported student${r.students === 1 ? "" : "s"} placed in the Imported cohort / intake.`);
    if (waiting.length) setError(`${waiting.length} imported student${waiting.length === 1 ? " is" : "s are"} waiting. ${waiting[0].reason ?? "Finish the course setup first."}`);
    else if (failed.length) setError(`${failed.length} imported student${failed.length === 1 ? " was" : "s were"} not placed: ${failed[0].error}`);
    await load();
  };
  const assignExisting = async (g: CohortGroup, n: CatchUpNeed) => {
    setError(""); setNotice("");
    const { error: e } = await supabase.rpc("catch_up_assign", { p_group: g.id, p_enrolment: n.enrolmentId, p_unit: n.unitId });
    if (e) { setError(e.message); return; }
    setNotice(`${n.student} placed in the catch-up class for ${n.code}.`);
    await load();
  };
  const removeGroup = async (g: CohortGroup) => {
    setError(""); setNotice("");
    const { error: e } = await supabase.rpc("cohort_group_delete", { p_group: g.id });
    if (e) { setError(e.message); return; }
    setNotice(`${g.name} was removed.`);
    await load();
  };
  /** A cohort: its three batches side by side; units are added to its Prerequisite and Catch-up batches. */
  // INTAKE-CARDS (owner, 2026-12-01: "two intakes, one regular and one imported, each with its 3 batches inside, and make them shrinkable"):
  // an intake is a card that folds; open, it always shows its Regular, Prerequisite and Catch-up batches side by side.
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  // ONE-ROLLING-INTAKE: the Regular and Prerequisite batches keep running: the next cycles of the master calendar are added
  const [rolling, setRolling] = useState("");
  const rollForward = async (g: CohortGroup) => {
    setRolling(g.id); setError(""); setNotice("");
    const { data, error: e } = await supabase.rpc("intake_roll_forward", { p_group: g.id, p_until: null });
    setRolling("");
    if (e) { setError(e.message); return; }
    const r = data as { units: number; prerequisiteUnits: number; classes: number; end: string | null };
    setNotice(r.units || r.prerequisiteUnits ? `${g.name}: ${r.units} Regular and ${r.prerequisiteUnits} Prerequisite unit run(s) added with ${r.classes} classes; it now runs until ${fmt(r.end)}.`
      : `${g.name} already runs until ${fmt(r.end)} (18 months ahead).`);
    await load();
  };
  // INTAKE-ON-ONBOARD (owner, 2026-12-01): the course's CoE and VoE intakes, each from its master calendar's first start, with its
  // Regular (master calendar + weekly class times), Prerequisite (when the course has prerequisite units) and Catch-up batches.
  const [onboarding, setOnboarding] = useState("");
  const onboard = async (courseId: string, code: string) => {
    setOnboarding(courseId); setError(""); setNotice("");
    const { data, error: e } = await supabase.rpc("intake_onboard", { p_course: courseId });
    setOnboarding("");
    if (e) { setError(e.message); return; }
    const r = data as { created: { calendar: string; start: string }[]; skipped: { calendar: string; reason: string }[] };
    setNotice(r.created.length ? `${code}: ${r.created.map(c => `${c.calendar.toUpperCase()} intake from ${fmt(c.start)}`).join(" and ")} created.`
      + (r.skipped.filter(s => s.reason !== "has an intake").map(s => ` ${s.calendar.toUpperCase()}: ${s.reason}.`).join(""))
      : `${code}: nothing to create (${r.skipped.map(s => `${s.calendar.toUpperCase()} ${s.reason}`).join(", ")}).`);
    await load();
  };
  const [addingCatchUp, setAddingCatchUp] = useState("");
  const addCatchUp = async (g: CohortGroup) => {
    setAddingCatchUp(g.id); setError(""); setNotice("");
    const { data, error: e } = await supabase.rpc("catch_up_batch_create", { p_group: g.id, p_name: null });
    setAddingCatchUp("");
    if (e) { setError(e.message); return; }
    setNotice(`${(data as { name: string }).name} added to ${g.name}.`);
    await load();
  };
  const groupCard = (g: CohortGroup) => {
    const byType = (t: CohortType) => rows.find((r) => r.id === g.batches[t]);
    const members = TYPES.reduce((n, t) => n + (byType(t.id)?.members ?? 0), 0);
    const open = !folded[g.id];
    return <div key={g.id} className={`overflow-hidden rounded-lg border bg-white ${g.imported ? "border-amber-300" : "border-primary-200"}`} data-testid="cohort-group">
      <div className={`flex flex-wrap items-center gap-2 px-3 py-2 ${g.imported ? "bg-amber-50" : "bg-primary-50/70"}`}>
        <button type="button" aria-expanded={open} aria-label={`${open ? "Fold" : "Open"} ${g.name}`} onClick={() => setFolded((f) => ({ ...f, [g.id]: open }))}
          className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-left">
          <i className={`ri-arrow-right-s-line text-lg text-foreground-500 transition ${open ? "rotate-90" : ""}`} aria-hidden="true" />
          <span className={`rounded px-1.5 py-0.5 text-[11px] font-bold text-white ${g.calendar === "coe" ? "bg-primary-600" : "bg-sky-700"}`}>{g.calendar === "coe" ? "CoE" : "VoE"}</span>
          <span className="font-semibold text-foreground-950">{g.name}</span>
          <span className="text-xs text-foreground-600">Starts <b>{fmt(g.start)}</b> · {members} student{members === 1 ? "" : "s"}</span>
          {g.unitsTotal ? <span className="text-xs text-foreground-600">· <b>{g.unitsFinished ?? 0}</b> of {g.unitsTotal} units finished{g.catchUp ? <> · <b className="text-red-700">{g.catchUp}</b> to catch up</> : ""}</span> : null}
        </button>
        {canManage ? <button type="button" disabled={rolling === g.id} onClick={() => void rollForward(g)} title="Add the next cycles of the master calendar to the Regular and Prerequisite batches (18 months ahead)"
          className="rounded border border-background-300 bg-background-50 px-2 py-0.5 text-xs font-semibold text-primary-700 hover:bg-background-100 disabled:opacity-50">{rolling === g.id ? "Adding cycles…" : "Keep running"}</button> : null}
        {canManage && !members ? <button type="button" className="text-xs font-semibold text-red-700 hover:underline"
          onClick={() => { if (window.confirm(`Remove the intake ${g.name} with its batches? Nobody is in it; their classes are removed with them.`)) void removeGroup(g); }}>Remove intake</button> : null}
      </div>
      {open ? <div className={`grid gap-2 p-3 ${hasPrereq[g.courseId] ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
        {/* CATCH-UP-MANY (owner, 2026-12-01): no Prerequisite column for a course without prerequisite units; any number of Catch-up batches. */}
        {TYPES.filter((t) => t.id !== "prerequisite" || hasPrereq[g.courseId]).map((t) => {
          const list = t.id === "catch_up" ? (g.catchUps ?? (g.batches.catch_up ? [g.batches.catch_up] : [])).map((id) => rows.find((r) => r.id === id)).filter((x): x is Cohort => !!x) : [byType(t.id)].filter((x): x is Cohort => !!x);
          const b = list[0];
          return <div key={t.id} className={`rounded-md p-2 ${t.id === "regular" ? "bg-primary-50/60" : t.id === "prerequisite" ? "bg-violet-50/60" : "bg-sky-50/70"}`}>
            <div className="mb-1 flex items-center justify-between gap-2"><p className="text-xs font-semibold text-foreground-800">{t.label}{t.id === "catch_up" && list.length > 1 ? ` (${list.length})` : ""}</p>
              {canManage && t.id === "catch_up" ? <button type="button" disabled={addingCatchUp === g.id} onClick={() => void addCatchUp(g)}
                className="rounded border border-background-300 bg-background-50 px-1.5 py-0.5 text-[11px] font-semibold text-primary-700 hover:bg-background-100 disabled:opacity-50">{addingCatchUp === g.id ? "Adding…" : "+ Catch-up batch"}</button> : null}
              {canManage && b && t.id === "prerequisite" && !b.units ? <button type="button" onClick={() => { setCreating({ type: t.id, course: g.courseId, group: g }); setNotice(""); }}
                className="rounded border border-background-300 bg-background-50 px-1.5 py-0.5 text-[11px] font-semibold text-primary-700 hover:bg-background-100">+ Units</button> : null}</div>
            {!list.length ? <p className="rounded border border-dashed border-background-300 bg-white/60 p-2 text-[11px] text-foreground-500">{t.id === "catch_up" ? "No catch-up batch yet: + Catch-up batch adds one." : "None."}</p> : null}
            <div className="space-y-2">{list.map((x) => <div key={x.id}>
              {card(x)}
              {canManage && t.id === "catch_up" ? <button type="button" onClick={() => { setCreating({ type: "catch_up", course: g.courseId, group: g, batchId: x.id }); setNotice(""); }}
                className="mt-1 rounded border border-background-300 bg-background-50 px-1.5 py-0.5 text-[11px] font-semibold text-primary-700 hover:bg-background-100">+ Unit in {x.name}</button> : null}
              {t.id !== "regular" && !x.units ? <p className="mt-1 text-[11px] text-foreground-500">{t.id === "catch_up" ? "Empty: + Unit adds a unit with its dates and classes." : "Empty: + Units adds all the course's prerequisite units from the intake's start."}</p> : null}
            </div>)}</div>
            {t.id === "catch_up" && catchNeed[g.id]?.length ? <div className="mt-2 rounded-md border border-red-200 bg-white p-2" aria-label="Needs catch-up">
              <p className="text-[11px] font-semibold text-red-800">Needs catch-up ({catchNeed[g.id].length})</p>
              <ul className="mt-1 space-y-1">{catchNeed[g.id].map((n) => <li key={n.enrolmentId + n.unitId} className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="min-w-0 flex-1 truncate"><b>{n.student}</b> · {n.code}{n.catchUpRow ? <span className="text-foreground-500"> (class {fmt(n.catchUpStart)} – {fmt(n.catchUpEnd)})</span> : null}</span>
                {canManage && b ? <button type="button" className="rounded bg-primary-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-primary-700"
                  onClick={() => { if (n.catchUpRow) void assignExisting(g, n); else { setCreating({ type: "catch_up", course: g.courseId, group: g, assign: { enrolmentId: n.enrolmentId, unitId: n.unitId, student: n.student, code: n.code } }); setNotice(""); } }}>
                  {n.catchUpRow ? "Assign" : "Assign…"}</button> : null}
              </li>)}</ul>
            </div> : null}
          </div>;
        })}
      </div> : null}
      {open && calendars[g.id] ? (() => {
        const cal = calendars[g.id];
        const show = calOpen[g.id] ?? !!g.imported;
        const TYPE_LABEL: Record<string, string> = { regular: "Regular", prerequisite: "Prerequisite", catch_up: "Catch-up" };
        const tone: Record<string, string> = { finished: "bg-green-100 text-green-800", placed: "bg-primary-100 text-primary-800", missing: "bg-red-100 text-red-800" };
        return <div className="border-t border-background-200 px-3 pb-3">
          <button type="button" aria-expanded={show} onClick={() => setCalOpen((c) => ({ ...c, [g.id]: !show }))} className="flex w-full items-center gap-2 py-2 text-left">
            <i className={`ri-arrow-right-s-line text-lg text-foreground-500 transition ${show ? "rotate-90" : ""}`} aria-hidden="true" />
            <span className="text-sm font-semibold text-foreground-900">Full calendar</span>
            <span className="text-xs text-foreground-500">{cal.units.length} units in master calendar order{cal.students.length ? ` · ${cal.students.length} student${cal.students.length === 1 ? "" : "s"}` : ""}</span>
          </button>
          {show && cal.students.length ? <ul className="mb-2 space-y-2 rounded-md border border-background-200 p-2" aria-label="Students' progress">
            {cal.students.map((st) => <li key={st.enrolmentId} className="grid gap-1 sm:grid-cols-[12rem_1fr] sm:items-center">
              <Link className="truncate text-xs font-semibold text-primary-700 hover:underline" to={`/admin/lms/enrolments?enrolment=${st.enrolmentId}`}>{st.name}</Link>
              <PhaseProgress compact units={cal.units.map((u) => st.units[u.unitId] ?? { state: "missing", label: "Missing" })} />
            </li>)}
          </ul> : null}
          {show ? <div className="overflow-x-auto rounded-md border border-background-200">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="bg-background-100 text-[11px] uppercase text-foreground-500"><tr>
                <th className="px-2 py-1.5">#</th><th className="px-2 py-1.5">Unit</th><th className="px-2 py-1.5">In this intake</th><th className="px-2 py-1.5">Next run (master calendar)</th>
                {cal.students.map((st) => <th key={st.enrolmentId} className="px-2 py-1.5 normal-case">{st.name}</th>)}
              </tr></thead>
              <tbody>{cal.units.map((u) => <tr key={u.unitId} className="border-t border-background-100 align-top">
                <td className="px-2 py-1.5 tabular-nums text-foreground-500">{u.order}</td>
                <td className="px-2 py-1.5"><b>{u.code}</b><div className="text-[11px] text-foreground-500">{u.name}</div></td>
                <td className="px-2 py-1.5">{u.intake?.length ? u.intake.map((x, i) => <div key={i}>{fmt(x.start)} – {fmt(x.end)} <span className="text-foreground-500">({TYPE_LABEL[x.type] ?? x.type})</span></div>) : <span className="text-foreground-400">Not in this intake</span>}</td>
                <td className="px-2 py-1.5">{u.nextStart ? fmt(u.nextStart) : <span className="text-foreground-400">Not in the master calendar ahead</span>}</td>
                {cal.students.map((st) => { const x = st.units[u.unitId]; return <td key={st.enrolmentId} className="px-2 py-1.5">
                  {x ? <><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone[x.state]}`}>{x.state === "finished" ? "Finished · " : ""}{x.label === "Other batch" ? "Next cycle" : x.label}</span>
                    {x.state === "placed" && x.start ? <div className="mt-0.5 text-[11px] text-foreground-500">{fmt(x.start)} – {fmt(x.end ?? null)}</div> : null}</> : "—"}</td>; })}
              </tr>)}</tbody>
              {cal.students.length ? <tfoot className="border-t border-background-200 bg-background-50 text-[11px]"><tr>
                <td colSpan={4} className="px-2 py-1.5 font-semibold text-foreground-700">Finished / placed / missing</td>
                {cal.students.map((st) => { const v = Object.values(st.units); const c = (k: string) => v.filter((x) => x.state === k).length;
                  return <td key={st.enrolmentId} className="px-2 py-1.5"><b className="text-green-800">{c("finished")}</b> / <b className="text-primary-800">{c("placed")}</b> / <b className="text-red-700">{c("missing")}</b></td>; })}
              </tr>
              {cal.students.some((st) => st.outside?.length) ? <tr className="border-t border-background-200 align-top">
                <td colSpan={4} className="px-2 py-1.5 font-semibold text-foreground-700">Units outside the course (from aXcelerate)
                  <div className="font-normal text-foreground-500">Decide on the student's enrolment: credit transfer, added to the course, or ignore.</div></td>
                {cal.students.map((st) => <td key={st.enrolmentId} className="space-y-0.5 px-2 py-1.5">{st.outside?.length ? st.outside.map((o) => <div key={o.code}>
                  <Link className="font-semibold text-primary-700 hover:underline" to={`/admin/lms/enrolments?enrolment=${st.enrolmentId}`}>{o.code}</Link>{" "}
                  <span className={`rounded-full px-1.5 text-[10px] font-semibold ${o.decision === "pending" ? "bg-red-100 text-red-800" : "bg-background-200 text-foreground-600"}`}>
                    {o.decision === "pending" ? "Needs a decision" : o.decision === "credit_transfer" ? `CT for ${o.courseUnit ?? ""}` : o.decision === "added_to_course" ? "Added to course" : "Ignored"}</span></div>) : "—"}</td>)}
              </tr> : null}</tfoot> : null}
            </table>
          </div> : null}
        </div>;
      })() : null}
    </div>;
  };

  const card = (c: Cohort) => {
    const coe = c.calendar === "coe";
    const removable = canManage && !c.members; // any batch nobody is in (owner, 2026-11-30); its unused classes go with it
    return <div key={c.id} className={`relative rounded-lg border ${c.id === selected ? "border-primary-500 bg-primary-50" : "border-background-200 bg-background-50 hover:border-primary-300"}`}>
      <button type="button" onClick={() => setSelected(c.id === selected ? "" : c.id)} aria-pressed={c.id === selected} className="block w-full px-3 py-2.5 pr-10 text-left">
        <div className="flex flex-wrap items-center gap-1.5">
          {c.type === "regular" ? <span className={`rounded px-1.5 py-0.5 text-[11px] font-bold text-white ${coe ? "bg-primary-600" : "bg-sky-700"}`}>{coe ? "CoE" : "VoE"}</span>
            : <span className="rounded bg-violet-700 px-1.5 py-0.5 text-[11px] font-bold text-white">{c.unitCode ?? "Unit"}</span>}
          <span className="truncate text-sm font-semibold text-foreground-950">{c.name}</span>
        </div>
        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-foreground-700">
          <span>{c.type === "regular" ? <>Starts <b>{fmt(c.start)}</b></> : <><b>{fmt(c.start)}</b> – <b>{fmt(c.end)}</b></>}</span>
          <span><b>{c.members}</b>{c.capacity ? `/${c.capacity}` : ""} students</span>
          <span>{c.classes ? <><b>{c.classes}</b> classes</> : <span className="text-amber-700">No classes yet</span>}</span>
          <span className={`rounded-full px-1.5 capitalize ${STATUS_TONE[c.status] ?? STATUS_TONE.planned}`}>{c.status}</span>
        </p>
      </button>
      {removable ? <button type="button" title="Remove" aria-label={`Remove ${c.name}`}
        onClick={() => { if (window.confirm(c.type === "regular" ? `Remove the ${c.courseCode ?? ""} ${coe ? "CoE" : "VoE"} cohort ${c.name}? Nobody is in it; its ${c.classes ?? 0} classes are removed with it.` : `Remove ${c.name}? Nobody is in it; its classes are removed with it.`)) void remove(c); }}
        className="absolute right-2 top-2 rounded-md p-1 text-foreground-500 hover:bg-red-50 hover:text-red-700"><i className="ri-delete-bin-line" aria-hidden="true" /></button> : null}
    </div>;
  };

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 pb-12">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Learning Management</p>
          <h1 className="mt-1 font-heading text-3xl font-bold text-foreground-950">Cohort / Intake</h1>
          <p className="mt-1 max-w-3xl text-sm text-foreground-600">Each course has <b>one intake per calendar</b> (CoE / VoE) that students join any time, including students imported from aXcelerate. It holds a <b>Regular</b> and a <b>Prerequisite</b> batch that keep running cycle after cycle (master calendar and weekly class times), and <b>Catch-up</b> batches for exceptions. Fold an intake with its arrow.</p></div>
      </header>
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p> : null}
      {/* Creating opens in a dialog over the page (owner, 2026-11-30: not a panel at the top). */}
      <Modal open={!!creating} keepOpen width="max-w-5xl" onClose={() => setCreating(null)}
        title={creating?.type === "regular" ? `New cohort / intake${(() => { const code = courses.find((x) => x.id === creating.course)?.code; return code ? ` · ${code}` : ""; })()}` : creating?.assign ? `Catch-up for ${creating.assign.student} · ${creating.assign.code}` : creating?.group ? `Add a unit to ${creating.group.name} · ${creating.type === "prerequisite" ? "Prerequisite" : "Catch-up"}` : creating?.type === "prerequisite" ? "New prerequisite batch" : "New catch-up batch"}>
        {creating?.type === "regular" ? <NewCohort initialCourse={creating.course} onCreated={async (id, label) => { setCreating(null); setNotice(label); await load(); setSelected(id); }} onCancel={() => setCreating(null)} /> : null}
        {creating && creating.type !== "regular" ? <NewOnflyBatch type={creating.type} initialCourse={creating.course} group={creating.group} assign={creating.assign} batchId={creating.batchId} onCreated={async (label) => { setCreating(null); setNotice(label); await load(); }} onCancel={() => setCreating(null)} /> : null}
      </Modal>
      {/* INTAKE-ONLY (owner, 2026-12-01: "a cohort only shows when the course's setup is finished and its intake with its batches is
          created"): courses without an intake are not listed; a finished one is offered here to create its intakes. */}
      {(() => {
        const waiting = groups.filter((g) => !cohortGroups.some((x) => x.courseId === g.id) && ready?.[g.id]);
        return canManage && waiting.length ? <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <span className="font-semibold">Setup finished, no intake yet:</span>
          {waiting.map((g) => <button key={g.id} type="button" disabled={onboarding === g.id} onClick={() => void onboard(g.id, g.code)}
            title="Creates the CoE and VoE intakes from their master calendars: Regular, Prerequisite (when the course has prerequisite units) and Catch-up batches"
            className="rounded-md bg-primary-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60">{onboarding === g.id ? "Creating…" : `Create ${g.code} intakes`}</button>)}
        </div> : null;
      })()}
      <div className="space-y-3">
        {groups.filter((g) => cohortGroups.some((x) => x.courseId === g.id)).map((g) => {
          const has = g.rows.length > 0 || cohortGroups.some((x) => x.courseId === g.id) || !!importWaiting[g.id];
          return <section key={g.id} className="rounded-xl border border-background-200 bg-background-50 shadow-sm">
            <button type="button" aria-expanded={isOpen(g.id, has)} onClick={() => setOpen((o) => ({ ...o, [g.id]: !isOpen(g.id, has) }))} className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left">
              <span className="rounded-md bg-primary-600 px-2 py-0.5 text-xs font-bold text-white">{g.code}</span>
              <span className="font-semibold text-foreground-950">{g.name}</span>
              {ready && !ready[g.id] ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">Setup not finished</span> : null}
              <span className="ml-auto text-xs text-foreground-600">{(() => { const r = cohortGroups.filter((x) => x.courseId === g.id && !x.imported).length, i = cohortGroups.filter((x) => x.courseId === g.id && x.imported).length;
                return `${r} regular intake${r === 1 ? "" : "s"} · ${i} imported${importWaiting[g.id] ? ` · ${importWaiting[g.id]} to place` : ""}`; })()}</span>
              <i className={`ri-arrow-down-s-line text-lg text-foreground-500 transition ${isOpen(g.id, has) ? "rotate-180" : ""}`} aria-hidden="true" />
            </button>
            {isOpen(g.id, has) ? <div className="space-y-4 border-t border-background-200 p-4">
              {(() => {
                // ONE-ROLLING-INTAKE (owner, 2026-12-01): one intake per course and CoE / VoE; imported students join it too
                const regular = cohortGroups.filter((x) => x.courseId === g.id);
                const calendarsTaken = new Set(regular.map((x) => x.calendar));
                const older = g.rows.filter((r) => !grouped.has(r.id));
                const olderOpen = !!open[`older:${g.id}`];
                return <>
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-semibold text-foreground-900">Intakes <span className="font-normal text-foreground-500">({regular.length}: one per calendar, students join any time)</span></p>
                      {canManage && ready?.[g.id] && calendarsTaken.size < 2 ? <button type="button" disabled={onboarding === g.id} onClick={() => void onboard(g.id, g.code)}
                        title="Creates the CoE and VoE intakes from their master calendars' first start: Regular, Prerequisite (when the course has prerequisite units) and Catch-up batches"
                        className="rounded-md bg-primary-500 px-2.5 py-1 text-xs font-semibold text-background-50 hover:bg-primary-600 disabled:opacity-60">{onboarding === g.id ? "Creating…" : "+ Cohort / Intake"}</button> : null}</div>
                    {ready && !ready[g.id] ? <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900">
                      <p className="font-semibold">Setup not finished</p>
                      <p className="mt-0.5">A regular intake needs the course's master calendar and its weekly and daily timetables. Finish the setup first.</p>
                      {canManage ? <Link to={`/admin/lms/courses?course=${encodeURIComponent(g.id)}&setup=1`} className="mt-2 inline-flex rounded-md bg-primary-600 px-2.5 py-1 font-semibold text-white hover:bg-primary-700">Finish setup</Link> : null}
                    </div> : null}
                    {regular.map(groupCard)}
                    {!regular.length ? <p className="rounded-md border border-dashed border-background-300 p-3 text-xs text-foreground-500">No intake yet. Finishing the course setup creates them; or press + Cohort / Intake: the CoE and VoE intakes start on their master calendar's first day and keep running from there.</p> : null}
                  </div>
                  <div className="space-y-2">
                    <p className="text-sm font-semibold text-foreground-900">Students from aXcelerate</p>
                    {importWaiting[g.id] ? <ImportSetupNotice courseId={g.id} refreshKey={importWaiting[g.id]} /> : null}
                    {importWaiting[g.id] ? <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900">
                      <span><b>{importWaiting[g.id]}</b> imported student{importWaiting[g.id] === 1 ? " is" : "s are"} not in the intake yet. Finished units stay, the rest follow the intake's Regular batch, a unit already run goes to its next cycle.</span>
                      {canManage ? <button type="button" disabled={placing === g.id} onClick={() => void placeImported(g.id)} className="ml-auto rounded-md bg-amber-600 px-2.5 py-1 font-semibold text-white hover:bg-amber-700 disabled:opacity-50">{placing === g.id ? "Placing…" : "Place them in the intake"}</button> : null}
                    </div> : null}
                    {!importWaiting[g.id] ? <p className="text-xs text-foreground-500">Every student imported from aXcelerate is in the intake.</p> : null}
                  </div>
                  {older.length || canManage ? <div className="rounded-lg border border-background-200">
                    <button type="button" aria-expanded={olderOpen} onClick={() => setOpen((o) => ({ ...o, [`older:${g.id}`]: !olderOpen }))} className="flex w-full items-center gap-2 px-3 py-2 text-left">
                      <i className={`ri-arrow-right-s-line text-lg text-foreground-500 transition ${olderOpen ? "rotate-90" : ""}`} aria-hidden="true" />
                      <span className="text-sm font-semibold text-foreground-800">Older batches</span>
                      <span className="text-xs text-foreground-500">({older.length}) · made before intakes (e.g. aXcelerate classes) or on their own</span>
                    </button>
                    {olderOpen ? <div className={`grid gap-3 border-t border-background-200 p-3 ${hasPrereq[g.id] || older.some((r) => r.type === "prerequisite") ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
                      {TYPES.filter((t) => t.id !== "prerequisite" || hasPrereq[g.id] || older.some((r) => r.type === "prerequisite")).map((t) => {
                        const list = older.filter((r) => r.type === t.id);
                        return <div key={t.id} className={`rounded-lg p-3 ${t.id === "regular" ? "bg-primary-50/60" : "bg-violet-50/60"}`}>
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <p className="text-sm font-semibold text-foreground-900">{t.label} <span className="font-normal text-foreground-500">({list.length})</span></p>
                            {canManage && (t.id === "catch_up" || (t.id === "prerequisite" && hasPrereq[g.id])) ? <button type="button" onClick={() => { setCreating({ type: t.id, course: g.id }); setNotice(""); }}
                              className="rounded-md border border-background-300 bg-background-50 px-2 py-1 text-xs font-semibold text-primary-700 hover:bg-background-100">+ Batch</button> : null}
                          </div>
                          <div className="space-y-2">{list.map(card)}{!list.length ? <p className="text-xs text-foreground-500">None.</p> : null}</div>
                        </div>;
                      })}
                    </div> : null}
                  </div> : null}
                </>;
              })()}
            </div> : null}
          </section>;
        })}
        {!cohortGroups.length ? <p className="rounded-xl border border-dashed border-background-300 p-6 text-sm text-foreground-500">No intakes yet. A course's CoE and VoE intakes are created when its setup is finished (Setup › Courses).</p> : null}
      </div>
      {/* A cohort or batch opens in a dialog too, so the course list stays where it was. */}
      <Modal open={!!current} width="max-w-5xl" onClose={() => setSelected("")} title={current ? `${current.courseCode ?? ""} · ${current.name}` : ""}>
        {current ? <CohortDetail cohort={current} canManage={canManage} inIntake={grouped.has(current.id)} onChanged={load} /> : null}
      </Modal>
    </div>
  );
}

type WeekRow = { weekday: number; start: string; end: string; type: "theory" | "practical" | "assessment"; roomId: string; trainerId: string };
type BusyWindow = { weekday: number; start: string; end: string; day: string };
const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** Half-hour class times between the Business Rules' earliest and latest (lms.class_suggestion_hours; 07:00–22:00 until loaded). */
const classTimes = () => {
  const h = ruleObject("lms.class_suggestion_hours", { earliest: "07:00" as unknown, latest: "22:00" as unknown });
  const ok = (v: unknown) => (typeof v === "string" && /^\d{2}:(00|30)$/.test(v) ? toMin(v) : null);
  const a = ok(h.earliest) ?? 7 * 60, b = ok(h.latest) ?? 22 * 60;
  const [lo, hi] = a < b ? [a, b] : [7 * 60, 22 * 60];
  return Array.from({ length: Math.floor((hi - lo) / 30) + 1 }, (_, k) => hhmm(lo + k * 30));
};
let CLASS_TIMES = classTimes();
onRules(() => { CLASS_TIMES = classTimes(); });
/** A trainer with no availability set: Business Rules lms.class_setup_availability_fallback (as the daily timetable). */
const trainerFallback = (): AvailabilityRow[] => {
  const fb = ruleObject("lms.class_setup_availability_fallback", { days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as unknown, start: "09:00", end: "22:00" });
  return (Array.isArray(fb.days) ? fb.days : []).map((d) => weekdayIndex(String(d))).filter((d) => d >= 0).map((weekday) => ({ weekday, start: String(fb.start), end: String(fb.end) }));
};
/** New Prerequisite / Catch-up batch (owner, 2026-11-30): made on the fly, no master calendar: course, unit, dates, its classes each week, seats. */
function NewOnflyBatch({ type, initialCourse, group, assign, batchId, onCreated, onCancel }: { type: CohortType; initialCourse?: string; group?: CohortGroup; assign?: AssignTarget; batchId?: string; onCreated: (label: string) => void; onCancel: () => void }) {
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [units, setUnits] = useState<{ id: string; code: string; name: string }[]>([]);
  const [rooms, setRooms] = useState<{ id: string; name: string }[]>([]);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const today = new Date().toISOString().slice(0, 10);
  // In a cohort, a Prerequisite unit runs alongside the Regular batch: it starts on the cohort's start date unless changed.
  const first = group && type === "prerequisite" && group.start > today ? group.start : today;
  const [f, setF] = useState({ course: initialCourse ?? "", unit: "", start: first, end: first, capacity: "15", name: "" });
  const [week, setWeek] = useState<WeekRow[]>([{ weekday: 1, start: "09:00", end: "13:00", type: "theory", roomId: "", trainerId: "" }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const label = type === "prerequisite" ? "prerequisite" : "catch-up";
  const assignUnit = assign?.unitId;
  // PREREQ-BATCH-AUTO (owner, 2026-11-30): a prerequisite batch takes every prerequisite unit of the course back to back; only its start date
  // is chosen, its end date and name come from the units' weeks (prereq_batch_plan).
  const prereqMode = type === "prerequisite";
  const [prereqPlan, setPrereqPlan] = useState<{ units: { unitId: string; code: string; name: string; weeks: number; start: string; end: string }[]; end: string | null; name: string } | null>(null);
  useEffect(() => {
    if (!prereqMode || !f.course || !f.start) return;
    let live = true;
    void supabase.rpc("prereq_batch_plan", { p_course: f.course, p_start: f.start }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); return; }
      const p = data as NonNullable<typeof prereqPlan>; setPrereqPlan(p);
      setF((x) => ({ ...x, end: p.end ?? x.start, name: p.name }));
    });
    return () => { live = false; };
  }, [prereqMode, f.course, f.start]);
  useEffect(() => {
    rto<RtoCourse[]>("course_list").then((c) => { setCourses(c); setF((x) => ({ ...x, course: x.course || c[0]?.id || "" })); }).catch((e: Error) => setError(e.message));
    rtoFlow<LocationRooms[]>("locations_rooms").then((l) => setRooms(l.flatMap((x) => x.rooms.filter((r) => r.isActive).map((r) => ({ id: r.id, name: `${r.name} · ${x.name}` }))))).catch(() => undefined);
    rto<StaffOption[]>("staff_list").then(setStaff).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!f.course) return;
    let live = true;
    void Promise.all([
      supabase.from("cms_course_units").select("id, code, name").eq("course_id", f.course).is("archived_at", null).order("sort"),
      supabase.from("unit_prerequisite_links").select("prerequisite_unit_id"),
    ]).then(([{ data }, links]) => {
      if (!live) return;
      // A prerequisite batch is only for a prerequisite unit: one another unit needs first (owner, 2026-11-30).
      const prereq = new Set(((links.data ?? []) as { prerequisite_unit_id: string }[]).map((l) => l.prerequisite_unit_id));
      // A catch-up for one student's missed unit (CATCH-UP-ASSIGN): that unit only.
      const list = ((data ?? []) as { id: string; code: string; name: string }[]).filter((u) => (type !== "prerequisite" || prereq.has(u.id)) && (!assignUnit || u.id === assignUnit));
      setUnits(list); setF((x) => ({ ...x, unit: list.some((u) => u.id === x.unit) ? x.unit : list[0]?.id ?? "" }));
    });
    return () => { live = false; };
  }, [f.course, type, assignUnit]);
  const setRow = (i: number, patch: Partial<WeekRow>) => setWeek((w) => w.map((r, k) => (k === i ? { ...r, ...patch } : r)));

  // AVAILABILITY (owner, 2026-11-30): only free times, rooms and trainers are offered, from Bookings (room open hours, trainer
  // availability, other cohorts' weeks) and the classes already booked on these dates, the same sources as the daily timetable.
  const [roomHours, setRoomHours] = useState<Record<string, { avail: AvailabilityRow[]; uses: RoomUse[] }>>({});
  const [trainerHours, setTrainerHours] = useState<Record<string, { avail: AvailabilityRow[]; uses: RoomUse[] }>>({});
  const [busyWin, setBusyWin] = useState<{ trainers: Record<string, BusyWindow[]>; rooms: Record<string, BusyWindow[]> } | null>(null);
  const roomKey = rooms.map((r) => r.id).join(","), staffKey = staff.map((s) => s.id).join(",");
  useEffect(() => {
    for (const id of roomKey ? roomKey.split(",") : []) void roomAvailability(id)
      .then((r) => setRoomHours((m) => ({ ...m, [id]: { avail: r.availability, uses: r.bookings } }))).catch(() => setRoomHours((m) => ({ ...m, [id]: { avail: [], uses: [] } })));
  }, [roomKey]);
  useEffect(() => {
    for (const id of staffKey ? staffKey.split(",") : []) void trainerAvailability(id)
      .then((r) => setTrainerHours((m) => ({ ...m, [id]: { avail: r.availability, uses: r.bookings } }))).catch(() => setTrainerHours((m) => ({ ...m, [id]: { avail: [], uses: [] } })));
  }, [staffKey]);
  useEffect(() => {
    if (!f.start) return;
    let live = true;
    void supabase.rpc("rto_busy_windows_from", { p_start: f.start }).then(({ data }) => { if (live) setBusyWin((data as typeof busyWin) ?? { trainers: {}, rooms: {} }); });
    return () => { live = false; };
  }, [f.start]);
  const inRange = (u: RoomUse) => (!u.endDate || u.endDate >= f.start) && u.startDate <= f.end;
  const overlapsUse = (uses: RoomUse[], wd: number, s: number, e: number) => uses.some((u) => u.weekday === wd % 7 && toMin(u.startTime) < e && toMin(u.endTime) > s && inRange(u));
  const overlapsBusy = (list: BusyWindow[] | undefined, wd: number, s: number, e: number) => (list ?? []).some((b) => b.weekday === wd && toMin(b.start) < e && toMin(b.end) > s && b.day <= f.end);
  const covers = (rows: AvailabilityRow[], wd: number, s: number, e: number) => rows.some((r) => r.weekday === wd % 7 && toMin(r.start) <= s && toMin(r.end) >= e);
  const roomFree = (id: string, i: number, wd: number, s: number, e: number) => {
    if (week.some((o, k) => k !== i && o.roomId === id && o.weekday === wd && toMin(o.start) < e && toMin(o.end) > s)) return false;
    const h = roomHours[id];
    if (h && h.avail.length && !covers(h.avail, wd, s, e)) return false;
    if (h && overlapsUse(h.uses, wd, s, e)) return false;
    return !overlapsBusy(busyWin?.rooms[id], wd, s, e);
  };
  const trainerFree = (id: string, i: number, wd: number, s: number, e: number) => {
    if (week.some((o, k) => k !== i && o.trainerId === id && o.weekday === wd && toMin(o.start) < e && toMin(o.end) > s)) return false;
    const h = trainerHours[id];
    if (h && !covers(h.avail.length ? h.avail : trainerFallback(), wd, s, e)) return false;
    if (h && overlapsUse(h.uses, wd, s, e)) return false;
    return !overlapsBusy(busyWin?.trainers[id], wd, s, e);
  };
  /** Can row i run from s to e: not over another class of its day, and its room / trainer (or, when none is picked, at least one) free then. */
  const slotFree = (w: WeekRow, i: number, s: number, e: number) =>
    !week.some((o, k) => k !== i && o.weekday === w.weekday && toMin(o.start) < e && toMin(o.end) > s)
    && (w.roomId ? roomFree(w.roomId, i, w.weekday, s, e) : !rooms.length || rooms.some((r) => roomFree(r.id, i, w.weekday, s, e)))
    && (w.trainerId ? trainerFree(w.trainerId, i, w.weekday, s, e) : !staff.length || staff.some((t) => trainerFree(t.id, i, w.weekday, s, e)));
  const startTimes = (w: WeekRow, i: number) => CLASS_TIMES.slice(0, -1).filter((t) => slotFree(w, i, toMin(t), toMin(t) + 30));
  const endTimes = (w: WeekRow, i: number) => {
    const out: string[] = [];
    if (!w.start) return out;
    for (const t of CLASS_TIMES) { if (t <= w.start) continue; if (!slotFree(w, i, toMin(w.start), toMin(t))) break; out.push(t); }
    return out;
  };

  const create = async () => {
    setBusy(true); setError("");
    const p_week = week.map((w) => ({ weekday: w.weekday, start: w.start, end: w.end, type: w.type, roomId: w.roomId || null, trainerId: w.trainerId || null }));
    if (prereqMode) {
      const { data, error: e } = await supabase.rpc("prereq_batch_create", { p_course: f.course, p_start: f.start, p_week,
        p_capacity: group ? null : f.capacity ? Number(f.capacity) : null, p_group: group?.id ?? null });
      setBusy(false);
      if (e) { setError(e.message); return; }
      const r = data as { name: string; units: number; classes: number };
      onCreated(`${r.name}: ${r.units} prerequisite unit${r.units === 1 ? "" : "s"} with ${r.classes} class${r.classes === 1 ? "" : "es"}.`);
      return;
    }
    if (group && assign) {
      const { data, error: e } = await supabase.rpc("catch_up_assign", { p_group: group.id, p_enrolment: assign.enrolmentId, p_unit: assign.unitId, p_start: f.start, p_end: f.end, p_week });
      setBusy(false);
      if (e) { setError(e.message); return; }
      const r = data as { unit: string; start: string; end: string };
      onCreated(`${assign.student} placed in the catch-up class for ${r.unit} (${fmt(r.start)} – ${fmt(r.end)}).`);
      return;
    }
    if (group) {
      // CATCH-UP-MANY: a unit goes into the Catch-up batch it was added from
      const { data, error: e } = type === "catch_up" && batchId
        ? await supabase.rpc("catch_up_batch_unit_add", { p_batch: batchId, p_unit: f.unit, p_start: f.start, p_end: f.end, p_week })
        : await supabase.rpc("cohort_group_unit_add", { p_group: group.id, p_type: type, p_unit: f.unit, p_start: f.start, p_end: f.end, p_week });
      setBusy(false);
      if (e) { setError(e.message); return; }
      const r = data as { unit: string; classes: number };
      onCreated(`${r.unit} added to the Catch-up batch of ${group.name} with ${r.classes} class${r.classes === 1 ? "" : "es"}.`);
      return;
    }
    const { data, error: e } = await supabase.rpc("batch_onfly_create", { p_course: f.course, p_type: type, p_unit: f.unit, p_start: f.start, p_end: f.end,
      p_week, p_capacity: f.capacity ? Number(f.capacity) : null, p_name: f.name || null });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as { name: string; classes: number };
    onCreated(`${r.name} created with ${r.classes} class${r.classes === 1 ? "" : "es"}.`);
  };
  const cell = "rounded-md border border-background-300 bg-background-50 px-2 py-1.5 text-sm";
  // Date and class checks (owner, 2026-11-30), shown before anything is sent.
  const maxEnd = f.start ? new Date(Date.parse(f.start + "T00:00:00Z") + 366 * 86400000).toISOString().slice(0, 10) : "";
  const problems: string[] = [];
  if (!f.start || !f.end) problems.push("Pick the start and end dates.");
  else {
    if (f.start < today) problems.push("The start date can't be in the past.");
    if (f.end < f.start) problems.push("The end date must be on or after the start date.");
    if (f.end > maxEnd && !prereqMode) problems.push("A batch runs for a year at most.");
  }
  if (prereqMode && prereqPlan && !prereqPlan.units.length) problems.push("This course has no prerequisite units, so it has no prerequisite batch.");
  const seats = Number(f.capacity);
  if (f.capacity && (!Number.isInteger(seats) || seats < 1 || seats > 1000)) problems.push("Seats must be a whole number from 1 to 1000.");
  week.forEach((w, i) => { if (!w.start || !w.end || w.end <= w.start) problems.push(`Class ${i + 1} (${DAYS[w.weekday - 1]}): the end time must be after the start time.`); });
  week.forEach((w, i) => week.forEach((o, k) => { if (k > i && o.weekday === w.weekday && o.start < w.end && w.start < o.end) problems.push(`Classes ${i + 1} and ${k + 1} overlap on ${DAYS[w.weekday - 1]}.`); }));
  week.forEach((w, i) => {
    if (!w.start || !w.end || w.end <= w.start) return;
    const s = toMin(w.start), e = toMin(w.end), day = DAYS[w.weekday - 1];
    if (w.roomId && !roomFree(w.roomId, i, w.weekday, s, e)) problems.push(`Class ${i + 1} (${day} ${w.start}–${w.end}): the room is not free then (Bookings).`);
    if (w.trainerId && !trainerFree(w.trainerId, i, w.weekday, s, e)) problems.push(`Class ${i + 1} (${day} ${w.start}–${w.end}): the trainer is not available then (Bookings).`);
    if (!w.roomId) problems.push(`Class ${i + 1} (${day}): pick a room.`);
    if (!w.trainerId) problems.push(`Class ${i + 1} (${day}): pick a trainer.`);
  });
  return (
    <section aria-label={`New ${label} batch`} className="space-y-4">
      <p className="text-sm text-foreground-600">{prereqMode ? `Every prerequisite unit of the course, back to back from the start date${group ? ` (the cohort starts ${fmt(group.start)})` : ""}. The end date and name are worked out from the units' weeks.` : group ? `The unit gets its own dates and class times inside ${group.name}'s Catch-up batch.` : "Made on the fly for one unit: its own dates and class times. It does not follow the master calendar."}</p>
      <div className="grid gap-3 md:grid-cols-4">
        {/* The course comes from where the dialog was opened (owner, 2026-11-30); the picker is only a fallback. */}
        {initialCourse ? <p className="text-sm font-medium text-foreground-700 md:col-span-2">Course<span className="mt-1 block rounded-lg border border-background-200 bg-background-100 px-3 py-2 font-normal">{(() => { const c = courses.find((x) => x.id === f.course); return c ? `${c.code} · ${c.name}` : "…"; })()}</span></p>
          : <label className="text-sm font-medium text-foreground-700 md:col-span-2">Course<SearchableSelect className={`${input} mt-1`} value={f.course} onChange={(e) => setF({ ...f, course: e.target.value })}>
          {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</SearchableSelect></label>}
        {prereqMode ? <div className="text-sm font-medium text-foreground-700 md:col-span-2">Units <span className="font-normal text-foreground-500">(all prerequisite units)</span>
          <ul className="mt-1 space-y-0.5 rounded-lg border border-background-200 bg-background-100 px-3 py-2 font-normal">
            {prereqPlan === null ? <li className="text-foreground-500">Loading…</li> : prereqPlan.units.length ? prereqPlan.units.map((u) => <li key={u.unitId}><b>{u.code}</b> {u.name} <span className="text-xs text-foreground-500">· {u.weeks} wk · {fmt(u.start)} – {fmt(u.end)}</span></li>)
              : <li className="text-amber-800">This course has no prerequisite units. Set prerequisites on its units first (Setup › Units).</li>}
          </ul></div> : <label className="text-sm font-medium text-foreground-700 md:col-span-2">Unit<SearchableSelect className={`${input} mt-1`} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>
          {units.map((u) => <option key={u.id} value={u.id}>{u.code} · {u.name}</option>)}</SearchableSelect></label>}
        <label className="text-sm font-medium text-foreground-700">Starts<input type="date" min={today} className={`${input} mt-1`} value={f.start} onChange={(e) => setF({ ...f, start: e.target.value, end: f.end < e.target.value ? e.target.value : f.end })} /></label>
        {prereqMode ? <p className="text-sm font-medium text-foreground-700">Ends<span className="mt-1 block rounded-lg border border-background-200 bg-background-100 px-3 py-2 font-normal">{prereqPlan?.end ? fmt(prereqPlan.end) : "—"}</span><span className="mt-1 block text-xs font-normal text-foreground-500">Worked out from the units</span></p>
          : <label className="text-sm font-medium text-foreground-700">Ends<input type="date" min={f.start} max={maxEnd} className={`${input} mt-1`} value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></label>}
        {!group ? <><label className="text-sm font-medium text-foreground-700">Seats<input type="number" min={1} className={`${input} mt-1`} value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></label>
        {prereqMode ? <p className="text-sm font-medium text-foreground-700">Name<span className="mt-1 block rounded-lg border border-background-200 bg-background-100 px-3 py-2 font-normal">{f.name || "—"}</span></p>
          : <label className="text-sm font-medium text-foreground-700">Name<input className={`${input} mt-1`} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Unit, kind and start date" /></label>}</> : null}
      </div>
      <div className="overflow-x-auto rounded-lg border border-background-200 bg-background-50">
        <table className="w-full min-w-[760px] text-left text-sm"><thead className="text-xs uppercase text-foreground-500"><tr>
          <th className="px-2 py-1.5">Day</th><th className="px-2 py-1.5">Kind</th><th className="px-2 py-1.5">Start</th><th className="px-2 py-1.5">End</th><th className="px-2 py-1.5">Room</th><th className="px-2 py-1.5">Trainer</th><th /></tr></thead>
          <tbody>{week.map((w, i) => <tr key={i} className="border-t border-background-100">
            <td className="px-2 py-1"><select aria-label="Day" className={cell} value={w.weekday} onChange={(e) => setRow(i, { weekday: Number(e.target.value) })}>{DAYS.map((d, k) => <option key={d} value={k + 1}>{d}</option>)}</select></td>
            <td className="px-2 py-1"><select aria-label="Kind" className={cell} value={w.type} onChange={(e) => setRow(i, { type: e.target.value as WeekRow["type"] })}><option value="theory">Theory</option><option value="practical">Practical</option><option value="assessment">Assessment</option></select></td>
            {(() => {
              // Only free times, rooms and trainers are listed; a picked one that is no longer free stays, marked, so it can be changed.
              const starts = startTimes(w, i), ends = endTimes(w, i);
              const s = w.start ? toMin(w.start) : -1, e = w.end ? toMin(w.end) : -1, timed = s >= 0 && e > s;
              const freeRooms = rooms.filter((r) => !timed || roomFree(r.id, i, w.weekday, s, e));
              const freeStaff = staff.filter((t) => !timed || trainerFree(t.id, i, w.weekday, s, e));
              const keep = <T extends { id: string },>(list: T[], all: T[], id: string) => (id && !list.some((x) => x.id === id) ? [...list, ...all.filter((x) => x.id === id)] : list);
              return <>
                <td className="px-2 py-1"><select aria-label="Start time" className={cell} value={w.start} onChange={(ev) => { const v = ev.target.value; setRow(i, { start: v, end: w.end > v ? w.end : "" }); }}>
                  <option value="">—</option>{(w.start && !starts.includes(w.start) ? [w.start, ...starts] : starts).map((t) => <option key={t} value={t}>{t}{starts.includes(t) ? "" : " (not free)"}</option>)}</select></td>
                <td className="px-2 py-1"><select aria-label="End time" className={cell} value={w.end} disabled={!w.start} onChange={(ev) => setRow(i, { end: ev.target.value })}>
                  <option value="">—</option>{(w.end && !ends.includes(w.end) ? [w.end, ...ends] : ends).map((t) => <option key={t} value={t}>{t}{ends.includes(t) ? "" : " (not free)"}</option>)}</select></td>
                <td className="px-2 py-1"><select aria-label="Room" className={cell} value={w.roomId} onChange={(ev) => setRow(i, { roomId: ev.target.value })}><option value="">{freeRooms.length ? "Pick a room" : "No room free then"}</option>
                  {keep(freeRooms, rooms, w.roomId).map((r) => <option key={r.id} value={r.id}>{r.name}{freeRooms.some((x) => x.id === r.id) ? "" : " (not free)"}</option>)}</select></td>
                <td className="px-2 py-1"><select aria-label="Trainer" className={cell} value={w.trainerId} onChange={(ev) => setRow(i, { trainerId: ev.target.value })}><option value="">{freeStaff.length ? "Pick a trainer" : "No trainer free then"}</option>
                  {keep(freeStaff, staff, w.trainerId).map((t) => <option key={t.id} value={t.id}>{t.name}{freeStaff.some((x) => x.id === t.id) ? "" : " (not available)"}</option>)}</select></td>
              </>;
            })()}
            <td className="px-2 py-1 text-right">{week.length > 1 ? <button type="button" aria-label="Remove this class" className="text-red-700 hover:underline" onClick={() => setWeek((x) => x.filter((_, k) => k !== i))}>✕</button> : null}</td>
          </tr>)}</tbody></table>
        <button type="button" className="m-2 text-sm font-semibold text-primary-700 hover:underline" onClick={() => setWeek((x) => [...x, { ...x[x.length - 1], weekday: Math.min(7, x[x.length - 1].weekday + 1) }])}>+ Add a class</button>
      </div>
      {problems.length ? <ul className="list-disc rounded-lg bg-amber-50 p-3 pl-7 text-sm text-amber-900">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      <div className="flex justify-end gap-2 border-t border-background-200 pt-3"><button className={btn} onClick={onCancel}>Cancel</button>
        <button disabled={busy || !f.course || (prereqMode ? !prereqPlan?.units.length : !f.unit) || problems.length > 0} className={`${btnPrimary} px-4 py-2`} onClick={() => void create()}>{busy ? "Saving…" : assign ? `Add the class and assign ${assign.student}` : prereqMode ? (group ? "Add the prerequisite units" : "Create prerequisite batch") : group ? "Add unit" : `Create ${label} batch`}</button></div>
    </section>
  );
}

function NewCohort({ initialCourse, onCreated, onCancel }: { initialCourse?: string; onCreated: (id: string, label: string) => void; onCancel: () => void }) {
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  // COHORT-WEEK (owner, 2026-11-30): the classes come from the week booked under Setup › Weekly class times, not a class time picked here.
  const [week, setWeek] = useState<{ weekday: number; start: string; end: string; type: string; room: string | null; trainer: string | null }[] | null>(null);
  const [f, setF] = useState({ course: initialCourse ?? "", calendar: "voe" as "coe" | "voe", start: new Date().toISOString().slice(0, 10), slot: "", name: "", capacity: "20", reason: "" });
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // COHORT-DIALOG (owner, 2026-11-30): the name is made from course, calendar and start date and follows them until the admin edits it.
  const [nameEdited, setNameEdited] = useState(false);
  // READY-ONLY (owner, 2026-11-30): only courses whose master calendar is saved and whose week is booked (Weekly class times), per CoE / VoE.
  const [ready, setReady] = useState<Record<string, { coe: boolean; voe: boolean }> | null>(null);
  useEffect(() => {
    rto<RtoCourse[]>("course_list").then(async (c) => {
      setCourses(c);
      const has = (r: { data: unknown }) => !!(r.data as { saved?: boolean } | null)?.saved;
      const booked = (r: { data: unknown }) => ((r.data as { times?: unknown[] } | null)?.times?.length ?? 0) > 0;
      const out: Record<string, { coe: boolean; voe: boolean }> = {};
      await Promise.all(c.map(async (x) => {
        const [mc, mv, wc, wv] = await Promise.all([
          supabase.rpc("rto_master_timetable", { p_action: "get", p_data: { courseId: x.id } }),
          supabase.rpc("rto_voe_calendar", { p_action: "get", p_data: { courseId: x.id } }),
          supabase.rpc("cohort_week", { p_course: x.id, p_calendar: "coe" }),
          supabase.rpc("cohort_week", { p_course: x.id, p_calendar: "voe" }),
        ]);
        out[x.id] = { coe: has(mc) && booked(wc), voe: has(mv) && booked(wv) };
      }));
      setReady(out);
      const first = (id: string) => out[id] && (out[id].coe || out[id].voe);
      // COHORT-DIALOG (owner, 2026-11-30): opened from a course's "+ Cohort / Intake", the course stays the one it was opened for.
      setF((x) => {
        const course = initialCourse ? initialCourse : first(x.course) ? x.course : c.find((y) => first(y.id))?.id ?? "";
        const r = out[course];
        const calendar = r && !r[x.calendar] ? (r.coe ? "coe" : "voe") : x.calendar;
        return { ...x, course, calendar };
      });
    }).catch((e: Error) => setError(e.message));
  }, [initialCourse]);
  const readyCourses = courses.filter((c) => ready?.[c.id] && (ready[c.id].coe || ready[c.id].voe));
  useEffect(() => {
    if (!f.course) return;
    let live = true;
    setWeek(null);
    void supabase.rpc("cohort_week", { p_course: f.course, p_calendar: f.calendar }).then(({ data }) => { if (live) setWeek(((data as { times?: typeof week } | null)?.times ?? []) as NonNullable<typeof week>); });
    return () => { live = false; };
  }, [f.course, f.calendar]);
  useEffect(() => { setPlan(null); }, [f.course, f.calendar, f.start]);
  // The master calendar's span (first unit start, last unit start and end), so the start date is checked against it.
  const [span, setSpan] = useState<{ first: string; lastStart: string; end: string } | null>(null);
  // COHORT CONTAINERS: the cohort's start date is one of the master calendar's unit starts, so the Regular batch starts that same day.
  const [starts, setStarts] = useState<string[] | null>(null);
  useEffect(() => {
    if (!f.course) return;
    let live = true;
    setSpan(null); setStarts(null);
    void supabase.from(f.calendar === "coe" ? "course_coe_units" : "course_voe_units").select("start_date, end_date").eq("course_id", f.course).then(({ data }) => {
      if (!live) return;
      const rows = (data ?? []) as { start_date: string; end_date: string }[];
      const from = new Date().toISOString().slice(0, 10);
      const ahead = [...new Set(rows.map((r) => r.start_date).filter((d) => d >= from))].sort();
      setStarts(ahead);
      setF((x) => ({ ...x, start: ahead.includes(x.start) ? x.start : ahead[0] ?? "" }));
      if (!rows.length) { setSpan(null); return; }
      const starts = rows.map((r) => r.start_date).sort();
      setSpan({ first: starts[0], lastStart: starts[starts.length - 1], end: rows.map((r) => r.end_date).sort().at(-1) ?? "" });
    });
    return () => { live = false; };
  }, [f.course, f.calendar]);
  const today = new Date().toISOString().slice(0, 10);
  const dateProblem = !f.start ? "Pick the date the cohort starts on or after."
    : f.start < today ? "The start date can't be in the past."
    : span && f.start > span.lastStart ? `The ${f.calendar.toUpperCase()} master calendar has no unit starting after ${fmt(span.lastStart)}. Pick a date on or before it, or plan more cycles.`
    : "";
  const course = courses.find((c) => c.id === f.course);
  const autoName = course && f.start
    ? `${course.code} ${f.calendar.toUpperCase()} ${new Date(f.start + "T00:00:00Z").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}` : "";
  useEffect(() => { if (!nameEdited) setF((x) => (x.name === autoName ? x : { ...x, name: autoName })); }, [autoName, nameEdited]);
  const preview = async () => {
    setBusy(true); setError("");
    const { data, error: e } = await supabase.rpc("cohort_plan", { p_course: f.course, p_calendar: f.calendar, p_start: f.start, p_slot: null });
    setBusy(false);
    if (e) { setError(e.message); return; }
    setPlan(data as Plan);
  };
  const create = async () => {
    setBusy(true); setError("");
    const { data, error: e } = await supabase.rpc("cohort_group_create", { p_course: f.course, p_calendar: f.calendar, p_start: f.start, p_name: f.name,
      p_capacity: f.capacity ? Number(f.capacity) : null, p_override_reason: f.reason || null });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as { regularId: string; units: number };
    onCreated(r.regularId, `Cohort ${f.name} created from ${fmt(f.start)}: Regular batch with ${r.units} units${week?.length ? " and its classes from the weekly class times" : ""}, empty Prerequisite and Catch-up batches.`);
  };
  const clashes = plan?.roomClashes.length ?? 0;
  return (
    <section aria-label="New cohort" className="space-y-4">
      <p className="text-sm text-foreground-600">A cohort holds three batches. Its <b>Regular</b> batch starts on the cohort's start date and follows the CoE or VoE master calendar unit by unit, with its classes from the week booked in Weekly class times. Its <b>Prerequisite</b> and <b>Catch-up</b> batches start empty; add units to them from the cohort.</p>
      {ready === null ? <p className="text-sm text-foreground-500">Checking which courses are ready…</p> : !readyCourses.length ? <div className="rounded-lg border border-background-200 bg-background-50 p-4 text-sm text-foreground-700">
        <p className="font-semibold text-foreground-900">No course is ready for a regular cohort yet</p>
        <p className="mt-1">A course is ready once its CoE or VoE master calendar is saved and that week is booked in Weekly class times.</p>
        <p className="mt-3 flex flex-wrap gap-2"><Link className={btn} to="/admin/lms/master-calendar">Master calendars</Link><Link className={btn} to="/admin/lms/setup-slots">Weekly class times</Link><button className={btn} onClick={onCancel}>Close</button></p>
      </div> : null}
      {ready && readyCourses.length ? <>
      <div className="grid gap-3 md:grid-cols-4">
        {!initialCourse ? <label className="text-sm font-medium text-foreground-700 md:col-span-2">Course<SearchableSelect className={`${input} mt-1`} value={f.course} onChange={(e) => setF({ ...f, course: e.target.value })}>
          {readyCourses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</SearchableSelect></label> : null}
        <fieldset className="text-sm font-medium text-foreground-700"><legend>Master calendar</legend><div className="mt-1 flex gap-1">
          {(["voe", "coe"] as const).map((c) => <button key={c} type="button" aria-pressed={f.calendar === c} onClick={() => setF({ ...f, calendar: c })}
            disabled={!ready?.[f.course]?.[c]} title={ready?.[f.course]?.[c] ? undefined : `The ${c.toUpperCase()} master calendar or its weekly class times are not finished for this course`}
            className={`flex-1 rounded-md border px-3 py-2 font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${f.calendar === c ? "border-primary-500 bg-primary-500 text-background-50" : "border-background-300 bg-background-50"}`}>{c.toUpperCase()}</button>)}</div></fieldset>
        <label className="text-sm font-medium text-foreground-700">Start date<select id="cohort-start" aria-invalid={!!dateProblem} disabled={!starts?.length}
          className={`${input} mt-1 ${dateProblem ? "border-red-400" : ""}`} value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })}>
          {starts === null ? <option value="">Loading…</option> : !starts.length ? <option value="">No unit starts ahead</option> : starts.map((d) => <option key={d} value={d}>{fmt(d)}</option>)}</select>
          {dateProblem ? <span className="mt-1 block text-xs font-normal text-red-700">{dateProblem}</span>
            : span ? <span className="mt-1 block text-xs font-normal text-foreground-500">Master calendar: {fmt(span.first)} – {fmt(span.end)}</span> : null}</label>
        <div className="text-sm font-medium text-foreground-700 md:col-span-2">Weekly class times <span className="font-normal text-foreground-500">(from Setup › Weekly class times)</span>
          <div className="mt-1 rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm font-normal">
            {week === null ? <span className="text-foreground-500">Loading…</span>
              : week.length ? <ul className="space-y-0.5">{week.map((w, i) => <li key={i}><b>{DAYS[w.weekday - 1]}</b> {w.start.slice(0, 5)}–{w.end.slice(0, 5)} · <span className="capitalize">{w.type}</span>{w.room ? ` · ${w.room}` : ""}{w.trainer ? ` · ${w.trainer}` : ""}</li>)}</ul>
              : <span className="text-amber-800">No week booked for {course?.code ?? "this course"} {f.calendar.toUpperCase()} yet. <Link className="font-semibold text-primary-700 underline" to={`/admin/lms/setup-slots?course=${encodeURIComponent(f.course)}&load=${f.calendar}`}>Book it in Weekly class times</Link>; until then the cohort gets no classes.</span>}
          </div></div>
        <label className="text-sm font-medium text-foreground-700">Name<input id="cohort-name" className={`${input} mt-1`} value={f.name} onChange={(e) => { setNameEdited(true); setF({ ...f, name: e.target.value }); }} placeholder={autoName || "Cohort name"} />
          {nameEdited && f.name !== autoName ? <button type="button" className="mt-1 block text-xs font-semibold text-primary-700 hover:underline" onClick={() => setNameEdited(false)}>Use the automatic name</button>
            : <span className="mt-1 block text-xs font-normal text-foreground-500">Made automatically; you can edit it.</span>}</label>
        <label className="text-sm font-medium text-foreground-700">Seats<input id="cohort-seats" type="number" min={1} className={`${input} mt-1`} value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></label>
      </div>
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      <div className="flex justify-end gap-2"><button className={btn} onClick={onCancel}>Cancel</button><button disabled={busy || !f.course || !!dateProblem} className={plan ? btn : `${btnPrimary} px-4 py-2`} onClick={() => void preview()}>{plan ? "Preview again" : "Preview"}</button></div>
      {plan ? <div className="space-y-3 rounded-lg border border-background-200 bg-background-50 p-3">
        <p className="text-sm"><b>{plan.units.length} units</b> from the {f.calendar.toUpperCase()} master calendar · {fmt(plan.start)} – {fmt(plan.end)}</p>
        {plan.missingUnits.length ? <p className="rounded bg-amber-50 p-2 text-sm text-amber-900">No {f.calendar.toUpperCase()} master start after this date for: {plan.missingUnits.map((u) => u.code).join(", ")}.</p> : null}
        {plan.warnings.length ? <ul className="list-disc rounded bg-amber-50 p-2 pl-6 text-sm text-amber-900">{plan.warnings.map((w) => <li key={w}>{w}</li>)}</ul> : null}
        <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm"><thead className="text-xs uppercase text-foreground-500"><tr><th className="py-1 pr-2">#</th><th className="py-1 pr-2">Unit</th><th className="py-1 pr-2">Dates</th><th className="py-1 pr-2">Class days</th><th className="py-1">Notes</th></tr></thead>
          <tbody>{plan.units.map((u, i) => <tr key={u.unitId} className="border-t border-background-200"><td className="py-1.5 pr-2 tabular-nums">{i + 1}</td><td className="py-1.5 pr-2"><b>{u.code}</b> <span className="text-foreground-500">{u.name}</span></td>
            <td className="py-1.5 pr-2 whitespace-nowrap">{fmt(u.start)} – {fmt(u.end)}</td><td className="py-1.5 pr-2">{u.classDays ?? "—"}</td>
            <td className="py-1.5 text-xs text-foreground-600">{u.prerequisites.length ? `Needs ${u.prerequisites.join(", ")}. ` : ""}{u.holidays.length ? `Holiday: ${u.holidays.map((h) => h.label).join(", ")}.` : ""}</td></tr>)}</tbody></table></div>
        {clashes ? <div className="space-y-2 rounded bg-red-50 p-2 text-sm text-red-800"><p>The room is already booked on {clashes} class day(s), for example {fmt(plan.roomClashes[0].date)}. Change the week under Weekly class times, or give a reason to go ahead (recorded in the audit log).</p>
          <input aria-label="Reason to go ahead despite the room clash" className={input} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Reason" /></div> : null}
        <div className="flex justify-end"><button disabled={busy || !!dateProblem || !plan.units.length || !f.name.trim() || (clashes > 0 && !f.reason.trim())} className={`${btnPrimary} px-4 py-2`} onClick={() => void create()}>{busy ? "Creating…" : "Create cohort"}</button></div>
      </div> : null}
      </> : null}
    </section>
  );
}

function CohortDetail({ cohort, canManage, inIntake = false, onChanged }: { cohort: Cohort; canManage: boolean; inIntake?: boolean; onChanged: () => Promise<void> }) {
  // REGULAR-MASTER-ONLY (owner, 2026-12-01): an intake's Regular batch follows the master calendar only; changes go to a Catch-up batch
  const masterOnly = inIntake && cohort.type === "regular";
  const [tab, setTab] = useState<"units" | "students" | "exceptions">("units");
  const [ex, setEx] = useState<Exceptions | null>(null);
  const [move, setMove] = useState<{ start: string; reason: string; clash: boolean } | null>(null);
  const [d, setD] = useState<Detail | null>(null);
  const [add, setAdd] = useState<{ enrolment: string; role: "home" | "add_on" | "guest"; unit: string; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    const [{ data, error: e }, x] = await Promise.all([supabase.rpc("cohort_detail", { p_cohort: cohort.id }), supabase.rpc("cohort_exceptions", { p_cohort: cohort.id })]);
    if (e) { setError(e.message); return; }
    setD(data as Detail);
    setEx(x.error ? null : x.data as Exceptions);
  }, [cohort.id]);
  useEffect(() => { setD(null); setAdd(null); setNotice(""); setError(""); void load(); }, [load]);
  const run = async (label: string | ((data: unknown) => string), fn: () => PromiseLike<{ data?: unknown; error: { message: string } | null }>) => {
    setBusy(true); setError(""); setNotice("");
    const r = await fn(); setBusy(false);
    if (r.error) { setError(r.error.message); return false; }
    setNotice(typeof label === "function" ? label(r.data) : label); await load(); await onChanged(); return true;
  };
  // MID-JOINER (owner, 2026-12-01): where a student joining an intake was placed
  const joinedText = (data: unknown) => {
    const r = (data ?? {}) as { places?: number; prerequisite?: number; regular?: number; nextCycle?: number; waiting?: number };
    if (r.regular === undefined) return `Student added to the cohort (${r.places ?? 0} unit place${r.places === 1 ? "" : "s"}).`;
    return `Student added: ${r.prerequisite ?? 0} prerequisite unit(s) first, then ${r.regular} in the Regular batch, ${r.nextCycle ?? 0} in the next cycle`
      + `${r.waiting ? `; ${r.waiting} unit(s) wait for a later intake (see the student's calendar)` : ""}.`;
  };
  const noTrainer = d?.units.filter((u) => !u.trainer && !u.done).length ?? 0;
  return (
    <section aria-label={`Cohort ${cohort.name}`} className="space-y-4">
      <div>
        <p className="text-sm text-foreground-600">{cohort.courseCode} · {TYPES.find((t) => t.id === cohort.type)?.label} · {cohort.calendar ? `${cohort.calendar.toUpperCase()} master calendar` : "no master calendar"}</p></div>
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="rounded-lg bg-background-100 p-3"><p className="flex items-center justify-between text-xs text-foreground-500">Dates
          {masterOnly ? <span className="text-xs text-foreground-500">Follows the master calendar: it can't be changed by hand; use a Catch-up batch for a different plan.</span> : null}
          {canManage && cohort.type === "regular" && !masterOnly && !cohort.members && !move ? <button type="button" className="font-semibold text-primary-700 hover:underline" onClick={() => setMove({ start: cohort.start?.slice(0, 10) ?? "", reason: "", clash: false })}>Change start</button> : null}</p>
          <p className="text-sm font-semibold">{fmt(cohort.start)} – {fmt(cohort.end)}</p></div>
        <div className="rounded-lg bg-background-100 p-3"><p className="text-xs text-foreground-500">Classes</p><p className="text-sm font-semibold">{cohort.slot ? slotText(cohort.slot) : cohort.classes ? `${cohort.classes} booked` : "None yet"}</p></div>
        <div className="rounded-lg bg-background-100 p-3"><p className="text-xs text-foreground-500">Students</p><p className="text-sm font-semibold">{cohort.members}{cohort.capacity ? ` of ${cohort.capacity} seats` : ""}</p></div>
      </div>
      {/* COHORT-START (owner, 2026-11-30): a regular cohort nobody is in can move to another start; it is planned again from the
          master calendar and the weekly class times (cohort_change_start). */}
      {move ? <div className="space-y-2 rounded-lg border border-primary-200 bg-primary-50 p-3">
        <p className="text-sm font-semibold text-foreground-900">Change the start date</p>
        <p className="text-xs text-foreground-600">The cohort is planned again from the {cohort.calendar?.toUpperCase() ?? ""} master calendar and its weekly class times, from the first unit start on or after this date. Its current classes are replaced.</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium text-foreground-700">Starts on or after<input type="date" min={new Date().toISOString().slice(0, 10)} className={`${input} mt-1`} value={move.start} onChange={(e) => setMove({ ...move, start: e.target.value })} /></label>
          {move.clash ? <label className="min-w-64 flex-1 text-xs font-medium text-foreground-700">Reason to go ahead despite the room clash<input className={`${input} mt-1`} value={move.reason} onChange={(e) => setMove({ ...move, reason: e.target.value })} /></label> : null}
          <button className={btn} disabled={busy} onClick={() => setMove(null)}>Cancel</button>
          <button className={btnPrimary} disabled={busy || !move.start || move.start < new Date().toISOString().slice(0, 10) || (move.clash && !move.reason.trim())}
            onClick={() => void (async () => {
              setBusy(true); setError(""); setNotice("");
              const { error: e } = await supabase.rpc("cohort_change_start", { p_cohort: cohort.id, p_start: move.start, p_reason: move.reason.trim() || null });
              setBusy(false);
              if (e) { setError(e.message); if (/room is already booked on \d+ class day/i.test(e.message)) setMove({ ...move, clash: true }); return; }
              setMove(null); await onChanged();
            })()}>{busy ? "Moving…" : "Move the cohort"}</button>
        </div>
      </div> : null}
      {noTrainer ? <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">{noTrainer} unit{noTrainer === 1 ? " has" : "s have"} no trainer yet. Set one on Unit batches (Edit batch).</p> : null}
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{notice}</p> : null}
      {/* Students needing attention (phase 5): paused, on catch-up or with a scheduling problem; the return starts from their enrolment. */}
      {ex?.attention.length ? <div className="rounded-lg border border-amber-300 bg-amber-50 p-3" aria-label="Students needing attention">
        <p className="text-sm font-semibold text-amber-900">Students needing attention ({ex.attention.length})</p>
        <ul className="mt-1 space-y-1 text-sm">{ex.attention.map((a) => <li key={a.enrolmentId} className="flex flex-wrap items-center gap-2">
          <b>{a.student}</b><span className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-amber-900">{a.tag}</span>
          {a.expectedReturn ? <span className="text-xs text-foreground-600">expected back {fmt(a.expectedReturn)}</span> : null}
          {a.problems ? <span className="text-xs text-red-700">{a.problems} scheduling problem{a.problems === 1 ? "" : "s"}</span> : null}
          <Link className="ml-auto text-xs font-semibold text-primary-700 hover:underline" to={`/admin/lms/enrolments?enrolment=${a.enrolmentId}`}>{a.canReturn ? "Start return" : "Open enrolment"}</Link>
        </li>)}</ul>
      </div> : null}
      <div className="flex gap-2" role="tablist" aria-label="Cohort tabs">
        {([["units", "Units plan"], ["students", `Students (${d?.students.length ?? 0})`], ["exceptions", `Exceptions (${ex ? ex.exempt.length + ex.ourAddOns.length + ex.guests.length : 0})`]] as const).map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
          className={`rounded-md px-3 py-1.5 text-sm font-semibold ${tab === id ? "bg-primary-500 text-background-50" : "bg-background-100 text-foreground-700"}`}>{label}</button>)}
      </div>
      {!d ? <p className="text-sm text-foreground-500">Loading…</p> : tab === "exceptions" ? <div className="space-y-4 text-sm">
        {([["Exempt from a unit (CT / RPL)", ex?.exempt.map((x) => ({ k: x.enrolmentId + x.unit, a: x.student, b: `${x.unit} ${x.unitName ?? ""}`, c: x.outcome ? `Outcome ${x.outcome}` : "" })) ?? []],
          ["Our students in add-on batches", ex?.ourAddOns.map((x) => ({ k: x.enrolmentId + x.batchId, a: x.student, b: `${x.unit ?? ""} · ${x.cohort}${x.cohortType ? ` (${x.cohortType.replace("_", "-")})` : ""}`, c: `${fmt(x.start)} – ${fmt(x.end)}${x.slot ? ` · ${x.slot}` : ""} · ${x.progress.replace(/_/g, " ")}` })) ?? []],
          ["Guests joining one unit here", ex?.guests.map((x) => ({ k: x.enrolmentId + (x.unit ?? ""), a: x.student, b: `${x.unit ?? ""} · ${x.role === "guest" ? "guest" : "add-on"}`, c: `home cohort ${x.homeCohort ?? "none"}${x.reason ? ` · ${x.reason}` : ""}` })) ?? []],
        ] as const).map(([title, list]) => <section key={title}>
          <h4 className="mb-1 font-semibold text-foreground-900">{title} <span className="font-normal text-foreground-500">({list.length})</span></h4>
          {list.length ? <ul className="divide-y divide-background-200 rounded-lg border border-background-200">{list.map((x) => <li key={x.k} className="flex flex-wrap justify-between gap-2 px-3 py-2">
            <span><b>{x.a}</b> <span className="text-foreground-600">{x.b}</span></span><span className="text-xs text-foreground-500">{x.c}</span></li>)}</ul>
            : <p className="text-xs text-foreground-500">None.</p>}
        </section>)}
      </div> : tab === "units" ? <ol className="space-y-2">
        {d.units.map((u, i) => <li key={u.batchId} className={`flex flex-wrap items-start gap-3 rounded-lg border p-3 ${u.current ? "border-primary-500 bg-primary-50" : "border-background-200"}`}>
          <span aria-label={u.done ? "Finished" : u.current ? "Running now" : "Upcoming"} className={`mt-0.5 flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${u.done ? "bg-green-500 text-white" : u.current ? "bg-primary-500 text-white" : "bg-background-200 text-foreground-700"}`}>{u.done ? "✓" : i + 1}</span>
          <div className="min-w-[200px] flex-1"><div className="font-semibold">{u.code} <span className="font-normal text-foreground-600">{u.name}</span></div>
            <div className="text-xs text-foreground-600">{fmt(u.start)} – {fmt(u.end)} · {u.sessions} session{u.sessions === 1 ? "" : "s"} · {u.trainer ?? <span className="font-semibold text-amber-800">No trainer</span>}{u.fromMaster ? " · from the master calendar" : ""}</div>
            {u.prerequisites.length || u.holidays.length ? <div className="text-xs text-foreground-500">{u.prerequisites.length ? `Needs ${u.prerequisites.join(", ")} first. ` : ""}{u.holidays.length ? `Holiday inside: ${u.holidays.join(", ")}.` : ""}</div> : null}</div>
        </li>)}
        {!d.units.length ? <li className="text-sm text-foreground-500">No units in this cohort.</li> : null}
      </ol> : <div className="space-y-3">
        {/* Students only (owner, 2026-11-30): unit progress (CT / RPL, in progress, NYC, ...) is shown in Qualification / Enrolment. */}
        <ul className="divide-y divide-background-200 rounded-lg border border-background-200">
          {d.students.map((s) => <li key={s.enrolmentId} className="flex items-center justify-between gap-3 px-3 py-2">
            <span><span className="font-semibold text-foreground-900">{s.name}</span>
              <span className="ml-2 text-xs text-foreground-500">{s.role === "home" ? "Home cohort" : `${s.role === "add_on" ? "Add-on" : "Guest"}${s.unitId ? ` · ${d.units.find((u) => u.unitId === s.unitId)?.code ?? ""}` : ""}`}</span></span>
            {canManage ? <button disabled={busy} className="text-xs font-semibold text-red-700 hover:underline"
              onClick={() => { if (window.confirm(`Take ${s.name} out of this cohort? Their places in units that have not finished are released.`)) void run(`${s.name} removed from the cohort.`, () => supabase.rpc("cohort_remove_member", { p_cohort: cohort.id, p_enrolment: s.enrolmentId, p_reason: "Removed by staff" })); }}>Remove</button> : null}
          </li>)}
          {!d.students.length ? <li className="px-3 py-4 text-center text-sm text-foreground-500">No students in this cohort yet.</li> : null}
        </ul>
        {canManage ? (add ? <div className="grid gap-2 rounded-lg border border-background-200 p-3 md:grid-cols-4" aria-label="Add a student">
          <label className="text-xs font-medium text-foreground-700 md:col-span-2">Student (enrolled in {cohort.courseCode})<SearchableSelect className={`${input} mt-1`} value={add.enrolment} onChange={(e) => setAdd({ ...add, enrolment: e.target.value })}>
            <option value="">Choose a student</option>{d.candidates.map((c) => <option key={c.enrolmentId} value={c.enrolmentId}>{c.name}{c.homeCohort ? ` (home cohort now: ${c.homeCohort})` : ""}</option>)}</SearchableSelect></label>
          <label className="text-xs font-medium text-foreground-700">Joins as<SearchableSelect className={`${input} mt-1`} value={add.role} onChange={(e) => setAdd({ ...add, role: e.target.value as "home" | "add_on" | "guest" })}>
            {cohort.type === "regular" ? <option value="home">Home cohort (all units)</option> : null}<option value="add_on">Add-on (one unit)</option><option value="guest">Guest (one unit)</option></SearchableSelect></label>
          {add.role !== "home" ? <label className="text-xs font-medium text-foreground-700">Unit<SearchableSelect className={`${input} mt-1`} value={add.unit} onChange={(e) => setAdd({ ...add, unit: e.target.value })}>
            <option value="">Choose the unit</option>{d.units.map((u) => <option key={u.unitId} value={u.unitId}>{u.code}</option>)}</SearchableSelect></label> : <div />}
          <label className="text-xs font-medium text-foreground-700 md:col-span-3">Reason<input id="cohort-add-reason" className={`${input} mt-1`} value={add.reason} onChange={(e) => setAdd({ ...add, reason: e.target.value })} placeholder="Optional" /></label>
          <div className="flex items-end gap-2"><button disabled={busy || !add.enrolment || (add.role !== "home" && !add.unit)} className={btnPrimary}
            onClick={() => void run(joinedText, () => supabase.rpc("cohort_add_member", { p_cohort: cohort.id, p_enrolment: add.enrolment, p_role: add.role, p_unit: add.role === "home" ? null : add.unit, p_reason: add.reason || null })).then((ok) => { if (ok) setAdd(null); })}>Add</button>
            <button className={btn} onClick={() => setAdd(null)}>Cancel</button></div>
          {!d.candidates.length ? <p className="text-xs text-foreground-500 md:col-span-4">{d.students.length ? "Every student enrolled in this course is already in this cohort." : `No student is enrolled in ${cohort.courseCode ?? "this course"} yet (Qualification / Enrolment).`}</p> : null}
        </div> : <button className={btn} onClick={() => setAdd(cohort.type === "regular" ? { enrolment: "", role: "home", unit: "", reason: "" } : { enrolment: "", role: "add_on", unit: d.units[0]?.unitId ?? "", reason: "" })}>Add student</button>) : null}
      </div>}
    </section>
  );
}
