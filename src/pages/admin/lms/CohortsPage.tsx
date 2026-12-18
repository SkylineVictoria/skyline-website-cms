import { SCOPE_ENDED_TEXT, scopeDay, scopeState, useCourseScopes } from "@/pages/admin/lib/courseScope";
import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { useBatchProblems, problemText } from "@/pages/admin/lib/batchProblems";
import { useDataChanged, useDataVersion } from "@/lib/liveData";
import { InheritSign } from "@/components/ui/InheritSign";
import { sign, useInheritSigns, type Signs } from "@/components/ui/inheritSigns";
import { enrolmentTag } from "@/pages/admin/lib/enrolmentPause";
import { Link, useLocation } from "react-router-dom";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { AdminError, Modal } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import WeekClassesTable from "@/pages/admin/lms/WeekClassesEditor";
import { useWeekAvailability, weekProblems, type WeekRow } from "@/pages/admin/lib/weekClasses";
import { supabase } from "@/pages/admin/lib/supabase";
import { friendlyDbError } from "@/pages/admin/lib/rto";
import PhaseProgress from "@/pages/admin/lms/PhaseProgress";
import { ImportSetupNotice } from "@/components/axcelerate/AxcelerateRecordImport";
import BatchWeekPanel from "@/pages/admin/lms/BatchWeekPanel";
import { BatchClassesPanel } from "@/pages/admin/lms/BatchCalendar";
import BatchCalendarEditor, { type DraftDates } from "./BatchCalendarEditor";
import CatchUpUnitEdit from "@/pages/admin/lms/CatchUpUnitEdit";
import BatchDelivery from "@/pages/admin/lms/BatchDelivery";
import { BatchStudentsPanel } from "@/pages/admin/lms/BatchRollingPanels";
import ParallelWeekForm from "@/pages/admin/lms/ParallelWeekForm";
import BatchStudentsDialog from "@/pages/admin/lms/BatchStudentsDialog";
import CohortStudentSearch, { type SearchBatch } from "@/pages/admin/lms/CohortStudentSearch";
import SessionPlanner from "@/pages/admin/lms/SessionPlanner";
import EnrolInBatch from "@/pages/admin/components/EnrolInBatch";
import NewBatchPanel, { type NewBatchSpec } from "@/pages/admin/lms/NewBatchPanel";
import Drawer from "@/components/ui/Drawer";
import { HoldBadge, loadRcClasses } from "@/pages/admin/lib/tentative";
import { ChangePlacementDrawer } from "@/pages/admin/components/StudentPlace";
import ChangeBatch from "@/pages/admin/lms/ChangeBatch";
import BatchUnitCycles from "@/pages/admin/lms/BatchUnitCycles";
import { rto, rtoFlow, type LocationRooms, type RtoCourse, type StaffOption } from "@/pages/admin/lib/rto";
import BatchResourcesPanel from "@/pages/admin/lms/BatchResourcesPanel";
import CohortViews, { LayoutSwitch, type ViewBatch } from "@/pages/admin/lms/CohortViews";
import BatchesHome from "@/pages/admin/components/cohorts-simple/BatchesHome";
import { readLayout, saveLayout, type CohortsLayout } from "@/pages/admin/lib/cohortsLayout";
import NewBatchWeek from "@/pages/admin/lms/NewBatchWeek";
import { useSideHours, weekJson, weekShort } from "@/pages/admin/lib/batchWeek";
import DatePicker from "@/components/ui/DatePicker";

type CohortType = "regular" | "prerequisite" | "catch_up";
interface Slot { name: string; days: number[]; start: string; end: string }
interface Cohort {
  id: string; code: string; name: string; type: CohortType; calendar: "coe" | "voe" | null; status: string; courseId: string | null; courseCode: string | null; courseName: string | null;
  start: string | null; end: string | null; capacity: number | null; members: number; units: number; classes?: number; intakeName?: string | null; unitCode?: string | null; currentUnit: { index: number; code: string } | null; slot: Slot | null;
}
/** COHORT CONTAINERS (owner, 2026-11-30): a cohort holds one Regular, one Prerequisite and one Catch-up batch; the cohort and its Regular batch start the same day. */
// rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): batch made with its first student, trainer and room picked then; no configurable value.
interface CohortGroup { id: string; courseId: string; calendar: "coe" | "voe"; name: string; start: string; nextStart?: string | null; capacity: number | null; batches: Partial<Record<CohortType, string>>;
  imported?: boolean; homeStudents?: number; unitsFinished?: number; unitsTotal?: number; catchUp?: number; catchUps?: string[];
  /** PARALLEL-BATCHES (owner, 2026-12-02): more Regular / PreReq batches of this intake side (own room and times, same days and units). */
  parallels?: { id: string; type: CohortType }[] }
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
// INTAKE-ENROL (owner 2026-12-01): students not in an intake, shown inside each intake as Not assigned; Enrol with the PreReq and Regular start.
// rule-policy: technical intake-enrol 2026-12-01 owner (INTAKE-ENROL): data shapes of intake_enrol_options; no configurable value.
interface EnrolStudent { studentId: string; name: string; number: string | null; calendar: "coe" | "voe"; courses: string[]; applications: string[]; missing: string[];
  fromAxcelerate?: { code: string; status: string | null; start: string | null }[];
  /** ASSIGN-PREFILL (owner 2026-12-02): what the student chose on their application, per course. */
  chosen?: Record<string, { calendar: "coe" | "voe" | null; start: string | null; prereq: string | null }> }
interface EnrolStart { date: string; end?: string; units: string; target?: string }
// rule-policy: technical intake-enrol 2026-12-01 owner (INTAKE-ENROL): data shapes of intake_enrol_options; no configurable value.
interface EnrolSide { groupId: string | null; courseId: string; calendar: "coe" | "voe"; regularStarts: EnrolStart[]; prereqStarts: EnrolStart[]; hasPrereq: boolean }
interface EnrolOptions { canDirect: boolean; students: EnrolStudent[]; sides: EnrolSide[] }
// ASSIGN-BATCH-CARDS (owner 2026-12-11: "show all regular batches with their 3 upcoming units and times; a batch waiting for students shows
// its basic free calendar"): a Regular batch of the side, as intake_enrol_batches returns it.
// rule-policy: technical assign-batch-cards 2026-12-11 owner (ASSIGN-BATCH-CARDS): data shape of intake_enrol_batches; no configurable value.
interface AssignRegBatch { id: string; name: string; active: boolean; filled: number; booked?: number; start?: string | null; end?: string | null; allowed: number | null; room: string | null;
  upcoming: { code: string | null; name: string | null; start: string; end: string }[]; week: { weekday: number; startTime: string; endTime: string }[] }
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** A Mon–Sun strip of a batch's class times; a day without classes reads Free. */
function WeekStrip({ week, waiting }: { week: AssignRegBatch["week"]; waiting: boolean }) {
  // rule-policy: technical assign-batch-cards 2026-12-11 owner (ASSIGN-BATCH-CARDS): layout only, no configurable value.
  return <div className="mt-1 grid grid-cols-7 gap-0.5 text-center text-[10px]" data-testid="assign-batch-week">{WEEKDAYS.map((d, i) => {
    const t = [...new Set(week.filter((x) => x.weekday === i + 1).map((x) => `${x.startTime.slice(0, 5)}–${x.endTime.slice(0, 5)}`))];
    return <div key={d} className={`rounded border px-0.5 py-1 ${t.length ? (waiting ? "border-dashed border-amber-400 bg-amber-50 text-amber-900" : "border-primary-200 bg-primary-50 text-primary-900") : "border-background-200 bg-background-50 text-foreground-400"}`}>
      <b className="block">{d}</b>{t.length ? t.map((x) => <span key={x} className="block leading-tight">{x}</span>) : <span>Free</span>}</div>;
  })}</div>;
}
interface PlanUnit { unitId: string; code: string; name: string; start: string; end: string; cycle: number | null; classDays: number | null; prerequisites: string[]; holidays: { label: string }[] }
interface Plan { units: PlanUnit[]; missingUnits: { code: string }[]; warnings: string[]; roomClashes: { date: string; unit: string | null }[]; start: string | null; end: string | null }
interface DetailUnit { batchId: string; unitId: string; code: string; name: string; start: string; end: string; sessions: number; status: string; trainer: string | null; current: boolean; done: boolean; fromMaster: boolean; prerequisites: string[]; holidays: string[] }
interface DetailStudent { enrolmentId: string; name: string; role: "home" | "add_on" | "guest"; unitId: string | null; status: string; onBreak: boolean; waitingPrereq?: boolean; units: Record<string, string> }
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
/** Saves a draft made before the batch existed: the new batch's units take the draft's dates (matched by unit and cycle). */
async function saveDraftCalendar(batchId: string, draft: DraftDates[]) {
  if (!draft.length) return null;
  const { data, error } = await supabase.rpc("batch_calendar_get", { p_batch: batchId });
  if (error) return error.message;
  const rows = ((data as { rows?: { unitBatchId: string; unitId: string; cycle: number | null; start: string; end: string }[] }).rows ?? []).map((r) => ({ r, d: draft.find((x) => x.unitId === r.unitId && x.cycle === r.cycle) }))
    .filter(({ r, d }) => d && (d.start !== r.start || d.end !== r.end)).map(({ r, d }) => ({ unitBatchId: r.unitBatchId, start: d!.start, end: d!.end }));
  if (!rows.length) return null;
  const saved = await supabase.rpc("batch_calendar_save", { p_batch: batchId, p_rows: rows });
  return saved.error ? saved.error.message : null;
}

/** STUDENTS-BATCH-DRAWER (owner, 2026-12-07: "don't open a new page, only a drawer"): `focusBatch` = shown in a drawer, opened on that batch. */
const readAddress = (own: boolean) => (own ? new URLSearchParams(window.location.search) : new URLSearchParams());

