// STUDENTS-ONE-LIST (owner, 2026-12-02: "make Students and Qualification / Enrolment one screen with a great UI, without losing functionality";
// mock-up approved "looks good, go ahead"): ONE list of students. A row per Qualification / Enrolment (a student in two courses shows twice);
// a student not enrolled yet shows once with their application. Status tabs (Not enrolled yet + the enrolment statuses), one search, Filters
// (course, cohort / intake, agent, business, sign-in, application stage), the to-do chips (Needs attention, No intake, Needs placement,
// PRISMS to report) with their lists, sort, group and pages of 50. A row opens the student page (Qualification tab); the row menu keeps every
// Students-list action (Edit, Change application status, Invite, Open application, Disable / Enable, Delete).
import { brandText } from "@/lib/brandText";
import { lettersWaiting } from "@/lib/studentLetters";
import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Drawer from "@/components/ui/Drawer";
// STUDENTS-BATCH-DRAWER: the Cohorts screen, loaded when a batch is opened
import { BatchDetailsBody } from "@/pages/admin/components/cohorts-simple/BatchDetailsDrawer";
import { readLayout } from "@/pages/admin/lib/cohortsLayout";
const CohortsPage = lazy(() => import("@/pages/admin/lms/CohortsPage"));
import LoadingState from "@/components/ui/LoadingState";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import { Modal } from "@/pages/admin/components/ui";
import SearchableSelect from "@/components/ui/SearchableSelect";
import PersonMessageIcon from "@/pages/admin/components/PersonMessageIcon";
import { ENROLMENT_LABEL, ENROLMENT_ORDER, listStudents, PORTAL_ACCESS_LABEL, type EnrolmentStage, type PortalAccess, type StudentRow } from "@/pages/admin/lib/businessData";
import { formatQualificationDate, listQualifications, openQualificationTasks, qualificationTone, type OpenQualificationTask } from "@/lib/qualification";
import { mergeEnrolmentRows, TASK_FILTERS, type Row as EnrolmentRow } from "@/pages/admin/lms/enrolmentRows";
import { canInvite, draftsOnly, mainApplication, studentDisabled, useStudentActions } from "./useStudentActions";
import StudentPanel from "@/pages/admin/students/StudentPanel";
import EnrolInBatch from "@/pages/admin/components/EnrolInBatch";
import MoveStudentDrawer from "@/pages/admin/components/cohorts-simple/MoveStudentDrawer";
import { ReturnWizard } from "@/pages/admin/lms/EnrolmentsWorkspacePage";
import CatchUpDaysDialog from "@/pages/admin/lms/CatchUpDaysDialog";
import { EnrolmentDetail } from "@/pages/admin/lms/EnrolmentsWorkspacePage";
import { ChangeStatusDialog, DeferralDialog } from "@/pages/admin/components/QualificationRecord";
import DeferralAlertDialog from "@/pages/admin/students/DeferralAlertDialog";
import { alertLabel, listDeferralAlerts, weekExceptionCounts, type DeferralAlert } from "@/pages/admin/lib/deferralAlerts";
import { getQualification, listDeferralRequests, type DeferralRequest, type QualificationDetail } from "@/lib/qualification";
import { useToast } from "@/pages/admin/components/toastContext";
import { createPortal } from "react-dom";
import { useOverlayRoot } from "@/router/recordDrawerCore";
import { financeBalances } from "@/lib/studentPayments";
import { portalPasswordResetUrl } from "@/pages/agency/lib/portalAuthContext";
import { StatusSelect } from "@/components/shared/application-status/StatusSelect";
import StatusBadge from "@/components/shared/application-status/StatusBadge";
import { inductionSetupPending, type InductionSetup } from "@/lib/inductionSetup";
import TrainingPlanDrawer from "@/components/shared/induction/TrainingPlanDrawer";
// rule-policy: technical no-batch-finished 2026-12-06 owner (NO-BATCH-FINISHED): the current Qualification statuses; no configurable value.
// NO-BATCH-FINISHED (owner, 2026-12-06): only a current Qualification waits for a batch; a withdrawn or completed one shows its status, no Add to batch.
const CURRENT_ENROLMENT = ["tentative", "active", "deferred", "suspended"];

// STUDENTS-LIST-BATCHES (owner, 2026-12-03): "No batch" becomes an Assign batch button (the Enrol in batch popup: Regular / PreReq only,
// CoE or VoE from the student); the Course · intake column becomes Batch (every batch the student is in, + Catch-up opens the catch-up
// popup on the student page); the enrolment status is a drop-down (the Qualification status moves); Units shows the unit running now;
// To do and Agent are removed; the sign-in link is always there (Invite / Resend, or Send sign-in link once they can sign in).
interface Placement { batches: { id: string; name: string; type: string; side: "coe" | "voe" }[]; current: string[] }
const BATCH_TONE: Record<string, string> = { regular: "border-primary-200 bg-primary-50 text-primary-800", prerequisite: "border-violet-200 bg-violet-50 text-violet-800", catch_up: "border-sky-200 bg-sky-50 text-sky-800" };
const BATCH_KIND: Record<string, string> = { regular: "Regular", prerequisite: "PreReq", catch_up: "Catch-up" };

type StatusTab = "all" | "not_enrolled" | "tentative" | "active" | "deferred" | "suspended" | "withdrawn" | "completed";
// rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): the list's tabs, chips and columns show what the database sends; no configurable value.
const TABS: { id: StatusTab; label: string }[] = [
  { id: "all", label: "All" }, { id: "active", label: "In progress" }, { id: "tentative", label: "Pending" },
  { id: "deferred", label: "Deferred" }, { id: "suspended", label: "Suspended" }, { id: "withdrawn", label: "Cancelled" }, { id: "completed", label: "Completed" },
];
const ACCESS_TONE: Record<PortalAccess, string> = { active: "border-emerald-200 bg-emerald-50 text-emerald-800", invited: "border-sky-200 bg-sky-50 text-sky-800",
  not_invited: "border-background-300 bg-background-100 text-foreground-600", disabled: "border-red-200 bg-red-50 text-red-800" };
const APP_TONE = "border-violet-200 bg-violet-50 text-violet-800";
const PAGE = 50;
const btn = "rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold hover:bg-background-100 disabled:opacity-50";
const input = "w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm";
const fmt = formatQualificationDate;

interface Item { key: string; studentId: string; student: StudentRow | null; enrolment: EnrolmentRow | null }
type SortKey = "student" | "course" | "status" | "units" | "todo" | "access" | "agent";
type Group = "none" | "course" | "intake" | "status" | "agent";

// NEEDS-ATTENTION-ONE (owner 2026-12-21): the Needs attention groups, each named by the action to take.
type AttentionId = "induction" | "setup" | "plan" | "batch" | "problems" | "tasks" | "outside" | "letters";
const ATTENTION: { id: AttentionId; action: string; why: string; icon: string; tone: string }[] = [
  { id: "induction", action: "Start induction", why: "Awaiting induction", icon: "ri-qr-code-line", tone: "bg-sky-100 text-sky-800" },
  // INDUCTION-SETUP-COMPLETE (owner 2026-12-21): signed, payment plan / training plan still to do (the induction completes when both are done)
  { id: "setup", action: "Finish induction setup", why: "Induction signed: payment plan or training plan to do", icon: "ri-list-check-3", tone: "bg-amber-100 text-amber-800" },
  { id: "plan", action: "Attach payment plan", why: "Induction done, no confirmed payment plan", icon: "ri-bill-line", tone: "bg-amber-100 text-amber-800" },
  { id: "batch", action: "Assign batch", why: "Induction done, no batch yet", icon: "ri-user-add-line", tone: "bg-violet-100 text-violet-800" },
  { id: "problems", action: "Fix problems", why: "The Qualification has problems to fix", icon: "ri-error-warning-line", tone: "bg-red-100 text-red-800" },
  { id: "tasks", action: "Finish open tasks", why: "Open tasks on the Qualification", icon: "ri-task-line", tone: "bg-secondary-100 text-secondary-900" },
  { id: "outside", action: "Decide outside units", why: "Units from elsewhere waiting for a decision", icon: "ri-git-merge-line", tone: "bg-background-200 text-foreground-700" },
  // STUDENT-LETTERS (owner 2026-12-23): a letter the student asked for waits for staff (Letter requests)
  { id: "letters", action: "Answer letter request", why: brandText("A letter the student asked for waits for SLIT"), icon: "ri-mail-open-line", tone: "bg-amber-100 text-amber-800" },
];
const todoOf = (e: EnrolmentRow | null) => (e ? e.problems + e.openTasks + (e.outsidePending ?? 0) : 0);
const nameOf = (i: Item) => i.student?.name || i.enrolment?.studentName || "";
const accessOf = (i: Item): PortalAccess | null => (i.student ? (studentDisabled(i.student) ? "disabled" : i.student.portalAccess ?? "not_invited") : null);
const courseOf = (i: Item) => i.enrolment?.courseCode ?? (i.student ? mainApplication(i.student)?.course ?? i.student.applicationRows?.[0]?.course ?? null : null);
const agentOf = (i: Item) => i.enrolment?.agentName ?? i.student?.agentName ?? null;
// INDUCTION-COMPLETES (owner 2026-12-16): the student's Enrollment Form when it is Awaiting induction (Induction capsule, listed first)
// rule-policy: technical induction-completes 2026-12-16 owner (INDUCTION-COMPLETES): layout and order only, no configurable value.
const awaitingOf = (i: Item) => { const a = i.student ? mainApplication(i.student) ?? i.student.applicationRows?.[0] ?? null : null; return a?.status === "awaiting_induction" ? a : null; };

