import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import SearchableSelect from "@/components/ui/SearchableSelect";
import StudentFeesPanel from "@/components/finance/StudentFeesPanel";
import AxcelerateRecordImport from "@/components/axcelerate/AxcelerateRecordImport";
import { supabase } from "@/pages/admin/lib/supabase";
import { Modal } from "@/pages/admin/components/ui";
import { rto, rtoFlow, type LocationRooms, type StaffOption } from "@/pages/admin/lib/rto";
import { ChangeStatusDialog, CloseTaskDialog, DatesDialog, PersonalDocuments, QualificationHistory, TasksCard, UndoDialog, UploadDialog } from "@/pages/admin/components/QualificationRecord";
import { copyPendingDocuments, DOCUMENT_KIND_LABELS, formatQualificationDate, getQualification, listQualifications, openQualificationDocument,
  openQualificationTasks, qualificationTone, type OpenQualificationTask, type QualificationDetail, type QualificationRow, type QualificationTask } from "@/lib/qualification";

interface Row {
  id: string; status: string; label: string; type: string; studentId: string; studentName: string | null; studentNumber: string | null; email: string | null; usi: string | null;
  courseId: string; courseCode: string | null; courseName: string | null; homeCohortId: string | null; homeCohort: string | null; startDate: string | null; expectedEnd: string | null;
  agentId: string | null; agentName: string | null; applicationId: string | null; applicationReference: string | null; openTasks: number; problems: number; unitsDone: number; unitsTotal: number;
  qualification?: QualificationRow;
  onCatchUp?: boolean; pause?: { kind: "suspension" | "deferral"; start: string; expectedReturn: string | null } | null; outsidePending?: number;
}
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
type Tab = "units" | "details" | "documents" | "cohort" | "fees" | "history";

// rule-policy: technical qualification-filters The workspace displays tasks and statuses raised by the server.
const TASK_FILTERS = [
  { id: "place", kind: "place_manually", label: "Needs placement" },
  { id: "prisms", kind: "prisms_report", label: "PRISMS to report" },
] as const;

const TILES = [
  { id: "tentative", label: "Pending" }, { id: "active", label: "In progress" }, { id: "deferred", label: "Deferred" }, { id: "suspended", label: "Suspended" },
  { id: "withdrawn", label: "Withdrawn" }, { id: "completed", label: "Completed" }, { id: "problems", label: "Needs attention" },
] as const;
const UNIT_STATUS: Record<string, { label: string; cls: string }> = {
  completed: { label: "Competent", cls: "bg-green-100 text-green-800" }, recognised: { label: "CT / RPL", cls: "bg-purple-100 text-purple-800" },
  in_progress: { label: "In progress", cls: "bg-blue-100 text-blue-800" }, scheduled: { label: "Planned", cls: "bg-primary-100 text-primary-800" },
  not_yet_competent: { label: "NYC", cls: "bg-amber-100 text-amber-800" }, withdrawn: { label: "Withdrawn", cls: "bg-background-200 text-foreground-600" }, not_scheduled: { label: "Not placed", cls: "bg-red-100 text-red-800" },
  paused: { label: "Paused", cls: "bg-background-200 text-foreground-700" },
};
const KIND: Record<string, string> = {
  no_prerequisite_batch: "No prerequisite batch", no_regular_batch: "No batch for this unit", no_catchup_batch: "Catch-up needed", capacity_full: "Batches full",
  student_conflict: "Timetable clash", break_review: "Break needs review", other: "Scheduling problem",
};
const ACTION_LABEL: Record<string, string> = { active: "Confirm / resume", deferred: "Defer", suspended: "Suspend", withdrawn: "Withdraw", completed: "Mark completed" };
const fmt = formatQualificationDate;
// MISSED-HOURS (owner, 2026-12-01): a catch-up is sized from the hours missed: one weekly class of from-to, weeks until the hours are made up.
const classHours = (from: string, to: string) => { const [a, b] = [from, to].map((t) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); }); return Math.max(0, (b - a) / 60); };
const catchUpEnd = (start: string, hours: number, from: string, to: string) => {
  const per = classHours(from, to);
  if (!start || !per || !hours) return start;
  const d = new Date(`${start}T00:00:00`); d.setDate(d.getDate() + Math.ceil(hours / per) * 7 - 1);
  return d.toISOString().slice(0, 10);
};
const hrs = (n: number | string | null | undefined) => `${Math.round(Number(n ?? 0) * 10) / 10} h`;
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");
const input = "w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm";
const btn = "rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold hover:bg-background-100 disabled:opacity-50";
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

// Both APIs return intake_enrolments IDs. The Qualifications list also includes archived records.
function mergeEnrolmentRows(enrolments: Row[], qualifications: QualificationRow[]): Row[] {
  const rows = new Map(enrolments.map((row) => [row.id, row]));
  for (const qualification of qualifications) {
    const existing = rows.get(qualification.id);
    rows.set(qualification.id, existing ? { ...existing, qualification } : {
      ...qualification, email: null, usi: null, homeCohortId: null, homeCohort: null, expectedEnd: qualification.endDate, agentId: null, agentName: null,
      problems: 0, unitsDone: 0, unitsTotal: 0, qualification,
    });
  }
  return [...rows.values()].sort((a, b) => (a.studentName ?? "").localeCompare(b.studentName ?? ""));
}

