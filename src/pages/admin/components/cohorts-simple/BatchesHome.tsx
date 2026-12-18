// BATCH-SCREENS (owner 2026-12-17: "clean, simple and wow"): the Batches home of one course: the course, CoE / VoE and New batch on top,
// then PreReq batches and Regular batches as cards. PreReq and Regular batches are independent; each follows the master calendar.
// A card opens the batch's details in a drawer over this screen (?batch=<id>); the course and side are kept in the address.
// rule-policy: technical batch-screens 2026-12-17 owner (BATCH-SCREENS): layout and wording only; the database checks every rule; no configurable value.
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";
import { supabase } from "@/pages/admin/lib/supabase";
import { useRoomsStaff } from "@/pages/admin/lib/roomsStaff";
import { useDataChanged } from "@/lib/liveData";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { loadBatches, type BatchCardData } from "./batchData";
import { CardSkeleton, People, RefusalBanner, SeatsBar, StatusPill } from "./batchKit";
import { addDays, btnPrimary, btnSoft, dayName, dayShort, field, hm, KIND_LABEL, melbourneToday, refusal, SIDE_LABEL, statusOf, weekText, type Kind, type Side } from "./batchUtil";
import BatchDetailsDrawer, { type OpenAt } from "./BatchDetailsDrawer";
import NewBatchDrawer from "./NewBatchDrawer";
import MoveStudentDrawer from "./MoveStudentDrawer";
import type { BatchView } from "@/pages/admin/lms/BatchDrawer";
import PlaceStudentDrawer from "./PlaceStudentDrawer";
import RescheduleWeekDrawer from "./RescheduleWeekDrawer";
import SearchableSelect from "@/components/ui/SearchableSelect";

