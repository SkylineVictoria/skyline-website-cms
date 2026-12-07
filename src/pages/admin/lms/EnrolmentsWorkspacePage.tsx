import UnitWeekPlan from "@/pages/agency/qualification/UnitWeekPlan";
import { useLiveLocation } from "@/router/recordDrawerCore";
import LoadingState from "@/components/ui/LoadingState";
import { avetmissOptions, useAvetmissCodes } from "@/lib/avetmissCodes";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { officeUseForEnrolment, awaitingLabel, doneLabel, exceptionBadges, type OfficeUseRow, type UnitException } from "@/pages/admin/lib/officeUse";
import { Link, useSearchParams } from "react-router-dom";
import SearchableSelect from "@/components/ui/SearchableSelect";
import StudentFeesPanel from "@/components/finance/StudentFeesPanel";
import AxcelerateRecordImport from "@/components/axcelerate/AxcelerateRecordImport";
import { supabase } from "@/pages/admin/lib/supabase";
import { asmAdmin, studentExtensionSources } from "@/pages/admin/lib/assessments";
import { extensionLabel, unitExtension, type ExtensionSource } from "@/lib/assessment/extension";
import AttemptPdfButton from "@/pages/admin/assessments/panels/AttemptPdfButton";
import AssessmentPanel from "@/pages/admin/assessments/AssessmentPanel";
import { AssessmentWindowCell } from "@/pages/admin/lms/AssessmentWindow";
import { useAssessmentWindows } from "@/pages/admin/lms/assessmentWindows";
import UnitAssessments from "@/pages/agency/qualification/UnitAssessments";
import { useMyUnitAssessments } from "@/pages/agency/qualification/useMyUnitAssessments";
import type { AssessmentRow } from "@/pages/admin/lib/assessments";
import { Modal } from "@/pages/admin/components/ui";
import PhaseProgress from "@/pages/admin/lms/PhaseProgress";
import EnrolmentsEmptyState from "@/pages/admin/lms/EnrolmentsEmptyState";
import EnrolmentsTable from "@/pages/admin/lms/EnrolmentsTable";
import { mergeEnrolmentRows, TASK_FILTERS, type Row } from "@/pages/admin/lms/enrolmentRows";
export type { Row } from "@/pages/admin/lms/enrolmentRows";
import WeekClassesTable from "@/pages/admin/lms/WeekClassesEditor";
import SessionPlanner from "@/pages/admin/lms/SessionPlanner";
import CatchUpDaysPlanner, { type CatchUpDay, type WeekException } from "@/pages/admin/lms/CatchUpDaysPlanner";
import { toMin, useWeekAvailability, weekHours, weekProblems, type WeekRow } from "@/pages/admin/lib/weekClasses";
import { ruleNumber } from "@/lib/businessRules";
import DeferralAlertDialog from "@/pages/admin/students/DeferralAlertDialog";
import { alertLabel, listDeferralAlerts, type DeferralAlert } from "@/pages/admin/lib/deferralAlerts";
import { ChangeStatusDialog, CloseTaskDialog, DatesDialog, UndoDialog, UploadDialog } from "@/pages/admin/components/QualificationRecord";
import { copyPendingDocuments, formatQualificationDate, getQualification, listQualifications,
  openQualificationTasks, qualificationTone, type OpenQualificationTask, type QualificationDetail, type QualificationRow, type QualificationTask } from "@/lib/qualification";

interface Extra {
  units: { unitId: string; code: string; name: string; status: string; outcome: string | null; attempts: number; batchId: string | null; batchStart: string | null; batchEnd: string | null; batchType: string | null; cohort: string | null; catchUp?: boolean }[];
  cohorts: { cohortId: string; name: string; role: string; unit: string | null; joined: string | null; left: string | null; current: boolean }[];
  exceptions: { id: string; kind: string; unit: string | null; createdAt: string }[];
  pauses?: { kind: "suspension" | "deferral"; start: string; expectedReturn: string | null; actualReturn: string | null; endedAs: string | null; reason: string | null }[];
  onCatchUp?: boolean;
  outside?: OutsideUnit[];
}
/** ENROLMENT-CALENDAR (owner, 2026-12-01): the student's intake with its batches and every unit in master calendar order. */
type Missed = {
  pauses: { id: string; kind: string; start: string; expectedReturn: string | null; actualReturn: string | null; until: string; open: boolean; reason: string | null }[];
  units: { unitId: string; code: string; name: string; unitHours: number | null; batch: string | null; start: string | null; end: string | null; classes: number; hours: number;
    missedClasses: number; missedHours: number; missedFrom: string | null; missedTo: string | null; gap: "full" | "part" | "none" }[];
  missedClasses: number; missedHours: number; unitsMissed: number;
};
interface FullCalendar {
  calendar: "coe" | "voe";
  intake: { id: string; name: string; calendar: "coe" | "voe"; imported: boolean; start: string;
    batches: { id: string; type: "regular" | "prerequisite" | "catch_up"; name: string; status: string; start: string | null; end: string | null; units: number; classes: number; mine: number }[] } | null;
  units: { unitId: string; code: string; name: string; order: number; state: "finished" | "placed" | "missing"; label: string; nyc: boolean;
    batchType: string | null; batch: string | null; start: string | null; end: string | null; nextStart: string | null; nextEnd: string | null;
    regularStart?: string | null; regularEnd?: string | null; resultDate?: string | null; outcomeCode?: string | null }[];
}
/** OUTSIDE-UNITS (owner, 2026-12-01): a unit aXcelerate sent that is not in the course, waiting for a decision. */
interface OutsideUnit { id: string; code: string; name: string | null; outcome: string | null; start: string | null; end: string | null; decision: "pending" | "credit_transfer" | "added_to_course" | "ignored";
  courseUnitId: string | null; courseUnit: string | null; note: string | null; decidedAt: string | null; inCourseNow: boolean }
type Tab = "units" | "details" | "fees";

// rule-policy: technical qualification-filters The workspace displays tasks and statuses raised by the server.

const TILES = [
  { id: "tentative", label: "Pending" }, { id: "active", label: "In progress" }, { id: "deferred", label: "Deferred" }, { id: "suspended", label: "Suspended" },
  { id: "withdrawn", label: "Cancelled" }, { id: "completed", label: "Completed" }, { id: "problems", label: "Needs attention" },
] as const;
const ACTION_LABEL: Record<string, string> = { active: "Confirm / resume", deferred: "Deferral (request / approve)", suspended: "Suspend", withdrawn: "Cancel", completed: "Mark completed" };
// STUDENT-STATUS-LABELS (owner, 2026-12-02: aXcelerate's list Tentative, In Progress, Deferred, Suspended, Cancelled, Completed): the stored
// "withdrawn" status is shown as Cancelled everywhere (as qualification_label and src/lib/qualification.ts already do).
const fmt = formatQualificationDate;
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const hrs = (n: number | string | null | undefined) => `${Math.round(Number(n ?? 0) * 10) / 10} h`;
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");
const input = "w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm";
const btn = "rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold hover:bg-background-100 disabled:opacity-50";
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);


