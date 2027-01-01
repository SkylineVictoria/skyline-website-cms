import { rtoZone } from "@/lib/brandText";
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button } from '@/pages/admin/components/ui';
import { CourseOutcomes } from '@/components/axcelerate/AxcelerateCourseOutcomes';
import { useFinishCourses } from '@/lib/axcelerateCourseSetup';
import {
  axcelerateStudentRoster, cancelImport, continueAxcelerateImport, runAxcelerateImport, STUDENT_OUTCOME,
  type ImportRun, type PrecheckProblem, type RosterEntry, type StudentResult,
} from '@/lib/axcelerateImport';
import SearchableSelect from "@/components/ui/SearchableSelect";

/**
 * Students: list, check a few, import the OK ones (owner 2026-12-05 / 06).
 * AXCELERATE-STUDENT-ROSTER: "Load student list" reads who is enrolled in aXcelerate (name, aXcelerate status, class) and nothing else.
 * AXCELERATE-PICK-FIVE: the admin checks 5 or 10 students at a time ("import 5 at a time, not all"); the check writes nothing. The
 * Show drop-down: Not checked yet / Active, ready to import (OK) / Inactive, needs a fix (View problem) / Imported. Only OK students
 * can be selected for import. A problem that holds back several students (a class without CoE / VoE, a course's calendar) is shown
 * once, with how to fix it. An open student run (left by a closed page) can be stopped here.
 */
// rule-policy: technical axcelerate-precheck 2026-12-05 owner (AXCELERATE-PRECHECK): these problem kinds belong to a course or class and are listed once for every student they hold back; wording and grouping only, no configurable value.
const SHARED = new Set(['course', 'units', 'calendar', 'class', 'batch', 'side']);
// rule-policy: technical axcelerate-pick-five 2026-12-05 owner (AXCELERATE-PICK-FIVE): an aXcelerate enrolment is not active when it is completed, withdrawn, cancelled, discontinued, deferred or suspended (the import's own reading); no configurable value.
const NOT_ACTIVE = /(withdraw|cancel|discontinu|complete|defer|suspend)/i;
type Show = 'todo' | 'ok' | 'fix' | 'done';
// AXCELERATE-PICK-FIVE (owner 2026-12-06: "a table, 5 students at a time with a check box, the last column ready to import; Next brings 5
// more; never more than 5 selected").
// rule-policy: technical axcelerate-pick-five 2026-12-06 owner (AXCELERATE-PICK-FIVE): 5 students a page and at most 5 selected; no configurable value.
const PAGE = 5;
type Result = StudentResult & { at?: string };
const IMPORTED = new Set(['created', 'updated', 'unchanged', 'linked']);
/** Where a student stands: not checked, OK to import, needs a fix, or imported. */
// rule-policy: technical axcelerate-pick-five 2026-12-05 owner (AXCELERATE-PICK-FIVE): the four student lists (not checked / ready / needs a fix / imported); wording only, no configurable value.
const stateOf = (r?: Result): Show => (!r ? 'todo' : r.action === 'ready' ? 'ok' : IMPORTED.has(r.action) ? 'done' : 'fix');
const SHOW_LABEL: Record<Show | 'all', string> = { all: 'All students', todo: 'Not checked yet', ok: 'Ready to import', fix: 'Needs a fix', done: 'Imported' };

// AXCELERATE-IMPORT-FLOW (owner 2026-12-10: "show me ui so nothing is missed while importing"): every student is shown against each
// thing they need (campus, course, units, rooms and trainers, class, master and weekly calendar, batch seat, student details); a cell
// is green, amber (what is missing, with the step that fixes it) or locked (waits for an earlier one). Built from the check's problems.
// rule-policy: technical axcelerate-import-flow 2026-12-10 owner (AXCELERATE-IMPORT-FLOW): the check's problem kinds shown as columns; wording and grouping only, no configurable value.
type Col = 'campus' | 'course' | 'units' | 'rooms' | 'class' | 'master' | 'weekly' | 'batch' | 'student';
const COLS: [Col, string, string][] = [['campus', 'Campus', 'ri-map-pin-line'], ['course', 'Course', 'ri-book-2-line'], ['units', 'Units', 'ri-stack-line'],
  ['rooms', 'Rooms · trainers', 'ri-door-open-line'], ['class', 'Class', 'ri-team-line'], ['master', 'Master', 'ri-calendar-2-line'],
  ['weekly', 'Weekly', 'ri-calendar-schedule-line'], ['batch', 'Batch seat', 'ri-armchair-line'], ['student', 'Student details', 'ri-user-line']];
