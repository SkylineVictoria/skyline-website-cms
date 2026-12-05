import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button } from '@/pages/admin/components/ui';
import { supabase } from '@/pages/admin/lib/supabase';
import AxcelerateRecordImport from '@/components/axcelerate/AxcelerateRecordImport';
import AxcelerateImportButton from '@/components/axcelerate/AxcelerateImportButton';
import AxcelerateStudentCheck from '@/components/axcelerate/AxcelerateStudentCheck';
import { builtSides, calendarDone, courseReady, finishCourse, finishCourses, flag, loadSetupCourses, needsFinish, sideName, sideOff, sideReady, SIDES,
  type Outcome, type SetupCourse, type Side } from '@/lib/axcelerateCourseSetup';
import { axcelerateCatalogue, ENTITY_LABEL, runAxcelerateImport, type CourseSearchResult, type ImportOverview } from '@/lib/axcelerateImport';

/**
 * AXCELERATE-SETUP-STEPS (owner, 2026-12-05: "fix navigation so the user imports one item at a time, like a course, and the system guides
 * step by step what to bring"; "show all courses and show out of how many how many are in, for all"). The Import centre as numbered steps
 * in the order the records depend on each other: connection, campuses, courses, trainers and agents (optional), students.
 * AXCELERATE-COURSE-SIDES (owner 2026-12-05: "merge student and calendar ... no separate calendar import"): a course is imported with its
 * units and classes only; each side's (CoE / VoE) calendars and batches are built when its first student is imported (the side comes
 * from the aXcelerate class name, else the admin chooses it once); a side no student needs is not offered and its empty batches go.
 */