const CohortsPage = lazy(() => import("@/pages/admin/lms/CohortsPage"));
type Chip = "active" | "seats" | "soon";
const CHIPS: { id: Chip; label: string; icon: string }[] = [
  { id: "active", label: "Active", icon: "ri-pulse-line" }, { id: "seats", label: "Has seats", icon: "ri-user-add-line" }, { id: "soon", label: "Starting soon", icon: "ri-calendar-event-line" },
];
const readQ = () => new URLSearchParams(window.location.search);
const writeQ = (patch: Record<string, string | null>) => {
  const q = readQ();
  for (const [k, v] of Object.entries(patch)) { if (v) q.set(k, v); else q.delete(k); }
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${q.toString() ? `?${q}` : ""}`);
};

export default function BatchesHome({ inCohorts = false }: { inCohorts?: boolean } = {}) {
  const { rooms, staff } = useRoomsStaff();
  const [courses, setCourses] = useState<RtoCourse[] | null>(null);
  const [courseId, setCourseId] = useState(() => readQ().get("course") ?? "");
  const [side, setSide] = useState<Side>(() => (readQ().get("side") === "voe" ? "voe" : "coe"));
  const [batches, setBatches] = useState<BatchCardData[] | null>(null);
  const [error, setError] = useState<{ message: string; fix: string } | null>(null);
  const [chips, setChips] = useState<Set<Chip>>(new Set());
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(() => readQ().get("batch"));
  const [openAt, setOpenAt] = useState<OpenAt | undefined>(() => (readQ().get("at") as OpenAt | null) ?? undefined);
  const [creating, setCreating] = useState<Kind | null>(null);
  const [tools, setTools] = useState(false);
  const [canManage, setCanManage] = useState(false);
  // RESCHEDULE-WEEK-FROM (owner 2026-12-17): Reschedule on an active batch row opens its class times on the Move grid
  const [regrid, setRegrid] = useState<{ id: string; name: string } | null>(null);
  const [notice, setNotice] = useState("");
  const [placing, setPlacing] = useState(false);
  // BATCH-STATUS-DROPDOWN (owner 2026-12-17: "make it drop down while clicking active it must allow to setup time while transfering student
  // ... when no student move status to inactive so when activating batch it must ask for student to be allocated"): the status is a drop-down;
  // Active on a batch without students asks who moves in (a student of another batch of the same kind), then the Move drawer sets its class
  // times, trainer and room and switches it on with the move; Inactive only for a batch without students.
  // rule-policy: technical batch-status-dropdown 2026-12-17 owner (BATCH-STATUS-DROPDOWN): a batch is switched on by moving a student in; no configurable value.
  const [activating, setActivating] = useState<BatchCardData | null>(null);
  const [mover, setMover] = useState<{ from: BatchCardData; enrolmentId: string; name: string; target: string } | null>(null);
  const removeBatch = async (b: BatchCardData) => {
    const { error: e } = await supabase.rpc("cohort_delete", { p_cohort: b.id });
    if (e) { setError(refusal(e)); return; }
    setNotice(`${b.name} deleted.`); void load();
  };
  const setStatus = async (b: BatchCardData, active: boolean) => {
    if (active === b.active) return;
    if (active) { setActivating(b); return; }
    if (b.filled > 0) { setError({ message: `${b.name} has students.`, fix: "Move its students to another batch first; it is then switched off on its own." }); return; }
    const { error: e } = await supabase.rpc("batch_set_active", { p_batch: b.id, p_active: false });
    if (e) { setError(refusal(e)); return; }
    setNotice(`${b.name} is inactive; it holds no room or trainer.`); void load();
  };
  // SIMPLE-TABLE (owner 2026-12-17: "Can u add table view also"): cards or one table per section; the choice is kept per browser
  // COHORTS-TABLE-DEFAULT (owner 2026-12-17: "make table default plz"): the Simple view always opens on Table; Cards can be picked for this visit.
  // rule-policy: technical cohorts-table-default 2026-12-17 owner (COHORTS-TABLE-DEFAULT): which batch layout opens; layout only, no configurable value.
  const [show, setShow] = useState<"cards" | "table">("table");
  const pickShow = (v: "cards" | "table") => setShow(v);

  useEffect(() => {
    void rto<RtoCourse[]>("course_list").then((list) => {
      // every course, as the other Cohorts views list them (live ones first)
      const live = [...list].sort((a, b) => Number(a.isActive === false) - Number(b.isActive === false) || (a.code ?? "").localeCompare(b.code ?? "") || (a.name ?? "").localeCompare(b.name ?? ""));
      setCourses(live);
      setCourseId((cur) => (cur && live.some((c) => c.id === cur) ? cur : live[0]?.id ?? ""));
    }).catch((e) => { setCourses([]); setError(refusal(e)); });
    void supabase.rpc("batch_admin").then(({ data }) => setCanManage(data === true));
  }, []);
  useEffect(() => { if (courseId) writeQ({ course: courseId, side }); }, [courseId, side]);
  // a link into a batch (?batch=<id>) opens it on its own course and side
  useEffect(() => {
    const id = readQ().get("batch");
    if (!id) return;
    void supabase.from("intake_batches").select("course_id,calendar").eq("id", id).maybeSingle().then(({ data }) => {
      const r = data as { course_id: string | null; calendar: string | null } | null;
      if (r?.course_id) setCourseId(r.course_id);
      if (r?.calendar === "coe" || r?.calendar === "voe") setSide(r.calendar);
    });
  }, []);

  const load = useCallback(async () => {
    if (!courseId) return;
    try { setBatches(await loadBatches(courseId, side, rooms, staff)); setError(null); }
    catch (e) { setBatches([]); setError(refusal(e)); }
  }, [courseId, side, rooms, staff]);
  useEffect(() => { setBatches(null); void load(); }, [load]);
  useDataChanged(load);

  const openBatch = (id: string | null, at?: OpenAt) => { setOpen(id); setOpenAt(at); writeQ({ batch: id, at: id ? at ?? null : null }); };
  const today = melbourneToday();
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (batches ?? []).filter((b) => {
      if (chips.has("active") && !(b.active && b.filled > 0)) return false;
      if (chips.has("seats") && !(b.active && (b.allowed === null || b.filled < b.allowed))) return false;
      if (chips.has("soon") && !(b.start && b.start >= today && b.start <= addDays(today, 30)) && !(b.next && b.next.date <= addDays(today, 14))) return false;
      return !q || b.name.toLowerCase().includes(q) || b.students.some((s) => s.toLowerCase().includes(q));
    });
  }, [batches, chips, query, today]);
  const course = courses?.find((c) => c.id === courseId) ?? null;
  const toggle = (c: Chip) => setChips((s) => { const n = new Set(s); if (n.has(c)) n.delete(c); else n.add(c); return n; });
  const filtering = chips.size > 0 || !!query.trim();

  const section = (kind: Kind) => {
    const list = shown.filter((b) => b.kind === kind);
    const all = (batches ?? []).filter((b) => b.kind === kind);
    return <section className="space-y-3" data-testid={`section-${kind}`}>
      <div className="flex items-center gap-2">
        <h2 className="text-base font-semibold text-foreground-900">{KIND_LABEL[kind]} batches</h2>
        {batches ? <span className="rounded-full bg-background-100 px-2 py-0.5 text-xs font-semibold text-foreground-600">{list.length}{filtering ? ` of ${all.length}` : ""}</span> : null}
      </div>
      {!batches ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"><CardSkeleton /><CardSkeleton /><CardSkeleton /></div>
        : !list.length ? <div className="flex flex-col items-start gap-3 rounded-2xl border border-dashed border-background-300 bg-background-50/60 p-5 sm:flex-row sm:items-center" data-testid={`empty-${kind}`}>
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-xl text-foreground-400 shadow-sm" aria-hidden="true"><i className={kind === "regular" ? "ri-team-line" : "ri-flag-line"} /></span>
          <p className="flex-1 text-sm text-foreground-600">{filtering ? `No ${KIND_LABEL[kind]} batch matches these filters.`
            : `No ${KIND_LABEL[kind]} batch for ${SIDE_LABEL[side]} yet. Make one now, or it is made when you place the first student.`}</p>
          {filtering ? <button type="button" className={btnSoft} onClick={() => { setChips(new Set()); setQuery(""); }}>Clear filters</button>
            : canManage ? <button type="button" className={btnSoft} onClick={() => setCreating(kind)}><i className="ri-add-line" aria-hidden="true" />New {KIND_LABEL[kind]} batch</button> : null}
        </div>
        : show === "table" ? <BatchTable list={list} onOpen={openBatch} onStatus={canManage ? (b, v) => void setStatus(b, v) : undefined} onDelete={canManage ? removeBatch : undefined} onReschedule={canManage ? (b) => setRegrid({ id: b.id, name: b.name }) : undefined} />
        : <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{list.map((b) => <BatchCard key={b.id} b={b} onOpen={(at) => openBatch(b.id, at)} />)}</div>}
    </section>;
  };

  return <div className={inCohorts ? "space-y-6" : "mx-auto max-w-7xl space-y-6 px-4 py-5 sm:px-6"} data-testid="batches-home">
    <header className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          {inCohorts ? null : <h1 className="text-2xl font-semibold tracking-tight text-foreground-900">Batches</h1>}
          <p className="text-sm text-foreground-600">Every batch follows the course&rsquo;s master calendar.</p>
        </div>
        {inCohorts ? null : <button type="button" className={btnSoft} onClick={() => setTools(true)} data-testid="batches-more-tools"><i className="ri-apps-2-line" aria-hidden="true" />Catch-up and planner</button>}
        {canManage ? <button type="button" className={btnSoft} disabled={!courseId} onClick={() => setPlacing(true)} data-testid="batches-place"><i className="ri-user-add-line" aria-hidden="true" />Place student</button> : null}
        {canManage ? <button type="button" className={btnPrimary} disabled={!courseId} onClick={() => setCreating("regular")} data-testid="batches-new"><i className="ri-add-line" aria-hidden="true" />New batch</button> : null}
      </div>
      <div className="flex flex-col gap-3 rounded-2xl border border-background-200 bg-white p-3 shadow-sm md:flex-row md:items-center">
        <label className="min-w-0 flex-1">
          <span className="sr-only">Course</span>
          {!courses ? <span className="block h-10 animate-pulse rounded-xl bg-background-200" /> : <SearchableSelect className={field} value={courseId} onChange={(e) => setCourseId(e.target.value)} data-testid="batches-course">
            {courses.map((c) => <option key={c.id} value={c.id}>{[c.code, c.name || c.id].filter(Boolean).join(" · ")}</option>)}</SearchableSelect>}
        </label>
        <div className="inline-flex shrink-0 rounded-xl bg-background-100 p-1" role="radiogroup" aria-label="CoE or VoE">
          {(["coe", "voe"] as Side[]).map((s) => <button key={s} type="button" role="radio" aria-checked={side === s} onClick={() => setSide(s)} data-testid={`batches-side-${s}`}
            className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition ${side === s ? "bg-white text-foreground-900 shadow-sm" : "text-foreground-600 hover:text-foreground-900"}`}>{SIDE_LABEL[s]}</button>)}
        </div>
        <label className="relative md:w-72">
          <span className="sr-only">Search batches or students</span>
          <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-foreground-400" aria-hidden="true" />
          <input className={`${field} pl-9`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search batch or student" data-testid="batches-search" />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
        {CHIPS.map((c) => <button key={c.id} type="button" aria-pressed={chips.has(c.id)} onClick={() => toggle(c.id)} data-testid={`chip-${c.id}`}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition ${chips.has(c.id) ? "border-primary-300 bg-primary-50 font-semibold text-primary-800" : "border-background-300 bg-white text-foreground-700 hover:bg-background-50"}`}>
          <i className={c.icon} aria-hidden="true" />{c.label}</button>)}
        <div className="ml-auto inline-flex rounded-xl bg-background-100 p-1" role="radiogroup" aria-label="Show as">
          {([["cards", "Cards", "ri-layout-grid-line"], ["table", "Table", "ri-table-line"]] as const).map(([v, label, icon]) => <button key={v} type="button" role="radio" aria-checked={show === v} onClick={() => pickShow(v)} data-testid={`batches-show-${v}`}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-sm font-semibold transition ${show === v ? "bg-white text-foreground-900 shadow-sm" : "text-foreground-600 hover:text-foreground-900"}`}><i className={icon} aria-hidden="true" />{label}</button>)}
        </div>
      </div>
    </header>
    <RefusalBanner error={error} onClose={() => setError(null)} />
    {notice ? <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" data-testid="batches-notice">{notice}</p> : null}
    {courses && !courses.length ? <p className="text-sm text-foreground-600">No course is offered yet.</p> : <>{section("prerequisite")}{section("regular")}</>}

    {activating ? <WhoMovesIn batch={activating} others={(batches ?? []).filter((x) => x.kind === activating.kind && x.id !== activating.id && x.filled > 0)}
      onClose={() => setActivating(null)} onPick={(from, st) => { const target = activating.id; setActivating(null); setMover({ from, ...st, target }); }} onPlace={() => { setActivating(null); setPlacing(true); }} /> : null}
    {mover && activating === null ? <MoveStudentDrawer from={{ id: mover.from.id, name: mover.from.name, kind: mover.from.kind, side: mover.from.side }} student={{ enrolmentId: mover.enrolmentId, name: mover.name }}
      preferTo={mover.target} onClose={() => setMover(null)}
      onMoved={(title) => { setMover(null); setNotice(title); void load(); }} /> : null}
    {/* NEW-BATCH-CLOSE (owner 2026-12-17: "dont open it after finish just close drawer"): Make batch closes New batch; the list shows the new batch */}
    {regrid ? <RescheduleWeekDrawer batchId={regrid.id} name={regrid.name} onClose={() => setRegrid(null)} onDone={(m) => { setRegrid(null); setNotice(m); void load(); }} /> : null}
    {open ? <BatchDetailsDrawer key={`${open}:${openAt ?? ""}`} batchId={open} openAt={openAt} onClose={() => openBatch(null)} onChanged={(m) => { if (m) setNotice(m); void load(); }} onDeleted={(m) => { openBatch(null); setNotice(m); void load(); }} /> : null}
    {creating && course ? <NewBatchDrawer courseId={course.id} courseLabel={`${course.code} · ${course.name}`} side={side} kind={creating} taken={(batches ?? []).map((b) => b.name)}
      onClose={() => setCreating(null)} onCreated={(_id, m) => { setCreating(null); setNotice(m); void load(); }} /> : null}
    {placing && course ? <PlaceStudentDrawer courseId={course.id} courseLabel={`${course.code} · ${course.name}`} side={side} onClose={() => setPlacing(false)}
      onDone={(m) => { setPlacing(false); setNotice(m); void load(); }} /> : null}
    {tools ? <Drawer title="Catch-up batches and planner" width="full" onClose={() => { setTools(false); void load(); }} testId="batches-tools">
      <Suspense fallback={<LoadingState variant="panel" rows={4} label="Loading the planner" />}><CohortsPage embedded /></Suspense></Drawer> : null}
  </div>;
}