export default function CohortsPage({ focusBatch, embedded }: { focusBatch?: string; embedded?: boolean } = {}) {
  // COHORTS-EMBEDDED-ADDRESS (owner 2026-12-10: "fix the 3 cohort issues"): opened inside another screen's drawer (Resources › Batches
  // "New batch", Resource calendar "Cohorts"), the page neither reads nor writes the address, so the host screen keeps its own ?batch= / place.
  // rule-policy: technical cohorts-embedded-address 2026-12-10 owner (COHORTS-EMBEDDED-ADDRESS): where the place is kept; layout only, no configurable value.
  const ownsAddress = !focusBatch && !embedded;
  const owns = useRef(ownsAddress);
  owns.current = ownsAddress;
  const focus = useRef(focusBatch);
  // LIVE-DATA: a reload after a change elsewhere keeps the batch picked and does not close catch-ups again (that write would announce a change)
  const liveReload = useRef(false);
  // COHORTS-DRAWER-OPEN (owner, 2026-12-07: "don't deactivate all, let it be open"; replaces COHORTS-DRAWER-LOCKED): in the Students list's drawer
  // the clicked batch (its course and CoE / VoE) is shown first; every other course and batch can still be picked.
  // rule-policy: technical cohorts-drawer-open 2026-12-07 owner (COHORTS-DRAWER-OPEN): the drawer opens on the clicked batch; everything stays clickable; layout only, no configurable value.
  // COHORTS-DRAWER-COURSE-LOCKED (owner, 2026-12-07: "don't allow the admin to click any other course other than the current course and the selected
  // CoE / VoE"): in the drawer the other courses and the other CoE / VoE side are greyed out; the batches of this side stay clickable.
  // rule-policy: technical cohorts-drawer-course-locked 2026-12-07 owner (COHORTS-DRAWER-COURSE-LOCKED): in the Students list's batch drawer only the clicked batch's course and CoE / VoE can be picked; its batches stay clickable; layout only, no configurable value.
  const locked = focusBatch ?? "";
  const [rows, setRows] = useState<Cohort[]>([]);
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [selected, setSelected] = useState("");
  const [canManage, setCanManage] = useState(false);
  const [creating, setCreating] = useState<{ type: CohortType; course: string; group?: CohortGroup; assign?: AssignTarget; batchId?: string } | null>(null);
  // CATCH-UP-ASSIGN (owner, 2026-12-01): per intake, the students and units that need a catch-up place.
  const [catchNeed, setCatchNeed] = useState<Record<string, CatchUpNeed[]>>({});
  // INTAKE-CALENDAR (owner, 2026-12-01): each intake's full calendar in master calendar order, with every student's units and the next run.
  const [calendars, setCalendars] = useState<Record<string, IntakeCalendar>>({});
  // INHERIT-SIGNS (owner 2026-12-17): where each intake unit's dates come from, per open intake side ("unitId|start")
  const [groupSigns, setGroupSigns] = useState<Record<string, Signs>>({});
  const calIds = Object.keys(calendars).sort().join(",");
  const dataVersion = useDataVersion();
  useEffect(() => {
    let live = true;
    for (const id of calIds.split(",").filter(Boolean)) void supabase.rpc("inherit_signs", { p_group: id }).then(({ data, error: e }) => { if (live && !e) setGroupSigns((m) => ({ ...m, [id]: (data ?? {}) as Signs })); });
    return () => { live = false; };
  }, [calIds, dataVersion]);
  const [calOpen, setCalOpen] = useState<Record<string, boolean>>({});
  const [cohortGroups, setCohortGroups] = useState<CohortGroup[]>([]);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // COHORTS-KEEP-PLACE (owner, 2026-12-10: "state is not getting managed after refresh in Cohorts"): the chosen course, CoE / VoE, batch and
  // batch tab are kept in the address (?course=&side=&group=&item=&view=) as they are picked, and read back on load, so a refresh (or a
  // shared link) opens the same place. Not in the Students list's batch drawer (focusBatch), which opens on its own batch.
  // rule-policy: technical cohorts-keep-place 2026-12-10 owner (COHORTS-KEEP-PLACE): where the page opens; layout only, no configurable value.
  const placeAtLoad = useRef(readAddress(owns.current));
  const [pickCourse, setPickCourse] = useState(() => placeAtLoad.current.get("course") ?? "");
  const [courseQuery, setCourseQuery] = useState("");
  // INTAKE-COLUMNS (owner, 2026-12-02: "make the intakes vertical, the batches vertical, and the last column last"): Courses | Intakes | Batches |
  // the chosen batch (or the intake's full calendar), each a column; the chosen intake per course and the chosen item per intake.
  const [pickIntake, setPickIntake] = useState<Record<string, "coe" | "voe">>(() => {
    const q = placeAtLoad.current, c = q.get("course"), side = q.get("side");
    return c && (side === "coe" || side === "voe") ? { [c]: side } : {};
  });
  // BATCH-DETAIL-BELOW (owner, 2026-12-02: "show the full detail of Regular or Catch-up properly"): the chosen batch (Regular first) or the
  // full calendar shows in full width under the Intakes and Batches columns.
  const [pickItem, setPickItem] = useState<Record<string, string>>(() => {
    const q = placeAtLoad.current, g = q.get("group"), item = q.get("item");
    return g && item ? { [g]: item } : {};
  });
  // ADD-STUDENT (owner, 2026-12-02: "allow me to add a student in the Regular and Catch-up batch with + Add student, showing who is waiting").
  const [openTab, setOpenTab] = useState<"units" | "students">("units");
  // BATCH-FILTER (owner, 2026-12-02: "once the student is finished with a catch-up batch, take it off this view; show it under All only; allow
  // searching batch names").
  const [showAllBatches, setShowAllBatches] = useState(false);
  const [batchQuery, setBatchQuery] = useState("");
  // BATCH-AT-FIRST-STUDENT (owner 2026-12-11, replaces ADD-BATCH-POPUP and PARALLEL-BATCHES here): no batch is made on its own; a Regular /
  // PreReq batch is made when its first student is assigned (Assign), the next Regular batch when every one is full.
  const [pendingName, setPendingName] = useState<{ group: string; name: string } | null>(null);
  // ENROL-ACTIVATE-OR-CREATE (owner, 2026-12-07) / BATCH-AT-FIRST-STUDENT: an old ?newBatch=<course>&cal=<coe|voe> link shows the course side;
  // its batch is made with the first student assigned there.
  const askedNew = useRef(false);
  useEffect(() => {
    if (askedNew.current || !cohortGroups.length || !courses.length) return;
    const q = readAddress(owns.current);
    const courseId = q.get("newBatch"); const cal = q.get("cal") === "voe" ? "voe" : "coe";
    if (!courseId) return;
    askedNew.current = true;
    setPickCourse(courseId); setPickIntake((m) => ({ ...m, [courseId]: cal }));
  }, [cohortGroups, courses]);
  // AUTO-PARALLEL-BATCH (owner 2026-12-08): "Add batch" (the dashboard's "Regular batches full" opens /admin/lms/cohorts?addBatch=<intake side>)
  // shows the suggested extra Regular batch in the Week preview; nothing is made until "Create batch".
  // rule-policy: technical auto-parallel-batch 2026-12-08 owner (AUTO-PARALLEL-BATCH): the extra batch's week suggested from the first batch and the course's links; no configurable value.
  const [addBatchFor, setAddBatchFor] = useState<string | null>(null);
  const askedAdd = useRef(false);
  useEffect(() => {
    if (askedAdd.current || !cohortGroups.length) return;
    const id = readAddress(owns.current).get("addBatch");
    if (!id) return;
    askedAdd.current = true;
    const g = cohortGroups.find((x) => x.id === id);
    if (!g) { setError("That intake was not found."); return; }
    setPickCourse(g.courseId); setPickIntake((m) => ({ ...m, [g.courseId]: g.calendar })); setAddBatchFor(g.id);
  }, [cohortGroups]);
  const closeAddBatch = () => {
    setAddBatchFor(null);
    if (!ownsAddress) return;
    const q = new URLSearchParams(window.location.search);
    if (q.has("addBatch")) { q.delete("addBatch"); window.history.replaceState(window.history.state, "", `${window.location.pathname}${q.toString() ? `?${q}` : ""}`); }
  };
  /** The batch of that type the step just made in the intake side gets the typed name. */
  const nameNew = async (group: string, type: string, name: string) => {
    // rule-policy: technical add-batch-popup 2026-12-02 owner (ADD-BATCH-POPUP): the new batch's kind and name; the server checks it. No configurable value.
    const { data } = await supabase.from("intake_batches").select("id,name").eq("group_id", group).eq("cohort_type", type).is("archived_at", null).order("created_at", { ascending: false }).limit(1);
    const row = (data ?? [])[0] as { id: string; name: string | null } | undefined;
    if (!row || !name.trim() || row.name === name.trim()) return null;
    const { error: e } = await supabase.rpc("batch_rename", { p_batch: row.id, p_name: name.trim() });
    return e ? e.message : null;
  };
  // SHRINK-COLUMNS (owner, 2026-12-02: "allow me to shrink all verticals"): Courses, Intakes and Batches fold to a thin strip; remembered.
  // BATCH-DETAIL-TABS (owner, 2026-12-03: "two views with a button: Session weekly timetable and Sessions delivered, not one after the other").
  // ROLLING-BATCH-VIEW (owner, 2026-12-11: "In place of this make student in batch with other changes"): the weekly timetable (first, default),
  // Students in batch (in place of Sessions delivered, which opens from its button in a drawer) and the unit calendar.
  // (owner 2026-12-11: "Now next making no sense remove it also and make session weekly timetable default and first on screen")
  // BATCH-RESCHEDULE (owner 2026-12-14: "build calendar on Cohorts"): the batch's classes calendar is the first view.
  const [detailView, setDetailView] = useState<"classes" | "students" | "week" | "calendar">(() => {
    const v = placeAtLoad.current.get("view");
    return v === "students" || v === "delivered" ? "students" : v === "calendar" || v === "week" ? v : "classes";
  });
  const [deliveryOf, setDeliveryOf] = useState<{ id: string; title: string } | null>(null);
  // COHORTS-VIEWS (owner 2026-12-11: "maintain current view also and add other views too"): Columns (this page as it was) stays the default;
  // Board, Timeline and Table show the same batches another way. Kept in the address (?layout=) and remembered on this browser; in the
  // Students list's batch drawer (focusBatch / embedded) only Columns.
  // rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): which layout the page shows; layout only, no configurable value.
  const [layout, setLayoutState] = useState<CohortsLayout>(() => readLayout(ownsAddress));
  const setLayout = (v: CohortsLayout) => { setLayoutState(v); if (owns.current) saveLayout(v); };
  // BATCH-STUDENTS-POPUP (owner, 2026-12-03): the student count on a batch opens its students and their enrolment view.
  const [studentsOf, setStudentsOf] = useState<{ id: string; title: string } | null>(null);
  // COHORTS-DEFAULT-VIEW (owner 2026-12-10: "make this the default view, don't open all"): the page always opens with Courses shown and the
  // CoE / VoE and Batches columns folded to strips, next to the batch; a column opened stays open until the page is left.
  // rule-policy: technical cohorts-default-view 2026-12-10 owner (COHORTS-DEFAULT-VIEW): layout only, no configurable value.
  const [shrunk, setShrunk] = useState<{ courses?: boolean; intakes?: boolean; batches?: boolean }>({ intakes: true, batches: true });
  // SHRINK-ALL (owner, 2026-12-02: "minimising one minimises its parent and grandparents too"): Batches folds Intakes and Courses with it.
  const shrink = (k: "courses" | "intakes" | "batches", v: boolean) => setShrunk((m) => {
    const up = !v ? [k] : k === "batches" ? ["batches", "intakes", "courses"] : k === "intakes" ? ["intakes", "courses"] : ["courses"];
    const next = { ...m, ...Object.fromEntries(up.map((x) => [x, v])) };
    return next;
  });
  // ROLLING-BATCH-VIEW (2026-12-11): on a phone a folded column is one short row, not a tall strip.
  const strip = (label: string, open: () => void) => <button type="button" onClick={open} title={`Show ${label}`} aria-label={`Show ${label}`}
    className="flex w-full flex-row items-center gap-2 rounded-xl border border-background-200 bg-background-50 px-3 py-2 text-left shadow-sm hover:bg-background-100 lg:min-h-[12rem] lg:w-auto lg:flex-col lg:px-0">
    <i className="ri-arrow-right-s-line text-lg text-foreground-600" aria-hidden="true" />
    <span className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500 lg:[writing-mode:vertical-rl]">{label}</span>
  </button>;
  const foldBtn = (k: "courses" | "intakes" | "batches") => <button type="button" onClick={() => shrink(k, true)} title="Shrink this column" aria-label={`Shrink ${k}`}
    className="rounded p-0.5 text-foreground-400 hover:bg-background-100 hover:text-foreground-700"><i className="ri-arrow-left-s-line" aria-hidden="true" /></button>;
  const [ready, setReady] = useState<Record<string, boolean> | null>(null);
  // PREREQ-BATCH-AUTO (owner, 2026-11-30): a Prerequisite batch only for a course with prerequisite units.
  const [hasPrereq, setHasPrereq] = useState<Record<string, boolean>>({});
  // IMPORTED-INTAKE (owner, 2026-12-01): students imported from aXcelerate go to the course's Imported cohort / intake.
  const [importWaiting, setImportWaiting] = useState<Record<string, number>>({});
  const [enrolOpts, setEnrolOpts] = useState<EnrolOptions | null>(null);
  const [placing, setPlacing] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // LOADING-STATES (owner 2026-12-03): skeleton until the batches and the course list have loaded; "No batches yet" only after that.
  const [loadState, setLoadState] = useState<"loading" | "done" | "failed">("loading");
  // COHORTS-KEEP-PLACE: write the place into the address (replace, so Back still leaves the page) once the page has loaded.
  useEffect(() => {
    if (!ownsAddress || loadState !== "done") return;
    const q = new URLSearchParams(window.location.search);
    const put = (k: string, v: string | undefined) => { if (v) q.set(k, v); else q.delete(k); };
    // the course: the one picked, else the one of a picked batch; the side: the one picked, else the default (CoE when it has one)
    const course = pickCourse || cohortGroups.find((x) => pickItem[x.id])?.courseId || "";
    const has = (cal: "coe" | "voe") => cohortGroups.some((x) => x.courseId === course && x.calendar === cal);
    const side = course ? pickIntake[course] ?? (has("coe") || !has("voe") ? "coe" : "voe") : undefined;
    const grp = course && side ? cohortGroups.find((x) => x.courseId === course && x.calendar === side) : undefined;
    put("course", course || undefined); put("side", side); put("group", grp?.id); put("item", grp ? pickItem[grp.id] : undefined);
    put("view", detailView === "classes" ? undefined : detailView);
    // a one-time link (?batch=, ?newBatch=) has done its job once the admin moves on
    if (course) { q.delete("batch"); q.delete("newBatch"); q.delete("cal"); }
    const now = window.location.pathname + window.location.search + window.location.hash;
    const next = window.location.pathname + (q.toString() ? "?" + q.toString() : "") + window.location.hash;
    if (next !== now) window.history.replaceState(window.history.state, "", next);
  }, [ownsAddress, loadState, pickCourse, pickIntake, pickItem, detailView, cohortGroups]);
  const [coursesLoaded, setCoursesLoaded] = useState(false);

  const load = useCallback(async () => {
    // COHORTS-FAST-OPEN (owner 2026-12-09: "it takes a lot of time, the user can think nothing is running"): the enrol options (slow on
    // hosted) load on their own; the batches show as soon as they are read.
    void supabase.rpc("intake_enrol_options").then((eo) => setEnrolOpts(eo.error ? null : eo.data as EnrolOptions));
    const [{ data, error: e }, g, w] = await Promise.all([supabase.rpc("cohorts_overview"), supabase.rpc("cohort_groups_overview"), supabase.rpc("imported_waiting")]);
    setImportWaiting(w.error ? {} : (w.data ?? {}) as Record<string, number>);
    // rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): finished catch-up batches closed and listed; no configurable value.
    if (!liveReload.current) await supabase.rpc("catch_up_close_finished");
    const fin = await supabase.rpc("catch_up_finished_ids");
    FINISHED_CATCH_UPS = new Set(((fin.data ?? []) as string[]));
    if (e || g.error) { setError((e ?? g.error)?.message ?? "Intake / Batches did not load."); setLoadState((s) => s === "done" ? s : "failed"); return; }
    setRows((data ?? []) as Cohort[]);
    // RESOURCE-CALENDAR (owner 2026-12-03): "Open batch" from the Resource calendar opens /admin/lms/cohorts?batch=<id> on that batch.
    // rule-policy: technical resource-calendar 2026-12-03 owner (RESOURCE-CALENDAR): a link straight to a batch; no configurable value.
    const want = focus.current ?? readAddress(owns.current).get("batch");
    const hit = want ? ((data ?? []) as Cohort[]).find((r) => r.id === want) : undefined;
    if (hit && !liveReload.current) { if (hit.courseId) setPickCourse(hit.courseId); if (hit.courseId && hit.calendar) setPickIntake((m) => ({ ...m, [hit.courseId!]: hit.calendar! }));
      // STUDENTS-BATCH-DRAWER (owner, 2026-12-07: "don't open this popup in the drawer by default, without the user clicking"): in the drawer the
      // batch's course and intake are shown; its window opens only when the batch is clicked.
      // rule-policy: technical students-batch-drawer 2026-12-07 owner (STUDENTS-BATCH-DRAWER): a batch chip on the Students list opens the batch in a drawer over the list; layout only, no configurable value.
      if (!focus.current) setSelected(hit.id); }
    const list = (g.data ?? []) as CohortGroup[];
    setCohortGroups(list);
    setLoadState("done");
    const needs = await Promise.all(list.map(async (x) => [x.id, ((await supabase.rpc("cohort_catch_up_needed", { p_group: x.id })).data ?? []) as CatchUpNeed[]] as const));
    setCatchNeed(Object.fromEntries(needs));
    const cals = await Promise.all(list.map(async (x) => [x.id, ((await supabase.rpc("cohort_group_calendar", { p_group: x.id })).data ?? null) as IntakeCalendar | null] as const));
    setCalendars(Object.fromEntries(cals.filter(([, c]) => c)) as Record<string, IntakeCalendar>);
  }, []);
  const loadCourses = useCallback(() => {
    void rto<RtoCourse[]>("course_list").then(async (list) => {
      setCourses(list);
      // Ready for a regular cohort: a CoE or VoE master calendar saved and that week booked (weekly / daily timetable).
      const out: Record<string, boolean> = {};
      const pres: Record<string, boolean> = {};
      await Promise.all(list.map(async (x) => {
        // INTAKES-ONLY-AFTER-SETUP (owner 2026-12-01): offered only when the whole setup wizard is finished (both calendars, both
        // batch weeks, the PreReq calendars when needed); it used to be enough for one calendar to have its week.
        const [rd, pre] = await Promise.all([
          supabase.rpc("course_setup_ready", { p_course: x.id }),
          supabase.rpc("course_prereq_units", { p_course: x.id }),
        ]);
        out[x.id] = rd.data === true;
        pres[x.id] = ((pre.data as unknown[] | null) ?? []).length > 0;
      }));
      setReady(out);
      setHasPrereq(pres);
      setCoursesLoaded(true);
    }).catch(() => { setReady((r) => r ?? {}); setCoursesLoaded(true); });
  }, []);
  useEffect(() => {
    void load();
    rto<{ rtoManager: boolean; admin: boolean }>("me").then((me) => setCanManage(me.rtoManager || me.admin)).catch(() => undefined);
    loadCourses();
  }, [load, loadCourses]);
  useDataChanged(() => {
    liveReload.current = true;
    void load().finally(() => { liveReload.current = false; });
    loadCourses();
    setStaffTick((t) => t + 1);
  });
  const current = rows.find((r) => r.id === selected) ?? null;
  const remove = async (c: Cohort): Promise<string> => {
    setError(""); setNotice("");
    const { error: e } = await supabase.rpc("cohort_delete", { p_cohort: c.id });
    if (e) return e.message;
    if (selected === c.id) setSelected("");
    setNotice(`${c.name} was removed.`);
    await load();
    return "";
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
  // FOLDED (owner 2026-12-01: "always minimize"): a course opens only when clicked.
  // An intake's batches, all its catch-up batches included (an intake can have several): they are not "older batches" (owner, 2026-12-01:
  // Himani's second catch-up batch showed under Older batches as if it were outside the course).
  const grouped = useMemo(() => new Set(cohortGroups.flatMap((g) => [...Object.values(g.batches), ...(g.catchUps ?? [])].filter(Boolean) as string[])), [cohortGroups]);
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
    if (placed) setNotice(`${placed} of ${r.students} imported student${r.students === 1 ? "" : "s"} placed in the Imported cohort.`);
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
  /** Removes one intake with its batches; returns the refusal, if any (the caller shows it). */
  const removeGroup = async (g: CohortGroup): Promise<string> => {
    const { error: e } = await supabase.rpc("cohort_group_delete", { p_group: g.id });
    return e ? `${g.name}: ${e.message}` : "";
  };
  /** A cohort: its three batches side by side; units are added to its Prerequisite and Catch-up batches. */
  // INTAKE-CARDS (owner, 2026-12-01: "two intakes, one regular and one imported, each with its 3 batches inside, and make them shrinkable"):
  // an intake is a card that folds; open, it always shows its Regular, Prerequisite and Catch-up batches side by side.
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
  // COURSE-GO-LIVE-REPORT (owner 2026-12-01: "after the wizard finished we need to create the intakes and batches"): after creating, the
  // course's go-live check says what is still missing (for example a CoE batch week never saved), with Continue setup.
  const [stillMissing, setStillMissing] = useState<{ courseId: string; code: string; missing: string[] } | null>(null);
  // LAND-ON-INTAKES (owner 2026-12-01): the setup wizard ends here and passes on whether the course went live.
  const landed = (useLocation().state ?? null) as { goLive?: { courseId: string; code: string; active: boolean; missing: string[] } } | null;
  useEffect(() => {
    const g = landed?.goLive;
    // rule-policy: technical land-on-intakes 2026-12-01 owner (LAND-ON-INTAKES): message after the setup wizard; fixed, no configurable value.
    if (!g) return;
    if (g.active) setNotice(`${g.code} is set up and live: its batches are ready and students can be enrolled.`);
    else setStillMissing({ courseId: g.courseId, code: g.code, missing: g.missing.length ? g.missing : ["The course could not be made live."] });
    window.history.replaceState({}, "");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the wizard hands over
  }, []);
  const onboard = async (courseId: string, code: string) => {
    setOnboarding(courseId); setError(""); setNotice(""); setStillMissing(null);
    const { data, error: e } = await supabase.rpc("intake_onboard", { p_course: courseId });
    setOnboarding("");
    if (e) { setError(e.message); return; }
    const r = data as { created: { calendar: string; start: string }[]; skipped: { calendar: string; reason: string }[] };
    setNotice(r.created.length ? `${code}: ${r.created.map(c => `${c.calendar.toUpperCase()} batches from ${fmt(c.start)}`).join(" and ")} created.`
      + (r.skipped.filter(s => s.reason !== "has an intake").map(s => ` ${s.calendar.toUpperCase()}: ${s.reason}.`).join(""))
      : `${code}: nothing to create (${r.skipped.map(s => `${s.calendar.toUpperCase()} ${s.reason}`).join(", ")}).`);
    const live = await supabase.rpc("course_go_live", { p_course: courseId });
    const report = (live.data ?? null) as { active?: boolean; missing?: string[] } | null;
    // rule-policy: technical course-go-live-report 2026-12-01 owner (COURSE-GO-LIVE-REPORT): report after creating the intakes; fixed, no configurable value.
    if (report && !report.active && report.missing?.length) setStillMissing({ courseId, code, missing: report.missing });
    else if (report?.active) setNotice((n) => `${n} ${code} is live: students can be enrolled.`);
    await load();
  };
  const [addingCatchUp, setAddingCatchUp] = useState("");
  const addCatchUp = async (g: CohortGroup) => {
    setAddingCatchUp(g.id); setError(""); setNotice("");
    const { data, error: e } = await supabase.rpc("catch_up_batch_create", { p_group: g.id, p_name: null });
    setAddingCatchUp("");
    if (e) { setError(e.message); return; }
    // CATCH-UP-REUSE (owner, 2026-12-01): an empty catch-up batch is filled first; no second empty one is made.
    const made = data as { name: string; reused?: boolean };
    setNotice(made.reused ? `${made.name} is still empty: use it first (+ Unit on its row). A new catch-up batch is made once it has units.` : `${made.name} added to ${g.name}.`);
    await load();
  };
  /** An intake side's full calendar (units in master calendar order, each student's progress). */
  const calendarBlock = (g: CohortGroup, label?: string, always = false) => calendars[g.id] ? (() => {
        const cal = calendars[g.id];
        const show = always || (calOpen[g.id] ?? !!g.imported);
        const TYPE_LABEL: Record<string, string> = { regular: "Regular", prerequisite: "Prerequisite", catch_up: "Catch-up" };
        const tone: Record<string, string> = { finished: "bg-green-100 text-green-800", placed: "bg-primary-100 text-primary-800", missing: "bg-red-100 text-red-800" };
        return <div className="border-t border-background-200 px-3 pb-3">
          <button type="button" aria-expanded={show} disabled={always} onClick={() => setCalOpen((c) => ({ ...c, [g.id]: !show }))} className="flex w-full items-center gap-2 py-2 text-left">
            {/* // rule-policy: technical intake-calendar-tabs 2026-12-02 owner (INTAKE-CALENDAR-TABS): heading display only; no configurable value. */}
            {always ? <span className={`rounded px-1.5 py-0.5 text-[11px] font-bold text-white ${g.calendar === "coe" ? "bg-primary-600" : "bg-sky-700"}`}>{label}</span>
              : <i className={`ri-arrow-right-s-line text-lg text-foreground-500 transition ${show ? "rotate-90" : ""}`} aria-hidden="true" />}
            <span className="text-sm font-semibold text-foreground-900">{always ? "Full calendar" : label ? `${label} full calendar` : "Full calendar"}</span>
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
                <th className="px-2 py-1.5">#</th><th className="px-2 py-1.5">Unit</th><th className="px-2 py-1.5">In these batches</th><th className="px-2 py-1.5">Next run (master calendar)</th>
                {cal.students.map((st) => <th key={st.enrolmentId} className="px-2 py-1.5 normal-case">{st.name}</th>)}
              </tr></thead>
              <tbody>{cal.units.map((u) => <tr key={u.unitId} className="border-t border-background-100 align-top">
                <td className="px-2 py-1.5 tabular-nums text-foreground-500">{u.order}</td>
                <td className="px-2 py-1.5"><b>{u.code}</b><div className="text-[11px] text-foreground-500">{u.name}</div></td>
                <td className="px-2 py-1.5">{u.intake?.length ? u.intake.map((x, i) => <div key={i}>{fmt(x.start)} – {fmt(x.end)} <span className="text-foreground-500">({TYPE_LABEL[x.type] ?? x.type})</span><InheritSign sign={groupSigns[g.id]?.[`${u.unitId}|${x.start}`]} /></div>) : <span className="text-foreground-400">Not in these batches</span>}</td>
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
  })() : null;
  // ONE-INTAKE-TWO-BATCHES (owner, 2026-12-01: "we should see the CoE batch and the VoE batch; the intake name is coming as the batch name"):
  // a course shows ONE intake card holding its CoE batch and VoE batch side by side (each the Regular batch of that calendar's intake),
  // the Prerequisite batches when the course has prerequisite units, and the Catch-up batches. A side not set up yet says what it needs.
  // ASSIGN-POPUP (owner 2026-12-01: "click '1 to assign': a popup to choose the PreReq batch, then the Regular batch from it, and Assign batch"):
  // the course's Students to assign cards in a popup; the intake stays as it is.
  const [assignFor, setAssignFor] = useState<string | null>(null);
  const [assignError, setAssignError] = useState("");
  const openAssign = (courseId: string) => { setAssignError(""); setAssignFor(courseId); };
  // ASSIGN-ON-BATCH (owner 2026-12-11: "move 1 to assign to the Regular batch, saying Assign and activate; by one click a popup comes saying the
  // student will be assigned this schedule"): the Regular batch card has the button; with one student it opens Add to batch at Confirm
  // (the batch's week, units and PreReq), with more the student is picked first.
  // rule-policy: technical assign-on-batch 2026-12-11 owner (ASSIGN-ON-BATCH): the existing Add to batch steps from the batch card; no configurable value.
  // REGULAR-NAMES-MANUAL (owner 2026-12-15): "+ Regular batch" makes a Regular batch by hand on the master calendar.
  // rule-policy: technical regular-names-manual 2026-12-15 owner (REGULAR-NAMES-MANUAL): drawer state only; no configurable value.
  const [newReg, setNewReg] = useState<NewBatchSpec | null>(null);
  const [quick, setQuick] = useState<{ batchId: string; batchName: string; courseId: string; cal: "coe" | "voe"; studentId: string | null } | null>(null);
  const quickList = (courseId: string, cal: "coe" | "voe") => (enrolOpts?.students ?? []).filter((x) => x.courses.includes(courseId)
    && (x.chosen?.[courseId]?.calendar ?? x.calendar) === cal && !x.missing.length);
  // BATCH-AT-FIRST-STUDENT (owner 2026-12-11): "Add batch" (and the dashboard's "Regular batches full" link, ?addBatch=<intake side>) opens
  // Assign for that side: the next student assigned gets the next Regular batch, with the trainer and room picked then.
  // rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): the next batch comes with the next student; no configurable value.
  useEffect(() => {
    if (!addBatchFor || !enrolOpts) return;
    const g = cohortGroups.find((x) => x.id === addBatchFor);
    closeAddBatch();
    if (!g) return;
    const cal = g.calendar === "voe" ? "voe" : "coe";
    const l = quickList(g.courseId, cal);
    if (!l.length) { setNotice("Nobody is waiting for this intake: its next Regular batch is made when the next student is assigned."); return; }
    setQuick({ batchId: g.batches.regular ?? "", batchName: `${g.name} (next Regular batch)`, courseId: g.courseId, cal, studentId: l.length === 1 ? l[0].studentId : null });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per Add batch click / link, when the students to assign have loaded
  }, [addBatchFor, enrolOpts]);
  const quickStart = (st: EnrolStudent, courseId: string, cal: "coe" | "voe") => {
    const side = enrolOpts?.sides.find((x) => x.courseId === courseId && x.calendar === cal);
    const today = new Date().toISOString().slice(0, 10);
    const pres = side?.hasPrereq ? side.prereqStarts : [];
    const preFor = (d: string) => pres.find((x) => x.target === d && x.date >= today);
    const regs = (side?.regularStarts ?? []).filter((x) => x.date >= today && (!pres.length || !!preFor(x.date)));
    const reg = regs.find((x) => x.date === st.chosen?.[courseId]?.start) ?? regs[0];
    return { regular: reg?.date ?? null, prereq: reg ? preFor(reg.date)?.date ?? null : null };
  };
  const intakeCard = (courseId: string, code: string, list: CohortGroup[]) => {
    const coe = list.find((x) => x.calendar === "coe"), voe = list.find((x) => x.calendar === "voe");
    const sides = [coe, voe].filter((x): x is CohortGroup => !!x);
    const batchOf = (g: CohortGroup, t: CohortType) => rows.find((r) => r.id === g.batches[t]);
    const members = sides.reduce((n, g) => n + TYPES.reduce((m, t) => m + (batchOf(g, t.id)?.members ?? 0), 0), 0);
    const missing = (cal: "coe" | "voe") => <div className="space-y-2 text-xs">
      <p className="rounded border border-dashed border-amber-300 bg-amber-50 p-2 text-amber-900">Not set up yet: it needs the {cal === "coe" ? "CoE" : "VoE"} master calendar and the {cal === "coe" ? "CoE" : "VoE"} batch week: its classes, rooms, trainers and times.</p>
      {canManage ? <div className="flex flex-wrap gap-1">
        <Link to={`/admin/lms/courses?course=${encodeURIComponent(courseId)}&setup=1`} className="rounded bg-primary-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-primary-700">Finish setup</Link>
        <button type="button" disabled={onboarding === courseId} onClick={() => void onboard(courseId, code)} className="rounded border border-background-300 bg-background-50 px-2 py-0.5 text-[11px] font-semibold text-primary-700 hover:bg-background-100 disabled:opacity-50">{onboarding === courseId ? "Creating…" : `Create the ${cal === "coe" ? "CoE" : "VoE"} batch`}</button>
      </div> : null}
    </div>;
    const rollAll = async () => { for (const g of sides) await rollForward(g); };
    // NO-ORPHANS (owner, 2026-12-01: "deleting the intake must delete its sub-batches too"): the intake's batches go with it (cohort_group_delete),
    // and so do the course's leftover batches outside any intake that nobody is in.
    // REMOVE-ALL-ERRORS (owner 2026-12-03, hosted e2e finding): every refusal is shown (it was ignored), with what was removed.
    const removeAll = async () => {
      setError(""); setNotice("");
      const refused: string[] = [], removed: string[] = [];
      for (const g of sides) { const why = await removeGroup(g); if (why) refused.push(why); else removed.push(g.name); }
      for (const r of rows.filter((x) => x.courseId === courseId && !grouped.has(x.id) && !x.members)) {
        const { error: e } = await supabase.rpc("cohort_delete", { p_cohort: r.id });
        if (e) refused.push(`${r.name}: ${e.message}`); else removed.push(r.name);
      }
      if (removed.length) setNotice(`Removed: ${removed.join(", ")}.`);
      if (refused.length) setError(`Not removed: ${refused.join(" · ")}`);
      await load();
    };
    const cal = pickIntake[courseId] ?? (coe || !voe ? "coe" : "voe");
    const g = cal === "coe" ? coe : voe;
    const name = cal === "coe" ? "CoE" : "VoE";
    const catchUps = g ? (g.catchUps ?? (g.batches.catch_up ? [g.batches.catch_up] : [])).map((id) => rows.find((r) => r.id === id)).filter((x): x is Cohort => !!x) : [];
    const parallelOf = (x: CohortGroup, t: CohortType) => (x.parallels ?? []).filter((p) => p.type === t).map((p) => rows.find((r) => r.id === p.id)).filter((r): r is Cohort => !!r);
    // PREREQ-IS-ENROL-START (owner 2026-12-13: "We do have it enrollment also show start of prereq since that's start right"): a student of a
    // course with PreReq units starts with the PreReq, so the intake shows its first PreReq start as the enrolment start (the Regular start beside it).
    // rule-policy: technical prereq-is-enrol-start 2026-12-13 owner (PREREQ-IS-ENROL-START): display only; the first PreReq start before the Regular start; no configurable value.
    const enrolStart = (x: CohortGroup): string | null => {
      if (!hasPrereq[courseId]) return null;
      const first = [batchOf(x, "prerequisite"), ...parallelOf(x, "prerequisite")].map((c) => c?.start ?? "").filter(Boolean).sort()[0];
      return first && first < x.start ? first : null;
    };
    const lines: { c: Cohort | undefined; kind: string; follows: string }[] = g ? [
      { c: batchOf(g, "regular"), kind: "Regular", follows: `Master ${name} calendar` },
      ...parallelOf(g, "regular").map((c) => ({ c, kind: "Regular", follows: `Master ${name} calendar · own room and times` })),
      ...(hasPrereq[courseId] ? [{ c: batchOf(g, "prerequisite"), kind: "PreReq", follows: `Master ${name} PreReq calendar` }] : []),
      ...parallelOf(g, "prerequisite").map((c) => ({ c, kind: "PreReq", follows: `Master ${name} PreReq calendar · own room and times` })),
      ...catchUps.map((c) => ({ c, kind: "Catch-up", follows: "Its own dates" })),
    ] : [];
    // rule-policy: technical cohorts-drawer-open 2026-12-07 owner (COHORTS-DRAWER-OPEN): the drawer opens on the clicked batch; everything stays clickable; layout only, no configurable value.
    const item = g ? (pickItem[g.id] && (pickItem[g.id] === "calendar" || lines.some((l) => l.c?.id === pickItem[g.id])) ? pickItem[g.id] : locked && lines.some((l) => l.c?.id === locked) ? locked : lines.find((l) => l.c)?.c?.id ?? "calendar") : "";
    const studentsOf = (c: Cohort) => Math.max(c.members, activity[c.id]?.students ?? 0);
    // rule-policy: technical new-batch-when-full 2026-12-07 owner (NEW-BATCH-WHEN-FULL): a new batch only once every active Regular / PreReq batch of the side is full; seats as shown (Allowed / Filled); no configurable value.
    const freeSeats = lines.filter((l) => l.c && l.c.type !== "catch_up" && !inactive[l.c.id] && (seats[l.c.id]?.filled ?? l.c.members) < (seats[l.c.id]?.allowed ?? 10)).map((l) => l.c!.name || l.kind);
    // REGULAR-WITH-PREREQ (owner 2026-12-15): the new-batch form in the detail panel, for a Regular or a PreReq batch of this side.
    // rule-policy: technical regular-with-prereq 2026-12-15 owner (REGULAR-WITH-PREREQ): what the form shows; the database checks the save; no configurable value.
    const openNew = (kind: "regular" | "prereq") => {
      if (!g) return;
      const regs = lines.filter((l) => l.c && l.c.type === "regular"), pres = lines.filter((l) => l.c && l.c.type === "prerequisite").map((l) => l.c!);
      const first = batchOf(g, "regular");
      const today = new Date().toISOString().slice(0, 10);
      const side = enrolOpts?.sides.find((x) => x.courseId === courseId && x.calendar === cal);
      const staffOf = (id: string) => `${batchStaff[id]?.trainer ? trainerNames[batchStaff[id]!.trainer!] ?? "A trainer" : "No trainer"} · ${batchStaff[id]?.room ? roomNames[batchStaff[id]!.room!] ?? "A room" : "No room"}`;
      setNewReg({ kind, groupId: g.id, courseId, cal, nextName: `R${regs.length + 1} (Regular)`, nextPreName: `P${pres.length + 1} (PreReq)`, nextCuName: `C${lines.filter((l) => l.c && l.c.type === "catch_up").length + 1} (Catch-up)`, first: !first,
        starts: (side?.regularStarts ?? []).filter((x) => x.date >= today).map((x) => ({ date: x.date, end: x.end, units: x.units })),
        beside: first ? { name: first.name || "R1 (Regular)", start: first.start ?? null, end: first.end ?? null } : undefined,
        hasPrereq: !!hasPrereq[courseId],
        preBatches: pres.filter((c) => !inactive[c.id]).map((c) => ({ id: c.id, name: c.name || "PreReq", start: c.start ?? null, end: c.end ?? null, staff: staffOf(c.id),
          seats: `${seats[c.id]?.filled ?? c.members}/${seats[c.id]?.allowed ?? 10} seats` })),
        preFrom: (side?.prereqStarts ?? []).find((x) => x.date >= today)?.date ?? "",
        regBatches: regs.map((l) => l.c!).map((c) => ({ id: c.id, name: c.name || "Regular", start: c.start ?? null, end: c.end ?? null, staff: staffOf(c.id),
          seats: `${seats[c.id]?.filled ?? c.members}/${seats[c.id]?.allowed ?? 10} seats${inactive[c.id] ? " · deactivated" : ""}` })) });
    };
    const on = (yes: boolean, side: "coe" | "voe") => `mb-1 flex w-full flex-col rounded-lg border-l-4 px-2 py-2 text-left ${yes ? (side === "coe" ? "border-primary-500 bg-primary-50" : "border-sky-600 bg-sky-50") : "border-transparent hover:bg-background-100"}`;
    const col = "rounded-xl border border-background-200 bg-background-50 shadow-sm";
    const head = "flex items-center justify-between gap-2 border-b border-background-200 px-3 py-2 text-xs font-semibold uppercase text-foreground-500";
    const tag = (side: "coe" | "voe") => <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold text-white ${side === "coe" ? "bg-primary-600" : "bg-sky-700"}`}>{side === "coe" ? "CoE" : "VoE"}</span>;
    // rule-policy: technical intake-columns 2026-12-02 owner (INTAKE-COLUMNS): column widths only; no configurable value.
    // DETAIL-RIGHT (owner, 2026-12-02: "intake a small vertical column, then batches, then the batch's detail: units plan, students").
    // rule-policy: technical shrink-columns 2026-12-02 owner (SHRINK-COLUMNS): column widths only; no configurable value.
    const grid = shrunk.intakes ? (shrunk.batches ? "lg:grid-cols-[40px_40px_minmax(0,1fr)]" : "lg:grid-cols-[40px_minmax(200px,250px)_minmax(0,1fr)]")
      : shrunk.batches ? "lg:grid-cols-[128px_40px_minmax(0,1fr)]" : "lg:grid-cols-[128px_minmax(200px,250px)_minmax(0,1fr)]";
    const hasRegular = !!(g && batchOf(g, "regular")), hasPre = !!(g && batchOf(g, "prerequisite"));
    return <div data-testid="cohort-group" className={`grid gap-3 ${grid} lg:items-start`}>
      {shrunk.intakes ? strip(`${code} · ${name}`, () => shrink("intakes", false)) : <div className={col}>
        <div className={head}><span>CoE / VoE</span>{foldBtn("intakes")}</div>
        <ul className="p-1.5">{(["coe", "voe"] as const).map((side) => {
          const x = side === "coe" ? coe : voe;
          // rule-policy: technical intake-columns 2026-12-02 owner (INTAKE-COLUMNS): student count shown on the intake; no configurable value.
          const n = x?.homeStudents ?? 0;
          return <li key={side} className="relative"><button type="button" aria-current={side === cal ? "true" : undefined} disabled={!!locked && side !== cal} title={locked && side !== cal ? "Only this batch's CoE / VoE can be shown here" : undefined} onClick={() => setPickIntake((m) => ({ ...m, [courseId]: side }))} className={`${on(side === cal, side)} ${locked && side !== cal ? "cursor-not-allowed opacity-40" : ""}`}>
            <span className="flex items-center gap-1.5">{tag(side)}<span className="text-sm font-semibold text-foreground-950">{code}</span></span>
            <span className="mt-0.5 text-[11px] leading-tight text-foreground-500">{x ? <>{enrolStart(x) ? <span data-testid="intake-enrol-start"><span className="font-semibold text-foreground-700">Starts {fmt(enrolStart(x))}</span> (PreReq)<br />Regular {fmt(x.start)}</span> : fmt(x.start)}<br />{n} student{n === 1 ? "" : "s"}</> : "Not set up yet"}</span>
          </button></li>;
        })}</ul>
        {canManage ? <div className="flex flex-col items-start gap-1 border-t border-background-200 px-2 py-2 text-[11px]">
          <button type="button" disabled={!!rolling} onClick={() => void rollAll()} title="Add the next cycles of the master calendars to the Regular and Prerequisite batches (18 months ahead)"
            className="font-semibold text-primary-700 hover:underline disabled:opacity-50"><i className="ri-repeat-line mr-1" aria-hidden="true" />{rolling ? "Adding cycles…" : "Keep running"}</button>
          {!members ? <button type="button" className="font-semibold text-red-700 hover:underline"
            onClick={() => { if (window.confirm(`Remove ${code} CoE and VoE with their batches? Nobody is in them; their classes are removed with them.`)) void removeAll(); }}><i className="ri-delete-bin-line mr-1" aria-hidden="true" />Remove CoE and VoE</button> : null}
        </div> : null}
      </div>}
      {shrunk.batches ? strip(`${name} batches`, () => shrink("batches", false)) : <div className={col}>
        <div className={head}><span className="flex items-center gap-1.5">{tag(cal)} Batches</span>
          <span className="flex items-center gap-1">
            {/* // rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): batch made with its first student, trainer and room picked then; no configurable value. */}
            {/* BATCH-AT-FIRST-STUDENT (owner 2026-12-11, replaces + Batch / NEW-BATCH-ALLOWED): a batch is made only when a student is assigned; with every
                Regular batch full, Add batch opens Assign and the next student gets the next batch (trainer and room picked then). */}
            {/* // rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): the next batch comes with the next student; no configurable value. */}
            {canManage && g && hasRegular && !freeSeats.length && quickList(courseId, cal).length ? <button type="button" onClick={() => setAddBatchFor(g.id)} data-testid="add-batch" title="Every Regular batch is full: assign the next student and their batch is made"
              className="rounded-md bg-primary-600 px-2 py-0.5 text-[11px] font-semibold normal-case text-white hover:bg-primary-700">Add batch</button> : null}
            {/* // rule-policy: technical regular-names-manual 2026-12-15 owner (REGULAR-NAMES-MANUAL): a Regular batch made by hand on the master calendar; no configurable value. */}
            {/* // rule-policy: technical regular-with-prereq 2026-12-15 owner (CREATE-BATCH-TYPES): one Create batch, the type picked in the form; no configurable value. */}
            {canManage && g ? <button type="button" data-testid="create-batch" title="Make a Regular, PreReq or Catch-up batch now, before any student (it starts deactivated)"
              onClick={() => openNew("regular")} className="rounded-md border border-primary-300 bg-white px-2 py-0.5 text-[11px] font-semibold normal-case text-primary-700 hover:bg-primary-50"><i className="ri-add-line" aria-hidden="true" />Create batch</button> : null}
            {foldBtn("batches")}</span></div>
        {g ? (() => {
          // rule-policy: technical batch-deactivate 2026-12-06 owner (BATCH-DEACTIVATE): Active hides deactivated and finished batches; All shows them. No configurable value.
          const finishedN = lines.filter((l) => l.c && (endedCatchUp(l.c) || inactive[l.c.id])).length;
          return <div className="flex items-center gap-1.5 border-b border-background-200 px-2 py-1.5">
            <input type="search" value={batchQuery} onChange={(e) => setBatchQuery(e.target.value)} placeholder="Search batches…" aria-label="Search batches"
              className="min-w-0 flex-1 rounded-md border border-background-300 bg-white px-2 py-1 text-xs" />
            <div role="group" aria-label="Show" className="inline-flex shrink-0 overflow-hidden rounded-md border border-background-300 text-[11px] font-semibold">
              {([[false, "Active"], [true, `All${finishedN ? ` (${finishedN})` : ""}`]] as const).map(([v, label]) => <button key={String(v)} type="button" aria-pressed={showAllBatches === v}
                title={v ? "Deactivated and finished batches too" : "Without deactivated and finished batches"} onClick={() => setShowAllBatches(v)}
                className={`px-2 py-0.5 ${showAllBatches === v ? "bg-primary-600 text-white" : "bg-white text-foreground-700 hover:bg-background-100"}`}>{label}</button>)}
            </div>
          </div>;
        })() : null}
        {!g ? <div className="p-2">{missing(cal)}</div> : <ul className="p-2">
          {lines.filter((l) => (showAllBatches || !(l.c && (endedCatchUp(l.c) || inactive[l.c.id])))
            && (!batchQuery.trim() || `${l.kind} ${l.c?.name ?? ""} ${l.c?.unitCode ?? ""}`.toLowerCase().includes(batchQuery.trim().toLowerCase()))).map(({ c, kind, follows }, i) => !c ? <li key={kind + i} className="px-3 py-2.5 text-sm text-foreground-600" data-testid="batch-not-made">
              {/* // rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): the side without a batch shows its next start and who waits; Assign makes the batch. No configurable value. */}
              <span className="block font-semibold text-foreground-800">{kind}: made with its first student</span>
              <span className="block text-xs text-foreground-500">{kind === "Regular" && g.nextStart ? `Next possible start ${fmt(g.nextStart)}` : kind === "Regular" ? "No start ahead on the master calendar" : "Made with the first student who needs the PreReq"}
                {" · "}{quickList(courseId, cal).length} waiting</span>
              {canManage && quickList(courseId, cal).length ? <button type="button" data-testid="batch-not-made-assign"
                onClick={() => { const l = quickList(courseId, cal); setQuick({ batchId: "", batchName: `${g.name} (new ${kind} batch)`, courseId, cal, studentId: l.length === 1 ? l[0].studentId : null }); }}
                className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-600"><i className="ri-user-add-line" aria-hidden="true" />Assign</button> : null}</li>
            : <li key={c.id} className="relative">
            {/* // rule-policy: technical batch-deactivate 2026-12-06 owner (BATCH-DEACTIVATE): the card's status (top right) is the Active / Deactivated drop-down; the server checks it. */}
            {/* COHORTS-COMPACT-STATUS (owner, 2026-12-07: "decrease size"): the batch status drop-down is a fixed small width, so the batch name shows. */}
            <span className="absolute right-8 top-2 z-10 flex items-center gap-0.5">
              {/* BATCH-UNIT-CYCLES (owner, 2026-12-06): the small calendar icon opens the batch's units by cycle. */}
              <button type="button" title="Units by cycle" aria-label={`Units by cycle: ${c.name || kind}`} onClick={() => setCyclesOf(c)} data-testid="batch-cycles-icon"
                className="rounded-md p-1 text-foreground-500 hover:bg-primary-50 hover:text-primary-700"><i className="ri-calendar-2-line" aria-hidden="true" /></button>
              {/* DELETE-BATCH (owner 2026-12-15: "Allow me to delete batches"): an empty batch is removed from its card (cohort_delete: nobody in it,
                  no attendance, not a PreReq batch a Regular batch still uses; its unused classes go with it). */}
              {/* // rule-policy: technical regular-with-prereq 2026-12-15 owner (DELETE-BATCH): only an empty batch; the database checks it; no configurable value. */}
              {/* BATCH-DELETE-ALWAYS (owner 2026-12-15: "allow me to delete batch too"): the bin is on every batch; with students in it, it is greyed
                  and says why (the database keeps a batch with students, placements or attendance); otherwise a drawer confirms first. */}
              {/* // rule-policy: technical batch-delete-always 2026-12-15 owner (BATCH-DELETE-ALWAYS): cohort_delete decides; no configurable value. */}
              {canManage ? <button type="button" disabled={!!studentsOf(c) || (c.type === "prerequisite" && !!followers[c.id]?.length)} title={studentsOf(c) ? `${studentsOf(c)} student${studentsOf(c) === 1 ? " is" : "s are"} in this batch (booked or enrolled): move or remove them first, then delete it.`
                  : c.type === "prerequisite" && followers[c.id]?.length ? `${followers[c.id].join(", ")} ${followers[c.id].length === 1 ? "follows" : "follow"} this PreReq batch: it feeds every Regular batch of its course and side, so it stays while they are live.` : "Delete this batch"}
                aria-label={`Delete ${c.name || kind}`} data-testid="batch-delete-icon" onClick={() => { setDelErr(""); setDelOf({ c, kind }); }}
                className="rounded-md p-1 text-foreground-400 hover:bg-red-50 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-foreground-400"><i className="ri-delete-bin-line" aria-hidden="true" /></button> : null}
              {/* // rule-policy: technical batch-own-calendar 2026-12-06 owner (BATCH-OWN-CALENDAR): units by cycle and the batch's own calendar; layout only, the server checks dates. */}
              {canManage && !endedCatchUp(c) ? statusSelect(c, studentsOf(c), true) : null}</span>
            <button type="button" aria-current={item === c.id ? "true" : undefined} onClick={() => setPickItem((m) => ({ ...m, [g.id]: c.id }))}
              className={`flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left ${item === c.id ? (cal === "coe" ? "bg-primary-50 ring-1 ring-primary-200" : "bg-sky-50 ring-1 ring-sky-200") : "hover:bg-background-100"} ${inactive[c.id] ? "opacity-60" : ""}`}>
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2"><span className="min-w-0 break-words text-sm font-semibold leading-tight text-foreground-950">{shortName(c) ?? kind}{c.type === "catch_up" && c.unitCode ? ` · ${c.unitCode}` : ""}</span>
                  {/* // rule-policy: technical batch-deactivate 2026-12-06 owner (BATCH-DEACTIVATE): room for the status drop-down; layout only. */}
                  {canManage && !endedCatchUp(c) ? <span className="w-[104px] shrink-0" aria-hidden="true" /> : <span className="mr-7"><StatusChip students={studentsOf(c)} held={!!inactive[c.id]} ended={endedCatchUp(c)} /></span>}</span>
                <span className="flex items-center gap-1.5 text-xs text-foreground-500">{c.start ? fmt(c.start) : "—"} – {c.end ? fmt(c.end) : "—"}{c.id in hold ? <HoldBadge tentative={hold[c.id]} /> : null}</span>
                {/* // rule-policy: technical batch-own-staff 2026-12-09 owner (BATCH-OWN-STAFF): the batch's own room and trainer shown; layout only, no configurable value. */}
                <span className="block truncate text-[11px] text-foreground-600" data-testid="batch-staff">
                  <i className="ri-user-star-line mr-0.5" aria-hidden="true" />{batchStaff[c.id]?.trainer ? trainerNames[batchStaff[c.id]!.trainer!] ?? "A trainer" : <span className="text-amber-800">No trainer</span>}
                  <span className="mx-1 text-foreground-300">·</span><i className="ri-door-open-line mr-0.5" aria-hidden="true" />{batchStaff[c.id]?.room ? roomNames[batchStaff[c.id]!.room!] ?? "A room" : <span className="text-amber-800">No room</span>}</span>

                {/* // rule-policy: technical parallel-batches 2026-12-02 owner (PARALLEL-BATCHES): seats shown and edited; the server checks them when placing. No configurable value. */}
                <span className={`block text-xs font-semibold ${seats[c.id]?.allowed && (seats[c.id]?.filled ?? 0) >= (seats[c.id]?.allowed ?? 0) ? "text-red-700" : "text-foreground-700"}`}>
                  {/* // rule-policy: technical batch-students-popup 2026-12-03 owner (BATCH-STUDENTS-POPUP): the student count opens the batch's students; layout only, no configurable value. */}
                  {c.members ? <span role="button" tabIndex={0} data-testid="batch-students-open" title="See the students in this batch"
                    onClick={(ev) => { ev.stopPropagation(); setStudentsOf({ id: c.id, title: c.name || kind }); }}
                    /* // rule-policy: technical batch-students-popup 2026-12-03 owner (BATCH-STUDENTS-POPUP): the batch students popup with the enrolment view; layout only, no configurable value. */
                    onKeyDown={(ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ev.stopPropagation(); setStudentsOf({ id: c.id, title: c.name || kind }); } }}
                    className="cursor-pointer text-primary-700 underline decoration-dotted underline-offset-2 hover:text-primary-900">
                    <i className="ri-team-line mr-0.5" aria-hidden="true" />{c.type === "catch_up" ? `${c.members} student${c.members === 1 ? "" : "s"}` : seatText(c.id, c.members)}</span>
                    : c.type === "catch_up" ? "0 students" : seatText(c.id, c.members)}</span>
                {c.name && !shortName(c) ? <span className="block truncate text-[11px] text-foreground-500">{c.name}</span> : null}
                <span className="block text-[11px] text-foreground-400" data-testid="batch-follows">{/* INHERIT-SIGNS: the batch's source as the shared sign */}
                  <InheritSign className="!ml-0" sign={follows === "Its own dates" ? sign("changed", "Own dates", "A catch-up batch has its own dates.") : ownCal[c.id] ? sign("changed", "Own calendar", "This batch has its own calendar, not the master.")
                    : sign("inherited", follows.split(" · ")[0].replace(/ calendar$/, ""), `Follows the ${follows}.`)} /></span></span>
              <i className="ri-arrow-right-s-line text-foreground-400" aria-hidden="true" />
            </button>
            {canManage && c.type === "regular" && quickList(courseId, cal).length ? <button type="button" data-testid="batch-assign-activate"
              onClick={() => { const l = quickList(courseId, cal); setQuick({ batchId: c.id, batchName: c.name || kind, courseId, cal, studentId: l.length === 1 ? l[0].studentId : null }); }}
              className="mb-1 ml-3 inline-flex items-center gap-1 rounded-full bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-600">
              <i className="ri-user-add-line" aria-hidden="true" />{"Assign"} · {quickList(courseId, cal).length} to assign</button> : null}
            {/* // rule-policy: technical parallel-batches 2026-12-02 owner (PARALLEL-BATCHES): seats edited on the row; the server checks them. No configurable value. */}
            {/* SEATS-ON-ROW (owner, 2026-12-02: "let the user add the seat count here, with a default; when full a new Regular batch can be made"). */}
            {/* // rule-policy: technical parallel-batches 2026-12-02 owner (PARALLEL-BATCHES): seats edited on the row; the server checks them. No configurable value. */}
            {canManage && c.type !== "catch_up" ? (seatEdit?.id === c.id
              ? <span className="mb-1 ml-3 inline-flex items-center gap-1 text-[11px]">Seats
                  <input type="number" min={1} max={1000} autoFocus value={seatEdit.value} onChange={(e) => setSeatEdit({ id: c.id, value: e.target.value })}
                    onKeyDown={(e) => { if (e.key === "Enter") void saveSeats(); if (e.key === "Escape") setSeatEdit(null); }} className="w-16 rounded border border-background-300 px-1 py-0.5" />
                  <button type="button" onClick={() => void saveSeats()} className="font-semibold text-primary-700 hover:underline">Save</button>
                  <button type="button" onClick={() => setSeatEdit(null)} className="text-foreground-600 hover:underline">Cancel</button></span>
              // rule-policy: technical parallel-batches 2026-12-02 owner (PARALLEL-BATCHES): the default seat count offered; the server keeps the same default. No configurable value.
              : <button type="button" onClick={() => setSeatEdit({ id: c.id, value: String(seats[c.id]?.allowed ?? 10) })}
                  className="mb-1 ml-3 disabled:pointer-events-none disabled:opacity-40 inline-flex items-center gap-1 text-[11px] font-semibold text-primary-700 hover:underline"><i className="ri-armchair-line" aria-hidden="true" />Set seats</button>) : null}</li>)}
        </ul>}
        {g && catchNeed[g.id]?.length ? <div className="m-2 rounded-md border border-red-200 bg-white p-2" aria-label="Needs catch-up">
          <p className="text-[11px] font-semibold text-red-800">Needs catch-up ({catchNeed[g.id].length})</p>
          <ul className="mt-1 space-y-1">{catchNeed[g.id].map((n) => <li key={n.enrolmentId + n.unitId} className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="min-w-0 flex-1 truncate"><b>{n.student}</b> · {n.code}{n.catchUpRow ? <span className="text-foreground-500"> (class {fmt(n.catchUpStart)} – {fmt(n.catchUpEnd)})</span> : null}</span>
            {canManage ? <button type="button" className="rounded bg-primary-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-primary-700"
              onClick={() => { if (n.catchUpRow) void assignExisting(g, n); else { setCreating({ type: "catch_up", course: g.courseId, group: g, assign: { enrolmentId: n.enrolmentId, unitId: n.unitId, student: n.student, code: n.code } }); setNotice(""); } }}>
              {n.catchUpRow ? "Assign" : "Assign…"}</button> : null}
          </li>)}</ul></div> : null}
      </div>}
      {g ? <div className={`${col} min-w-0 p-4`} aria-label="Batch detail">
        {/* CREATE-BATCH-DRAWER (owner 2026-12-15: "create batch open drawer plz"): Create batch opens in a drawer over the page; the batch shown stays. */}
        {/* // rule-policy: technical create-batch-drawer 2026-12-15 owner (CREATE-BATCH-DRAWER): layout only; no configurable value. */}
        {newReg && newReg.groupId === g.id ? <Modal open title={`Create batch · ${code}`} width="max-w-5xl" onClose={() => setNewReg(null)}>
          <NewBatchPanel key={`${newReg.kind}${newReg.groupId}`} spec={newReg} tag={tag(cal)} onClose={() => setNewReg(null)}
            onMade={(text) => { setNewReg(null); setNotice(text); void load(); }} /></Modal> : null}
        {item === "calendar" ? <>
          {calendarBlock(g, name, true) ?? <LoadingState variant="table" rows={4} columns={6} label="Loading the calendar" />}
        </> : (() => {
          const l = lines.find((x) => x.c?.id === item);
          if (!l?.c) return null;
          const c = l.c;
          const held = !!inactive[c.id];
          // the unit calendar is a Regular batch's; other batches show their week
          // PANEL-DECLUTTER (owner 2026-12-15: "Too many option clutter fix and show only what makes sence rest remove it"): Classes (the
          // week ticks, with List), Students and Units (Regular); the weekly timetable is the Classes week, so its tab is gone.
          // rule-policy: technical panel-declutter 2026-12-15 owner (PANEL-DECLUTTER): layout only; no configurable value.
          const view = detailView === "week" || (c.type !== "regular" && detailView === "calendar") ? "classes" : detailView;
          const act = "inline-flex items-center gap-1 rounded-md border border-background-300 bg-background-50 px-2 py-1 text-xs font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50";
          return <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              {tag(cal)}<span className="font-semibold text-foreground-950">{shortName(c) ?? l.kind}{c.type === "catch_up" && c.unitCode ? ` · ${c.unitCode}` : ""}</span>
              <StatusChip students={studentsOf(c)} held={held} ended={endedCatchUp(c)} />
              {/* // rule-policy: technical batch-problem-flags 2026-12-10 owner (BATCH-PROBLEM-FLAGS): display only; no configurable value. */}
              {problems.byBatch[c.id] ? <span data-testid="batch-needs-fix" className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white" title="Pick a trainer / room in the week's red boxes">
                <i className="ri-error-warning-line" aria-hidden="true" />Needs fixing: {problemText(problems.byBatch[c.id])}</span> : null}
              {/* // rule-policy: technical rolling-batch-view 2026-12-11 owner (ROLLING-BATCH-VIEW): a Regular batch rolls: its dates are the calendar's reach; layout only, no configurable value. */}
              {c.type === "regular" ? <span className="text-xs text-foreground-500" data-testid="batch-rolling"><span className="mr-1 rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-900">Rolling</span>from {c.start ? fmt(c.start) : "—"} · calendar to {c.end ? fmt(c.end) : "—"}</span>
                : <span className="text-xs text-foreground-500">{c.start ? fmt(c.start) : "—"} – {c.end ? fmt(c.end) : "—"}</span>}
              {/* // rule-policy: technical parallel-batches 2026-12-02 owner (PARALLEL-BATCHES): seats shown and edited; the server checks them when placing. No configurable value. */}
              {/* PARALLEL-BATCHES (owner, 2026-12-02): Allowed / Filled, and the batch's seats (blank: its room's capacity) */}
              <span className="flex flex-1 flex-wrap items-center gap-2">
              {c.type !== "catch_up" ? (seatEdit?.id === c.id
                ? <span className="inline-flex items-center gap-1 text-xs">Seats
                    <input type="number" min={1} max={1000} autoFocus value={seatEdit.value} onChange={(e) => setSeatEdit({ id: c.id, value: e.target.value })}
                      /* // rule-policy: technical parallel-batches 2026-12-02 owner (PARALLEL-BATCHES): seats shown and edited; the server checks them when placing. No configurable value. */
                      placeholder={seats[c.id]?.room ? `room ${seats[c.id]?.room}` : "no limit"} className="w-20 rounded border border-background-300 px-1.5 py-0.5" />
                    <button type="button" onClick={() => void saveSeats()} className="font-semibold text-primary-700 hover:underline">Save</button>
                    <button type="button" onClick={() => setSeatEdit(null)} className="text-foreground-600 hover:underline">Cancel</button></span>
                // rule-policy: technical parallel-batches 2026-12-02 owner (PARALLEL-BATCHES): seats shown and edited; the server checks them when placing. No configurable value.
                : <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${seats[c.id]?.allowed && (seats[c.id]?.filled ?? 0) >= (seats[c.id]?.allowed ?? 0) ? "bg-red-100 text-red-800" : "bg-background-100 text-foreground-800"}`}>
                    {seatText(c.id, c.members)}{canManage ? <button type="button" onClick={() => setSeatEdit({ id: c.id, value: seats[c.id]?.seats ? String(seats[c.id]?.seats) : "" })}
                      className="ml-1.5 font-semibold text-primary-700 hover:underline">Set seats</button> : null}</span>)
                : <span className="text-xs text-foreground-500">{c.members} student{c.members === 1 ? "" : "s"}</span>}
              <span className="ml-auto flex flex-wrap gap-1.5">
                {/* CATCH-UP-DEFERRED-ONLY (owner, 2026-12-03): a catch-up batch is one student's; its units come from their missed units, not Add a unit. */}
                {/* STUDENT-PLACE screens (owner 2026-12-16): a PreReq batch's runs come from the master calendar (one before every unit start); no Add units. */}
                {/* BATCH-DRAWER (owner 2026-12-09): the batch drawer (Overview, Students, Classes, Units, Room and trainer, History). */}
                {/* // rule-policy: technical rolling-batch-view 2026-12-11 owner (ROLLING-BATCH-VIEW): read-only view of who is in the batch and its unit runs; layout only, no configurable value. */}
                <button type="button" className={act} onClick={() => setDeliveryOf({ id: c.id, title: c.name || l.kind })} data-testid="batch-delivery-open" title="Hours delivered per unit, and classes to reschedule">
                  <i className="ri-checkbox-circle-line" aria-hidden="true" />Delivered</button>
              </span>
              </span>
            </div>
            {/* BATCH-OWN-STAFF (owner 2026-12-09): this batch's own room and trainer, changed here (whole batch, from a date or one class). */}
            {/* // rule-policy: technical batch-own-staff 2026-12-09 owner (BATCH-OWN-STAFF): batch_resources_set holds the rules; no configurable value. */}
            {/* BATCH-LOGIC-MORNING (owner 2026-12-11): WAITING-BATCH-CALENDAR removed: a batch without a student picks no trainer, room or class
                times; its first student's placement does (BATCH-NEEDS-STAFF). */}
            {<div>
            {<div className="mb-3"><BatchResourcesPanel key={c.id} batchId={c.id} canManage={canManage} cards={false} onChanged={() => setStaffTick((n) => n + 1)} /></div>}
            {/* // rule-policy: technical batch-detail-tabs 2026-12-03 owner (BATCH-DETAIL-TABS): two views of the batch behind tabs; layout only, no configurable value. */}
            <div className="mb-3 inline-flex rounded-lg border border-background-300 bg-background-100 p-0.5" role="tablist" aria-label="Batch view">
              {/* // rule-policy: technical rolling-batch-view 2026-12-11 owner (ROLLING-BATCH-VIEW): weekly timetable first, students, unit calendar for a Regular batch; layout only, no configurable value. */}
              {([["classes", "ri-calendar-event-line", "Classes"] as const, ["students", "ri-team-line", "Students"] as const,
                ...(c.type === "regular" ? [["calendar", "ri-calendar-2-line", "Units"] as const] : [])] as const).map(([id, icon, label]) =>
                <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setDetailView(id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold ${view === id ? "bg-white text-primary-800 shadow-sm" : "text-foreground-600 hover:text-foreground-900"}`}>
                  <i className={icon} aria-hidden="true" />{label}</button>)}
            </div>
            {/* BATCH-WEEK-EDIT (owner, 2026-12-02): the batch's own week; a Regular batch's can be changed (Edit week). */}
            {/* // rule-policy: technical batch-own-calendar 2026-12-06 owner (BATCH-OWN-CALENDAR): units by cycle and the batch's own calendar; layout only, the server checks dates. */}
            {/* BATCH-OWN-CALENDAR (owner, 2026-12-06: "custom calendar is greyed out; let the admin fix the unit-wise schedule, the same view as
                the master, but this batch can have its own"): the Regular batch's units by cycle in the master calendar's view; with its own
                calendar the admin moves units and changes start / end dates (the units after it follow, as on the master). */}
            {/* // rule-policy: technical rolling-batch-view 2026-12-11 owner (ROLLING-BATCH-VIEW): read-only view of who is in the batch and its unit runs; layout only, no configurable value. */}
            {view === "classes" ? <BatchClassesPanel key={`c-${c.id}`} batchId={c.id} />
            : view === "students" ? <BatchStudentsPanel key={`s-${c.id}`} batchId={c.id} canManage={canManage}
              batch={{ id: c.id, name: c.name || l.kind, type: c.type, courseCode: c.courseCode ?? null, calendar: c.calendar ?? null }} />
            : view === "calendar" ? <section className="space-y-2" aria-label="Unit calendar" data-testid="batch-unit-calendar">
              {/* // rule-policy: technical batch-calendar-choice 2026-12-06 owner (BATCH-OWN-CALENDAR): follow the master or keep its own calendar; the server checks it. No configurable value. */}
              {/* REGULAR-FOLLOWS-MASTER (owner, 2026-12-08: "a Regular batch always follows the master; when the master dates change the batch follows;
                  no custom schedule option for now"): no calendar choice; a batch that still has its own calendar can only go back to the master. */}
              {/* // rule-policy: technical regular-follows-master 2026-12-08 owner (REGULAR-FOLLOWS-MASTER): a Regular batch always follows the master calendar; no custom schedule; no configurable value. */}
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-background-200 bg-background-50 p-2 text-sm" data-testid="batch-follows-master">
                {ownCal[c.id] ? <><InheritSign className="!ml-0" sign={sign("changed", "Own calendar", "This batch has its own calendar, not the master.")} />Its own calendar (not the master).{canManage ? <button type="button" disabled={calBusy} className="font-semibold text-primary-700 hover:underline disabled:opacity-50" onClick={() => void chooseOwn(c, false)}>Follow the master again</button> : null}</>
                  : <span><InheritSign className="!ml-0 mr-1" sign={sign("inherited", `Master ${cal === "coe" ? "CoE" : "VoE"}`, "Its unit dates move when the master calendar is saved.")} />Follows the master {cal === "coe" ? "CoE" : "VoE"} calendar: its unit dates move when the master calendar is saved.</span>}
              </div>
              <BatchCalendarEditor key={`${c.id}:${ownCal[c.id] ? "own" : "master"}`} batchId={c.id} canEdit={canManage && !!ownCal[c.id]} onSaved={() => void load()} />
            </section>
            : <BatchWeekPanel key={c.id} batchId={c.id} canManage={canManage} end={c.end} onSaved={load} hideResources />}
            </div>}
          </>;
        })()}
      </div> : null}
    </div>;
  };

  /** BATCH-DETAIL-BELOW: a batch's status, actions and full detail (units, students); on the page under the columns, or in its window. */
  const batchPanel = (c: Cohort, inWindow = false) => {
    const g = cohortGroups.find((x) => (x.catchUps ?? []).includes(c.id) || Object.values(x.batches).includes(c.id));
    const held = !!inactive[c.id];
    const students = Math.max(c.members, activity[c.id]?.students ?? 0);
    const act = "inline-flex items-center gap-1 rounded-md border border-background-300 bg-background-50 px-2.5 py-1 text-xs font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50";
    const leave = () => { if (inWindow) setSelected(""); };
    return <>
      <div className="mb-3 flex flex-wrap items-center gap-2 border-b border-background-200 pb-3">
        <StatusChip students={students} held={held} ended={endedCatchUp(c)} />
        <span className="text-xs text-foreground-600">{c.start ? fmt(c.start) : "—"} – {c.end ? fmt(c.end) : "—"} · {c.classes ?? 0} classes</span>
        <span className="ml-auto flex flex-wrap gap-1.5">
          {/* // rule-policy: technical batch-on-hold 2026-12-01 owner (BATCH-ON-HOLD): hold / resume a batch nobody is in; the server checks it. */}
          <button type="button" className={act} onClick={() => setCyclesOf(c)} title="Units by cycle" data-testid="batch-cycles-open">
            <i className="ri-calendar-2-line" aria-hidden="true" />Units by cycle</button>
          {/* // rule-policy: technical batch-no-deactivate-with-students 2026-12-07 owner (BATCH-NO-DEACTIVATE-WITH-STUDENTS): a batch with a student in it is never deactivated; the database refuses it too; no configurable value. */}
          {canManage ? <button type="button" disabled={toggling === c.id || (!held && students > 0)} onClick={() => held ? void setActive(c, true) : askDeactivate(c, students)} className={held ? act : `${act} text-red-700 hover:bg-red-50`}
            title={held ? "Turn it back on" : students ? `${students} student${students === 1 ? " is" : "s are"} in it: move them to another batch first` : "Switch it off: its classes stay booked with their rooms and trainers"}>
            <i className={held ? "ri-play-circle-line" : "ri-pause-circle-line"} aria-hidden="true" />{toggling === c.id ? "…" : held ? "Activate" : "Deactivate"}</button> : null}
          {canManage && !c.members ? <button type="button" className={`${act} text-red-700 hover:bg-red-50`}
            onClick={() => { if (window.confirm(`Remove ${c.name}? Nobody is in it; its classes are removed with it.`)) { leave(); void remove(c).then((m) => { if (m) setError(m); }); } }}>
            <i className="ri-delete-bin-line" aria-hidden="true" />Remove</button> : null}
        </span>
      </div>
      <CohortDetail key={c.id} cohort={c} canManage={canManage} inIntake={grouped.has(c.id)} ownCalendar={!!ownCal[c.id]} onCalendar={(own) => setOwnCal((m) => ({ ...m, [c.id]: own }))} onChanged={load} startTab={inWindow ? openTab : "units"}
        needs={g ? catchNeed[g.id] ?? [] : []}
        onAddUnit={g && c.type === "catch_up" ? () => { leave(); setCreating({ type: "catch_up", course: g.courseId, group: g, batchId: c.id }); setNotice(""); } : undefined}
        // rule-policy: technical catch-up-detail Places a waiting student in the chosen catch-up batch; the server checks the unit, dates and seats.
        onAssignNeed={g ? (n) => { leave(); setCreating({ type: "catch_up", course: g.courseId, group: g, batchId: c.id, assign: { enrolmentId: n.enrolmentId, unitId: n.unitId, student: n.student, code: n.code } }); setNotice(""); } : undefined} />
    </>;
  };

  // BATCH-ON-HOLD (owner, 2026-12-01: "allow activating and deactivating a batch so its resources get free when it is not in use"):
  // a batch nobody is in can be put on hold (its future classes wait, its rooms and trainers are free) and activated again.
  const [inactive, setInactive] = useState<Record<string, boolean>>({});
  // rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): a PreReq batch is not deleted while a Regular batch follows it; the database checks it; no configurable value.
  const [followers, setFollowers] = useState<Record<string, string[]>>({});
  // BATCH-CALENDAR-CHOICE: Regular batches that keep their own calendar
  const [ownCal, setOwnCal] = useState<Record<string, boolean>>({});
  // BATCH-OWN-STAFF (owner 2026-12-09: "CoE, VoE and all its Regular, PreReq and catch-up batches can have their own trainer and room"):
  // each batch card shows the room and trainer it uses now (intake_batches.room_id / default_trainer_id); the detail pane changes them.
  const [batchStaff, setBatchStaff] = useState<Record<string, { room: string | null; trainer: string | null }>>({});
  const [roomNames, setRoomNames] = useState<Record<string, string>>({});
  const [trainerNames, setTrainerNames] = useState<Record<string, string>>({});
  const [staffTick, setStaffTick] = useState(0);
  // BATCH-PROBLEM-FLAGS (owner 2026-12-10): batches with booked classes missing a trainer / room are flagged on the batch and its course.
  const problems = useBatchProblems(canManage);
  const fixChip = (n: number, title: string) => <span title={title} data-testid="needs-fix" className="inline-flex shrink-0 items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white">
    <i className="ri-error-warning-line" aria-hidden="true" />{n > 1 ? `${n} batches need fixing` : "Needs fixing"}</span>;
  useEffect(() => {
    rtoFlow<LocationRooms[]>("locations_rooms").then((l) => setRoomNames(Object.fromEntries(l.flatMap((x) => x.rooms.map((r) => [r.id, r.name]))))).catch(() => undefined);
    rto<StaffOption[]>("staff_list").then((l) => setTrainerNames(Object.fromEntries(l.map((t) => [t.id, t.name])))).catch(() => undefined);
  }, []);
  // BATCH-ACTIVE-BY-STUDENTS (owner 2026-12-02: "a batch is active only when some student comes in; till then inactive"): read, never set by hand.
  const [activity, setActivity] = useState<Record<string, { students: number; runs: number; activeRuns: number }>>({});
  const [toggling, setToggling] = useState("");
  // BATCH-UNIT-CYCLES (owner, 2026-12-06): the calendar icon opens the batch's units by cycle in a drawer.
  const [cyclesOf, setCyclesOf] = useState<Cohort | null>(null);
  const [delOf, setDelOf] = useState<{ c: Cohort; kind: string } | null>(null); const [delErr, setDelErr] = useState(""); const [delBusy, setDelBusy] = useState(false);
  // BATCH-OWN-CALENDAR (owner, 2026-12-06): switch a Regular batch between the master calendar and its own (custom) calendar.
  const [calBusy, setCalBusy] = useState(false);
  const chooseOwn = async (c: Cohort, own: boolean) => {
    if (!!ownCal[c.id] === own) return;
    if (!window.confirm(own ? `Give ${c.name} a custom calendar? Its unit dates stay as they are now and no longer move when the master calendar is saved; you change them here.`
      : `Follow the master calendar again? Units of ${c.name} that have not started take the master's dates and their classes are laid out again; started units keep their dates.`)) return;
    setCalBusy(true); setError(""); setNotice("");
    const { error: e } = await supabase.rpc("batch_calendar_choose", { p_batch: c.id, p_own: own });
    setCalBusy(false);
    if (e) { setError(e.message); return; }
    setOwnCal((m) => ({ ...m, [c.id]: own }));
    setNotice(own ? `${c.name} has a custom calendar: change its unit dates below and save.` : `${c.name} follows the master calendar again.`);
    await load();
  };
  // BATCH-STATUS-SELECT (owner, 2026-12-06: "I don't see the Active / Deactivate drop-down"): the batch status as a drop-down.
  // rule-policy: technical batch-no-deactivate-with-students 2026-12-07 owner (BATCH-NO-DEACTIVATE-WITH-STUDENTS): a batch with a student in it is never deactivated; the database refuses it too; no configurable value.
  const statusSelect = (c: Cohort, students: number, small = false) => <SearchableSelect aria-label={`${c.name} status`} value={inactive[c.id] ? "off" : "on"} disabled={toggling === c.id}
    onClick={(e) => e.stopPropagation()} onChange={(e) => { if (e.target.value === "on") void setActive(c, true); else askDeactivate(c, students); }} data-testid="batch-status-select"
    className={`rounded-md border font-semibold ${small ? "w-[76px] px-1 py-0.5 text-[10px]" : "px-2 py-1 text-xs"} ${inactive[c.id] ? "border-background-300 bg-background-100 text-foreground-700" : "border-green-300 bg-green-50 text-green-800"}`}>
    <option value="on">Active</option>
    {/* // rule-policy: technical batch-no-deactivate-with-students 2026-12-07 owner (BATCH-NO-DEACTIVATE-WITH-STUDENTS): a batch with a student in it is never deactivated; the database refuses it too; no configurable value. */}
    <option value="off" disabled={!inactive[c.id] && students > 0}>Deactivated{!inactive[c.id] && students > 0 ? " (has students)" : ""}</option>
  </SearchableSelect>;
  // BATCH-NO-DEACTIVATE-WITH-STUDENTS (owner, 2026-12-07: "don't allow deactivation of a batch as long as a student is inside the batch";
  // replaces BATCH-DEACTIVATE's removal and REGULAR-DEACTIVATE-MOVES' move-then-deactivate): with a student in it, Deactivate is refused here and
  // in the database (batch_deactivate / batch_set_active); the students are moved first from the batch's Students tab.
  const askDeactivate = (c: Cohort, students: number) => {
    // rule-policy: technical batch-no-deactivate-with-students 2026-12-07 owner (BATCH-NO-DEACTIVATE-WITH-STUDENTS): a batch with a student in it is never deactivated; the database refuses it too; no configurable value.
    if (students > 0) { setNotice(""); setError(`${students} student${students === 1 ? " is" : "s are"} in ${c.name}: it can't be deactivated. Move ${students === 1 ? "them" : "every one of them"} to another batch first (the batch's Students tab).`); return; }
    if (window.confirm(`Deactivate ${c.name}? Nobody is in it. Its classes stay booked with their rooms and trainers until you activate or delete it.`)) void setActive(c, false);
  };
  // PARALLEL-BATCHES (owner, 2026-12-02: "always show Allowed / Filled"): seats per batch (its own, else its room's capacity) and students in it
  const [waiting, setWaiting] = useState<Record<string, number>>({});
  const [seats, setSeats] = useState<Record<string, { allowed: number | null; filled: number; seats: number | null; room: number | null }>>({});
  const [seatEdit, setSeatEdit] = useState<{ id: string; value: string } | null>(null);
  // SOFT-HOLD-UI (owner, 2026-12-07): Tentative while every coming class of a batch is soft (no students: room and trainer not held), Booked
  // once confirmed (classes of the next 93 days, resource_calendar); a batch with no coming class shows neither.
  // rule-policy: technical soft-hold-ui 2026-12-07 owner (SOFT-HOLD-UI): the batch badge follows the database's soft flag; no configurable value.
  const [hold, setHold] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const from = new Date().toISOString().slice(0, 10), d = new Date(); d.setDate(d.getDate() + 92);
    void loadRcClasses(from, d.toISOString().slice(0, 10)).then((list) => {
      const m: Record<string, boolean> = {};
      for (const x of list) if (x.cohortId) m[x.cohortId] = (m[x.cohortId] ?? true) && !!x.tentative;
      setHold(m);
    }).catch(() => undefined);
  }, []);
  const loadSeats = useCallback(async (ids: string[]) => {
    if (!ids.length) { setSeats({}); return; }
    const { data } = await supabase.rpc("batch_seats", { p_batches: ids });
    if (data) setSeats(data as typeof seats);
    // WAITING-SHOWN (owner 2026-12-13: "We assigned student to regular and prereq why it's showing only prereq"): students placed in a
    // Regular batch who wait for their PreReq hold no seat yet; the card names them beside the seats.
    // rule-policy: technical waiting-shown 2026-12-13 owner (WAITING-SHOWN): display of existing data; no configurable value.
    const { data: w } = await supabase.from("batch_students").select("batch_id").in("batch_id", ids).eq("waiting_prereq", true).is("archived_at", null);
    const n: Record<string, number> = {};
    for (const r of (w ?? []) as { batch_id: string }[]) n[r.batch_id] = (n[r.batch_id] ?? 0) + 1;
    setWaiting(n);
  }, []);
  // rule-policy: technical parallel-batches 2026-12-02 owner (PARALLEL-BATCHES): Allowed / Filled shown; the server checks seats when placing. No configurable value.
  const seatText = (id: string, members: number) => { const s = seats[id]; const f = s?.filled ?? members;
    const a = s?.allowed ?? 10;
    return `${f} / ${a} seats${f >= a ? " · full" : ""}${waiting[id] ? ` · ${waiting[id]} waiting for PreReq` : ""}`; };
  const saveSeats = async () => {
    if (!seatEdit) return;
    const v = seatEdit.value.trim();
    const { error: e } = await supabase.rpc("batch_set_seats", { p_batch: seatEdit.id, p_seats: v ? Number(v) : null });
    if (e) { setError(e.message); return; }
    setSeatEdit(null); setNotice("Seats saved."); await loadSeats(rows.map((r) => r.id));
  };
  const rowIds = rows.map((r) => r.id).join(",");
  useEffect(() => {
    if (!rowIds) { setInactive({}); return; }
    let live = true;
    void supabase.from("intake_batches").select("id,name,cohort_type,is_active,own_calendar,room_id,default_trainer_id,prereq_batch_id,archived_at").in("id", rowIds.split(",")).then(({ data }) => {
      const list = (data ?? []) as { id: string; name: string | null; cohort_type: string | null; is_active: boolean | null; own_calendar: boolean | null; room_id: string | null; default_trainer_id: string | null; prereq_batch_id: string | null; archived_at: string | null }[];
      // PREREQ-MASTER-RUNS (owner 2026-12-16): the Regular batches following each PreReq batch (its delete is greyed while they are live)
      const fol: Record<string, string[]> = {};
      for (const x of list) if (!x.archived_at && x.cohort_type === "regular" && x.prereq_batch_id) (fol[x.prereq_batch_id] ??= []).push(x.name || "a Regular batch");
      if (live) setFollowers(fol);
      if (live) setBatchStaff(Object.fromEntries(list.map((x) => [x.id, { room: x.room_id, trainer: x.default_trainer_id }])));
      if (live) setInactive(Object.fromEntries(list.filter((x) => x.is_active === false).map((x) => [x.id, true])));
      if (live) setOwnCal(Object.fromEntries(list.filter((x) => x.own_calendar).map((x) => [x.id, true])));
    });
    void supabase.rpc("batch_activity", { p_batches: rowIds.split(",") }).then(({ data }) => { if (live && data) setActivity(data as typeof activity); });
    void loadSeats(rowIds.split(","));
    return () => { live = false; };
  }, [rowIds, loadSeats, staffTick]);
  const setActive = async (c: Cohort, active: boolean) => {
    setToggling(c.id); setError(""); setNotice("");
    const { data, error: e } = await supabase.rpc("batch_set_active", { p_batch: c.id, p_active: active });
    setToggling("");
    if (e) { setError(e.message); return; }
    const r = data as { held?: number; kept?: number; restored?: number };
    // rule-policy: technical batch-on-hold Reports what deactivating / activating did; classes with attendance or change history stay live.
    // rule-policy: technical off-batch-keeps-rooms 2026-12-15 owner (OFF-BATCH-KEEPS-ROOMS): a deactivated batch keeps its classes booked (wording only here).
    setNotice(active ? `${c.name} is active again: ${r.restored ?? 0} classes back.` : `${c.name} is deactivated: its ${r.kept ?? 0} future classes keep their rooms and trainers.`);
    setInactive((m) => ({ ...m, [c.id]: !active }));
    await load();
  };
  const card = (c: Cohort) => {
    const coe = c.calendar === "coe";
    const onHold = !!inactive[c.id];
    const removable = canManage && !c.members; // any batch nobody is in (owner, 2026-11-30); its unused classes go with it
    return <div key={c.id} className={`relative rounded-lg border ${onHold ? "border-dashed opacity-75 " : ""}${c.id === selected || c.id === focus.current ? "border-primary-500 bg-primary-50" : "border-background-200 bg-background-50 hover:border-primary-300"}`}>
      <button type="button" onClick={() => setSelected(c.id === selected ? "" : c.id)} aria-pressed={c.id === selected} className="block w-full px-3 py-2.5 pr-16 text-left">
        <div className="flex flex-wrap items-center gap-1.5">
          {c.type === "regular" ? <span className={`rounded px-1.5 py-0.5 text-[11px] font-bold text-white ${coe ? "bg-primary-600" : "bg-sky-700"}`}>{coe ? "CoE" : "VoE"}</span>
            : <span className="rounded bg-violet-700 px-1.5 py-0.5 text-[11px] font-bold text-white">{c.unitCode ?? "Unit"}</span>}
          <span className="truncate text-sm font-semibold text-foreground-950">{c.name}</span>
          {/* // rule-policy: technical batch-active-by-students 2026-12-02 owner (BATCH-ACTIVE-BY-STUDENTS): Active while a student is in the batch, else Inactive; fixed. */}
          <StatusChip students={Math.max(c.members, activity[c.id]?.students ?? 0)} held={onHold} ended={endedCatchUp(c)} />
        </div>
        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-foreground-700">
          <span>{c.type === "regular" ? <>Starts <b>{fmt(c.start)}</b></> : <><b>{fmt(c.start)}</b> – <b>{fmt(c.end)}</b></>}</span>
          <span><b>{c.members}</b>{c.capacity ? `/${c.capacity}` : ""} students</span>
          <span>{c.classes ? <><b>{c.classes}</b> classes</> : <span className="text-amber-700">No classes yet</span>}</span>
          <span className={`rounded-full px-1.5 capitalize ${STATUS_TONE[c.status] ?? STATUS_TONE.planned}`}>{c.status}</span>
        </p>
      </button>
      {removable ? <button type="button" title="Remove" aria-label={`Remove ${c.name}`}
        onClick={() => { if (window.confirm(c.type === "regular" ? `Remove the ${c.courseCode ?? ""} ${coe ? "CoE" : "VoE"} cohort ${c.name}? Nobody is in it; its ${c.classes ?? 0} classes are removed with it.` : `Remove ${c.name}? Nobody is in it; its classes are removed with it.`)) void remove(c).then((m) => { if (m) setError(m); }); }}
        className="absolute right-2 top-2 rounded-md p-1 text-foreground-500 hover:bg-red-50 hover:text-red-700"><i className="ri-delete-bin-line" aria-hidden="true" /></button> : null}
      <button type="button" title="Units by cycle" aria-label={`Units by cycle: ${c.name}`} onClick={() => setCyclesOf(c)} data-testid="batch-cycles-icon"
        className={`absolute ${removable ? "right-9" : "right-2"} top-2 rounded-md p-1 text-foreground-500 hover:bg-primary-50 hover:text-primary-700`}><i className="ri-calendar-2-line" aria-hidden="true" /></button>
      {canManage ? <div className="border-t border-background-200 px-3 py-1.5">
        <button type="button" disabled={toggling === c.id || (!onHold && Math.max(c.members, activity[c.id]?.students ?? 0) > 0)} title={!onHold && Math.max(c.members, activity[c.id]?.students ?? 0) > 0 ? "Students are in this batch: move them to another batch first" : undefined} onClick={() => onHold ? void setActive(c, true) : askDeactivate(c, Math.max(c.members, activity[c.id]?.students ?? 0))}
          className={`text-xs font-semibold hover:underline disabled:opacity-50 ${onHold ? "text-green-700" : "text-red-700"}`}>
          {toggling === c.id ? "…" : onHold ? "Activate (put its classes back)" : "Deactivate"}</button>
      </div> : null}
    </div>;
  };

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 pb-12">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Learning Management</p>
          <h1 className="mt-1 font-heading text-3xl font-bold text-foreground-950">Intake / Batches</h1>
          <p className="mt-1 text-sm text-foreground-600">Pick a course to see its CoE and VoE batches.</p></div>
        {ownsAddress ? <LayoutSwitch value={layout} onChange={setLayout} /> : null}
        {/* WARNINGS-SIGN (owner, 2026-12-02: "make a warning sign that opens all warnings; don't waste space"): one button with the count;
            it opens every warning (students waiting, setups to finish, intakes to create) in one panel. */}
        {(() => {
          // rule-policy: technical student-counts 2026-12-01 owner (STUDENT-COUNTS): students waiting, setups to finish and intakes to create; no configurable value.
          const hasIntake = (id: string) => cohortGroups.some((x) => x.courseId === id);
          const students = enrolOpts?.students ?? [];
          const waiting = students.filter((x) => x.courses.some(hasIntake));
          const noIntake = students.filter((x) => x.courses.length && !x.courses.some(hasIntake));
          const noCourse = students.filter((x) => !x.courses.length);
          const codeOf = (id: string) => courses.find((c) => c.id === id)?.code ?? "";
          const unfinished = ready ? groups.filter((g) => ready[g.id] === false) : [];
          const toCreate = groups.filter((g) => !hasIntake(g.id) && ready?.[g.id]);
          const total = waiting.length + noIntake.length + noCourse.length + unfinished.length + toCreate.length;
          if (!canManage || !total) return null;
          const who = (list: typeof students) => <ul className="mt-1 space-y-0.5">{list.map((x) => <li key={x.studentId}>
            <Link to={`/admin/students/${x.studentId}`} className="font-semibold text-primary-700 hover:underline">{x.name}</Link>
            {x.courses.length ? <span className="text-foreground-500"> · {x.courses.map(codeOf).join(", ")}</span> : null}</li>)}</ul>;
          const section = "border-t border-background-200 py-2 first:border-t-0";
          return <details className="relative" data-testid="assign-queue">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm font-semibold text-amber-900 hover:bg-amber-100"
              title="Open every warning"><i className="ri-error-warning-line text-base" aria-hidden="true" />{total} warning{total === 1 ? "" : "s"}<i className="ri-arrow-down-s-line" aria-hidden="true" /></summary>
            <div className="absolute right-0 z-30 mt-1 max-h-[70vh] w-[22rem] overflow-y-auto rounded-xl border border-background-200 bg-white px-3 py-1 text-xs shadow-xl">
              {waiting.length ? <div className={section}><p className="font-semibold text-amber-900"><i className="ri-user-add-line mr-1" aria-hidden="true" />{waiting.length} waiting for a batch</p>
                {who(waiting)}<p className="mt-1 text-foreground-500">Click the course&rsquo;s &ldquo;to assign&rdquo;, then Assign batch.</p></div> : null}
              {noIntake.length ? <div className={section}><p className="font-semibold text-amber-900"><i className="ri-time-line mr-1" aria-hidden="true" />{noIntake.length} waiting for course setup</p>
                {who(noIntake)}<p className="mt-1 text-foreground-500">Finish that course&rsquo;s setup; they then show in its batches.</p></div> : null}
              {/* // rule-policy: technical student-counts 2026-12-01 owner (COURSE-ONLY): guidance wording only; no configurable value. */}
              {noCourse.length ? <div className={section}><p className="font-semibold text-amber-900"><i className="ri-question-line mr-1" aria-hidden="true" />{noCourse.length} without a course</p>
                {who(noCourse)}<p className="mt-1 text-foreground-500">Open the student and use Enrol in course.</p></div> : null}
              {unfinished.length ? <div className={section}><p className="font-semibold text-foreground-900"><i className="ri-settings-3-line mr-1" aria-hidden="true" />Setup not finished</p>
                <div className="mt-1 flex flex-wrap gap-1.5">{unfinished.map((g) => <Link key={g.id} to={`/admin/lms/courses?course=${encodeURIComponent(g.id)}&setup=1`}
                  className="rounded-md bg-primary-50 px-2 py-0.5 font-semibold text-primary-800 hover:bg-primary-100">Finish {g.code} <i className="ri-arrow-right-line" aria-hidden="true" /></Link>)}</div></div> : null}
              {toCreate.length ? <div className={section}><p className="font-semibold text-foreground-900"><i className="ri-add-circle-line mr-1" aria-hidden="true" />Setup finished, no batches yet</p>
                <div className="mt-1 flex flex-wrap gap-1.5">{toCreate.map((g) => <button key={g.id} type="button" disabled={onboarding === g.id} onClick={() => void onboard(g.id, g.code)}
                  className="rounded-md bg-primary-600 px-2 py-0.5 font-semibold text-white hover:bg-primary-700 disabled:opacity-60">{onboarding === g.id ? "Creating…" : `Create ${g.code} batches`}</button>)}</div></div> : null}
            </div>
          </details>;
        })()}
      </header>
      {/* COHORT-STUDENT-SEARCH (owner, 2026-12-04): find a student and open any of their batches */}
      {/* // rule-policy: technical cohort-student-search 2026-12-04 owner (COHORT-STUDENT-SEARCH): search and links only; no configurable value. */}
      <CohortStudentSearch batches={rows.map((r) => ({ id: r.id, name: r.name || r.code, type: r.type, calendar: r.calendar, courseId: r.courseId, start: r.start, end: r.end }))}
        onOpen={(b: SearchBatch) => {
          if (b.courseId) setPickCourse(b.courseId);
          if (b.courseId && b.calendar) setPickIntake((m) => ({ ...m, [b.courseId!]: b.calendar! }));
          const g = cohortGroups.find((x) => Object.values(x.batches).includes(b.id) || x.parallels?.some((y) => y.id === b.id));
          if (g) setPickItem((m) => ({ ...m, [g.id]: b.id }));
          setShowAllBatches(true); setBatchQuery(""); setSelected(b.id);
          window.setTimeout(() => document.querySelector('[data-testid="cohort-group"]')?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
        }} />
      {error && loadState !== "failed" ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p> : null}
      {stillMissing ? <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        <p className="font-semibold">{stillMissing.code} is not live yet. Still to do:</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">{stillMissing.missing.map((m) => <li key={m}>{m}</li>)}</ul>
        <Link to={`/admin/lms/courses?course=${encodeURIComponent(stillMissing.courseId)}&setup=1`} className="mt-2 inline-flex rounded-md bg-primary-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-primary-700">Continue setup</Link>
      </div> : null}
      {/* Creating opens in a dialog over the page (owner, 2026-11-30: not a panel at the top). */}
      {/* // rule-policy: technical rolling-batch-view 2026-12-11 owner (ROLLING-BATCH-VIEW): read-only view of who is in the batch and its unit runs; layout only, no configurable value. */}
      {/* CLASS-DELIVERY (owner, 2026-12-02) in a drawer (ROLLING-BATCH-VIEW 2026-12-11): hours delivered per unit and classes to reschedule. */}
      {deliveryOf ? <Drawer title={`Classes delivered · ${deliveryOf.title}`} onClose={() => setDeliveryOf(null)} testId="batch-delivery-drawer">
        <BatchDelivery batchId={deliveryOf.id} /></Drawer> : null}
      {studentsOf ? <BatchStudentsDialog batchId={studentsOf.id} title={studentsOf.title} onClose={() => { setStudentsOf(null); void load(); }} /> : null}
      {quick && !quick.studentId ? <Drawer title={`Assign to ${quick.batchName}`} onClose={() => setQuick(null)} testId="batch-assign-pick">
        <p className="mb-2 text-sm text-foreground-700">Pick the student. The next window shows the schedule they will be assigned; Confirm places them.</p>
        <ul className="space-y-1.5">{quickList(quick.courseId, quick.cal).map((st) => <li key={st.studentId}>
          <button type="button" onClick={() => setQuick({ ...quick, studentId: st.studentId })} className="flex w-full items-center justify-between rounded-lg border border-background-200 bg-white px-3 py-2 text-left text-sm hover:border-primary-300 hover:bg-primary-50">
            <span><b>{st.name}</b><span className="block text-xs text-foreground-500">{st.number ?? ""}</span></span><i className="ri-arrow-right-s-line" aria-hidden="true" /></button></li>)}</ul>
      </Drawer> : null}
      {quick?.studentId ? (() => { const st = (enrolOpts?.students ?? []).find((x) => x.studentId === quick.studentId); if (!st) return null;
        const q = quickStart(st, quick.courseId, quick.cal), staff = batchStaff[quick.batchId];
        return <EnrolInBatch studentId={st.studentId} open start={{ courseId: quick.courseId, regular: q.regular, batch: quick.batchId || null, prereq: q.prereq, room: staff?.room ?? null, trainer: staff?.trainer ?? null }}
          onClose={() => setQuick(null)} onDone={() => { setQuick(null); setStaffTick((n) => n + 1); setNotice(`${st.name} assigned to ${quick.batchName}.`); void load(); }} />; })() : null}
      {(() => {
        const code = courses.find((c) => c.id === assignFor)?.code ?? "";
        // rule-policy: technical student-counts 2026-12-01 owner (ASSIGN-POPUP): the course's students to assign, in a popup; no configurable value.
        const list = assignFor ? (enrolOpts?.students ?? []).filter((x) => x.courses.includes(assignFor)) : [];
        return <Modal open={!!assignFor && !!enrolOpts && list.length > 0} width="max-w-6xl" onClose={() => setAssignFor(null)} title={`Assign batch · ${code}`}>
          {/* ASSIGN-NO-NEW-BATCH (owner 2026-12-09: "remove creating batch from here"): new batches are made from the batch list (+ Batch), not here. */}
          {assignError ? <p role="alert" className="mb-2 rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">{assignError}</p> : null}
          {/* // rule-policy: technical student-counts 2026-12-01 owner (ASSIGN-POPUP): Assign batch from the popup; no configurable value. */}
          {assignFor && enrolOpts ? <NotAssigned courseId={assignFor} code={code} students={list} options={enrolOpts}
            onEnrolled={async (label) => { setAssignError(""); setError(""); setNotice(label); await load(); }} onError={(m) => setAssignError(m)} /> : null}
        </Modal>;
      })()}
      <Modal open={!!creating} keepOpen width="max-w-5xl" onClose={() => setCreating(null)}
        title={creating?.type === "regular" ? `New cohort${(() => { const code = courses.find((x) => x.id === creating.course)?.code; return code ? ` · ${code}` : ""; })()}` : creating?.assign ? `Catch-up for ${creating.assign.student} · ${creating.assign.code}` : creating?.group ? `Add a unit to ${creating.group.name} · ${creating.type === "prerequisite" ? "Prerequisite" : "Catch-up"}` : creating?.type === "prerequisite" ? "New prerequisite batch" : "New catch-up batch"}>
        {creating?.type === "regular" ? <NewCohort initialCourse={creating.course} onCreated={async (id, label) => { setCreating(null); setNotice(label); await load(); setSelected(id); }} onCancel={() => setCreating(null)} /> : null}
        {creating && creating.type !== "regular" ? <NewOnflyBatch type={creating.type} initialCourse={creating.course} group={creating.group} assign={creating.assign} batchId={creating.batchId} onCreated={async (label) => {
          const pend = pendingName && creating.type === "prerequisite" && creating.group?.id === pendingName.group ? pendingName : null;
          setCreating(null); setPendingName(null);
          const renameError = pend ? await nameNew(pend.group, "prerequisite", pend.name) : null;
          setNotice(renameError ? `${label} Its name was not changed: ${renameError}` : label); await load(); }} onCancel={() => setCreating(null)} /> : null}
      </Modal>
      {/* INTAKE-ONLY (owner, 2026-12-01: "a cohort only shows when the course's setup is finished and its intake with its batches is
          created"): courses without an intake are not listed; a finished one is offered here to create its intakes. */}
      {/* WIZARD-ONLY (owner 2026-12-01: "if setup is not finished we must bring the user to the wizard only, nothing else"): an
          unfinished course shows nothing here but the way into its setup wizard. */}
      {/* COURSE-COLUMNS (owner, 2026-12-02: "make it vertical columns like the rest of the application pages"): courses in a column on the
          left (as on Units), the chosen course's intakes on the right. */}
      {(() => {
        // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value.
        if (loadState === "failed") return <AdminError message={error || undefined} onRetry={() => { setError(""); setLoadState("loading"); void load(); }} />;
        if (loadState === "loading" || !coursesLoaded) return <div className="space-y-2"><p role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-foreground-600" data-testid="cohorts-loading">
          <i className="ri-loader-4-line animate-spin text-base text-primary-600" aria-hidden="true" />Loading the courses and their batches…</p>
          <div className="grid gap-4 lg:grid-cols-[minmax(180px,210px)_minmax(0,1fr)] lg:items-start">
          <div className="rounded-xl border border-background-200 bg-background-50 p-2 shadow-sm"><LoadingState variant="list" rows={5} label="Loading courses" /></div>
          <div className="rounded-xl border border-background-200 bg-background-50 p-4 shadow-sm"><LoadingState variant="panel" rows={4} label="Loading cohorts" /></div></div></div>;
        // COHORTS-SHOW-FINISHED (owner 2026-12-13: "We already finished setup for one"): a course whose setup is finished is listed even before
        // its intake exists (NO-INTAKE-UNTIL-STUDENT: the intake and its first batch are made with the first student placed).
        // rule-policy: technical cohorts-show-finished 2026-12-13 owner (COHORTS-SHOW-FINISHED): a finished course is listed without batches; no configurable value.
        const visible = groups.filter((g) => (cohortGroups.some((x) => x.courseId === g.id) || ready?.[g.id] === true) && !(ready && ready[g.id] === false));
        const q = courseQuery.trim().toLowerCase();
        const listed = q ? visible.filter((g) => `${g.code} ${g.name}`.toLowerCase().includes(q)) : visible;
        const g = visible.find((x) => x.id === pickCourse) ?? visible[0];
        // rule-policy: technical student-counts 2026-12-01 owner (STUDENT-COUNTS): students to assign per course; no configurable value.
        const toAssignOf = (id: string) => (enrolOpts?.students ?? []).filter((x) => x.courses.includes(id)).length;
        const countsOf = (id: string) => {
          const mine = cohortGroups.filter((x) => x.courseId === id);
          // rule-policy: technical course-students 2026-12-01 owner (COURSE-STUDENTS): count shown on the course; fixed, no configurable value.
          const n = mine.reduce((sum, x) => sum + (x.homeStudents ?? 0), 0);
          return `${mine.length === 2 ? "CoE + VoE" : (mine[0]?.calendar ?? "").toUpperCase() || "1 calendar"} · ${n} student${n === 1 ? "" : "s"}`;
        };
        // ENROL-STATE-TAG (owner 2026-12-09: "show as Paused or Open so it's easy to track"): each course's new-enrolment state.
        const tagOf = (id: string) => { const c = courses.find((x) => x.id === id); return ready && ready[id] === false ? "Paused" : enrolmentTag(c?.enrolment); };
        const tagEl = (id: string) => { const t = tagOf(id); return <span data-testid={`enrol-tag-${id}`} className={"inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold " + (t === "Open" ? "bg-green-100 text-green-800" : t === "Paused" ? "bg-amber-100 text-amber-900" : "bg-amber-50 text-amber-800")}>
          <i className={(t === "Open" ? "ri-checkbox-circle-line" : "ri-pause-circle-line")} aria-hidden="true" />{t === "Open" ? "Enrolments open" : t === "Paused" ? "Enrolments paused" : t}</span>; };
        // COHORTS-SIMPLE (owner 2026-12-17): the Simple view (the default) shows the batch cards of one course and side.
        // rule-policy: technical cohorts-simple 2026-12-17 owner (COHORTS-SIMPLE): a 5th view of the same batches; layout only, no configurable value.
        if (layout === "simple" && ownsAddress) return <BatchesHome inCohorts />;
        // COHORTS-VIEWS: Board, Timeline and Table instead of the columns (the dialogs and drawers above stay shared).
        if (layout !== "columns" && layout !== "simple" && ownsAddress) {
          const view = (b: ViewBatch) => rows.find((r) => r.id === b.id);
          return <CohortViews layout={layout} courses={visible.map((x) => ({ id: x.id, code: x.code, name: x.name }))} canManage={canManage}
            batches={rows.filter((r) => r.courseId && visible.some((x) => x.id === r.courseId) && (grouped.has(r.id) || cohortGroups.some((x) => x.parallels?.some((y) => y.id === r.id))))}
            sideOf={(b) => b.calendar} pickCourse={g?.id ?? ""} onPickCourse={setPickCourse}
            seats={seats} staff={batchStaff} roomNames={roomNames} trainerNames={trainerNames} inactive={inactive} problems={problems.byBatch}
            ended={(b) => endedCatchUp(b)}
            studentsOf={(b) => Math.max(b.members, activity[b.id]?.students ?? 0)}
            toAssign={toAssignOf}
            waitingOf={(id) => (enrolOpts?.students ?? []).filter((x) => x.courses.includes(id)).map((x) => ({ studentId: x.studentId, name: x.name, calendar: x.calendar, missing: x.missing }))}
            catchUpNeeded={(id) => cohortGroups.filter((x) => x.courseId === id).reduce((n, x) => n + (catchNeed[x.id]?.length ?? 0), 0)}
            // rule-policy: technical cohorts-views 2026-12-11 owner (COHORTS-VIEWS): display only, the same values the Columns view shows; no configurable value.
            enrolTag={(id) => { const t = tagOf(id); return t === "Open" ? "Enrolments open" : t === "Paused" ? "Enrolments paused" : t; }}
            onAssign={openAssign}
            onShowInColumns={(b) => {
              const grp = cohortGroups.find((x) => Object.values(x.batches).includes(b.id) || (x.catchUps ?? []).includes(b.id) || x.parallels?.some((y) => y.id === b.id));
              if (b.courseId) setPickCourse(b.courseId);
              if (b.courseId && b.calendar) setPickIntake((m) => ({ ...m, [b.courseId!]: b.calendar! }));
              if (grp) setPickItem((m) => ({ ...m, [grp.id]: b.id }));
              setDetailView("classes"); setShowAllBatches(true); setBatchQuery(""); setLayout("columns");
            }} />;
        }
        if (!visible.length) return <p className="rounded-xl border border-dashed border-background-300 p-6 text-sm text-foreground-500">No course is ready yet. A course shows here once its setup is finished (Courses); its CoE and VoE batches are made when the first student is placed.</p>;
        const toAssign = toAssignOf(g.id);
        // rule-policy: technical course-columns 2026-12-02 owner (COURSE-COLUMNS): layout widths only; no configurable value.
        // rule-policy: technical shrink-columns 2026-12-02 owner (SHRINK-COLUMNS): column widths only; no configurable value.
        return <div className={`grid gap-4 ${shrunk.courses ? "lg:grid-cols-[40px_minmax(0,1fr)]" : "lg:grid-cols-[minmax(180px,210px)_minmax(0,1fr)]"} lg:items-start`}>
          {shrunk.courses ? strip(`Courses · ${g.code}`, () => shrink("courses", false)) : <aside className="rounded-xl border border-background-200 bg-background-50 shadow-sm lg:sticky lg:top-4" aria-label="Courses">
            <div className="space-y-2 border-b border-background-200 p-3">
              <p className="flex items-center justify-between text-sm font-semibold text-foreground-950"><span>Courses <span className="font-normal text-foreground-500">({visible.length})</span></span>{foldBtn("courses")}</p>
              <input type="search" value={courseQuery} onChange={(e) => setCourseQuery(e.target.value)} placeholder="Search courses…" aria-label="Search courses"
                className="w-full rounded-md border border-background-300 bg-white px-2.5 py-1.5 text-sm" />
            </div>
            <ul className="max-h-[70vh] overflow-y-auto p-2">
              {listed.map((c) => {
                const on = c.id === g.id;
                const n = toAssignOf(c.id);
                return <li key={c.id}><button type="button" aria-current={on ? "true" : undefined} disabled={!!locked && !on} title={locked && !on ? "Only this batch's course can be shown here" : undefined} onClick={() => setPickCourse(c.id)}
                  className={`mb-1 flex w-full items-start gap-2 rounded-lg border-l-4 px-3 py-2 text-left ${locked && !on ? "cursor-not-allowed opacity-40 " : ""}${on ? "border-primary-500 bg-primary-50" : "border-transparent hover:bg-background-100"}`}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold text-foreground-950">{c.code}</span>
                    <span className="block text-xs text-foreground-700">{c.name}</span>
                    <span className="mt-0.5 block text-[11px] text-foreground-500">{countsOf(c.id)}</span>
                    <span className="mt-1 block">{tagEl(c.id)}</span>
                    {problems.byCourse[c.id] ? <span className="mt-1 block">{fixChip(problems.byCourse[c.id], "A batch of this course has classes without a trainer or room")}</span> : null}
                  </span>
                  {/* ASSIGN-FROM-COURSE (owner, 2026-12-02: "clicking 1 to assign opens the popup to pick the batch"). */}
                  {n ? <span role="button" tabIndex={0} title="Assign batch" onClick={(e) => { e.stopPropagation(); setPickCourse(c.id); openAssign(c.id); }}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.stopPropagation(); setPickCourse(c.id); openAssign(c.id); } }}
                    className="shrink-0 cursor-pointer rounded-full bg-amber-500 px-2 py-0.5 text-[11px] font-bold text-white hover:bg-amber-600">{n} to assign</span> : null}
                </button></li>;
              })}
              {!listed.length ? <li className="p-3 text-sm text-foreground-500">No course matches.</li> : null}
            </ul>
          </aside>}
          <section className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-background-200 bg-background-50 px-4 py-2.5 shadow-sm">
              <span className="rounded-md bg-primary-600 px-2 py-0.5 text-xs font-bold text-white">{g.code}</span>
              <span className="font-semibold text-foreground-950">{g.name}</span>
              {toAssign ? <button type="button" title="Open the students to assign" onClick={() => openAssign(g.id)}
                className="rounded-full bg-amber-500 px-2.5 py-0.5 text-xs font-bold text-white hover:bg-amber-600">{toAssign} to assign <i className="ri-arrow-right-line" aria-hidden="true" /></button> : null}
              {tagEl(g.id)}
              {problems.byCourse[g.id] ? fixChip(problems.byCourse[g.id], "A batch of this course has classes without a trainer or room: open it below") : null}
              <span className="ml-auto text-xs text-foreground-600">{countsOf(g.id)}{importWaiting[g.id] ? ` · ${importWaiting[g.id]} waiting to be placed` : ""}</span>
            </div>
            <div className="space-y-3">
              {(() => {
                // ONE-ROLLING-INTAKE (owner, 2026-12-01): one intake per course and CoE / VoE; imported students join it too
                const regular = cohortGroups.filter((x) => x.courseId === g.id);
                const calendarsTaken = new Set(regular.map((x) => x.calendar));
                return <>
                  <div className="space-y-2">
                    {canManage && ready?.[g.id] && calendarsTaken.size < 2 ? <div className="flex justify-end"> <button type="button" disabled={onboarding === g.id} onClick={() => void onboard(g.id, g.code)}
                        title="Creates the CoE and VoE batches from their master calendars' first start: Regular, Prerequisite (when the course has prerequisite units) and Catch-up batches"
                        className="rounded-md bg-primary-500 px-2.5 py-1 text-xs font-semibold text-background-50 hover:bg-primary-600 disabled:opacity-60">{onboarding === g.id ? "Creating…" : "+ Cohort"}</button></div> : null}
                    {ready && !ready[g.id] ? <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900">
                      <p className="font-semibold">Setup not finished</p>
                      <p className="mt-0.5">A Regular batch needs the course's master calendar and its weekly and daily timetables. Finish the setup first.</p>
                      {canManage ? <Link to={`/admin/lms/courses?course=${encodeURIComponent(g.id)}&setup=1`} className="mt-2 inline-flex rounded-md bg-primary-600 px-2.5 py-1 font-semibold text-white hover:bg-primary-700">Finish setup</Link> : null}
                    </div> : null}
                    {regular.length ? intakeCard(g.id, g.code, regular) : null}
                    {!regular.length ? <p className="rounded-md border border-dashed border-background-300 p-3 text-xs text-foreground-500">No students placed yet. The CoE and VoE batches are made when the first student is placed (students to assign, then Enrol in batch); each batch gets its trainer and room then.</p> : null}
                  </div>
                  {/* NO-ORPHANS (owner, 2026-12-01: "remove Students from aXcelerate and Older batches; no orphan entries"): only a warning
                      while imported students still wait to be placed in the intake. */}
                  {importWaiting[g.id] ? <div className="space-y-2">
                    <ImportSetupNotice courseId={g.id} refreshKey={importWaiting[g.id]} />
                    <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900">
                      <span><b>{importWaiting[g.id]}</b> imported student{importWaiting[g.id] === 1 ? " is" : "s are"} not in a batch yet.</span>
                      {canManage ? <button type="button" disabled={placing === g.id} onClick={() => void placeImported(g.id)} className="ml-auto rounded-md bg-amber-600 px-2.5 py-1 font-semibold text-white hover:bg-amber-700 disabled:opacity-50">{placing === g.id ? "Placing…" : "Place them in a batch"}</button> : null}
                    </div>
                  </div> : null}
                </>;
              })()}
            </div>
          </section>
        </div>;
      })()}
      {/* A cohort or batch opens in a dialog too, so the course list stays where it was. */}
      <Modal open={!!current} width="max-w-5xl" onClose={() => setSelected("")} title={current ? `${current.courseCode ?? ""} · ${current.name}` : ""}>
        {current ? batchPanel(current, true) : null}
      </Modal>
      {delOf ? <Modal open title={`Delete ${delOf.c.name || delOf.kind}`} onClose={() => setDelOf(null)} footer={<div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={() => setDelOf(null)} className="rounded-md border border-background-300 bg-white px-3 py-1.5 text-sm font-semibold text-foreground-800 hover:bg-background-50">Cancel</button>
        <button type="button" disabled={delBusy} data-testid="batch-delete-yes" onClick={() => { setDelBusy(true); setDelErr(""); void remove(delOf.c).then((m) => { setDelBusy(false); if (m) setDelErr(m); else setDelOf(null); }); }}
          className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50">{delBusy ? "Deleting…" : `Yes, delete ${delOf.c.name || delOf.kind}`}</button></div>}>
        <div className="space-y-2 text-sm" data-testid="batch-delete-confirm">
          <p className="text-foreground-800">Delete <b>{delOf.c.name || delOf.kind}</b>{delOf.c.courseCode ? ` (${delOf.c.courseCode})` : ""}?</p>
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-foreground-600"><li>Nobody is in it; its planned classes, units, rooms and trainers are removed with it.</li>
            <li>The database keeps it instead if it has attendance, or if a Regular batch still uses it as its PreReq (it says so here).</li><li>This cannot be undone.</li></ul>
          {delErr ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{delErr}</p> : null}
        </div>
      </Modal> : null}
      {cyclesOf ? <Drawer title={`${cyclesOf.courseCode ?? ""} · ${cyclesOf.name}: units by cycle`} onClose={() => setCyclesOf(null)} testId="batch-cycles-drawer">
        <BatchUnitCycles batchId={cyclesOf.id} />
      </Drawer> : null}
    </div>
  );
}