/** Every live batch place per enrolment (batch names and kinds) and the units running today. */
async function loadPlacements(): Promise<Map<string, Placement>> {
  // rule-policy: technical students-list-batches 2026-12-03 owner (STUDENTS-LIST-BATCHES): Assign batch, Batch column, status drop-down, current unit, sign-in link; layout and wording only, no configurable value.
  const { data: places } = await supabase.from("batch_students").select("enrolment_id, batch_id, unit_id").is("archived_at", null).is("left_on", null).limit(20000);
  const rows = (places ?? []) as { enrolment_id: string; batch_id: string; unit_id: string | null }[];
  const ids = [...new Set(rows.map((r) => r.batch_id))];
  if (!ids.length) return new Map();
  const d = new Date(); const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const [{ data: batches }, { data: running }] = await Promise.all([
    supabase.from("intake_batches").select("id, name, cohort_type, calendar").in("id", ids),
    supabase.from("intake_batch_units").select("batch_id, unit_id").in("batch_id", ids).lte("start_date", today).gte("end_date", today)]);
  const runningUnits = (running ?? []) as { batch_id: string; unit_id: string }[];
  const unitIds = [...new Set(runningUnits.map((r) => r.unit_id))];
  const { data: units } = unitIds.length ? await supabase.from("cms_course_units").select("id, code").in("id", unitIds) : { data: [] };
  const code = new Map(((units ?? []) as { id: string; code: string }[]).map((u) => [u.id, u.code]));
  const batch = new Map(((batches ?? []) as { id: string; name: string; cohort_type: string; calendar: string | null }[]).map((b) => [b.id, b]));
  const now = new Set(runningUnits.map((r) => `${r.batch_id}:${r.unit_id}`));
  const out = new Map<string, Placement>();
  for (const r of rows) {
    const b = batch.get(r.batch_id);
    if (!b) continue;
    const p = out.get(r.enrolment_id) ?? { batches: [], current: [] };
    if (!p.batches.some((x) => x.id === b.id)) p.batches.push({ id: b.id, name: b.name, type: b.cohort_type, side: (b.calendar ?? "coe").toLowerCase() === "voe" ? "voe" : "coe" });
    const c = r.unit_id && now.has(`${r.batch_id}:${r.unit_id}`) ? code.get(r.unit_id) : undefined;
    if (c && !p.current.includes(c)) p.current.push(c);
    out.set(r.enrolment_id, p);
  }
  const order = ["regular", "prerequisite", "catch_up"];
  for (const p of out.values()) p.batches.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || a.name.localeCompare(b.name));
  return out;
}

async function loadAllStudents(): Promise<StudentRow[]> {
  const out: StudentRow[] = [];
  // up to 5,000 students, 100 per call (the server's page size for this list)
  for (let offset = 0; offset < 5000; offset += 100) {
    const page = await listStudents({ limit: 100, offset });
    out.push(...page.rows);
    if (page.rows.length < 100 || out.length >= page.total) break;
  }
  return out;
}