function BatchCard({ b, onOpen }: { b: BatchCardData; onOpen: (at?: OpenAt) => void }) {
  const status = statusOf(b.active, b.filled);
  // each part of the card opens this batch's own drawer at the part it shows (as in the table); the card's empty space opens Students
  const part = (at: OpenAt, label: string, children: ReactNode, cls = "") =>
    <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(at); }} title={label} aria-label={`${b.name}: ${label}`} data-testid={`card-part-${at}`}
      className={`-mx-1.5 rounded-lg px-1.5 py-0.5 text-left transition hover:bg-primary-50 hover:text-primary-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 ${cls}`}>{children}</button>;
  return <div role="group" aria-label={b.name} onClick={() => onOpen("students")} data-testid={`batch-card-${b.id}`}
    className={`group flex w-full cursor-pointer flex-col gap-2.5 rounded-2xl border bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-primary-200 hover:shadow-md motion-reduce:transform-none ${status === "inactive" ? "border-background-200 opacity-75" : "border-background-200"}`}>
    <div className="flex w-full items-start justify-between gap-2">
      <span className="flex min-w-0 flex-1 flex-col items-start">
        {part("students", "Students", <span className="block truncate text-base font-semibold text-foreground-900">{b.name}</span>, "max-w-full")}
        {part("timetable", "Timetable", <span className="block truncate text-xs text-foreground-500">{b.week.length ? weekText(b.week) : "Class times set with the first student"}</span>, "max-w-full")}</span>
      {part("edit", "Edit status", <StatusPill status={status} />, "shrink-0")}
    </div>
    {part("students", "Students in the seats", <SeatsBar filled={b.filled} allowed={b.allowed} />, "block w-[calc(100%+0.75rem)]")}
    <div className="flex flex-col items-start text-sm">
      {part("timetable", "Timetable", b.current ? <span className="block truncate text-foreground-800"><span className="font-semibold">{b.current.code}</span> <span className="text-foreground-500">· {dayShort(b.current.start)} – {dayShort(b.current.end)}</span></span>
        : <span className="text-foreground-500">No unit running</span>, "max-w-full")}
      {part("timetable", "Timetable", <span className="flex items-center gap-1.5 text-xs text-foreground-600"><i className="ri-time-line text-foreground-400" aria-hidden="true" />
        {b.next ? <>Next class {dayName(b.next.date)}, {hm(b.next.start)}–{hm(b.next.end)}</> : "No class booked yet"}</span>, "max-w-full")}
    </div>
    <div className="mt-auto flex w-full items-center justify-between gap-2 border-t border-background-100 pt-3">
      {part("resources", "Trainer and room", <People trainer={b.trainer} room={b.room} />, "min-w-0")}
      <i className="ri-arrow-right-s-line text-lg text-foreground-300 transition group-hover:translate-x-0.5 group-hover:text-primary-600" aria-hidden="true" />
    </div>
  </div>;
}