const COL_LABEL = Object.fromEntries(COLS.map(([c, l]) => [c, l])) as Record<Col, string>;
/** The step of the import overview that fixes a column (opened in place of this drawer). */
const COL_STEP: Partial<Record<Col, string>> = { campus: 'campuses', course: 'courses', units: 'courses', rooms: 'rooms', master: 'master', weekly: 'weekly', batch: 'batches' };
const AFTER_COURSE: Col[] = ['units', 'rooms', 'class', 'master', 'weekly', 'batch'];
function colsOf(p: PrecheckProblem): Col[] {
  if (p.area === 'course') return ['course'];
  if (p.area === 'units') return ['units'];
  if (p.area === 'batch') return ['batch'];
  if (p.area === 'avetmiss' || p.area === 'student') return ['student'];
  if (p.area === 'calendar') return /master calendar\.$/i.test(p.problem) ? ['master', 'weekly'] : /weekly|VoE calendar|timetable/i.test(p.problem) ? ['weekly'] : ['master'];
  if (/campus|location/i.test(p.problem)) return ['campus'];
  if (/\broom|trainer/i.test(p.problem)) return ['rooms'];
  return ['class'];
}
type Cell = 'done' | 'warn' | 'lock' | 'todo';
function cellsOf(r: Result | undefined, problems: PrecheckProblem[]): Record<Col, Cell> {
  const state = stateOf(r);
  const out = Object.fromEntries(COLS.map(([c]) => [c, state === 'todo' ? 'todo' : 'done'])) as Record<Col, Cell>;
  if (state !== 'fix') return out;
  for (const p of problems) for (const c of colsOf(p)) out[c] = 'warn';
  if (out.course === 'warn') for (const c of AFTER_COURSE) if (out[c] !== 'warn') out[c] = 'lock';
  if (!problems.length) out.student = 'warn';
  return out;
}
function CellMark({ s }: { s: Cell }) {
  return <span className={`grid h-7 w-7 place-items-center rounded-lg text-sm ${s === 'done' ? 'bg-emerald-50 text-emerald-600' : s === 'warn' ? 'bg-amber-100 text-amber-700' : s === 'lock' ? 'bg-background-100 text-foreground-300' : 'bg-background-50 text-foreground-300 ring-1 ring-background-200'}`}
    title={s === 'done' ? 'OK' : s === 'warn' ? 'Needs a fix' : s === 'lock' ? 'Waits for an earlier step' : 'Not checked yet'}>
    <i className={s === 'done' ? 'ri-check-line' : s === 'warn' ? 'ri-error-warning-line' : s === 'lock' ? 'ri-lock-line' : 'ri-subtract-line'} aria-hidden="true" /></span>;
}
const pill = 'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs';

const problemsOf = (r?: Result) => [...(r?.check?.problems ?? []), ...(r?.check?.qualifications ?? []).flatMap((q) => q.problems ?? [])];

function FixButton({ p, onStep }: { p: PrecheckProblem; onStep?: (step: string) => void }) {
  const cls = 'inline-flex items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100';
  const step = COL_STEP[colsOf(p)[0]];
  if (step && onStep) return <button type="button" className={cls} onClick={() => onStep(step)}>{p.action?.label ?? 'Open the step'}<i className="ri-arrow-right-line" aria-hidden="true" /></button>;
  return p.action?.path ? <Link className={cls} to={p.action.path}>{p.action.label}<i className="ri-arrow-right-line" aria-hidden="true" /></Link> : null;
}

