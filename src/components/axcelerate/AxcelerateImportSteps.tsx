import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button } from '@/pages/admin/components/ui';
import { supabase } from '@/pages/admin/lib/supabase';
import AxcelerateRecordImport from '@/components/axcelerate/AxcelerateRecordImport';
import AxcelerateImportButton from '@/components/axcelerate/AxcelerateImportButton';
import AxcelerateStudentCheck from '@/components/axcelerate/AxcelerateStudentCheck';
import { axcelerateCatalogue, ENTITY_LABEL, runAxcelerateImport, type CourseSearchResult, type ImportOverview } from '@/lib/axcelerateImport';

/**
 * AXCELERATE-SETUP-STEPS (owner, 2026-12-05: "fix navigation so the user imports one item at a time, like a course, and the system guides
 * step by step what to bring"; "show all courses and allow to import with the weekly calendar, and show out of how many how many are in,
 * for all"). The Import centre as numbered steps in the order the records depend on each other: connection, campuses, courses (every
 * aXcelerate course listed, each imported on its own with its CoE / VoE master calendars and weekly timetable, then its batches),
 * trainers (optional), students. Each step says how many of how many are in Skyline. The first step not done is opened and marked Next.
 */
type SetupCourse = { courseId: string; code: string; name: string; axcelerateId: string; units: number; coeMaster: boolean; voeMaster: boolean; coeBatch: boolean; voeBatch: boolean };
type Row = { ax: CourseSearchResult; sk: SetupCourse | null };
type Step = { id: string; title: string; summary: string; done: boolean; optional?: boolean; body: ReactNode };
type Filter = 'all' | 'out' | 'notready' | 'ready';

// rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): a course is ready for students on a side with its units, that side's master calendar and an active Regular batch; read only, no configurable value.
const sideReady = (c: SetupCourse, side: 'coe' | 'voe') => c.units > 0 && (side === 'coe' ? c.coeMaster && c.coeBatch : c.voeMaster && c.voeBatch);
const courseReady = (c: SetupCourse) => sideReady(c, 'coe') || sideReady(c, 'voe');
const of = (n: number, total: number | null | undefined) => (total === null || total === undefined ? `${n} in` : `${n} of ${total} in`);

function Mark({ ok, label }: { ok: boolean; label: string }) {
  return <span className={`inline-flex items-center gap-1 ${ok ? 'text-green-700' : 'text-red-700'}`}>
    <i className={ok ? 'ri-checkbox-circle-fill' : 'ri-close-circle-fill'} aria-hidden="true" />{label}</span>;
}

/**
 * One aXcelerate course into Skyline with its calendars: the course with its classes (units, trainers) when it is not in yet, then, when a
 * master calendar is missing, the calendars are asked for and the classes imported again (builds only the missing CoE / VoE master with its
 * weekly timetable / VoE calendar; one Skyline already has is never overwritten), and students waiting for the course are placed.
 */