type Row = { ax: CourseSearchResult; sk: SetupCourse | null };
type Step = { id: string; title: string; summary: string; done: boolean; optional?: boolean; body: ReactNode };
type Filter = 'all' | 'out' | 'notready' | 'ready';
type SideClass = { axcelerateId: string; name: string; students: number; finish: string | null; side: Side | null; by: string | null };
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
  if (!flag(c, side, 'Master')) return <div className="flex flex-wrap items-center gap-x-3 text-xs">{head}<span className="text-foreground-500">Built when its first student is imported</span></div>;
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
  // rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a side is removed only when no current aXcelerate class needs it and Skyline has no students on it; no configurable value.
  if (r.status === 'choose') return `${label}: ${r.unknown ?? 'some'} aXcelerate class${r.unknown === 1 ? '' : 'es'} with students do${r.unknown === 1 ? 'es' : ''} not say CoE or VoE; choose their side first (nothing was removed).`;
  const parts = (r.sides ?? []).map((x) => x.action === 'needed' ? `${sideName(x.calendar)} offered (aXcelerate has students on it)`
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

/** The current aXcelerate classes with students of one course whose name says neither side, each with CoE / VoE buttons. */
function ChooseSides({ c, busy, onChanged }: { c: SetupCourse; busy: boolean; onChanged: () => void }) {
  const [classes, setClasses] = useState<SideClass[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('axcelerate_course_sides', { p_course: c.courseId });
    if (e) { setError(e.message); setClasses([]); return; }
    setClasses(((data as { classes?: SideClass[] } | null)?.classes ?? []).filter((x) => !x.side || x.by));
  }, [c.courseId]);
  useEffect(() => { void load(); }, [load]);
  const choose = async (x: SideClass, side: Side) => {
    setError('');
    const { error: e } = await supabase.rpc('axcelerate_class_side_set', { p_axcelerate_id: x.axcelerateId, p_calendar: side });
    if (e) setError(e.message); else { await load(); onChanged(); }
  };
  if (!classes) return <p className="text-xs text-foreground-600">Reading the classes…</p>;
  return <div className="space-y-1 rounded border border-amber-200 bg-amber-50 p-2 text-xs" data-testid="axcelerate-choose-sides">
    <p className="font-medium text-amber-900">These aXcelerate classes have students but their name says neither CoE nor VoE. Choose each one&rsquo;s side once; its students then go to that side.</p>
    {classes.map((x) => <div key={x.axcelerateId} className="flex flex-wrap items-center gap-2">
      <span className="font-medium">{x.name}</span><span className="text-foreground-600">{x.students} student{x.students === 1 ? '' : 's'}{x.finish ? `, ends ${x.finish}` : ''}</span>
      {SIDES.map((s) => <Button key={s} size="sm" variant={x.side === s ? 'primary' : 'outline'} disabled={busy} onClick={() => void choose(x, s)}>{sideName(s)}</Button>)}
    </div>)}
    {!classes.length && <p>Nothing to choose.</p>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
  </div>;
}

function CourseList({ rows, total, loading, busy, onBring, onBringAll, onFinishAll, onChanged }: {
  rows: Row[]; total: number | null; loading: boolean; busy: string; onBring: (r: Row) => void; onBringAll: (rs: Row[]) => void; onFinishAll: () => void; onChanged: () => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [choosing, setChoosing] = useState<string | null>(null);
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
            {c && (c.chooseSides ?? 0) > 0 && <Badge tone="warn">{c.chooseSides} class{c.chooseSides === 1 ? '' : 'es'} need a side</Badge>}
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
            {c && (c.chooseSides ?? 0) > 0 && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setChoosing(choosing === c.courseId ? null : c.courseId)}>Choose sides</Button>}
            {c && needsFinish(c) && <Link className="text-sm font-medium text-primary-700 hover:underline" to={setup}>Set up batches by hand</Link>}
          </div>
          {c && choosing === c.courseId && <ChooseSides c={c} busy={!!busy} onChanged={onChanged} />}
        </li>;
      })}
      {!shown.length && <li className="p-3 text-foreground-600">No course here.</li>}
    </ul>
    <p className="text-xs text-foreground-500">A side (CoE or VoE) is built only when a student on it is imported: the side comes from the aXcelerate class name (it says CoE or VoE), else you choose it once. A side no current aXcelerate class needs and with no students in Skyline is not offered, and its empty batches are removed.</p>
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

  const loadSetup = useCallback(async () => {
    try { const list = await loadSetupCourses(); setError(''); setSetup(list); return list; }
    catch (e) { setError(e instanceof Error ? e.message : 'The courses could not be read.'); setSetup([]); return []; }
  }, []);
  const saved = !!data?.connection?.saved;
  const loadRecords = useCallback(async () => {
    const { data: r, error: e } = await supabase.rpc('axcelerate_setup_records');
    if (!e) setRecords(r as SetupRecords);
  }, []);
  useEffect(() => { void loadSetup(); void loadRecords(); }, [loadSetup, loadRecords, data]);
  useEffect(() => {
    if (!saved) return;
    let live = true;
    axcelerateCatalogue().then((c) => { if (live) setCatalogue({ courses: c.courses ?? [], locations: c.locations ?? null }); })
      .catch((e) => { if (live) setCatalogueError(e instanceof Error ? e.message : 'aXcelerate could not be read.'); });
    return () => { live = false; };
  }, [saved]);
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

  const steps: Step[] = [
    // rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): import progress and X-of-Y counts shown on the Import centre steps; read only, no configurable value.
    { id: 'connect', title: 'Connect aXcelerate', done: saved && conn?.status === 'connected',
      summary: saved ? (conn?.status === 'connected' ? 'Connected' : 'Saved, not checked') : 'Not set up',
      body: <p>Add the aXcelerate subdomain and the two tokens in <Link className="font-medium text-primary-700 hover:underline" to="/admin/integrations/applications">External Integrations › aXcelerate (Accelerate CRM)</Link>, then <span className="font-medium">Check connection</span>. Skyline only reads aXcelerate.</p> },
    { id: 'campuses', title: 'Campuses', done: campusesIn > 0 && (locTotal === null || campusesIn >= locTotal),
      summary: recSummary(campusRows, locTotal),
      body: <div className="space-y-2"><p>Bring aXcelerate&rsquo;s delivery locations in as campuses first: classes and AVETMISS reporting need them. A location with an incomplete address is created switched off until it is completed.</p>
        <AxcelerateRecordImport kind="locations" label="Import campuses" onDone={done} />
        <RecordList rows={campusRows} testId="axcelerate-setup-campuses" outNote="Import campuses brings it in"
          fix={(r) => (r.problems.every((p) => p === 'No active room') ? { label: 'Add a room', to: '/admin/lms/rooms' } : { label: 'Fix on Locations', to: '/admin/staff/locations' })} /></div> },
    { id: 'courses', title: 'Courses', done: coursesIn > 0 && coursesReady === coursesIn,
      summary: courseTotal === null && !rows.length ? (catalogueError ? 'aXcelerate could not be read' : '…') : `${of(coursesIn, courseTotal)} · ${coursesReady} ready for students`,
      body: <div className="space-y-3">
        <p>Every course in aXcelerate is listed. <span className="font-medium">Import course</span> brings its units, classes and trainers. There is no separate calendar import: when a student is imported (step Students), the side of their class (CoE or VoE) gets its master, weekly and PreReq calendars, its batch week and its Regular, PreReq and Catch-up batches, and the student is placed. Nothing Skyline already has is overwritten. If something stops a side (a trainer or room clash, a class without a room or trainer), it is listed here with the fix; fix it and press <span className="font-medium">Finish setup</span>.</p>
        {catalogueError && <p role="alert" className="text-red-700">aXcelerate&rsquo;s course list could not be read: {catalogueError}. Only courses already in Skyline are shown.</p>}
        {error && <p role="alert" className="text-red-700">{error}</p>}
        {/* // rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): import progress and X-of-Y counts shown on the Import centre steps; read only, no configurable value. */}
        {busy && <p role="status" className="font-medium text-primary-800">{busy}</p>}
        {results.length > 0 && <ul className="list-disc space-y-0.5 pl-5" data-testid="axcelerate-course-results">{results.map((o) => <li key={o.text} className={o.stopped ? 'text-red-700' : ''}>{o.text}
          {o.problems.length > 0 && <ul className="mt-1 space-y-1">{o.problems.map((p) => <li key={p.what} className="list-none rounded border border-red-200 bg-red-50 p-2 text-red-800">
            <p className="font-medium">{p.what}</p><p className="text-foreground-700">How to fix: {p.fix}</p>
            {p.link && <Link className="font-medium text-primary-700 underline" to={p.link.to}>{p.link.label}</Link>}</li>)}</ul>}</li>)}</ul>}
        <CourseList rows={rows} total={courseTotal} loading={setup === null || (saved && !catalogue && !catalogueError)} busy={busy || (off ? 'off' : '')}
          onBring={(r) => void bring([r])} onBringAll={(rs) => void bring(rs)} onFinishAll={() => void finishAll()} onChanged={() => void loadSetup()} />
      </div> },
    { id: 'trainers', title: 'Trainers and breaks', optional: true, done: trainerRows.length > 0,
      summary: trainerRows.length ? `${recSummary(trainerRows, null)} (aXcelerate has no trainer list; they come with the classes)` : 'Optional',
      body: <div className="space-y-2"><p>Optional: a course import already brings its classes&rsquo; trainers. Use these to bring every trainer named on aXcelerate&rsquo;s classes, or aXcelerate&rsquo;s calendar events as term breaks.</p>
        <div className="flex flex-wrap gap-2">
          <AxcelerateImportButton entities={['trainers']} label="Import trainers" size="sm" onDone={done} />
          <AxcelerateImportButton entities={['breaks']} label="Import breaks" size="sm" onDone={done} />
        </div>
        <RecordList rows={trainerRows} testId="axcelerate-setup-trainers" fix={(r) => ({ label: 'Open staff profile', to: `/admin/staff/employees/${encodeURIComponent(r.id)}` })} /></div> },
    { id: 'agents', title: 'Agents', optional: true, done: agentRows.length > 0,
      summary: agentRows.length ? `${recSummary(agentRows, null)} (agents come with their students, or one at a time)` : 'Optional: they come with their students',
      body: <div className="space-y-2"><p>Each student&rsquo;s agent and agency come with the student. An agent stays Inactive until the agreement is signed. Import one agent on its own here.</p>
        <AxcelerateRecordImport kind="agents" label="Import one agent" onDone={done} />
        <RecordList rows={agentRows} testId="axcelerate-setup-agents" fix={(r) => ({ label: 'Open agent', to: `/admin/agents/${encodeURIComponent(r.id)}` })} /></div> },
    { id: 'students', title: 'Students', done: (linked.student ?? 0) > 0 && (studentTotal === null || (linked.student ?? 0) >= studentTotal),
      // rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): import progress and X-of-Y counts shown on the Import centre steps; read only, no configurable value.
      summary: studentTotal === null ? `${linked.student ?? 0} in (run the check to count aXcelerate's enrolled students)` : of(linked.student ?? 0, studentTotal),
      body: <div className="space-y-3"><p>Check before importing: each student is checked against the steps above. Ready students are imported; the others are held back with the problem, the fix and a link, and you can still import them anyway. Each student&rsquo;s agent and agency come with them.</p>
        <AxcelerateStudentCheck runs={data?.runs} disabled={off || !!running} onDone={done} />
        <div className="flex flex-wrap gap-2 border-t border-background-200 pt-3">
          <AxcelerateRecordImport kind="students" label="Import one student" onDone={done} />
        </div></div> },
  ];
  const next = steps.find((s) => !s.done && !s.optional) ?? null;
  const shown = open ?? next?.id ?? null;

  return <div className="space-y-2" data-testid="axcelerate-steps">
    <p className="text-sm text-foreground-700">{next ? <>Next: <span className="font-semibold">step {steps.indexOf(next) + 1}, {next.title}</span>. Work down the steps in order; each one needs the ones above it.</> : 'Every step is done. Run the student check again whenever students change in aXcelerate.'}</p>
    <ol className="space-y-2">
      {steps.map((s, i) => {
        const isOpen = shown === s.id;
        const isNext = next?.id === s.id;
        return <li key={s.id} className={`rounded-lg border ${isNext ? 'border-primary-400' : 'border-background-200'} bg-white`} data-testid={`axcelerate-step-${s.id}`}>
          <button type="button" className="flex w-full items-center gap-3 p-3 text-left" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? '' : s.id)}>
            <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${s.done ? 'bg-green-600 text-white' : isNext ? 'bg-primary-600 text-white' : 'bg-background-100 text-foreground-700'}`}>
              {s.done ? <i className="ri-check-line" aria-hidden="true" /> : i + 1}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{s.title}{s.optional ? <span className="ml-1 text-xs font-normal text-foreground-500">(optional)</span> : null}</span>
              <span className="block text-xs text-foreground-600">{s.summary}</span>
            </span>
            {isNext && <Badge tone="primary">Next</Badge>}
            <i className={isOpen ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'} aria-hidden="true" />
          </button>
          {isOpen && <div className="border-t border-background-200 p-3 text-sm">{s.body}</div>}
        </li>;
      })}
    </ol>
  </div>;
}