function BatchTable({ list, onOpen, onStatus, onDelete, onReschedule }: { list: BatchCardData[]; onOpen: (id: string, at?: OpenAt) => void; onStatus?: (b: BatchCardData, active: boolean) => void;
  onDelete?: (b: BatchCardData) => Promise<void>; onReschedule?: (b: BatchCardData) => void }) {
  // DELETE-INACTIVE (owner 2026-12-17: "allow to delete batch from main menu which are inactive"): an inactive batch with no student is deleted
  // from its row (asked once more in the row); the database checks it is empty (cohort_delete)
  // rule-policy: technical delete-inactive 2026-12-17 owner (DELETE-INACTIVE): where Delete sits; cohort_delete decides; no configurable value.
  const [asking, setAsking] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const th = "whitespace-nowrap px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-foreground-500";
  // every cell opens this batch's own drawer at the part the column is about
  const cell = (b: BatchCardData, at: OpenAt, label: string, children: ReactNode, wide = "") =>
    <td className={`p-0 align-middle ${wide}`}><button type="button" onClick={() => onOpen(b.id, at)} title={label} aria-label={`${b.name}: ${label}`} data-testid={`batch-cell-${at}`}
      className="block w-full whitespace-nowrap px-3 py-2.5 text-left transition hover:bg-primary-50 hover:text-primary-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-400">{children}</button></td>;
  return <div className="overflow-x-auto rounded-2xl border border-background-200 bg-white shadow-sm" data-testid="batch-table">
    <table className="min-w-full text-sm">
      <thead className="border-b border-background-200 bg-background-50"><tr>
        <th className={th}>Batch</th><th className={th}>Status</th><th className={th}>Seats</th><th className={th}>Unit now</th><th className={th}>Next class</th><th className={th}>Class times</th><th className={th}>Trainer</th><th className={th}>Room</th>{onDelete ? <th className={th}><span className="sr-only">Actions</span></th> : null}
      </tr></thead>
      <tbody className="divide-y divide-background-100">{list.map((b) => <tr key={b.id} data-testid={`batch-row-${b.id}`} className={b.active ? "" : "opacity-75"}>
        {cell(b, "students", "Students", <span className="font-semibold text-foreground-900">{b.name}</span>)}
        {onStatus ? <td className="px-3 py-2 align-middle"><SearchableSelect value={b.active ? "active" : "inactive"} onChange={(e) => onStatus(b, e.target.value === "active")} aria-label={`${b.name}: status`}
          data-testid={`batch-status-${b.id}`} className={`rounded-full border-0 py-1 pl-3 pr-7 text-xs font-semibold ring-1 focus:ring-2 focus:ring-primary-400 ${b.active ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-background-100 text-foreground-600 ring-background-200"}`}>
          <option value="active">Active</option><option value="inactive" disabled={b.active && b.filled > 0}>{b.active && b.filled > 0 ? "Inactive (move its students first)" : "Inactive"}</option></SearchableSelect></td>
          : cell(b, "edit", "Edit status", <StatusPill status={statusOf(b.active, b.filled)} />)}
        {cell(b, "students", "Students in the seats", <SeatsBar filled={b.filled} allowed={b.allowed} compact />, "w-40")}
        {cell(b, "timetable", "Timetable", b.current ? <><b>{b.current.code}</b> <span className="text-foreground-500">{dayShort(b.current.start)} – {dayShort(b.current.end)}</span></> : <span className="text-foreground-400">None running</span>)}
        {cell(b, "timetable", "Timetable", b.next ? <>{dayName(b.next.date)}, {hm(b.next.start)}–{hm(b.next.end)}</> : <span className="text-foreground-400">Not booked yet</span>)}
        {cell(b, "timetable", "Timetable", b.week.length ? <span className="text-foreground-600">{weekText(b.week)}</span> : <span className="text-foreground-400">With the first student</span>)}
        {cell(b, "resources", "Trainer and room", b.trainer ?? <span className="text-foreground-400">None</span>)}
        {cell(b, "resources", "Trainer and room", b.room ?? <span className="text-foreground-400">None</span>)}
        {onDelete ? <td className="whitespace-nowrap px-3 py-2 text-right align-middle">{!b.active && b.filled === 0
          ? asking === b.id ? <span className="inline-flex items-center gap-1.5 text-xs">
              <button type="button" disabled={deleting === b.id} onClick={() => { setDeleting(b.id); void onDelete(b).finally(() => { setDeleting(null); setAsking(null); }); }} data-testid={`batch-delete-confirm-${b.id}`}
                className="rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-700 disabled:opacity-50">{deleting === b.id ? "Deleting…" : `Delete ${b.name}`}</button>
              <button type="button" disabled={deleting === b.id} onClick={() => setAsking(null)} className="rounded-lg px-2 py-1 font-semibold text-foreground-600 hover:bg-background-100">Keep</button></span>
            : <button type="button" onClick={() => setAsking(b.id)} title={`Delete ${b.name}`} aria-label={`Delete ${b.name}`} data-testid={`batch-delete-${b.id}`}
                className="rounded-lg p-1.5 text-rose-700 hover:bg-rose-50"><i className="ri-delete-bin-line" aria-hidden="true" /></button>
          : b.active && b.filled > 0
            // RESCHEDULE-FROM-COHORTS (owner 2026-12-17: "allow me to reschedule class,trainer and room and time from here"): opens the batch on Reschedule
            ? <button type="button" onClick={() => onReschedule?.(b)} title={`Reschedule ${b.name}: class times, trainer and room from a date`} data-testid={`batch-reschedule-${b.id}`}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-50"><i className="ri-calendar-event-line" aria-hidden="true" />Reschedule</button>
            : null}</td> : null}
      </tr>)}</tbody>
    </table></div>;
}

