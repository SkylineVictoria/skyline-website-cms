import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import StudentAssessmentPage from "@/pages/agency/assessments/detail/page";
import StudentPracticePage from "@/pages/agency/practice/page";
import { Badge, SectionTabs } from "@/pages/admin/components/ui";
import { PageHeading, PortalEmpty, PortalError, PortalLoading } from "@/pages/agency/components/PortalUI";
import ProgressList, { type Progress } from "@/components/assessment/ProgressList";
import { asmStudent, fmtDate, fmtDateTime, OUTCOME_LABEL, STATE_LABEL } from "@/lib/assessment/api";

export interface MyAssessment {
  assignmentId: string; assessmentId: string; title: string; code: string | null; description: string; unitCode: string | null; unitName: string | null; courseName: string; batchName: string;
  availableFrom: string; dueAt: string; lateUntil: string | null; status: string; maxAttempts: number;
  attempts: { id: string; attemptNo: number; state: string; outcome: string | null; submittedAt: string | null; dueAt: string | null; receiptNo: string | null; acknowledgedAt?: string | null; finalising?: boolean }[];
  events: { kind: string; title: string; startsAt: string; endsAt: string | null; room: string | null }[];
}

const TABS = [{ id: "assessments", label: "My assessments", icon: "ri-file-list-3-line" }, { id: "progress", label: "Results & progress", icon: "ri-award-line" }];

type Tone = "primary" | "accent" | "success" | "warn" | "muted";
// rule-policy: technical student-assessments-by-unit 2026-12-04 owner (STUDENT-ASSESSMENTS-BY-UNIT): portal layout only; opening time from the database; no configurable value.
type Phase = "open" | "upcoming" | "done";

/** Where an assessment stands for the student: not open yet (Start greyed out until it opens), open (start / continue) or done. */
function phaseOf(a: MyAssessment, now: number): Phase {
  const last = a.attempts[a.attempts.length - 1];
  // rule-policy: technical student-assessments-by-unit 2026-12-04 owner (STUDENT-ASSESSMENTS-BY-UNIT): portal layout only; opening time from the database; no configurable value.
  if (!last && now < new Date(a.availableFrom).getTime()) return "upcoming";
  if (last?.state === "final" && !last.finalising) return "done";
  return "open";
}

function statusOf(a: MyAssessment, now: number): { label: string; tone: Tone } {
  const last = a.attempts[a.attempts.length - 1];
  // rule-policy: technical student-assessments-by-unit 2026-12-04 owner (STUDENT-ASSESSMENTS-BY-UNIT): portal layout only; opening time from the database; no configurable value.
  if (!last) return now < new Date(a.availableFrom).getTime() ? { label: "Not open yet", tone: "muted" } : now > new Date(a.dueAt).getTime() ? { label: "Overdue · not started", tone: "warn" } : { label: "Ready to start", tone: "accent" };
  if (last.state === "draft") return now > new Date(last.dueAt ?? a.dueAt).getTime() ? { label: `Overdue · attempt ${last.attemptNo} in progress`, tone: "warn" } : { label: `Attempt ${last.attemptNo} in progress`, tone: "accent" };
  // ASM-OFFICE-USE (owner 2026-12-01 decision G): a final result shows once office use is done
  if (last.state === "final" && last.finalising) return { label: "Result being finalised", tone: "primary" };
  if (last.state === "final") return { label: last.outcome ? OUTCOME_LABEL[last.outcome] : "Final", tone: last.outcome === "S" ? "success" : "warn" };
  if (last.state === "returned") return { label: last.outcome ? `${OUTCOME_LABEL[last.outcome] ?? last.outcome} · resubmit` : "Returned", tone: "warn" };
  return { label: STATE_LABEL[last.state] ?? last.state, tone: "primary" };
}

const actionLabel = (a: MyAssessment) => {
  const last = a.attempts[a.attempts.length - 1];
  if (!last) return "Start";
  if (last.state === "draft") return "Continue";
  if (last.state === "returned") return "Resubmit";
  return "View";
};

