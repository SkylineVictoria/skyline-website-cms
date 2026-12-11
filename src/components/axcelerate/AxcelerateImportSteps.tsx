import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button } from '@/pages/admin/components/ui';
import Drawer from '@/components/ui/Drawer';
import { ghostBtn, primaryBtn } from '@/pages/admin/lms/resources/kit';
import { AxcelerateResourceDrawer } from '@/components/axcelerate/AxcelerateResourceImport';
import AxcelerateImportReport from '@/components/axcelerate/AxcelerateImportReport';
import AxcelerateBatchAssign from '@/components/axcelerate/AxcelerateBatchAssign';
import AssignBatchDrawer from '@/pages/admin/lms/AssignBatchDrawer';
import AxcelerateStudentWizard from '@/components/axcelerate/AxcelerateStudentWizard';
import { supabase } from '@/pages/admin/lib/supabase';
import AxcelerateRecordImport from '@/components/axcelerate/AxcelerateRecordImport';
import AxcelerateImportButton from '@/components/axcelerate/AxcelerateImportButton';
import AxcelerateStudentCheck from '@/components/axcelerate/AxcelerateStudentCheck';
import { builtSides, calendarDone, courseReady, finishCourse, finishCourses, flag, loadSetupCourses, needsFinish, sideName, SIDES, sideOff, sideReady,
  type Outcome, type SetupCourse, type Side } from '@/lib/axcelerateCourseSetup';
import { axcelerateCatalogue, ENTITY_LABEL, runAxcelerateImport, type CourseSearchResult, type ImportOverview, type ImportRun, type RosterEntry, type StudentResult } from '@/lib/axcelerateImport';

/**
 * AXCELERATE-SETUP-STEPS (owner, 2026-12-05: "fix navigation so the user imports one item at a time, like a course, and the system guides
 * step by step what to bring"; "show all courses and show out of how many how many are in, for all"). The Import centre as numbered steps
 * in the order the records depend on each other: connection, campuses, courses, trainers and agents (optional), students.
 * AXCELERATE-COURSE-SIDES (owner 2026-12-05: "merge student and calendar ... no separate calendar import"): a course is imported with its
 * units and classes only; each side's (CoE / VoE) calendars and batches are built when its first student is imported (the side comes
 * from the aXcelerate class name, else the admin chooses it once); a side no student needs is not offered and its empty batches go.
 */
type Row = { ax: CourseSearchResult; sk: SetupCourse | null };
type St = 'done' | 'warn' | 'todo' | 'lock';
type Step = { id: string; icon: string; title: string; what: string; st: St; count: string; detail: string; action: string; body: ReactNode };
const TONE: Record<St, { ring: string; icon: string; dot: string; text: string }> = {
  done: { ring: 'ring-emerald-200 bg-emerald-50/50', icon: 'ri-checkbox-circle-fill text-emerald-600', dot: 'bg-emerald-500', text: 'text-emerald-800' },
  warn: { ring: 'ring-amber-300 bg-amber-50/60', icon: 'ri-error-warning-fill text-amber-500', dot: 'bg-amber-400', text: 'text-amber-800' },
  todo: { ring: 'ring-primary-200 bg-white', icon: 'ri-arrow-right-circle-fill text-primary-600', dot: 'bg-primary-500', text: 'text-primary-800' },
  lock: { ring: 'ring-background-200 bg-background-50', icon: 'ri-lock-fill text-foreground-300', dot: 'bg-background-300', text: 'text-foreground-500' },
};
type PendingItem = { axId: string; name: string };
type Filter = 'all' | 'out' | 'notready' | 'ready';
const of = (n: number, total: number | null | undefined) => (total === null || total === undefined ? `${n} in` : `${n} of ${total} in`);

function Mark({ ok, label }: { ok: boolean; label: string }) {
  return <span className={`inline-flex items-center gap-1 ${ok ? 'text-green-700' : 'text-red-700'}`}>
    <i className={ok ? 'ri-checkbox-circle-fill' : 'ri-close-circle-fill'} aria-hidden="true" />{label}</span>;
}

/** One side's line: not offered, waiting for its first student, or master, weekly, PreReq master and weekly, then the batches. */
function SideMarks({ c, side }: { c: SetupCourse; side: Side }) {
  const name = sideName(side);
  const head = <span className="w-9 font-semibold text-foreground-700">{name}</span>;
  if (sideOff(c, side)) return <div className="flex flex-wrap items-center gap-x-3 text-xs">{head}<span className="text-foreground-500">Not offered (no students on this side)</span></div>;
  if (!flag(c, side, 'Master')) return <div className="flex flex-wrap items-center gap-x-3 text-xs">{head}<Mark ok={false} label="Master calendar not built" /><Mark ok={false} label="Weekly calendar not built" /></div>;
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
    {head}
    <span className="text-foreground-500">Calendar:</span>
    <Mark ok={flag(c, side, 'Master')} label="Master" /><Mark ok={flag(c, side, 'Weekly')} label="Weekly" />
    {c.hasPrereq && <><Mark ok={flag(c, side, 'Prereq')} label="PreReq master" /><Mark ok={flag(c, side, 'PrereqWeekly')} label="PreReq weekly" /></>}
    <span className="text-foreground-500">Batches:</span>
    <Mark ok={flag(c, side, 'Batch')} label="Regular" />{c.hasPrereq && <Mark ok={flag(c, side, 'PrereqBatch')} label="PreReq" />}
    {sideReady(c, side) ? <Badge tone="success">{name} ready</Badge> : calendarDone(c, side) ? <Badge tone="secondary">Calendar finished</Badge> : null}
  </div>;
}

