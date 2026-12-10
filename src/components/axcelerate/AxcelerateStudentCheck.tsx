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
const AREA: Record<string, string> = { course: 'Course', units: 'Units', calendar: 'Master calendar', class: 'Class', batch: 'Batch', side: 'Class side (CoE / VoE)', avetmiss: 'AVETMISS', student: 'Student' };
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

function Fix({ p }: { p: PrecheckProblem }) {
  return <div className="space-y-1">
    <p className="font-medium text-foreground-900">{p.problem}</p>
    <p className="text-foreground-700"><span className="font-semibold">Fix: </span>{p.fix}</p>
    {p.action?.path ? <Link className="inline-flex items-center gap-1 font-medium text-primary-700 hover:underline" to={p.action.path}>
      <i className="ri-arrow-right-up-line" aria-hidden="true" />{p.action.label}</Link> : null}
  </div>;
}

const problemsOf = (r?: Result) => [...(r?.check?.problems ?? []), ...(r?.check?.qualifications ?? []).flatMap((q) => q.problems ?? [])];

function TableRow({ s, r, on, checking, disabled, onToggle }: { s: RosterEntry; r?: Result; on: boolean; checking: boolean; disabled: boolean; onToggle: () => void }) {
  const state = stateOf(r);
  const problems = problemsOf(r);
  return <tr className="border-t border-background-200 align-top" data-testid="axcelerate-pick-row">
    <td className="p-2">
      <input type="checkbox" className="h-5 w-5" checked={on} disabled={disabled || state !== 'ok'} onChange={onToggle}
        aria-label={`Select ${s.name}`} title={state === 'ok' ? 'Select to import' : 'Only students ready to import can be selected'} />
    </td>
    <td className="p-2">
      <p className="font-semibold">{s.name || `aXcelerate ${s.id}`}</p>
      {/* // rule-policy: technical axcelerate-student-roster 2026-12-06 owner (AXCELERATE-STUDENT-ROSTER): student list, check 5 at a time, import OK ones; wording and read-only listing, no configurable value. */}
      <p className="text-foreground-600">{s.course || 'Class not named'}</p>
      <p className={NOT_ACTIVE.test(s.status) ? 'text-foreground-500' : 'text-green-800'}>aXcelerate: {s.status}</p>
    </td>
    <td className="p-2">
      {checking && state === 'todo' ? <Badge tone="muted">Checking…</Badge>
        : state === 'ok' ? <Badge tone="success">Ready to import</Badge>
        : state === 'done' ? <Badge tone="primary">{STUDENT_OUTCOME[r!.action] ?? 'Imported'}</Badge>
        : state === 'todo' ? <Badge tone="muted">Not checked</Badge>
        : <details>
          <summary className="cursor-pointer"><Badge tone="warn">Needs a fix</Badge> <span className="font-medium text-red-800 underline">View problem</span></summary>
          <div className="mt-1 space-y-2">
            {problems.map((p) => <div key={p.problem}><p className="text-xs font-semibold uppercase tracking-wide text-red-800">{AREA[p.area] ?? p.area}</p><Fix p={p} /></div>)}
            {!problems.length ? <p className="text-red-700">{r?.message ?? STUDENT_OUTCOME[r?.action ?? ''] ?? 'Not imported.'}</p> : null}
          </div>
        </details>}
    </td>
  </tr>;
}