/** New Prerequisite / Catch-up batch (owner, 2026-11-30): made on the fly, no master calendar: course, unit, dates, its classes each week, seats. */
/** INTAKE-ENROL (owner 2026-12-01: "enrol student inside the intake; select only the regular batch start and the prereq start, so a batch is
 * assigned in 2 clicks"; "first it has to come in the intake as not assigned"; "the assign batch button is missing; the UI looks cluttered").
 * A card per student: name, CoE / VoE, the PreReq and Regular starts (next ones preselected) and an Assign batch button that is always
 * there; when details are missing it becomes Complete details (opens the student) with what is missing in one line. */
// BATCH-AT-FIRST-STUDENT (owner 2026-12-11, replaces ASSIGN-SETS-STAFF): no trainer / room step here; when the student's batch is new,
// the Add to batch steps ask for its trainer and room (Room and trainer).
/** PREREQ-REGULAR-PAIRS (owner 2026-12-14: "first radio button with prereq batch and its sub as regular batch with dates; second radio button with
 * another prereq batch, its sub as next regular unit; third ... third regular unit"): one choice = a PreReq batch (its dates and units) with,
 * under it, the Regular start that follows it (date and unit). */
// REGULAR-NAMES-MANUAL: R1 (Regular) / P1 (PreReq) names are the batch's title.
const shortName = (c: { name?: string | null }) => (c.name && /^[RPC]\d+ \((Regular|PreReq|Catch-up)\)$/.test(c.name) ? c.name : null);
function PreRegularPair({ run, regular, batch, selected, name, onPick, day }: { run: EnrolStart; regular?: EnrolStart; batch?: AssignRegBatch; selected: boolean;
  name: string; onPick: () => void; day: (d: string) => string }) {
  return <label className={`block cursor-pointer rounded border px-2 py-1.5 ${selected ? "border-sky-400 bg-white" : "border-sky-100 bg-white/60"}`} data-testid="assign-prereq-pair">
    <span className="flex flex-wrap items-center gap-1.5"><input type="radio" name={name} checked={selected} onChange={onPick} />
      <span className="rounded bg-sky-100 px-1 text-[11px] font-semibold text-sky-900">PreReq</span>
      <b className="text-sm text-foreground-900">{day(run.date)}</b><span className="text-sky-800">{run.end ? `to ${day(run.end)}` : ""}</span>
      <span className="font-semibold text-foreground-800">· {batch ? batch.name : "PreReq batch"}</span>
      {batch ? <span className="ml-auto text-foreground-500">{batch.filled}{batch.allowed !== null ? `/${batch.allowed}` : ""} students</span> : null}</span>
    <span className="ml-5 block text-sky-800">{run.units}</span>
    <span className="ml-5 mt-1 flex flex-wrap items-center gap-1.5 rounded border border-primary-100 bg-primary-50/50 px-1.5 py-1">
      <span className="rounded bg-primary-100 px-1 text-[11px] font-semibold text-primary-900">Regular</span>
      {regular ? <><b>{day(regular.date)}</b>{regular.end ? <span>to {day(regular.end)}</span> : null}<span className="text-foreground-600">· {regular.units}</span></> : <span className="text-foreground-500">No Regular start after it.</span>}</span>
  </label>;
}