/** What removing the unused sides did, in words. */
function sidesText(label: string, r: { status?: string; unknown?: number; sides?: { calendar: Side; action: string; batches?: number; students?: number }[] }) {
  // rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a side is removed only when Skyline has no students on it (a student's side comes from their visa); no configurable value.
  // AXCELERATE-SIDE-FROM-STUDENT: a student's side (CoE / VoE) comes from their visa; the class name is never read.
  if (r.status === 'wait') return `${label}: no students in Skyline yet; each student's side (CoE or VoE) comes from their visa when they are imported (nothing was removed).`;
  const parts = (r.sides ?? []).map((x) => x.action === 'needed' ? `${sideName(x.calendar)} offered (students on it)`
    : x.action === 'kept' ? `${sideName(x.calendar)} kept (${x.students ?? 0} student${x.students === 1 ? '' : 's'} in Skyline)`
    : x.action === 'removed' ? `${sideName(x.calendar)} not offered${x.batches ? `; ${x.batches} empty batch${x.batches === 1 ? '' : 'es'} removed` : ''}`
    : `${sideName(x.calendar)}: ${x.action}`);
  return `${label}: ${parts.join('; ') || 'nothing to change'}.`;
}

/**
 * One aXcelerate course into Skyline: the course with its units and classes when it is not in yet (no calendars: those come with the
 * students), the sides no student needs are removed, and the started sides are finished (weekly calendars, batch week, batches).
 */
async function bringCourse(row: Row, say: (t: string) => void): Promise<Outcome[]> {
  const label = row.ax.code || row.ax.name;
  let sk = row.sk;
  if (!sk) {
    await runAxcelerateImport({ entities: ['classes'], mode: 'page', courses: { courseId: row.ax.courseId } },
      // rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): import progress and X-of-Y counts shown on the Import centre steps; read only, no configurable value.
      (r) => say(`${label}: importing the course, its units and classes${r.status === 'running' ? ` (${ENTITY_LABEL[r.cursor?.stage ?? ''] ?? r.cursor?.stage ?? 'starting'})` : ''}…`));
    sk = (await loadSetupCourses()).find((c) => c.axcelerateId === row.ax.courseId) ?? null;
    if (!sk) return [{ text: `${label}: not imported (see Errors in the Import centre).`, problems: [], stopped: true }];
  }
  const out: Outcome[] = [{ text: `${label}: ${row.sk ? 'already in Skyline' : 'course, units and classes imported'}.`, problems: [] }];
  say(`${label}: checking which sides have students…`);
  const ap = await supabase.rpc('axcelerate_course_sides_apply', { p_course: sk.courseId });
  out.push(ap.error ? { text: `${label}: sides not checked: ${ap.error.message}`, problems: [] } : { text: sidesText(label, ap.data ?? {}), problems: [] });
  const now = (await loadSetupCourses()).find((c) => c.courseId === sk!.courseId) ?? sk;
  if (needsFinish(now)) out.push(await finishCourse(now, say));
  else if (!builtSides(now).length) out.push({ text: `${label}: its calendars and batches are built when its students are imported (step Students).`, problems: [] });
  return out;
}