export default function AxcelerateStudentCheck({ runs, disabled, onDone }: { runs?: ImportRun[]; disabled?: boolean; onDone?: () => void }) {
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
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const after = async () => { setPicked([]); await load(); setBusy(''); onDone?.(); };
  const go = async (label: string, start: Parameters<typeof runAxcelerateImport>[0], progress: (r: ImportRun) => string, imports = false) => {
    setError(''); setBusy(`${label}…`);
    // rule-policy: technical axcelerate-student-roster 2026-12-06 owner (AXCELERATE-STUDENT-ROSTER): student list, check 5 or 10 at a time, import OK ones; wording and read-only listing, no configurable value.
    try { const r = await runAxcelerateImport(start, (x) => setBusy(x.status === 'running' ? progress(x) : `${label}…`)); if (imports) await finish.after(r); }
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
        ? <p className="font-medium text-amber-900">The student list is still being read from aXcelerate (started {new Date(open.started_at).toLocaleString()}; {open.cursor?.studentCourseIndex ?? 0} of {open.cursor?.studentCourses?.length ?? '?'} courses read, {open.cursor?.contacts?.length ?? 0} students found so far). This only reads the list: nobody is imported. Finish reading it, then check and import 5 students at a time.</p>
        : <p className="font-medium text-amber-900">A student run is still open (started {new Date(open.started_at).toLocaleString()}, {open.cursor?.contactIndex ?? 0} of {open.cursor?.contacts?.length ?? '?'} students done). Stop it to use the buttons below. Nothing already imported is undone.</p>}
      <div className="flex flex-wrap gap-2">
        {open.cursor?.listOnly ? <Button size="sm" variant="primary" icon="ri-play-line" disabled={!!busy} onClick={() => void resume()} data-testid="axcelerate-open-run-finish">Finish reading the list</Button> : null}
        <Button size="sm" variant="outline" icon="ri-stop-circle-line" disabled={!!busy} onClick={() => void stop()} data-testid="axcelerate-open-run-stop">Stop it</Button>
      </div>
    </div> : null}

    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-foreground-700">{roster === null ? 'Reading…' : list.length
        ? <>{list.length} students in aXcelerate{listedAt ? ` (list read ${new Date(listedAt).toLocaleString()})` : ''}</>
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
          <select className="rounded border border-background-300 bg-background-50 px-2 py-1" value={show} data-testid="axcelerate-pick-show" onChange={(e) => changeShow(e.target.value as Show | 'all')}>
            <option value="all">{SHOW_LABEL.all} ({list.length})</option>
            {(['todo', 'ok', 'fix', 'done'] as Show[]).map((v) => <option key={v} value={v}>{SHOW_LABEL[v]} ({byState[v].length})</option>)}
          </select>
        </label>
        <input type="search" className="min-w-0 flex-1 rounded border border-background-300 bg-background-50 px-2 py-1" placeholder="Find a student or class"
          value={find} onChange={(e) => { setFind(e.target.value); setPage(0); setPicked([]); }} aria-label="Find a student or class" />
      </div>

      <div className="overflow-x-auto rounded border border-background-200">
        <table className="w-full text-left" data-testid="axcelerate-student-table">
          <thead className="bg-background-50 text-foreground-700">
            <tr>
              <th className="w-10 p-2"><input type="checkbox" className="h-5 w-5" checked={allOn} disabled={off || !ready.length}
                onChange={() => setPicked(allOn ? [] : ready)} aria-label="Select every student ready to import on this page" /></th>
              <th className="p-2">Student</th>
              <th className="p-2">Ready to import</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => <TableRow key={x.id} s={x} r={results[x.id]} on={picked.includes(x.id)} checking={checking.includes(x.id)} disabled={off} onToggle={() => toggle(x.id)} />)}
            {!rows.length ? <tr><td colSpan={3} className="p-3 text-foreground-600">No student here{q ? ' matches' : ''}.</td></tr> : null}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-2" data-testid="axcelerate-student-pager">
        <span className="text-foreground-700">{filtered.length ? `${at * PAGE + 1}–${at * PAGE + rows.length} of ${filtered.length}` : '0 of 0'}</span>
        <Button size="sm" variant="outline" icon="ri-arrow-left-s-line" disabled={off || at === 0} onClick={() => goTo(at - 1)} data-testid="axcelerate-page-prev">Previous</Button>
        <Button size="sm" variant="outline" disabled={off || at >= pages - 1} onClick={() => goTo(at + 1)} data-testid="axcelerate-page-next">Next 5 <i className="ri-arrow-right-s-line" aria-hidden="true" /></Button>
        {unchecked.length ? <Button size="sm" variant="outline" icon="ri-search-eye-line" disabled={off} onClick={() => void checkIds(unchecked)} data-testid="axcelerate-page-check">Check these {unchecked.length}</Button> : null}
        <span className="flex-1" />
        <Button size="sm" icon="ri-download-2-line" disabled={off || !picked.length} onClick={() => void importPicked()} data-testid="axcelerate-pick-import">
          Import selected ({picked.length} of {PAGE})</Button>
      </div>
      <p className="text-foreground-600">Next brings the next 5 students and checks them (checking changes nothing). Tick the ones that are Ready to import, at most 5, and press Import selected. Open View problem to see what stops a student and how to fix it.</p>

      {shared.length ? <details data-testid="axcelerate-check-shared">
        <summary className="cursor-pointer font-medium">Fix once for many students ({shared.length})</summary>
        <ul className="mt-2 space-y-2">{shared.map((g) => <li key={g.p.problem} className="rounded border border-amber-300 bg-amber-50 p-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">{AREA[g.p.area] ?? g.p.area} · holds back {g.n} students</p>
          <Fix p={g.p} />
        </li>)}</ul>
      </details> : null}
    </> : null}
  </div>;
}