function NotAssigned({ courseId, code, students, options, onEnrolled, onError }: { courseId: string; code: string; students: EnrolStudent[]; options: EnrolOptions;
  onEnrolled: (label: string) => Promise<void>; onError: (message: string) => void }) {
  const [pick, setPick] = useState<Record<string, { pre?: string; run?: string; reg?: string; batch?: string }>>({});
  // ASSIGN-BATCH-CARDS: the Regular batches of the course's CoE / VoE sides
  const [regBatches, setRegBatches] = useState<Record<string, AssignRegBatch[]>>({});
  const [preBatches, setPreBatches] = useState<Record<string, AssignRegBatch[]>>({});
  const groupKey = options.sides.filter((x) => x.courseId === courseId).map((x) => x.groupId).join(",");
  // ASSIGN-AFTER-CREATE (owner 2026-12-14: "second student should be getting assign only not create becasue we are not creating new batch"):
  // the batches are read again after every assign / close, so the batch made with the first student is offered (Assign batch) to the next.
  // rule-policy: technical assign-after-create 2026-12-14 owner (ASSIGN-AFTER-CREATE): re-reads intake_enrol_batches; no configurable value.
  const [batchTick, setBatchTick] = useState(0);
  useEffect(() => {
    let live = true;
    // rule-policy: technical assign-batch-cards 2026-12-11 owner (ASSIGN-BATCH-CARDS): reads the existing intake_enrol_batches; no configurable value.
    void Promise.all(groupKey.split(",").filter(Boolean).map((g) => supabase.rpc("intake_enrol_batches", { p_group: g })
      .then(({ data }) => [g, ((data as { regular?: AssignRegBatch[] } | null)?.regular ?? []), ((data as { prerequisite?: AssignRegBatch[] } | null)?.prerequisite ?? [])] as const))).then(async (l) => {
      if (live) setPreBatches(Object.fromEntries(l.map(([g, , p]) => [g, p])));
      // BOOKED-NOT-WAITING (owner 2026-12-14: "we already booked one student so cant show waiting for students"): a student booked into the
      // Regular batch and held until their PreReq ends shows as booked ("0/10 students · 1 booked, joins after PreReq"): owner, same day: "before
      // finishing prereq we cant start regular batch", so they are not counted in the batch until the PreReq is finished.
      // rule-policy: technical booked-not-waiting 2026-12-14 owner (BOOKED-NOT-WAITING): display only; no configurable value.
      const ids = l.flatMap(([, b]) => b.map((x) => x.id));
      const { data: w } = ids.length ? await supabase.from("batch_students").select("batch_id").in("batch_id", ids).eq("waiting_prereq", true).is("archived_at", null) : { data: [] };
      const held = new Map<string, number>(); for (const r of (w ?? []) as { batch_id: string }[]) held.set(r.batch_id, (held.get(r.batch_id) ?? 0) + 1);
      if (live) setRegBatches(Object.fromEntries(l.map(([g, b]) => [g, b.map((x) => ({ ...x, booked: held.get(x.id) ?? 0 }))])));
    });
    return () => { live = false; };
  }, [groupKey, batchTick, students.length]);
  const [busy, setBusy] = useState("");
  // DETAILS-BEFORE-ASSIGN (owner, 2026-12-03: "first ask these details; don't let the admin land this far; finish them before Assign batch"):
  // a student with missing details shows only step 1 (the missing items and Fill in details, which opens the fill-in dialog right here); the
  // PreReq / Regular starts and Assign batch come only once nothing is missing.
  // rule-policy: technical details-before-assign 2026-12-03 owner (DETAILS-BEFORE-ASSIGN): missing details completed before any start is shown; no configurable value.
  const [fill, setFill] = useState<EnrolStudent | null>(null);
  // ASSIGN-OPENS-STEPS (owner 2026-12-09): Assign batch opens the Add to batch steps (PreReq / Units, Room and trainer, Confirm) with the starts picked here.
  const [steps, setSteps] = useState<{ st: EnrolStudent; pre?: string; reg?: string; batch?: string; newBatch?: boolean } | null>(null);
  // ASSIGN-NEW-OR-EXISTING (owner 2026-12-14: "Give each student two option: do you want to create new batch or assign to existing batch; for new
  // batch current flow is there, and for assign just allow assignment and show the schedule of batch"): the admin's choice per student; without
  // one, an existing batch when one can take the student, else a new one.
  // rule-policy: technical assign-new-or-existing 2026-12-14 owner (ASSIGN-NEW-OR-EXISTING): the admin's choice per student; no configurable value.
  const [modes, setModes] = useState<Record<string, "new" | "existing">>({});
  const sideOf = (cal: "coe" | "voe") => options.sides.find((x) => x.courseId === courseId && x.calendar === cal);
  // ONE-STUDENT-AT-A-TIME (owner 2026-12-10: "only one student at a time: once one is selected, the other students are greyed out"): the
  // first card touched becomes the one being assigned; the others are greyed and can't be clicked until it is assigned or let go.
  const [only, setOnly] = useState<string | null>(null);
  useEffect(() => { if (only && !students.some((x) => x.studentId === only)) setOnly(null); }, [only, students]);
  const calOf = (st: EnrolStudent) => st.chosen?.[courseId]?.calendar ?? st.calendar;
  const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const sel = "mt-0.5 w-full rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm";
  return <section className="border-b border-amber-200 bg-amber-50/50 px-3 py-3" data-testid="not-assigned">
    <p className="text-sm font-bold text-amber-900">Students to assign · {students.length}</p>
    <p className="mb-2 text-xs text-foreground-600">Check the start dates, then Assign batch. When no batch has a seat, the trainer, room and class times are picked next.</p>
    <>
    <ul className="grid gap-2 lg:grid-cols-2">{students.map((st) => {
      const p = pick[st.studentId] ?? {};
      // ASSIGN-PREFILL (owner 2026-12-02: "prefill the assign batch popup with dates from the form"): CoE / VoE, the PreReq start and the
      // start date the student chose on the application are preselected when they are still offered.
      // rule-policy: technical assign-prefill 2026-12-02 owner (ASSIGN-PREFILL): the application's choices preselected; fixed, no configurable value.
      const ch = st.chosen?.[courseId];
      // ASSIGN-NEXT-3 (owner, 2026-12-02: "no choice of CoE / VoE: we know it when the student is activated; preselect the upcoming batch and
      // show the next 3 unit dates to pick one: PreReq first when needed, then Regular").
      const cal = ch?.calendar ?? st.calendar;
      const fromForm = true;
      const side = sideOf(cal);
      // PREREQ-TWO-MONTHS (owner 2026-12-01: "prereq should display the upcoming 2 months' batches at the time of assignment"): the PreReq runs
      // starting in the next 2 months (the next one when none does).
      // rule-policy: technical prereq-two-months 2026-12-01 owner (PREREQ-TWO-MONTHS): two months of PreReq runs offered; no configurable value.
      const allPres = side?.hasPrereq ? side.prereqStarts : [];
      // ASSIGN-3-MONTHS (owner, 2026-12-02: "give me the upcoming 3 months' options"): every start in the next 3 months (the next one when none).
      const today = new Date().toISOString().slice(0, 10);
      // ASSIGN-THREE-STARTS (owner 2026-12-09: "allow 3 units to show here as start date so the admin can change it"): the next 3 starts.
      // UNIT-WEEK-ALIGN (owner 2026-12-11: "PreReq batch should be set based on the regular batch: it starts the week before"): the PreReq
      // is the run planned for the picked Regular start (whole Monday-Sunday weeks ending the Sunday before it); a Regular start too soon
      // for its PreReq is not offered.
      // rule-policy: technical unit-week-align 2026-12-11 owner (UNIT-WEEK-ALIGN): PreReq from the Regular start; no configurable value.
      const needsPre = allPres.length > 0;
      const preFor = (date?: string) => (date ? allPres.find((x) => x.target === date && x.date >= today) : undefined);
      // PREREQ-FIRST (owner 2026-12-14: "need to show Prereq as main start date and its sub category as unit"): with a PreReq, its start is
      // step 1 (the next 3 runs, each with its units under it) and the Regular starts offered are those after the run picked.
      // rule-policy: technical prereq-first 2026-12-14 owner (PREREQ-FIRST): order of the choices; the server checks the dates; no configurable value.
      // ONE-PREREQ-RUN (owner 2026-12-14: "remove unwanted things and move above"): only the next PreReq batch is listed; a later unit's row shows
      // the units it still needs from the later batches ("Then ...").
      // rule-policy: technical one-prereq-run 2026-12-14 owner (ONE-PREREQ-RUN): display only; no configurable value.
      // rule-policy: technical prereq-regular-pairs 2026-12-14 owner (PREREQ-REGULAR-PAIRS): the next 3 PreReq batches, each with its Regular start; no configurable value.
      const inRun = (d: string | undefined, x: EnrolStart) => !!d && d >= x.date && d <= (x.end ?? x.date);
      // START-FIXED (owner 2026-12-15: "we already have start date selected by student it cant be changed so dont ask to change"): the start
      // the student chose on the application (and its PreReq) is fixed while it is still ahead: shown, not offered as a choice. Without one,
      // or once it has passed, the next starts are offered as before.
      // rule-policy: technical start-fixed 2026-12-15 owner (START-FIXED): the application's start is kept; the server checks the dates; no configurable value.
      const fixedReg = ch?.start && ch.start > today ? (side?.regularStarts ?? []).find((x) => x.date === ch.start) ?? { date: ch.start, units: "" } : undefined;
      const fixedRun = fixedReg && needsPre ? allPres.find((x) => x.target === fixedReg.date) ?? allPres.find((x) => inRun(ch?.prereq ?? undefined, x)) : undefined;
      const fixed = !!fixedReg && (!needsPre || !!fixedRun);
      // START-FROM-STUDENT (owner 2026-12-15: "we cant ask this to user. User has already selected this"; chose: wait for the student): with no
      // start on the application (or one that has passed, or no PreReq run before it) no dates are offered; Assign batch waits for the student.
      // rule-policy: technical start-from-student 2026-12-15 owner (START-FROM-STUDENT): the start comes only from the application; no configurable value.
      const waitWhy = !ch?.start ? "No start date on the application yet: the student picks it on their application."
        : ch.start <= today ? `The start chosen on the application (${day(ch.start)}) has passed: the student picks a new one on their application.`
        : needsPre && !fixedRun ? `No PreReq batch is planned before the start chosen on the application (${day(ch.start)}): plan one, or the student picks another start.` : "";
      const preRuns = fixed ? (fixedRun ? [fixedRun] : []) : needsPre ? allPres.filter((x) => x.date >= today).slice(0, 3) : [];
      const selRun = preRuns.find((x) => x.date === p.run && inRun(p.pre, x)) ?? preRuns.find((x) => inRun(p.pre, x)) ?? (ch?.start ? preRuns.find((x) => x.target === ch.start) : undefined) ?? preRuns[0];
      const preAt = selRun?.date;
      const regFrom = selRun?.target ?? null;
      const regsAll = (side?.regularStarts ?? []).filter((x) => !needsPre || (!!regFrom && x.date >= regFrom));
      const formReg = ch?.start ? regsAll.find((x) => x.date === ch.start) : undefined;
      const regs0 = regsAll.filter((x) => x.date >= today).slice(0, 3);
      const regs = fixed && fixedReg ? [fixedReg] : formReg && !regs0.includes(formReg) ? [...regs0, formReg].sort((a, b) => a.date.localeCompare(b.date)) : regs0;
      const reg = regs.find((x) => x.date === p.reg) ?? (fromForm && ch?.start ? regs.find((x) => x.date === ch.start) : undefined) ?? regs[0];
      // ASSIGN-BATCH-CARDS: every Regular batch with its next 3 unit starts (after the PreReq), its class times and its seats; a batch with
      // no students yet is waiting and shows its basic calendar (planned times, the other days free). A start of a batch picks both.
      // rule-policy: technical assign-batch-cards 2026-12-11 owner (ASSIGN-BATCH-CARDS): display and the existing Add to batch steps; no configurable value.
      const bl = side?.groupId ? regBatches[side.groupId] : undefined;
      const canWaitHere = needsPre;
      const bOpts = (bl ?? []).map((b) => ({ b, waiting: !b.filled && !b.booked, isFull: b.allowed !== null && b.filled >= b.allowed,
        // the batch follows the master calendar: its next 3 starts are the master's (the one from the application kept), with the batch's own unit when it has it
        starts: regs.map((x) => { const u = b.upcoming.find((y) => y.start === x.date); return { start: x.date, end: u?.end ?? x.end ?? null, label: u ? [u.code, u.name].filter(Boolean).join(" ") : x.units }; }) }));
      const usable = (o: (typeof bOpts)[number]) => (o.b.active || o.waiting) && (!o.isFull || canWaitHere) && o.starts.length > 0;
      const bPick = bOpts.find((o) => o.b.id === p.batch && usable(o)) ?? bOpts.find((o) => usable(o) && o.starts.some((u) => u.start === reg?.date)) ?? bOpts.find(usable);
      const bReg = bPick ? (bPick.starts.find((u) => u.start === p.reg) ?? bPick.starts.find((u) => u.start === reg?.date) ?? bPick.starts[0]).start : undefined;
      // CREATE-OR-ASSIGN (owner 2026-12-13: "First time create and assign second time create and ask or just assign but proper allocation"):
      // no Regular batch yet (first student) or every one full (and the student cannot wait for a seat): the batch is created with this student
      // (Create batch and assign: the course's trainer and rooms, then the week grid); a batch with a free seat: Assign batch.
      // rule-policy: technical create-or-assign 2026-12-13 owner (CREATE-OR-ASSIGN): create only when no batch can take the student; no configurable value.
      const canExisting = bOpts.some(usable);
      const mode = canExisting ? (modes[st.studentId] ?? "existing") : "new";
      const createNew = mode === "new";
      const regAt = createNew ? reg?.date : bReg ?? reg?.date;
      const pre = selRun;
      // PREREQ-RUN-PICK: the 3 PreReq runs closest before the Regular start (the run planned for it preselected); the start picked may be any unit's.
      const formNote = ch && (ch.start || ch.prereq || ch.calendar) ? [
        ch.calendar ? ch.calendar.toUpperCase() : "",
        ch.prereq ? `PreReq ${day(ch.prereq)}${fromForm && pre?.date !== ch.prereq ? " (now set from the Regular start)" : ""}` : "",
        ch.start ? `start ${day(ch.start)}${fromForm && !regs.some((x) => x.date === ch.start) ? " (no longer offered)" : ""}` : ""].filter(Boolean).join(" · ") : "";
      const set = (v: Partial<{ pre: string; run: string; reg: string; batch: string }>) => setPick((m) => ({ ...m, [st.studentId]: { ...p, ...v } }));
      // the owner (2026-12-01: "no need to put study reason here"): every missing detail, the study reason included, is completed on the student page
      const otherMissing = st.missing;
      const noApp = !st.applications.includes(courseId) && !options.canDirect;
      // rule-policy: technical intake-enrol 2026-12-01 owner (INTAKE-ENROL): what blocks Assign batch, as the database checks it; no configurable value.
      const why = noApp ? "Needs an application for this course." : waitWhy ? "Waiting for the student's start date." : !side ? `This course has no ${cal === "coe" ? "CoE" : "VoE"} batch.` : !regs.length ? "No Regular start ahead: use Keep running." : "";
      // rule-policy: technical intake-enrol 2026-12-01 owner (INTAKE-ENROL): missing details first (Complete details), then Assign batch; no configurable value.
      const action = <button type="button" disabled={!!busy || !!why} onClick={() => { if (side) setSteps({ st, pre: preAt, reg: regAt, batch: createNew ? undefined : bPick?.b.id, newBatch: createNew && canExisting }); }} className={btnPrimary}
        data-testid={createNew ? "assign-create" : "assign-existing"}>{busy === st.studentId ? "Assigning…" : createNew ? "Create batch and assign" : "Assign batch"}</button>;
      const locked = !!only && only !== st.studentId, mine = only === st.studentId;
      // rule-policy: technical one-student-at-a-time 2026-12-10 owner (ONE-STUDENT-AT-A-TIME): display only; no configurable value.
      return <li key={st.studentId} onClickCapture={() => { if (!only) setOnly(st.studentId); }} aria-disabled={locked || undefined} inert={locked || undefined} data-testid="assign-student"
        className={`rounded-lg border bg-white p-3 shadow-sm transition ${locked ? "pointer-events-none select-none border-background-200 opacity-40 grayscale" : mine ? "border-primary-400 ring-2 ring-primary-300" : "border-background-200"}`}>
        <div className="flex items-start gap-2">
          <Link to={`/admin/students/${st.studentId}`} className="min-w-0 flex-1 font-semibold leading-tight text-foreground-950 hover:text-primary-700">{st.name}
            <span className="block text-xs font-normal text-foreground-500">{st.number ?? ""}</span></Link>
          <span className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-bold text-white ${cal === "coe" ? "bg-primary-600" : "bg-sky-700"}`} title="The student's calendar">{cal === "coe" ? "CoE" : "VoE"}</span>
        </div>
        {otherMissing.length ? <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-2.5" data-testid="assign-details-first">
          <p className="flex items-center gap-2 text-sm font-semibold text-amber-950"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-600 text-[11px] font-bold text-white">1</span>
            Fill in {otherMissing.length} missing detail{otherMissing.length === 1 ? "" : "s"} first</p>
          <ul className="mt-1.5 flex flex-wrap gap-1">{otherMissing.map((m) => <li key={m} className="rounded-full border border-amber-300 bg-white px-2 py-0.5 text-xs">{m}</li>)}</ul>
          <button type="button" onClick={() => setFill(st)} className="mt-2 w-full rounded-md bg-amber-600 px-3 py-2 text-sm font-semibold text-white hover:bg-amber-700">Fill in details</button>
          <p className="mt-1.5 text-xs text-foreground-600">The start dates and Assign batch show once every detail is in.</p>
        </div> : <>
        {waitWhy && !noApp ? <div className="mt-2 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950" data-testid="assign-start-wait">
          <i className="ri-time-line mt-0.5 text-base text-amber-700" aria-hidden="true" />
          <span className="min-w-0 flex-1"><b className="block text-sm">Waiting for the student&rsquo;s start date</b>{waitWhy}
            <Link to={`/admin/students/${st.studentId}`} className="mt-1 block font-semibold text-primary-700 hover:underline">Open the student and their application</Link></span></div> : null}
        {waitWhy && !noApp ? null : <>
        {formNote && !fixed ? <p className="mt-1.5 text-xs text-foreground-600" data-testid="assign-from-form"><span className="font-semibold">From the application:</span> {formNote}</p> : null}
        {fixed && fixedReg ? <div className="mt-2 rounded-lg border border-background-200 bg-background-50 p-2.5 text-xs" data-testid="assign-start-fixed">
          <p className="flex items-center gap-1.5 font-semibold text-foreground-800"><i className="ri-lock-line text-foreground-500" aria-hidden="true" />Start dates chosen on the application</p>
          <ol className="mt-1.5 space-y-1.5">
            {fixedRun ? <li className="flex items-start gap-2 rounded-md border border-sky-200 bg-white px-2 py-1.5">
              <span className="mt-0.5 rounded bg-sky-100 px-1.5 text-[11px] font-semibold text-sky-900">PreReq</span>
              <span className="min-w-0 flex-1"><b className="text-sm text-foreground-900">{day(fixedRun.date)}</b>{fixedRun.end ? <span className="text-foreground-600"> to {day(fixedRun.end)}</span> : null}
                <span className="block text-foreground-600">{fixedRun.units}</span></span>
              {(() => { const pb = side?.groupId ? (preBatches[side.groupId] ?? []).find((b) => b.start === fixedRun.date) : undefined;
                return <span className="shrink-0 text-right text-foreground-500">{pb ? <><b className="block text-foreground-800">{pb.name}</b>{pb.filled}{pb.allowed !== null ? `/${pb.allowed}` : ""} students</> : "PreReq batch"}</span>; })()}</li> : null}
            <li className="flex items-start gap-2 rounded-md border border-primary-200 bg-white px-2 py-1.5">
              <span className="mt-0.5 rounded bg-primary-100 px-1.5 text-[11px] font-semibold text-primary-900">Regular</span>
              <span className="min-w-0 flex-1"><b className="text-sm text-foreground-900">{day(fixedReg.date)}</b>{fixedReg.end ? <span className="text-foreground-600"> to {day(fixedReg.end)}</span> : null}
                {fixedReg.units ? <span className="block text-foreground-600">{fixedReg.units}</span> : null}</span></li>
          </ol>
        </div> : null}
        {!canExisting ? <p className="mt-2 flex items-start gap-1.5 rounded-md border border-primary-200 bg-primary-50 px-2.5 py-2 text-xs text-primary-900" data-testid="assign-mode-new-only">
          <i className="ri-add-circle-line mt-0.5" aria-hidden="true" /><span><b>A new Regular batch</b> is made with this student{bOpts.length ? ` (no ${cal === "coe" ? "CoE" : "VoE"} batch has a seat)` : " (the first student of this course)"}. You pick its trainer, room and class times next.</span></p>
        : <fieldset className="mt-2 grid gap-1.5 sm:grid-cols-2" data-testid="assign-mode">
          <legend className="mb-1 text-xs font-semibold text-foreground-800">Place this student in</legend>
          {([["existing", "An existing batch", canExisting ? `${bOpts.filter(usable).length} batch${bOpts.filter(usable).length === 1 ? "" : "es"} can take this student: pick one and see its schedule.` : bOpts.length ? "No batch can take this student (full or not active)." : "No batch yet: the first student makes it."],
             ["new", "A new batch", "A new Regular batch for this student: you pick its trainer, room and class times next."]] as ["existing" | "new", string, string][]).map(([m, label, help]) => {
            const off = m === "existing" && !canExisting;
            return <label key={m} className={`flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs ${off ? "cursor-not-allowed border-background-200 bg-background-50 opacity-60" : mode === m ? "cursor-pointer border-primary-400 bg-primary-50" : "cursor-pointer border-background-200 bg-white"}`} data-testid={`assign-mode-${m}`}>
              <input type="radio" name={`mode-${st.studentId}`} disabled={off} checked={mode === m} onChange={() => setModes((x) => ({ ...x, [st.studentId]: m }))} className="mt-0.5" />
              <span><b className="text-sm text-foreground-900">{label}</b><span className="block text-foreground-600">{help}</span></span></label>;
          })}
        </fieldset>}
        {fixed && createNew ? null : <div className="mt-2 space-y-2">
          {/* // rule-policy: technical assign-next-3 2026-12-02 owner (ASSIGN-NEXT-3): the starts of the next 3 months offered, the first preselected; the server checks the order. No configurable value. */}
          {needsPre && !fixed ? <div className="rounded-md border border-sky-200 bg-sky-50 px-2.5 py-2 text-xs text-sky-950" data-testid="assign-prereq-from-regular">
            <p className="font-semibold">1. PreReq batch and the Regular start after it</p>
            {preRuns.length ? <div className="mt-1 grid gap-1.5">{preRuns.map((run) => <PreRegularPair key={run.date} run={run} day={day} name={`pre-${st.studentId}`}
              regular={(side?.regularStarts ?? []).find((x) => x.date === run.target)} selected={selRun?.date === run.date}
              batch={side?.groupId ? (preBatches[side.groupId] ?? []).find((b) => b.start === run.date) : undefined}
              onPick={() => set({ pre: run.date, run: run.date, reg: run.target })} />)}</div>
              : <p className="mt-0.5 text-sky-800">No PreReq start ahead.</p>}</div> : null}
          {/* ASSIGN-NOT-CREATE (owner 2026-12-14: "we are just assigning to batch we are not creating new"): with a PreReq and no Regular batch yet,
              no Regular choice or line is shown (owner: "remove this"): each PreReq start already shows its Regular start. */}
          {/* // rule-policy: technical assign-not-create 2026-12-14 owner (ASSIGN-NOT-CREATE): display only; the server checks the dates; no configurable value. */}
          {needsPre && createNew ? null : <fieldset><legend className="text-xs font-semibold text-foreground-700">{fixed ? (createNew ? "Regular start" : "Pick the Regular batch for this start") : <>{needsPre ? "2. " : ""}{createNew ? "Regular start" : "Regular batches and their next starts"}</>}{needsPre && !fixed ?<span className="font-normal text-foreground-500"> (after the PreReq; each unit Monday to Sunday)</span> : null}</legend>
            {createNew ? <p className="mt-1 rounded-md border border-primary-200 bg-primary-50 px-2 py-1.5 text-xs text-primary-900" data-testid="assign-create-note">
              <i className="ri-add-circle-line mr-1" aria-hidden="true" />{canExisting ? "A new Regular batch is made for this student." : bOpts.length ? `No ${cal === "coe" ? "CoE" : "VoE"} Regular batch can take this student.` : ""} The trainer, rooms and class times are picked next.</p> : null}
            {!createNew ? <div className="mt-1 grid gap-2" data-testid="assign-reg-batches">{bOpts.map((o) => {
              const on = bPick?.b.id === o.b.id, ok = usable(o);
              return <div key={o.b.id} className={`rounded-md border p-2 text-xs ${on ? "border-primary-400 bg-primary-50/60" : "border-background-200"} ${ok ? "" : "opacity-50"}`} data-testid="assign-reg-batch">
                <p className="flex flex-wrap items-center gap-1.5"><b className="text-foreground-900">{o.b.name}</b>
                  {o.waiting ? <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">Waiting for students</span> : null}
                  {!o.b.active && !o.waiting ? <span className="rounded bg-background-200 px-1.5 py-0.5 text-[10px] font-bold">Disabled</span> : null}
                  {o.isFull ? <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-800">Full</span> : null}
                  <span className="ml-auto text-foreground-500">{o.b.filled}{o.b.allowed !== null ? `/${o.b.allowed}` : ""} students{o.b.booked ? ` · ${o.b.booked} booked, joins after PreReq` : ""}{o.b.room ? ` · ${o.b.room}` : ""}</span></p>
                <WeekStrip week={o.b.week} waiting={o.waiting} />
                {/* ASSIGN-NEW-OR-EXISTING: the batch's schedule (its upcoming units and dates) */}
                {o.b.upcoming.length ? <details className="mt-1" data-testid="assign-batch-schedule"><summary className="cursor-pointer font-semibold text-foreground-700">Schedule · {o.b.upcoming.length} upcoming unit{o.b.upcoming.length === 1 ? "" : "s"}</summary>
                  <ol className="mt-1 space-y-0.5">{o.b.upcoming.map((u, k) => <li key={`${u.start}-${k}`} className="flex flex-wrap gap-x-1.5"><b>{u.code ?? "Unit"}</b><span className="text-foreground-600">{day(u.start)} – {day(u.end)}</span>{u.name ? <span className="text-foreground-500">{u.name}</span> : null}</li>)}</ol></details> : null}
                {o.waiting ? <p className="mt-0.5 text-[10px] text-amber-900">{o.b.week.length ? "Planned times: trainer, room and times are fixed with the first student." : "No class times yet: every day is free until the first student is assigned."}</p> : null}
                <div className="mt-1.5 grid gap-1">{o.starts.length ? o.starts.map((u) => <label key={u.start} className={`flex items-start gap-2 rounded border px-2 py-1 ${ok ? "cursor-pointer" : ""} ${on && bReg === u.start ? "border-primary-400 bg-white" : "border-background-200 bg-white/60"}`}>
                  <input type="radio" name={`reg-${st.studentId}`} disabled={!ok} checked={on && bReg === u.start} onChange={() => set({ reg: u.start, batch: o.b.id })} className="mt-0.5" />
                  <span><b>{day(u.start)}</b>{u.end ? ` – ${day(u.end)}` : ""}<span className="block text-foreground-600">{u.label}</span></span></label>)
                  : <p className="text-foreground-500">No unit start ahead{pre?.end ? " after the PreReq" : ""}.</p>}</div>
              </div>; })}</div>
            : <div className="mt-1 grid gap-1">{regs.length ? regs.map((x) => <label key={x.date} className={`flex cursor-pointer items-start gap-2 rounded-md border px-2 py-1.5 text-xs ${reg?.date === x.date ? "border-primary-400 bg-primary-50" : "border-background-200"}`}>
              <input type="radio" name={`reg-${st.studentId}`} checked={reg?.date === x.date} onChange={() => set({ reg: x.date })} className="mt-0.5" />
              <span><b>{day(x.date)}</b><span className="block text-foreground-600">{x.units}</span></span></label>) : <p className="text-xs text-foreground-500">No start ahead.</p>}</div>}</fieldset>}
        </div>}</>}
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {action}
          {why ? <span className="text-xs text-amber-900">{why}</span> : null}
          {/* // rule-policy: technical one-student-at-a-time 2026-12-10 owner (ONE-STUDENT-AT-A-TIME): let go of the student being assigned; display only. */}
          {mine && students.length > 1 ? <button type="button" onClick={(e) => { e.stopPropagation(); setOnly(null); }} className="ml-auto text-xs font-semibold text-foreground-600 underline" data-testid="assign-other-student">Pick another student</button> : null}
        </div></>}
      </li>;
    })}</ul>
    {fill ? <EnrolInBatch studentId={fill.studentId} open onClose={() => { setFill(null); setBatchTick((n) => n + 1); void onEnrolled(""); }} onDone={() => undefined} /> : null}
    {steps ? <EnrolInBatch studentId={steps.st.studentId} open start={{ courseId, regular: steps.reg ?? null, batch: steps.batch ?? null, prereq: steps.pre ?? null, room: null, trainer: null, newBatch: !!steps.newBatch }}
      /* // rule-policy: technical batch-at-first-student 2026-12-11 owner (BATCH-AT-FIRST-STUDENT): batch made with its first student, trainer and room picked then; no configurable value. */
      onClose={() => { setSteps(null); setBatchTick((n) => n + 1); }} onDone={() => { const n = steps.st.name; setSteps(null); setBatchTick((t) => t + 1); setOnly(null); void onEnrolled(`${n} assigned (${code}).`); }} /> : null}
    </>
  </section>;
}

function NewOnflyBatch({ type, initialCourse, group, assign, batchId, onCreated, onCancel }: { type: CohortType; initialCourse?: string; group?: CohortGroup; assign?: AssignTarget; batchId?: string; onCreated: (label: string) => void; onCancel: () => void }) {
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [units, setUnits] = useState<{ id: string; code: string; name: string }[]>([]);
  const today = new Date().toISOString().slice(0, 10);
  // In a cohort, a Prerequisite unit runs alongside the Regular batch: it starts on the cohort's start date unless changed.
  const first = group && type === "prerequisite" && group.start > today ? group.start : today;
  const [f, setF] = useState({ course: initialCourse ?? "", unit: "", start: first, end: first, capacity: "15", name: "" });
  // SCOPE-END (owner 2026-12-18): the start date stops at the qualification's scope end date
  const onflyScope = useCourseScopes()[f.course];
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

  // CATCH-UP-END-FROM-HOURS (owner, 2026-12-03: "catch-up can't have an open calendar"): a catch-up unit's end follows from its hours
  // (the student's need when one is assigned, else the unit's hours), its start and the weekly sessions (catch_up_end_for).
  const cuMode = type === "catch_up";
  const [cuHours, setCuHours] = useState<number | null>(null);
  useEffect(() => {
    if (!cuMode || !f.unit) return;
    let live = true;
    // rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught (the student's need, else the unit's hours); the database refuses another end. No configurable value.
    const read = assign ? supabase.rpc("catch_up_need", { p_enrolment: assign.enrolmentId, p_unit: f.unit }).then(({ data }) => Number((data as { hours?: number } | null)?.hours ?? 0))
      : supabase.from("cms_course_units").select("slit_hours, nominal_hours").eq("id", f.unit).maybeSingle().then(({ data }) => { const u = data as { slit_hours: number | null; nominal_hours: number | null } | null; return Number(u?.slit_hours || u?.nominal_hours || 0); });
    void read.then((h) => { if (live) setCuHours(h); });
    return () => { live = false; };
  }, [cuMode, f.unit, assign]);
  useEffect(() => {
    if (!cuMode || !f.start || !cuHours || !week.length) return;
    let live = true;
    const t = window.setTimeout(() => {
      // rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught (the student's need, else the unit's hours); the database refuses another end. No configurable value.
      void supabase.rpc("catch_up_end_for", { p_course: f.course, p_from: f.start, p_week: week.map((w) => ({ weekday: w.weekday, start: w.start, end: w.end })), p_hours: cuHours })
        .then(({ data }) => { if (live) setF((x) => ({ ...x, end: (data as string | null) ?? "" })); });
    }, 300);
    return () => { live = false; window.clearTimeout(t); };
  }, [cuMode, f.start, f.course, cuHours, week]);
  // AVAILABILITY (owner, 2026-11-30): only free times, rooms and trainers (WeekClassesEditor, shared with the PreReq master calendars).
  // rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught (the student's need, else the unit's hours); the database refuses another end. No configurable value.
  const avUntil = f.end || (() => { const d = new Date(`${f.start}T00:00:00`); d.setDate(d.getDate() + 84); return d.toISOString().slice(0, 10); })();
  const av = useWeekAvailability(week, f.start, cuMode ? avUntil : f.end);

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
    // CATCH-UP-DETAIL: assigning from a chosen catch-up batch puts the unit in that batch, then the student.
    if (group && assign && batchId) {
      const added = await supabase.rpc("catch_up_batch_unit_add", { p_batch: batchId, p_unit: assign.unitId, p_start: f.start, p_end: f.end, p_week });
      if (added.error) { setBusy(false); setError(added.error.message); return; }
      // rule-policy: technical catch-up-detail Places a waiting student in the chosen catch-up batch; the server checks the unit, dates and seats.
      const joined = await supabase.rpc("cohort_add_member", { p_cohort: batchId, p_enrolment: assign.enrolmentId, p_role: "add_on", p_unit: assign.unitId, p_reason: "Catch-up" });
      setBusy(false);
      if (joined.error) { setError(`${assign.code} was added to the batch, but ${assign.student} was not placed: ${joined.error.message}`); return; }
      onCreated(`${assign.student} placed in the catch-up batch for ${assign.code} (${fmt(f.start)} – ${fmt(f.end)}).`);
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
  problems.push(...weekProblems(week, av));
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
            {/* // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value. */}
            {prereqPlan === null ? <li className="list-none"><LoadingState variant="list" rows={3} label="Loading the prerequisite units" /></li> : prereqPlan.units.length ? prereqPlan.units.map((u) => <li key={u.unitId}><b>{u.code}</b> {u.name} <span className="text-xs text-foreground-500">· {u.weeks} wk · {fmt(u.start)} – {fmt(u.end)}</span></li>)
              : <li className="text-amber-800">This course has no prerequisite units. Set prerequisites on its units first (Courses › Units).</li>}
          </ul></div> : <label className="text-sm font-medium text-foreground-700 md:col-span-2">Unit<SearchableSelect className={`${input} mt-1`} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>
          {units.map((u) => <option key={u.id} value={u.id}>{u.code} · {u.name}</option>)}</SearchableSelect></label>}
        <label className="text-sm font-medium text-foreground-700">Starts<DatePicker type="date" min={today} max={onflyScope?.endDate ?? undefined} className={`${input} mt-1`} value={f.start} onChange={(e) => setF({ ...f, start: e.target.value, end: f.end < e.target.value ? e.target.value : f.end })} /></label>
        {prereqMode ? <p className="text-sm font-medium text-foreground-700">Ends<span className="mt-1 block rounded-lg border border-background-200 bg-background-100 px-3 py-2 font-normal">{prereqPlan?.end ? fmt(prereqPlan.end) : "—"}</span><span className="mt-1 block text-xs font-normal text-foreground-500">Worked out from the units</span></p>
          // rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught (the student's need, else the unit's hours); the database refuses another end. No configurable value.
          : cuMode ? <p className="text-sm font-medium text-foreground-700">Ends<span className="mt-1 block rounded-lg border border-background-200 bg-background-100 px-3 py-2 font-normal" data-testid="onfly-catch-up-end">{f.end ? fmt(f.end) : "—"}</span>
            <span className="mt-1 block text-xs font-normal text-foreground-500">Worked out: {cuHours ? `${cuHours} h to teach` : "the unit's hours"} with these sessions</span></p>
          : <label className="text-sm font-medium text-foreground-700">Ends<DatePicker type="date" min={f.start} max={maxEnd} className={`${input} mt-1`} value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></label>}
        {!group ? <><label className="text-sm font-medium text-foreground-700">Seats<input type="number" min={1} className={`${input} mt-1`} value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></label>
        {prereqMode ? <p className="text-sm font-medium text-foreground-700">Name<span className="mt-1 block rounded-lg border border-background-200 bg-background-100 px-3 py-2 font-normal">{f.name || "—"}</span></p>
          : <label className="text-sm font-medium text-foreground-700">Name<input className={`${input} mt-1`} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Unit, kind and start date" /></label>}</> : null}
      </div>
      {/* // rule-policy: technical catch-up-end-from-hours 2026-12-03 owner (CATCH-UP-END-FROM-HOURS): a catch-up unit ends when its hours are taught (the student's need, else the unit's hours); the database refuses another end. No configurable value. */}
      {cuMode ? <SessionPlanner av={av} onWeek={setWeek} disabled={busy} /> : null}
      <WeekClassesTable week={week} onChange={setWeek} av={av} fitKey={f.start} course={{ courseId: f.course }} />
      {problems.length ? <ul className="list-disc rounded-lg bg-amber-50 p-3 pl-7 text-sm text-amber-900">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      <div className="flex justify-end gap-2 border-t border-background-200 pt-3"><button className={btn} onClick={onCancel}>Cancel</button>
        <button disabled={busy || !f.course || (prereqMode ? !prereqPlan?.units.length : !f.unit) || problems.length > 0} className={`${btnPrimary} px-4 py-2`} onClick={() => void create()}>{busy ? "Saving…" : assign ? `Add the class and assign ${assign.student}` : prereqMode ? (group ? "Add the prerequisite units" : "Create prerequisite batch") : group ? "Add unit" : `Create ${label} batch`}</button></div>
    </section>
  );
}

function NewCohort({ initialCourse, onCreated, onCancel }: { initialCourse?: string; onCreated: (id: string, label: string) => void; onCancel: () => void }) {
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  // WEEKLY-HOURS-ONLY (owner 2026-12-12, replaces COHORT-WEEK): the Regular batch's class days and times are entered here (exactly the
  // side's hours a week, or copied from another batch); the course has no weekly class times any more.
  // rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): a new batch's week entered when it is made; no configurable value.
  const [week, setWeek] = useState<WeekRow[]>([]);
  const [f, setF] = useState({ course: initialCourse ?? "", calendar: "voe" as "coe" | "voe", start: new Date().toISOString().slice(0, 10), slot: "", name: "", capacity: "20", reason: "" });
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // COHORT-DIALOG (owner, 2026-11-30): the name is made from course, calendar and start date and follows them until the admin edits it.
  const [nameEdited, setNameEdited] = useState(false);
  // READY-ONLY (owner, 2026-11-30): only courses whose master calendar is saved, per CoE / VoE (WEEKLY-HOURS-ONLY: no week to book).
  const [ready, setReady] = useState<Record<string, { coe: boolean; voe: boolean }> | null>(null);
  useEffect(() => {
    rto<RtoCourse[]>("course_list").then(async (c) => {
      setCourses(c);
      const has = (r: { data: unknown }) => !!(r.data as { saved?: boolean } | null)?.saved;
      const out: Record<string, { coe: boolean; voe: boolean }> = {};
      await Promise.all(c.map(async (x) => {
        const [mc, mv] = await Promise.all([
          supabase.rpc("rto_master_timetable", { p_action: "get", p_data: { courseId: x.id } }),
          supabase.rpc("rto_voe_calendar", { p_action: "get", p_data: { courseId: x.id } }),
        ]);
        out[x.id] = { coe: has(mc), voe: has(mv) };
      }));
      setReady(out);
      const first = (id: string) => out[id] && (out[id].coe || out[id].voe);
      // COHORT-DIALOG (owner, 2026-11-30): opened from a course's "+ Cohort", the course stays the one it was opened for.
      setF((x) => {
        const course = initialCourse ? initialCourse : first(x.course) ? x.course : c.find((y) => first(y.id))?.id ?? "";
        const r = out[course];
        const calendar = r && !r[x.calendar] ? (r.coe ? "coe" : "voe") : x.calendar;
        return { ...x, course, calendar };
      });
    }).catch((e: Error) => setError(e.message));
  }, [initialCourse]);
  const readyCourses = courses.filter((c) => ready?.[c.id] && (ready[c.id].coe || ready[c.id].voe));
  useEffect(() => { setWeek([]); }, [f.course, f.calendar]);
  const sideHours = useSideHours(f.course || null, f.calendar);
  const weekProblem = weekShort(week, sideHours);
  useEffect(() => { setPlan(null); }, [f.course, f.calendar, f.start]);
  // The master calendar's span (first unit start, last unit start and end), so the start date is checked against it.
  const [span, setSpan] = useState<{ first: string; lastStart: string; end: string } | null>(null);
  // COHORT CONTAINERS: the cohort's start date is one of the master calendar's unit starts, so the Regular batch starts that same day.
  const [starts, setStarts] = useState<string[] | null>(null);
  // SCOPE-END (owner 2026-12-18): no intake on a course whose scope has ended, none starting after its scope end date (the database refuses both)
  const scopes = useCourseScopes();
  const scope = f.course ? scopes[f.course] : undefined;
  const scopeEnded = scopeState(scope) === "ended";
  useEffect(() => {
    if (!f.course) return;
    let live = true;
    setSpan(null); setStarts(null);
    void supabase.from(f.calendar === "coe" ? "course_coe_units" : "course_voe_units").select("start_date, end_date").eq("course_id", f.course).then(({ data }) => {
      if (!live) return;
      const rows = (data ?? []) as { start_date: string; end_date: string }[];
      const from = new Date().toISOString().slice(0, 10);
      const ahead = [...new Set(rows.map((r) => r.start_date).filter((d) => d >= from && (!scope?.endDate || d <= scope.endDate)))].sort();
      setStarts(ahead);
      setF((x) => ({ ...x, start: ahead.includes(x.start) ? x.start : ahead[0] ?? "" }));
      if (!rows.length) { setSpan(null); return; }
      const starts = rows.map((r) => r.start_date).sort();
      setSpan({ first: starts[0], lastStart: starts[starts.length - 1], end: rows.map((r) => r.end_date).sort().at(-1) ?? "" });
    });
    return () => { live = false; };
  }, [f.course, f.calendar, scope?.endDate]);
  const today = new Date().toISOString().slice(0, 10);
  const dateProblem = scopeEnded ? `${SCOPE_ENDED_TEXT}.`
    : !f.start ? "Pick the date the cohort starts on or after."
    : scope?.endDate && f.start > scope.endDate ? `The qualification's scope ends on ${scopeDay(scope.endDate)}: an intake can't start after it.`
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
    const { data, error: e } = await supabase.rpc("cohort_group_create_week", { p_course: f.course, p_calendar: f.calendar, p_start: f.start, p_name: f.name,
      p_capacity: f.capacity ? Number(f.capacity) : null, p_override_reason: f.reason || null, p_week: weekJson(week) });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as { regularId: string; units: number };
    onCreated(r.regularId, `Cohort ${f.name} created from ${fmt(f.start)}: Regular batch with ${r.units} units and its classes from the days and times entered, empty Prerequisite and Catch-up batches.`);
  };
  const clashes = plan?.roomClashes.length ?? 0;
  return (
    <section aria-label="New cohort" className="space-y-4">
      <p className="text-sm text-foreground-600">A cohort holds three batches. Its <b>Regular</b> batch starts on the cohort's start date and follows the CoE or VoE master calendar unit by unit, with its classes on the days and times you enter here. Its <b>Prerequisite</b> and <b>Catch-up</b> batches start empty; add units to them from the cohort.</p>
      {ready === null ? <p className="text-sm text-foreground-500">Checking which courses are ready…</p> : !readyCourses.length ? <div className="rounded-lg border border-background-200 bg-background-50 p-4 text-sm text-foreground-700">
        <p className="font-semibold text-foreground-900">No course is ready for a regular cohort yet</p>
        <p className="mt-1">A course is ready once its CoE or VoE master calendar is saved.</p>
        <p className="mt-3 flex flex-wrap gap-2"><Link className={btn} to="/admin/lms/master-calendar">Master calendars</Link><button className={btn} onClick={onCancel}>Close</button></p>
      </div> : null}
      {ready && readyCourses.length ? <>
      <div className="grid gap-3 md:grid-cols-4">
        {!initialCourse ? <label className="text-sm font-medium text-foreground-700 md:col-span-2">Course<SearchableSelect className={`${input} mt-1`} value={f.course} onChange={(e) => setF({ ...f, course: e.target.value })}>
          {readyCourses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</SearchableSelect></label> : null}
        <fieldset className="text-sm font-medium text-foreground-700"><legend>Master calendar</legend><div className="mt-1 flex gap-1">
          {(["voe", "coe"] as const).map((c) => <button key={c} type="button" aria-pressed={f.calendar === c} onClick={() => setF({ ...f, calendar: c })}
            disabled={!ready?.[f.course]?.[c]} title={ready?.[f.course]?.[c] ? undefined : `The ${c.toUpperCase()} master calendar is not saved for this course`}
            className={`flex-1 rounded-md border px-3 py-2 font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${f.calendar === c ? "border-primary-500 bg-primary-500 text-background-50" : "border-background-300 bg-background-50"}`}>{c.toUpperCase()}</button>)}</div></fieldset>
        <label className="text-sm font-medium text-foreground-700">Start date<SearchableSelect id="cohort-start" aria-invalid={!!dateProblem} disabled={!starts?.length}
          className={`${input} mt-1 ${dateProblem ? "border-red-400" : ""}`} value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })}>
          {starts === null ? <option value="">Loading…</option> : !starts.length ? <option value="">No unit starts ahead</option> : starts.map((d) => <option key={d} value={d}>{fmt(d)}</option>)}</SearchableSelect>
          {dateProblem ? <span className="mt-1 block text-xs font-normal text-red-700">{dateProblem}</span>
            : span ? <span className="mt-1 block text-xs font-normal text-foreground-500">Master calendar: {fmt(span.first)} – {fmt(span.end)}</span> : null}</label>
        <div className="text-sm font-medium text-foreground-700 md:col-span-4">Class days and times of the Regular batch
          <div className="mt-1 rounded-lg border border-background-300 bg-background-50 p-3 font-normal">
            {f.course ? <NewBatchWeek courseId={f.course} side={f.calendar} week={week} onChange={setWeek} disabled={busy} from={f.start} testId="cohort-week" /> : <span className="text-foreground-500">Pick the course first.</span>}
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
        <div className="flex justify-end">{weekProblem ? <span className="mr-3 self-center text-xs text-amber-800">{weekProblem}</span> : null}<button disabled={busy || !!dateProblem || !plan.units.length || !f.name.trim() || (clashes > 0 && !f.reason.trim()) || !!weekProblem} className={`${btnPrimary} px-4 py-2`} onClick={() => void create()}>{busy ? "Creating…" : "Create cohort"}</button></div>
      </div> : null}
      </> : null}
    </section>
  );
}

/** CATCH-UP-DETAIL (owner, 2026-12-01: "allow me to create a catch-up batch and assign students to it, also those who are sitting"): a catch-up
 *  batch adds its units here, and lists the intake's students waiting for a catch-up to place them in one click. */
function CohortDetail({ cohort, canManage, inIntake = false, ownCalendar = false, onCalendar, onChanged, onAddUnit, needs = [], onAssignNeed, startTab = "units" }: { cohort: Cohort; canManage: boolean; inIntake?: boolean;
  ownCalendar?: boolean; onCalendar?: (own: boolean) => void; onChanged: () => Promise<void>;
  onAddUnit?: () => void; needs?: CatchUpNeed[]; onAssignNeed?: (n: CatchUpNeed) => void; startTab?: "units" | "students" | "exceptions" }) {
  // REGULAR-MASTER-ONLY (owner, 2026-12-01): an intake's Regular batch follows the master calendar only; changes go to a Catch-up batch
  // BATCH-CALENDAR-CHOICE (owner, 2026-12-03): unless it was given its own calendar
  const masterOnly = inIntake && cohort.type === "regular" && !ownCalendar;
  const ownRegular = inIntake && cohort.type === "regular" && ownCalendar;
  const unitSigns = useInheritSigns({ batch: cohort.id });
  const chooseCalendar = async (own: boolean) => {
    const ok = await run((data) => {
      const r = (data ?? {}) as { linked?: number; moved?: number; takenOut?: number };
      return own ? "The batch now has its own calendar: its unit dates stay as they are and you change them here."
        : `The batch follows the master calendar again: ${r.linked ?? 0} unit(s) linked, ${r.moved ?? 0} moved to the master's dates${r.takenOut ? `, ${r.takenOut} not in the master taken out` : ""}; started units keep their dates.`;
    }, () => supabase.rpc("batch_calendar_choose", { p_batch: cohort.id, p_own: own }));
    if (ok) onCalendar?.(own);
  };
  const [tab, setTab] = useState<"units" | "students" | "exceptions">(startTab);
  const [ex, setEx] = useState<Exceptions | null>(null);
  const [move, setMove] = useState<{ start: string; reason: string; clash: boolean } | null>(null);
  // CATCH-UP-EDIT (owner, 2026-12-02): the catch-up unit whose dates and weekly classes are being changed
  const [editUnit, setEditUnit] = useState<string | null>(null);
  const [d, setD] = useState<Detail | null>(null);
  const [add, setAdd] = useState<{ enrolment: string; role: "home" | "add_on" | "guest"; unit: string; reason: string } | null>(null);
  const [changeFor, setChangeFor] = useState<{ enrolmentId: string; name: string } | null>(null);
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
  useDataChanged(load);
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
      + `${r.waiting ? `; ${r.waiting} unit(s) wait for a later cycle (see the student's calendar)` : ""}.`;
  };
  const noTrainer = d?.units.filter((u) => !u.trainer && !u.done).length ?? 0;
  return (
    <section aria-label={`Cohort ${cohort.name}`} className="space-y-4">
      <div>
        <p className="text-sm text-foreground-600">{cohort.courseCode} · {TYPES.find((t) => t.id === cohort.type)?.label} · {cohort.calendar ? `${cohort.calendar.toUpperCase()} master calendar` : "no master calendar"}</p></div>
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="rounded-lg bg-background-100 p-3"><p className="flex items-center justify-between text-xs text-foreground-500">Dates
{/* // rule-policy: technical regular-follows-master 2026-12-08 owner (REGULAR-FOLLOWS-MASTER): a Regular batch always follows the master calendar; no custom schedule; no configurable value. */}</p>
          <p className="text-sm font-semibold">{fmt(cohort.start)} – {fmt(cohort.end)}</p>
          {masterOnly ? <p className="mt-1 text-[11px] text-foreground-500" data-testid="batch-calendar"><InheritSign className="!ml-0 mr-1" sign={sign("inherited", `Master ${cohort.calendar?.toUpperCase() ?? ""}`.trim(), "Every Regular batch follows its course's master calendar.")} />Follows the master {cohort.calendar?.toUpperCase() ?? ""} calendar.
            {/* // rule-policy: technical regular-master-calendar-only 2026-12-07 owner (REGULAR-MASTER-CALENDAR-ONLY): a Regular batch follows the master calendar; its own calendar is off for now; no configurable value. */}
</p> : null}
          {ownRegular ? <p className="mt-1 text-[11px] text-foreground-500" data-testid="batch-calendar">Its own calendar (not the master).
            {canManage ? <> <button type="button" disabled={busy} className="font-semibold text-primary-700 hover:underline"
              onClick={() => { if (window.confirm(`Follow the master ${cohort.calendar?.toUpperCase() ?? ""} calendar again? Units that have not started take the master's dates and their classes are laid out again; started units keep their dates.`)) void chooseCalendar(false); }}>Follow the master again</button></> : null}</p> : null}</div>
        <div className="rounded-lg bg-background-100 p-3"><p className="text-xs text-foreground-500">Classes</p><p className="text-sm font-semibold">{cohort.slot ? slotText(cohort.slot) : cohort.classes ? `${cohort.classes} booked` : "None yet"}</p></div>
        <div className="rounded-lg bg-background-100 p-3"><p className="text-xs text-foreground-500">Students</p><p className="text-sm font-semibold">{cohort.members}{cohort.capacity ? ` of ${cohort.capacity} seats` : ""}</p></div>
      </div>
      {/* COHORT-START (owner, 2026-11-30): a regular cohort nobody is in can move to another start; it is planned again from the
          master calendar and the weekly class times (cohort_change_start). */}
      {move ? <div className="space-y-2 rounded-lg border border-primary-200 bg-primary-50 p-3">
        <p className="text-sm font-semibold text-foreground-900">Change the start date</p>
        <p className="text-xs text-foreground-600">The cohort is planned again from the {cohort.calendar?.toUpperCase() ?? ""} master calendar and its weekly class times, from the first unit start on or after this date. Its current classes are replaced.</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium text-foreground-700">Starts on or after<DatePicker type="date" min={new Date().toISOString().slice(0, 10)} className={`${input} mt-1`} value={move.start} onChange={(e) => setMove({ ...move, start: e.target.value })} /></label>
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
        {([["units", ownRegular ? "Its calendar" : "Units plan"], ["students", `Students (${d?.students.length ?? 0})`], ["exceptions", `Exceptions (${ex ? ex.exempt.length + ex.ourAddOns.length + ex.guests.length : 0})`]] as const).map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
          className={`rounded-md px-3 py-1.5 text-sm font-semibold ${tab === id ? "bg-primary-500 text-background-50" : "bg-background-100 text-foreground-700"}`}>{label}</button>)}
      </div>
      {!d ? (error ? null : <LoadingState variant="panel" rows={4} label="Loading the batch" />) : tab === "exceptions" ? <div className="space-y-4 text-sm">
        {([["Exempt from a unit (CT / RPL)", ex?.exempt.map((x) => ({ k: x.enrolmentId + x.unit, a: x.student, b: `${x.unit} ${x.unitName ?? ""}`, c: x.outcome ? `Outcome ${x.outcome}` : "" })) ?? []],
          ["Our students in add-on batches", ex?.ourAddOns.map((x) => ({ k: x.enrolmentId + x.batchId, a: x.student, b: `${x.unit ?? ""} · ${x.cohort}${x.cohortType ? ` (${x.cohortType.replace("_", "-")})` : ""}`, c: `${fmt(x.start)} – ${fmt(x.end)}${x.slot ? ` · ${x.slot}` : ""} · ${x.progress.replace(/_/g, " ")}` })) ?? []],
          ["Guests joining one unit here", ex?.guests.map((x) => ({ k: x.enrolmentId + (x.unit ?? ""), a: x.student, b: `${x.unit ?? ""} · ${x.role === "guest" ? "guest" : "add-on"}`, c: `home cohort ${x.homeCohort ?? "none"}${x.reason ? ` · ${x.reason}` : ""}` })) ?? []],
        ] as const).map(([title, list]) => <section key={title}>
          <h4 className="mb-1 font-semibold text-foreground-900">{title} <span className="font-normal text-foreground-500">({list.length})</span></h4>
          {list.length ? <ul className="divide-y divide-background-200 rounded-lg border border-background-200">{list.map((x) => <li key={x.k} className="flex flex-wrap justify-between gap-2 px-3 py-2">
            <span><b>{x.a}</b> <span className="text-foreground-600">{x.b}</span></span><span className="text-xs text-foreground-500">{x.c}</span></li>)}</ul>
            : <p className="text-xs text-foreground-500">None.</p>}
        </section>)}
      </div> : tab === "units" && ownRegular ? <BatchCalendarEditor batchId={cohort.id} canEdit={canManage} onSaved={() => { void load(); void onChanged(); }} />
      : tab === "units" ? <ol className="space-y-2">
        {d.units.map((u, i) => <li key={u.batchId} className={`flex flex-wrap items-start gap-3 rounded-lg border p-3 ${u.current ? "border-primary-500 bg-primary-50" : "border-background-200"}`}>
          <span aria-label={u.done ? "Finished" : u.current ? "Running now" : "Upcoming"} className={`mt-0.5 flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${u.done ? "bg-green-500 text-white" : u.current ? "bg-primary-500 text-white" : "bg-background-200 text-foreground-700"}`}>{u.done ? "✓" : i + 1}</span>
          <div className="min-w-[200px] flex-1"><div className="font-semibold">{u.code} <span className="font-normal text-foreground-600">{u.name}</span></div>
            <div className="text-xs text-foreground-600">{fmt(u.start)} – {fmt(u.end)} · {u.sessions} session{u.sessions === 1 ? "" : "s"} · {u.trainer ?? <span className="font-semibold text-amber-800">No trainer</span>}{u.fromMaster ? " · from the master calendar" : ""}<InheritSign sign={unitSigns[u.batchId] ?? (u.fromMaster ? sign("inherited", "Master", "From the master calendar.") : null)} /></div>
            {u.prerequisites.length || u.holidays.length ? <div className="text-xs text-foreground-500">{u.prerequisites.length ? `Needs ${u.prerequisites.join(", ")} first. ` : ""}{u.holidays.length ? `Holiday inside: ${u.holidays.join(", ")}.` : ""}</div> : null}</div>
          {canManage && cohort.type === "catch_up" && !u.done && editUnit !== u.batchId ? <button type="button" data-testid="catch-up-unit-edit-open" className="text-xs font-semibold text-primary-700 hover:underline"
            onClick={() => { setError(""); setNotice(""); setEditUnit(u.batchId); }}>Edit dates &amp; classes</button> : null}
          {editUnit === u.batchId ? <div className="w-full border-t border-background-200 pt-3"><CatchUpUnitEdit unitBatchId={u.batchId} onCancel={() => setEditUnit(null)}
            onDone={(m) => { setEditUnit(null); setNotice(m); void load(); void onChanged(); }} /></div> : null}
        </li>)}
        {!d.units.length ? <li className="text-sm text-foreground-500">No units in this batch yet.</li> : null}
        {canManage && cohort.type === "catch_up" && onAddUnit ? <li><button type="button" className={btnPrimary} onClick={onAddUnit}>+ Add a unit (dates and weekly classes)</button></li> : null}
      </ol> : <div className="space-y-3">
        {/* Students only (owner, 2026-11-30): unit progress (CT / RPL, in progress, NYC, ...) is shown in Qualification / Enrolment. */}
        {/* // rule-policy: technical batch-full-prereq-hold 2026-12-07 owner (BATCH-FULL-PREREQ-HOLD): waiting students join when the PreReq is Competent (automatic on the result; this button checks again); the server checks it. No configurable value. */}
        {/* STUDENT-PLACE screens (owner 2026-12-16): no PreReq hold list: every student joins the PreReq run right before their Regular unit start. */}
        <ul className="divide-y divide-background-200 rounded-lg border border-background-200">
          {d.students.map((s) => <li key={s.enrolmentId} className="flex items-center justify-between gap-3 px-3 py-2">
            <span><span className="font-semibold text-foreground-900">{s.name}</span>
              <span className="ml-2 text-xs text-foreground-500">{s.role === "home" ? "Home cohort" : `${s.role === "add_on" ? "Add-on" : "Guest"}${s.unitId ? ` · ${d.units.find((u) => u.unitId === s.unitId)?.code ?? ""}` : ""}`}</span>
              {/* // rule-policy: technical batch-full-prereq-hold 2026-12-07 owner (BATCH-FULL-PREREQ-HOLD): a student waiting for the PreReq holds no seat and joins the Regular batch once Competent; wording only, no configurable value. */}
              {s.waitingPrereq ? <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900" data-testid="waiting-prereq" title="Holds no seat yet: joins this batch (or another Regular batch with a free seat) once every PreReq unit is Competent">Waiting for PreReq</span> : null}</span>
            {canManage ? <span className="flex shrink-0 items-center gap-3">
            {/* // rule-policy: technical batch-change-student 2026-12-06 owner (BATCH-CHANGE-STUDENT): the student's batch changed to another of the same kind, with a reason; the server checks it. */}
            <button type="button" disabled={busy} className="text-xs font-semibold text-primary-700 hover:underline" data-testid="batch-change-open"
              onClick={() => setChangeFor({ enrolmentId: s.enrolmentId, name: s.name })}>Change batch</button>
            <button disabled={busy} className="text-xs font-semibold text-red-700 hover:underline"
              /* // rule-policy: technical batch-change-student 2026-12-06 owner (BATCH-CHANGE-STUDENT): remove kept beside Change batch; no configurable value. */
              onClick={() => { if (window.confirm(`Take ${s.name} out of this cohort? Their places in units that have not finished are released.`)) void run(`${s.name} removed from the cohort.`, () => supabase.rpc("cohort_remove_member", { p_cohort: cohort.id, p_enrolment: s.enrolmentId, p_reason: "Removed by staff" })); }}>Remove</button></span> : null}
          </li>)}
          {!d.students.length ? <li className="px-3 py-4 text-center text-sm text-foreground-500">No students in this batch yet.</li> : null}
        </ul>
        {/* // rule-policy: technical student-place-screens 2026-12-16 owner (STUDENT-PLACE): STUDENT-PLACE screens (owner 2026-12-16): Regular / PreReq through the one Change start / batch drawer; Catch-up keeps its own. */}
        {changeFor && cohort.type !== "catch_up" ? <ChangePlacementDrawer enrolmentId={changeFor.enrolmentId} title={`Change start / batch · ${changeFor.name}`} onClose={() => setChangeFor(null)}
          onDone={async (m) => { setChangeFor(null); setNotice(m); await load(); await onChanged(); }} /> : null}
        {changeFor && cohort.type === "catch_up" ? <ChangeBatch from={cohort} student={changeFor} onClose={() => setChangeFor(null)}
          onDone={async (m) => { setChangeFor(null); setNotice(m); await load(); await onChanged(); }} /> : null}
        {canManage && cohort.type === "catch_up" && needs.length ? <section className="rounded-lg border border-amber-200 bg-amber-50 p-3" aria-label="Waiting for a catch-up">
          <p className="text-sm font-semibold text-amber-900">Waiting for a catch-up ({needs.length})</p>
          <ul className="mt-1 space-y-1">{needs.map((n) => {
            const runsIt = d.units.some((u) => u.unitId === n.unitId);
            // rule-policy: technical catch-up-detail Lists the waiting students the server reports; one click places them.
            return <li key={n.enrolmentId + n.unitId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span><b>{n.student}</b> · {n.code} <span className="text-xs text-foreground-600">{n.name}</span></span>
              <button type="button" disabled={busy} className={btnPrimary}
    // rule-policy: technical catch-up-detail Places a waiting student in the chosen catch-up batch; the server checks the unit, dates and seats.
                onClick={() => runsIt ? void run(`${n.student} added for ${n.code}.`, () => supabase.rpc("cohort_add_member", { p_cohort: cohort.id, p_enrolment: n.enrolmentId, p_role: "add_on", p_unit: n.unitId, p_reason: "Catch-up" }))
                  : onAssignNeed?.(n)}>{runsIt ? "Add here" : `Add ${n.code} and assign`}</button>
            </li>;
          })}</ul>
        </section> : null}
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
        </div> : /* // rule-policy: technical student-place-retire 2026-12-16 owner (STUDENT-PLACE): a Regular / PreReq batch takes students only through Add to batch / Change start / batch (student_place); Catch-up keeps its own add. */ cohort.type === "catch_up"
          ? <button className={btn} onClick={() => setAdd({ enrolment: "", role: "add_on", unit: d.units[0]?.unitId ?? "", reason: "" })}>Add student</button>
          : <span className="block"><button type="button" disabled className={`${btn} cursor-not-allowed opacity-40`} title="Use Add to batch (Students) or Change start / batch">Add student</button>
            <span className="mt-1 block text-xs text-foreground-500" data-testid="cohort-add-student-note">A student joins a {cohort.type === "regular" ? "Regular" : "PreReq"} batch with their whole chain: use Add to batch on the Students list, or Change start / batch on a student here.</span></span>) : null}
      </div>}
    </section>
  );
}