function CourseList({ rows, total, loading, busy, onBring, onBringAll, onFinishAll }: {
  rows: Row[]; total: number | null; loading: boolean; busy: string; onBring: (r: Row) => void; onBringAll: (rs: Row[]) => void; onFinishAll: () => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const counts = { all: rows.length, out: rows.filter((r) => !r.sk).length, notready: rows.filter((r) => r.sk && !courseReady(r.sk)).length, ready: rows.filter((r) => r.sk && courseReady(r.sk)).length };
  const shown = rows.filter((r) => (filter === 'all' || (filter === 'out' ? !r.sk : filter === 'ready' ? r.sk && courseReady(r.sk) : r.sk && !courseReady(r.sk)))
    && (!q || `${r.ax.code} ${r.ax.name}`.toLowerCase().includes(q.toLowerCase())));
  const out = shown.filter((r) => !r.sk);
  const finishable = rows.filter((r) => r.sk && needsFinish(r.sk)).length;
  if (loading) return <p className="text-foreground-600">Reading aXcelerate&rsquo;s courses…</p>;
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2 text-xs">
      {([['all', 'All'], ['out', 'Not in Skyline'], ['notready', 'In, not ready'], ['ready', 'Ready']] as [Filter, string][]).map(([k, l]) =>
        <button key={k} type="button" onClick={() => setFilter(k)}
          className={`rounded-full border px-3 py-1 ${filter === k ? 'border-primary-500 bg-primary-50 font-semibold text-primary-800' : 'border-background-300'}`}>{l} ({counts[k]})</button>)}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <input aria-label="Find a course" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find by code or name"
        className="min-w-[12rem] flex-1 rounded-lg border border-background-300 px-3 py-1.5 text-sm" />
      {out.length > 0 && <Button size="sm" variant="outline" icon="ri-download-cloud-2-line" disabled={!!busy}
        onClick={() => { if (window.confirm(`Import ${out.length} course${out.length === 1 ? '' : 's'} with their units and classes, one at a time? Their calendars and batches come with their students. Nothing in Skyline is overwritten.`)) onBringAll(out); }}>
        Import these {out.length} courses</Button>}
      {finishable > 0 && <Button size="sm" variant="outline" icon="ri-team-line" disabled={!!busy} onClick={onFinishAll} data-testid="axcelerate-courses-finish">
        Finish setup of {finishable} course{finishable === 1 ? '' : 's'}</Button>}
    </div>
    {total !== null && rows.length > total && <p className="text-xs text-foreground-500">Some Skyline courses are linked to aXcelerate courses no longer listed there.</p>}
    <ul className="divide-y divide-background-200 rounded border border-background-200" data-testid="axcelerate-setup-courses">
      {shown.map((r) => {
        const c = r.sk;
        const setup = c ? `/admin/lms/courses?course=${encodeURIComponent(c.courseId)}&setup=1` : '';
        return <li key={r.ax.courseId} className="space-y-1 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{r.ax.code || '(no code)'}</span><span className="text-foreground-600">{r.ax.name}</span>
            {!c ? <Badge tone="muted">Not in Skyline</Badge> : courseReady(c) ? <Badge tone="success">Ready for students</Badge> : <Badge tone="warn">In, not ready</Badge>}
          </div>
          {c && <div className="space-y-1">
            <Mark ok={c.units > 0} label={c.units ? `${c.units} unit${c.units === 1 ? '' : 's'}${c.hasPrereq ? ' (has prerequisite units)' : ''}` : 'No units'} />
            <SideMarks c={c} side="coe" /><SideMarks c={c} side="voe" />
          </div>}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {!c && <Button size="sm" icon="ri-download-cloud-2-line" disabled={!!busy} onClick={() => onBring(r)} data-testid="axcelerate-course-bring">Import course</Button>}
            {c && c.units === 0 && <Link className="text-sm font-medium text-primary-700 hover:underline" to={setup}>Add units</Link>}
            {c && needsFinish(c) && <Button size="sm" icon="ri-team-line" disabled={!!busy} onClick={() => onBring(r)} data-testid="axcelerate-course-batches">Finish setup</Button>}
            {c && !needsFinish(c) && !courseReady(c) && <Button size="sm" variant="outline" icon="ri-scissors-cut-line" disabled={!!busy} onClick={() => onBring(r)}
              data-testid="axcelerate-course-sides">Check sides</Button>}
            {c && needsFinish(c) && <Link className="text-sm font-medium text-primary-700 hover:underline" to={setup}>Set up batches by hand</Link>}
          </div>
        </li>;
      })}
      {!shown.length && <li className="p-3 text-foreground-600">No course here.</li>}
    </ul>
    <p className="text-xs text-foreground-500">A side (CoE or VoE) is built only when a student on it is imported: each student's side comes from their visa (Student Visa = CoE, any other = VoE), never from the class name, and their unit dates come from aXcelerate. A side with no students in Skyline is not offered, and its empty batches are removed.</p>
  </div>;
}

type SetupRecord = { id: string; axcelerateId: string; name: string; problems: string[] };
type SetupRecords = { locations: SetupRecord[]; trainers: SetupRecord[]; agents: SetupRecord[] };
type ListRow = { key: string; name: string; rec: SetupRecord | null };
type RecFilter = 'all' | 'ready' | 'problem' | 'out';
const recState = (r: ListRow): Exclude<RecFilter, 'all'> => (!r.rec ? 'out' : r.rec.problems.length ? 'problem' : 'ready');
const recCounts = (rows: ListRow[]) => ({ ready: rows.filter((r) => recState(r) === 'ready').length, problem: rows.filter((r) => recState(r) === 'problem').length, out: rows.filter((r) => recState(r) === 'out').length });
/** "2 of 3 in · 1 ready · 1 with problems · 1 never imported" for a step's line. */
function recSummary(rows: ListRow[], total: number | null) {
  const n = recCounts(rows);
  const inCount = n.ready + n.problem;
  return [of(inCount, total), `${n.ready} ready`, n.problem ? `${n.problem} with problems` : '', n.out ? `${n.out} never imported` : ''].filter(Boolean).join(' · ');
}

/**
 * AXCELERATE-SETUP-STEPS (owner 2026-12-05: "show which is imported and ready, which has a problem and which was never imported, for all
 * except students, so the admin can check who is there"): every record of one kind with its state, what is wrong and where it is fixed.
 */
function RecordList({ rows, fix, testId, outNote }: { rows: ListRow[]; fix: (r: SetupRecord) => { label: string; to: string }; testId: string; outNote?: string }) {
  const [filter, setFilter] = useState<RecFilter>('all');
  const n = recCounts(rows);
  const shown = rows.filter((r) => filter === 'all' || recState(r) === filter);
  const chips: [RecFilter, string, number][] = [['all', 'All', rows.length], ['ready', 'Imported and ready', n.ready], ['problem', 'Has problems', n.problem], ['out', 'Never imported', n.out]];
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2 text-xs">
      {chips.filter(([k, , c]) => k === 'all' || c > 0 || k !== 'out').map(([k, l, c]) =>
        <button key={k} type="button" onClick={() => setFilter(k)}
          className={`rounded-full border px-3 py-1 ${filter === k ? 'border-primary-500 bg-primary-50 font-semibold text-primary-800' : 'border-background-300'}`}>{l} ({c})</button>)}
    </div>
    <ul className="divide-y divide-background-200 rounded border border-background-200" data-testid={testId}>
      {shown.map((r) => {
        const st = recState(r);
        const f = r.rec ? fix(r.rec) : null;
        return <li key={r.key} className="flex flex-wrap items-center gap-2 p-3">
          <span className="font-medium">{r.name || '(no name)'}</span>
          {st === 'ready' ? <Badge tone="success">Imported and ready</Badge> : st === 'problem' ? <Badge tone="warn">Has problems</Badge> : <Badge tone="muted">Never imported</Badge>}
          {r.rec && r.rec.problems.length > 0 && <span className="text-xs text-red-700">{r.rec.problems.join(' · ')}</span>}
          {f && st === 'problem' && <Link className="ml-auto text-sm font-medium text-primary-700 hover:underline" to={f.to}>{f.label}</Link>}
          {st === 'out' && outNote && <span className="ml-auto text-xs text-foreground-500">{outNote}</span>}
        </li>;
      })}
      {!shown.length && <li className="p-3 text-foreground-600">Nothing here.</li>}
    </ul>
  </div>;
}

export default function AxcelerateImportSteps({ data, disabled, onDone }: { data: ImportOverview | null; disabled?: boolean; onDone: () => void }) {
  const [setup, setSetup] = useState<SetupCourse[] | null>(null);
  const [catalogue, setCatalogue] = useState<{ courses: CourseSearchResult[]; locations: { id: string; name: string }[] | null } | null>(null);
  const [records, setRecords] = useState<SetupRecords | null>(null);
  const [catalogueError, setCatalogueError] = useState('');
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [results, setResults] = useState<Outcome[]>([]);
  const [pending, setPending] = useState<{ rooms: PendingItem[]; trainers: PendingItem[] } | null>(null);
  const [report, setReport] = useState<ImportRun | null>(null);
  const [nonce, setNonce] = useState(0);
  // AXCELERATE-STUDENT-WIZARD: the wizard and the step drawer a fix opens over it (closing that drawer checks the students again).
  const [wizard, setWizard] = useState<{ students: RosterEntry[]; results: Record<string, StudentResult> } | null>(null);
  const [fix, setFix] = useState<string | null>(null);
  const [rosterKey, setRosterKey] = useState(0);
  const [assign, setAssign] = useState<string | null>(null);

  const loadSetup = useCallback(async () => {
    try { const list = await loadSetupCourses(); setError(''); setSetup(list); return list; }
    catch (e) { setError(e instanceof Error ? e.message : 'The courses could not be read.'); setSetup([]); return []; }
  }, []);
  const saved = !!data?.connection?.saved;
  const loadRecords = useCallback(async () => {
    const { data: r, error: e } = await supabase.rpc('axcelerate_setup_records');
    if (!e) setRecords(r as SetupRecords);
    const [ro, tr] = await Promise.all([supabase.rpc('axcelerate_pending_resources', { p_kind: 'rooms' }), supabase.rpc('axcelerate_pending_resources', { p_kind: 'trainers' })]);
    if (!ro.error && !tr.error) setPending({ rooms: (ro.data?.items ?? []) as PendingItem[], trainers: (tr.data?.items ?? []) as PendingItem[] });
  }, []);
  useEffect(() => { void loadSetup(); void loadRecords(); }, [loadSetup, loadRecords, data]);
  useEffect(() => {
    if (!saved) return;
    let live = true;
    axcelerateCatalogue().then((c) => { if (live) setCatalogue({ courses: c.courses ?? [], locations: c.locations ?? null }); })
      .catch((e) => { if (live) setCatalogueError(e instanceof Error ? e.message : 'aXcelerate could not be read.'); });
    return () => { live = false; };
  }, [saved, nonce]);
  const done = () => { onDone(); void loadSetup(); void loadRecords(); };

  const rows: Row[] = useMemo(() => {
    const byAx = new Map((setup ?? []).map((c) => [c.axcelerateId, c]));
    const list: Row[] = (catalogue?.courses ?? []).map((ax) => ({ ax, sk: byAx.get(ax.courseId) ?? null }));
    const seen = new Set(list.map((r) => r.ax.courseId));
    for (const c of setup ?? []) if (!seen.has(c.axcelerateId)) list.push({ ax: { courseId: c.axcelerateId, code: c.code, name: c.name }, sk: c });
    return list.sort((a, b) => a.ax.code.localeCompare(b.ax.code));
  }, [catalogue, setup]);

  const bring = async (todo: Row[]) => {
    if (busy) return;
    setResults([]);
    const out: Outcome[] = [];
    for (const r of todo) {
      try { out.push(...await bringCourse(r, setBusy)); }
      catch (e) { out.push({ text: `${r.ax.code || r.ax.name}: stopped: ${e instanceof Error ? e.message : 'the import stopped.'}`, problems: [], stopped: true }); }
      setResults([...out]);
    }
    setBusy('');
    done();
  };
  const finishAll = async () => {
    if (busy) return;
    setResults([]);
    try { const r = await finishCourses(setBusy); setResults(r.outcomes.length ? r.outcomes : [{ text: 'Nothing to finish.', problems: [] }]); }
    catch (e) { setResults([{ text: `Stopped: ${e instanceof Error ? e.message : 'the setup stopped.'}`, problems: [], stopped: true }]); }
    setBusy('');
    done();
  };

  const linked = data?.linked ?? {};
  const conn = data?.connection;
  const running = data?.runs.find((r) => r.status === 'running');
  const off = disabled || !saved;
  const coursesIn = rows.filter((r) => r.sk).length;
  const coursesReady = rows.filter((r) => r.sk && courseReady(r.sk)).length;
  const courseTotal = catalogue ? catalogue.courses.length : null;
  const locTotal = catalogue?.locations ? catalogue.locations.length : null;
  const campusRows: ListRow[] = useMemo(() => {
    const mine = records?.locations ?? [];
    const byAx = new Map(mine.map((l) => [l.axcelerateId, l]));
    const list: ListRow[] = (catalogue?.locations ?? []).map((l) => ({ key: `ax-${l.id}`, name: byAx.get(l.id)?.name ?? l.name, rec: byAx.get(l.id) ?? null }));
    const seen = new Set((catalogue?.locations ?? []).map((l) => l.id));
    // rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): import progress and X-of-Y counts shown on the Import centre steps; read only, no configurable value.
    for (const l of mine) if (!seen.has(l.axcelerateId)) list.push({ key: `sk-${l.id}`, name: l.name, rec: l });
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [catalogue, records]);
  const trainerRows: ListRow[] = (records?.trainers ?? []).map((t) => ({ key: t.id, name: t.name, rec: t }));
  const agentRows: ListRow[] = (records?.agents ?? []).map((t) => ({ key: t.id, name: t.name, rec: t }));
  const campusesIn = campusRows.filter((r) => r.rec).length;
  // Students in aXcelerate: the contacts the latest full check (or full import) read.
  // rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): import progress and X-of-Y counts shown on the Import centre steps; read only, no configurable value.
  const lastAll = data?.runs.find((r) => r.status === 'done' && r.entities.includes('students') && r.cursor?.scope === 'all' && (r.cursor?.contacts?.length ?? 0) > 0);
  const studentTotal = lastAll?.cursor?.contacts?.length ?? null;

  const inCourses = rows.flatMap((r) => (r.sk ? [r.sk] : []));
  const started = inCourses.flatMap((c) => builtSides(c).map((s) => ({ c, s, key: `${c.code || c.name} ${sideName(s)}` })));
  // IMPORT-STEPS-HONEST (owner 2026-12-11: "if it's not done it can't say finished"): every offered side counts, built or not.
  // rule-policy: technical import-steps-honest 2026-12-11 owner (IMPORT-STEPS-HONEST): a step is Complete only when nothing inside it is missing or has a problem; read only, no configurable value.
  const offered = inCourses.flatMap((c) => SIDES.filter((s) => !sideOff(c, s)).map((s) => ({ c, s, key: `${c.code || c.name} ${sideName(s)}` })));
  const masterGap = offered.filter(({ c, s }) => !flag(c, s, 'Master') || (c.hasPrereq && !flag(c, s, 'Prereq')));
  const weeklyGap = offered.filter(({ c, s }) => !flag(c, s, 'Weekly') || (c.hasPrereq && !flag(c, s, 'PrereqWeekly')));
  const trainerProblems = trainerRows.filter((r) => r.rec && r.rec.problems.length);
  const batchGap = started.filter(({ c, s }) => !flag(c, s, 'Batch') || (c.hasPrereq && !flag(c, s, 'PrereqBatch')));
  const coursesOut = rows.filter((r) => !r.sk);
  const noUnits = inCourses.filter((c) => c.units === 0);
  const campusProblems = campusRows.filter((r) => r.rec && r.rec.problems.length);
  const campusOut = campusRows.filter((r) => !r.rec);
  const pendingRooms = pending?.rooms ?? [];
  const pendingTrainers = pending?.trainers ?? [];
  const names = (list: string[], more = 2) => `${list.slice(0, more).join(', ')}${list.length > more ? ` and ${list.length - more} more` : ''}`;
  const lastReport = data?.runs.find((r) => r.status === 'done' && r.entities.includes('students') && !r.cursor?.check && !r.cursor?.listOnly && (r.cursor?.results?.length ?? 0) > 0) ?? null;

  const progressBox = <>
    {/* // rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): import progress and X-of-Y counts shown on the Import centre steps; read only, no configurable value. */}
    {busy && <p role="status" className="font-medium text-primary-800">{busy}</p>}
    {results.length > 0 && <ul className="list-disc space-y-0.5 pl-5" data-testid="axcelerate-course-results">{results.map((o) => <li key={o.text} className={o.stopped ? 'text-red-700' : ''}>{o.text}
      {o.problems.length > 0 && <ul className="mt-1 space-y-1">{o.problems.map((p) => <li key={p.what} className="list-none rounded border border-red-200 bg-red-50 p-2 text-red-800">
        <p className="font-medium">{p.what}</p><p className="text-foreground-700">How to fix: {p.fix}</p>
        {p.link && <Link className="font-medium text-primary-700 underline" to={p.link.to}>{p.link.label}</Link>}</li>)}</ul>}</li>)}</ul>}
  </>;
  const sidesBody = (intro: ReactNode, gap: typeof started) => <div className="space-y-3">
    <p>{intro}</p>
    {progressBox}
    <div className="flex flex-wrap gap-2">
      {inCourses.some(needsFinish) ? <Button size="sm" icon="ri-team-line" disabled={!!busy || off} onClick={() => void finishAll()} data-testid="axcelerate-courses-finish">
        Finish setup of {inCourses.filter(needsFinish).length} course{inCourses.filter(needsFinish).length === 1 ? '' : 's'}</Button> : null}
    </div>
    {gap.length ? <p className="font-medium text-amber-800">Not finished: {names(gap.map((g) => g.key), 6)}.</p> : null}
    <ul className="divide-y divide-background-200 rounded border border-background-200 bg-white">
      {inCourses.map((c) => <li key={c.courseId} className="space-y-1 p-3">
        <p><span className="font-medium">{c.code || '(no code)'}</span> <span className="text-foreground-600">{c.name}</span></p>
        <SideMarks c={c} side="coe" /><SideMarks c={c} side="voe" />
        <div className="flex flex-wrap gap-3 pt-1 text-xs">{builtSides(c).map((s) => <Link key={s} className="font-medium text-primary-700 hover:underline"
          to={`/admin/lms/master-calendar?course=${encodeURIComponent(c.courseId)}&load=${s}`}>Open the {sideName(s)} calendar</Link>)}</div>
      </li>)}
      {!inCourses.length && <li className="p-3 text-foreground-600">No course in Skyline yet (step 3).</li>}
    </ul>
  </div>;

  const lock = (st: St) => (saved ? st : 'lock');
  const steps: Step[] = [
    // rule-policy: technical axcelerate-import-flow 2026-12-10 owner (AXCELERATE-IMPORT-FLOW): the import's steps in the order records depend on each other, each with its state and the drawer that does it; read only, no configurable value.
    { id: 'connect', icon: 'ri-plug-line', title: 'Connection', what: 'aXcelerate account linked (Skyline only reads it)',
      st: saved && conn?.status === 'connected' ? 'done' : saved ? 'warn' : 'todo', count: saved ? (conn?.status === 'connected' ? 'Connected' : 'Not checked') : 'Not set up',
      detail: conn?.lastSuccessAt ? `Last checked ${new Date(conn.lastSuccessAt).toLocaleString()}` : 'Add the subdomain and the two tokens', action: 'Set up connection',
      body: <p>Add the aXcelerate subdomain and the two tokens in <Link className="font-medium text-primary-700 hover:underline" to="/admin/integrations/applications">External Integrations › aXcelerate (Accelerate CRM)</Link>, then <span className="font-medium">Check connection</span>. Skyline only reads aXcelerate.</p> },
    { id: 'campuses', icon: 'ri-map-pin-line', title: 'Campuses', what: "Every class's campus, with its AVETMISS location ID",
      st: lock(campusesIn > 0 && !campusProblems.length && !campusOut.length ? 'done' : campusesIn ? 'warn' : 'todo'), count: of(campusesIn, locTotal),
      detail: campusProblems.length ? `${names(campusProblems.map((r) => `${r.name}: ${r.rec!.problems.join(', ')}`))}` : campusOut.length ? `${campusOut.length} not in Skyline yet` : campusesIn ? 'All complete' : 'None yet',
      action: 'Import campuses',
      body: <div className="space-y-2"><p>Bring aXcelerate&rsquo;s delivery locations in as campuses first: classes and AVETMISS reporting need them. A location with an incomplete address is created switched off until it is completed.</p>
        <AxcelerateRecordImport kind="locations" label="Import campuses" onDone={done} />
        <RecordList rows={campusRows} testId="axcelerate-setup-campuses" outNote="Import campuses brings it in"
          fix={(r) => (r.problems.every((p) => p === 'No active room') ? { label: 'Add a room', to: '/admin/lms/rooms' } : { label: 'Fix on Locations', to: '/admin/staff/locations' })} /></div> },
    { id: 'courses', icon: 'ri-book-2-line', title: 'Courses and units', what: 'Course, its units and classes (the units students are enrolled in)',
      st: lock(coursesIn > 0 && !coursesOut.length && !noUnits.length && !masterGap.length && !weeklyGap.length ? 'done' : coursesIn ? 'warn' : 'todo'),
      count: courseTotal === null && !rows.length ? (catalogueError ? 'Not read' : '…') : of(coursesIn, courseTotal),
      detail: [coursesOut.length ? `${coursesOut.length} not in Skyline` : '', noUnits.length ? `${names(noUnits.map((c) => c.code))} ha${noUnits.length === 1 ? 's' : 've'} no units` : '',
        masterGap.length || weeklyGap.length ? `${new Set([...masterGap, ...weeklyGap].map((g) => g.c.courseId)).size} without finished calendars` : ''].filter(Boolean).join(' · ') || `${coursesReady} ready for students`,
      action: 'Import courses',
      body: <div className="space-y-3">
        <p>Every course in aXcelerate is listed. <span className="font-medium">Import course</span> brings its units, classes and trainers. Each side&rsquo;s (CoE or VoE) calendars and batches are built when its first student is imported. Nothing Skyline already has is overwritten.</p>
        {catalogueError && <p role="alert" className="text-red-700">aXcelerate&rsquo;s course list could not be read: {catalogueError}. Only courses already in Skyline are shown.</p>}
        {error && <p role="alert" className="text-red-700">{error}</p>}
        {progressBox}
        <CourseList rows={rows} total={courseTotal} loading={setup === null || (saved && !catalogue && !catalogueError)} busy={busy || (off ? 'off' : '')}
          onBring={(r) => void bring([r])} onBringAll={(rs) => void bring(rs)} onFinishAll={() => void finishAll()} />
      </div> },
    { id: 'rooms', icon: 'ri-door-open-line', title: 'Rooms', what: 'Rooms classes use, with location, seats and courses',
      st: lock(pending === null ? 'todo' : pendingRooms.length || campusProblems.length || campusOut.length ? 'warn' : 'done'), count: pending === null ? '…' : pendingRooms.length ? `${pendingRooms.length} waiting` : campusProblems.length || campusOut.length ? 'Locations to fix' : 'Nothing waiting',
      detail: pendingRooms.length ? `${names(pendingRooms.map((r) => r.name))} wait${pendingRooms.length === 1 ? 's' : ''} for location, seats and courses`
        : campusProblems.length || campusOut.length ? `${campusProblems.length + campusOut.length} location${campusProblems.length + campusOut.length === 1 ? '' : 's'} not ready (see the rooms drawer)` : 'Every aXcelerate room and location is in Skyline',
      action: 'Import rooms', body: null },
    { id: 'trainers', icon: 'ri-user-star-line', title: 'Trainers', what: 'Trainers who teach the classes, with their courses',
      st: lock(pending === null ? 'todo' : pendingTrainers.length || trainerProblems.length ? 'warn' : 'done'), count: pending === null ? '…' : pendingTrainers.length ? `${pendingTrainers.length} waiting` : trainerProblems.length ? `${trainerProblems.length} with problems` : 'Nothing waiting',
      detail: pendingTrainers.length ? `${names(pendingTrainers.map((r) => r.name))} wait${pendingTrainers.length === 1 ? 's' : ''} for their courses`
        : trainerProblems.length ? names(trainerProblems.map((r) => `${r.name}: ${r.rec!.problems.join(', ')}`)) : `${linked.trainer ?? 0} linked to Skyline staff`,
      action: 'Import trainers',
      body: <div className="space-y-3"><p>A trainer from aXcelerate is matched to Skyline staff by email. One with no match waits here until you import them with their courses.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primaryBtn} disabled={off} onClick={() => setOpen('trainers-import')} data-testid="axcelerate-trainers-waiting">
            <i className="ri-download-cloud-2-line" aria-hidden="true" />Import waiting trainers ({pendingTrainers.length})</button>
          <AxcelerateImportButton entities={['trainers']} label="Read trainers from classes" size="sm" onDone={done} />
          <AxcelerateImportButton entities={['breaks']} label="Import breaks" size="sm" onDone={done} />
        </div>
        <RecordList rows={trainerRows} testId="axcelerate-setup-trainers" fix={(r) => ({ label: 'Open staff profile', to: `/admin/staff/employees/${encodeURIComponent(r.id)}` })} /></div> },
    { id: 'master', icon: 'ri-calendar-2-line', title: 'Master calendars', what: 'Intakes, teaching weeks and breaks, per side (CoE / VoE)',
      st: lock(!coursesIn ? 'lock' : masterGap.length || !offered.length ? 'warn' : 'done'), count: `${offered.length - masterGap.length} of ${offered.length} sides`,
      detail: masterGap.length ? `${names(masterGap.map((g) => g.key))}: master calendar not built` : 'Every side has its master calendar',
      action: 'Fix master calendars',
      body: sidesBody(<>Every side&rsquo;s master calendar (CoE and VoE) is needed; a course with prerequisite units also needs the PreReq master calendar. A red mark is not built yet.</>, masterGap) },
    { id: 'weekly', icon: 'ri-calendar-schedule-line', title: 'Weekly calendars', what: "Each day's times, unit, room and trainer, per side",
      st: lock(!coursesIn ? 'lock' : weeklyGap.length || !offered.length ? 'warn' : 'done'), count: `${offered.length - weeklyGap.length} of ${offered.length} sides`,
      detail: weeklyGap.length ? `${names(weeklyGap.map((g) => g.key))}: weekly calendar not built` : 'Every side has its weekly calendar',
      action: 'Fix weekly calendars',
      body: sidesBody(<><span className="font-medium">Finish setup</span> builds each started side&rsquo;s weekly calendar (and the PreReq one) from its aXcelerate classes. A day without a room or trainer, or a clash, is listed with its fix.</>, weeklyGap) },
    { id: 'batches', icon: 'ri-stack-line', title: 'Batches', what: 'An active Regular batch with free seats per side; PreReq when needed',
      st: lock(!coursesIn ? 'lock' : batchGap.length ? 'warn' : started.length ? 'done' : 'todo'), count: started.length ? `${started.length - batchGap.length} of ${started.length} sides` : 'None yet',
      detail: batchGap.length ? `${names(batchGap.map((g) => g.key))}: batch missing` : started.length ? 'Every started side has its batches' : 'Made when students are allocated',
      action: 'Make batches',
      body: <div className="space-y-3">{sidesBody(<><span className="font-medium">Finish setup</span> makes each finished side&rsquo;s Regular, PreReq and Catch-up batches from its weekly calendar. A new batch books no room or trainer until its first student joins. A side that already has batches is left as it is.</>, batchGap)}
        <AxcelerateBatchAssign courses={inCourses.map((c) => ({ id: c.courseId, code: c.code }))} onAssign={setAssign} /></div> },
    { id: 'students', icon: 'ri-graduation-cap-line', title: 'Students', what: 'Student details, Qualification, results, attendance, fees, documents',
      st: lock(!coursesIn ? 'lock' : (linked.student ?? 0) > 0 && studentTotal !== null && (linked.student ?? 0) >= studentTotal ? 'done' : 'todo'),
      // rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): import progress and X-of-Y counts shown on the Import centre steps; read only, no configurable value.
      count: of(linked.student ?? 0, studentTotal), detail: studentTotal === null ? 'Load the student list to count aXcelerate’s students' : 'Each student is checked against every step before import',
      action: 'Import students',
      body: <div className="space-y-3"><p>Load the student list, check 5 students at a time, then import the ones that are ready. A student is imported only when every box is green.</p>
        <AxcelerateStudentCheck runs={data?.runs} disabled={off || (!!running && !running.entities.includes('students'))} onDone={done}
          onStep={(s) => setOpen(s)} onReport={(r) => setReport(r)} reloadKey={rosterKey}
          onWizard={(list, res) => setWizard({ students: list.slice(0, 5), results: res })} />
        <div className="rounded-2xl bg-white p-4 ring-1 ring-background-200">
          <p className="text-sm font-semibold text-foreground-900">Comes in with each student</p>
          <div className="mt-2 flex flex-wrap gap-1.5">{['Agent and agency', 'Qualification (application)', 'Unit results', 'Attendance', 'Invoices and payments', 'Documents', 'Photo, notes and custom fields'].map((x) =>
            <span key={x} className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-1.5 py-0.5 text-xs text-emerald-800"><i className="ri-check-line" aria-hidden="true" />{x}</span>)}</div>
          <p className="mt-2 text-xs text-foreground-600">An agent stays Inactive until the agreement is signed ({agentRows.length} agent{agentRows.length === 1 ? '' : 's'} in so far).</p>
        </div>
        <div className="flex flex-wrap gap-2 border-t border-background-200 pt-3">
          <AxcelerateRecordImport kind="students" label="Import one student" onDone={done} />
          <AxcelerateRecordImport kind="agents" label="Import one agent" onDone={done} />
        </div></div> },
  ];
  const complete = steps.filter((s) => s.st === 'done').length;
  const stepDrawer = (id: string, close: () => void) => {
    if (id === 'rooms') return <AxcelerateResourceDrawer kind="rooms" onClose={close} onDone={done} />;
    if (id === 'trainers-import') return <AxcelerateResourceDrawer kind="trainers" onClose={() => (open === 'trainers-import' ? setOpen('trainers') : close())} onDone={done} />;
    const st = steps.find((x) => x.id === id);
    if (!st?.body) return null;
    return <Drawer title={<span className="flex items-center gap-2"><span className="grid h-8 w-8 place-items-center rounded-lg bg-primary-50 text-primary-700"><i className={st.icon} aria-hidden="true" /></span>
      Step {steps.indexOf(st) + 1} · {st.title}</span>} onClose={close} testId={`axcelerate-step-drawer-${st.id}`}>
      <div className="space-y-3 text-sm">{st.body}</div>
    </Drawer>;
  };

  return <div className="space-y-4" data-testid="axcelerate-steps">
    <div className="rounded-2xl bg-gradient-to-b from-background-50 to-white p-4 ring-1 ring-background-200">
      <p className="max-w-3xl text-sm text-foreground-600">Bring records in this order: each step needs the ones before it. A step that is not complete shows what is missing; nothing is imported half done.</p>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <div className="min-w-[12rem] flex-1"><div className="flex justify-between text-xs font-semibold text-foreground-700"><span>{complete} of {steps.length} steps complete</span><span>{Math.round((complete / steps.length) * 100)}%</span></div>
          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-background-100"><div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${(complete / steps.length) * 100}%` }} /></div></div>
        {lastReport ? <button type="button" className={ghostBtn} onClick={() => setReport(lastReport)} data-testid="axcelerate-last-report"><i className="ri-file-chart-line" aria-hidden="true" />Last import report</button> : null}
        <button type="button" className={ghostBtn} onClick={() => { done(); setNonce((n) => n + 1); }} data-testid="axcelerate-check-again"><i className="ri-search-eye-line" aria-hidden="true" />Check everything again</button>
      </div>
      <ol className="mt-4 flex items-center gap-1 overflow-x-auto pb-1">{steps.map((s, i) => <li key={s.id} className="flex shrink-0 items-center gap-1">
        <span className={`grid h-7 w-7 place-items-center rounded-full text-xs font-bold text-white ${TONE[s.st].dot}`}>{s.st === 'done' ? <i className="ri-check-line" aria-hidden="true" /> : i + 1}</span>
        <span className={`text-xs font-semibold ${TONE[s.st].text}`}>{s.title}</span>{i < steps.length - 1 ? <span className="mx-1 h-px w-5 bg-background-300" /> : null}</li>)}</ol>
    </div>
    <ul className="space-y-2.5">{steps.map((s, i) => {
      const t = TONE[s.st];
      const blocked = s.st === 'lock';
      return <li key={s.id} className={`flex flex-wrap items-center gap-4 rounded-2xl px-4 py-3.5 ring-1 ${t.ring}`} data-testid={`axcelerate-step-${s.id}`}>
        <span className="relative grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white text-xl text-foreground-700 ring-1 ring-background-200"><i className={s.icon} aria-hidden="true" />
          <i className={`${t.icon} absolute -bottom-1 -right-1 rounded-full bg-white text-base`} aria-hidden="true" /></span>
        <span className="min-w-[14rem] flex-1">
          <span className="flex items-baseline gap-2"><span className="text-[11px] font-bold text-foreground-400">STEP {i + 1}</span><b className="text-sm text-foreground-950">{s.title}</b></span>
          <span className="block text-xs text-foreground-500">{s.what}</span>
          <span className={`mt-1 block text-xs ${t.text}`}>{blocked ? (saved ? 'Waits for step 3, Courses and units' : 'Waits for step 1, Connection') : s.detail}</span></span>
        <span className="sm:w-28 sm:text-right"><b className={`text-sm ${t.text}`}>{s.count}</b></span>
        {blocked ? <span className="ml-auto inline-flex justify-end text-xs font-semibold text-foreground-400 sm:ml-0 sm:w-[9.5rem]"><i className="ri-lock-line mr-1" aria-hidden="true" />Locked</span>
          : s.st === 'done' ? <button type="button" onClick={() => setOpen(s.id)} className="ml-auto inline-flex items-center justify-end gap-1 text-xs font-semibold text-emerald-700 hover:underline sm:ml-0 sm:w-[9.5rem]">
            <i className="ri-check-double-line" aria-hidden="true" />Complete · View</button>
          : <button type="button" onClick={() => setOpen(s.id)} data-testid={`axcelerate-step-open-${s.id}`}
            className={s.st === 'warn' ? 'inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-600' : primaryBtn}>
            {s.action}<i className="ri-arrow-right-line" aria-hidden="true" /></button>}
      </li>;
    })}</ul>

    {open ? stepDrawer(open, () => setOpen(null)) : null}
    {wizard ? <AxcelerateStudentWizard key={wizard.students.map((x) => x.id).join()} students={wizard.students} initial={wizard.results}
      onClose={() => setWizard(null)} onDone={() => { done(); setRosterKey((k) => k + 1); }} onFix={(s) => setFix(s)} fixOpen={!!fix} onReport={(r) => setReport(r)} /> : null}
    {fix ? stepDrawer(fix, () => setFix(null)) : null}
    {assign ? <AssignBatchDrawer batchId={assign} onClose={() => setAssign(null)} onSaved={done} /> : null}
    {report ? <AxcelerateImportReport run={report} onClose={() => setReport(null)} onStep={(s) => { setReport(null); setOpen(s); }} /> : null}
  </div>;
}