function TableRow({ s, r, on, checking, disabled, open, onOpen, onToggle, onStep, onWizard }: { s: RosterEntry; r?: Result; on: boolean; checking: boolean; disabled: boolean;
  open: boolean; onOpen: () => void; onToggle: () => void; onStep?: (step: string) => void; onWizard?: () => void }) {
  const state = stateOf(r);
  const problems = problemsOf(r);
  const cells = cellsOf(r, problems);
  const waits = cells.course === 'warn';
  const side = r?.check?.side;
  const edge = '[&>td]:border-y [&>td]:border-background-200 [&>td:first-child]:rounded-l-xl [&>td:first-child]:border-l [&>td:last-child]:rounded-r-xl [&>td:last-child]:border-r';
  return <>
    <tr className={`align-middle ${state === 'ok' ? 'bg-emerald-50/40' : 'bg-white'} ${state === 'fix' ? 'cursor-pointer' : ''} ${edge}`} data-testid="axcelerate-pick-row" onClick={() => { if (state === 'fix') onOpen(); }}>
      <td className="pl-3" onClick={(e) => e.stopPropagation()}>
        <input type="checkbox" className="h-4 w-4 accent-primary-600" checked={on} disabled={disabled || state !== 'ok'} onChange={onToggle}
          aria-label={`Select ${s.name}`} title={state === 'ok' ? 'Select to import' : 'Only students ready to import can be selected'} />
      </td>
      <td className="px-2 py-2.5">
        <b className="text-foreground-950">{s.name || `aXcelerate ${s.id}`}</b> <span className="text-[11px] text-foreground-400">#{s.id}</span>
        {/* // rule-policy: technical axcelerate-student-roster 2026-12-06 owner (AXCELERATE-STUDENT-ROSTER): student list, check 5 at a time, import OK ones; wording and read-only listing, no configurable value. */}
        <span className="mt-0.5 flex flex-wrap gap-1">
          <span className={`${pill} bg-background-100 text-foreground-600`}>{s.course || 'Class not named'}</span>
          {side ? <span className={`${pill} bg-primary-50 text-primary-800`}>{side.toUpperCase() === 'COE' ? 'CoE' : side.toUpperCase() === 'VOE' ? 'VoE' : side}</span> : null}
          <span className={`${pill} ${NOT_ACTIVE.test(s.status) ? 'bg-background-100 text-foreground-500' : 'bg-emerald-50 text-emerald-800'}`}>{s.status}</span>
        </span>
      </td>
      {COLS.map(([c]) => <td key={c} className="px-1 text-center"><span className="inline-grid"><CellMark s={checking && state === 'todo' ? 'todo' : cells[c]} /></span></td>)}
      <td className="px-3 text-right whitespace-nowrap">
        {onWizard && state !== 'done' ? <button type="button" disabled={disabled} onClick={(e) => { e.stopPropagation(); onWizard(); }} data-testid="axcelerate-row-wizard"
          className="mr-2 inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold text-primary-700 ring-1 ring-primary-200 hover:bg-primary-50 disabled:opacity-50"><i className="ri-route-line" aria-hidden="true" />Step by step</button> : null}
        {checking && state === 'todo' ? <Badge tone="muted">Checking…</Badge>
          : state === 'ok' ? <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">Ready</span>
          : state === 'done' ? <Badge tone="primary">{STUDENT_OUTCOME[r!.action] ?? 'Imported'}</Badge>
          : state === 'todo' ? <span className="rounded-full bg-background-100 px-2.5 py-1 text-xs font-semibold text-foreground-600">Not checked</span>
          : waits ? <span className="rounded-full bg-background-100 px-2.5 py-1 text-xs font-semibold text-foreground-600"><i className="ri-lock-line mr-1" aria-hidden="true" />Waits for its course</span>
          : <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">{Math.max(1, problems.length)} to fix <i className={open ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'} aria-hidden="true" /></span>}
      </td>
    </tr>
    {open && state === 'fix' ? <tr><td /><td colSpan={COLS.length + 2} className="pb-2">
      <div className="space-y-2 rounded-xl bg-amber-50/50 p-3 ring-1 ring-amber-200" data-testid="axcelerate-fix-row">
        {problems.map((p) => <div key={p.problem} className="flex flex-wrap items-start gap-3">
          <span className="w-28 pt-0.5 text-xs font-bold uppercase text-amber-800">{colsOf(p).map((c) => COL_LABEL[c]).join(' · ')}</span>
          <span className="min-w-[16rem] flex-1 text-sm text-amber-900">{p.problem}<span className="mt-0.5 block text-xs text-foreground-700"><b>Fix: </b>{p.fix}</span></span>
          <FixButton p={p} onStep={onStep} />
        </div>)}
        {!problems.length ? <p className="text-sm text-red-700">{r?.message ?? STUDENT_OUTCOME[r?.action ?? ''] ?? 'Not imported.'}</p> : null}
      </div>
    </td></tr> : null}
  </>;
}

export default function AxcelerateStudentCheck({ runs, disabled, onDone, onStep, onReport, onWizard, reloadKey }: { runs?: ImportRun[]; disabled?: boolean; onDone?: () => void;
  /** Opens the overview step that fixes a problem. */ onStep?: (step: string) => void; /** Shows the report of a finished import. */ onReport?: (run: ImportRun) => void;
  /** Opens the step-by-step wizard for 1 to 5 students. */ onWizard?: (students: RosterEntry[], results: Record<string, Result>) => void; /** Bumped to read the list again. */ reloadKey?: number }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [roster, setRoster] = useState<RosterEntry[] | null>(null);
  const [listedAt, setListedAt] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [picked, setPicked] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const [show, setShow] = useState<Show | 'all'>('all');
  const [checking, setChecking] = useState<string[]>([]);
  const [find, setFind] = useState('');
  const [openRow, setOpenRow] = useState('');
  const finish = useFinishCourses();
  // A student run left open (the page that ran it was closed): it holds every import button until it is stopped.
  // rule-policy: technical axcelerate-student-roster 2026-12-06 owner (AXCELERATE-STUDENT-ROSTER): student list, check 5 or 10 at a time, import OK ones; wording and read-only listing, no configurable value.
  const open = runs?.find((r) => r.status === 'running' && r.entities.includes('students')) ?? null;

  const load = useCallback(async () => {
    try {
      const a = await axcelerateStudentRoster();
      setRoster(a.roster ?? []); setListedAt(a.listedAt);
      setResults(Object.fromEntries((a.results ?? []).map((r) => [r.contactId, r])));
    } catch (e) { setRoster([]); setError(e instanceof Error ? e.message : 'The student list could not be read.'); }
  }, []);
  useEffect(() => { void load(); }, [load, reloadKey]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const after = async () => { setPicked([]); await load(); setBusy(''); onDone?.(); };
  const go = async (label: string, start: Parameters<typeof runAxcelerateImport>[0], progress: (r: ImportRun) => string, imports = false) => {
    setError(''); setBusy(`${label}…`);
    // rule-policy: technical axcelerate-student-roster 2026-12-06 owner (AXCELERATE-STUDENT-ROSTER): student list, check 5 or 10 at a time, import OK ones; wording and read-only listing, no configurable value.
    try { const r = await runAxcelerateImport(start, (x) => setBusy(x.status === 'running' ? progress(x) : `${label}…`)); if (imports) { await finish.after(r); onReport?.(r); } }
    catch (e) { setError(e instanceof Error ? e.message : 'It stopped.'); }
    await after();
  };
  // rule-policy: technical axcelerate-student-roster 2026-12-06 owner (AXCELERATE-STUDENT-ROSTER): "Load student list" lists every enrolled aXcelerate student and checks or imports nothing; no configurable value.
  const loadList = () => go('Reading the student list from aXcelerate', { entities: ['students'], mode: 'page', listOnly: true },
    (r) => `Reading the student list from aXcelerate… ${r.cursor?.contacts?.length ?? 0} students so far`);
  const checkIds = async (ids: string[]) => {
    setChecking(ids);
    await go(`Checking ${ids.length} students`, { entities: ['students'], mode: 'page', check: true, students: { scope: 'list', contactIds: ids } },
      (r) => `Checking these students… ${r.cursor?.contactIndex ?? 0} of ${ids.length}`);
    setChecking([]);
  };
  const importPicked = () => go(`Importing ${picked.length} students`, { entities: ['students'], mode: 'page', students: { scope: 'list', contactIds: picked } },
    (r) => `Importing students… ${r.cursor?.contactIndex ?? 0} of ${picked.length}`, true);
  // A list reading left open (the page was closed): finish it from where it stopped; it reads the list only.
  const resume = async () => {
    if (!open) return;
    setError(''); setBusy('Reading the student list from aXcelerate…');
    try { await continueAxcelerateImport(open.id, (r) => setBusy(`Reading the student list from aXcelerate… ${r.cursor?.contacts?.length ?? 0} students so far`)); }
    catch (e) { setError(e instanceof Error ? e.message : 'It stopped.'); }
    await after();
  };
  const stop = async () => {
    if (!open) return;
    setError(''); setBusy('Stopping the open run…');
    try { await cancelImport(open.id); await continueAxcelerateImport(open.id); } catch (e) { setError(e instanceof Error ? e.message : 'It could not be stopped.'); }
    await after();
  };

  const list = useMemo(() => roster ?? [], [roster]);
  const byState = useMemo(() => {
    const m: Record<Show, RosterEntry[]> = { todo: [], ok: [], fix: [], done: [] };
    for (const s of list) m[stateOf(results[s.id])].push(s);
    return m;
  }, [list, results]);
  const off = !!busy || !!disabled || !!open;
  const q = find.trim().toLowerCase();
  const filtered = (show === 'all' ? list : byState[show]).filter((x) => !q || `${x.name} ${x.course} ${x.id}`.toLowerCase().includes(q));
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const at = Math.min(page, pages - 1);
  const rows = filtered.slice(at * PAGE, at * PAGE + PAGE);
  const ready = rows.filter((x) => stateOf(results[x.id]) === 'ok').map((x) => x.id);
  const unchecked = rows.filter((x) => stateOf(results[x.id]) === 'todo').map((x) => x.id);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < PAGE ? [...p, id] : p));
  const allOn = ready.length > 0 && ready.every((id) => picked.includes(id));
  // Next / Previous: a new page of 5; its students not checked yet are checked at once (the check writes nothing).
  const goTo = (n: number) => {
    const next = Math.max(0, Math.min(n, pages - 1));
    setPage(next); setPicked([]);
    const ids = filtered.slice(next * PAGE, next * PAGE + PAGE).filter((x) => stateOf(results[x.id]) === 'todo').map((x) => x.id);
    if (ids.length && !off) void checkIds(ids);
  };
  const changeShow = (v: Show | 'all') => { setShow(v); setPage(0); setPicked([]); };
  // Problems that hold back several students: shown once.
  const shared = useMemo(() => {
    const m = new Map<string, { p: PrecheckProblem; n: number }>();
    for (const s of byState.fix) for (const p of problemsOf(results[s.id])) {
      if (!SHARED.has(p.area)) continue;
      const g = m.get(p.problem) ?? { p, n: 0 };
      g.n++; m.set(p.problem, g);
    }
    return [...m.values()].filter((g) => g.n > 1).sort((a, b) => b.n - a.n);
  }, [byState, results]);

  return <div className="space-y-3 rounded border border-background-200 p-3" data-testid="axcelerate-student-check">
    {open ? <div className="space-y-2 rounded border border-amber-300 bg-amber-50 p-2" role="alert" data-testid="axcelerate-open-run">
      {open.cursor?.listOnly
        // rule-policy: technical axcelerate-student-roster 2026-12-06 owner (AXCELERATE-STUDENT-ROSTER): the list reading imports nothing; students are imported 5 at a time; wording only, no configurable value.
        ? <p className="font-medium text-amber-900">The student list is still being read from aXcelerate (started {new Date(open.started_at).toLocaleString("en-AU", { timeZone: rtoZone() })}; {open.cursor?.studentCourseIndex ?? 0} of {open.cursor?.studentCourses?.length ?? '?'} courses read, {open.cursor?.contacts?.length ?? 0} students found so far). This only reads the list: nobody is imported. Finish reading it, then check and import 5 students at a time.</p>
        : <p className="font-medium text-amber-900">A student run is still open (started {new Date(open.started_at).toLocaleString("en-AU", { timeZone: rtoZone() })}, {open.cursor?.contactIndex ?? 0} of {open.cursor?.contacts?.length ?? '?'} students done). Stop it to use the buttons below. Nothing already imported is undone.</p>}
      <div className="flex flex-wrap gap-2">
        {open.cursor?.listOnly ? <Button size="sm" variant="primary" icon="ri-play-line" disabled={!!busy} onClick={() => void resume()} data-testid="axcelerate-open-run-finish">Finish reading the list</Button> : null}
        <Button size="sm" variant="outline" icon="ri-stop-circle-line" disabled={!!busy} onClick={() => void stop()} data-testid="axcelerate-open-run-stop">Stop it</Button>
      </div>
    </div> : null}

    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-foreground-700">{roster === null ? 'Reading…' : list.length
        ? <>{list.length} students in aXcelerate{listedAt ? ` (list read ${new Date(listedAt).toLocaleString("en-AU", { timeZone: rtoZone() })})` : ''}</>
        // rule-policy: technical axcelerate-student-roster 2026-12-06 owner (AXCELERATE-STUDENT-ROSTER): student list, check 5 or 10 at a time, import OK ones; wording and read-only listing, no configurable value.
        : 'Press Load student list to see who is enrolled in aXcelerate. It only reads the list (nobody is imported); then you check and import 5 students at a time.'}</p>
      <Button size="sm" variant={list.length ? 'outline' : 'primary'} icon="ri-refresh-line" disabled={off} onClick={() => void loadList()} data-testid="axcelerate-roster-load">
        {list.length ? 'Reload list' : 'Load student list'}</Button>
    </div>
    {/* // rule-policy: technical axcelerate-student-roster 2026-12-06 owner (AXCELERATE-STUDENT-ROSTER): student list, check 5 or 10 at a time, import OK ones; wording and read-only listing, no configurable value. */}
    {busy && <p className="font-medium text-primary-800" role="status">{busy}</p>}
    {error && <p className="text-red-700" role="alert">{error}</p>}
    <CourseOutcomes busy={finish.busy} outcomes={finish.outcomes} />

    {list.length ? <>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-foreground-700">Show
          <SearchableSelect className="rounded border border-background-300 bg-background-50 px-2 py-1" value={show} data-testid="axcelerate-pick-show" onChange={(e) => changeShow(e.target.value as Show | 'all')}>
            <option value="all">{SHOW_LABEL.all} ({list.length})</option>
            {(['todo', 'ok', 'fix', 'done'] as Show[]).map((v) => <option key={v} value={v}>{SHOW_LABEL[v]} ({byState[v].length})</option>)}
          </SearchableSelect>
        </label>
        <input type="search" className="min-w-0 flex-1 rounded border border-background-300 bg-background-50 px-2 py-1" placeholder="Find a student or class"
          value={find} onChange={(e) => { setFind(e.target.value); setPage(0); setPicked([]); }} aria-label="Find a student or class" />
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[56rem] border-separate border-spacing-y-1.5 text-sm" data-testid="axcelerate-student-table">
          <thead>
            <tr className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">
              <th className="w-8 pl-3 text-left"><input type="checkbox" className="h-4 w-4 accent-primary-600" checked={allOn} disabled={off || !ready.length}
                onChange={() => setPicked(allOn ? [] : ready)} aria-label="Select every student ready to import on this page" /></th>
              <th className="px-2 text-left">Student</th>
              {COLS.map(([c, l, ic]) => <th key={c} className="px-1 text-center font-semibold"><i className={`${ic} block text-base text-foreground-400`} aria-hidden="true" /><span className="block leading-tight">{l}</span></th>)}
              <th className="px-2 text-right">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => <TableRow key={x.id} s={x} r={results[x.id]} on={picked.includes(x.id)} checking={checking.includes(x.id)} disabled={off}
              open={openRow === x.id} onOpen={() => setOpenRow(openRow === x.id ? '' : x.id)} onToggle={() => toggle(x.id)} onStep={onStep}
              onWizard={onWizard ? () => onWizard([x], results) : undefined} />)}
            {!rows.length ? <tr><td colSpan={COLS.length + 3} className="p-3 text-foreground-600">No student here{q ? ' matches' : ''}.</td></tr> : null}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-2" data-testid="axcelerate-student-pager">
        <span className="text-foreground-700">{filtered.length ? `${at * PAGE + 1}–${at * PAGE + rows.length} of ${filtered.length}` : '0 of 0'}</span>
        <Button size="sm" variant="outline" icon="ri-arrow-left-s-line" disabled={off || at === 0} onClick={() => goTo(at - 1)} data-testid="axcelerate-page-prev">Previous</Button>
        <Button size="sm" variant="outline" disabled={off || at >= pages - 1} onClick={() => goTo(at + 1)} data-testid="axcelerate-page-next">Next 5 <i className="ri-arrow-right-s-line" aria-hidden="true" /></Button>
        {unchecked.length ? <Button size="sm" variant="outline" icon="ri-search-eye-line" disabled={off} onClick={() => void checkIds(unchecked)} data-testid="axcelerate-page-check">Check these {unchecked.length}</Button> : null}
        {/* // rule-policy: technical axcelerate-student-wizard 2026-12-10 owner (AXCELERATE-STUDENT-WIZARD): the page's students not imported yet (at most 5) go through the wizard; no configurable value. */}
        {onWizard && rows.some((x) => stateOf(results[x.id]) !== 'done') ? <Button size="sm" icon="ri-route-line" disabled={off}
          onClick={() => onWizard(rows.filter((x) => stateOf(results[x.id]) !== 'done'), results)} data-testid="axcelerate-page-wizard">
          Step by step ({rows.filter((x) => stateOf(results[x.id]) !== 'done').length})</Button> : null}
        <span className="flex-1" />
        <Button size="sm" icon="ri-download-2-line" disabled={off || !picked.length} onClick={() => void importPicked()} data-testid="axcelerate-pick-import">
          Import selected ({picked.length} of {PAGE})</Button>
      </div>
      <p className="text-foreground-600">Next brings the next 5 students and checks them (checking changes nothing). Tick the ones that are Ready to import, at most 5, and press Import selected. Press a row with something to fix to see what stops the student, how to fix it, and the step that fixes it.</p>

      {shared.length ? <details data-testid="axcelerate-check-shared">
        <summary className="cursor-pointer font-medium">Fix once for many students ({shared.length})</summary>
        <ul className="mt-2 space-y-2">{shared.map((g) => <li key={g.p.problem} className="rounded border border-amber-300 bg-amber-50 p-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">{colsOf(g.p).map((c) => COL_LABEL[c]).join(' · ')} · holds back {g.n} students</p>
          <p className="font-medium text-foreground-900">{g.p.problem}</p>
          <p className="text-foreground-700"><span className="font-semibold">Fix: </span>{g.p.fix}</p>
          <div className="mt-1"><FixButton p={g.p} onStep={onStep} /></div>
        </li>)}</ul>
      </details> : null}
    </> : null}
  </div>;
}