/** Active while a student is in the batch, Inactive until one comes (BATCH-ACTIVE-BY-STUDENTS); On hold when put on hold by hand. */
// rule-policy: technical catch-up-on-the-fly 2026-12-02 owner (CATCH-UP-ON-THE-FLY): a catch-up batch past its last day shows Finished; no configurable value.
// CATCH-UP-DEFERRED-ONLY (owner, 2026-12-03: "when its hours are delivered and the assessment is over, the batch goes inactive"): Finished
// = catch_up_finished_ids (every unit's catch-up hours delivered and every student's result final), read when the page loads.
// rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): catch-up offered only for the units a deferred student missed; the database checks it. No configurable value.
let FINISHED_CATCH_UPS = new Set<string>();
const endedCatchUp = (c: { id?: string; type: string }) => c.type === "catch_up" && !!c.id && FINISHED_CATCH_UPS.has(c.id);
function StatusChip({ students, held, ended = false }: { students: number; held: boolean; ended?: boolean }) {
  // rule-policy: technical batch-active-by-students 2026-12-02 owner (BATCH-ACTIVE-BY-STUDENTS): the batch status follows its students; fixed, no configurable value.
  // CATCH-UP-ON-THE-FLY (owner, 2026-12-02: "once the student finishes, mark it Finished"): a catch-up batch whose last class is over is Finished.
  const [label, tone, title] = ended ? ["Finished", "bg-sky-100 text-sky-800", "Its last class is over."]
    : held ? ["Deactivated", "bg-background-200 text-foreground-700", "Deactivated by hand: its future classes wait. Activate puts them back."]
    : students > 0 ? ["Active", "bg-green-100 text-green-800", `${students} student${students === 1 ? "" : "s"} in it.`]
    // BATCH-AT-FIRST-STUDENT (owner 2026-12-11): a batch is made with its first student; one left empty is switched off, so no "No students yet".
    : ["Active", "bg-green-100 text-green-800", "Switched on."];
  return <span title={title} className={`inline-block rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${tone}`}>{label}</span>;
}