async function bringCourse(row: Row, reload: () => Promise<SetupCourse[]>, say: (t: string) => void): Promise<string> {
  const label = row.ax.code || row.ax.name;
  const progress = (what: string) => (r: { status: string; cursor?: { stage?: string } }) =>
    // rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): import progress and X-of-Y counts shown on the Import centre steps; read only, no configurable value.
    say(`${label}: ${what}${r.status === 'running' ? ` (${ENTITY_LABEL[r.cursor?.stage ?? ''] ?? r.cursor?.stage ?? 'starting'})` : ''}…`);
  let sk = row.sk;
  if (!sk) {
    await runAxcelerateImport({ entities: ['classes'], mode: 'page', courses: { courseId: row.ax.courseId } }, progress('importing the course, its units and classes'));
    sk = (await reload()).find((c) => c.axcelerateId === row.ax.courseId) ?? null;
    if (!sk) return `${label}: not imported (see Errors).`;
  }
  const parts: string[] = [row.sk ? 'already in Skyline' : 'course imported'];
  if (!sk.coeMaster || !sk.voeMaster) {
    const req = await supabase.rpc('axcelerate_calendar_request', { p_course: sk.courseId });
    if (req.error) parts.push(`calendars: ${req.error.message} (finish the weekly timetable / VoE calendar on LMS › Master calendars)`);
    else {
      // rule-policy: technical axcelerate-calendar-import 2026-12-05 owner (AXCELERATE-CALENDAR-IMPORT): the course's classes are imported again, which builds only the missing master calendars; no configurable value.
      await runAxcelerateImport({ entities: ['classes'], mode: 'page', courses: { courseId: row.ax.courseId } }, progress('importing the master calendars and weekly timetable'));
      await supabase.rpc('imported_place_course', { p_course: sk.courseId });
      const after = (await reload()).find((c) => c.courseId === sk!.courseId);
      const built = [!sk.coeMaster && after?.coeMaster ? 'CoE' : '', !sk.voeMaster && after?.voeMaster ? 'VoE' : ''].filter(Boolean);
      const still = after ? [!after.coeMaster ? 'CoE' : '', !after.voeMaster ? 'VoE' : ''].filter(Boolean) : [];
      parts.push(built.length ? `${built.join(' and ')} master calendar imported` : 'no master calendar could be built');
      if (still.length) parts.push(`${still.join(' and ')} still missing (aXcelerate has no class with unit dates for it: set it up on LMS › Master calendars)`);
      sk = after ?? sk;
    }
  } else parts.push('master calendars already there, kept');
  if (!sk.coeBatch && !sk.voeBatch) parts.push('next: set up its batches');
  return `${label}: ${parts.join('; ')}.`;
}