// rule-policy: technical student-panel 2026-12-04 owner (STUDENT-PANEL): the student record opens over the list; fixed layout, no configurable value.
export default function StudentsWorkspace({ refreshKey = 0, routeStudentId = "" }: { refreshKey?: number; routeStudentId?: string }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [students, setStudents] = useState<StudentRow[] | null>(null);
  const [enrolments, setEnrolments] = useState<EnrolmentRow[] | null>(null);
  const [tasks, setTasks] = useState<Partial<Record<OpenQualificationTask["kind"], OpenQualificationTask[] | null>>>({});
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  // DEFERRAL-REQUESTS (owner, 2026-12-04): the deferral requests waiting for an Admin, by Qualification.
  const [deferrals, setDeferrals] = useState<Map<string, DeferralRequest>>(new Map());
  const [deferring, setDeferring] = useState<{ q: QualificationDetail; decision?: "approve" | "reject" } | null>(null);
  // DEFERRAL-RETURN-ALERTS (owner, 2026-12-04): pauses past their expected return and early return requests; COE-WEEK-EXCEPTION-VIEW: exceptions used.
  // rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts and requests around a pause's end; no configurable value.
  const [alerts, setAlerts] = useState<Map<string, DeferralAlert>>(new Map());
  const [alertFor, setAlertFor] = useState<DeferralAlert | null>(null);
  // CATCH-UP-FROM-LIST (owner, 2026-12-07: "assign a catch-up batch for the deferred time from the main screen"): students back from a deferral
  // with units still missed from it; Assign catch-up batch opens their catch-up popup over the list (the database checks every unit).
  // rule-policy: technical catch-up-from-list 2026-12-07 owner (CATCH-UP-FROM-LIST): units missed during a deferral, shown on the list; no configurable value.
  const [catchUpDue, setCatchUpDue] = useState<Map<string, { unitId: string; code: string; name: string; batch: string | null }[]>>(new Map());
  // CATCH-UP-POPUP (owner, 2026-12-07: "it should open a popup to assign the catch-up batch"): the catch-up popup opens right over the list.
  // rule-policy: technical catch-up-from-list 2026-12-07 owner (CATCH-UP-FROM-LIST): units missed during a deferral, shown on the list; no configurable value.
  const [catchUpFor, setCatchUpFor] = useState<{ enrolmentId: string; groupId: string; studentId: string; coe: boolean; units: { unitId: string; code: string; name: string }[] } | null>(null);
  const openCatchUp = async (enrolmentId: string, studentId: string, coe: boolean, due: { unitId: string; code: string; name: string }[]) => {
    const { data, error: failure } = await supabase.rpc("enrolment_full_calendar", { p_enrolment: enrolmentId });
    if (failure) { push(failure.message, "error"); return; }
    const cal = data as { intake?: { id: string } | null; units?: { unitId: string; state: string; batchType?: string | null }[] } | null;
    if (!cal?.intake?.id) { push("This student has no intake to make a catch-up batch in.", "error"); return; }
    const open = new Set((cal.units ?? []).filter((u) => u.state !== "finished" && u.batchType !== "catch_up").map((u) => u.unitId));
    const units = due.filter((u) => open.has(u.unitId));
    if (!units.length) { push("Every unit missed during the deferral is already finished or in a catch-up batch.", "error"); return; }
    setCatchUpFor({ enrolmentId, groupId: cal.intake.id, studentId, coe, units });
  };
  const [returnOn, setReturnOn] = useState<string | null>(null);
  const [exCounts, setExCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    let live = true;
    listDeferralRequests().then((list) => { if (live) setDeferrals(new Map(list.map((r) => [r.enrolmentId, r]))); }, () => undefined);
    listDeferralAlerts().then((list) => { if (live) setAlerts(new Map(list.map((a) => [a.enrolmentId, a]))); }, () => undefined);
    weekExceptionCounts().then((m) => { if (live) setExCounts(m); }, () => undefined);
    return () => { live = false; };
  }, [reload]);
  const request = useRef(0);
  const actions = useStudentActions(() => setReload((n) => n + 1));

  // STUDENTS-DEFAULT-IN-PROGRESS (owner, 2026-12-07: "In progress should be the default selection"): no status in the address = In progress;
  // All is ?status=all.
  // rule-policy: technical students-default-in-progress 2026-12-07 owner (STUDENTS-DEFAULT-IN-PROGRESS): the Students list opens on In progress; All is one click; no configurable value.
  // STUDENTS-ALL-IN-LIST (owner 2026-12-10: "all students must go in the student list"): the list opens on All (replaces opening on In progress).
  // rule-policy: technical students-all-in-list 2026-12-10 owner (STUDENTS-ALL-IN-LIST): the Students list opens on All; no configurable value.
  const tab = (TABS.find((t) => t.id === params.get("status"))?.id ?? "all") as StatusTab;
  // STUDENTS-BATCH-DRAWER (owner, 2026-12-07: "don't open a new page, only a drawer"): the batch opened from a batch chip
  // rule-policy: technical students-batch-drawer 2026-12-07 owner (STUDENTS-BATCH-DRAWER): a batch chip on the Students list opens the batch in a drawer over the list; layout only, no configurable value.
  const [batchOpen, setBatchOpen] = useState<{ id: string; name: string } | null>(null);
  const search = params.get("q") ?? "";
  // NEEDS-ATTENTION-ONE (owner 2026-12-21): one "Needs attention" capsule; ?attention=1 lists everyone who needs something, ?attention=<reason>
  // (induction, plan, batch, problems, tasks, outside) only the students needing that action.
  const attentionKey = params.get("attention") ?? "";
  const attention = !!attentionKey;
  const [attnOpen, setAttnOpen] = useState(false);
  const lonely = params.has("nointake");
  const returns = params.has("returns");
  const usedEx = params.has("exceptions");
  const task = TASK_FILTERS.find((f) => f.id === params.get("task"));
  const [course, setCourse] = useState(""); const [cohort, setCohort] = useState(""); const [agent, setAgent] = useState("");
  const [business, setBusiness] = useState(""); const [access, setAccess] = useState<PortalAccess | "">(""); const [stage, setStage] = useState<EnrolmentStage | "">("");
  const [showFilters, setShowFilters] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "student", desc: false });
  const [group, setGroup] = useState<Group>("none");
  const [page, setPage] = useState(0);
  const [menuFor, setMenuFor] = useState("");
  const [assignFor, setAssignFor] = useState("");
  // BATCH-COLUMN-ACTIONS (owner 2026-12-17): Change batch from the Batch column opens Move (the student's PreReq / Regular batch)
  const [changeFor, setChangeFor] = useState<{ from: { id: string; name: string; kind: "regular" | "prerequisite"; side: "coe" | "voe" }; student: { enrolmentId: string; name: string } } | null>(null);
  // STUDENTS-REJOIN (owner, 2026-12-04: "give a Rejoin button or Add to batch when the student needs to join a batch, on the main screen")
  const [rejoinFor, setRejoinFor] = useState<EnrolmentRow | null>(null);
  const [placements, setPlacements] = useState<Map<string, Placement>>(new Map());
  // INDUCTION-DONE-SETUP (owner 2026-12-18): batches known (so "No batch" is not shown before they load) and the students whose plan waits for Confirm plan
  const [placementsLoaded, setPlacementsLoaded] = useState(false);
  const [planToConfirm, setPlanToConfirm] = useState<Set<string>>(new Set());
  // INDUCTION-SETUP-COMPLETE: signed inductions whose setup is not finished, by student
  const [setupPending, setSetupPending] = useState<Map<string, InductionSetup>>(new Map());
  const [lettersOpen, setLettersOpen] = useState<Set<string>>(new Set());
  const [trainingFor, setTrainingFor] = useState("");
  // NEEDS-ATTENTION-ONE: the students who have a payment plan (null: not known, for roles without Finance, so "no plan" is never guessed)
  const [withPlan, setWithPlan] = useState<Set<string> | null>(null);
  const overlayRoot = useOverlayRoot();
  // IMPORTED-ADD-TO-BATCH (owner, 2026-12-05: "Allow to add batch directly for imported student; give link with student name"): the students
  // imported from aXcelerate (their link; read only by holders of the aXcelerate import permission) who have no batch, each a link with their name.
  const [imported, setImported] = useState<Set<string>>(new Set());
  // STATUS-MENU-PORTAL (owner 2026-12-18): the status menu opens at its button in a portal (it was cut off when the list showed one row)
  const [moveMenu, setMoveMenu] = useState<{ key: string; q: QualificationDetail | null; at?: { left: number; top: number; up: boolean; bottom: number } } | null>(null);
  useEffect(() => {
    if (!moveMenu) return undefined;
    const shut = () => setMoveMenu(null);
    window.addEventListener("resize", shut); window.addEventListener("scroll", shut, true);
    return () => { window.removeEventListener("resize", shut); window.removeEventListener("scroll", shut, true); };
  }, [moveMenu]);
  const [changing, setChanging] = useState<{ q: QualificationDetail; to: string } | null>(null);
  const [linkBusy, setLinkBusy] = useState("");
  const [unitsFor, setUnitsFor] = useState<{ enrolmentId: string; studentId: string; name: string } | null>(null);
  const { push } = useToast();

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true }); setPage(0);
  };

  const load = useCallback(async () => {
    const mine = ++request.current;
    const [s, e, q, ...t] = await Promise.allSettled([
      loadAllStudents(),
      supabase.rpc("enrolments_workspace").then(({ data, error: failure }) => { if (failure) throw new Error(failure.message); return (data ?? []) as EnrolmentRow[]; }),
      listQualifications(),
      ...TASK_FILTERS.map(({ kind }) => openQualificationTasks(kind)),
    ] as const);
    if (mine !== request.current) return;
    // rule-policy: technical induction-done-setup 2026-12-18 owner (INDUCTION-DONE-SETUP): what needs setup after induction and the list order; no configurable value.
    void loadPlacements().then((m) => { if (mine === request.current) { setPlacements(m); setPlacementsLoaded(true); } }, () => undefined);
    // rule-policy: technical induction-done-setup 2026-12-18 owner (INDUCTION-DONE-SETUP): plans waiting for Confirm plan (finance roles only; others see none); no configurable value.
    // NEEDS-ATTENTION-ONE (owner 2026-12-21): the same read also says who has no payment plan at all (Attach payment plan)
    void lettersWaiting().then((ids) => { if (mine === request.current) setLettersOpen(new Set(ids)); });
    void inductionSetupPending().then((rows) => { if (mine === request.current) setSetupPending(new Map(rows.filter((r) => r.studentId).map((r) => [r.studentId!, r]))); }, () => undefined);
    void financeBalances({}).then((rows) => { if (mine === request.current) { setPlanToConfirm(new Set((rows ?? []).filter((x) => (x.plansToConfirm ?? 0) > 0).map((x) => x.studentId))); setWithPlan(new Set((rows ?? []).map((x) => x.studentId))); } }, () => undefined);
    // rule-policy: technical catch-up-from-list 2026-12-07 owner (CATCH-UP-FROM-LIST): units missed during a deferral, shown on the list; no configurable value.
    void (async () => {
      const { data } = await supabase.from("enrolment_pauses").select("enrolment_id").eq("kind", "deferral").limit(5000);
      const ids = [...new Set(((data ?? []) as { enrolment_id: string }[]).map((r) => r.enrolment_id))];
      const due = new Map<string, { unitId: string; code: string; name: string; batch: string | null }[]>();
      await Promise.all(ids.map(async (id) => {
        const { data: m } = await supabase.rpc("enrolment_missed", { p_enrolment: id });
        const units = ((m as { units?: { unitId: string; code: string; name: string; batch: string | null; classes: number; missedClasses: number }[] } | null)?.units ?? [])
          .filter((u) => u.classes > 0 && u.missedClasses > 0).map((u) => ({ unitId: u.unitId, code: u.code, name: u.name, batch: u.batch }));
        if (units.length) due.set(id, units);
      }));
      if (mine === request.current) setCatchUpDue(due);
    })().catch(() => undefined);
    // rule-policy: technical imported-add-to-batch 2026-12-05 owner (IMPORTED-ADD-TO-BATCH): imported students without a batch listed with an Add to batch link; no configurable value.
    void supabase.from("axcelerate_links").select("target_id").eq("entity", "student").limit(20000)
      .then(({ data }) => { if (mine === request.current) setImported(new Set(((data ?? []) as { target_id: string }[]).map((r) => String(r.target_id)))); }, () => undefined);
    setStudents(s.status === "fulfilled" ? s.value : []);
    setEnrolments(mergeEnrolmentRows(e.status === "fulfilled" ? e.value : [], q.status === "fulfilled" ? q.value : []));
    setTasks(Object.fromEntries(TASK_FILTERS.map(({ kind }, i) => [kind, t[i].status === "fulfilled" ? (t[i] as PromiseFulfilledResult<OpenQualificationTask[]>).value : null])));
    setError([s, e, q].flatMap((r) => (r.status === "rejected" ? [r.reason instanceof Error ? r.reason.message : String(r.reason)] : [])).join(" "));
  }, []);
  useEffect(() => { void load(); return () => { request.current += 1; }; }, [load, reload, refreshKey]);

  const items = useMemo<Item[] | null>(() => {
    if (!students || !enrolments) return null;
    const byId = new Map(students.map((s) => [s.id, s]));
    const enrolled = new Set<string>();
    const list: Item[] = enrolments.map((e) => { enrolled.add(e.studentId); return { key: e.id, studentId: e.studentId, student: byId.get(e.studentId) ?? null, enrolment: e }; });
    // BLANK-STUDENTS-HIDDEN (owner 2026-12-18): a student started by Enroll Student whose passport is not read yet (no name, no
    // enrolment) is only an unfinished application draft; it is not listed here until it has a name.
    // rule-policy: technical blank-students-hidden 2026-12-18 owner (BLANK-STUDENTS-HIDDEN): unnamed students without an enrolment are not listed; no configurable value.
    for (const s of students) if (!enrolled.has(s.id) && s.name?.trim()) list.push({ key: `s-${s.id}`, studentId: s.id, student: s, enrolment: null });
    return list;
  }, [students, enrolments]);

  const listedIds = useMemo(() => (items ? new Set(items.map((i) => i.studentId)) : null), [items]);
  const statusOf = (i: Item): StatusTab => (i.enrolment ? (i.enrolment.status as StatusTab) : "not_enrolled");
  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.id, t.id === "all" ? items?.length ?? 0 : items?.filter((i) => statusOf(i) === t.id).length ?? 0])), [items]);
  // INDUCTION-DONE-SETUP (owner 2026-12-18): induction done (In Progress, not Awaiting induction) but still no batch, or the plan still waits for Confirm plan
  // rule-policy: technical induction-done-setup 2026-12-18 owner (INDUCTION-DONE-SETUP): what "needs setup" means on the Students list; the database decides placement and plans; no configurable value.
  // STUDENT-TO-SIGN-PILL (owner 2026-12-21): only a student allowed in a batch needs one: an In Progress or Deferred Qualification
  // (not Awaiting induction) with no Regular / PreReq batch. Assign to batch and the No batch count follow this one rule; applicants never.
  // rule-policy: technical student-to-sign-pill 2026-12-21 owner (STUDENT-TO-SIGN-PILL): who is offered Assign to batch on the Students list; the database decides placement; no configurable value.
  const placeable = (i: Item) => {
    const e = i.enrolment;
    return !!e && placementsLoaded && ["active", "deferred"].includes(e.status ?? "") && !awaitingOf(i)
      && !(placements.get(e.id)?.batches ?? []).some((b) => b.type === "regular" || b.type === "prerequisite");
  };
  const setupOf = (i: Item): { noBatch: boolean; plan: boolean } | null => {
    const e = i.enrolment; if (!e || e.status !== "active" || awaitingOf(i)) return null;
    const noBatch = placementsLoaded && !(placements.get(e.id)?.batches ?? []).some((b) => b.type === "regular" || b.type === "prerequisite");
    const plan = planToConfirm.has(i.studentId) || (!!withPlan && !withPlan.has(i.studentId));
    return noBatch || plan ? { noBatch, plan } : null;
  };
  // rule-policy: technical induction-done-setup 2026-12-18 owner (INDUCTION-DONE-SETUP): what needs setup after induction and the list order; no configurable value.
  // NEEDS-ATTENTION-ONE (owner 2026-12-21): what each student needs, as the action to take, in the order it is done
  // rule-policy: technical needs-attention-one 2026-12-21 owner (NEEDS-ATTENTION-ONE): the Needs attention groups; the database decides each state; no configurable value.
  const attentionOf = (i: Item): AttentionId[] => {
    const e = i.enrolment, need = setupOf(i), out: AttentionId[] = [];
    if (setupPending.has(i.studentId)) out.push("setup");
    else if (awaitingOf(i)) out.push("induction");
    if (need?.plan) out.push("plan");
    if (need?.noBatch) out.push("batch");
    if (e?.problems) out.push("problems");
    if (e?.openTasks) out.push("tasks");
    if (e?.outsidePending) out.push("outside");
    if (lettersOpen.has(i.studentId)) out.push("letters");
    return out;
  };
  const needsAttention = (i: Item) => attentionOf(i).length > 0;
  const taskIds = useMemo(() => (task ? new Set((tasks[task.kind] ?? []).map((x) => x.enrolmentId).filter(Boolean)) : null), [task, tasks]);
  const term = search.trim().toLowerCase();
  const shown = useMemo(() => (items ?? []).filter((i) => {
    const s = i.student, e = i.enrolment;
    // students Awaiting induction show on the default (In progress) list too, at the top (INDUCTION-COMPLETES)
    if (tab !== "all" && statusOf(i) !== tab && !(tab === "active" && awaitingOf(i))) return false;
    if (attention && !(attentionKey === "1" ? needsAttention(i) : attentionOf(i).includes(attentionKey as AttentionId))) return false;
    if (lonely && !placeable(i)) return false;
    if (returns && !(e && alerts.has(e.id))) return false;
    if (usedEx && !exCounts[i.studentId]) return false;
    if (taskIds && !(e && taskIds.has(e.id))) return false;
    if (course && courseOf(i) !== course) return false;
    if (cohort && (e?.homeCohort ?? "") !== cohort) return false;
    if (agent && agentOf(i) !== agent) return false;
    if (business && s?.businessName !== business) return false;
    if (access && accessOf(i) !== access) return false;
    if (stage && (s?.enrolment?.stage ?? "none") !== stage) return false;
    if (!term) return true;
    return [nameOf(i), s?.email, s?.phone, s?.passportNumber, s?.businessName, s?.agentName, e?.studentNumber, e?.usi, e?.email, e?.courseCode, e?.courseName,
      e?.qualification?.coeNumber, e?.qualification?.voeNumber, ...(s?.applicationRows ?? []).flatMap((a) => [a.reference, a.course])]
      .some((v) => (v ?? "").toLowerCase().includes(term));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- setupOf reads placements / planToConfirm, listed below
  }), [placements, placementsLoaded, planToConfirm, setupPending, lettersOpen, withPlan, items, tab, attentionKey, lonely, taskIds, course, cohort, agent, business, access, stage, term, returns, alerts, usedEx, exCounts]);

  const value = (i: Item, k: SortKey): string | number => k === "student" ? nameOf(i).toLowerCase() : k === "course" ? courseOf(i) ?? "~"
    : k === "status" ? (i.enrolment?.label ?? "~" + (i.student?.enrolment?.label ?? "")) : k === "units" ? (i.enrolment?.unitsTotal ? i.enrolment.unitsDone / i.enrolment.unitsTotal : -1)
    : k === "todo" ? todoOf(i.enrolment) : k === "access" ? accessOf(i) ?? "" : (agentOf(i) ?? "~").toLowerCase();
  const groupOf = (i: Item) => group === "course" ? courseOf(i) ?? "No course" : group === "intake" ? i.enrolment?.homeCohort ?? "No intake"
    : group === "status" ? i.enrolment?.label ?? "No Qualification yet" : group === "agent" ? agentOf(i) ?? "No consultant" : "";
  const ordered = useMemo(() => {
    const out = [...shown].sort((a, b) => { const x = value(a, sort.key), y = value(b, sort.key); const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y)); return sort.desc ? -c : c; });
    // INDUCTION-COMPLETES: by default (sorted by student name) students Awaiting induction come first, then the rest in the same order
    // INDUCTION-DONE-SETUP (owner 2026-12-18): 1) Awaiting induction, 2) induction done but no batch or plan to confirm, 3) everyone else
    // rule-policy: technical induction-done-setup 2026-12-18 owner (INDUCTION-DONE-SETUP): the Students list's default order; no configurable value.
    const rank = (i: Item) => (awaitingOf(i) ? 0 : setupOf(i) ? 1 : 2);
    if (sort.key === "student" && !sort.desc) out.sort((a, b) => rank(a) - rank(b));
    return group === "none" ? out : out.sort((a, b) => groupOf(a).localeCompare(groupOf(b)));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- value / groupOf read sort and group only
  }, [shown, sort, group, placements, placementsLoaded, planToConfirm, withPlan]);
  const pages = Math.max(1, Math.ceil(ordered.length / PAGE));
  const at = Math.min(page, pages - 1);
  const slice = ordered.slice(at * PAGE, at * PAGE + PAGE);

  // STUDENT-PANEL (owner, 2026-12-04): a student opens in the panel over this list (?student=<id>), not on another page.
  // rule-policy: technical student-panel 2026-12-04 owner (STUDENT-PANEL): the student record opens over the list; fixed layout, no configurable value.
  // A link to /admin/students/<id> (other pages) opens the same panel over the list.
  const panelId = params.get("student") || routeStudentId;
  const toList = useCallback((next: URLSearchParams) => {
    if (routeStudentId) navigate({ pathname: "/admin/students", search: next.toString() ? `?${next}` : "" }, { replace: true });
    else setParams(next, { replace: true });
  }, [navigate, routeStudentId, setParams]);
  const openStudent = (studentId: string, extra: Record<string, string> = {}) => {
    const next = new URLSearchParams(params);
    // rule-policy: technical student-panel 2026-12-04 owner (STUDENT-PANEL): the student record opens over the list; fixed layout, no configurable value.
    for (const key of ["student", "enrolment", "catchup", "tab"]) next.delete(key);
    next.set("student", studentId);
    for (const [key, value] of Object.entries(extra)) next.set(key, value);
    toList(next);
  };
  const closeStudent = useCallback(() => {
    const next = new URLSearchParams(window.location.search);
    // rule-policy: technical student-panel 2026-12-04 owner (STUDENT-PANEL): the student record opens over the list; fixed layout, no configurable value.
    for (const key of ["student", "enrolment", "catchup", "tab"]) next.delete(key);
    toList(next);
    setReload((n) => n + 1);
  }, [toList]);
  // DRAFT-WIZARD-ONLY (owner, 2026-12-08: "without finishing the full application don't open this screen; the same wizard"): a student whose
  // only applications are unfinished drafts opens that application's wizard, not the student record.
  // rule-policy: technical draft-wizard-only 2026-12-08 owner (DRAFT-WIZARD-ONLY): an application not submitted yet opens in the document wizard for every role; layout only, no configurable value.
  const open = (i: Item) => {
    const draft = i.student && !i.enrolment && draftsOnly(i.student) ? i.student.applicationRows?.[0] : null;
    if (draft) { navigate(`/admin/applications/${draft.id}?wizard=1`); return; }
    if (i.studentId) openStudent(i.studentId, i.enrolment ? { enrolment: i.enrolment.id } : {});
  };
  const panelOrder = useMemo(() => {
    const seen = new Set<string>();
    return ordered.flatMap((i) => i.studentId && !seen.has(i.studentId) ? (seen.add(i.studentId), [{ id: i.studentId, name: nameOf(i) || "Student" }]) : []);
  }, [ordered]);
  const panelAt = panelOrder.findIndex((p) => p.id === panelId);
  const options = (pick: (i: Item) => string | null | undefined) => [...new Set((items ?? []).map(pick).filter((v): v is string => Boolean(v)))].sort();
  const activeFilters = [course, cohort, agent, business, access, stage].filter(Boolean).length;
  const enrolledTodo = (items ?? []).filter(needsAttention).length;
  const attentionCounts = ATTENTION.map((g) => ({ ...g, count: (items ?? []).filter((i) => attentionOf(i).includes(g.id)).length }));
  const attentionLabel = attentionKey && attentionKey !== "1" ? ATTENTION.find((g) => g.id === attentionKey)?.action : null;
  const chips = [
    { id: "nointake", label: "No batch", count: new Set((items ?? []).filter(placeable).map((i) => i.studentId)).size, on: lonely, toggle: () => setParam("nointake", lonely ? "" : "1"), testid: "filter-nointake" },
    // rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts and requests around a pause's end; no configurable value.
    { id: "returns", label: "Deferral over / return asked", count: alerts.size, on: returns, toggle: () => setParam("returns", returns ? "" : "1"), testid: "filter-returns" },
    { id: "exceptions", label: "CoE exceptions used", count: Object.keys(exCounts).length, on: usedEx, toggle: () => setParam("exceptions", usedEx ? "" : "1"), testid: "filter-exceptions" },
    ...TASK_FILTERS.map((f) => ({ id: f.id, label: f.label, count: tasks[f.kind]?.length ?? 0, on: task?.id === f.id, toggle: () => setParam("task", task?.id === f.id ? "" : f.id), testid: `filter-${f.id}` })),
  ];
  const waiting = task ? (tasks[task.kind] ?? []).filter((x) => !x.enrolmentId) : [];
  // rule-policy: technical imported-add-to-batch 2026-12-05 owner (IMPORTED-ADD-TO-BATCH): imported students without a batch listed with an Add to batch link; no configurable value.
  const head = (k: SortKey, label: string, cls = "") => <th className={`px-3 py-2 ${cls}`}>
    <button type="button" onClick={() => { setSort((s) => ({ key: k, desc: s.key === k ? !s.desc : false })); setPage(0); }} className="inline-flex items-center gap-1 font-semibold uppercase hover:text-foreground-900">
      {label}{sort.key === k ? <i className={sort.desc ? "ri-arrow-down-s-line" : "ri-arrow-up-s-line"} aria-hidden="true" /> : null}</button></th>;

  /** Invite / Resend the sign-in invitation; once the student can sign in, email them a link to set a new password (they forgot it). */
  const signInLink = async (s: StudentRow, acc: PortalAccess | null) => {
    if (acc !== "active") { await actions.invite(s); return; }
    setLinkBusy(s.id);
    const { error: e } = await supabase.auth.resetPasswordForEmail(s.email, { redirectTo: portalPasswordResetUrl() });
    setLinkBusy("");
    if (e) push(e.message, "error"); else push(`Sign-in link sent to ${s.email}.`);
  };
  const rowMenu = (i: Item) => {
    const s = i.student;
    if (!s) return [];
    const app = mainApplication(s);
    const off = studentDisabled(s);
    return [
      // rule-policy: technical student-edit-any 2026-12-19 owner (STUDENT-EDIT-ANY): every student's details (name, email, mobile, ...) can be edited, also one with only a draft; no configurable value.
      { label: "Edit details", icon: "ri-edit-line", run: () => actions.edit(s) },
      // rule-policy: technical enrollment-form-name 2026-12-07 owner (ENROLLMENT-FORM-NAME): the application is called the Enrollment Form on the Students list; wording only, no configurable value.
      canInvite(s) ? { label: s.portalAccess === "invited" ? "Resend sign-in invite" : "Invite to sign in", icon: "ri-mail-send-line", run: () => void actions.invite(s) } : null,
      app ? { label: "Open application", icon: "ri-file-list-3-line", to: `/admin/applications/${app.id}` } : null,
      draftsOnly(s) && s.applicationRows?.[0] ? { label: "Finish application", icon: "ri-magic-line", to: `/admin/applications/${s.applicationRows[0].id}` } : null,
      (s.applicationRows ?? []).length === 0 ? { label: "Start an application", icon: "ri-add-line", to: "/admin/applications/new" } : null,
      off ? { label: "Switch student back on", icon: "ri-toggle-line", run: () => actions.enable(s) } : { label: "Disable student", icon: "ri-forbid-line", run: () => actions.disable(s) },
      { label: "Delete", icon: "ri-delete-bin-line", danger: true, run: () => void actions.askDelete(s) },
    ].filter(Boolean) as { label: string; icon: string; run?: () => void; to?: string; danger?: boolean }[];
  };

  return (
    <div className="space-y-4" onClick={() => { setMenuFor(""); setMoveMenu(null); setAttnOpen(false); }}>
      <section className="space-y-3 rounded-xl border border-background-200 bg-background-50 p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Status">
          {/* // rule-policy: technical students-default-in-progress 2026-12-07 owner (STUDENTS-DEFAULT-IN-PROGRESS): the Students list opens on In progress; All is one click; no configurable value. */}
          {TABS.map((t) => <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} data-testid={`students-tab-${t.id}`} onClick={() => setParam("status", t.id === "active" ? "" : t.id)}
            className={`rounded-full px-3 py-1.5 text-sm font-semibold ${tab === t.id ? "bg-foreground-900 text-white" : "text-foreground-700 hover:bg-background-100"}`}>
            {t.label} <span className="tabular-nums opacity-70">{items ? counts[t.id] : "–"}</span></button>)}
        </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[240px] flex-1">
            <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-foreground-400" aria-hidden="true" />
            <input type="search" aria-label="Search students" placeholder="Search name, student number, USI, email, mobile, passport, course, CoE or reference"
              className={`${input} pl-9`} value={search} onChange={(e) => setParam("q", e.target.value)} />
          </div>
          <button type="button" className={`${btn} inline-flex items-center gap-1.5 ${showFilters || activeFilters ? "border-primary-400 bg-primary-50" : ""}`} aria-expanded={showFilters} onClick={() => setShowFilters((v) => !v)}>
            <i className="ri-filter-3-line" aria-hidden="true" /> Filters{activeFilters ? <span className="rounded-full bg-primary-600 px-1.5 text-xs text-white">{activeFilters}</span> : null}</button>
          <div className="flex flex-wrap gap-1.5" aria-label="To do">
            {/* NEEDS-ATTENTION-ONE (owner 2026-12-21): one capsule; it opens a small panel grouped by the action to take; "All set" when nothing is pending */}
            <div className="relative" onClick={(ev) => ev.stopPropagation()}>
              {items && !enrolledTodo && !attention ? <span data-testid="filter-attention" className="inline-flex items-center gap-1.5 rounded-full border border-background-200 px-3 py-1 text-xs font-semibold text-foreground-500">
                <i className="ri-check-line" aria-hidden="true" />All set</span>
              : <button type="button" data-testid="filter-attention" aria-expanded={attnOpen} aria-haspopup="menu" aria-pressed={attention}
                onClick={() => setAttnOpen((o) => !o)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${attention ? "border-red-400 bg-red-50 text-red-800" : "border-background-300 text-foreground-700 hover:bg-background-100"}`}>
                {attentionLabel ? `Needs attention · ${attentionLabel}` : "Needs attention"}
                <span className={`rounded-full px-1.5 tabular-nums ${enrolledTodo ? "bg-red-600 text-white" : "bg-background-200 text-foreground-600"}`}>{items ? (attentionLabel ? attentionCounts.find((g) => g.id === attentionKey)?.count ?? 0 : enrolledTodo) : "–"}</span>
                <i className="ri-arrow-down-s-line" aria-hidden="true" /></button>}
              {attnOpen ? <div role="menu" data-testid="attention-panel" className="absolute left-0 z-30 mt-1 w-72 rounded-xl border border-background-200 bg-white p-1.5 shadow-lg">
                {attentionCounts.filter((g) => g.count > 0).map((g) => <button key={g.id} type="button" role="menuitem" data-testid={`attention-group-${g.id}`}
                  onClick={() => { setParam("attention", g.id); setAttnOpen(false); }}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-background-50 ${attentionKey === g.id ? "bg-background-100" : ""}`}>
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${g.tone}`}><i className={g.icon} aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-foreground-900">{g.action}</span>
                    <span className="block text-xs text-foreground-500">{g.why}</span></span>
                  <span className="rounded-full bg-red-600 px-1.5 text-xs font-semibold tabular-nums text-white">{g.count}</span></button>)}
                <div className="mt-1 flex items-center justify-between border-t border-background-100 px-2.5 pt-1.5 text-xs font-semibold">
                  <button type="button" className="text-primary-700 hover:underline" onClick={() => { setParam("attention", "1"); setAttnOpen(false); }} data-testid="attention-all">Show all {enrolledTodo}</button>
                  {attention ? <button type="button" className="text-foreground-600 hover:underline" onClick={() => { setParam("attention", ""); setAttnOpen(false); }} data-testid="attention-clear">Clear</button> : null}
                </div>
              </div> : null}
            </div>
            {chips.map((c) => <button key={c.id} type="button" data-testid={c.testid} aria-pressed={c.on} onClick={c.toggle}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${c.on ? "border-red-400 bg-red-50 text-red-800" : "border-background-300 text-foreground-700 hover:bg-background-100"}`}>
              {c.label}<span className={`rounded-full px-1.5 tabular-nums ${c.count ? "bg-red-600 text-white" : "bg-background-200 text-foreground-600"}`}>{items ? c.count : "–"}</span></button>)}
          </div>
        </div>
        {showFilters ? <div className="grid gap-2 border-t border-background-200 pt-3 sm:grid-cols-2 lg:grid-cols-[repeat(6,1fr)_auto]">
          <SearchableSelect aria-label="Course" className={input} value={course} onChange={(e) => { setCourse(e.target.value); setPage(0); }}><option value="">All courses</option>{options(courseOf).map((v) => <option key={v}>{v}</option>)}</SearchableSelect>
          <SearchableSelect aria-label="Cohort / intake" className={input} value={cohort} onChange={(e) => { setCohort(e.target.value); setPage(0); }}><option value="">All cohorts / intakes</option>{options((i) => i.enrolment?.homeCohort).map((v) => <option key={v}>{v}</option>)}</SearchableSelect>
          <SearchableSelect aria-label="Consultant" className={input} value={agent} onChange={(e) => { setAgent(e.target.value); setPage(0); }}><option value="">All consultants</option>{options(agentOf).map((v) => <option key={v}>{v}</option>)}</SearchableSelect>
          <SearchableSelect aria-label="Agency" className={input} value={business} onChange={(e) => { setBusiness(e.target.value); setPage(0); }}><option value="">All agencies</option>{options((i) => i.student?.businessName).map((v) => <option key={v}>{v}</option>)}</SearchableSelect>
          <SearchableSelect aria-label="Sign-in" className={input} value={access} onChange={(e) => { setAccess(e.target.value as PortalAccess | ""); setPage(0); }}><option value="">Any sign-in</option>
            {(["active", "invited", "not_invited", "disabled"] as const).map((a) => <option key={a} value={a}>{PORTAL_ACCESS_LABEL[a]}</option>)}</SearchableSelect>
          {/* // rule-policy: technical enrollment-form-name 2026-12-07 owner (ENROLLMENT-FORM-NAME): the application is called the Enrollment Form on the Students list; wording only, no configurable value. */}
          <SearchableSelect aria-label="Enrollment Form stage" className={input} value={stage} onChange={(e) => { setStage(e.target.value as EnrolmentStage | ""); setPage(0); }} data-testid="students-enrolment-filter"><option value="">Any Enrollment Form stage</option>
            {ENROLMENT_ORDER.map((st) => <option key={st} value={st}>{ENROLMENT_LABEL[st]}</option>)}</SearchableSelect>
          <button type="button" className={btn} disabled={!activeFilters} onClick={() => { setCourse(""); setCohort(""); setAgent(""); setBusiness(""); setAccess(""); setStage(""); }}>Clear</button>
        </div> : null}
      </section>

      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {waiting.length ? <section className="rounded-xl border border-amber-200 bg-amber-50 p-4">
        {/* // rule-policy: technical enrollment-form-name 2026-12-07 owner (ENROLLMENT-FORM-NAME): the application is called the Enrollment Form on the Students list; wording only, no configurable value. */}
        <h2 className="font-semibold text-amber-900">{task?.id === "place" ? "Waiting for placement" : "Open tasks linked to Enrollment Forms"}</h2>
        <ul className="divide-y divide-amber-200">{waiting.map((x) => <li key={x.id} data-testid="waiting-placement-item" className="space-y-1 py-2 text-sm">
          {x.studentId ? <button type="button" className="font-semibold text-primary-700 hover:underline" onClick={() => openStudent(x.studentId!)}>{x.studentName ?? "Student"}</button> : <span>{x.studentName ?? "Student"}</span>}
          {x.applicationId ? <> · <Link className="text-primary-700 hover:underline" to={`/admin/applications/${x.applicationId}`}>{x.applicationReference ?? "Application"}</Link></> : null}
          <p className="text-foreground-600">{[x.title, x.detail, x.dueOn ? `by ${fmt(x.dueOn)}` : ""].filter(Boolean).join(" · ")}</p>
        </li>)}</ul>
      </section> : null}

      {/* STUDENTS-ALL-IN-LIST (owner 2026-12-10: "all students must go in the student list"): the "Imported from aXcelerate, no batch" band is
          gone; those students are rows of the list like everyone else (No batch filter, Add to batch from their row / drawer). */}

      <div className="overflow-hidden rounded-xl border border-background-200 bg-background-50 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-background-200 px-3 py-2 text-xs text-foreground-600">
          <span><b className="text-foreground-900">{items ? ordered.length : "…"}</b> shown{pages > 1 ? ` · page ${at + 1} of ${pages}` : ""}</span>
          <label className="inline-flex items-center gap-1.5">Group by
            <SearchableSelect value={group} onChange={(e) => { setGroup(e.target.value as Group); setPage(0); }} className="rounded-md border border-background-300 bg-white px-2 py-1 text-xs">
              <option value="none">Nothing</option><option value="course">Course</option><option value="intake">Cohort / intake</option><option value="status">Status</option><option value="agent">Consultant</option></SearchableSelect></label>
        </div>
        <div className="overflow-x-auto"><table className="phone-cards phone-cards-nonum w-full min-w-[960px] text-left text-sm" aria-label="Students">
          <thead className="bg-background-100 text-[11px] text-foreground-500"><tr>
            {/* // rule-policy: technical students-list-batches 2026-12-03 owner (STUDENTS-LIST-BATCHES): Assign batch, Batch column, status drop-down, current unit, sign-in link; layout and wording only, no configurable value. */}
            {head("student", "Student")}{head("course", "Batch")}{head("status", "Student status")}<th className="px-3 py-2 font-semibold uppercase">Enrollment Form</th>{head("units", "Units")}<th className="px-3 py-2 font-semibold uppercase" title="CoE weeks over 20 h allowed (2 per student)">CoE exceptions</th>{head("access", "Sign-in")}<th className="w-10" />
          </tr></thead>
          <tbody>{!items ? <tr><td colSpan={8} className="p-4"><LoadingState variant="table" columns={8} label="Loading students" /></td></tr> : slice.map((i, n) => {
            const s = i.student, e = i.enrolment;
            const g = groupOf(i);
            const newGroup = group !== "none" && (n === 0 || groupOf(slice[n - 1]) !== g);
            const acc = accessOf(i);
            const app = s ? mainApplication(s) : null;
            // STUDENTS-APP-DROPDOWN: the application the drop-down changes (a draft too, when the student has only drafts)
            const appRow = app ?? s?.applicationRows?.[0] ?? null;
            const off = s ? studentDisabled(s) : false;
            const place = e ? placements.get(e.id) : undefined;
            const pct = e?.unitsTotal ? Math.round((e.unitsDone / e.unitsTotal) * 100) : 0;
            const menu = rowMenu(i);
            // INDUCTION-COMPLETES (owner 2026-12-16): "Assign to batch" only for a student who needs a batch: never one with a batch or In Progress
            // rule-policy: technical induction-completes 2026-12-16 owner (INDUCTION-COMPLETES): capsule visibility only, the database decides placement; no configurable value.
            // STUDENT-TO-SIGN-PILL: In Progress without a batch already has Assign batch under the name (INDUCTION-DONE-SETUP)
            const needsBatch = placeable(i) && !setupOf(i)?.noBatch;
            return <Fragment key={i.key}>
              {newGroup ? <tr className="bg-background-100/70"><td colSpan={8} className="px-3 py-1.5 text-xs font-bold text-foreground-800">{g} <span className="font-normal text-foreground-500">({ordered.filter((x) => groupOf(x) === g).length})</span></td></tr> : null}
              <tr onClick={() => open(i)} data-testid="students-row" className={`cursor-pointer max-sm:relative border-t border-background-100 hover:bg-primary-50 ${off ? "bg-background-100/60 opacity-70" : ""}`}>
                <td className="px-3 py-2 max-sm:pr-10">
                  <span className="font-semibold text-foreground-950">{nameOf(i) || <span className="italic text-foreground-500">Name not read from passport yet</span>}</span>
                  {e?.studentNumber ? <span className="ml-1 text-xs text-foreground-500">{e.studentNumber}</span> : null}
                  {s ? <span onClick={(ev) => ev.stopPropagation()}><PersonMessageIcon phone={s.phone} name={s.name} email={s.email} /></span> : null}
                  {/* // rule-policy: technical no-batch-label 2026-12-03 owner (NO-BATCH-LABEL): the badge reads "No batch"; label only, no configurable value. */}
                  {e?.onCatchUp ? <span className="ml-1.5 rounded-full bg-sky-100 px-1.5 text-[11px] font-semibold text-sky-800">Catch-up</span> : null}
                  {/* // rule-policy: technical students-list-batches 2026-12-03 owner (STUDENTS-LIST-BATCHES): Assign batch, Batch column, status drop-down, current unit, sign-in link; layout and wording only, no configurable value. */}
                  {/* // rule-policy: technical students-app-status-all 2026-12-03 owner (STUDENTS-APP-STATUS-ALL): every application status listed, only the moves the status rules allow can be picked; Assign batch only for an Active application. No configurable value. */}
                  <div className="truncate text-xs text-foreground-500">{s?.email || e?.email || ""}</div>
                  {/* // rule-policy: technical induction-done-setup 2026-12-18 owner (INDUCTION-DONE-SETUP): what is missing after induction, each with its own button; no configurable value. */}
                  {/* NEEDS-ATTENTION-ONE (owner 2026-12-21): each action the student needs as a chip saying what to do, in order: Start induction, then
                      Attach payment plan, then Assign batch; each opens what it opened before (the induction, the Fees tab, Assign batch) */}
                  {(() => { const need = setupOf(i); const sp = setupPending.get(i.studentId); const aw = sp ? null : awaitingOf(i); return need || aw || sp ? <div className="mt-1 flex flex-wrap gap-1" data-testid="students-setup">
                    {/* INDUCTION-SETUP-COMPLETE: signed, what is still missing as chips (each opens what does it) */}
                    {sp ? <span className="inline-flex items-center gap-1 rounded-full border border-green-300 bg-green-50 px-2 py-0.5 text-[11px] font-semibold text-green-900" data-testid="students-setup-signed"><i className="ri-checkbox-circle-fill" aria-hidden="true" />Induction signed</span> : null}
                    {sp && !sp.paymentPlan ? <button type="button" data-testid="students-setup-payment" onClick={(ev) => { ev.stopPropagation(); openStudent(i.studentId, { tab: "fees" }); }}
                      title={sp.paymentPlanDraft ? "A draft payment plan waits for Confirm plan" : "Attach a payment plan from the Plan library"}
                      className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"><i className="ri-checkbox-blank-circle-line" aria-hidden="true" />{sp.paymentPlanDraft ? "Confirm payment plan" : "Attach payment plan"}</button> : null}
                    {sp ? sp.qualifications.filter((q) => !q.trainingPlan.done).map((q) => <button key={q.enrolmentId} type="button" data-testid="students-setup-training" onClick={(ev) => { ev.stopPropagation(); setTrainingFor(q.enrolmentId); }}
                      title="Allocate the training plan: the induction completes when it and the payment plan are done"
                      className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"><i className="ri-checkbox-blank-circle-line" aria-hidden="true" />Allocate training plan{sp.qualifications.length > 1 && q.code ? ` (${q.code})` : ""}</button>) : null}
                    {aw ? <button type="button" data-testid="students-induction-capsule" onClick={(ev) => { ev.stopPropagation(); navigate(`/admin/inductions?only=${encodeURIComponent(aw.id)}`); }}
                      title="Open the induction: this student is ticked (or add them to the session that is running)"
                      className="inline-flex items-center gap-1 rounded-full border border-sky-300 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-900 hover:bg-sky-100"><i className="ri-qr-code-line" aria-hidden="true" />Start induction</button> : null}
                    {need?.plan ? <button type="button" data-testid="students-setup-plan" onClick={(ev) => { ev.stopPropagation(); openStudent(i.studentId, { tab: "fees" }); }}
                      title={planToConfirm.has(i.studentId) ? "A draft payment plan waits for Confirm plan" : "Induction done: no payment plan yet"}
                      className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"><i className="ri-bill-line" aria-hidden="true" />Attach payment plan</button> : null}
                    {need?.noBatch ? <button type="button" data-testid="students-setup-batch" onClick={(ev) => { ev.stopPropagation(); setAssignFor(i.studentId); }} title="Induction done: put the student in a batch"
                      className="inline-flex items-center gap-1 rounded-full border border-violet-300 bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-900 hover:bg-violet-100"><i className="ri-user-add-line" aria-hidden="true" />Assign batch</button> : null}
                  </div> : null; })()}
                </td>
                <td data-label="Batch" className="px-3 py-2 text-xs" onClick={(ev) => { if (place?.batches.length) ev.stopPropagation(); }}><div className="font-semibold text-foreground-900">{courseOf(i) ?? (e ? "—" : null)}</div>
                  {/* // rule-policy: technical students-list-batches 2026-12-03 owner (STUDENTS-LIST-BATCHES): Assign batch, Batch column, status drop-down, current unit, sign-in link; layout and wording only, no configurable value. */}
                  {place?.batches.length ? <div className="mt-0.5 flex max-w-[18rem] flex-wrap gap-1">{place.batches.map((b) => <button type="button" key={b.id} data-testid="students-batch-link"
                    title={`Open the batch: ${BATCH_KIND[b.type] ?? b.type} · ${b.name}`} onClick={(ev) => { ev.stopPropagation(); setBatchOpen({ id: b.id, name: b.name }); }}
                    className={`max-w-[17rem] truncate rounded border px-1.5 py-px text-[10px] font-semibold hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-600 ${BATCH_TONE[b.type] ?? "border-background-300 bg-background-100"}`}>{BATCH_KIND[b.type] ?? b.type} · {b.name}</button>)}</div>
                    // rule-policy: technical no-batch-finished 2026-12-06 owner (NO-BATCH-FINISHED): a withdrawn / completed Qualification shows its status, not "no batch"; no configurable value.
                    : <div className="text-foreground-500">{e ? (CURRENT_ENROLMENT.includes(e.status ?? "") ? "no batch" : `Qualification ${String(e.status ?? "").replace(/_/g, " ")}`) : <span className="cursor-help" title="Batch is assigned after CoE/VoE">—</span>}</div>}
                  {/* BATCH-COLUMN-ACTIONS (owner 2026-12-17: "AssignBatch should be under Batch not with Enrollment and once stuednt is in bach allow to change batch"):
                      Assign to batch for a student who needs one, Change batch (Move) for a student in a PreReq / Regular batch */}
                  {/* // rule-policy: technical batch-column-actions 2026-12-17 owner (BATCH-COLUMN-ACTIONS): where the batch buttons sit; the database decides placement and moves; no configurable value. */}
                  {needsBatch ? <button type="button" data-testid="students-add-to-batch" onClick={(ev) => { ev.stopPropagation(); setAssignFor(i.studentId); }}
                    className="mt-1 inline-flex items-center gap-1 rounded-full border border-primary-300 bg-primary-50 px-2 py-0.5 text-[11px] font-semibold text-primary-800 hover:bg-primary-100"><i className="ri-user-add-line" aria-hidden="true" />Assign to batch</button> : null}
                  {(() => { const fb = e ? place?.batches.find((b) => b.type === "regular" || b.type === "prerequisite") : undefined;
                    return fb && e ? <button type="button" data-testid="students-change-batch" title={`Move ${nameOf(i) || "the student"} to another batch`}
                      onClick={(ev) => { ev.stopPropagation(); setChangeFor({ from: { id: fb.id, name: fb.name, kind: fb.type as "regular" | "prerequisite", side: fb.side }, student: { enrolmentId: e.id, name: nameOf(i) || e.studentName || "Student" } }); }}
                      className="mt-1 inline-flex items-center gap-1 rounded-full border border-background-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-foreground-800 hover:bg-background-100"><i className="ri-arrow-left-right-line" aria-hidden="true" />Change batch</button> : null; })()}
                  {/* // rule-policy: technical students-rejoin 2026-12-04 owner (STUDENTS-REJOIN): Rejoin and Add to batch buttons on the Students list; the database decides; no configurable value. */}
                  {e && (e.status === "deferred" || e.status === "suspended" || e.pause) ? <button type="button" data-testid="students-rejoin" onClick={(ev) => { ev.stopPropagation(); setRejoinFor(e); }}
                    title={`Bring ${e.studentName ?? "the student"} back: return date, gap check, rejoin the home cohort, catch-up plan`}
                    className="mt-1 inline-flex items-center gap-1 rounded-full border border-sky-300 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800 hover:bg-sky-100"><i className="ri-login-circle-line" aria-hidden="true" />Rejoin</button>
                    : null}
                  {/* // rule-policy: technical students-list-batches 2026-12-03 owner (STUDENTS-LIST-BATCHES): Assign batch, Batch column, status drop-down, current unit, sign-in link; layout and wording only, no configurable value. */}
                  {/* // rule-policy: technical catch-up-from-list 2026-12-07 owner (CATCH-UP-FROM-LIST): units missed during a deferral, shown on the list; no configurable value. */}
                  {(() => {
                    if (!e || !["tentative", "active"].includes(e.status ?? "")) return null;
                    const inCatchUp = new Set((place?.batches ?? []).filter((b) => b.type === "catch_up").map((b) => b.name));
                    const todo = (catchUpDue.get(e.id) ?? []).filter((u) => !u.batch || !inCatchUp.has(u.batch));
                    return todo.length ? <button type="button" data-testid="students-assign-catch-up" onClick={(ev) => { ev.stopPropagation(); void openCatchUp(e.id, e.studentId, e.type === "CoE", todo); }}
                      title={`Missed during the deferral: ${todo.map((u) => u.code).join(", ")}`}
                      className="mt-1 inline-flex items-center gap-1 rounded-full border border-sky-300 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800 hover:bg-sky-100"><i className="ri-calendar-schedule-line" aria-hidden="true" />Assign catch-up batch ({todo.length} unit{todo.length === 1 ? "" : "s"})</button> : null;
                  })()}</td>
                {/* // rule-policy: technical phone-app 2026-12-19 owner (PHONE-APP): column name shown on a phone card; layout only, no configurable value. */}
                <td data-label="Student status" className="relative px-3 py-2" onClick={(ev) => ev.stopPropagation()}>
                  {/* // rule-policy: technical students-list-status 2026-12-03 owner (STUDENTS-LIST-STATUS): student status and application status in their own columns, units finished with the enrolment view; layout and wording only, no configurable value. */}
                  {e ? <button type="button" aria-haspopup="listbox" aria-expanded={moveMenu?.key === i.key} data-testid="students-status-menu"
                    /* // rule-policy: technical students-list-status 2026-12-03 owner (STUDENTS-LIST-STATUS): student status and application status in their own columns, units finished with the enrolment view; layout and wording only, no configurable value. */
                    onClick={(ev) => { if (moveMenu?.key === i.key) { setMoveMenu(null); return; } const box = ev.currentTarget.getBoundingClientRect(); setMoveMenu({ key: i.key, q: null, at: { left: box.left, top: box.bottom + 2, up: window.innerHeight - box.bottom < 240, bottom: window.innerHeight - box.top + 2 } }); void getQualification(e.id).then((q) => setMoveMenu((m) => (m?.key === i.key ? { ...m, q } : m)), (err) => { setMoveMenu(null); push(err instanceof Error ? err.message : String(err), "error"); }); }}
                    className="inline-flex w-36 items-center justify-between gap-1 rounded-md border border-background-300 bg-white px-2 py-1 text-left text-xs font-semibold text-foreground-900 shadow-sm hover:border-primary-400">
                    {/* // rule-policy: technical students-list-status 2026-12-03 owner (STUDENTS-LIST-STATUS): student status and application status in their own columns, units finished with the enrolment view; layout and wording only, no configurable value. */}
                    <span className="inline-flex min-w-0 items-center gap-1.5"><span className={`h-2.5 w-2.5 shrink-0 rounded-full border ${qualificationTone(e.status)}`} /><span className="truncate">{e.label}</span></span>
                    <i className="ri-arrow-down-s-line text-foreground-500" aria-hidden="true" /></button>
                    // rule-policy: technical students-list-status 2026-12-03 owner (STUDENTS-LIST-STATUS): student status and application status in their own columns, units finished with the enrolment view; layout and wording only, no configurable value.
                    : s && off ? <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ACCESS_TONE.disabled}`}>Switched off</span>
                    : <span className="text-xs text-foreground-400">No Qualification yet</span>}
                  {/* // rule-policy: technical deferral-requests 2026-12-04 owner (DEFERRAL-REQUESTS): a waiting request is shown under the status; no configurable value. */}
                  {e && deferrals.has(e.id) ? <button type="button" data-testid="students-deferral-requested" onClick={() => { void getQualification(e.id).then((q) => setDeferring({ q }), (err) => push(err instanceof Error ? err.message : String(err), "error")); }}
                    title={`Deferral requested: ${formatQualificationDate(deferrals.get(e.id)?.effectiveOn ?? "")} to ${formatQualificationDate(deferrals.get(e.id)?.resumeDate ?? "")}, waiting for an Admin`}
                    className="mt-1 flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"><i className="ri-time-line" aria-hidden="true" />Deferral requested</button> : null}
                  {/* // rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts and requests around a pause's end; no configurable value. */}
                  {e && alerts.has(e.id) ? <button type="button" data-testid="students-deferral-alert" onClick={() => setAlertFor(alerts.get(e.id)!)}
                    className={`mt-1 flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${alerts.get(e.id)!.request ? "border-sky-300 bg-sky-50 text-sky-900 hover:bg-sky-100" : "border-red-300 bg-red-50 text-red-800 hover:bg-red-100"}`}>
                    <i className={alerts.get(e.id)!.request ? "ri-user-received-line" : "ri-alarm-warning-line"} aria-hidden="true" />{alertLabel(alerts.get(e.id)!)}</button> : null}
                  {/* // rule-policy: technical students-list-status 2026-12-03 owner (STUDENTS-LIST-STATUS): student status and application status in their own columns, units finished with the enrolment view; layout and wording only, no configurable value. */}
                  {moveMenu?.key === i.key ? createPortal(<div role="listbox" data-dropdown-portal="" style={{ position: "fixed", left: Math.min(moveMenu.at?.left ?? 0, window.innerWidth - 184), ...(moveMenu.at?.up ? { bottom: moveMenu.at.bottom } : { top: moveMenu.at?.top ?? 0 }), zIndex: 1000 }} className="w-44 overflow-hidden rounded-md border border-background-300 bg-white py-1 text-left shadow-lg" onClick={(ev) => ev.stopPropagation()}>
                    {/* // rule-policy: technical students-list-status 2026-12-03 owner (STUDENTS-LIST-STATUS): student status and application status in their own columns, units finished with the enrolment view; layout and wording only, no configurable value. */}
                    <p className="px-3 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wide text-foreground-500">Change to</p>
                    {!moveMenu.q ? <p className="px-3 py-1.5 text-xs"><LoadingState variant="inline" label="Loading" /></p> : moveMenu.q.moves.length ? moveMenu.q.moves.flatMap((m) => m.status !== "deferred" ? [m] : e && deferrals.has(e.id)
                      // rule-policy: technical deferral-requests 2026-12-04 owner (DEFERRAL-REQUESTS): Deferred is requested, then approved or rejected by an Admin; no configurable value.
                      ? (moveMenu.q?.canChange ? [{ status: "deferral-approve", label: "Deferral approved" }, { status: "deferral-reject", label: "Deferral rejected" }] : [{ status: "deferral-view", label: "Deferral requested (waiting)" }])
                      // rule-policy: technical deferral-admin-direct 2026-12-04 owner (DEFERRAL-ADMIN-DIRECT): an Admin defers or rejects, never requests; other staff request; no configurable value.
                      : [moveMenu.q?.canChange ? { status: "deferral-direct", label: "Deferred" } : { status: "deferral-request", label: "Deferral requested" }]).map((m) => <button key={m.status} type="button" role="option" aria-selected={false}
                      /* // rule-policy: technical students-list-status 2026-12-03 owner (STUDENTS-LIST-STATUS): student status and application status in their own columns, units finished with the enrolment view; layout and wording only, no configurable value. */
                      onClick={() => { const q = moveMenu.q as QualificationDetail; setMoveMenu(null); if (m.status.startsWith("deferral-")) setDeferring({ q, decision: m.status === "deferral-approve" ? "approve" : m.status === "deferral-reject" ? "reject" : undefined }); else setChanging({ q, to: m.status }); }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-medium text-foreground-800 hover:bg-primary-50"><span className={`h-2.5 w-2.5 rounded-full border ${m.status === "deferral-reject" ? "border-red-400 bg-red-100" : m.status === "deferral-approve" ? "border-emerald-400 bg-emerald-100" : qualificationTone(m.status.startsWith("deferral-") ? "deferred" : m.status)}`} />{m.label}</button>)
                      // rule-policy: technical students-list-status 2026-12-03 owner (STUDENTS-LIST-STATUS): student status and application status in their own columns, units finished with the enrolment view; layout and wording only, no configurable value.
                      : <p className="px-3 py-1.5 text-xs text-foreground-500">No change from here.</p>}
                  </div>, overlayRoot) : null}
                </td>
                {/* // rule-policy: technical phone-app 2026-12-19 owner (PHONE-APP): column name shown on a phone card; layout only, no configurable value. */}
                <td data-label="Enrollment Form" className="px-3 py-2" onClick={(ev) => ev.stopPropagation()}>
                  {/* // rule-policy: technical students-list-status 2026-12-03 owner (STUDENTS-LIST-STATUS): student status and application status in their own columns, units finished with the enrolment view; layout and wording only, no configurable value. */}
                  {/* // rule-policy: technical students-app-dropdown 2026-12-03 owner (STUDENTS-APP-DROPDOWN): the application status is always a drop-down (drafts too; no application offers Start an application); only the moves the status rules allow can be picked. No configurable value. */}
                  {/* ONE-STATUS-CONTROL (owner 2026-12-18): the same status dropdown as the application list and detail, on the row (no need to open
                      the application); each choice opens its drawer. A switched-off student shows the status only. */}
                  {s && appRow ? (off ? <StatusBadge status={appRow.status} size="sm" />
                    : <StatusSelect application={{ id: appRow.id, status: appRow.status, reference: appRow.reference, studentName: s.name || s.email || "", studentId: s.id,
                        course: appRow.course ? { title: appRow.course, code: "" } : null, intake: appRow.intake }}
                        onDone={() => setReload((n) => n + 1)} onResult={(message, ok) => push(message, ok ? "success" : "error")} />)
                    : s && appRow ? null
                    : s ? /* // rule-policy: technical enrollment-form-name 2026-12-07 owner (ENROLLMENT-FORM-NAME): the application is called the Enrollment Form on the Students list; wording only, no configurable value. */ <SearchableSelect aria-label={`Enrollment Form for ${s.name || s.email}`} value="" disabled={off}
                      onChange={(ev) => { if (ev.target.value === "__start") navigate("/admin/applications/new"); }}
                      className="w-40 cursor-pointer rounded-md border border-background-300 bg-white px-2 py-1 text-xs font-semibold text-foreground-500">
                      {/* // rule-policy: technical enrollment-form-name 2026-12-07 owner (ENROLLMENT-FORM-NAME): the application is called the Enrollment Form on the Students list; wording only, no configurable value. */}
                      <option value="">No Enrollment Form</option>
                      <option value="__start">Start an Enrollment Form…</option></SearchableSelect>
                    : /* // rule-policy: technical enrollment-form-name 2026-12-07 owner (ENROLLMENT-FORM-NAME): the application is called the Enrollment Form on the Students list; wording only, no configurable value. */ <span className="text-xs text-foreground-400">No Enrollment Form</span>}
                  {/* INDUCTION-COMPLETES (owner 2026-12-16): under the Enrollment Form status: Induction (Awaiting induction only); Assign to batch moved to the Batch column (BATCH-COLUMN-ACTIONS) */}
                  {/* NEEDS-ATTENTION-ONE (owner 2026-12-21): Start induction moved to the action chips under the student's name */}
                </td>
                {/* // rule-policy: technical students-list-status 2026-12-03 owner (STUDENTS-LIST-STATUS): student status and application status in their own columns, units finished with the enrolment view; layout and wording only, no configurable value. */}
                <td data-label="Units" className="px-3 py-2" onClick={(ev) => { if (e) { ev.stopPropagation(); setUnitsFor({ enrolmentId: e.id, studentId: i.studentId, name: nameOf(i) }); } }}>
                  {e ? <button type="button" data-testid="students-units-open" title="See the units: Regular, PreReq and catch-up batches"
                    className="group inline-flex flex-col items-start rounded-md px-1 py-0.5 text-left hover:bg-primary-50">
                    <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-16 rounded-full bg-background-200"><span className="block h-1.5 rounded-full bg-primary-500" style={{ width: `${pct}%` }} /></span>
                      <span className="text-xs font-semibold tabular-nums text-primary-800 underline decoration-dotted underline-offset-2 group-hover:text-primary-900">{e.unitsDone} of {e.unitsTotal} finished</span></span>
                    {/* // rule-policy: technical students-list-status 2026-12-03 owner (STUDENTS-LIST-STATUS): student status and application status in their own columns, units finished with the enrolment view; layout and wording only, no configurable value. */}
                    {place?.current.length ? <span className="mt-0.5 text-[11px] text-foreground-700"><span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-green-500 align-middle" />Now: <b>{place.current.join(", ")}</b></span> : <span className="mt-0.5 text-[11px] text-foreground-400">no unit running today</span>}
                  {/* // rule-policy: technical students-list-status 2026-12-03 owner (STUDENTS-LIST-STATUS): student status and application status in their own columns, units finished with the enrolment view; layout and wording only, no configurable value. */}
                  </button> : <span className="text-xs text-foreground-400">—</span>}</td>
                {/* // rule-policy: technical coe-week-exception 2026-12-04 owner (COE-WEEK-EXCEPTION): exceptions used of the 2 a student has; no configurable value. */}
                <td data-label="CoE exceptions" className="px-3 py-2 text-xs tabular-nums" data-testid="students-exceptions">{exCounts[i.studentId]
                  ? <button type="button" onClick={(ev) => { ev.stopPropagation(); openStudent(i.studentId, { tab: "progress" }); }} title="See the weeks on Progress & attendance"
                    className={`rounded-full px-2 py-0.5 font-semibold ${exCounts[i.studentId] >= 2 ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900"}`}>{exCounts[i.studentId]} of 2</button>
                  : e?.type === "CoE" ? <span className="text-foreground-400">0 of 2</span> : <span className="text-foreground-300">—</span>}</td>
                <td data-label="Sign-in" className="px-3 py-2" onClick={(ev) => ev.stopPropagation()}>{acc ? <span className="inline-flex flex-wrap items-center gap-1.5">
                  <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ACCESS_TONE[acc]}`}>{PORTAL_ACCESS_LABEL[acc]}</span>
                  {/* // rule-policy: technical students-list-batches 2026-12-03 owner (STUDENTS-LIST-BATCHES): Assign batch, Batch column, status drop-down, current unit, sign-in link; layout and wording only, no configurable value. */}
                  {s && s.email && acc !== "disabled" ? <button type="button" disabled={actions.busyId === s.id || linkBusy === s.id} onClick={() => void signInLink(s, acc)}
                    className="text-xs font-semibold text-primary-700 hover:underline disabled:opacity-50">{linkBusy === s.id ? "Sending…" : acc === "active" ? "Send sign-in link" : acc === "invited" ? "Resend" : "Invite"}</button> : null}
                </span> : <span className="text-xs text-foreground-400">—</span>}</td>
                <td className="relative px-2 py-2 text-right max-sm:!absolute max-sm:right-1 max-sm:top-2" onClick={(ev) => ev.stopPropagation()}>
                  {menu.length ? <button type="button" aria-label={`Actions for ${nameOf(i) || "student"}`} aria-haspopup="menu" aria-expanded={menuFor === i.key} data-testid="students-row-menu"
                    onClick={() => setMenuFor(menuFor === i.key ? "" : i.key)} className="rounded-md border border-background-300 px-2 py-0.5 font-bold text-foreground-600 hover:bg-background-100">⋯</button> : null}
                  {menuFor === i.key ? <div role="menu" className="absolute right-2 top-full z-30 w-60 overflow-hidden rounded-lg border border-background-200 bg-white py-1 text-left shadow-lg">
                    {menu.map((m) => m.to ? <Link key={m.label} role="menuitem" to={m.to} className="flex items-center gap-2 px-3 py-2 text-sm text-foreground-800 hover:bg-background-100"><i className={m.icon} aria-hidden="true" />{m.label}</Link>
                      : <button key={m.label} type="button" role="menuitem" onClick={() => { setMenuFor(""); m.run?.(); }}
                        className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-background-100 ${m.danger ? "text-red-700" : "text-foreground-800"}`}><i className={m.icon} aria-hidden="true" />{m.label}</button>)}
                  </div> : null}
                </td>
              </tr>
            </Fragment>;
          })}
            {items && !slice.length ? <tr><td colSpan={8} className="p-8 text-center text-sm text-foreground-500">{items.length ? "No students match. Check the spelling, or choose another tab or filter." : "No students yet. Add a student, or import them from aXcelerate."}</td></tr> : null}</tbody>
        </table></div>
        {pages > 1 ? <div className="flex items-center justify-end gap-2 border-t border-background-200 px-3 py-2 text-xs">
          <button type="button" disabled={at === 0} onClick={() => setPage(at - 1)} className="rounded-md border border-background-300 px-2 py-1 font-semibold disabled:opacity-40">Previous</button>
          <span>{at * PAGE + 1}–{Math.min(ordered.length, at * PAGE + PAGE)} of {ordered.length}</span>
          <button type="button" disabled={at >= pages - 1} onClick={() => setPage(at + 1)} className="rounded-md border border-background-300 px-2 py-1 font-semibold disabled:opacity-40">Next</button>
        </div> : null}
      </div>

      {/* // rule-policy: technical students-batch-drawer 2026-12-07 owner (STUDENTS-BATCH-DRAWER): a batch chip on the Students list opens the batch in a drawer over the list; layout only, no configurable value. */}
      {/* COHORTS-DRAWER-WHOLE-VIEW (owner, 2026-12-07: "open whole page view; you can extend the drawer but make the whole view visible"): the drawer
          spans the screen and shows the whole Cohorts view (courses, CoE / VoE, batches, detail), locked to the clicked batch (COHORTS-DRAWER-LOCKED). */}
      {/* // rule-policy: technical cohorts-drawer-whole-view 2026-12-07 owner (COHORTS-DRAWER-WHOLE-VIEW): a full-width drawer with the whole Cohorts view; layout only, no configurable value. */}
      {batchOpen ? <Drawer title={batchOpen.name} onClose={() => setBatchOpen(null)} width="full" testId="students-batch-drawer">
        {/* COHORTS-SIMPLE (owner 2026-12-17): the batch opens in the view the admin uses (Simple by default). */}
        {readLayout(true) === "simple" ? <BatchDetailsBody key={batchOpen.id} batchId={batchOpen.id} inline />
          : <Suspense fallback={<LoadingState variant="panel" rows={4} label="Loading the batch" />}><CohortsPage focusBatch={batchOpen.id} /></Suspense>}
      </Drawer> : null}
      {actions.dialogs}
      {/* // rule-policy: technical students-list-batches 2026-12-03 owner (STUDENTS-LIST-BATCHES): Assign batch, Batch column, status drop-down, current unit, sign-in link; layout and wording only, no configurable value. */}
      {unitsFor ? <Modal open title={`Units · ${unitsFor.name || "Student"}`} width="max-w-6xl" onClose={() => { setUnitsFor(null); setReload((n) => n + 1); }}>
        <div className="mb-2 flex justify-end"><button type="button" onClick={() => { const u = unitsFor; setUnitsFor(null); openStudent(u.studentId, { enrolment: u.enrolmentId }); }} className="inline-flex items-center gap-1 text-sm font-semibold text-primary-700 hover:underline">
          <i className="ri-side-bar-line" aria-hidden="true" />Open student</button></div>
        {/* // rule-policy: technical students-list-status 2026-12-03 owner (STUDENTS-LIST-STATUS): student status and application status in their own columns, units finished with the enrolment view; layout and wording only, no configurable value. */}
        <EnrolmentDetail key={unitsFor.enrolmentId} id={unitsFor.enrolmentId} compact onChanged={async () => { setReload((n) => n + 1); }} />
      </Modal> : null}
      {/* // rule-policy: technical students-list-status 2026-12-03 owner (STUDENTS-LIST-STATUS): student status and application status in their own columns, units finished with the enrolment view; layout and wording only, no configurable value. */}
      {changeFor ? <MoveStudentDrawer from={changeFor.from} student={changeFor.student} onClose={() => setChangeFor(null)}
        onMoved={() => { setChangeFor(null); setReload((n) => n + 1); }} /> : null}
      {trainingFor ? <TrainingPlanDrawer key={trainingFor} enrolmentId={trainingFor} onClose={() => setTrainingFor("")} /> : null}
      {assignFor ? <EnrolInBatch key={assignFor} studentId={assignFor} imported={imported.has(assignFor)} open onClose={() => setAssignFor("")} onDone={() => setReload((n) => n + 1)} /> : null}
      {/* // rule-policy: technical students-rejoin 2026-12-04 owner (STUDENTS-REJOIN): Rejoin and Add to batch buttons on the Students list; the database decides; no configurable value. */}
      {rejoinFor ? <ReturnWizard enrolmentId={rejoinFor.id} studentName={rejoinFor.studentName ?? "Student"} studentId={rejoinFor.studentId} coe={rejoinFor.type === "CoE"} pauseStart={rejoinFor.pause?.start ?? null}
        expectedReturn={returnOn ?? rejoinFor.pause?.expectedReturn ?? rejoinFor.qualification?.resumeDate ?? null} onClose={() => { setRejoinFor(null); setReturnOn(null); }}
        onDone={(msg) => { setRejoinFor(null); push(msg, "success"); setReload((n) => n + 1); }} /> : null}
      {panelId ? <StudentPanel id={panelId} name={panelAt >= 0 ? panelOrder[panelAt].name : undefined}
        prev={panelAt > 0 ? panelOrder[panelAt - 1] : null} next={panelAt >= 0 && panelAt < panelOrder.length - 1 ? panelOrder[panelAt + 1] : null}
        onPick={(sid) => openStudent(sid)} onClose={closeStudent} /> : null}
      {/* // rule-policy: technical catch-up-from-list 2026-12-07 owner (CATCH-UP-FROM-LIST): units missed during a deferral, shown on the list; no configurable value. */}
      {catchUpFor ? <CatchUpDaysDialog enrolmentId={catchUpFor.enrolmentId} groupId={catchUpFor.groupId} studentId={catchUpFor.studentId} coe={catchUpFor.coe} units={catchUpFor.units}
        onClose={() => setCatchUpFor(null)} onDone={(msg) => { setCatchUpFor(null); push(msg, "success"); setReload((n) => n + 1); }} /> : null}
      {alertFor ? <DeferralAlertDialog alert={alertFor} onClose={() => setAlertFor(null)} onDone={(msg) => { setAlertFor(null); push(msg, "success"); setReload((n) => n + 1); }}
        onResume={(on) => { const row = (enrolments ?? []).find((x) => x.id === alertFor.enrolmentId) ?? null; setAlertFor(null); setReturnOn(on); setRejoinFor(row); }} /> : null}
      {deferring ? <DeferralDialog q={deferring.q} decision={deferring.decision} onClose={() => setDeferring(null)} onDone={(msg) => { setDeferring(null); push(msg); setReload((n) => n + 1); }} /> : null}
      {changing ? <ChangeStatusDialog q={changing.q} initial={changing.to} onClose={() => setChanging(null)} onDone={(msg) => { setChanging(null); push(msg); setReload((n) => n + 1); }} /> : null}
    </div>
  );
}