interface UnitGroup { key: string; code: string | null; name: string | null; outcome: string | null; items: MyAssessment[] }

/** STUDENT-ASSESSMENTS-BY-UNIT (owner, 2026-12-04: "clean UI to the student: all units with their assessments, which are open, and grey out
 *  the start button if the assessment hasn't started yet"): every unit of the student's course (Results & progress data) with its
 *  assessments; filter All / Open now / Coming up / Done. Start is disabled until the student's own opening time (asm_available_for; the
 *  server refuses an early open as well). */
// rule-policy: technical student-assessments-by-unit 2026-12-04 owner (STUDENT-ASSESSMENTS-BY-UNIT): portal layout only; opening time from the database; no configurable value.
export default function StudentAssessmentsPage() {
  const [tab, setTab] = useState("assessments");
  const [rows, setRows] = useState<MyAssessment[] | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [progressFailed, setProgressFailed] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<"all" | Phase>("all");
  const [now, setNow] = useState(() => Date.now());
  // STAY-ON-SCREEN (owner, 2026-12-04): an assessment (?open=<id>) or its practice (?practise=1&assessment=<id>) opens in a drawer over the list
  const [params, setParams] = useSearchParams();
  const openId = params.get("open");
  const practising = params.has("practise");
  const openAssessment = (id: string) => setParams({ open: id });
  const openPractice = (id: string) => setParams({ practise: "1", assessment: id });
  const closeDrawer = () => { setParams({}); void load(); };
  const load = useCallback(async () => {
    try { setRows(await asmStudent<MyAssessment[]>("my_assessments")); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Your assessments did not load."); }
    setProgressFailed(false);
    void asmStudent<Progress>("progress").then(setProgress).catch(() => { setProgress(null); setProgressFailed(true); });
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  // an assessment that opens while the page is open becomes startable without a reload
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(t); }, []);

  const groups = useMemo<UnitGroup[]>(() => {
    if (!rows) return [];
    const byId = new Map(rows.map((a) => [a.assignmentId, a]));
    const used = new Set<string>();
    const out: UnitGroup[] = [];
    for (const u of progress?.units ?? []) {
      const items = u.assessments.map((x) => byId.get(x.assignmentId)).filter((a): a is MyAssessment => Boolean(a));
      items.forEach((a) => used.add(a.assignmentId));
      out.push({ key: u.unitId, code: u.unitCode, name: u.unitName, outcome: u.outcome, items });
    }
    // assessments the progress list did not name (or progress not loaded): grouped by their unit code
    for (const a of rows.filter((x) => !used.has(x.assignmentId))) {
      const key = a.unitCode ?? `other-${a.assignmentId}`;
      const g = out.find((x) => x.key === key || (a.unitCode && x.code === a.unitCode));
      if (g) g.items.push(a); else out.push({ key, code: a.unitCode, name: a.unitName ?? a.title, outcome: null, items: [a] });
    }
    // units with something to do first, then coming up (by opening time), then done, then units with no assessment yet
    const rank = (g: UnitGroup) => {
      const ph = g.items.map((a) => phaseOf(a, now));
      if (ph.includes("open")) return 0;
      // rule-policy: technical student-assessments-by-unit 2026-12-04 owner (STUDENT-ASSESSMENTS-BY-UNIT): portal layout only; opening time from the database; no configurable value.
      if (ph.includes("upcoming")) return 1;
      return g.items.length ? 2 : 3;
    };
    const first = (g: UnitGroup) => Math.min(...g.items.map((a) => new Date(a.availableFrom).getTime()), Number.MAX_SAFE_INTEGER);
    return out.sort((a, b) => rank(a) - rank(b) || first(a) - first(b) || (a.code ?? "").localeCompare(b.code ?? ""));
  }, [rows, progress, now]);

  const counts = useMemo(() => {
    // rule-policy: technical student-assessments-by-unit 2026-12-04 owner (STUDENT-ASSESSMENTS-BY-UNIT): portal layout only; opening time from the database; no configurable value.
    const c = { all: 0, open: 0, upcoming: 0, done: 0 };
    for (const a of rows ?? []) { c.all += 1; c[phaseOf(a, now)] += 1; }
    return c;
  }, [rows, now]);
  const shown = filter === "all" ? groups : groups.map((g) => ({ ...g, items: g.items.filter((a) => phaseOf(a, now) === filter) })).filter((g) => g.items.length);

  // ASM-RESULT-NOTICE (owner 2026-12-02): no list of results to sign: nothing comes back to the student after marking.
  return (
    <div>
      <PageHeading eyebrow="Assessments" title="My assessments" description="Your units and their assessments. Start one when it opens, submit with your declaration and read your assessor's feedback." />
      <div className="mt-6"><SectionTabs tabs={TABS} active={tab} onChange={setTab} /></div>
      {error ? <PortalError message={error} onRetry={() => void load()} /> : null}
      {tab === "assessments" ? (rows === null ? (error ? null : <PortalLoading label="Loading your assessments" />) : rows.length === 0 && !groups.length ? <PortalEmpty icon="ri-file-list-3-line" title="No assessments yet" message="When your units' assessments are set up they appear here." /> : (
        <>
          <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Show">
            {/* // rule-policy: technical student-assessments-by-unit 2026-12-04 owner (STUDENT-ASSESSMENTS-BY-UNIT): portal layout only; opening time from the database; no configurable value. */}
            {([["all", "All"], ["open", "Open now"], ["upcoming", "Coming up"], ["done", "Done"]] as const).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)} data-testid={`asm-filter-${id}`}
                className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${filter === id ? "border-primary-500 bg-primary-600 text-white" : "border-background-300 bg-white text-foreground-700 hover:bg-background-100"}`}>
                {label} <span className={filter === id ? "text-white/80" : "text-foreground-500"}>{counts[id]}</span></button>
            ))}
          </div>
          {shown.length === 0 ? <p className="rounded-card border border-dashed border-background-300 p-6 text-center text-sm text-foreground-600">Nothing here right now.</p> : (
            <ul className="space-y-3" data-testid="asm-units">
              {shown.map((g) => <UnitCard key={g.key} group={g} now={now} onOpen={openAssessment} onPractise={openPractice} />)}
            </ul>
          )}
        </>
      )) : null}
      {openId ? <Drawer title={titleOf(rows, openId)} onClose={closeDrawer} testId="asm-drawer">
        <StudentAssessmentPage key={openId} id={openId} onClose={closeDrawer} onSwitch={(id) => setParams({ open: id }, { replace: true })} /></Drawer> : null}
      {practising ? <Drawer title={`Practise · ${titleOf(rows, params.get("assessment") ?? "")}`} onClose={closeDrawer} testId="practice-drawer">
        <div className="pt-4"><StudentPracticePage embedded keep={{ practise: "1" }} /></div></Drawer> : null}
      {tab === "progress" ? (progress ? <ProgressList progress={progress} onOpenAssignment={openAssessment} /> : progressFailed ? <PortalError /> : <PortalLoading label="Loading your progress" />) : null}
    </div>
  );
}

const titleOf = (rows: MyAssessment[] | null, id: string) => {
  const a = rows?.find((x) => x.assignmentId === id);
  return a ? [a.unitCode, a.unitName ?? a.title].filter(Boolean).join(" · ") : "Assessment";
};

function UnitCard({ group, now, onOpen, onPractise }: { group: UnitGroup; now: number; onOpen: (id: string) => void; onPractise: (id: string) => void }) {
  return (
    <li className="overflow-hidden rounded-card border border-background-200 bg-background-50" data-testid="asm-unit">
      <div className="flex flex-wrap items-center gap-2 border-b border-background-200 bg-white px-4 py-3">
        {group.code ? <span className="rounded-md bg-primary-50 px-2 py-0.5 font-mono text-xs font-semibold text-primary-800">{group.code}</span> : null}
        <h2 className="min-w-0 flex-1 font-heading text-sm font-semibold text-foreground-950 sm:text-base">{group.name}</h2>
        {group.outcome ? <Badge tone={group.outcome === "C" ? "success" : "warn"}>{OUTCOME_LABEL[group.outcome] ?? group.outcome}</Badge> : null}
      </div>
      {group.items.length === 0 ? <p className="px-4 py-3 text-sm text-foreground-500">No assessment for this unit yet.</p> : (
        <ul className="divide-y divide-background-200">
          {group.items.map((a) => <AssessmentRow key={a.assignmentId} a={a} unitName={group.name} now={now} onOpen={onOpen} onPractise={onPractise} />)}
        </ul>
      )}
    </li>
  );
}

function AssessmentRow({ a, unitName, now, onOpen, onPractise }: { a: MyAssessment; unitName: string | null; now: number; onOpen: (id: string) => void; onPractise: (id: string) => void }) {
  const s = statusOf(a, now);
  const phase = phaseOf(a, now);
  // rule-policy: technical student-assessments-by-unit 2026-12-04 owner (STUDENT-ASSESSMENTS-BY-UNIT): portal layout only; opening time from the database; no configurable value.
  const notOpen = phase === "upcoming";
  // the assessment's own title only when it says more than the unit's code and name
  const title = a.title.replace(a.unitCode ?? "", "").trim() === (unitName ?? "").trim() ? "Assessment" : a.title;
  const used = a.attempts.length;
  return (
    <li className={`flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center ${notOpen ? "bg-background-100/60" : ""}`} data-testid="asm-row" data-phase={phase}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`text-sm font-semibold ${notOpen ? "text-foreground-500" : "text-foreground-900"}`}>{title}</span>
          <Badge tone={s.tone}>{s.label}</Badge>
        </div>
        <p className="mt-1 text-xs text-foreground-600">
          {/* ASM-WINDOW (owner, 2026-12-04: "Show assessment dates on My assessments page too"): the period it is open to this student */}
          {/* // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value. */}
          <i className={`${notOpen ? "ri-lock-line" : "ri-calendar-event-line"} mr-1`} aria-hidden="true" />Start <b>{fmtDate(a.availableFrom)}</b> · End <b>{fmtDate(a.dueAt)}</b>
          {/* // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value. */}
          {a.lateUntil && fmtDate(a.lateUntil) !== fmtDate(a.dueAt) ? ` · late until ${fmtDate(a.lateUntil)}` : ""}
          {used ? ` · ${used} of ${a.maxAttempts} attempts used` : ` · ${a.maxAttempts} attempts`}
        </p>
        {a.events.length ? <ul className="mt-1 text-xs text-foreground-600">{a.events.map((e, i) => <li key={i}><i className="ri-map-pin-line mr-1" aria-hidden="true" />{e.title}: {fmtDateTime(e.startsAt)}{e.room ? ` · ${e.room}` : ""}</li>)}</ul> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {a.unitCode && phase !== "done" ? <button type="button" className="rounded-md px-2.5 py-1.5 text-xs font-semibold text-primary-800 hover:bg-primary-50 dark:text-primary-300" onClick={() => onPractise(a.assignmentId)} data-testid="asm-practise">Practise</button> : null}
        {notOpen ? (
          <button type="button" disabled aria-disabled="true" title={`Opens ${fmtDateTime(a.availableFrom)}`} data-testid="asm-start-disabled"
            /* // rule-policy: technical student-assessments-by-unit 2026-12-04 owner (STUDENT-ASSESSMENTS-BY-UNIT): portal layout only; opening time from the database; no configurable value. */
            className="inline-flex cursor-not-allowed items-center gap-1 rounded-md bg-background-200 px-3 py-1.5 text-sm font-semibold text-foreground-500">
            <i className="ri-lock-line" aria-hidden="true" />Start</button>
        ) : (
          <button type="button" onClick={() => onOpen(a.assignmentId)} data-testid="asm-open"
            className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-sm font-semibold ${phase === "done" ? "border border-background-300 bg-white text-foreground-800 hover:bg-background-100" : "bg-primary-600 text-white hover:bg-primary-700"}`}>
            {actionLabel(a)}<i className="ri-arrow-right-line" aria-hidden="true" /></button>
        )}
      </div>
    </li>
  );
}