function CourseList({ rows, total, loading, busy, onBring, onBringAll }: {
  rows: Row[]; total: number | null; loading: boolean; busy: string; onBring: (r: Row) => void; onBringAll: (rs: Row[]) => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const counts = { all: rows.length, out: rows.filter((r) => !r.sk).length, notready: rows.filter((r) => r.sk && !courseReady(r.sk)).length, ready: rows.filter((r) => r.sk && courseReady(r.sk)).length };
  const shown = rows.filter((r) => (filter === 'all' || (filter === 'out' ? !r.sk : filter === 'ready' ? r.sk && courseReady(r.sk) : r.sk && !courseReady(r.sk)))
    && (!q || `${r.ax.code} ${r.ax.name}`.toLowerCase().includes(q.toLowerCase())));
  const todo = shown.filter((r) => !r.sk || !r.sk.coeMaster || !r.sk.voeMaster);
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
      {todo.length > 0 && <Button size="sm" variant="outline" icon="ri-download-cloud-2-line" disabled={!!busy}
        onClick={() => { if (window.confirm(`Import ${todo.length} course${todo.length === 1 ? '' : 's'} with their master calendars, one at a time? Nothing in Skyline is overwritten.`)) onBringAll(todo); }}>
        Import these {todo.length} with calendars</Button>}
    </div>
    {total !== null && rows.length > total && <p className="text-xs text-foreground-500">Some Skyline courses are linked to aXcelerate courses no longer listed there.</p>}
    <ul className="divide-y divide-background-200 rounded border border-background-200" data-testid="axcelerate-setup-courses">
      {shown.map((r) => {
        const c = r.sk;
        const setup = c ? `/admin/lms/courses?course=${encodeURIComponent(c.courseId)}&setup=1` : '';
        const needsCal = !c || !c.coeMaster || !c.voeMaster;
        return <li key={r.ax.courseId} className="space-y-1 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{r.ax.code || '(no code)'}</span><span className="text-foreground-600">{r.ax.name}</span>
            {!c ? <Badge tone="muted">Not in Skyline</Badge> : courseReady(c) ? <Badge tone="success">Ready for students</Badge> : <Badge tone="warn">In, not ready</Badge>}
          </div>
          {c && <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            <Mark ok={c.units > 0} label={c.units ? `${c.units} unit${c.units === 1 ? '' : 's'}` : 'No units'} />
            <span className="text-foreground-500">CoE:</span><Mark ok={c.coeMaster} label="master + weekly" /><Mark ok={c.coeBatch} label="Regular batch" />
            <span className="text-foreground-500">VoE:</span><Mark ok={c.voeMaster} label="master + calendar" /><Mark ok={c.voeBatch} label="Regular batch" />
          </div>}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {needsCal && <Button size="sm" icon="ri-calendar-2-line" disabled={!!busy} onClick={() => onBring(r)}
              data-testid="axcelerate-course-bring">{c ? 'Import calendars' : 'Import with calendars'}</Button>}
            {c && c.units === 0 && <Link className="text-sm font-medium text-primary-700 hover:underline" to={setup}>Add units</Link>}
            {c && (!c.coeBatch || !c.voeBatch) && <Link className="text-sm font-medium text-primary-700 hover:underline" to={setup}>Set up batches</Link>}
          </div>
        </li>;
      })}
      {!shown.length && <li className="p-3 text-foreground-600">No course here.</li>}
    </ul>
    <p className="text-xs text-foreground-500">A side (CoE or VoE) is needed only if you have students on it; the student check tells you per student. Batches are never made automatically: you choose the room, trainer and times.</p>
  </div>;
}

export default function AxcelerateImportSteps({ data, disabled, onDone }: { data: ImportOverview | null; disabled?: boolean; onDone: () => void }) {
  const [setup, setSetup] = useState<SetupCourse[] | null>(null);
  const [catalogue, setCatalogue] = useState<{ courses: CourseSearchResult[]; locations: number | null } | null>(null);
  const [catalogueError, setCatalogueError] = useState('');
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [results, setResults] = useState<string[]>([]);

  const loadSetup = useCallback(async () => {
    const { data: rows, error: e } = await supabase.rpc('axcelerate_setup_courses');
    if (e) { setError(e.message); setSetup([]); return []; }
    const list = (rows ?? []) as SetupCourse[];
    setError(''); setSetup(list); return list;
  }, []);
  const saved = !!data?.connection?.saved;
  useEffect(() => { void loadSetup(); }, [loadSetup, data]);
  useEffect(() => {
    if (!saved) return;
    let live = true;
    axcelerateCatalogue().then((c) => { if (live) setCatalogue({ courses: c.courses ?? [], locations: c.locations ?? null }); })
      .catch((e) => { if (live) setCatalogueError(e instanceof Error ? e.message : 'aXcelerate could not be read.'); });
    return () => { live = false; };
  }, [saved]);
  const done = () => { onDone(); void loadSetup(); };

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
    const out: string[] = [];
    for (const r of todo) {
      try { out.push(await bringCourse(r, loadSetup, setBusy)); }
      catch (e) { out.push(`${r.ax.code || r.ax.name}: stopped: ${e instanceof Error ? e.message : 'the import stopped.'}`); }
      setResults([...out]);
    }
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
  // Students in aXcelerate: the contacts the latest full check (or full import) read.
  // rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): import progress and X-of-Y counts shown on the Import centre steps; read only, no configurable value.
  const lastAll = data?.runs.find((r) => r.status === 'done' && r.entities.includes('students') && r.cursor?.scope === 'all' && (r.cursor?.contacts?.length ?? 0) > 0);
  const studentTotal = lastAll?.cursor?.contacts?.length ?? null;

  const steps: Step[] = [
    // rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): import progress and X-of-Y counts shown on the Import centre steps; read only, no configurable value.
    { id: 'connect', title: 'Connect aXcelerate', done: saved && conn?.status === 'connected',
      summary: saved ? (conn?.status === 'connected' ? 'Connected' : 'Saved, not checked') : 'Not set up',
      body: <p>Add the aXcelerate subdomain and the two tokens in <Link className="font-medium text-primary-700 hover:underline" to="/admin/integrations/applications">External Integrations › aXcelerate (Accelerate CRM)</Link>, then <span className="font-medium">Check connection</span>. Skyline only reads aXcelerate.</p> },
    { id: 'campuses', title: 'Campuses', done: (linked.location ?? 0) > 0 && (catalogue?.locations == null || (linked.location ?? 0) >= catalogue.locations),
      summary: of(linked.location ?? 0, catalogue?.locations),
      body: <div className="space-y-2"><p>Bring aXcelerate&rsquo;s delivery locations in as campuses first: classes and AVETMISS reporting need them. A location with an incomplete address is created switched off until it is completed.</p>
        <AxcelerateRecordImport kind="locations" label="Import campuses" onDone={done} /></div> },
    { id: 'courses', title: 'Courses with their calendars', done: coursesIn > 0 && coursesReady === coursesIn,
      summary: courseTotal === null && !rows.length ? (catalogueError ? 'aXcelerate could not be read' : '…') : `${of(coursesIn, courseTotal)} · ${coursesReady} ready for students`,
      body: <div className="space-y-3">
        <p>Every course in aXcelerate is listed. Import one at a time with <span className="font-medium">Import with calendars</span>: the course comes with its units, classes and trainers, then its CoE / VoE master calendars with the weekly timetable (a calendar Skyline already has is never overwritten). Then set up its batches. A course is ready when it has units, a master calendar and a Regular batch.</p>
        {catalogueError && <p role="alert" className="text-red-700">aXcelerate&rsquo;s course list could not be read: {catalogueError}. Only courses already in Skyline are shown.</p>}
        {error && <p role="alert" className="text-red-700">{error}</p>}
        // rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): import progress and X-of-Y counts shown on the Import centre steps; read only, no configurable value.
        {busy && <p role="status" className="font-medium text-primary-800">{busy}</p>}
        {results.length > 0 && <ul className="list-disc space-y-0.5 pl-5" data-testid="axcelerate-course-results">{results.map((t) => <li key={t} className={t.includes(': stopped:') ? 'text-red-700' : ''}>{t}</li>)}</ul>}
        <CourseList rows={rows} total={courseTotal} loading={setup === null || (saved && !catalogue && !catalogueError)} busy={busy || (off ? 'off' : '')}
          onBring={(r) => void bring([r])} onBringAll={(rs) => void bring(rs)} />
      </div> },
    { id: 'trainers', title: 'Trainers and breaks', optional: true, done: (linked.trainer ?? 0) > 0,
      summary: linked.trainer ? `${linked.trainer} in (aXcelerate has no trainer list; they come with the classes)` : 'Optional',
      body: <div className="space-y-2"><p>Optional: a course import already brings its classes&rsquo; trainers. Use these to bring every trainer named on aXcelerate&rsquo;s classes, or aXcelerate&rsquo;s calendar events as term breaks.</p>
        <div className="flex flex-wrap gap-2">
          <AxcelerateImportButton entities={['trainers']} label="Import trainers" size="sm" onDone={done} />
          <AxcelerateImportButton entities={['breaks']} label="Import breaks" size="sm" onDone={done} />
        </div></div> },
    { id: 'students', title: 'Students', done: (linked.student ?? 0) > 0 && (studentTotal === null || (linked.student ?? 0) >= studentTotal),
      // rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): import progress and X-of-Y counts shown on the Import centre steps; read only, no configurable value.
      summary: studentTotal === null ? `${linked.student ?? 0} in (run the check to count aXcelerate's enrolled students)` : of(linked.student ?? 0, studentTotal),
      body: <div className="space-y-3"><p>Check before importing: each student is checked against the steps above. Ready students are imported; the others are held back with the problem, the fix and a link, and you can still import them anyway. Each student&rsquo;s agent and agency come with them.</p>
        <AxcelerateStudentCheck runs={data?.runs} disabled={off || !!running} onDone={done} />
        <div className="flex flex-wrap gap-2 border-t border-background-200 pt-3">
          <AxcelerateRecordImport kind="students" label="Import one student" onDone={done} />
          <AxcelerateRecordImport kind="agents" label="Import one agent" onDone={done} />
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