/** BATCH-STATUS-DROPDOWN: switching a batch on asks who moves in: a student of another batch of the same kind (course and side); the Move
 *  drawer then sets the batch's class times, trainer and room and switches it on with the move. */
function WhoMovesIn({ batch, others, onClose, onPick, onPlace }: { batch: BatchCardData; others: BatchCardData[]; onClose: () => void;
  onPick: (from: BatchCardData, student: { enrolmentId: string; name: string }) => void; onPlace: () => void }) {
  const [list, setList] = useState<{ from: BatchCardData; enrolmentId: string; name: string }[] | null>(null);
  const [q, setQ] = useState("");
  const key = others.map((o) => o.id).join(",");
  useEffect(() => {
    let live = true;
    void Promise.all(others.map((o) => supabase.rpc("batch_drawer", { p_batch: o.id }).then(({ data }) => ((data as BatchView | null)?.students ?? []).map((st) => ({ from: o, enrolmentId: st.enrolmentId, name: st.name })))))
      .then((rows) => { if (live) setList(rows.flat().sort((a, b) => a.name.localeCompare(b.name))); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloaded when the batches listed change (key), not on every new array
  }, [key]);
  const shown = (list ?? []).filter((x) => !q.trim() || x.name.toLowerCase().includes(q.trim().toLowerCase()));
  return <Drawer title={`Switch on ${batch.name}`} width="narrow" onClose={onClose} testId="activate-batch">
    <div className="space-y-4">
      <p className="text-sm text-foreground-600">A batch is active only with a student in it. Pick who moves in; next you set its class times, trainer and room, and the batch is switched on with the move.</p>
      {list && list.length > 6 ? <input className={field} placeholder="Search student" value={q} onChange={(e) => setQ(e.target.value)} data-testid="activate-search" /> : null}
      {!list ? <LoadingState variant="cards" rows={2} label="Loading students" />
        : !list.length ? <div className="space-y-3 rounded-2xl border border-dashed border-background-300 p-4 text-sm text-foreground-600">
            <p>No student is in another {KIND_LABEL[batch.kind]} batch of this course and side to move in.</p>
            <button type="button" className={btnSoft} onClick={onPlace}><i className="ri-user-add-line" aria-hidden="true" />Place a student instead</button></div>
        : <ul className="divide-y divide-background-100 overflow-hidden rounded-2xl border border-background-200" data-testid="activate-students">
            {shown.map((x) => <li key={`${x.from.id}-${x.enrolmentId}`}><button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-primary-50" onClick={() => onPick(x.from, { enrolmentId: x.enrolmentId, name: x.name })}>
              <span className="min-w-0"><span className="block truncate font-medium text-foreground-900">{x.name}</span><span className="block text-xs text-foreground-500">Now in {x.from.name}</span></span>
              <i className="ri-arrow-right-s-line text-foreground-400" aria-hidden="true" /></button></li>)}
          </ul>}
    </div>
  </Drawer>;
}