/** The former standalone Qualification / Enrolment list (STUDENTS-ONE-LIST: its address now opens Students; kept for the detail it exports). embedded hides its title. */
// rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list; fixed layout, no configurable value.
export default function EnrolmentsWorkspacePage({ embedded = false }: { embedded?: boolean } = {}) {
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [tasks, setTasks] = useState<Partial<Record<OpenQualificationTask["kind"], OpenQualificationTask[] | null>>>({});
  const [course, setCourse] = useState("");
  const [cohort, setCohort] = useState("");
  const [agent, setAgent] = useState("");
  const [error, setError] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const listRequest = useRef(0);
  const selected = params.get("enrolment");
  const status = (params.get("status") ?? "").split(",").filter(Boolean);
  const attention = params.has("attention");
  const task = TASK_FILTERS.find((filter) => filter.id === params.get("task"));
  const search = params.get("q") ?? "";

  const updateFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const load = useCallback(async () => {
    const request = ++listRequest.current;
    const [enrolments, qualifications, ...taskLists] = await Promise.allSettled([
      supabase.rpc("enrolments_workspace").then(({ data, error: failure }) => {
        if (failure) throw new Error(failure.message);
        return (data ?? []) as Row[];
      }),
      listQualifications(),
      ...TASK_FILTERS.map(({ kind }) => openQualificationTasks(kind)),
    ] as const);
    if (request !== listRequest.current) return;
    setRows(mergeEnrolmentRows(enrolments.status === "fulfilled" ? enrolments.value : [], qualifications.status === "fulfilled" ? qualifications.value : []));
    setTasks(Object.fromEntries(TASK_FILTERS.map(({ kind }, i) => {
      const response = taskLists[i];
      return [kind, response.status === "fulfilled" ? response.value : null];
    })));
    setError([...new Set([enrolments, qualifications, ...taskLists].flatMap((result) => result.status === "rejected" ? [errorText(result.reason)] : []))].join(" "));
  }, []);
  useEffect(() => {
    void load();
    return () => { listRequest.current += 1; };
  }, [load]);

  const counts = useMemo(() => Object.fromEntries(TILES.map((t) => [t.id, rows?.filter((r) => t.id === "problems" ? r.problems > 0 || r.openTasks > 0 || (r.outsidePending ?? 0) > 0 : r.status === t.id).length ?? 0])), [rows]);
  const options = (pick: (r: Row) => [string | null, string | null]) => [...new Map((rows ?? []).map(pick).filter(([id]) => id).map(([id, label]) => [id as string, label ?? id as string])).entries()];
  const term = search.trim().toLowerCase();
  const openTasks = task ? tasks[task.kind] : undefined;
  const taskIds = task ? new Set(openTasks?.map((item) => item.enrolmentId)) : null;
  const waiting = openTasks?.filter((item) => !item.enrolmentId) ?? [];
  const shown = (rows ?? []).filter((r) => (!status.length || status.includes(r.status)) && (!attention || r.problems > 0 || r.openTasks > 0 || (r.outsidePending ?? 0) > 0)
    && (!taskIds || taskIds.has(r.id))
    && (!course || r.courseId === course) && (!cohort || r.homeCohortId === cohort) && (!agent || r.agentId === agent)
    && (!term || [r.studentName, r.usi, r.email, r.studentNumber, r.courseCode, r.courseName, r.qualification?.coeNumber, r.qualification?.voeNumber]
      .some((v) => (v ?? "").toLowerCase().includes(term))));
  const current = rows?.find((r) => r.id === selected);
  // rule-policy: technical enrolment-table An open task opens its enrolment when it has one, else its student.
  const taskTarget = (item: OpenQualificationTask) => item.enrolmentId ?? "";
  // rule-policy: technical enrolment-table Shows the task the database raised: its title, detail and the date it is for.
  const taskLine = (item: OpenQualificationTask) => [item.title, item.detail, item.dueOn ? `by ${fmt(item.dueOn)}` : ""].filter(Boolean).join(" · ");
  const openRow = (id: string) => {
    const next = new URLSearchParams(params);
    next.set("enrolment", id);
    next.delete("tab");
    setParams(next);
  };

  // ENROLMENT-VIEW (owner, 2026-12-01: "looks cluttered, allow me to manage properly from here with a fantastic view"): one status bar, one
  // search with filters folded away, "action needed" chips, a list with progress, and the enrolment on the right.
  const total = rows?.length ?? 0;
  // ENROLMENTS-EMPTY (owner, 2026-12-01, the screen looked very empty): with no enrolments at all, how students get here instead of an empty list.
  // rule-policy: technical enrolments-empty The starting panel shows only while the workspace has no enrolments at all.
  const noEnrolments = !!rows && !total && !selected;
  const emptyImport = <AxcelerateRecordImport kind="students" label="Import from aXcelerate" onDone={() => void load()} />;
  const activeFilters = [course, cohort, agent].filter(Boolean).length;
  const setStatus = (id: string) => updateFilter("status", status.length === 1 && status[0] === id ? "" : id);
  // ENROLMENT-TABLE (owner, 2026-12-01: "remove Pending"): not-started enrolments stay in All.
  // rule-policy: technical enrolment-table The list sorts, pages and groups the enrolments the server sends; it decides no rule.
  const STATUS_TABS = TILES.filter((t) => t.id !== "problems" && t.id !== "tentative");
  const actionChips = [
    { id: "attention", label: "Needs attention", count: counts.problems ?? 0, on: attention, toggle: () => updateFilter("attention", attention ? "" : "1"), testid: undefined as string | undefined },
    ...TASK_FILTERS.map((f) => ({ id: f.id, label: f.label, count: tasks[f.kind]?.length ?? 0, on: task?.id === f.id, toggle: () => updateFilter("task", task?.id === f.id ? "" : f.id), testid: `filter-${f.id}` })),
  ];
  return (
    <div className="mx-auto max-w-[1440px] space-y-4 pb-12">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          {embedded ? null : <>
          <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Learning Management</p>
          <h1 className="mt-1 font-heading text-3xl font-bold text-foreground-950">Qualification / Enrolment</h1>
          </>}
          {/* // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value. */}
          <p className="mt-1 text-sm text-foreground-600">{rows ? `${total} enrolment${total === 1 ? "" : "s"}` : <LoadingState variant="inline" label="Loading enrolments" />} · every student's course, status, units and next step in one place.</p>
        </div>
      </header>

      <section className="space-y-3 rounded-xl border border-background-200 bg-background-50 p-3 shadow-sm">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Status">
          <button type="button" role="tab" aria-selected={!status.length} onClick={() => updateFilter("status", "")}
            className={`rounded-full px-3 py-1.5 text-sm font-semibold ${!status.length ? "bg-foreground-900 text-white" : "text-foreground-700 hover:bg-background-100"}`}>All <span className="tabular-nums opacity-70">{rows ? total : "–"}</span></button>
          {STATUS_TABS.map((t) => {
            const on = status.includes(t.id);
            return <button key={t.id} type="button" role="tab" aria-selected={on} aria-pressed={on} onClick={() => setStatus(t.id)}
              className={`rounded-full px-3 py-1.5 text-sm font-semibold ${on ? "bg-primary-600 text-white" : "text-foreground-700 hover:bg-background-100"}`}>
              {t.label} <span className="tabular-nums opacity-70">{rows ? counts[t.id] : "–"}</span></button>;
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[240px] flex-1">
            <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-foreground-400" aria-hidden="true" />
            <input type="search" aria-label="Search by student, course, USI, email, student number, CoE or VoE" placeholder="Search name, student number, USI, email, course or CoE"
              className={`${input} pl-9`} value={search} onChange={(e) => updateFilter("q", e.target.value)} />
          </div>
          <button type="button" className={`${btn} inline-flex items-center gap-1.5 ${showFilters || activeFilters ? "border-primary-400 bg-primary-50" : ""}`} aria-expanded={showFilters} onClick={() => setShowFilters((v) => !v)}>
            <i className="ri-filter-3-line" aria-hidden="true" /> Filters{activeFilters ? <span className="rounded-full bg-primary-600 px-1.5 text-xs text-white">{activeFilters}</span> : null}</button>
          <span className="mx-1 hidden h-6 w-px bg-background-300 sm:block" aria-hidden="true" />
          <div className="flex flex-wrap gap-1.5" aria-label="Action needed">
            {actionChips.map((c) => <button key={c.id} type="button" data-testid={c.testid} aria-pressed={c.on} onClick={c.toggle}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${c.on ? "border-red-400 bg-red-50 text-red-800" : "border-background-300 text-foreground-700 hover:bg-background-100"}`}>
              {c.label}<span className={`rounded-full px-1.5 tabular-nums ${c.count ? "bg-red-600 text-white" : "bg-background-200 text-foreground-600"}`}>{rows ? c.count : "–"}</span></button>)}
          </div>
        </div>
        {showFilters ? <div className="grid gap-2 border-t border-background-200 pt-3 md:grid-cols-[1fr_1fr_1fr_auto]">
          <SearchableSelect aria-label="Course" className={input} value={course} onChange={(e) => setCourse(e.target.value)}><option value="">All courses</option>
            {options((r) => [r.courseId, r.courseCode]).map(([id, n]) => <option key={id} value={id}>{n}</option>)}</SearchableSelect>
          <SearchableSelect aria-label="Home cohort" className={input} value={cohort} onChange={(e) => setCohort(e.target.value)}><option value="">All cohorts / intakes</option>
            {options((r) => [r.homeCohortId, r.homeCohort]).map(([id, n]) => <option key={id} value={id}>{n}</option>)}</SearchableSelect>
          <SearchableSelect aria-label="Agent" className={input} value={agent} onChange={(e) => setAgent(e.target.value)}><option value="">All agents</option>
            {options((r) => [r.agentId, r.agentName]).map(([id, n]) => <option key={id} value={id}>{n}</option>)}</SearchableSelect>
          <button type="button" className={btn} disabled={!activeFilters} onClick={() => { setCourse(""); setCohort(""); setAgent(""); }}>Clear</button>
        </div> : null}
      </section>

      {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      {/* ACTION-PANEL (owner, 2026-12-01: "Needs attention / PRISMS to report are not opening anything"): a chip opens the list of what is to do. */}
      {!selected && (attention || task) ? <section className="rounded-xl border border-red-200 bg-red-50/60 p-4" aria-label="To do">
        <div className="flex items-center justify-between gap-2"><h2 className="font-semibold text-red-900">{attention ? "Needs attention" : task?.label}</h2>
          <button type="button" className={btn} onClick={() => updateFilter(attention ? "attention" : "task", "")}>Close</button></div>
        <ul className="mt-2 divide-y divide-red-100">
          {attention ? shown.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span><b>{r.studentName ?? "Student"}</b> · {r.courseCode ?? ""} <span className="text-foreground-600">· {[r.problems ? `${r.problems} problem${r.problems === 1 ? "" : "s"}` : "", r.openTasks ? `${r.openTasks} open task${r.openTasks === 1 ? "" : "s"}` : "", r.outsidePending ? `${r.outsidePending} unit${r.outsidePending === 1 ? "" : "s"} from aXcelerate to decide` : ""].filter(Boolean).join(" · ")}</span></span>
            <button type="button" className={btn} onClick={() => openRow(r.id)}>Open</button></li>) : null}
          {task ? (openTasks ?? []).map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span><b>{item.studentName ?? "Student"}</b> · {taskLine(item)}</span>
            {taskTarget(item) ? <button type="button" className={btn} onClick={() => openRow(taskTarget(item))}>Open</button>
              : item.studentId ? <Link className={btn} to={`/admin/students/${item.studentId}`}>Open student</Link> : null}</li>) : null}
          {(attention ? !shown.length : !(openTasks ?? []).length) ? <li className="py-2 text-sm text-foreground-600">Nothing to do.</li> : null}
        </ul>
      </section> : null}
      {waiting.length ? <section className="rounded-xl border border-amber-200 bg-amber-50 p-4">
        <h2 className="font-semibold text-amber-900">{task?.id === "place" ? "Waiting for placement" : "Open tasks linked to applications"}</h2>
        <ul className="divide-y divide-amber-200">{waiting.map((item) => <li key={item.id} data-testid="waiting-placement-item" className="space-y-1 py-2 text-sm">
          {item.studentId ? <Link className="font-semibold text-primary-700 hover:underline" to={`/admin/students/${item.studentId}`}>{item.studentName ?? "Student"}</Link> : <span>{item.studentName ?? "Student"}</span>}
          {item.applicationId ? <> · <Link className="text-primary-700 hover:underline" to={`/admin/applications/${item.applicationId}`}>{item.applicationReference ?? "Application"}</Link></> : null}
          <p className="text-foreground-600">{item.detail ?? item.title}{item.dueOn ? ` · due ${fmt(item.dueOn)}` : ""}</p>
        </li>)}</ul>
      </section> : null}

      {noEnrolments ? <EnrolmentsEmptyState importButton={emptyImport} /> :
      (selected ? <div className="min-w-0">
          <button type="button" className={`${btn} mb-3`} onClick={() => {
            const next = new URLSearchParams(params);
            next.delete("enrolment");
            next.delete("tab");
            setParams(next, { replace: true });
          }}><i className="ri-arrow-left-line" aria-hidden="true" /> Back to the list</button>
          <EnrolmentDetail key={selected} id={selected} row={current} onChanged={load} />
        </div>
        : !rows ? <div className="rounded-xl border border-background-200 bg-background-50 p-3"><LoadingState variant="table" rows={8} columns={6} label="Loading the list" /></div>
        : <EnrolmentsTable rows={shown.map((r) => ({ ...r, toneClass: qualificationTone(r.status) }))} onOpen={openRow} />)}
    </div>
  );
}

/** compact: on the student page (STUDENTS-ONE-LIST), whose header already shows the student: the card leads with the course instead. */
// rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value.
// PORTAL-MY-QUALIFICATION (owner, 2026-12-04: "Qualification should be like admin with all tabs"): `student` shows this view to the student in
// the portal: read-only, loaded with portal_my_enrolment (their own enrolment, no internal notes), no actions, Details without staff fields.
// rule-policy: technical portal-my-qualification 2026-12-04 owner (PORTAL-MY-QUALIFICATION): the student's read-only enrolment view; no configurable value.
type StudentView = { unitStatus: Record<string, unknown>; missed: Missed | null };
export function EnrolmentDetail({ id, row, onChanged, compact = false, student = false, statusControl }: { id: string; row?: Row; onChanged: () => Promise<void>; compact?: boolean; student?: boolean;
  /** The student view's status as a drop-down in place of the status badge (CHANGE-STATUS-PORTAL). */ statusControl?: React.ReactNode }) {
  const [params, setParams] = useSearchParams();
  const tabKey = student ? "qtab" : "tab";
  const [studentView, setStudentView] = useState<StudentView | null>(null);
  const [q, setQ] = useState<QualificationDetail | null>(null);
  const [extra, setExtra] = useState<Extra | null>(null);
  const [cal, setCal] = useState<FullCalendar | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [changing, setChanging] = useState<string | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [editingDates, setEditingDates] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [closing, setClosing] = useState<QualificationTask | null>(null);
  const [returning, setReturning] = useState(false);
  // DEFERRAL-RETURN-ALERTS: this enrolment's alert (pause period over / early return asked), with Resume / Extend / Reject.
  const [pauseAlert, setPauseAlert] = useState<DeferralAlert | null>(null);
  const [alertOpen, setAlertOpen] = useState(false);
  const [returnOn, setReturnOn] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const copyStarted = useRef(false);
  const detailRequest = useRef(0);
  const load = useCallback(async () => {
    const request = ++detailRequest.current;
    try {
      if (student) {
        const { data, error: failure } = await supabase.rpc("portal_my_enrolment", { p_enrolment: id });
        if (request !== detailRequest.current) return;
        if (failure) { setError(failure.message); return; }
        const j = data as { q: QualificationDetail; extra: Extra; cal: FullCalendar; unitStatus: Record<string, unknown>; missed: Missed | null };
        setQ({ ...j.q, moves: [], reasons: [], documents: [], history: [], tasks: [], canChange: false, canUndo: false, canEditDates: false } as QualificationDetail);
        setExtra(j.extra); setCal(j.cal); setStudentView({ unitStatus: j.unitStatus ?? {}, missed: j.missed }); setError("");
        return;
      }
      const [record, placement, full] = await Promise.all([getQualification(id), supabase.rpc("enrolment_workspace_extra", { p_enrolment: id }),
        supabase.rpc("enrolment_full_calendar", { p_enrolment: id })]);
      if (request !== detailRequest.current) return;
      setCal(full.error ? null : full.data as FullCalendar);
      setQ(record);
      setExtra(placement.error ? null : placement.data as Extra);
      setError(placement.error?.message ?? "");
    } catch (failure) {
      if (request === detailRequest.current) setError(errorText(failure));
    }
  }, [id, student]);
  useEffect(() => {
    void load();
    return () => { detailRequest.current += 1; };
  }, [load]);
  useEffect(() => {
    if (!q || copyStarted.current || !q.documents.some((document) => document.copyState === "pending")) return;
    copyStarted.current = true;
    void copyPendingDocuments(q.documents).then((count) => { if (count) void load(); }, () => undefined);
  }, [q, load]);
  const hasOpenPause = Boolean(extra?.pauses?.some((x) => !x.actualReturn));
  useEffect(() => {
    let live = true;
    if (!hasOpenPause) { setPauseAlert(null); return; }
    listDeferralAlerts().then((rows) => { if (live) setPauseAlert(rows.find((a) => a.enrolmentId === id) ?? null); }, () => { if (live) setPauseAlert(null); });
    return () => { live = false; };
  }, [id, hasOpenPause, extra]);
  const refresh = async (message: string) => {
    setNotice(message);
    await Promise.all([load(), onChanged()]);
  };
  // QUALIFICATION-TABS (owner, 2026-12-01: "remove documents from the qualification, also task history and cohort"): Units, Details, Fees.
  const tabs: { id: Tab; label: string }[] = [
    { id: "units", label: "Units" }, { id: "details", label: "Details" }, { id: "fees", label: "Fees" },
  ];
  const tab = tabs.find((item) => item.id === params.get(tabKey))?.id ?? "units";
  const selectTab = (value: Tab) => {
    const next = new URLSearchParams(params);
    next.set(tabKey, value);
    setParams(next, { replace: true });
  };
  const studentName = q?.studentName ?? row?.studentName ?? "Student";
  const courseName = [q?.courseCode ?? row?.courseCode, q?.courseName ?? row?.courseName].filter(Boolean).join(" ");

  const paused = q?.status === "suspended" || q?.status === "deferred";
  const confirmMove = q?.canChange && q.status === "tentative" ? q.moves.find((m) => m.status === "active") : undefined;
  const primary = q && paused ? { label: "Start return", run: () => setReturning(true) }
    : confirmMove ? { label: ACTION_LABEL.active, run: () => setChanging("active") } : null;
  const moreActions: { label: string; run?: () => void; to?: string; disabled?: boolean; title?: string; danger?: boolean }[] = q ? [
    ...(q.canChange ? q.moves.filter((m) => m !== confirmMove).map((m) => ({ label: m.status === "active" && paused ? "Resume (without the return wizard)" : ACTION_LABEL[m.status] ?? m.label,
      run: () => setChanging(m.status), danger: m.status === "withdrawn" })) : []),
    ...(q.canUndo ? [{ label: "Undo last change", run: () => setUndoing(true) }] : []),
    ...(q.canEditDates ? [{ label: "Edit dates", run: () => setEditingDates(true) }] : []),
    { label: "Record CT / RPL", to: "/admin/lms/results" },
    { label: "Transfer course", disabled: true, title: "Not built yet" },
  ] : [];
  const unitsDone = extra?.units.filter((u) => u.status === "completed" || u.status === "recognised").length ?? row?.unitsDone ?? 0;
  const unitsTotal = extra?.units.length ?? row?.unitsTotal ?? 0;
  return (
    <section data-testid="qualification-detail" aria-label={`Enrolment of ${studentName}`} className="overflow-hidden rounded-xl border border-background-200 bg-background-50 shadow-sm">
      {/* ENROLMENT-VIEW (owner, 2026-12-01): a header card with the key facts, the one next step as the main button, the rest under More actions. */}
      <div className="border-b border-background-200 bg-gradient-to-r from-primary-50 to-background-50 p-4">
        <div className="flex flex-wrap items-start gap-3">
          {compact ? null : <span aria-hidden="true" className="flex h-12 w-12 flex-none items-center justify-center rounded-full bg-primary-600 font-heading text-lg font-bold text-white">{initials(studentName)}</span>}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-heading text-xl font-semibold text-foreground-950">{compact ? courseName || "Qualification" : studentName}</h2>
              {q && student && statusControl ? statusControl : q ? <span data-testid="qualification-status" className={`rounded-full border px-3 py-0.5 text-sm font-semibold ${qualificationTone(q.status)}`}>{q.label}</span> : null}
              {q?.type ? <span className="rounded bg-background-200 px-1.5 py-0.5 text-[11px] font-bold text-foreground-700">{q.type}</span> : null}
            </div>
            {compact ? null : <p className="truncate text-sm text-foreground-600">{courseName || "—"}{q?.studentNumber ? ` · ${q.studentNumber}` : ""}</p>}
          </div>
          {q && !student ? <div className="flex flex-wrap items-center gap-2" aria-label="Actions">
            {primary ? <button type="button" className={`${btn} border-primary-600 bg-primary-600 text-white hover:bg-primary-700`} onClick={primary.run}>{primary.label}</button> : null}
            <div className="relative">
              <button type="button" className={`${btn} inline-flex items-center gap-1`} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)}>More actions <i className="ri-arrow-down-s-line" aria-hidden="true" /></button>
              {menu ? <div role="menu" className="absolute left-0 z-30 mt-1 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-background-200 bg-white py-1 shadow-lg" onMouseLeave={() => setMenu(false)}>
                {moreActions.map((m) => m.to
                  ? <Link key={m.label} role="menuitem" to={m.to} className="block px-3 py-2 text-sm text-foreground-800 hover:bg-background-100">{m.label}</Link>
                  : <button key={m.label} type="button" role="menuitem" disabled={m.disabled} title={m.title} onClick={() => { setMenu(false); m.run?.(); }}
                    className={`block w-full px-3 py-2 text-left text-sm hover:bg-background-100 disabled:cursor-not-allowed disabled:opacity-50 ${m.danger ? "text-red-700" : "text-foreground-800"}`}>{m.label}</button>)}
              </div> : null}
            </div>
          </div> : null}
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
          {([
            ["Start", fmt(q?.startDate ?? row?.startDate)], ["Expected end", fmt(row?.expectedEnd ?? (q as { expectedEnd?: string | null } | null)?.expectedEnd ?? q?.endDate)],
            ["Cohort / intake", row?.homeCohort ?? q?.intakeName ?? "—"], ...(student ? [] : [["Agent", row?.agentName ?? "—"]]),
          ] as [string, string][]).map(([label, value]) => <div key={label}><dt className="text-xs text-foreground-500">{label}</dt><dd className="truncate font-semibold text-foreground-900">{value || "—"}</dd></div>)}
          <div><dt className="text-xs text-foreground-500">Units</dt><dd className="font-semibold text-foreground-900">{unitsDone} of {unitsTotal}
            <span className="mt-1 block h-1.5 rounded-full bg-background-200"><span className="block h-1.5 rounded-full bg-primary-500" style={{ width: `${unitsTotal ? Math.round((unitsDone / unitsTotal) * 100) : 0}%` }} /></span></dd></div>
        </dl>
      </div>
      <div className="space-y-4 p-4">
      {(() => {
        // The open pause (suspension or deferral) and the catch-up tag (phase 5).
        const open = extra?.pauses?.find((x) => !x.actualReturn);
        return <>
          {open ? <p className="rounded-lg border border-background-300 bg-background-100 p-2 text-sm text-foreground-800">{open.kind === "suspension" ? "Suspended" : "Deferred"} since <b>{fmt(open.start)}</b>
            {open.expectedReturn ? <> · expected back <b>{fmt(open.expectedReturn)}</b></> : null}{open.reason ? ` · ${open.reason}` : ""}. The student is off the registers while paused; units in progress show as Paused.</p> : null}
          {/* // rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): early return asked while deferred or suspended; no configurable value. */}
          {open && pauseAlert ? <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="enrolment-deferral-alert">
            <i className={pauseAlert.request ? "ri-user-received-line" : "ri-alarm-warning-line"} aria-hidden="true" />
            <span className="flex-1"><b>{alertLabel(pauseAlert)}</b>{pauseAlert.request ? <>: back on {fmt(pauseAlert.request.returnOn)}{pauseAlert.request.note ? ` (“${pauseAlert.request.note}”)` : ""}</> : <>: ended {fmt(pauseAlert.expectedReturn)}. Resume the student or extend it.</>}</span>
            <button type="button" className="rounded-lg border border-amber-400 bg-white px-3 py-1 text-sm font-semibold hover:bg-amber-100" onClick={() => setAlertOpen(true)}>Review</button>
          </div> : null}
          {extra?.outside?.some((o) => o.decision === "pending") ? <p className="rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-800">
            <b>{extra.outside.filter((o) => o.decision === "pending").length} unit{extra.outside.filter((o) => o.decision === "pending").length === 1 ? "" : "s"} from aXcelerate {extra.outside.filter((o) => o.decision === "pending").length === 1 ? "is" : "are"} not in this course.</b> Decide under Units: credit transfer, added to the course, or ignore.</p> : null}
          {extra?.onCatchUp ? <p className="rounded-lg border border-sky-200 bg-sky-50 p-2 text-sm text-sky-900">On catch-up: a unit missed during a pause is not competent yet. The tag clears by itself once it is.</p> : null}
        </>;
      })()}
      {error ? <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
      {notice ? <p role="status" className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{notice}</p> : null}
      <div className="flex flex-wrap gap-1 border-b border-background-300" role="tablist" aria-label="Enrolment tabs">
        {tabs.map((item) => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => selectTab(item.id)}
          className={`-mb-px border-b-2 px-3 py-1.5 text-sm font-semibold ${tab === item.id ? "border-primary-500 text-primary-800" : "border-transparent text-foreground-600 hover:bg-background-100"}`}>{item.label}</button>)}
      </div>
      {/* // rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value. */}
      {!q ? (error ? null : <LoadingState variant="panel" rows={4} label="Loading the enrolment" />) : tab === "units" ? <>{cal ? <EnrolmentCalendar enrolmentId={id} cal={cal} status={q.status} qualification={q} extra={extra} onStartReturn={() => setReturning(true)} onChanged={(msg) => void refresh(msg)} student={studentView ?? undefined} /> : null}{extra?.outside?.length ? <OutsideUnits units={extra.outside} courseUnits={extra.units} onChanged={(msg) => void refresh(msg)} /> : null}</>
        : tab === "details" && student ? <dl className="grid gap-3 text-sm sm:grid-cols-2" data-testid="my-qualification-details">
          {([
            ["Student number", q.studentNumber ?? "—"], ["Enrolment type", q.type], ["CoE number", q.coeNumber ?? "—"], ["VoE number", q.voeNumber ?? "—"],
            ["Start", fmt(q.startDate)], ["Expected end", fmt((q as { expectedEnd?: string | null }).expectedEnd ?? q.endDate)], ["Joined", fmt(q.enrolledOn)], ["Resumes", fmt(q.resumeDate)],
            ["Cancelled on", fmt(q.withdrawnOn)],
          ] as [string, string][]).map(([label, value]) => <div key={label}><dt className="text-xs text-foreground-500">{label}</dt><dd className="text-foreground-900">{value || "—"}</dd></div>)}
        </dl>
        : tab === "details" ? <div className="space-y-3">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            {([
              ["Student", <Link key="student" className="text-primary-700 hover:underline" to={`/admin/students/${q.studentId}`}>{studentName}</Link>],
              ["Student number", q.studentNumber ?? "—"], ["Email", row?.email ?? "—"], ["USI", row?.usi ?? "Not recorded"],
              ["Enrolment type", q.type], ["CoE number", q.coeNumber ?? "—"], ["VoE number", q.voeNumber ?? "—"],
              ["Start", fmt(q.startDate)], ["Expected end", fmt(row?.expectedEnd ?? q.endDate)], ["Joined", fmt(q.enrolledOn)], ["Resumes", fmt(q.resumeDate)],
              ["Cancelled on", fmt(q.withdrawnOn)], ["Actual completion", fmt(q.actualCompletionDate)], ["Award issued", fmt(q.awardIssuedDate)],
              ["Study reason", q.studyReason ?? "—"], ["Funding", q.fundingSource ?? "—"], ["Agent", row?.agentName ?? "—"],
              ["Application", q.applicationId ? <Link key="app" className="text-primary-700 hover:underline" to={`/admin/applications/${q.applicationId}`}>{q.applicationReference || "Open application"}</Link> : "—"],
              ["Status reason", q.reason ?? "—"], ["Internal note", q.note ?? "—"],
            ] as [string, React.ReactNode][]).map(([label, value]) => <div key={label}><dt className="text-xs text-foreground-500">{label}</dt><dd className="whitespace-pre-wrap text-foreground-900">{value}</dd></div>)}
          </dl>
          {q.canEditDates ? <button type="button" data-testid="qualification-edit-dates" className={btn} onClick={() => setEditingDates(true)}>Edit dates</button> : null}
        </div> : student ? <StudentFeesPanel mine /> : <StudentFeesPanel studentId={q.studentId} />}
      {changing && q ? <ChangeStatusDialog q={q} initial={changing} onClose={() => setChanging(null)} onDone={(msg) => { setChanging(null); void refresh(msg); }} /> : null}
      {undoing && q ? <UndoDialog q={q} onClose={() => setUndoing(false)} onDone={() => { setUndoing(false); void refresh("Last change undone."); }} /> : null}
      {editingDates && q ? <DatesDialog q={q} onClose={() => setEditingDates(false)} onDone={() => { setEditingDates(false); void refresh("Dates saved."); }} /> : null}
      {uploading ? <UploadDialog id={id} onClose={() => setUploading(false)} onDone={() => { setUploading(false); void refresh("Document added."); }} /> : null}
      {/* // rule-policy: technical return-rejoin-first 2026-12-04 owner (RETURN-REJOIN-FIRST): the CoE week cap (lms.coe_weekly_study_hours) shown for the catch-up plan; checked again by the database. */}
      {returning && q ? <ReturnWizard enrolmentId={id} studentName={studentName} studentId={q.studentId} coe={q.type === "CoE"} pauseStart={extra?.pauses?.find((x) => !x.actualReturn)?.start ?? null} expectedReturn={returnOn ?? extra?.pauses?.find((x) => !x.actualReturn)?.expectedReturn ?? null}
        onClose={() => { setReturning(false); setReturnOn(null); }} onDone={(msg) => { setReturning(false); setReturnOn(null); void refresh(msg); }} /> : null}
      {alertOpen && pauseAlert ? <DeferralAlertDialog alert={pauseAlert} onClose={() => setAlertOpen(false)}
        onResume={(on) => { setAlertOpen(false); setReturnOn(on); setReturning(true); }} onDone={(msg) => { setAlertOpen(false); void refresh(msg); }} /> : null}
      {closing ? <CloseTaskDialog task={closing} onClose={() => setClosing(null)} onDone={() => { setClosing(null); void refresh("Task marked done."); }} /> : null}
      </div>
    </section>
  );
}


/** Return wizard (phase 5): 1 return date, 2 gap check, 3 a catch-up plan per missed unit, 4 the rejoin unit in the home cohort. One server call at the end. */
interface ReturnOption { batchId: string; cohort: string; cohortType: string | null; start: string; end: string; seatsLeft: number | null; clashes: number }
interface ReturnUnit { unitId: string; code: string; name: string; status: string; cohort: string | null; sessions: number; missed: number; hours?: number; missedHours?: number; unitHours?: number | null; gap: "full" | "part" | "none"; options: ReturnOption[] }
interface ReturnPlan {
  pause: { kind: string; start: string; expectedReturn: string | null; reason: string | null } | null; homeCohort: string | null;
  catchUpCohort: { groupId: string; batchId: string; name: string } | null; units: ReturnUnit[];
  nextUnit: { batchId: string; code: string; start: string } | null; rejoinOptions: { batchId: string; code: string; name: string; start: string; end: string }[]; expectedEnd: string | null;
}
export function ReturnWizard({ enrolmentId, studentName, studentId, coe, expectedReturn, pauseStart, onClose, onDone }: { enrolmentId: string; studentName: string; studentId: string; coe: boolean; expectedReturn: string | null;
  /** REJOIN-NEXT-UNITS: the day the deferral / suspension began; the return date can't be before it. */ pauseStart?: string | null; onClose: () => void; onDone: (msg: string) => void }) {
  const today = new Date().toISOString().slice(0, 10);
  const [step, setStep] = useState(1);
  const [date, setDate] = useState(expectedReturn && expectedReturn > today ? expectedReturn : today);
  const [plan, setPlan] = useState<ReturnPlan | null>(null);
  const [rejoin, setRejoin] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // only the units with missed hours: each stays in Regular or goes into the one catch-up batch
  const missed = (plan?.units ?? []).filter((u) => u.gap !== "none" && Number(u.missedHours ?? 0) > 0);
  const check = async () => {
    setBusy(true); setError("");
    const { data, error: e } = await supabase.rpc("enrolment_return_plan", { p_enrolment: enrolmentId, p_return: date });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const p = data as ReturnPlan;
    // REJOIN-NEXT-UNITS (owner, 2026-12-04: "we can't allow anyone to join a unit in the middle, so only pick the next unit and show only 3 unit
    // start dates to join"): only units that start on or after the return date, the next three by start date.
    // rule-policy: technical rejoin-next-units 2026-12-04 owner (REJOIN-NEXT-UNITS): rejoin only at a unit start on or after the return date, the next three shown; the return date not before the pause started; no configurable value.
    const next3 = p.rejoinOptions.filter((o) => o.start >= date).sort((a, b) => a.start.localeCompare(b.start)).slice(0, 3);
    setPlan({ ...p, rejoinOptions: next3 });
    setRejoin(next3.some((o) => o.batchId === p.nextUnit?.batchId) ? p.nextUnit!.batchId : next3[0]?.batchId ?? "");
    setStep(2);
  };
  // CLASS-DELIVERY (owner, 2026-12-02): a deferred student's missed hours go into one catch-up batch.
  // CATCH-UP-DAYS (owner, 2026-12-04: "give admin free hand for each unit where and when to schedule hrs, no AI help"): the Admin books each
  // catch-up class on the month calendar (CatchUpDaysPlanner): day, times, room and trainer; no hour rules and nothing picked for them.
  // rule-policy: technical catch-up-days 2026-12-04 owner (CATCH-UP-DAYS): catch-up classes booked one by one by the Admin; no configurable value.
  const [cuDays, setCuDays] = useState<CatchUpDay[]>([]);
  // COE-WEEK-EXCEPTION (owner, 2026-12-04): weeks over the CoE hours allowed as one of the student's 2 exceptions, recorded with the classes
  const [cuExceptions, setCuExceptions] = useState<WeekException[]>([]);
  const [cuOver, setCuOver] = useState<string[]>([]);
  const toCatchUp = missed;
  const catchUpHours = toCatchUp.reduce((t, u) => t + Number(u.missedHours ?? 0), 0);
  const unbooked = toCatchUp.filter((u) => !cuDays.some((d) => d.unitId === u.unitId));
  const problems = !toCatchUp.length ? [] : !plan?.catchUpCohort ? ["The student has no intake to make the catch-up batch in: place the student in an intake first (every missed hour goes into a catch-up batch)."]
    : !cuDays.length ? ["Book at least one catch-up class: pick a unit, then click a day."]
    : cuOver.length ? [`${cuOver.length} week${cuOver.length === 1 ? " is" : "s are"} over the CoE weekly hours: allow an exception or move classes.`] : [];
  const complete = async () => {
    setBusy(true); setError("");
    // every missed unit stays where it is at the return; the ones kept for catch-up then go together into one catch-up batch
    const items = missed.map((u) => ({ unitId: u.unitId, action: "none", missed: u.missed, full: u.gap === "full" }));
    const { data, error: e } = await supabase.rpc("enrolment_return_complete", { p_enrolment: enrolmentId, p_return: date, p_plan: items, p_rejoin: rejoin || null, p_note: note || null });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as { catchUpJoined: number; arrangeLater: number; rejoinPlaces: number; expectedEnd: string | null };
    let extra = "";
    if (toCatchUp.length && plan?.catchUpCohort && cuDays.length) {
      setBusy(true);
      // rule-policy: technical catch-up-days 2026-12-04 owner (CATCH-UP-DAYS): the Admin's classes sent as booked; the database checks clashes. No configurable value.
      const c = await supabase.rpc("catch_up_days_create", { p_group: plan.catchUpCohort.groupId, p_enrolment: enrolmentId, p_days: cuDays, p_exceptions: cuExceptions });
      setBusy(false);
      if (c.error) { onDone(`${studentName} returns on ${fmt(date)}, but the catch-up batch was not made: ${c.error.message} Make it from the Full calendar (Missed while deferred).`); return; }
      const k = c.data as { name: string; start: string; end: string; classes: number; hours: number };
      extra = ` ${k.name}: ${k.classes} classes, ${hrs(k.hours)}, ${fmt(k.start)} – ${fmt(k.end)}.`;
    }
    onDone(`${studentName} returns on ${fmt(date)}. ${r.rejoinPlaces} home cohort place${r.rejoinPlaces === 1 ? "" : "s"}${r.expectedEnd ? `; expected completion ${fmt(r.expectedEnd)}` : ""}.${extra}`);
  };
  // RETURN-REJOIN-FIRST (owner, 2026-12-04): Rejoin comes before the catch-up plan, so the catch-up is planned around the student's own classes
  const STEPS = ["Return date", "Gap check", "Rejoin", "Catch-up plan"];
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-3" onClick={onClose}>
      <section role="dialog" aria-modal="true" aria-label="Return wizard" className="flex max-h-full w-full max-w-5xl flex-col rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-start justify-between gap-3 border-b border-background-200 p-4">
          <div><h2 className="font-heading text-lg font-bold text-foreground-950">Return: {studentName}</h2>
            <ol className="mt-1 flex flex-wrap gap-2 text-xs">{STEPS.map((label, i) => <li key={label} className={`rounded-full px-2 py-0.5 ${step === i + 1 ? "bg-primary-500 text-white" : step > i + 1 ? "bg-green-100 text-green-800" : "bg-background-100 text-foreground-600"}`}>{i + 1}. {label}</li>)}</ol></div>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-lg p-1.5 text-foreground-600 hover:bg-background-100"><i className="ri-close-line text-lg" aria-hidden="true" /></button>
        </header>
        <div className="space-y-3 overflow-y-auto p-4 text-sm">
          {error ? <p role="alert" className="rounded-md bg-red-50 p-2 text-red-700">{error}</p> : null}
          {step === 1 ? <>
            {/* // rule-policy: technical rejoin-next-units 2026-12-04 owner (REJOIN-NEXT-UNITS): rejoin only at a unit start on or after the return date, the next three shown; the return date not before the pause started; no configurable value. */}
            <label className="block font-medium text-foreground-700">Actual return date<input type="date" className={`${input} mt-1 max-w-xs`} value={date} min={pauseStart ?? undefined} onChange={(e) => setDate(e.target.value)} /></label>
            {pauseStart && date && date < pauseStart ? <p role="alert" className="rounded-md bg-red-50 p-2 text-xs text-red-700">The return date can&rsquo;t be before the {fmt(pauseStart)} the pause started.</p> : null}
            <p className="text-xs text-foreground-600">From this date the student is back In progress and appears on registers again.</p>
          </> : null}
          {step === 2 && plan ? <>
            {plan.pause ? <p>{plan.pause.kind === "suspension" ? "Suspended" : "Deferred"} {fmt(plan.pause.start)} – {fmt(date)}{plan.pause.reason ? ` · ${plan.pause.reason}` : ""}. Home cohort: <b>{plan.homeCohort ?? "none"}</b>.</p> : null}
            {missed.length ? <ul className="divide-y divide-background-200 rounded-lg border border-background-200">{missed.map((u) => <li key={u.unitId} className="flex flex-wrap justify-between gap-2 p-2">
              <span><b>{u.code}</b> <span className="text-foreground-600">{u.name}</span>{u.cohort ? <span className="text-xs text-foreground-500"> · {u.cohort}</span> : null}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${u.gap === "full" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800"}`}>{u.gap === "full" ? `Missed fully: ${u.missed} classes, ${hrs(u.missedHours)}` : `Missed ${u.missed} of ${u.sessions} classes · ${hrs(u.missedHours)} of ${hrs(u.hours)}`}</span>
            </li>)}</ul> : <p className="rounded-lg bg-green-50 p-2 text-green-800">No classes were missed during the pause.</p>}
            <p>Next unit of the home cohort: {plan.nextUnit ? <b>{plan.nextUnit.code} from {fmt(plan.nextUnit.start)}</b> : "none planned after this date"}.</p>
          </> : null}
          {step === 4 && plan ? <>
            {!missed.length ? <p className="rounded-lg bg-green-50 p-2 text-green-800">No hours were missed: nothing to catch up.</p> : <>
              {toCatchUp.length && plan.catchUpCohort ? <div className="space-y-2 rounded-lg border border-background-200 p-3">
                <p className="font-semibold">One catch-up batch · missed {hrs(catchUpHours)} in {toCatchUp.length} unit{toCatchUp.length === 1 ? "" : "s"}</p>
                {/* // rule-policy: technical catch-up-days 2026-12-04 owner (CATCH-UP-DAYS): catch-up classes booked one by one by the Admin; no configurable value. */}
                <CatchUpDaysPlanner enrolmentId={enrolmentId} studentId={studentId} coe={coe} minStart={date} days={cuDays} onChange={setCuDays} disabled={busy}
                  exceptions={cuExceptions} onExceptions={setCuExceptions} onOverCap={setCuOver}
                  units={toCatchUp.map((u) => ({ unitId: u.unitId, code: u.code, name: u.name, missedHours: Number(u.missedHours ?? 0) }))} />
                {cuDays.length && unbooked.length ? <p className="text-xs text-foreground-600">No catch-up classes booked yet for {unbooked.map((u) => u.code).join(", ")}.</p> : null}
              </div> : toCatchUp.length ? null : <p className="rounded-lg bg-background-100 p-2 text-sm">Every missed unit stays in Regular: no catch-up batch is made.</p>}
            </>}
            {problems.length ? <ul className="list-disc rounded-lg bg-amber-50 p-2 pl-6 text-amber-900">{problems.map((x) => <li key={x}>{x}</li>)}</ul> : null}
          </> : null}
          {step === 3 && plan ? <>
            <label className="block font-medium text-foreground-700">Rejoin the home cohort at<select className={`${input} mt-1`} value={rejoin} onChange={(e) => setRejoin(e.target.value)}>
              {/* // rule-policy: technical rejoin-next-units 2026-12-04 owner (REJOIN-NEXT-UNITS): rejoin only at a unit start on or after the return date, the next three shown; the return date not before the pause started; no configurable value. */}
              {plan.rejoinOptions.length ? null : <option value="">No unit starts on or after the return date</option>}
              {plan.rejoinOptions.map((o) => <option key={o.batchId} value={o.batchId}>{o.code} · {fmt(o.start)} – {fmt(o.end)}{o.batchId === plan.nextUnit?.batchId ? " (next unit)" : ""}</option>)}</select></label>
            <p className="text-xs text-foreground-600">Only a unit&rsquo;s start can be joined (never the middle of a unit): the next {plan.rejoinOptions.length || 3} unit start{plan.rejoinOptions.length === 1 ? "" : "s"} on or after {fmt(date)}.</p>
            <label className="block font-medium text-foreground-700">Note (optional)<input className={`${input} mt-1`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Returned after…" /></label>
            <p className="text-xs text-foreground-600">The student is tagged On catch-up until every planned unit is competent; expected completion moves later if a catch-up place ends after it (now {fmt(plan.expectedEnd)}).</p>
          </> : null}
        </div>
        <footer className="flex justify-between gap-2 border-t border-background-200 p-4">
          <button type="button" className={btn} disabled={busy || step === 1} onClick={() => setStep((n) => n - 1)}>Back</button>
          {step === 1 ? <button type="button" className={`${btn} bg-primary-600 text-white hover:bg-primary-700`} disabled={busy || !date || Boolean(pauseStart && date < pauseStart)} onClick={() => void check()}>{busy ? "Checking…" : "Check gaps"}</button>
            : step < 4 ? <button type="button" className={`${btn} bg-primary-600 text-white hover:bg-primary-700`} onClick={() => setStep((n) => n + 1)}>Next</button>
            : <button type="button" className={`${btn} bg-primary-600 text-white hover:bg-primary-700`} disabled={busy || problems.length > 0} onClick={() => void complete()}>{busy ? "Saving…" : "Complete return"}</button>}
        </footer>
      </section>
    </div>
  );
}

/** OUTSIDE-UNITS (owner, 2026-12-01): units aXcelerate sent that are not in the course; each needs a decision (credit transfer to a unit of
 * the course, added to the course, or ignored). Pending ones show under Needs attention. */
function OutsideUnits({ units, courseUnits, onChanged }: { units: OutsideUnit[]; courseUnits: Extra["units"]; onChanged: (msg: string) => void }) {
  const [open, setOpen] = useState<{ id: string; mode: "credit_transfer" | "ignored" } | null>(null);
  const [f, setF] = useState({ unit: "", start: "", end: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const LABEL: Record<OutsideUnit["decision"], string> = { pending: "Needs a decision", credit_transfer: "Credit transfer", added_to_course: "Added to the course", ignored: "Ignored" };
  const TONE: Record<OutsideUnit["decision"], string> = { pending: "bg-red-100 text-red-800", credit_transfer: "bg-purple-100 text-purple-800", added_to_course: "bg-green-100 text-green-800", ignored: "bg-background-200 text-foreground-600" };
  const open_ = courseUnits.filter((u) => u.status !== "completed" && u.status !== "recognised");
  const decide = async (o: OutsideUnit, decision: OutsideUnit["decision"], extra: Record<string, unknown> = {}) => {
    setBusy(true); setError("");
    const { error: e } = await supabase.rpc("outside_unit_decide", { p_id: o.id, p_decision: decision, p_course_unit: null, p_note: null, p_start: null, p_end: null, ...extra });
    setBusy(false);
    if (e) { setError(e.message); return; }
    setOpen(null);
    onChanged(decision === "credit_transfer" ? `${o.code}: credit transfer recorded.` : decision === "added_to_course" ? `${o.code} marked as added to the course.` : decision === "ignored" ? `${o.code} ignored.` : `${o.code} needs a decision again.`);
  };
  return <section className="mt-4 rounded-lg border border-background-200" aria-label="Units outside the course">
    <h3 className="border-b border-background-200 bg-background-100 px-3 py-2 text-sm font-semibold text-foreground-900">Units outside the course <span className="font-normal text-foreground-500">(from aXcelerate)</span></h3>
    {error ? <p role="alert" className="m-2 rounded bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
    <ul className="divide-y divide-background-200">{units.map((o) => <li key={o.id} className="space-y-2 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1"><b>{o.code}</b> <span className="text-foreground-600">{o.name ?? ""}</span>
          <span className="block text-xs text-foreground-500">aXcelerate{o.outcome ? ` outcome ${o.outcome}` : ""}{o.start || o.end ? ` · ${fmt(o.start)} – ${fmt(o.end)}` : ""}{o.courseUnit ? ` · ${o.decision === "credit_transfer" ? "credit for" : "as"} ${o.courseUnit}` : ""}{o.note ? ` · ${o.note}` : ""}</span></span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[o.decision]}`}>{LABEL[o.decision]}</span>
        {o.decision !== "credit_transfer" ? <span className="flex flex-wrap gap-1">
          {<button type="button" className={btn} disabled={busy} onClick={() => { setOpen({ id: o.id, mode: "credit_transfer" }); setF({ unit: open_[0]?.unitId ?? "", start: o.start ?? "", end: o.end ?? "", note: "" }); }}>Credit transfer…</button>}
          {o.decision !== "added_to_course" ? (o.inCourseNow ? <button type="button" className={btn} disabled={busy} onClick={() => void decide(o, "added_to_course")}>Added to the course</button>
            : <Link className={btn} to="/admin/lms/units" title="Add the unit to the course first; then mark it here">Add to the course…</Link>) : null}
          {o.decision !== "ignored" ? <button type="button" className={btn} disabled={busy} onClick={() => { setOpen({ id: o.id, mode: "ignored" }); setF({ unit: "", start: "", end: "", note: "" }); }}>Ignore…</button> : null}
          {o.decision !== "pending" ? <button type="button" className={btn} disabled={busy} onClick={() => void decide(o, "pending")}>Undo</button> : null}
        </span> : null}
      </div>
      {open?.id === o.id ? <div className="grid gap-2 rounded-md border border-primary-200 bg-primary-50 p-2 sm:grid-cols-4">
        {open.mode === "credit_transfer" ? <>
          <label className="text-xs sm:col-span-2">Credit for the course unit<select className={input} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>
            <option value="">Choose a unit</option>{open_.map((u) => <option key={u.unitId} value={u.unitId}>{u.code} · {u.name}</option>)}</select></label>
          <label className="text-xs">Activity start<input type="date" className={input} value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></label>
          <label className="text-xs">Activity end<input type="date" className={input} min={f.start} value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></label>
          <label className="text-xs sm:col-span-4">Note (optional)<input className={input} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="Evidence or reason" /></label>
          <p className="text-[11px] text-foreground-600 sm:col-span-3">Records AVETMISS outcome 60 (credit transfer) on the chosen unit. Blank dates use aXcelerate's dates for this unit, else today.</p>
        </> : <label className="text-xs sm:col-span-3">Why is it ignored?<input className={input} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="e.g. not part of this qualification" /></label>}
        <span className="flex items-end gap-1"><button type="button" className={btn} onClick={() => setOpen(null)}>Cancel</button>
          <button type="button" className={`${btn} border-primary-600 bg-primary-600 text-white hover:bg-primary-700`} disabled={busy || (open.mode === "credit_transfer" ? !f.unit : !f.note.trim())}
            onClick={() => void decide(o, open.mode, open.mode === "credit_transfer" ? { p_course_unit: f.unit, p_note: f.note || null, p_start: f.start || null, p_end: f.end || null } : { p_note: f.note })}>Save</button></span>
      </div> : null}
    </li>)}</ul>
  </section>;
}

const fmtD = (d: string | null | undefined) => (d ? formatQualificationDate(d) : "—");


/** The student's full calendar: every unit in master calendar order; finished units; for the rest, where and when, the master calendar's next
 * run, and Move to catch-up (the unit into the intake's Catch-up batch on its own dates and weekly class; ENROLMENT-CALENDAR, owner 2026-12-01). */
/**
 * CATCH-UP-GUIDED (owner, 2026-12-01: "display all units whose hours are missed; no open-ended boxes; no chance for an admin mistake"):
 * nothing is typed. The database works out the hours to make up, and every weekly class (day and time) with its dates for exactly those
 * hours, the student's clashes and the trainers and rooms free on every one of those dates (catch_up_slots); the admin picks one of them.
 */
type Slot = { weekday: number; from: string; to: string; start: string; end: string; classes: number; hours: number; studentClashes: number;
  trainers: { id: string; name: string }[]; rooms: { id: string; name: string }[] };
type Slots = { need: { code: string; hours: number; missed: boolean; missedHours: number; missedClasses: number; unitHours: number | null; earliest: string };
  from: string; existing: { unitBatchId: string; start: string; end: string; classesLeft: number; hoursLeft: number } | null; slots: Slot[] };
type SlotChoice = { join: boolean; slot: Slot | null; trainerId: string; roomId: string; existingId: string };
const DAY = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const slotKey = (x: Slot) => `${x.weekday}-${x.from}-${x.to}`;
const slotReady = (c: SlotChoice | undefined) => !!c && (c.join ? !!c.existingId : !!c.slot && !!c.trainerId && !!c.roomId);
function SlotPicker({ groupId, enrolmentId, unitId, start, hours, value, onChange, allowJoin = true }: {
  groupId: string; enrolmentId: string; unitId: string; start?: string | null; hours?: number | null; value: SlotChoice | undefined; onChange: (c: SlotChoice) => void; allowJoin?: boolean;
}) {
  const [data, setData] = useState<Slots | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setData(null); setError("");
    supabase.rpc("catch_up_slots", { p_group: groupId, p_enrolment: enrolmentId, p_unit: unitId, p_start: start || null, p_hours: hours || null }).then(({ data: d, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); return; }
      setData(d as Slots);
    });
    return () => { live = false; };
  }, [groupId, enrolmentId, unitId, start, hours]);
  if (error) return <p role="alert" className="rounded-md bg-red-50 p-2 text-sm text-red-700">{error}</p>;
  if (!data) return <p className="text-sm text-foreground-500">Working out the classes that make up the hours…</p>;
  const v: SlotChoice = value ?? { join: false, slot: null, trainerId: "", roomId: "", existingId: "" };
  const free = data.slots.filter((x) => !x.studentClashes);
  const busy = data.slots.filter((x) => x.studentClashes);
  const chosen = v.slot ? data.slots.find((x) => slotKey(x) === slotKey(v.slot!)) ?? null : null;
  return <div className="space-y-3 text-sm" data-testid="catch-up-slots">
    <p className="rounded-md bg-background-100 p-2"><b>{data.need.code}</b>: <b>{hrs(hours || data.need.hours)}</b> to make up
      {data.need.missed ? ` (missed ${data.need.missedClasses} classes)` : " (the unit's hours)"}{data.need.unitHours ? ` · the unit is ${hrs(data.need.unitHours)}` : ""} · from <b>{fmtD(data.from)}</b>.</p>
    {allowJoin && data.existing ? <label className="flex items-start gap-2 rounded-md border border-sky-300 bg-sky-50 p-2">
      <input type="radio" className="mt-1" checked={v.join} onChange={() => onChange({ join: true, slot: null, trainerId: "", roomId: "", existingId: data.existing!.unitBatchId })} />
      <span>Join the existing catch-up class for {data.need.code}: {fmtD(data.existing.start)} – {fmtD(data.existing.end)} · {data.existing.classesLeft} classes, {hrs(data.existing.hoursLeft)} left from {fmtD(data.from)}
        {Number(data.existing.hoursLeft) < Number(hours || data.need.hours) ? <b className="text-red-700"> (less than the hours needed)</b> : null}. The catch-up batch already runs this unit, so new dates can't be added.</span>
    </label> : null}
    {!(allowJoin && data.existing) ? <fieldset>
      <legend className="mb-1 font-medium">Choose the weekly class (each makes up exactly the hours)</legend>
      {!free.length ? <p className="text-red-700">Every weekly class clashes with the student's other classes from {fmtD(data.from)}.</p> : null}
      <div className="max-h-64 space-y-1 overflow-y-auto rounded-md border border-background-200 p-1">
        {free.map((x) => <label key={slotKey(x)} className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 ${chosen && slotKey(chosen) === slotKey(x) ? "bg-primary-50 ring-1 ring-primary-400" : "hover:bg-background-100"}`}>
          <input type="radio" name={`slot-${unitId}`} checked={!!chosen && slotKey(chosen) === slotKey(x)} onChange={() => onChange({ join: false, slot: x, trainerId: "", roomId: "", existingId: "" })} />
          <span className="flex-1"><b>{DAY[x.weekday]} {x.from}–{x.to}</b> · {fmtD(x.start)} – {fmtD(x.end)} · {x.classes} classes · {hrs(x.hours)}</span>
          <span className="text-xs text-foreground-500">{x.trainers.length} trainers · {x.rooms.length} rooms free</span>
        </label>)}
        {busy.map((x) => <div key={slotKey(x)} className="flex items-center gap-2 px-2 py-1.5 text-foreground-400" title="The student already has classes at this time">
          <input type="radio" disabled /><span className="flex-1 line-through">{DAY[x.weekday]} {x.from}–{x.to}</span><span className="text-xs">clashes with {x.studentClashes} of the student's classes</span>
        </div>)}
      </div>
    </fieldset> : null}
    {chosen ? <div className="grid gap-2 sm:grid-cols-2">
      <label className="font-medium">Trainer (free on all {chosen.classes} dates)<select className={`${input} mt-1 w-full`} value={v.trainerId} onChange={(e) => onChange({ ...v, trainerId: e.target.value })}>
        <option value="">Choose…</option>{chosen.trainers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        {!chosen.trainers.length ? <span className="text-xs text-red-700">No trainer is free at this time: choose another weekly class.</span> : null}</label>
      <label className="font-medium">Room (free on all {chosen.classes} dates)<select className={`${input} mt-1 w-full`} value={v.roomId} onChange={(e) => onChange({ ...v, roomId: e.target.value })}>
        <option value="">Choose…</option>{chosen.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
        {!chosen.rooms.length ? <span className="text-xs text-red-700">No room is free at this time: choose another weekly class.</span> : null}</label>
    </div> : null}
  </div>;
}

/** CATCH-UP-ON-THE-FLY (owner, 2026-12-02: "create a catch-up batch on the fly and assign the student in a small popup; several units in it, so it
 *  serves deferred students or off-hours classes too"): the chosen remaining units, back to back on one weekly class at any free time, in a new
 *  catch-up batch of the intake (catch_up_consolidate). The batch is Active while the student is in it and Finished once its last class is over. */
// rule-policy: technical catch-up-week 2026-12-02 owner (CATCH-UP-WEEK): single or multiple unit catch-up dialog; no configurable value.
function NewCatchUpDialog({ enrolmentId, groupId, units, initial, single = false, onClose, onDone }: {
  enrolmentId: string; groupId: string; units: { unitId: string; code: string; name: string }[]; initial?: string[]; single?: boolean; onClose: () => void; onDone: (msg: string) => void;
}) {
  const [picked, setPicked] = useState<string[]>(initial ?? units.slice(0, 1).map((u) => u.unitId));
  const [hours, setHours] = useState<Record<string, number>>({});
  const [earliest, setEarliest] = useState("");
  // CATCH-UP-WEEK (owner, 2026-12-02: "a Monday to Friday view to pick the hours; all variables open"): a whole week of classes, Monday to
  // Friday to start with; each day its times, kind, room and trainer (only free ones offered); remove a day with ✕, add one with + Add a class.
  // rule-policy: technical catch-up-week 2026-12-02 owner (CATCH-UP-WEEK): a starting week offered; every value is changed by the admin. No configurable value.
  const [week, setWeek] = useState<WeekRow[]>(() => [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: "09:00", end: "13:00", type: "theory" as const, roomId: "", trainerId: "" })));
  const tomorrow = (() => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); })();
  const [start, setStart] = useState(tomorrow);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    // rule-policy: technical catch-up-on-the-fly 2026-12-02 owner (CATCH-UP-ON-THE-FLY): each unit's hours and the earliest start; no configurable value.
    for (const u of units) if (hours[u.unitId] === undefined) void supabase.rpc("catch_up_need", { p_enrolment: enrolmentId, p_unit: u.unitId })
      .then(({ data }) => { if (!live || !data) return; const d = data as { hours?: number; earliest?: string };
        // rule-policy: technical catch-up-week 2026-12-02 owner (CATCH-UP-WEEK): the earliest start the server gives; no configurable value.
        setHours((m) => ({ ...m, [u.unitId]: Number(d.hours ?? 0) })); if (d.earliest) setEarliest((x) => (x && x > d.earliest! ? x : d.earliest!)); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- each unit's hours once
  }, [enrolmentId, units]);
  useEffect(() => { if (earliest && start < earliest) setStart(earliest); }, [earliest, start]);
  const chosen = units.filter((u) => picked.includes(u.unitId));
  // rule-policy: technical catch-up-week 2026-12-02 owner (CATCH-UP-WEEK): the chosen units' hours and the week's hours, shown only; no configurable value.
  const total = chosen.reduce((n, u) => n + (hours[u.unitId] ?? 0), 0);
  const perWeek = weekHours(week);
  // rule-policy: technical catch-up-week 2026-12-02 owner (CATCH-UP-WEEK): weeks needed, shown only; no configurable value.
  const weeks = perWeek > 0 ? Math.ceil(total / perWeek) : 0;
  // rule-policy: technical catch-up-week 2026-12-02 owner (CATCH-UP-WEEK): the availability window and the week sent; the database checks it. No configurable value.
  const until = (() => { const d = new Date(`${start}T00:00:00`); d.setDate(d.getDate() + Math.max(weeks, 1) * 7 + 42); return d.toISOString().slice(0, 10); })();
  const av = useWeekAvailability(week, start, until);
  const problems = weekProblems(week, av);
  const ready = chosen.length > 0 && week.length > 0 && problems.length === 0 && !!start;
  const make = async () => {
    if (!ready) return;
    setBusy(true); setError("");
    // rule-policy: technical catch-up-week 2026-12-02 owner (CATCH-UP-WEEK): the availability window and the week sent; the database checks it. No configurable value.
    const { data, error: e } = await supabase.rpc("catch_up_week_create", { p_group: groupId, p_enrolment: enrolmentId, p_units: chosen.map((u) => u.unitId), p_start: start,
      p_week: week.map((w) => ({ weekday: w.weekday, start: w.start, end: w.end, type: w.type, roomId: w.roomId, trainerId: w.trainerId })) });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as { name: string; start: string; end: string; classes: number; hours: number };
    onDone(`${r.name}: ${chosen.length} unit(s), ${r.classes} classes, ${hrs(r.hours)}, ${fmtD(r.start)} – ${fmtD(r.end)}.`);
  };
  return <Modal open keepOpen title={single ? `Single unit catch-up batch · ${chosen[0]?.code ?? ""}` : "Multiple unit catch-up batch"} width="max-w-5xl" onClose={onClose}
    footer={<><button type="button" className={btn} onClick={onClose}>Cancel</button>
      <button type="button" className={`${btn} border-primary-600 bg-primary-600 text-white hover:bg-primary-700`} disabled={busy || !ready} onClick={() => void make()}>{busy ? "Making…" : "Make it and assign"}</button></>}>
    <div className="space-y-3 text-sm">
      {/* // rule-policy: technical catch-up-week 2026-12-02 owner (CATCH-UP-WEEK): hours and wording shown only; the database checks the batch. No configurable value. */}
      {single ? <p className="rounded-md bg-background-100 px-3 py-2"><b>{chosen[0]?.code}</b> {chosen[0]?.name} · {hours[chosen[0]?.unitId ?? ""] === undefined ? "…" : hrs(hours[chosen[0]!.unitId])}</p>
        : <fieldset><legend className="mb-1 font-semibold text-foreground-900">Units in this batch, in this order</legend>
          <div className="grid gap-1 sm:grid-cols-2">{units.map((u) => <label key={u.unitId} className={`flex cursor-pointer items-start gap-2 rounded-md border px-2 py-1.5 text-xs ${picked.includes(u.unitId) ? "border-primary-400 bg-primary-50" : "border-background-200"}`}>
            <input type="checkbox" className="mt-0.5" checked={picked.includes(u.unitId)} onChange={(e) => setPicked((s) => e.target.checked ? [...s, u.unitId] : s.filter((x) => x !== u.unitId))} />
            {/* // rule-policy: technical catch-up-week 2026-12-02 owner (CATCH-UP-WEEK): hours and wording shown only; the database checks the batch. No configurable value. */}
            <span><b>{u.code}</b> {u.name}<span className="block text-foreground-500">{hours[u.unitId] === undefined ? "…" : hrs(hours[u.unitId])}</span></span></label>)}</div></fieldset>}
      <div className="flex flex-wrap items-end gap-4">
        <label className="text-xs font-semibold text-foreground-800">Starts
          <input type="date" value={start} min={earliest || tomorrow} onChange={(e) => setStart(e.target.value)} className="mt-0.5 block rounded-md border border-background-300 px-2 py-1 text-sm" /></label>
        {/* // rule-policy: technical catch-up-week 2026-12-02 owner (CATCH-UP-WEEK): hours and wording shown only; the database checks the batch. No configurable value. */}
        <p className="text-xs text-foreground-700"><b>{hrs(total)}</b> to teach · <b>{hrs(perWeek)}</b> a week{weeks ? <> · about <b>{weeks}</b> week{weeks === 1 ? "" : "s"}</> : null}</p>
      </div>
      {/* // rule-policy: technical session-planner 2026-12-03 owner (SESSION-PLANNER): a suggested week from free rooms and trainers; no configurable value. */}
      <SessionPlanner av={av} onWeek={setWeek} disabled={busy} />
      <WeekClassesTable week={week} onChange={setWeek} av={av} disabled={busy} fitKey={start} />
      {problems.length ? <ul className="list-disc rounded-md border border-amber-200 bg-amber-50 py-1.5 pl-7 pr-2 text-xs text-amber-900">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
      {/* // rule-policy: technical catch-up-week 2026-12-02 owner (CATCH-UP-WEEK): hours and wording shown only; the database checks the batch. No configurable value. */}
      <p className="text-xs text-foreground-500">The units run back to back from the start date, each until its hours are taught; term breaks are skipped. The database checks the student, trainers and rooms before it makes the batch, named Student_Catchup_Unit.</p>
      {error ? <p role="alert" className="rounded-md bg-red-50 p-2 text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}

/** The guided catch-up for an enrolment that is In progress: one unit, chosen from the list; checked again by catch_up_place. */
function CatchUpDialog({ enrolmentId, groupId, catchUpName, unit, onClose, onDone }: {
  enrolmentId: string; groupId: string; catchUpName: string; unit: FullCalendar["units"][number]; onClose: () => void; onDone: (msg: string) => void;
}) {
  const [choice, setChoice] = useState<SlotChoice | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const place = async () => {
    if (!choice || !slotReady(choice)) return;
    setBusy(true); setError("");
    const { data, error: e } = await supabase.rpc("catch_up_place", { p_group: groupId, p_enrolment: enrolmentId, p_unit: unit.unitId,
      p_start: choice.slot?.start ?? null, p_weekday: choice.slot?.weekday ?? null, p_from: choice.slot?.from ?? null, p_to: choice.slot?.to ?? null,
      p_room: choice.roomId || null, p_trainer: choice.trainerId || null, p_join_existing: choice.join });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as { start?: string; end?: string; joined: boolean; classes?: number; hours?: number };
    onDone(`${unit.code} placed in ${catchUpName}: ${fmtD(r.start)} – ${fmtD(r.end)}${r.joined ? " (joined the existing class)" : `, ${r.classes} classes, ${hrs(r.hours)}`}.`);
  };
  return <Modal open keepOpen title={`Catch-up: ${unit.code} ${unit.name}`} width="max-w-3xl" onClose={onClose}
    footer={<><button type="button" className={btn} onClick={onClose}>Cancel</button>
      <button type="button" className={`${btn} border-primary-600 bg-primary-600 text-white hover:bg-primary-700`} disabled={busy || !slotReady(choice)} onClick={() => void place()}>{busy ? "Placing…" : `Place in ${catchUpName}`}</button></>}>
    <SlotPicker groupId={groupId} enrolmentId={enrolmentId} unitId={unit.unitId} value={choice} onChange={setChoice} />
    {!slotReady(choice) ? <p className="mt-2 text-xs text-foreground-500">Choose a weekly class, then its trainer and room.</p> : null}
    {error ? <p role="alert" className="mt-2 rounded-md bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
  </Modal>;
}

// UNIT-STATUS-CODES (owner, 2026-12-02: "these are the unit statuses (aXcelerate's Competency Status list), put them in Unit status"):
// each status as aXcelerate shows it, "C - Competency achieved / pass (20)", with its colour (green done, red not achieved / withdrawn,
// yellow continuing, grey not reported / not started). 0 and 42 are aXcelerate's not-reported statuses (left out of the NAT files).
// rule-policy: technical unit-status-codes 2026-12-02 owner (UNIT-STATUS-CODES): display short codes and colours of the outcome list; no configurable value.
const STATUS_SHORT: Record<string, string> = { "0": "N.R.", "20": "C", "30": "CNA", "40": "W", "41": "CLOS", "42": "W-INF", "51": "RPL-G", "52": "RPL-NG",
  "60": "CT", "61": "SUP", "70": "CA", "81": "NAS", "82": "NAS", "85": "NYS", "90": "NYA" };
// rule-policy: technical unit-status-codes 2026-12-02 owner (UNIT-STATUS-CODES): display short codes and colours of the outcome list; no configurable value.
const STATUS_TONE: Record<string, string> = Object.fromEntries([
  ...["20", "51", "60", "81"].map((c) => [c, "border-green-300 border-l-green-600 bg-green-50 text-green-900"]),
  ...["30", "40", "41", "42", "52", "61", "82"].map((c) => [c, "border-red-200 border-l-red-500 bg-red-50 text-red-900"]),
  ...["70", "90"].map((c) => [c, "border-yellow-300 border-l-yellow-500 bg-yellow-50 text-yellow-900"]),
  ...["0", "85"].map((c) => [c, "border-background-300 border-l-background-500 bg-background-100 text-foreground-700"])]);
// rule-policy: technical unit-status-codes 2026-12-02 owner (UNIT-STATUS-CODES): display of the outcome list; the database checks every change; no configurable value.
const statusText = (code: string, label: string) => `${STATUS_SHORT[code] ? `${STATUS_SHORT[code]} - ` : ""}${label} (${code})`;
type BatchOption = { unitBatchId: string; batch: string; type: string; intake: string | null; ownIntake: boolean; start: string; end: string; classes: number; hours: number;
  seatsLeft: number | null; current: boolean; clashes: number };
function EnrolmentCalendar({ enrolmentId, cal, status, qualification, extra, onStartReturn, onChanged, student }: { enrolmentId: string; cal: FullCalendar; status?: string;
  qualification?: QualificationDetail; extra?: Extra | null; onStartReturn?: () => void; onChanged: (msg: string) => void;
  /** PORTAL-MY-QUALIFICATION: the student's own view (read-only; status and missed hours come with portal_my_enrolment). */ student?: StudentView }) {
  const ro = Boolean(student);
  // MY-UNITS-WITH-CLASSES (owner, 2026-12-04): in the student's own view a unit row opens to its 7-day class plan; the current unit is open
  // to begin with, the rest closed (the units can arrive after the first render: the current one opens once it is known).
  // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value.
  const [planOpen, setPlanOpen] = useState<Set<string>>(() => new Set());
  const [currentUnit, setCurrentUnit] = useState("");
  const localToday = new Date().toLocaleDateString("en-CA");
  const nowUnit = ro ? cal.units.find((u) => u.state === "placed" && !!u.start && !!u.end && u.start <= localToday && localToday <= u.end)?.unitId ?? "" : "";
  if (nowUnit && nowUnit !== currentUnit) { setCurrentUnit(nowUnit); setPlanOpen((o) => new Set(o).add(nowUnit)); }
  const togglePlan = (id: string) => setPlanOpen((o) => { const x = new Set(o); if (x.has(id)) x.delete(id); else x.add(id); return x; });
  // UNIT-RESULTS (owner, 2026-12-01: "no need for the second unit list; add result and attempts columns on the view above")
  const results = new Map((qualification?.units ?? []).map((x) => [x.unitId, x]));
  const sched = new Map((extra?.units ?? []).map((x) => [x.unitId, x]));
  // OFFICIAL-PDF-DOWNLOAD (owner 2026-12-02): each unit's latest marked attempt per assessment, for its PDF download
  // ASM-EXTENSION-SHOW (owner 2026-12-03): the student's assessment due dates, to show an extension next to the unit's dates
  const [extensionRows, setExtensionRows] = useState<ExtensionSource[]>([]);
  // ASM-WINDOW for the student (owner, 2026-12-04: "Allow student to start assessment from this also"): the student's own Units table shows each
  // assessment's Start / End and opens it in a drawer (UnitAssessments).
  const myAsm = useMyUnitAssessments(Boolean(student));
  const [unitAttempts, setUnitAttempts] = useState<Record<string, { id: string; attemptNo: number; state: string; title: string; attempts: number }[]>>({});
  // QUAL-ATTEMPTS (owner 2026-12-02): the Attempts column counts the unit's submitted assessment attempts (all rounds, not drafts or voids)
  const attemptsOf = (unitId: string): number | null => { const list = unitAttempts[unitId]; return list && list.length ? list.reduce((n, x) => n + (x.attempts ?? 0), 0) : null; };
  const studentId = qualification?.studentId;
  // ASM-WINDOW (owner, 2026-12-04: "show assessment start and end date and allow admin to extend dates in case student request"): each unit's
  // assessments with the period they are open to this student; staff screens only (the database decides who may change them).
  const { byUnit: asmWindows, reload: reloadAsmWindows } = useAssessmentWindows(studentId, cal.units.map((u) => u.unitId), !ro);
  // ENROLMENT-UNIT-STATUS (owner, 2026-12-02): each unit's assessment status, days delivered and its status (an Admin changes it in the drop-down)
  const [unitStatus, setUnitStatus] = useState<Record<string, { assessment: string; deliveredDays: number; deliveredHours: number; neededHours: number | null; avetmiss: string | null; avetmissLabel: string | null; unitRow: boolean; intakeId: string | null; manual?: boolean }>>({});
  useEffect(() => {
    let live = true;
    if (student) { setUnitStatus(student.unitStatus as typeof unitStatus); return () => { live = false; }; }
    /* // rule-policy: technical enrolment-unit-status 2026-12-02 owner (ENROLMENT-UNIT-STATUS): status shown only, read from the database; no configurable value. */
    void supabase.rpc("enrolment_unit_status", { p_enrolment: enrolmentId }).then(({ data, error: e }) => { if (live && !e) setUnitStatus((data ?? {}) as typeof unitStatus); });
    return () => { live = false; };
  }, [enrolmentId, cal, student]);
  // ENROLMENT-UNIT-STATUS-EDIT (owner, 2026-12-02: "a status drop-down with every possible status, editable by an admin"): saved through
  // avetmiss_unit_results_save (Admin / RTO Manager); the database checks the code, dates and evidence and its message is shown as it is.
  // ASSESSMENT-PANEL (owner 2026-12-04: "link to the drawer from the student drawer's Assessment column"): each unit's assessment
  // (draft or published) opens in the assessment drawer on top, on its Assignments tab.
  // rule-policy: technical assessment-panel 2026-12-04 owner (ASSESSMENT-PANEL): the assessment as a drawer over the screen; fixed layout, no configurable value.
  const [unitAssessment, setUnitAssessment] = useState<Record<string, { id: string; title: string }>>({});
  const [openAssessment, setOpenAssessment] = useState<{ id: string; title: string } | null>(null);
  useEffect(() => {
    // the student's own read-only view (PORTAL-MY-QUALIFICATION) has no assessment drawer: staff only
    if (student) return;
    let live = true;
    const ids = new Set(cal.units.map((u) => u.unitId));
    void asmAdmin<AssessmentRow[]>("assessment_list", { includeArchived: false }).then((rows) => {
      if (!live) return;
      const out: Record<string, { id: string; title: string }> = {};
      for (const r of rows) if (r.unitId && ids.has(r.unitId) && !out[r.unitId]) out[r.unitId] = { id: r.id, title: r.title };
      setUnitAssessment(out);
    }).catch(() => undefined);
    return () => { live = false; };
  }, [cal, student]);
  const { codes } = useAvetmissCodes();
  const [statusBusy, setStatusBusy] = useState("");
  const saveStatus = async (unitId: string, code: string) => {
    const s = unitStatus[unitId]; if (!s?.intakeId || !studentId) return;
    setStatusBusy(unitId); setError("");
    // UNIT-STATUS-AUTO (owner, 2026-12-02): "Back to automatic" hands a hand-set status back to the automatic rules
    const { error: e } = code === "__auto"
      /* // rule-policy: technical unit-status-auto 2026-12-02 owner (UNIT-STATUS-AUTO): Auto / Manual and Back to automatic; the database decides; no configurable value. */
      ? await supabase.rpc("unit_status_back_to_auto", { p_intake: s.intakeId, p_unit: unitId, p_student: studentId })
      : await supabase.rpc("avetmiss_unit_results_save", { p_rows: [{ intakeId: s.intakeId, unitId, studentId, outcome: code }] });
    setStatusBusy("");
    if (e) { setError(e.message); return; }
    /* // rule-policy: technical enrolment-unit-status 2026-12-02 owner (ENROLMENT-UNIT-STATUS-EDIT): status drop-down; the database checks every change; no configurable value. */
    const { data } = await supabase.rpc("enrolment_unit_status", { p_enrolment: enrolmentId });
    if (data) setUnitStatus(data as typeof unitStatus);
  };
  useEffect(() => {
    if (!studentId || student) return;
    let live = true;
    void asmAdmin<{ units: { unitId: string; assessments: { title: string; attempts?: number; latest: { id: string; attemptNo: number; state: string } | null }[] }[] }>("student_progress", { studentId })
      .then((p) => { if (live) setUnitAttempts(Object.fromEntries(p.units.map((u) => [u.unitId, u.assessments.filter((x) => x.latest).map((x) => ({ ...x.latest!, title: x.title, attempts: x.attempts ?? 0 }))]))); })
      .catch(() => undefined);
    void studentExtensionSources(studentId).then((rows) => { if (live) setExtensionRows(rows); }).catch(() => undefined);
    return () => { live = false; };
  }, [studentId, student]);
  const resultOf = (unitId: string, outcome?: string | null) => { const r = results.get(unitId);
    return [r?.assessment, r?.assessmentOn && fmt(r.assessmentOn), r?.avetmissOutcome ?? sched.get(unitId)?.outcome ?? outcome].filter(Boolean).join(" · ") || "—"; };
  // UNIT-BATCH-OPTIONS (owner, 2026-12-01): "Move to batch…" lists every batch still running the unit from a date (the return date for a paused
  // student), with hours, seats and clashes, and moves the student there.
  const [picking, setPicking] = useState<string | null>(null);
  const [opts, setOpts] = useState<BatchOption[] | null>(null);
  const loadOptions = async (unitId: string, from: string) => {
    setOpts(null); setError("");
    const { data, error: e } = await supabase.rpc("enrolment_unit_batch_options", { p_enrolment: enrolmentId, p_unit: unitId, p_from: from || null });
    if (e) { setError(e.message); setOpts([]); return; }
    const r = data as { from: string; options: BatchOption[] };
    setOpts(r.options);
  };
  const openPick = (unitId: string) => {
    if (picking === unitId) { setPicking(null); return; }
    setPicking(unitId); setMoving(null); void loadOptions(unitId, "");
  };
  const moveTo = async (code: string, o: BatchOption, ask?: string, done?: string) => {
    if (!window.confirm(ask ?? `Move ${code} to ${o.batch} (${fmtD(o.start)} – ${fmtD(o.end)})? The current place for ${code} is released.`)) return;
    setBusy(true); setError("");
    const { error: e } = await supabase.rpc("batch_move_student", { p_enrolment: enrolmentId, p_batch: o.unitBatchId, p_reason: `Moved to ${o.batch} from the enrolment calendar`, p_override: false });
    setBusy(false);
    if (e) { setError(e.message); return; }
    setPicking(null);
    onChanged(done ?? `${code} moved to ${o.batch} (${fmtD(o.start)} – ${fmtD(o.end)}).`);
  };
  const [moving, setMoving] = useState<string | null>(null);
  // NEXT-CYCLE-MOVE (owner, 2026-12-04: "Next cycle dates r wrong follow master table and plz give dat accordingly. start return should be for
  // deffered only, or for all other batches allow to move batch to next available batch which is in next column"): the Next run column is the
  // master calendar's next cycle of the unit after the batch the student is in (else from today); a unit the deferral takes away keeps
  // Start return, every other unit can move to the next batch running it (the first batch after its current end).
  // rule-policy: technical next-cycle-move 2026-12-04 owner (NEXT-CYCLE-MOVE): next run from the master calendar after the current batch, move there, Start return only for the deferred units; no configurable value.
  const [master, setMaster] = useState<Record<string, { start: string; end: string; cycle: number | null }[]>>({});
  // the prerequisite units (PreReq master calendar): their row picks the cycle from a drop-down, the course starts with them
  const [preUnits, setPreUnits] = useState<Set<string>>(() => new Set());
  const courseId = qualification?.courseId;
  useEffect(() => {
    if (ro || !courseId || !["coe", "voe"].includes(cal.calendar)) return;
    let live = true;
    // the prerequisite units repeat in the course's CoE / VoE PreReq master calendar, cycle after cycle (prereq_calendar)
    // rule-policy: technical next-cycle-move 2026-12-04 owner (NEXT-CYCLE-MOVE): next run from the master calendar after the current batch, move there, Start return only for the deferred units; no configurable value.
    void Promise.all([
      supabase.from(cal.calendar === "voe" ? "course_voe_units" : "course_coe_units").select("unit_id, start_date, end_date, cycle").eq("course_id", courseId).order("start_date"),
      supabase.rpc("prereq_calendar", { p_action: "get", p_data: { courseId } }),
    ]).then(([main, pre]) => {
      if (!live) return;
      const m: Record<string, { start: string; end: string; cycle: number | null }[]> = {};
      for (const r of (main.data ?? []) as { unit_id: string; start_date: string; end_date: string; cycle: number | null }[]) (m[r.unit_id] ??= []).push({ start: r.start_date, end: r.end_date, cycle: r.cycle });
      const preRows = ((pre.data as Record<string, { rows?: { cycle: number; unitId: string; startDate: string; endDate: string }[] } | undefined> | null)?.[cal.calendar]?.rows) ?? [];
      const preM: Record<string, { start: string; end: string; cycle: number | null }[]> = {};
      for (const r of preRows) (preM[r.unitId] ??= []).push({ start: r.startDate, end: r.endDate, cycle: r.cycle });
      for (const [unitId, list] of Object.entries(preM)) if (!m[unitId]) m[unitId] = list.sort((a, b) => a.start.localeCompare(b.start));
      setMaster(m); setPreUnits(new Set(Object.keys(preM)));
    });
    return () => { live = false; };
  }, [ro, courseId, cal.calendar]);
  const todayIso = new Date().toLocaleDateString("en-CA");
  // TWO-CYCLES-ONLY (owner, 2026-12-07: "the user can move between the current and the next cycle only: regular cycle 2 -> only cycle 3, not
  // cycle 4"): a unit's current cycle is its first regular placement (kept in batch_allocations, released or not); the next cycle is the
  // master calendar's run right after it. A unit moved to the next cycle can go back, never further.
  // rule-policy: technical two-cycles-only 2026-12-07 owner (TWO-CYCLES-ONLY): a unit is in its current cycle (its first regular placement) or the next cycle of the master calendar, nowhere else; no configurable value.
  const [home, setHome] = useState<Record<string, string>>({});
  useEffect(() => {
    if (ro) return;
    let live = true;
    // rule-policy: technical two-cycles-only 2026-12-07 owner (TWO-CYCLES-ONLY): a unit is in its current cycle (its first regular placement) or the next cycle of the master calendar, nowhere else; no configurable value.
    void (async () => {
      const { data: al } = await supabase.from("batch_allocations").select("unit_id, allocated_at, batch_id").eq("enrolment_id", enrolmentId);
      const allocs = (al ?? []) as { unit_id: string; allocated_at: string; batch_id: string }[];
      const ids = [...new Set(allocs.map((a) => a.batch_id))];
      const { data: bs } = ids.length ? await supabase.from("intake_batch_units").select("id, start_date, batch_type, cycle").in("id", ids) : { data: [] };
      const byId = new Map(((bs ?? []) as { id: string; start_date: string; batch_type: string; cycle: number | null }[]).map((b) => [b.id, b]));
      return allocs.map((a) => ({ unit_id: a.unit_id, allocated_at: a.allocated_at, batch: byId.get(a.batch_id) ?? null }));
    })()
      .then((data) => {
        if (!live) return;
        const rows = data.filter((r) => r.batch && r.batch.batch_type === "regular" && r.batch.cycle != null)
          .sort((a, b) => a.allocated_at.localeCompare(b.allocated_at) || a.batch!.start_date.localeCompare(b.batch!.start_date));
        const h: Record<string, string> = {};
        for (const r of rows) h[r.unit_id] ??= r.batch!.start_date;
        setHome(h);
      });
    return () => { live = false; };
  }, [ro, enrolmentId, cal]);
  const homeRun = (u: { unitId: string; start: string | null }) => {
    const rows = master[u.unitId];
    const h = home[u.unitId] ?? u.start;
    return rows && h ? rows.find((r) => r.start === h) ?? null : null;
  };
  // PREVIOUS-CYCLE (owner, 2026-12-07: "allow me to go to the previous one if available"): the master calendar run right before the current
  // cycle, offered only while it has not started.
  // rule-policy: technical previous-cycle 2026-12-07 owner (PREVIOUS-CYCLE): a unit may also go to the cycle before its current one when that run has not started; no configurable value.
  const prevRun = (u: { unitId: string; start: string | null }) => {
    const rows = master[u.unitId];
    const h = home[u.unitId] ?? u.start;
    if (!rows || !h) return null;
    const before = rows.filter((r) => r.start < h);
    const r = before[before.length - 1];
    return r && r.start >= todayIso ? r : null;
  };
  const nextRun = (u: { unitId: string; start: string | null; nextStart: string | null; nextEnd: string | null }) => {
    const rows = master[u.unitId];
    // rule-policy: technical next-cycle-move 2026-12-04 owner (NEXT-CYCLE-MOVE): next run from the master calendar after the current batch, move there, Start return only for the deferred units; no configurable value.
    if (!rows) return u.nextStart ? { start: u.nextStart, end: u.nextEnd, cycle: null as number | null } : null;
    // rule-policy: technical two-cycles-only 2026-12-07 owner (TWO-CYCLES-ONLY): a unit is in its current cycle (its first regular placement) or the next cycle of the master calendar, nowhere else; no configurable value.
    const h = home[u.unitId] ?? u.start;
    return rows.find((r) => r.start >= todayIso && (!h || r.start > h)) ?? null;
  };
  const dayAfter = (d: string) => { const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() + 1); return x.toLocaleDateString("en-CA"); };
  // a prerequisite unit moved to the run of the cycle chosen in its drop-down
  // rule-policy: technical next-cycle-move 2026-12-04 owner (NEXT-CYCLE-MOVE): next run from the master calendar after the current batch, move there, Start return only for the deferred units; no configurable value.
  // PREREQ-PUSHES-CYCLE (owner, 2026-12-04: "If I change date in prereq batch it must push 1st cycle calender after prereq"): moving the
  // prerequisite to another week moves, with it, every regular unit of the student that would start on or before the new prerequisite end
  // to that unit's next run in the master calendar after it (its batch starting that day); units already after it stay where they are.
  // rule-policy: technical prereq-pushes-cycle 2026-12-04 owner (PREREQ-PUSHES-CYCLE): the regular units follow the prerequisite run; master calendar dates, no configurable value.
  const optionAt = async (unitId: string, from: string, start: string) => {
    const { data, error: e } = await supabase.rpc("enrolment_unit_batch_options", { p_enrolment: enrolmentId, p_unit: unitId, p_from: from });
    if (e) throw new Error(e.message);
    return ((data as { options?: BatchOption[] } | null)?.options ?? []).find((x) => x.start === start && !x.current) ?? null;
  };
  const moveToCycle = async (u: { unitId: string; code: string }, c: { start: string; end: string; cycle: number | null }) => {
    // rule-policy: technical prereq-pushes-cycle 2026-12-04 owner (PREREQ-PUSHES-CYCLE): the regular units follow the prerequisite run; master calendar dates, no configurable value.
    const follow = cal.units.filter((x) => x.unitId !== u.unitId && !preUnits.has(x.unitId) && x.state !== "finished" && (!x.start || x.start <= c.end))
      .map((x) => ({ u: x, run: (master[x.unitId] ?? []).find((r) => r.start > c.end) ?? null }));
    if (!window.confirm(`Move ${u.code} to the prerequisite run ${fmtD(c.start)} – ${fmtD(c.end)}?`
      + (follow.length ? `\n\n${follow.length} regular unit${follow.length === 1 ? "" : "s"} that would start before it ends move to their next run in the master calendar after ${fmtD(c.end)}.` : ""))) return;
    setBusy(true); setError("");
    const problems: string[] = [];
    let moved = 0;
    try {
      const o = await optionAt(u.unitId, c.start, c.start);
      if (!o) throw new Error(`There is no prerequisite batch for ${u.code} on ${fmtD(c.start)} yet.`);
      // rule-policy: technical prereq-pushes-cycle 2026-12-04 owner (PREREQ-PUSHES-CYCLE): the regular units follow the prerequisite run; master calendar dates, no configurable value.
      for (const { u: x, run } of follow) {
        if (!run) { problems.push(`${x.code}: no run after ${fmtD(c.end)} in the master calendar`); continue; }
        try {
          const ox = await optionAt(x.unitId, run.start, run.start);
          if (!ox) { problems.push(`${x.code}: no batch on ${fmtD(run.start)}`); continue; }
        // rule-policy: technical prereq-pushes-cycle 2026-12-04 owner (PREREQ-PUSHES-CYCLE): the regular units follow the prerequisite run; master calendar dates, no configurable value.
          const { error: ex } = await supabase.rpc("batch_move_student", { p_enrolment: enrolmentId, p_batch: ox.unitBatchId, p_reason: `Follows the prerequisite (ends ${fmtD(c.end)})`, p_override: false });
          if (ex) problems.push(`${x.code}: ${ex.message}`); else moved++;
        } catch (err) { problems.push(`${x.code}: ${err instanceof Error ? err.message : String(err)}`); }
      }
      // the prerequisite last: its run no longer clashes with the regular units that were in its weeks
      // rule-policy: technical prereq-pushes-cycle 2026-12-04 owner (PREREQ-PUSHES-CYCLE): the regular units follow the prerequisite run; master calendar dates, no configurable value.
      const { error: e } = await supabase.rpc("batch_move_student", { p_enrolment: enrolmentId, p_batch: o.unitBatchId, p_reason: `Prerequisite moved to ${fmtD(c.start)} from the enrolment calendar`, p_override: false });
      if (e) throw new Error(`${u.code} was not moved: ${e.message}${moved ? ` (${moved} regular unit${moved === 1 ? "" : "s"} already moved after ${fmtD(c.end)})` : ""}`);
    } catch (err) { setBusy(false); setError(err instanceof Error ? err.message : String(err)); onChanged(""); return; }
    setBusy(false);
    if (problems.length) setError(`Not moved: ${problems.join("; ")}.`);
    onChanged(`${u.code} moved to ${fmtD(c.start)} – ${fmtD(c.end)}${follow.length ? `; ${moved} of ${follow.length} regular units moved after it` : ""}.`);
  };
  // rule-policy: technical two-cycles-only 2026-12-07 owner (TWO-CYCLES-ONLY): a unit is in its current cycle (its first regular placement) or the next cycle of the master calendar, nowhere else; no configurable value.
  const moveNext = async (u: { unitId: string; code: string; start: string | null; end: string | null; nextStart: string | null; nextEnd: string | null },
    target?: { start: string; end: string | null; cycle: number | null }, which: "next" | "current" | "previous" = "next") => {
    // rule-policy: technical previous-cycle 2026-12-07 owner (PREVIOUS-CYCLE): a unit may also go to the cycle before its current one when that run has not started; no configurable value.
    const back = which !== "next";
    const n = target ?? nextRun(u);
    if (!n) { setError(`${u.code} has no later cycle in the master calendar.`); return; }
    setBusy(true); setError("");
    // rule-policy: technical next-cycle-move 2026-12-04 owner (NEXT-CYCLE-MOVE): next run from the master calendar after the current batch, move there, Start return only for the deferred units; no configurable value.
    const { data, error: e } = await supabase.rpc("enrolment_unit_batch_options", { p_enrolment: enrolmentId, p_unit: u.unitId, p_from: back ? n.start : u.end ? dayAfter(u.end) : null });
    setBusy(false);
    if (e) { setError(e.message); return; }
    // rule-policy: technical next-cycle-move 2026-12-04 owner (NEXT-CYCLE-MOVE): next run from the master calendar after the current batch, move there, Start return only for the deferred units; no configurable value.
    // the batch that runs the master calendar's next cycle (same start), else the first one after it
    const later = ((data as { options?: BatchOption[] } | null)?.options ?? []).filter((o) => !o.current && o.start >= n.start).sort((a, b) => a.start.localeCompare(b.start));
    const next = later.find((o) => o.start === n.start) ?? later[0];
    if (!next) { setError(`There is no batch for ${u.code}'s ${which} cycle (${fmtD(n.start)}) yet. Add it on the intake first.`); return; }
    // CHANGE-ONE-UNIT (owner, 2026-12-07: "Change should move only one unit, not all units; the rest must follow the master calendar"): only
    // this unit's place changes (batch_move_student moves one unit); the wording says so, as every cycle is in the same CoE batch.
    // rule-policy: technical change-one-unit 2026-12-07 owner (CHANGE-ONE-UNIT): the next-cycle move changes this one unit only; the other units keep their master calendar dates; no configurable value.
    const cyc = n.cycle ? `Cycle ${n.cycle}, ` : "";
    await moveTo(u.code, next,
      `Move only ${u.code} ${which === "current" ? "back to its current" : `to its ${which}`} cycle (${cyc}${fmtD(next.start)} – ${fmtD(next.end)})?

The other units are not moved: they keep their dates from the master calendar.`,
      `Only ${u.code} moved, to ${cyc}${fmtD(next.start)} – ${fmtD(next.end)}. The other units keep their master calendar dates.`);
  };
  // MISSED-HOURS (owner, 2026-12-01): what a deferral / suspension made the student miss, per unit, in classes and hours.
  const [missed, setMissed] = useState<Missed | null>(null);
  // CATCH-UP-DEFERRED-ONLY (owner, 2026-12-03: "catch-up batches only for a deferred student"): offered for a unit missed during a deferral.
  // rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): catch-up offered only for the units a deferred student missed; the database checks it. No configurable value.
  const cuEligible = (unitId: string) => !!missed?.pauses.some((p) => p.kind === "deferral") && !!missed?.units.some((m) => m.unitId === unitId && m.classes > 0 && (m as { missedClasses?: number }).missedClasses! > 0);
  useEffect(() => {
    let live = true;
    if (student) { setMissed(student.missed); return () => { live = false; }; }
    supabase.rpc("enrolment_missed", { p_enrolment: enrolmentId }).then(({ data }) => { if (live) setMissed((data ?? null) as Missed | null); });
    return () => { live = false; };
  }, [enrolmentId, cal, student]);
  // the units the deferral (or suspension) takes away: placed in the paused time, or with classes missed
  // rule-policy: technical next-cycle-move 2026-12-04 owner (NEXT-CYCLE-MOVE): next run from the master calendar after the current batch, move there, Start return only for the deferred units; no configurable value.
  const pausedUnit = (u: { unitId: string; start: string | null }) => {
    const p = missed?.pauses.find((x) => !x.actualReturn);
    return !!missOf(u.unitId) || (!!p && !!u.start && (!p.expectedReturn || u.start < p.expectedReturn));
  };
  const missOf = (unitId: string) => missed?.units.find((m) => m.unitId === unitId && m.missedClasses > 0);
  const [stay, setStay] = useState<Record<string, boolean>>({});
  const [consolidating, setConsolidating] = useState<string[] | null>(null);
  // STUDENTS-LIST-BATCHES (owner, 2026-12-03): "+ Catch-up batch" on the Students list opens the student page with ?catchup=1: the catch-up popup opens.
  // STAY-ON-SCREEN: the address this screen is shown at (the drawer's own when it is in a record drawer)
  const liveLocation = useLiveLocation();
  const [newCatchUp, setNewCatchUp] = useState(() => new URLSearchParams(liveLocation().search).get("catchup") === "1");
  const [ncPick, setNcPick] = useState<string[] | null>(null);
  const [ncSingle, setNcSingle] = useState(false);
  // BY-BATCH (owner, 2026-12-02: "show a batch-wise view: Regular and Catch-up as separate views with start and end dates").
  const [byBatch, setByBatch] = useState(true);
  // a deferred / suspended student can't be placed in a batch: the catch-up is planned in Start return, from the return date
  const paused = status === "deferred" || status === "suspended";
  const openMove = (u: FullCalendar["units"][number]) => {
    if (paused && onStartReturn) { onStartReturn(); return; }
    setMoving(moving === u.unitId ? null : u.unitId); setError("");
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const today = new Date().toISOString().slice(0, 10);
  // RESULT-DATES-FIX (owner, 2026-12-01: "allow the admin to modify the dates in case a mistake was made when marking"): a finished unit's
  // activity start and end dates (NAT00120) and its result date, corrected with a reason (unit_result_dates_fix; kept in the LMS audit).
  const [fixing, setFixing] = useState<{ unitId: string; code: string; start: string; end: string; reason: string } | null>(null);
  // ASM-OFFICE-USE (owner 2026-12-01): each unit's office use (awaiting / done), linked to the queue
  const [office, setOffice] = useState<Record<string, OfficeUseRow>>({});
  useEffect(() => { if (student) return; void officeUseForEnrolment(enrolmentId).then(setOffice).catch(() => setOffice({})); }, [enrolmentId, cal, student]);
  const saveDates = async () => {
    if (!fixing) return;
    setBusy(true); setError("");
    // rule-policy: technical result-dates-fix The correction keeps the start when left empty; the server checks the end date and the reason.
    const { error: e } = await supabase.rpc("unit_result_dates_fix", { p_enrolment: enrolmentId, p_unit: fixing.unitId, p_start: fixing.start || null, p_end: fixing.end || null, p_reason: fixing.reason });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const done = fixing; setFixing(null);
    onChanged(`${done.code}: dates corrected (${done.start ? `${fmtD(done.start)} – ` : "ends "}${fmtD(done.end)}).`);
  };
  const count = (k: string) => cal.units.filter((u) => u.state === k).length;
  const TONE: Record<string, string> = { finished: "bg-green-100 text-green-800", placed: "bg-primary-100 text-primary-800", missing: "bg-red-100 text-red-800" };
  // REGULAR-ASSIGN (owner, 2026-12-01): a unit in catch-up (or missing) goes back to the intake's Regular batch while it still runs it.
  const toRegular = async (unitId: string, code: string, start: string | null | undefined, end: string | null | undefined) => {
    if (!cal.intake || !window.confirm(`Move ${code} to the Regular batch (${fmtD(start)} – ${fmtD(end)})? Its place in the catch-up batch is released.`)) return;
    setBusy(true); setError("");
    const { error: e } = await supabase.rpc("regular_assign", { p_group: cal.intake.id, p_enrolment: enrolmentId, p_unit: unitId });
    setBusy(false);
    if (e) { setError(e.message); return; }
    onChanged(`${code} moved to the Regular batch (${fmtD(start)} – ${fmtD(end)}).`);
  };
  // PROGRESS-TRACKING (owner, 2026-12-01: "not able to track finished units and remaining"): finished units first, then the remaining
  // ones in the student's own date order (placed dates, else the master calendar's next run), with what each one is now.
  const total = cal.units.length;
  const done = count("finished");
  const remaining = cal.units.filter((u) => u.state !== "finished")
    .sort((a, b) => (a.start ?? a.nextStart ?? "9999").localeCompare(b.start ?? b.nextStart ?? "9999") || a.order - b.order);
  const finished = cal.units.filter((u) => u.state === "finished").sort((a, b) => (a.resultDate ?? "").localeCompare(b.resultDate ?? "") || a.order - b.order);
  const nyc = remaining.filter((u) => u.nyc).length;
  const openPause = missed?.pauses.find((p) => p.open);
  const away = !!status && !["active", "tentative"].includes(status);
  const ended = !!status && ["withdrawn", "cancelled", "completed", "transferred"].includes(status);
  const back = openPause?.until ?? today;
  const next = ended ? undefined : remaining.find((u) => u.state === "placed" && (u.end ?? "") >= back && !(missOf(u.unitId)?.gap === "full"));
  const stage = (u: FullCalendar["units"][number]) => u.state === "missing" ? { t: "Missing: no class", c: "bg-red-100 text-red-800" }
    : ended ? { t: `Not attending (${status})`, c: "bg-background-200 text-foreground-700" }
    : missOf(u.unitId) ? { t: missOf(u.unitId)!.gap === "full" ? `Missed fully · ${hrs(missOf(u.unitId)!.missedHours)}` : `Missed ${missOf(u.unitId)!.missedClasses} classes · ${hrs(missOf(u.unitId)!.missedHours)}`, c: "bg-red-100 text-red-800" }
    : away && u.start && u.start <= today && (u.end ?? "") >= today ? { t: "Paused", c: "bg-amber-100 text-amber-900" }
    : u.start && u.start <= today && (u.end ?? "") >= today ? { t: "In progress", c: "bg-amber-100 text-amber-900" }
    : u === next ? { t: "Next", c: "bg-primary-600 text-white" }
    : u.nyc ? { t: "Redo (NYC)", c: "bg-amber-100 text-amber-800" } : { t: "Not started", c: "bg-background-200 text-foreground-700" };
  // By batch: finished units first, then each batch (earliest first) with its units in date order, then units with no class
  const keyOf = (u: (typeof cal.units)[number]) => (u.state === "finished" ? "__finished" : u.batch ?? "__none");
  const batchGroups = (() => {
    const m = new Map<string, typeof remaining>();
    for (const u of remaining) { const k = keyOf(u); m.set(k, [...(m.get(k) ?? []), u]); }
    return [...m.entries()].sort(([ka, a], [kb, b]) => (ka === "__none" ? 1 : kb === "__none" ? -1 : (a[0].start ?? "9999").localeCompare(b[0].start ?? "9999")));
  })();
  const ordered = byBatch ? [...finished, ...batchGroups.flatMap(([, list]) => list)] : [...finished, ...remaining];
  const groupHead = (k: string) => {
    const list = batchGroups.find(([x]) => x === k)?.[1] ?? [];
    const first = list[0];
    const starts = list.map((u) => u.start).filter(Boolean).sort() as string[];
    const ends = list.map((u) => u.end).filter(Boolean).sort() as string[];
    const catchUp = first?.batchType === "catch_up";
    // rule-policy: technical by-batch 2026-12-02 owner (BY-BATCH): the batch's dates from its units, shown only; no configurable value.
    return <tr className={catchUp ? "bg-sky-50" : k === "__none" ? "bg-red-50" : "bg-primary-50"}><td colSpan={10} className="px-3 py-1.5 text-xs">
      {k === "__none" ? <b className="text-red-800">Not in a class ({list.length})</b>
        : <span className="flex flex-wrap items-center gap-2"><span className={`rounded px-1.5 py-0.5 text-[11px] font-bold text-white ${catchUp ? "bg-sky-600" : "bg-primary-600"}`}>{first?.label ?? "Batch"}</span>
          <b className={catchUp ? "text-sky-900" : "text-primary-900"}>{k}</b>
          <span className="text-foreground-700">{starts.length ? `${fmtD(starts[0])} – ${fmtD(ends[ends.length - 1] ?? null)}` : ""} · {list.length} unit{list.length === 1 ? "" : "s"}</span></span>}
    </td></tr>;
  };
  return <section className="mb-4 overflow-hidden rounded-lg border border-background-200" aria-label="Full calendar">
    <div className="space-y-2 border-b border-background-200 bg-background-100 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-foreground-900">Progress</h3>
        <span className="text-sm text-foreground-800"><b className="text-green-800">{done} of {total}</b> units finished · <b className="text-primary-800">{total - done}</b> remaining
          {nyc ? <> ({nyc} to redo after NYC)</> : null}{count("missing") ? <> · <b className="text-red-700">{count("missing")}</b> without a class</> : null}</span>
        {ro ? null : <Link to="/admin/assessments?tab=office-use" className="text-xs font-semibold text-primary-700 hover:underline" data-testid="office-use-queue-link">Office use queue</Link>}
        <span className="ml-auto text-xs text-foreground-600">{cal.calendar.toUpperCase()} calendar{next ? <> · next: <b>{next.code}</b> from {fmtD(next.start)}</> : null}</span>
      </div>
      <PhaseProgress units={cal.units} />
    </div>
    {error ? <p role="alert" className="m-2 rounded bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
    <div className="flex flex-wrap items-center gap-2 border-b border-background-200 px-3 py-2">
      <div role="group" aria-label="View" className="inline-flex overflow-hidden rounded-md border border-background-300 text-xs font-semibold">
        {([[true, "By batch"], [false, "By date"]] as const).map(([v, label]) => <button key={label} type="button" aria-pressed={byBatch === v} onClick={() => setByBatch(v)}
          className={`px-2.5 py-1 ${byBatch === v ? "bg-primary-600 text-white" : "bg-white text-foreground-700 hover:bg-background-100"}`}>{label}</button>)}
      </div>
      {/* // rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): catch-up offered only for the units a deferred student missed; the database checks it. No configurable value. */}
      {!ro && cal.intake && remaining.some((u) => cuEligible(u.unitId)) ? <button type="button" onClick={() => setNewCatchUp(true)} className="ml-auto rounded-md border border-primary-300 bg-white px-2 py-0.5 text-xs font-semibold text-primary-700 hover:bg-primary-50">
        <i className="ri-add-line" aria-hidden="true" /> New catch-up batch…</button> : null}
    </div>
    <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm">
      {/* // rule-policy: technical enrolment-unit-status 2026-12-02 owner (ENROLMENT-UNIT-STATUS): status shown only, read from the database; no configurable value. */}
      <thead className="text-[11px] uppercase text-foreground-500"><tr><th className="px-3 py-1.5">#</th><th className="px-3 py-1.5">Unit</th><th className="px-3 py-1.5">Status</th><th className="px-3 py-1.5">Result</th><th className="px-3 py-1.5">Attempts</th><th className="px-3 py-1.5">Dates</th><th className="px-3 py-1.5">Next cycle (master calendar)</th><th className="px-3 py-1.5" /><th className="px-3 py-1.5">Assessment</th></tr></thead>
      <tbody>{ordered.map((u, i) => <Fragment key={u.unitId}>
        {i === 0 && finished.length ? <tr className="bg-green-50"><td colSpan={10} className="px-3 py-1.5 text-xs font-semibold text-green-800">Finished ({finished.length})</td></tr> : null}
        {byBatch ? (i >= finished.length && (i === finished.length || keyOf(ordered[i - 1]) !== keyOf(u)) ? groupHead(keyOf(u)) : null)
          : i === finished.length && remaining.length ? <tr className="bg-primary-50"><td colSpan={10} className="px-3 py-1.5 text-xs font-semibold text-primary-800">Remaining ({remaining.length}), in date order</td></tr> : null}
        <tr className="border-t border-background-100 align-top">
        <td className="px-3 py-2 tabular-nums text-foreground-500">{u.state === "finished" ? <i className="ri-check-line text-green-700" aria-label="Finished" /> : i - finished.length + 1}</td>
        <td className="px-3 py-2">{ro ? <button type="button" onClick={() => togglePlan(u.unitId)} aria-expanded={planOpen.has(u.unitId)} data-testid="unit-plan-toggle"
            className="flex items-start gap-1.5 text-left hover:text-primary-700">
            {/* // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value. */}
            <span className="mt-0.5 rounded-md border border-background-200 p-1 leading-none text-foreground-700"><i className={planOpen.has(u.unitId) ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"} aria-hidden="true" /></span>
            <span><b>{u.code}</b><span className="block text-xs text-foreground-500">{u.name}</span><span className="block text-[11px] font-semibold text-primary-700">{planOpen.has(u.unitId) ? "Hide class days" : "Show class days"}</span></span></button>
          : <><b>{u.code}</b><div className="text-xs text-foreground-500">{u.name}</div></>}</td>
        <td className="px-3 py-2">{u.state === "finished"
          ? <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${TONE.finished}`}>{u.label}</span>
          : <><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${stage(u).c}`}>{stage(u).t}</span>
            {u.nyc && stage(u).t !== "Redo (NYC)" ? <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">NYC</span> : null}
            {u.state === "placed" ? <div className="mt-0.5 text-[11px] text-foreground-500">{u.label}</div> : null}</>}
          <OfficeUseLine row={office[u.unitId]} />
          {/* // rule-policy: technical unit-status-codes 2026-12-02 owner (UNIT-STATUS-IN-STATUS): the unit status shown with the stage; the database checks every change; no configurable value. */}
          {/* UNIT-STATUS-IN-STATUS (owner, 2026-12-02: "make Status and Unit status the same column, with its colour, a drop-down an admin can edit") */}
          {/* // rule-policy: technical unit-status-codes 2026-12-02 owner (UNIT-STATUS-CODES): status drop-down; the database checks every change; no configurable value. */}
          <div data-testid="unit-avetmiss-status">{!unitStatus[u.unitId] ? "—" : !unitStatus[u.unitId].unitRow || !unitStatus[u.unitId].intakeId
          ? (ro ? null : <div className="mt-1 text-[11px] text-foreground-500">No unit row yet</div>)
          : ro ? (unitStatus[u.unitId].avetmiss ? <span className={`mt-1 inline-block rounded-md border border-l-4 px-1.5 py-0.5 text-xs font-semibold ${STATUS_TONE[unitStatus[u.unitId].avetmiss ?? ""] ?? "border-background-300 bg-white text-foreground-700"}`}>{unitStatus[u.unitId].avetmissLabel ?? unitStatus[u.unitId].avetmiss}</span> : null)
          /* // rule-policy: technical enrolment-unit-status 2026-12-02 owner (ENROLMENT-UNIT-STATUS-EDIT): status drop-down; the database checks every change; no configurable value. */
          : <select aria-label={`Status of ${u.code}`} disabled={statusBusy === u.unitId} value={unitStatus[u.unitId].avetmiss ?? ""} onChange={(e) => void saveStatus(u.unitId, e.target.value)}
              className={`mt-1 block w-56 rounded-md border border-l-4 px-1.5 py-1 text-xs font-semibold disabled:opacity-50 ${STATUS_TONE[unitStatus[u.unitId].avetmiss ?? ""] ?? "border-background-300 border-l-background-300 bg-white text-foreground-700"}`}>
              {/* // rule-policy: technical unit-status-auto 2026-12-02 owner (UNIT-STATUS-AUTO): Auto / Manual and Back to automatic; the database decides; no configurable value. */}
              {unitStatus[u.unitId].manual ? <option value="__auto">↺ Back to automatic</option> : null}
              <option value="">No status yet</option>
              {/* // rule-policy: technical enrolment-unit-status 2026-12-02 owner (ENROLMENT-UNIT-STATUS-EDIT): status drop-down; the database checks every change; no configurable value. */}
              {avetmissOptions(codes, "outcome", unitStatus[u.unitId].avetmiss).filter((c) => c.is_active).map((c) => <option key={c.code} value={c.code}>{statusText(c.code, c.label)}</option>)}
              {avetmissOptions(codes, "outcome", unitStatus[u.unitId].avetmiss).some((c) => !c.is_active) ? <optgroup label="Deprecated">
                {/* // rule-policy: technical unit-status-codes 2026-12-02 owner (UNIT-STATUS-CODES): display of the outcome list; the database checks every change; no configurable value. */}
                {avetmissOptions(codes, "outcome", unitStatus[u.unitId].avetmiss).filter((c) => !c.is_active).map((c) => <option key={c.code} value={c.code}>{statusText(c.code, c.label)}</option>)}</optgroup> : null}
            </select>}
            {/* // rule-policy: technical unit-status-auto 2026-12-02 owner (UNIT-STATUS-AUTO): Auto / Manual and Back to automatic; the database decides; no configurable value. */}
            {unitStatus[u.unitId]?.unitRow && !ro ? <span className={`mt-0.5 inline-block rounded px-1.5 text-[10px] font-semibold uppercase ${unitStatus[u.unitId].manual ? "bg-violet-100 text-violet-900" : "bg-background-100 text-foreground-600"}`}
              title={unitStatus[u.unitId].manual ? "Set by hand: the automatic rules leave it alone" : "Kept up to date by the automatic rules"}>{unitStatus[u.unitId].manual ? "Manual" : "Auto"}</span> : null}</div></td>
        <td className="px-3 py-2 text-xs">{resultOf(u.unitId, u.outcomeCode)}</td>
        <td className="px-3 py-2 tabular-nums">{attemptsOf(u.unitId) ?? sched.get(u.unitId)?.attempts ?? "—"}
          {(unitAttempts[u.unitId] ?? []).map((t) => <div key={t.id} className="mt-1" title={`${t.title} · attempt ${t.attemptNo}`}>
            <AttemptPdfButton attemptId={t.id} state={t.state} compact fileStem={u.code} /></div>)}</td>
        <td className="px-3 py-2 text-xs">{u.state === "finished" ? <>{u.resultDate ? <>Result {fmtD(u.resultDate)}</> : "—"}
            {ro ? null : <button type="button" className="ml-1 font-semibold text-primary-700 hover:underline" onClick={() => { setError(""); setFixing(fixing?.unitId === u.unitId ? null : { unitId: u.unitId, code: u.code, start: "", end: (u.resultDate ?? "").slice(0, 10), reason: "" }); }}>Edit dates</button>}</>
          : u.state === "placed" ? <>{fmtD(u.start)} – {fmtD(u.end)}<div className="text-foreground-500">{u.batch}</div>
            {/* UNIT-CYCLE-LABEL (owner, 2026-12-04: "show 1st and 2nd cycle"): which run of the master calendar (or PreReq calendar) this placement is */}
            {/* // rule-policy: technical unit-cycle-label 2026-12-04 owner (UNIT-CYCLE-LABEL): the master calendar cycle a placement belongs to, shown only; no configurable value. */}
            {(() => { const cy = master[u.unitId]?.find((r) => r.start === u.start)?.cycle; return cy ? <span className={`mt-0.5 inline-block rounded px-1.5 text-[10px] font-semibold uppercase ${cy === 1 ? "bg-primary-100 text-primary-800" : "bg-violet-100 text-violet-900"}`} data-testid="unit-cycle">{ordinal(cy)} cycle</span> : null; })()}</> : "—"}
          <ExtensionLine rows={extensionRows} unitId={u.unitId} unitEnd={u.end ?? u.nextEnd} /></td>
        {/* // rule-policy: technical next-cycle-move 2026-12-04 owner (NEXT-CYCLE-MOVE): next run from the master calendar after the current batch, move there, Start return only for the deferred units; no configurable value. */}
        <td className="px-3 py-2 text-xs" data-testid="unit-next-cycle">{u.state === "finished" ? "—" : !ro && preUnits.has(u.unitId) ? (() => {
          // PreReq: every cycle ahead in a drop-down; choosing one moves the student to that run (the course starts with it)
          // rule-policy: technical next-cycle-move 2026-12-04 owner (NEXT-CYCLE-MOVE): next run from the master calendar after the current batch, move there, Start return only for the deferred units; no configurable value.
          const ahead = (master[u.unitId] ?? []).filter((c) => c.start >= todayIso && c.start !== u.start);
          return ahead.length ? <select aria-label={`Prerequisite cycle for ${u.code}`} className="w-48 rounded-md border border-background-300 bg-white px-1.5 py-1 text-xs" disabled={busy || ended}
            value="" onChange={(e) => { const c = ahead.find((x) => x.start === e.target.value); if (c) void moveToCycle(u, c); }} data-testid="unit-prereq-cycle">
            <option value="">{u.start ? "Move to another cycle…" : "Choose the cycle…"}</option>
            {ahead.map((c) => <option key={c.start} value={c.start}>{c.cycle ? `Cycle ${c.cycle} · ` : ""}{fmtD(c.start)} – {fmtD(c.end)}</option>)}
          </select> : <span className="text-foreground-500">No PreReq cycle ahead</span>;
        // rule-policy: technical two-cycles-only 2026-12-07 owner (TWO-CYCLES-ONLY): a unit is in its current cycle (its first regular placement) or the next cycle of the master calendar, nowhere else; no configurable value.
        })() : (() => { const n = nextRun(u); if (n && u.start === n.start) return <span className="font-semibold text-violet-900">In the next cycle{n.cycle ? ` (Cycle ${n.cycle})` : ""}</span>; return n ? <>{fmtD(n.start)} – {fmtD(n.end)}{n.cycle ? <div className="text-foreground-500">Cycle {n.cycle}</div> : null}{u.start && n.start < u.start ? <div className="font-semibold text-green-700">Sooner than now</div> : null}</> : <span className="text-foreground-500">Not in the master calendar ahead</span>; })()}</td>
        {/* ONE-BUTTON (owner, 2026-12-01): one action per unit; Change… opens Regular, the other batches and a catch-up batch of its own */}
        {/* CHANGE-EVERY-UNIT (owner, 2026-12-02: "allow it to change also"): every unit not finished has Change… (replaces SAME-AS-MASTER of 2026-12-01). */}
        {/* // rule-policy: technical next-cycle-move 2026-12-04 owner (NEXT-CYCLE-MOVE): next run from the master calendar after the current batch, move there, Start return only for the deferred units; no configurable value. */}
        <td className="px-3 py-2 text-right">{ro || u.state === "finished" || ended ? null : <div className="flex flex-col items-end gap-1">
          {paused && pausedUnit(u) ? <button type="button" className={`${btn} whitespace-nowrap`} onClick={() => onStartReturn?.()}>Start return</button>
            // CHANGE-CURRENT-NEXT-CYCLE (owner, 2026-12-07: "remove Move to next batch completely"): Change… is the one action
            : <>
              {/* // rule-policy: technical next-cycle-move 2026-12-04 owner (NEXT-CYCLE-MOVE): next run from the master calendar after the current batch, move there, Start return only for the deferred units; no configurable value. */}
              {paused ? null : <button type="button" className={`${btn} whitespace-nowrap`} disabled={busy} onClick={() => openPick(u.unitId)}>Change…</button>}</>}</div>}</td>
        {/* // rule-policy: technical enrolment-unit-status 2026-12-02 owner (ENROLMENT-UNIT-STATUS): status shown only, read from the database; no configurable value. */}
        {/* ENROLMENT-UNIT-STATUS (owner, 2026-12-02): the unit's assessment status, the days SLIT delivered to the student, and its AVETMISS status */}
        <td className="px-3 py-2 text-xs" data-testid="unit-assessment-status">{unitAssessment[u.unitId]
          // rule-policy: technical assessment-panel 2026-12-04 owner (ASSESSMENT-PANEL): the assessment as a drawer over the screen and its links; fixed layout, no configurable value.
          ? <button type="button" className="text-left font-semibold text-primary-700 hover:underline" title={`Open ${unitAssessment[u.unitId].title}`} onClick={() => setOpenAssessment(unitAssessment[u.unitId])} data-testid="unit-assessment-open">{unitStatus[u.unitId]?.assessment ?? "Open"}</button>
          : unitStatus[u.unitId]?.assessment ?? "—"}
          {/* // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value. */}
          {!ro && studentId ? <AssessmentWindowCell items={asmWindows[u.unitId] ?? []} studentId={studentId} studentName={qualification?.studentName ?? "Student"}
            unitStart={u.start} unitEnd={u.end} canChange onChanged={() => { void reloadAsmWindows(); onChanged("Assessment dates saved."); }} />
            /* // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value. */
            : ro ? <UnitAssessments items={myAsm.byCode[u.code] ?? []} onOpen={myAsm.open} /> : null}</td>
      </tr>
      {/* // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): the student's units with their class days; fixed layout, no configurable value. */}
      {ro && planOpen.has(u.unitId) ? <tr className="border-b border-background-200 bg-primary-50/30"><td colSpan={10} className="p-0">
        <div className="sticky left-0 w-[min(100%,calc(100vw-2rem))] px-3 py-3 sm:w-auto sm:max-w-[calc(100vw-4rem)]">
          <UnitWeekPlan code={u.code} start={u.start ?? null} end={u.end ?? null} batch={u.batch} /></div></td></tr> : null}
      {fixing?.unitId === u.unitId ? <tr className="bg-amber-50"><td colSpan={10} className="px-3 py-3 text-sm">
        <div className="flex flex-wrap items-end gap-3">
          <p className="basis-full font-semibold text-foreground-900">Correct the dates of {u.code} <span className="font-normal text-foreground-600">(reported to NCVER as the unit's start and end; the result itself does not change)</span></p>
          <label className="text-xs font-medium text-foreground-700">Start<input type="date" className="mt-1 block rounded-md border border-background-300 px-2 py-1 text-sm" value={fixing.start} max={fixing.end || today} onChange={(e) => setFixing({ ...fixing, start: e.target.value })} /><span className="block text-[11px] text-foreground-500">Empty: keep it</span></label>
          <label className="text-xs font-medium text-foreground-700">End (result date)<input type="date" className="mt-1 block rounded-md border border-background-300 px-2 py-1 text-sm" value={fixing.end} min={fixing.start || undefined} max={today} onChange={(e) => setFixing({ ...fixing, end: e.target.value })} /></label>
          <label className="min-w-[16rem] flex-1 text-xs font-medium text-foreground-700">Why<input className="mt-1 block w-full rounded-md border border-background-300 px-2 py-1 text-sm" value={fixing.reason} placeholder="e.g. Marked on the wrong day" onChange={(e) => setFixing({ ...fixing, reason: e.target.value })} /></label>
          <button type="button" className={btn} onClick={() => setFixing(null)}>Cancel</button>
          <button type="button" disabled={busy || !fixing.end || fixing.reason.trim().length < 3} onClick={() => void saveDates()} className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : "Save dates"}</button>
        </div></td></tr> : null}
</Fragment>)}</tbody>
    </table></div>
    {myAsm.drawer}
    {openAssessment ? <AssessmentPanel id={openAssessment.id} name={openAssessment.title} tab="assignments" onClose={() => setOpenAssessment(null)} /> : null}
    {away ? <div className={`border-t border-background-200 px-3 py-2 text-sm ${ended ? "bg-background-100 text-foreground-800" : "bg-red-50 text-red-900"}`} role="status" data-testid="enrolment-status-banner">
      <b className="capitalize">{status}</b>{openPause ? <> since {fmtD(openPause.start)} · {openPause.expectedReturn ? `expected back ${fmtD(openPause.expectedReturn)}` : "no return date yet"}{openPause.reason ? ` · ${openPause.reason}` : ""}</> : null}
      {ended ? ". The remaining units are not attended." : ro ? ". Classes in this time are missed: the college arranges how you catch them up." : ". Classes in this time are missed: each unit below shows what was missed; use Move to batch… or Catch up missed hours… to place it again."}
    </div> : null}
    {missed && missed.pauses.length ? <div className="border-t border-background-200" data-testid="enrolment-missed">
      {/* DEFERRED-VIEW (owner, 2026-12-01: "fix the UI of the deferred hours shown in yellow, like the regular calendar"): the same table as the calendar */}
      <div className="flex flex-wrap items-center gap-2 bg-background-100 px-3 py-2">
        <h3 className="text-sm font-semibold text-foreground-900">Missed while {missed.pauses[0].kind === "deferral" ? "deferred" : "suspended"}</h3>
        <span className="text-sm text-foreground-800"><b className="text-red-700">{missed.unitsMissed}</b> unit{missed.unitsMissed === 1 ? "" : "s"} · <b>{missed.missedClasses}</b> classes · <b className="text-red-700">{hrs(missed.missedHours)}</b></span>
        <span className="ml-auto text-xs text-foreground-600">{missed.pauses.map((p) => `${p.kind === "deferral" ? "Deferred" : "Suspended"} ${fmtD(p.start)} – ${p.actualReturn ? `returned ${fmtD(p.actualReturn)}` : p.expectedReturn ? `back ${fmtD(p.expectedReturn)}` : "no return date yet"}`).join(" · ")}</span>
      </div>
      {missed.units.some((m) => m.missedClasses > 0) ? <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm">
        <thead className="text-[11px] uppercase text-foreground-500"><tr><th className="px-3 py-1.5">Unit</th><th className="px-3 py-1.5">Batch and dates</th><th className="px-3 py-1.5">Missed classes</th>
          <th className="px-3 py-1.5">Hours missed</th><th className="px-3 py-1.5">Still in class</th><th className="px-3 py-1.5">Catch-up</th></tr></thead>
        <tbody>{missed.units.filter((m) => m.missedClasses > 0).map((m) => { const u = cal.units.find((x) => x.unitId === m.unitId); return <tr key={m.unitId} className="border-t border-background-100 align-top">
          <td className="px-3 py-2"><b>{m.code}</b><div className="text-xs text-foreground-500">{m.name}</div></td>
          <td className="px-3 py-2 text-xs">{m.batch ? <>{fmtD(m.start)} – {fmtD(m.end)}<div className="text-foreground-500">{m.batch}</div></> : "—"}</td>
          <td className="px-3 py-2 text-xs">{m.gap === "full" ? <span className="rounded-full bg-red-100 px-2 py-0.5 font-semibold text-red-800">All {m.missedClasses}</span> : <>{m.missedClasses} of {m.classes}<div className="text-foreground-500">{fmtD(m.missedFrom)} – {fmtD(m.missedTo)}</div></>}</td>
          <td className="px-3 py-2"><b className="text-red-700">{hrs(m.missedHours)}</b>{m.unitHours ? <div className="text-xs text-foreground-500">of the unit's {hrs(m.unitHours)}</div> : null}</td>
          <td className="px-3 py-2 text-xs">{hrs(Number(m.hours) - Number(m.missedHours))}</td>
          <td className="px-3 py-2 text-xs">{u?.batchType === "catch_up" ? <span className="rounded-full bg-green-100 px-2 py-0.5 font-semibold text-green-800">In catch-up {fmtD(u.start)} – {fmtD(u.end)}</span>
            : u && u.state !== "finished" && !ro ? <select aria-label={`Missed classes of ${m.code}`} className={input} value={stay[m.unitId] ? "stay" : "catchup"} onChange={(e) => setStay((x) => ({ ...x, [m.unitId]: e.target.value === "stay" }))}>
                <option value="catchup">Include in catch-up</option><option value="stay">Stay in Regular</option></select> : null}</td>
        </tr>; })}</tbody></table>
        {(() => {
          // CATCH-UP-CONSOLIDATE (owner, 2026-12-01): the units kept for catch-up go together into ONE catch-up batch of the intake
          const todo = missed.units.filter((m) => m.missedClasses > 0 && !stay[m.unitId] && cal.units.some((x) => x.unitId === m.unitId && x.state !== "finished" && x.batchType !== "catch_up"));
          const total = todo.reduce((t, m) => t + Number(m.missedHours), 0);
          return todo.length && !ro ? <div className="flex flex-wrap items-center gap-2 border-t border-background-100 px-3 py-2 text-sm">
            <span><b>{todo.length}</b> unit{todo.length === 1 ? "" : "s"} · <b>{hrs(total)}</b> to catch up in one batch; the others stay in Regular.</span>
            {/* MISSED-WEEK (owner, 2026-12-02: "if the student is deferred, the same view to make a catch-up batch for the missed units"): a paused
                student is placed only once back (only an active enrolment is allocated), so the Return wizard opens: its catch-up step has the same
                Monday to Friday week; after the return the week popup opens with these units. */}
            {paused ? <button type="button" className={`${btn} ml-auto border-primary-600 bg-primary-600 text-white hover:bg-primary-700`} onClick={() => onStartReturn?.()}>Make one catch-up batch… (with the return)</button>
              : cal.intake ? <button type="button" className={`${btn} ml-auto border-primary-600 bg-primary-600 text-white hover:bg-primary-700`} disabled={busy} onClick={() => setConsolidating(todo.map((m) => m.unitId))}>Make one catch-up batch…</button> : null}
          </div> : null;
        })()}
      </div> : <p className="px-3 py-2 text-xs text-foreground-600">No class of a remaining unit falls in the pause.</p>}
    </div> : null}
    {consolidating && cal.intake && missed ? <NewCatchUpDialog enrolmentId={enrolmentId} groupId={cal.intake.id} initial={consolidating}
      units={missed.units.filter((m) => consolidating.includes(m.unitId)).map((m) => ({ unitId: m.unitId, code: m.code, name: m.name }))}
      onClose={() => setConsolidating(null)} onDone={(msg) => { setConsolidating(null); onChanged(msg); }} /> : null}
    {/* CHANGE-POPUP (owner, 2026-12-02: "make it a popup so it is clear"): Change… opens over the page. */}
    {picking ? (() => {
      const u = cal.units.find((x) => x.unitId === picking);
      if (!u) return null;
      return <Modal open title={`Change ${u.code}`} width="max-w-2xl" onClose={() => setPicking(null)}>
        <div className="text-sm" data-testid="unit-batch-options">
        {(() => {
          const others = (opts ?? []).filter((o) => !o.current);
          // CHANGE-CURRENT-NEXT-CYCLE (owner, 2026-12-07: "a unit can only go to the next cycle, 2nd to Cycle 3, Cycle 3 to Cycle 1; Change means
          // changing between only the current and the next cycle, not anywhere else"): the next cycle is the master calendar's next run (nextRun).
          // rule-policy: technical change-current-next-cycle 2026-12-07 owner (CHANGE-CURRENT-NEXT-CYCLE): a unit changes only between its current cycle and the next cycle of the master calendar; no configurable value.
          const nextCycle = u.label === "Regular" && !preUnits.has(u.unitId) ? nextRun(u) : null;
          // rule-policy: technical two-cycles-only 2026-12-07 owner (TWO-CYCLES-ONLY): a unit is in its current cycle (its first regular placement) or the next cycle of the master calendar, nowhere else; no configurable value.
          const homeR = u.label === "Regular" && !preUnits.has(u.unitId) ? homeRun(u) : null;
          const inNext = !!nextCycle && u.start === nextCycle.start;
          const curCycle = homeR?.cycle ?? master[u.unitId]?.find((r) => r.start === u.start)?.cycle ?? null;
          const nowCycle = master[u.unitId]?.find((r) => r.start === u.start)?.cycle ?? null;
          // rule-policy: technical previous-cycle 2026-12-07 owner (PREVIOUS-CYCLE): a unit may also go to the cycle before its current one when that run has not started; no configurable value.
          const prevR = u.label === "Regular" && !preUnits.has(u.unitId) ? prevRun(u) : null;
          const inPrev = !!prevR && u.start === prevR.start;
          // a catch-up batch only for a unit a deferral made the student miss (CATCH-UP-DEFERRED-ONLY); no other batch is offered
          // rule-policy: technical change-current-next-cycle 2026-12-07 owner (CHANGE-CURRENT-NEXT-CYCLE): a unit changes only between its current cycle and the next cycle of the master calendar; no configurable value.
          const catchUps = cuEligible(u.unitId) ? others.filter((o) => o.type === "catch_up") : [];
          const choice = "flex w-full flex-wrap items-center justify-between gap-2 rounded-md border border-background-200 bg-white px-3 py-2 text-left hover:border-primary-400 disabled:opacity-50";
          return <div className="max-w-2xl space-y-2">
            <div className="flex items-center justify-between gap-2">
              {/* // rule-policy: technical change-popup 2026-12-02 owner (CHANGE-POPUP): the unit and its missed hours, shown only; no configurable value. */}
              <p className="font-semibold text-foreground-900">{u.name}{missOf(u.unitId) ? <span className="font-normal text-red-700"> · {hrs(missOf(u.unitId)!.missedHours)} missed</span> : null}</p>
            </div>
            {/* // rule-policy: technical change-current-next-cycle 2026-12-07 owner (CHANGE-CURRENT-NEXT-CYCLE): a unit changes only between its current cycle and the next cycle of the master calendar; no configurable value. */}
            <p className="rounded-md bg-background-100 px-3 py-2 text-xs">Current cycle: <b>{homeR && (inNext || inPrev) ? `Cycle ${homeR.cycle ?? "—"} · ${fmtD(homeR.start)} – ${fmtD(homeR.end)}`
              : u.state === "placed" ? `${curCycle ? `Cycle ${curCycle} · ` : ""}${u.label} · ${fmtD(u.start)} – ${fmtD(u.end)}` : "not in a class"}</b>
              {inPrev ? <span className="block">Now in the previous cycle: <b>{nowCycle ? `Cycle ${nowCycle} · ` : ""}{fmtD(u.start)} – {fmtD(u.end)}</b></span> : null}
              {inNext ? <span className="block">Now in the next cycle: <b>{nowCycle ? `Cycle ${nowCycle} · ` : ""}{fmtD(u.start)} – {fmtD(u.end)}</b></span> : null}</p>
            {opts === null ? <LoadingState variant="list" rows={3} label="Loading the options" /> : <>
              {u.regularStart && u.label !== "Regular" ? <button type="button" className={choice} disabled={busy} onClick={() => void toRegular(u.unitId, u.code, u.regularStart, u.regularEnd)}>
                <span><b>Back to Regular</b><span className="block text-xs text-foreground-600">{fmtD(u.regularStart)} – {fmtD(u.regularEnd)}</span></span><i className="ri-arrow-right-line" aria-hidden="true" /></button> : null}
              {/* // rule-policy: technical change-current-next-cycle 2026-12-07 owner (CHANGE-CURRENT-NEXT-CYCLE): a unit changes only between its current cycle and the next cycle of the master calendar; no configurable value. */}
              {/* // rule-policy: technical two-cycles-only 2026-12-07 owner (TWO-CYCLES-ONLY): a unit is in its current cycle (its first regular placement) or the next cycle of the master calendar, nowhere else; no configurable value. */}
              {/* // rule-policy: technical previous-cycle 2026-12-07 owner (PREVIOUS-CYCLE): a unit may also go to the cycle before its current one when that run has not started; no configurable value. */}
              {prevR && !inPrev ? <button type="button" className={choice} disabled={busy} onClick={() => { setPicking(null); void moveNext(u, prevR, "previous"); }} data-testid="unit-previous-cycle-move">
                <span><b>Move only {u.code} to the previous cycle{prevR.cycle ? ` (Cycle ${prevR.cycle})` : ""}</b><span className="block text-xs text-foreground-600">{fmtD(prevR.start)} – {fmtD(prevR.end)} · the other units keep their dates</span></span>
                <i className="ri-arrow-right-line" aria-hidden="true" /></button> : null}
              {inPrev && homeR && homeR.start >= todayIso ? <button type="button" className={choice} disabled={busy} onClick={() => { setPicking(null); void moveNext(u, homeR, "current"); }} data-testid="unit-current-cycle-move">
                <span><b>Move only {u.code} back to the current cycle{homeR.cycle ? ` (Cycle ${homeR.cycle})` : ""}</b><span className="block text-xs text-foreground-600">{fmtD(homeR.start)} – {fmtD(homeR.end)} · the other units keep their dates</span></span>
                <i className="ri-arrow-right-line" aria-hidden="true" /></button> : null}
              {inNext ? (homeR && homeR.start >= todayIso
                ? <button type="button" className={choice} disabled={busy} onClick={() => { setPicking(null); void moveNext(u, homeR, "current"); }} data-testid="unit-current-cycle-move-back">
                  <span><b>Move only {u.code} back to the current cycle{homeR.cycle ? ` (Cycle ${homeR.cycle})` : ""}</b><span className="block text-xs text-foreground-600">{fmtD(homeR.start)} – {fmtD(homeR.end)} · the other units keep their dates</span></span>
                  <i className="ri-arrow-right-line" aria-hidden="true" /></button>
                : <p className="text-xs text-foreground-500">The current cycle has already started, so {u.code} stays in the next cycle.</p>)
              : nextCycle ? <button type="button" className={choice} disabled={busy} onClick={() => { setPicking(null); void moveNext(u); }} data-testid="unit-next-cycle-move">
                {/* // rule-policy: technical change-one-unit 2026-12-07 owner (CHANGE-ONE-UNIT): the next-cycle move changes this one unit only; the other units keep their master calendar dates; no configurable value. */}
                <span><b>Move only {u.code} to the next cycle{nextCycle.cycle ? ` (Cycle ${nextCycle.cycle})` : ""}</b><span className="block text-xs text-foreground-600">{fmtD(nextCycle.start)} – {fmtD(nextCycle.end)} · the other units keep their master calendar dates</span></span>
                <i className="ri-arrow-right-line" aria-hidden="true" /></button>
                : u.label === "Regular" && !preUnits.has(u.unitId) ? <p className="text-xs text-foreground-500">No next cycle in the master calendar yet.</p> : null}
              {catchUps.map((o) => <button key={o.unitBatchId} type="button" className={choice} disabled={busy} onClick={() => void moveTo(u.code, o)}>
                <span><b>Join {o.batch}</b><span className="block text-xs text-foreground-600">Catch-up · {fmtD(o.start)} – {fmtD(o.end)} · {o.classes} classes, {hrs(o.hours)}{o.clashes ? ` · ${o.clashes} clash(es)` : ""}</span></span>
                <i className="ri-arrow-right-line" aria-hidden="true" /></button>)}
              {/* CATCH-UP-PER-UNIT (owner, 2026-12-02: "give this option next to each unit for full flexibility"): a new catch-up batch from this unit */}
              {/* // rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): catch-up offered only for the units a deferred student missed; the database checks it. No configurable value. */}
              {cal.intake && cuEligible(u.unitId) ? <button type="button" className={choice} disabled={busy} onClick={() => { setPicking(null); setNcSingle(false); setNcPick([u.unitId]); }}>
                {/* // rule-policy: technical catch-up-week 2026-12-02 owner (CATCH-UP-WEEK): hours and wording shown only; the database checks the batch. No configurable value. */}
                <span><b>Multiple unit catch-up batch…</b><span className="block text-xs text-foreground-600">This unit and others you add, back to back on a week of classes you choose (Monday to Friday, any free hours)</span></span>
                <i className="ri-arrow-right-line" aria-hidden="true" /></button> : null}
              {/* // rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): catch-up offered only for the units a deferred student missed; the database checks it. No configurable value. */}
              {cal.intake && cuEligible(u.unitId) ? <button type="button" className={choice} disabled={busy} onClick={() => { setPicking(null); setNcSingle(true); setNcPick([u.unitId]); }}>
                {/* // rule-policy: technical catch-up-week 2026-12-02 owner (CATCH-UP-WEEK): hours and wording shown only; the database checks the batch. No configurable value. */}
                <span><b>Single unit catch-up batch…</b><span className="block text-xs text-foreground-600">This unit only, on a week of classes you choose (Monday to Friday, any free hours)</span></span>
                <i className="ri-arrow-right-line" aria-hidden="true" /></button> : null}
            </>}
          </div>;
        })()}
        </div>
      </Modal>;
    })() : null}
    {(newCatchUp || ncPick) && cal.intake ? <NewCatchUpDialog enrolmentId={enrolmentId} groupId={cal.intake.id} initial={ncPick ?? undefined} single={ncSingle}
      // rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): catch-up offered only for the units a deferred student missed; the database checks it. No configurable value.
      units={remaining.filter((u) => (u.batchType !== "catch_up" || ncPick?.includes(u.unitId)) && cuEligible(u.unitId)).map((u) => ({ unitId: u.unitId, code: u.code, name: u.name }))}
      onClose={() => { setNewCatchUp(false); setNcPick(null); setNcSingle(false); }} onDone={(msg) => { setNewCatchUp(false); setNcPick(null); setNcSingle(false); onChanged(msg); }} /> : null}
    {moving && cal.intake ? <CatchUpDialog enrolmentId={enrolmentId} groupId={cal.intake.id} catchUpName="a catch-up batch of its own"
      unit={cal.units.find((x) => x.unitId === moving)!} onClose={() => setMoving(null)} onDone={(msg) => { setMoving(null); onChanged(msg); }} /> : null}
  </section>;
}

/** ASM-OFFICE-USE (owner 2026-12-01): a unit's office use on the Units tab: awaiting (links to the queue) or "Office use: initials, name, date". */
function OfficeUseLine({ row }: { row?: OfficeUseRow & { exception?: UnitException | null } }) {
  if (!row) return null;
  // UNIT-COMPLETION-EXCEPTIONS (owner 2026-12-02): a unit finished as an exception carries its badge (who, when, the dates entered)
  const x = row.exception;
  const badges = exceptionBadges(x);
  const fmtD = (d: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "—");
  const tip = x ? [`Confirmed by ${x.by ?? "—"} on ${fmtD(x.at)}`, x.startDate ? `start ${fmtD(x.startDate)}` : "", x.endDate ? `end ${fmtD(x.endDate)}` : "", x.location ? `location ${x.location}` : "", x.note ?? ""].filter(Boolean).join(" · ") : "";
  // rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): exception badges on the Units tab; no value of its own.
  if (row.status !== "awaiting" && badges.length) return <div className="mt-1 space-y-0.5" data-testid="unit-office-done">
    <div className="text-[11px] text-foreground-600">{doneLabel(row)}</div>
    {badges.map((b) => <span key={b} title={tip} className="mr-1 inline-block whitespace-nowrap rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-900" data-testid="unit-exception-badge">{b}</span>)}
  </div>;
  // rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): the unit's office-use status; no value of its own.
  return row.status === "awaiting"
    ? <Link to={`/admin/assessments?tab=office-use&officeUse=${row.id}`} className="mt-1 inline-block whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900 hover:underline" data-testid="unit-office-awaiting">{awaitingLabel(row)}</Link>
    : <div className="mt-1 text-[11px] text-foreground-600" data-testid="unit-office-done">{doneLabel(row)}</div>;
}

/** ASM-EXTENSION-SHOW (owner 2026-12-03): "Assessment extended to dd/mm/yyyy" under the unit's dates, the reason on hover. Staff screens only. */
function ExtensionLine({ rows, unitId, unitEnd }: { rows: ExtensionSource[]; unitId: string; unitEnd: string | null }) {
  const e = unitExtension(rows, unitId, unitEnd);
  if (!e) return null;
  const { text, hover } = extensionLabel(e, rows.filter((r) => r.unitId === unitId).length > 1);
  return <div className="mt-1 inline-flex cursor-help items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-900" title={hover} data-testid="unit-assessment-extended">
    <i className="ri-time-line" aria-hidden="true" />{text}<span className="sr-only"> ({hover})</span></div>;
}