export default function EnrolmentsWorkspacePage() {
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

  // ENROLMENT-VIEW (owner, 2026-12-01: "looks cluttered, allow me to manage properly from here with a fantastic view"): one status bar, one
  // search with filters folded away, "action needed" chips, a list with progress, and the enrolment on the right.
  const total = rows?.length ?? 0;
  const activeFilters = [course, cohort, agent].filter(Boolean).length;
  const setStatus = (id: string) => updateFilter("status", status.length === 1 && status[0] === id ? "" : id);
  const STATUS_TABS = TILES.filter((t) => t.id !== "problems");
  const actionChips = [
    { id: "attention", label: "Needs attention", count: counts.problems ?? 0, on: attention, toggle: () => updateFilter("attention", attention ? "" : "1"), testid: undefined as string | undefined },
    ...TASK_FILTERS.map((f) => ({ id: f.id, label: f.label, count: tasks[f.kind]?.length ?? 0, on: task?.id === f.id, toggle: () => updateFilter("task", task?.id === f.id ? "" : f.id), testid: `filter-${f.id}` })),
  ];
  return (
    <div className="mx-auto max-w-[1440px] space-y-4 pb-12">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Learning Management</p>
          <h1 className="mt-1 font-heading text-3xl font-bold text-foreground-950">Qualification / Enrolment</h1>
          <p className="mt-1 text-sm text-foreground-600">{rows ? `${total} enrolment${total === 1 ? "" : "s"}` : "Loading…"} · every student's course, status, units and next step in one place.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/admin/applications" className={`${btn} inline-flex items-center gap-1.5`}><i className="ri-file-list-3-line" aria-hidden="true" /> Applications</Link>
          <AxcelerateRecordImport kind="students" label="Import from aXcelerate" onDone={() => void load()} />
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
      {waiting.length ? <section className="rounded-xl border border-amber-200 bg-amber-50 p-4">
        <h2 className="font-semibold text-amber-900">{task?.id === "place" ? "Waiting for placement" : "Open tasks linked to applications"}</h2>
        <ul className="divide-y divide-amber-200">{waiting.map((item) => <li key={item.id} data-testid="waiting-placement-item" className="space-y-1 py-2 text-sm">
          {item.studentId ? <Link className="font-semibold text-primary-700 hover:underline" to={`/admin/students/${item.studentId}`}>{item.studentName ?? "Student"}</Link> : <span>{item.studentName ?? "Student"}</span>}
          {item.applicationId ? <> · <Link className="text-primary-700 hover:underline" to={`/admin/applications/${item.applicationId}`}>{item.applicationReference ?? "Application"}</Link></> : null}
          <p className="text-foreground-600">{item.detail ?? item.title}{item.dueOn ? ` · due ${fmt(item.dueOn)}` : ""}</p>
        </li>)}</ul>
      </section> : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(300px,400px)_minmax(0,1fr)] lg:items-start">
        <div className={`overflow-hidden rounded-xl border border-background-200 bg-background-50 shadow-sm lg:sticky lg:top-4 ${selected ? "hidden lg:block" : ""}`}>
          <p className="border-b border-background-200 px-3 py-2 text-xs font-semibold text-foreground-500">{rows ? `${shown.length} shown` : "Loading…"}</p>
          <ul className="max-h-[calc(100vh-14rem)] divide-y divide-background-200 overflow-y-auto" aria-label="Enrolments">
            {shown.map((r) => {
              const next = new URLSearchParams(params);
              next.set("enrolment", r.id);
              next.delete("tab");
              const pct = r.unitsTotal ? Math.round((r.unitsDone / r.unitsTotal) * 100) : 0;
              const todo = r.problems + r.openTasks + (r.outsidePending ?? 0);
              return <li key={r.id}><Link to={{ search: `?${next}` }} aria-current={r.id === selected ? "true" : undefined}
                className={`flex w-full items-start gap-3 border-l-4 p-3 text-left ${r.id === selected ? "border-primary-500 bg-primary-50" : "border-transparent hover:bg-background-100"}`}>
                <span aria-hidden="true" className="mt-0.5 flex h-10 w-10 flex-none items-center justify-center rounded-full bg-primary-100 font-semibold text-primary-800">{initials(r.studentName ?? "")}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate font-semibold text-foreground-950">{r.studentName ?? "Unnamed student"}</span>
                    <span className={`flex-none rounded-full border px-2 py-0.5 text-[11px] font-semibold ${qualificationTone(r.status)}`}>{r.label}</span>
                  </span>
                  <span className="block truncate text-xs text-foreground-600">{r.courseCode ?? "—"} · {r.homeCohort ?? r.qualification?.intakeName ?? (r.startDate ? `starts ${fmt(r.startDate)}` : "No cohort")}</span>
                  {r.unitsTotal ? <span className="mt-1.5 flex items-center gap-2"><span className="h-1.5 flex-1 rounded-full bg-background-200"><span className="block h-1.5 rounded-full bg-primary-500" style={{ width: `${pct}%` }} /></span>
                    <span className="text-[11px] tabular-nums text-foreground-500">{r.unitsDone}/{r.unitsTotal}</span></span> : null}
                  {todo || r.onCatchUp || r.pause || r.qualification?.archived ? <span className="mt-1.5 flex flex-wrap gap-1">
                    {todo ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-800">{todo} to do</span> : null}
                    {r.pause ? <span className="rounded-full bg-background-200 px-2 py-0.5 text-[11px] font-semibold text-foreground-700">{r.pause.expectedReturn ? `Back ${fmt(r.pause.expectedReturn)}` : "Paused"}</span> : null}
                    {r.onCatchUp ? <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800">On catch-up</span> : null}
                    {r.qualification?.archived ? <span className="rounded-full bg-background-200 px-2 py-0.5 text-[11px] text-foreground-600">Archived</span> : null}
                  </span> : null}
                </span>
              </Link></li>;
            })}
            {!rows ? <li className="p-6 text-center text-sm text-foreground-500">Loading enrolments…</li> : null}
            {rows && !shown.length ? <li className="p-8 text-center text-sm text-foreground-500"><i className="ri-search-eye-line mb-1 block text-2xl" aria-hidden="true" />No enrolments match.</li> : null}
          </ul>
        </div>
        {selected ? <div className="min-w-0">
          <button type="button" className={`${btn} mb-3 lg:hidden`} onClick={() => {
            const next = new URLSearchParams(params);
            next.delete("enrolment");
            next.delete("tab");
            setParams(next, { replace: true });
          }}><i className="ri-arrow-left-line" aria-hidden="true" /> Back to enrolments</button>
          <EnrolmentDetail key={selected} id={selected} row={current} onChanged={load} />
        </div> :
          <div className="flex min-h-[320px] flex-col items-center justify-center rounded-xl border border-dashed border-background-300 bg-background-50 p-8 text-center text-sm text-foreground-500">
            <i className="ri-user-search-line mb-2 text-4xl text-foreground-300" aria-hidden="true" />
            <p className="font-semibold text-foreground-700">Choose a student</p>
            <p className="mt-1 max-w-sm">See their units, details, documents, cohort / intake, fees and history, and change their status from one place.</p>
          </div>}
      </div>
    </div>
  );
}

function EnrolmentDetail({ id, row, onChanged }: { id: string; row?: Row; onChanged: () => Promise<void> }) {
  const [params, setParams] = useSearchParams();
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
  const [menu, setMenu] = useState(false);
  const copyStarted = useRef(false);
  const detailRequest = useRef(0);
  const load = useCallback(async () => {
    const request = ++detailRequest.current;
    try {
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
  }, [id]);
  useEffect(() => {
    void load();
    return () => { detailRequest.current += 1; };
  }, [load]);
  useEffect(() => {
    if (!q || copyStarted.current || !q.documents.some((document) => document.copyState === "pending")) return;
    copyStarted.current = true;
    void copyPendingDocuments(q.documents).then((count) => { if (count) void load(); }, () => undefined);
  }, [q, load]);
  const refresh = async (message: string) => {
    setNotice(message);
    await Promise.all([load(), onChanged()]);
  };
  const tabs: { id: Tab; label: string }[] = [
    { id: "units", label: "Units" }, { id: "details", label: "Details" }, { id: "documents", label: `Documents${q ? ` (${q.documents.length})` : ""}` },
    { id: "cohort", label: "Cohort" }, { id: "fees", label: "Fees" }, { id: "history", label: "Tasks & history" },
  ];
  const tab = tabs.find((item) => item.id === params.get("tab"))?.id ?? "units";
  const selectTab = (value: Tab) => {
    const next = new URLSearchParams(params);
    next.set("tab", value);
    setParams(next, { replace: true });
  };
  const openDocument = (documentId: string) => void openQualificationDocument(documentId).catch((failure) => setError(errorText(failure)));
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
    { label: "Add document", run: () => setUploading(true) },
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
          <span aria-hidden="true" className="flex h-12 w-12 flex-none items-center justify-center rounded-full bg-primary-600 font-heading text-lg font-bold text-white">{initials(studentName)}</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-heading text-xl font-semibold text-foreground-950">{studentName}</h2>
              {q ? <span data-testid="qualification-status" className={`rounded-full border px-3 py-0.5 text-sm font-semibold ${qualificationTone(q.status)}`}>{q.label}</span> : null}
              {q?.type ? <span className="rounded bg-background-200 px-1.5 py-0.5 text-[11px] font-bold text-foreground-700">{q.type}</span> : null}
            </div>
            <p className="truncate text-sm text-foreground-600">{courseName || "—"}{q?.studentNumber ? ` · ${q.studentNumber}` : ""}</p>
          </div>
          {q ? <div className="flex flex-wrap items-center gap-2" aria-label="Actions">
            {primary ? <button type="button" className={`${btn} border-primary-600 bg-primary-600 text-white hover:bg-primary-700`} onClick={primary.run}>{primary.label}</button> : null}
            {q.applicationId ? <Link className={btn} to={`/admin/applications/${q.applicationId}`}>Open application</Link> : null}
            <div className="relative">
              <button type="button" className={`${btn} inline-flex items-center gap-1`} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)}>More actions <i className="ri-arrow-down-s-line" aria-hidden="true" /></button>
              {menu ? <div role="menu" className="absolute right-0 z-30 mt-1 w-56 overflow-hidden rounded-lg border border-background-200 bg-white py-1 shadow-lg" onMouseLeave={() => setMenu(false)}>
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
            ["Start", fmt(q?.startDate ?? row?.startDate)], ["Expected end", fmt(row?.expectedEnd ?? q?.endDate)],
            ["Cohort / intake", row?.homeCohort ?? q?.intakeName ?? "—"], ["Agent", row?.agentName ?? "—"],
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
      {!q ? (error ? null : <p className="text-sm text-foreground-500">Loading…</p>) : tab === "units" ? <>{cal ? <EnrolmentCalendar enrolmentId={id} cal={cal} status={q.status} onChanged={(msg) => void refresh(msg)} /> : null}<EnrolmentUnits qualification={q} extra={extra} />{extra?.outside?.length ? <OutsideUnits units={extra.outside} courseUnits={extra.units} onChanged={(msg) => void refresh(msg)} /> : null}</>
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
        </div> : tab === "documents" ? <div className="space-y-2">
          <ul className="divide-y divide-background-200 text-sm">{q.documents.map((document) => <li key={document.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>{document.title} <span className="text-xs text-foreground-500">({DOCUMENT_KIND_LABELS[document.kind] ?? document.kind}{document.studentVisible ? ", student can see" : ""})</span></span>
            <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" disabled={document.copyState !== "copied"}
              onClick={() => openDocument(document.id)}>{document.copyState === "copied" ? "Open" : document.copyState === "pending" ? "Copying…" : "Copy failed"}</button>
          </li>)}
            {!q.documents.length ? <li className="py-3 text-foreground-500">No documents yet.</li> : null}
          </ul>
          <button type="button" className={btn} onClick={() => setUploading(true)}>Add document</button>
          <PersonalDocuments q={q} onError={setError} />
        </div> : tab === "cohort" ? <div className="space-y-3 text-sm">
          {cal?.intake ? <IntakeView intake={cal.intake} /> : <p className="rounded-lg border border-dashed border-background-300 p-3 text-foreground-500">Not in a cohort / intake yet.</p>}
          <h4 className="pt-1 text-xs font-semibold uppercase text-foreground-500">Memberships</h4>
          {extra?.cohorts.length ? <ul className="divide-y divide-background-200">{extra.cohorts.map((cohort) => <li key={cohort.cohortId + cohort.role + (cohort.joined ?? "")} className={`flex flex-wrap justify-between gap-2 py-2 ${cohort.current ? "" : "text-foreground-500"}`}>
            <span><b>{cohort.name}</b> <span className="text-xs capitalize">{cohort.role.replace("_", "-")}{cohort.unit ? ` · ${cohort.unit}` : ""}</span></span>
            <span className="text-xs">{cohort.current ? `since ${fmt(cohort.joined)}` : `${fmt(cohort.joined)} – ${fmt(cohort.left)}`}</span>
          </li>)}</ul> : <p className="text-foreground-500">No cohort memberships to show.</p>}
          <Link className={btn} to="/admin/lms/cohorts">Open Cohort / Intake</Link>
        </div> : tab === "fees" ? <StudentFeesPanel studentId={q.studentId} /> : <div>
          <TasksCard tasks={q.tasks} onClose={setClosing} />
          <QualificationHistory q={q} open={openDocument} />
        </div>}
      {changing && q ? <ChangeStatusDialog q={q} initial={changing} onClose={() => setChanging(null)} onDone={(msg) => { setChanging(null); void refresh(msg); }} /> : null}
      {undoing && q ? <UndoDialog q={q} onClose={() => setUndoing(false)} onDone={() => { setUndoing(false); void refresh("Last change undone."); }} /> : null}
      {editingDates && q ? <DatesDialog q={q} onClose={() => setEditingDates(false)} onDone={() => { setEditingDates(false); void refresh("Dates saved."); }} /> : null}
      {uploading ? <UploadDialog id={id} onClose={() => setUploading(false)} onDone={() => { setUploading(false); void refresh("Document added."); }} /> : null}
      {returning && q ? <ReturnWizard enrolmentId={id} studentName={studentName} expectedReturn={extra?.pauses?.find((x) => !x.actualReturn)?.expectedReturn ?? null}
        onClose={() => setReturning(false)} onDone={(msg) => { setReturning(false); void refresh(msg); }} /> : null}
      {closing ? <CloseTaskDialog task={closing} onClose={() => setClosing(null)} onDone={() => { setClosing(null); void refresh("Task marked done."); }} /> : null}
      </div>
    </section>
  );
}

function EnrolmentUnits({ qualification, extra }: { qualification: QualificationDetail; extra: Extra | null }) {
  const results = new Map(qualification.units.map((unit) => [unit.unitId, unit]));
  const scheduled = extra?.units ?? [];
  const scheduledIds = new Set(scheduled.map((unit) => unit.unitId));
  const otherUnits = qualification.units.filter((unit) => !scheduledIds.has(unit.unitId));
  const done = scheduled.filter((unit) => unit.status === "completed" || unit.status === "recognised").length;
  const total = scheduled.length;
  const resultLabel = (result?: QualificationDetail["units"][number], outcome?: string | null) =>
    [result?.assessment, result?.assessmentOn && fmt(result.assessmentOn), result?.avetmissOutcome ?? outcome].filter(Boolean).join(" · ") || "—";
  const dateRange = (start: string | null | undefined, end: string | null | undefined) => start || end ? `${fmt(start)} – ${fmt(end)}` : "—";
  return <div className="space-y-3">
    {extra ? <div>
      <div className="h-2 rounded-full bg-background-200"><div className="h-2 rounded-full bg-primary-500" style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} /></div>
      <p className="mt-1 text-xs text-foreground-600">{done} of {total} units competent or recognised</p>
    </div> : null}
    {extra?.exceptions.length ? <ul className="space-y-1 rounded-lg bg-red-50 p-2 text-sm text-red-800">{extra.exceptions.map((item) =>
      <li key={item.id}>{KIND[item.kind] ?? item.kind}{item.unit ? ` · ${item.unit}` : ""}</li>)}</ul> : null}
    <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm">
      <thead className="border-b border-background-200 text-xs uppercase text-foreground-500"><tr>
        <th className="py-1 pr-2">Unit</th><th className="py-1 pr-2">Status</th><th className="py-1 pr-2">Class dates</th><th className="py-1 pr-2">Result</th><th className="py-1">Attempts</th>
      </tr></thead>
      <tbody>{scheduled.map((unit) => {
        const status = UNIT_STATUS[unit.status] ?? UNIT_STATUS.not_scheduled;
        const result = results.get(unit.unitId);
        return <tr key={unit.unitId} className="border-t border-background-200 align-top">
          <td className="py-2 pr-2"><b>{unit.code}</b><div className="text-xs text-foreground-600">{unit.name}</div></td>
          <td className="py-2 pr-2"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${status.cls}`}>{status.label}</span>
            {unit.catchUp ? <span className="ml-1 whitespace-nowrap rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-800">Catch-up</span> : null}</td>
          <td className="py-2 pr-2 text-xs">{dateRange(unit.batchStart ?? result?.startDate, unit.batchEnd ?? result?.endDate)}
            {unit.batchStart ? <div className="text-foreground-500">{unit.cohort ?? (unit.batchType === "catchup" ? "Catch-up batch" : unit.batchType === "prerequisite" ? "Prerequisite batch" : "Batch")}</div> : null}</td>
          <td className="py-2 pr-2 text-xs">{resultLabel(result, unit.outcome)}</td><td className="py-2 tabular-nums">{unit.attempts}</td>
        </tr>;
      })}
        {otherUnits.map((unit) => <tr key={unit.unitId} className="border-t border-background-200 align-top">
          <td className="py-2 pr-2"><b>{unit.code}</b><div className="text-xs text-foreground-600">{unit.name}</div></td>
          <td className="py-2 pr-2">—</td><td className="py-2 pr-2 text-xs">{dateRange(unit.startDate, unit.endDate)}</td>
          <td className="py-2 pr-2 text-xs">{resultLabel(unit)}</td><td className="py-2">—</td>
        </tr>)}
      </tbody>
    </table></div>
  </div>;
}

/** Return wizard (phase 5): 1 return date, 2 gap check, 3 a catch-up plan per missed unit, 4 the rejoin unit in the home cohort. One server call at the end. */
interface ReturnOption { batchId: string; cohort: string; cohortType: string | null; start: string; end: string; seatsLeft: number | null; clashes: number }
interface ReturnUnit { unitId: string; code: string; name: string; status: string; cohort: string | null; sessions: number; missed: number; hours?: number; missedHours?: number; unitHours?: number | null; gap: "full" | "part" | "none"; options: ReturnOption[] }
interface ReturnPlan {
  pause: { kind: string; start: string; expectedReturn: string | null; reason: string | null } | null; homeCohort: string | null;
  catchUpCohort: { groupId: string; batchId: string; name: string } | null; units: ReturnUnit[];
  nextUnit: { batchId: string; code: string; start: string } | null; rejoinOptions: { batchId: string; code: string; name: string; start: string; end: string }[]; expectedEnd: string | null;
}
type Choice = { action: "join" | "catchup" | "later" | "none"; batchId: string; start: string; end: string; weekday: number; from: string; to: string; hours: number };
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
function ReturnWizard({ enrolmentId, studentName, expectedReturn, onClose, onDone }: { enrolmentId: string; studentName: string; expectedReturn: string | null; onClose: () => void; onDone: (msg: string) => void }) {
  const today = new Date().toISOString().slice(0, 10);
  const [step, setStep] = useState(1);
  const [date, setDate] = useState(expectedReturn && expectedReturn > today ? expectedReturn : today);
  const [plan, setPlan] = useState<ReturnPlan | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [rejoin, setRejoin] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const missed = (plan?.units ?? []).filter((u) => u.gap !== "none");
  const check = async () => {
    setBusy(true); setError("");
    const { data, error: e } = await supabase.rpc("enrolment_return_plan", { p_enrolment: enrolmentId, p_return: date });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const p = data as ReturnPlan; setPlan(p);
    // Default per missed unit: the first batch already running it from the return date, else arrange later.
    setChoices(Object.fromEntries(p.units.filter((u) => u.gap !== "none").map((u) => [u.unitId, {
      action: u.options[0] ? "join" : "later", batchId: u.options[0]?.batchId ?? "", start: date, end: catchUpEnd(date, Number(u.missedHours ?? 0), "09:00", "13:00"),
      weekday: 1, from: "09:00", to: "13:00", hours: Number(u.missedHours ?? 0) } as Choice])));
    setRejoin(p.nextUnit?.batchId ?? "");
    setStep(2);
  };
  // a change of start, hours or class time moves the end date so the catch-up covers the hours (the end can still be changed by hand)
  const set = (unit: string, patch: Partial<Choice>) => setChoices((c) => {
    const n = { ...c[unit], ...patch };
    if (!("end" in patch) && ("start" in patch || "hours" in patch || "from" in patch || "to" in patch)) n.end = catchUpEnd(n.start, n.hours, n.from, n.to);
    return { ...c, [unit]: n };
  });
  const problems = missed.flatMap((u) => {
    const c = choices[u.unitId];
    if (!c) return [];
    if (c.action === "join" && !c.batchId) return [`${u.code}: pick the batch to join.`];
    if (c.action === "catchup" && (!c.start || !c.end || c.end < c.start || c.to <= c.from)) return [`${u.code}: give the catch-up dates and a class time (end after start).`];
    return [];
  });
  const complete = async () => {
    setBusy(true); setError("");
    const items = missed.map((u) => {
      const c = choices[u.unitId];
      return { unitId: u.unitId, action: c.action, missed: u.missed, full: u.gap === "full", batchId: c.action === "join" ? c.batchId : undefined,
        start: c.action === "catchup" ? c.start : undefined, end: c.action === "catchup" ? c.end : undefined,
        week: c.action === "catchup" ? [{ weekday: c.weekday, start: c.from, end: c.to, type: "theory" }] : undefined };
    });
    const { data, error: e } = await supabase.rpc("enrolment_return_complete", { p_enrolment: enrolmentId, p_return: date, p_plan: items, p_rejoin: rejoin || null, p_note: note || null });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as { catchUpJoined: number; arrangeLater: number; rejoinPlaces: number; expectedEnd: string | null };
    onDone(`${studentName} returns on ${fmt(date)}. ${r.catchUpJoined} catch-up place${r.catchUpJoined === 1 ? "" : "s"}, ${r.arrangeLater} to arrange later, ${r.rejoinPlaces} home cohort place${r.rejoinPlaces === 1 ? "" : "s"}${r.expectedEnd ? `; expected completion ${fmt(r.expectedEnd)}` : ""}.`);
  };
  const STEPS = ["Return date", "Gap check", "Catch-up plan", "Rejoin"];
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-3" onClick={onClose}>
      <section role="dialog" aria-modal="true" aria-label="Return wizard" className="flex max-h-full w-full max-w-3xl flex-col rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-start justify-between gap-3 border-b border-background-200 p-4">
          <div><h2 className="font-heading text-lg font-bold text-foreground-950">Return: {studentName}</h2>
            <ol className="mt-1 flex flex-wrap gap-2 text-xs">{STEPS.map((label, i) => <li key={label} className={`rounded-full px-2 py-0.5 ${step === i + 1 ? "bg-primary-500 text-white" : step > i + 1 ? "bg-green-100 text-green-800" : "bg-background-100 text-foreground-600"}`}>{i + 1}. {label}</li>)}</ol></div>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-lg p-1.5 text-foreground-600 hover:bg-background-100"><i className="ri-close-line text-lg" aria-hidden="true" /></button>
        </header>
        <div className="space-y-3 overflow-y-auto p-4 text-sm">
          {error ? <p role="alert" className="rounded-md bg-red-50 p-2 text-red-700">{error}</p> : null}
          {step === 1 ? <>
            <label className="block font-medium text-foreground-700">Actual return date<input type="date" className={`${input} mt-1 max-w-xs`} value={date} onChange={(e) => setDate(e.target.value)} /></label>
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
          {step === 3 && plan ? <>
            {!missed.length ? <p className="text-foreground-600">Nothing to catch up.</p> : missed.map((u) => {
              const c = choices[u.unitId];
              return <fieldset key={u.unitId} className="space-y-2 rounded-lg border border-background-200 p-3">
                <legend className="px-1 font-semibold">{u.code} <span className="font-normal text-foreground-500">({u.gap === "full" ? "missed fully" : `${u.missed} classes missed`} · {hrs(u.missedHours)} to make up{u.unitHours ? ` of the unit's ${hrs(u.unitHours)}` : ""})</span></legend>
                <select aria-label={`Catch-up for ${u.code}`} className={input} value={c.action === "join" ? `join:${c.batchId}` : c.action}
                  onChange={(e) => { const v = e.target.value; if (v.startsWith("join:")) set(u.unitId, { action: "join", batchId: v.slice(5) }); else set(u.unitId, { action: v as Choice["action"] }); }}>
                  {u.options.map((o) => <option key={o.batchId} value={`join:${o.batchId}`}>Join {o.cohort} · {fmt(o.start)} – {fmt(o.end)}{o.seatsLeft != null ? ` · ${o.seatsLeft} seats left` : ""}{o.clashes ? ` · ${o.clashes} clash(es) with home classes` : ""}</option>)}
                  {plan.catchUpCohort ? <option value="catchup">Add to {plan.catchUpCohort.name} (new dates and class time)</option> : null}
                  <option value="later">Arrange later (opens a scheduling problem)</option>
                  <option value="none">No catch-up needed</option>
                </select>
                {c.action === "catchup" ? <div className="grid gap-2 sm:grid-cols-6">
                  <label className="text-xs">Hours to make up<input type="number" min={0} step={0.5} className={input} value={c.hours} onChange={(e) => set(u.unitId, { hours: Number(e.target.value) })} /></label>
                  <label className="text-xs">From<input type="date" min={today} className={input} value={c.start} onChange={(e) => set(u.unitId, { start: e.target.value })} /></label>
                  <label className="text-xs">To<input type="date" min={c.start} className={input} value={c.end} onChange={(e) => set(u.unitId, { end: e.target.value })} /></label>
                  <label className="text-xs">Day<select className={input} value={c.weekday} onChange={(e) => set(u.unitId, { weekday: Number(e.target.value) })}>{WEEKDAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select></label>
                  <label className="text-xs">Starts<input type="time" className={input} value={c.from} onChange={(e) => set(u.unitId, { from: e.target.value })} /></label>
                  <label className="text-xs">Ends<input type="time" className={input} value={c.to} onChange={(e) => set(u.unitId, { to: e.target.value })} /></label>
                  <p className="text-xs text-foreground-600 sm:col-span-6">One class a week of {hrs(classHours(c.from, c.to))}: about {Math.ceil(c.hours / (classHours(c.from, c.to) || 1))} week(s) to make up {hrs(c.hours)}; the end date follows (change it if needed). Public holidays and breaks are skipped, so check the classes made.</p>
                </div> : null}
              </fieldset>;
            })}
            {problems.length ? <ul className="list-disc rounded-lg bg-amber-50 p-2 pl-6 text-amber-900">{problems.map((x) => <li key={x}>{x}</li>)}</ul> : null}
          </> : null}
          {step === 4 && plan ? <>
            <label className="block font-medium text-foreground-700">Rejoin the home cohort at<select className={`${input} mt-1`} value={rejoin} onChange={(e) => setRejoin(e.target.value)}>
              <option value="">Keep the current places</option>
              {plan.rejoinOptions.map((o) => <option key={o.batchId} value={o.batchId}>{o.code} · {fmt(o.start)} – {fmt(o.end)}{o.batchId === plan.nextUnit?.batchId ? " (next unit)" : ""}</option>)}</select></label>
            <label className="block font-medium text-foreground-700">Note (optional)<input className={`${input} mt-1`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Returned after…" /></label>
            <p className="text-xs text-foreground-600">The student is tagged On catch-up until every planned unit is competent; expected completion moves later if a catch-up place ends after it (now {fmt(plan.expectedEnd)}).</p>
          </> : null}
        </div>
        <footer className="flex justify-between gap-2 border-t border-background-200 p-4">
          <button type="button" className={btn} disabled={busy || step === 1} onClick={() => setStep((n) => n - 1)}>Back</button>
          {step === 1 ? <button type="button" className={`${btn} bg-primary-600 text-white hover:bg-primary-700`} disabled={busy || !date} onClick={() => void check()}>{busy ? "Checking…" : "Check gaps"}</button>
            : step < 4 ? <button type="button" className={`${btn} bg-primary-600 text-white hover:bg-primary-700`} disabled={step === 3 && problems.length > 0} onClick={() => setStep((n) => n + 1)}>Next</button>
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
const BATCH_LABEL: Record<string, string> = { regular: "Regular", prerequisite: "Prerequisite", catch_up: "Catch-up" };

/** The student's cohort / intake and all its batches (ENROLMENT-CALENDAR, owner 2026-12-01). */
function IntakeView({ intake }: { intake: NonNullable<FullCalendar["intake"]> }) {
  return <section className={`overflow-hidden rounded-lg border ${intake.imported ? "border-amber-300" : "border-primary-200"}`} aria-label="Cohort / intake">
    <div className={`flex flex-wrap items-center gap-2 px-3 py-2 ${intake.imported ? "bg-amber-50" : "bg-primary-50"}`}>
      <span className={`rounded px-1.5 py-0.5 text-[11px] font-bold text-white ${intake.calendar === "coe" ? "bg-primary-600" : "bg-sky-700"}`}>{intake.calendar === "coe" ? "CoE" : "VoE"}</span>
      {intake.imported ? <span className="rounded bg-amber-600 px-1.5 py-0.5 text-[11px] font-bold text-white">Imported</span> : null}
      <b className="text-foreground-950">{intake.name}</b><span className="text-xs text-foreground-600">starts {fmtD(intake.start)}</span>
      <Link className="ml-auto text-xs font-semibold text-primary-700 hover:underline" to="/admin/lms/cohorts">Open in Cohort / Intake</Link>
    </div>
    <div className="grid gap-2 p-3 sm:grid-cols-3">
      {(["regular", "prerequisite", "catch_up"] as const).map((t) => { const b = intake.batches.find((x) => x.type === t);
        return <div key={t} className={`rounded-md p-2 ${t === "regular" ? "bg-primary-50/60" : t === "prerequisite" ? "bg-violet-50/60" : "bg-sky-50/70"}`}>
          <p className="text-xs font-semibold text-foreground-800">{BATCH_LABEL[t]}</p>
          {b ? <div className="mt-1 text-xs text-foreground-700">
            <p className="truncate font-semibold text-foreground-900">{b.name}</p>
            <p>{b.start ? `${fmtD(b.start)} – ${fmtD(b.end)}` : "No dates yet"} · <span className="capitalize">{b.status}</span></p>
            <p>{b.units} unit{b.units === 1 ? "" : "s"} · {b.classes} class{b.classes === 1 ? "" : "es"}</p>
            <p className={b.mine ? "font-semibold text-primary-800" : "text-foreground-500"}>{b.mine ? `${b.mine} of this student's units here` : "None of this student's units"}</p>
          </div> : <p className="mt-1 text-xs text-foreground-500">{t === "prerequisite" ? "Not needed: the course has no prerequisite units." : "None."}</p>}
        </div>; })}
    </div>
  </section>;
}

/** The student's full calendar: every unit in master calendar order; finished units; for the rest, where and when, the master calendar's next
 * run, and Move to catch-up (the unit into the intake's Catch-up batch on its own dates and weekly class; ENROLMENT-CALENDAR, owner 2026-12-01). */
/**
 * CATCH-UP-PREVIEW (owner, 2026-12-01: "for deferred it must ask the admin the proper hours, unit, start and end date, class, trainer and the
 * data needed to allocate in the catch-up batch"): the unit and what was missed, the hours to make up, start and end dates (the end follows the
 * hours until changed by hand), the classes each week with room and trainer, and a preview of what will be made (classes, hours, clashes)
 * before the student is placed in the intake's Catch-up batch (catch_up_assign).
 */
type WeekClass = { weekday: number; start: string; end: string; type: string; roomId: string; trainerId: string };
type CatchUpPreview = { classes: number; hours: number; first: string | null; last: string | null; suggestedEnd: string | null; trainerClashes: number; roomClashes: number;
  studentClashes: number; dates: { date: string; start: string; end: string; hours: number }[] };
function CatchUpDialog({ enrolmentId, groupId, catchUpName, unit, missed, start, hours, onClose, onDone }: {
  enrolmentId: string; groupId: string; catchUpName: string; unit: FullCalendar["units"][number]; missed: Missed["units"][number] | null;
  start: string; hours: number; onClose: () => void; onDone: (msg: string) => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const [h, setH] = useState(hours);
  const [from, setFrom] = useState(start);
  const [to, setTo] = useState("");
  const [toByHand, setToByHand] = useState(false);
  const [week, setWeek] = useState<WeekClass[]>([{ weekday: 2, start: "09:00", end: "13:00", type: "theory", roomId: "", trainerId: "" }]);
  const [rooms, setRooms] = useState<{ id: string; name: string }[]>([]);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [pv, setPv] = useState<CatchUpPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    rtoFlow<LocationRooms[]>("locations_rooms").then((l) => setRooms(l.flatMap((x) => x.rooms.filter((r) => r.isActive).map((r) => ({ id: r.id, name: `${r.name} · ${x.name}` }))))).catch(() => undefined);
    rto<StaffOption[]>("staff_list").then(setStaff).catch(() => undefined);
  }, []);
  // the preview follows every change; the end date follows the hours until it is changed by hand
  useEffect(() => {
    if (!from || !week.length) { setPv(null); return; }
    let live = true;
    const t = window.setTimeout(async () => {
      const ask = (end: string | null) => supabase.rpc("catch_up_preview", { p_group: groupId, p_enrolment: enrolmentId, p_unit: unit.unitId, p_start: from, p_end: end, p_week: week, p_hours: h || null });
      let end = toByHand ? to : "";
      if (!toByHand) {
        const r = await ask(null);
        if (!live) return;
        if (r.error) { setError(r.error.message); setPv(null); return; }
        end = (r.data as CatchUpPreview).suggestedEnd ?? "";
        setTo(end);
      }
      const r = await ask(end || null);
      if (!live) return;
      if (r.error) { setError(r.error.message); setPv(null); return; }
      setError(""); setPv(r.data as CatchUpPreview);
    }, 350);
    return () => { live = false; window.clearTimeout(t); };
  }, [from, to, toByHand, week, h, groupId, enrolmentId, unit.unitId]);
  const setRow = (i: number, patch: Partial<WeekClass>) => setWeek((w) => w.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const short = pv ? Math.max(0, Math.round((h - Number(pv.hours)) * 10) / 10) : 0;
  const problems = [
    !from ? "Choose the start date." : "",
    !to ? "Choose the end date (or set the hours so it is worked out)." : "",
    to && from && to < from ? "The end date is before the start date." : "",
    week.some((w) => classHours(w.start, w.end) <= 0) ? "Each class needs an end time after its start time." : "",
    pv && pv.classes === 0 ? "No class falls on those days between the dates." : "",
  ].filter(Boolean);
  const assign = async () => {
    setBusy(true); setError("");
    const { data, error: e } = await supabase.rpc("catch_up_assign", { p_group: groupId, p_enrolment: enrolmentId, p_unit: unit.unitId, p_start: from, p_end: to,
      p_week: week.map((w) => ({ weekday: w.weekday, start: w.start, end: w.end, type: w.type, roomId: w.roomId || null, trainerId: w.trainerId || null })) });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as { start?: string; end?: string };
    onDone(`${unit.code} placed in ${catchUpName}${r.start ? ` (${fmtD(r.start)} – ${fmtD(r.end)})` : ""}: ${pv ? `${pv.classes} classes, ${hrs(pv.hours)}` : ""}.`);
  };
  const sel = `${input} w-full`;
  return <Modal open keepOpen title={`Catch-up for ${unit.code}`} width="max-w-3xl" onClose={onClose}
    footer={<><button type="button" className={btn} onClick={onClose}>Cancel</button>
      <button type="button" className={`${btn} border-primary-600 bg-primary-600 text-white hover:bg-primary-700`} disabled={busy || problems.length > 0} onClick={() => void assign()}>{busy ? "Placing…" : `Place in ${catchUpName}`}</button></>}>
    <div className="space-y-4 text-sm" data-testid="catch-up-dialog">
      <section className="rounded-md bg-background-100 p-3">
        <p className="font-semibold">{unit.code} <span className="font-normal text-foreground-600">{unit.name}</span></p>
        {missed ? <p className="mt-1">Missed {missed.gap === "full" ? "fully" : ""}: <b>{missed.missedClasses} classes · {hrs(missed.missedHours)}</b> ({fmtD(missed.missedFrom)} – {fmtD(missed.missedTo)}) of {missed.classes} classes · {hrs(missed.hours)} in {missed.batch ?? "its batch"}{missed.unitHours ? `; the unit is ${hrs(missed.unitHours)}` : ""}.</p>
          : <p className="mt-1 text-foreground-600">Placed now: {unit.label}{unit.start ? ` ${fmtD(unit.start)} – ${fmtD(unit.end)}` : ""}.</p>}
      </section>
      <section className="grid gap-3 sm:grid-cols-3">
        <label className="font-medium">Hours to make up<input type="number" min={0} step={0.5} className={sel} value={h} onChange={(e) => { setH(Number(e.target.value)); setToByHand(false); }} /></label>
        <label className="font-medium">Start date<input type="date" min={today} className={sel} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="font-medium">End date<input type="date" min={from} className={sel} value={to} onChange={(e) => { setTo(e.target.value); setToByHand(true); }} />
          <span className="text-[11px] font-normal text-foreground-500">{toByHand ? <button type="button" className="underline" onClick={() => setToByHand(false)}>Work it out from the hours again</button> : "Worked out from the hours"}</span></label>
      </section>
      <section>
        <p className="mb-1 font-medium">Classes each week</p>
        <div className="space-y-2">{week.map((w, i) => <div key={i} className="grid items-end gap-2 rounded-md border border-background-200 p-2 sm:grid-cols-[repeat(6,minmax(0,1fr))_auto]">
          <label className="text-xs">Day<select className={sel} value={w.weekday} onChange={(e) => setRow(i, { weekday: Number(e.target.value) })}>{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, k) => <option key={d} value={k + 1}>{d}</option>)}</select></label>
          <label className="text-xs">Starts<input type="time" className={sel} value={w.start} onChange={(e) => setRow(i, { start: e.target.value })} /></label>
          <label className="text-xs">Ends<input type="time" className={sel} value={w.end} onChange={(e) => setRow(i, { end: e.target.value })} /></label>
          <label className="text-xs">Type<select className={sel} value={w.type} onChange={(e) => setRow(i, { type: e.target.value })}><option value="theory">Theory</option><option value="practical">Practical</option><option value="assessment">Assessment</option></select></label>
          <label className="text-xs">Room<select className={sel} value={w.roomId} onChange={(e) => setRow(i, { roomId: e.target.value })}><option value="">Not set</option>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          <label className="text-xs">Trainer<select className={sel} value={w.trainerId} onChange={(e) => setRow(i, { trainerId: e.target.value })}><option value="">Not set</option>{staff.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <button type="button" className={btn} disabled={week.length === 1} onClick={() => setWeek((x) => x.filter((_, k) => k !== i))} aria-label="Remove this class">Remove</button>
        </div>)}</div>
        <button type="button" className={`${btn} mt-2`} disabled={week.length >= 7} onClick={() => setWeek((x) => [...x, { ...x[x.length - 1], weekday: Math.min(7, x[x.length - 1].weekday + 1) }])}>Add a class</button>
      </section>
      <section className={`rounded-md p-3 ${pv && short === 0 && !pv.trainerClashes && !pv.roomClashes && !pv.studentClashes ? "bg-green-50" : "bg-amber-50"}`} role="status" data-testid="catch-up-preview">
        {!pv ? <p>Working out the classes…</p> : <>
          <p className="font-semibold">{pv.classes} classes · {hrs(pv.hours)}{pv.first ? ` · ${fmtD(pv.first)} – ${fmtD(pv.last)}` : ""}{h ? (short > 0 ? <span className="text-red-700"> · {hrs(short)} short of {hrs(h)}</span> : <span className="text-green-800"> · covers the {hrs(h)}</span>) : null}</p>
          <ul className="mt-1 text-xs">
            <li className={pv.studentClashes ? "text-red-700" : ""}>Student's other classes at the same time: {pv.studentClashes}</li>
            <li className={pv.trainerClashes ? "text-red-700" : ""}>Trainer already teaching then: {week.some((w) => w.trainerId) ? pv.trainerClashes : "no trainer chosen"}</li>
            <li className={pv.roomClashes ? "text-red-700" : ""}>Room already booked then: {week.some((w) => w.roomId) ? pv.roomClashes : "no room chosen"}</li>
          </ul>
          {pv.dates.length ? <details className="mt-1 text-xs"><summary className="cursor-pointer">The classes</summary>
            <p className="mt-1">{pv.dates.map((d) => `${fmtD(d.date)} ${d.start.slice(0, 5)}–${d.end.slice(0, 5)}`).join(" · ")}{pv.classes > pv.dates.length ? " …" : ""}</p></details> : null}
          <p className="mt-1 text-[11px] text-foreground-600">Term breaks are skipped. If {catchUpName} already runs {unit.code}, the student joins that class and these dates are not used.</p>
        </>}
      </section>
      {problems.length ? <ul className="list-disc rounded-md bg-amber-50 p-2 pl-6 text-amber-900">{problems.map((x) => <li key={x}>{x}</li>)}</ul> : null}
      {error ? <p role="alert" className="rounded-md bg-red-50 p-2 text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}

type BatchOption = { unitBatchId: string; batch: string; type: string; intake: string | null; ownIntake: boolean; start: string; end: string; classes: number; hours: number;
  seatsLeft: number | null; current: boolean; clashes: number };
function EnrolmentCalendar({ enrolmentId, cal, status, onChanged }: { enrolmentId: string; cal: FullCalendar; status?: string; onChanged: (msg: string) => void }) {
  // UNIT-BATCH-OPTIONS (owner, 2026-12-01): "Move to batch…" lists every batch still running the unit from a date (the return date for a paused
  // student), with hours, seats and clashes, and moves the student there.
  const [picking, setPicking] = useState<string | null>(null);
  const [pickFrom, setPickFrom] = useState("");
  const [opts, setOpts] = useState<BatchOption[] | null>(null);
  const loadOptions = async (unitId: string, from: string) => {
    setOpts(null); setError("");
    const { data, error: e } = await supabase.rpc("enrolment_unit_batch_options", { p_enrolment: enrolmentId, p_unit: unitId, p_from: from || null });
    if (e) { setError(e.message); setOpts([]); return; }
    const r = data as { from: string; options: BatchOption[] };
    setPickFrom(r.from); setOpts(r.options);
  };
  const openPick = (unitId: string) => {
    if (picking === unitId) { setPicking(null); return; }
    setPicking(unitId); setMoving(null); void loadOptions(unitId, "");
  };
  const moveTo = async (code: string, o: BatchOption) => {
    if (!window.confirm(`Move ${code} to ${o.batch} (${fmtD(o.start)} – ${fmtD(o.end)})? The current place for ${code} is released.`)) return;
    setBusy(true); setError("");
    const { error: e } = await supabase.rpc("batch_move_student", { p_enrolment: enrolmentId, p_batch: o.unitBatchId, p_reason: `Moved to ${o.batch} from the enrolment calendar`, p_override: false });
    setBusy(false);
    if (e) { setError(e.message); return; }
    setPicking(null);
    onChanged(`${code} moved to ${o.batch} (${fmtD(o.start)} – ${fmtD(o.end)}).`);
  };
  const [moving, setMoving] = useState<string | null>(null);
  const [f, setF] = useState({ start: "", end: "", weekday: 1, from: "09:00", to: "13:00", hours: 0 });
  // MISSED-HOURS (owner, 2026-12-01): what a deferral / suspension made the student miss, per unit, in classes and hours.
  const [missed, setMissed] = useState<Missed | null>(null);
  useEffect(() => {
    let live = true;
    supabase.rpc("enrolment_missed", { p_enrolment: enrolmentId }).then(({ data }) => { if (live) setMissed((data ?? null) as Missed | null); });
    return () => { live = false; };
  }, [enrolmentId, cal]);
  const missOf = (unitId: string) => missed?.units.find((m) => m.unitId === unitId && m.missedClasses > 0);
  const openMove = (u: FullCalendar["units"][number]) => {
    setMoving(moving === u.unitId ? null : u.unitId); setError("");
    const m = missOf(u.unitId);
    const back = missed?.pauses[0]?.until ?? "";
    const s0 = [u.nextStart && u.nextStart >= today ? u.nextStart : today, m && back > today ? back : ""].filter(Boolean).sort().reverse()[0] as string;
    const h = m ? Number(m.missedHours) : Number(missed?.units.find((x) => x.unitId === u.unitId)?.unitHours ?? 0);
    setF({ start: s0, end: catchUpEnd(s0, h, "09:00", "13:00"), weekday: 1, from: "09:00", to: "13:00", hours: h });
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const today = new Date().toISOString().slice(0, 10);
  const catchUp = cal.intake?.batches.find((b) => b.type === "catch_up");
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
  const ordered = [...finished, ...remaining];
  return <section className="mb-4 overflow-hidden rounded-lg border border-background-200" aria-label="Full calendar">
    <div className="space-y-2 border-b border-background-200 bg-background-100 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-foreground-900">Progress</h3>
        <span className="text-sm text-foreground-800"><b className="text-green-800">{done} of {total}</b> units finished · <b className="text-primary-800">{total - done}</b> remaining
          {nyc ? <> ({nyc} to redo after NYC)</> : null}{count("missing") ? <> · <b className="text-red-700">{count("missing")}</b> without a class</> : null}</span>
        <span className="ml-auto text-xs text-foreground-600">{cal.calendar.toUpperCase()} calendar{next ? <> · next: <b>{next.code}</b> from {fmtD(next.start)}</> : null}</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-background-200" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="Units finished">
        <div className="h-full bg-green-600" style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} />
      </div>
    </div>
    {error ? <p role="alert" className="m-2 rounded bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
    <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm">
      <thead className="text-[11px] uppercase text-foreground-500"><tr><th className="px-3 py-1.5">#</th><th className="px-3 py-1.5">Unit</th><th className="px-3 py-1.5">Status</th><th className="px-3 py-1.5">Dates</th><th className="px-3 py-1.5">Next run (master calendar)</th><th className="px-3 py-1.5" /></tr></thead>
      <tbody>{ordered.map((u, i) => <Fragment key={u.unitId}>
        {i === 0 && finished.length ? <tr className="bg-green-50"><td colSpan={6} className="px-3 py-1.5 text-xs font-semibold text-green-800">Finished ({finished.length})</td></tr> : null}
        {i === finished.length && remaining.length ? <tr className="bg-primary-50"><td colSpan={6} className="px-3 py-1.5 text-xs font-semibold text-primary-800">Remaining ({remaining.length}), in date order</td></tr> : null}
        <tr className="border-t border-background-100 align-top">
        <td className="px-3 py-2 tabular-nums text-foreground-500">{u.state === "finished" ? <i className="ri-check-line text-green-700" aria-label="Finished" /> : i - finished.length + 1}</td>
        <td className="px-3 py-2"><b>{u.code}</b><div className="text-xs text-foreground-500">{u.name}</div></td>
        <td className="px-3 py-2">{u.state === "finished"
          ? <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${TONE.finished}`}>{u.label}</span>
          : <><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${stage(u).c}`}>{stage(u).t}</span>
            {u.nyc && stage(u).t !== "Redo (NYC)" ? <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">NYC</span> : null}
            {u.state === "placed" ? <div className="mt-0.5 text-[11px] text-foreground-500">{u.label}</div> : null}</>}</td>
        <td className="px-3 py-2 text-xs">{u.state === "finished" ? (u.resultDate ? <>Result {fmtD(u.resultDate)}</> : "—")
          : u.state === "placed" ? <>{fmtD(u.start)} – {fmtD(u.end)}<div className="text-foreground-500">{u.batch}</div></> : "—"}</td>
        <td className="px-3 py-2 text-xs">{u.state === "finished" ? "—" : u.nextStart ? <>{fmtD(u.nextStart)} – {fmtD(u.nextEnd)}{u.start && u.nextStart < u.start ? <div className="font-semibold text-green-700">Sooner than now</div> : null}</> : <span className="text-foreground-500">Not in the master calendar ahead</span>}</td>
        <td className="space-y-1 px-3 py-2 text-right">{u.state !== "finished" && !ended ? <button type="button" className={`${btn} block w-full`} disabled={busy} onClick={() => openPick(u.unitId)}>Move to batch…</button> : null}
          {u.state !== "finished" && u.regularStart && u.label !== "Regular" ? <button type="button" className={`${btn} block w-full`} disabled={busy}
          title={`Regular batch: ${fmtD(u.regularStart)} – ${fmtD(u.regularEnd)}`} onClick={() => void toRegular(u.unitId, u.code, u.regularStart, u.regularEnd)}>Move to regular</button> : null}
          {u.state !== "finished" && catchUp && u.batchType !== "catch_up" ? <button type="button" className={`${btn} block w-full`} disabled={busy}
          onClick={() => openMove(u)}>{missOf(u.unitId) ? "Catch up missed hours…" : "Move to catch-up…"}</button> : null}
          {!catchUp && u.state !== "finished" ? <span className="text-xs text-foreground-400">No catch-up batch</span> : null}</td>
      </tr>
      {picking === u.unitId ? <tr className="bg-primary-50"><td colSpan={6} className="px-3 py-2 text-xs" data-testid="unit-batch-options">
        <div className="mb-2 flex flex-wrap items-end gap-2">
          <span className="font-semibold text-foreground-800">Batches running {u.code}{missOf(u.unitId) ? ` · ${hrs(missOf(u.unitId)!.missedHours)} missed` : ""}</span>
          <label>From<input type="date" className={input} value={pickFrom} onChange={(e) => { setPickFrom(e.target.value); void loadOptions(u.unitId, e.target.value); }} /></label>
          <button type="button" className={btn} onClick={() => setPicking(null)}>Close</button>
        </div>
        {opts === null ? <p>Loading…</p> : !opts.length ? <p>No batch runs {u.code} from {fmtD(pickFrom)}.{catchUp ? " Use Catch up missed hours… / Move to catch-up… to give it its own dates in the catch-up batch." : ""}</p>
          : <table className="w-full text-left"><thead className="text-[10px] uppercase text-foreground-500"><tr><th className="py-1 pr-2">Batch</th><th className="py-1 pr-2">Dates</th><th className="py-1 pr-2">From {fmtD(pickFrom)}</th><th className="py-1 pr-2">Seats</th><th className="py-1 pr-2">Clashes</th><th /></tr></thead>
            <tbody>{opts.map((o) => <tr key={o.unitBatchId} className="border-t border-background-200">
              <td className="py-1 pr-2"><b>{o.batch}</b> <span className="text-foreground-500">· {o.type === "catch_up" ? "Catch-up" : o.type === "prerequisite" ? "Prerequisite" : "Regular"}{o.ownIntake ? " · own intake" : o.intake ? ` · ${o.intake}` : ""}</span></td>
              <td className="py-1 pr-2">{fmtD(o.start)} – {fmtD(o.end)}</td>
              <td className="py-1 pr-2">{o.classes} classes · {hrs(o.hours)}{missOf(u.unitId) && Number(o.hours) < Number(missOf(u.unitId)!.missedHours) ? <span className="text-amber-700"> (less than missed)</span> : null}</td>
              <td className="py-1 pr-2">{o.seatsLeft == null ? "no limit" : o.seatsLeft}</td>
              <td className="py-1 pr-2">{o.clashes ? <span className="text-red-700">{o.clashes}</span> : 0}</td>
              <td className="py-1 text-right">{o.current ? <span className="text-green-800">Current</span> : <button type="button" className={`${btn} border-primary-600 bg-primary-600 text-white hover:bg-primary-700`} disabled={busy} onClick={() => void moveTo(u.code, o)}>Move here</button>}</td>
            </tr>)}</tbody></table>}
      </td></tr> : null}
</Fragment>)}</tbody>
    </table></div>
    {away ? <div className={`border-t border-background-200 px-3 py-2 text-sm ${ended ? "bg-background-100 text-foreground-800" : "bg-red-50 text-red-900"}`} role="status" data-testid="enrolment-status-banner">
      <b className="capitalize">{status}</b>{openPause ? <> since {fmtD(openPause.start)} · {openPause.expectedReturn ? `expected back ${fmtD(openPause.expectedReturn)}` : "no return date yet"}{openPause.reason ? ` · ${openPause.reason}` : ""}</> : null}
      {ended ? ". The remaining units are not attended." : ". Classes in this time are missed: each unit below shows what was missed; use Move to batch… or Catch up missed hours… to place it again."}
    </div> : null}
    {missed && missed.pauses.length ? <div className="border-t border-background-200 bg-amber-50 px-3 py-2 text-sm text-amber-950" data-testid="enrolment-missed">
      <p className="font-semibold">Missed while {missed.pauses[0].kind === "deferral" ? "deferred" : "suspended"}: {missed.unitsMissed} unit{missed.unitsMissed === 1 ? "" : "s"} · {missed.missedClasses} classes · {hrs(missed.missedHours)}</p>
      <ul className="mt-0.5 text-xs">{missed.pauses.map((p) => <li key={p.id}>{p.kind === "deferral" ? "Deferred" : "Suspended"} {fmtD(p.start)} – {p.actualReturn ? `returned ${fmtD(p.actualReturn)}` : p.expectedReturn ? `expected back ${fmtD(p.expectedReturn)}` : "no return date yet (counted to today)"}{p.reason ? ` · ${p.reason}` : ""}</li>)}</ul>
      {missed.units.some((m) => m.missedClasses > 0) ? <table className="mt-2 w-full text-left text-xs"><thead className="text-[10px] uppercase text-amber-900/70"><tr><th className="py-1 pr-2">Unit</th><th className="py-1 pr-2">Its classes</th><th className="py-1 pr-2">Missed</th><th className="py-1 pr-2">Hours missed</th><th className="py-1 pr-2">Still in class</th><th /></tr></thead>
        <tbody>{missed.units.filter((m) => m.missedClasses > 0).map((m) => { const u = cal.units.find((x) => x.unitId === m.unitId); return <tr key={m.unitId} className="border-t border-amber-200">
          <td className="py-1 pr-2"><b>{m.code}</b>{m.batch ? <span className="text-amber-900/70"> · {m.batch} {fmtD(m.start)} – {fmtD(m.end)}</span> : null}</td>
          <td className="py-1 pr-2">{m.classes} · {hrs(m.hours)}</td>
          <td className="py-1 pr-2">{m.gap === "full" ? <b className="text-red-700">All {m.missedClasses}</b> : <>{m.missedClasses} ({fmtD(m.missedFrom)} – {fmtD(m.missedTo)})</>}</td>
          <td className="py-1 pr-2 font-semibold">{hrs(m.missedHours)}{m.unitHours ? <span className="font-normal text-amber-900/70"> of {hrs(m.unitHours)}</span> : null}</td>
          <td className="py-1 pr-2">{hrs(Number(m.hours) - Number(m.missedHours))}</td>
          <td className="py-1 text-right">{u && u.state !== "finished" && catchUp && u.batchType !== "catch_up" ? <button type="button" className={btn} disabled={busy} onClick={() => openMove(u)}>Allocate to catch-up</button>
            : u?.batchType === "catch_up" ? <span className="text-green-800">In catch-up</span> : null}</td>
        </tr>; })}</tbody></table> : <p className="mt-1 text-xs">No class of a remaining unit falls in the pause.</p>}
    </div> : null}
    {moving && cal.intake && catchUp ? <CatchUpDialog enrolmentId={enrolmentId} groupId={cal.intake.id} catchUpName={catchUp.name}
      unit={cal.units.find((x) => x.unitId === moving)!} missed={missOf(moving) ?? null} start={f.start} hours={f.hours}
      onClose={() => setMoving(null)} onDone={(msg) => { setMoving(null); onChanged(msg); }} /> : null}
  </section>;
}
