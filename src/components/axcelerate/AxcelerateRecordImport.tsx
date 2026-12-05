import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Modal } from '@/pages/admin/components/ui';
import { supabase } from '@/pages/admin/lib/supabase';
import {
  countsText, ENTITY_LABEL, runAxcelerateImport, searchAxcelerateAgents, searchAxcelerateCourses, searchAxcelerateStudents, STUDENT_OUTCOME,
  useImportAllowed, type ImportEntity, type ImportRun, type StudentResult,
} from '@/lib/axcelerateImport';

/** Which records a screen imports (AXCELERATE-IMPORT-SCREENS, owner 2026-11-28: "import button on all screens, individually or all together"). */
export type RecordKind = 'students' | 'courses' | 'agents' | 'locations';

type Hit = { id: string; title: string; detail: string; linkedTo?: string | null };
type Kind = {
  title: string; one?: { label: string; text: string; search: string; hint: string; min: number; button: string };
  all: { label: string; text: string; button: string; explain: string }; entities: ImportEntity[];
};
const KINDS: Record<RecordKind, Kind> = {
  students: {
    title: 'Import students from aXcelerate', entities: ['students'],
    one: { label: 'Import one student', text: 'Search by name and bring in a single student.', search: 'Search aXcelerate by student name',
      hint: 'Type at least 3 letters. You can also use email or mobile.', min: 3, button: 'Import this student' },
    all: { label: 'Import all students', text: 'Bring in every student enrolled in aXcelerate.', button: 'Start importing all students',
      explain: 'Skyline reads every student enrolled in aXcelerate and creates or updates them, with what each one needs first: their agent and agency, and for each course their campus, course, class (units, trainer) and then the Qualification with its application. Nothing is sent to aXcelerate. Students an admin changed in Skyline are not overwritten, and possible duplicates wait for review in the Import centre.' },
  },
  courses: {
    title: 'Import courses from aXcelerate', entities: ['classes'],
    one: { label: 'Import one course', text: 'Search by code or name and bring in one course with its classes.', search: 'Search aXcelerate by course code or name',
      hint: 'Type at least 2 letters, e.g. BSB80120.', min: 2, button: 'Import this course' },
    all: { label: 'Import all courses', text: 'Bring in every course in aXcelerate with its classes.', button: 'Start importing all courses',
      explain: 'Skyline reads aXcelerate’s courses and creates or updates them with their campuses, units, classes and trainers (a missing course is created as a Draft). Nothing is sent to aXcelerate.' },
  },
  agents: {
    title: 'Import agents from aXcelerate', entities: ['students'],
    one: { label: 'Import one agent', text: 'Search by name and bring in one agent with their agency.', search: 'Search aXcelerate by agent name',
      hint: 'Type at least 3 letters. You can also use email or mobile.', min: 3, button: 'Import this agent' },
    all: { label: 'Import all agents', text: 'Every agent comes with their students: this imports all students and their agents.', button: 'Start importing all students and agents',
      explain: 'aXcelerate lists agents through their students, so this runs the students import: every student enrolled in aXcelerate, with their agent and agency. Imported agents stay Inactive (no portal access) until their agent agreement is signed. Nothing is sent to aXcelerate.' },
  },
  locations: {
    title: 'Import campuses from aXcelerate', entities: ['locations'],
    all: { label: 'Import all campuses', text: 'Bring in aXcelerate’s delivery locations as campuses.', button: 'Start importing campuses',
      explain: 'Skyline reads aXcelerate’s delivery locations and creates or updates them as campuses. An incomplete location is created switched off until its address is complete (AVETMISS). Nothing is sent to aXcelerate.' },
  },
};
const NEEDS_REVIEW = new Set(['duplicate', 'conflict']);
const AGENT_LINK: Record<string, string> = {
  moved: 'The student moved to this agent and business.', linked: 'The student is linked to this agent.',
  kept: 'The student keeps their current business (they already have applications there).', unchanged: '',
};
// rule-policy: technical axcelerate-draft-applications 2026-12-02 owner (AXCELERATE-DRAFT-APPLICATIONS): a student the import cannot enrol keeps a draft application with the course; fixed, no configurable value.
const QUAL_LABEL: Record<string, string> = { created: 'imported', linked: 'matched to the Qualification already in Skyline', unchanged: 'already up to date', updated: 'updated', skipped: 'skipped (deleted in Skyline)', draft: 'kept as a draft application with the course (not enrolled yet)', error: 'not imported' };

const money = (cents: number) => (cents / 100).toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
/** AVETMISS outcome codes as staff read them (NAT00120). */
const OUTCOME_LABEL: Record<string, string> = { '20': 'Competent', '30': 'Not yet competent', '40': 'Withdrawn', '41': 'Incomplete', '51': 'RPL granted', '52': 'RPL not granted', '60': 'Credit transfer', '61': 'Superseded', '70': 'Continuing', '85': 'Not yet started' };
const UNIT_ACTION: Record<string, string> = { created: 'imported', updated: 'updated', unchanged: 'up to date', kept: 'kept from Skyline', open: 'no result yet', error: 'not imported',
  // rule-policy: technical import-stops-on-missing-units 2026-12-05 owner (IMPORT-STOPS-ON-MISSING-UNITS): a unit missing from the Skyline course stops the import of the Qualification's results; wording only, no configurable value.
  stopped: 'missing in Skyline: import stopped' };

/** One student's outcome: the owner's wording, the agent, the Qualifications (with unit results), and what needs attention. */
export function StudentOutcome({ r }: { r: StudentResult }) {
  const review = NEEDS_REVIEW.has(r.action);
  const bad = r.action === 'error' || r.action === 'skipped';
  return <div className={`rounded border p-3 text-sm ${bad ? 'border-red-300' : review ? 'border-amber-300' : 'border-green-300'}`} role="status" data-testid="axcelerate-student-outcome">
    <p className="font-medium">{STUDENT_OUTCOME[r.action] ?? r.action}{r.name ? `: ${r.name}` : ''}</p>
    {r.message && <p className="text-red-700">{r.message}</p>}
    {r.id && !bad && <p><Link className="text-primary-700 hover:underline" to={`/admin/students/${r.id}`}>Open the student</Link></p>}
    {review && <p><Link className="text-primary-700 hover:underline" to="/admin/integrations/axcelerate">Review it in the Import centre</Link></p>}
    {r.agent && <p className="text-foreground-700">
      Agent: {r.agent.action === 'error' ? <span className="text-red-700">{r.agent.message ?? 'not imported'}</span> : <>
        {r.agent.name ?? 'imported'}{r.agent.business ? ` (${r.agent.business})` : ''}, Inactive until their agent agreement is signed.
        {AGENT_LINK[r.agent.student ?? ''] ? ` ${AGENT_LINK[r.agent.student ?? '']}` : ''}</>}
    </p>}
    {(r.qualifications ?? []).length > 0 && <ul className="mt-1 space-y-0.5" data-testid="axcelerate-student-qualifications">
      {r.qualifications!.map((q, n) => <li key={`${q.name}-${n}`} className={q.action === 'error' ? 'text-red-700' : 'text-foreground-700'}>
        Qualification {q.name}: {QUAL_LABEL[q.action] ?? q.action}{q.status && q.action !== 'error' ? ` (${q.status === 'active' ? 'In Progress' : q.status})` : ''}{q.message ? `: ${q.message}` : ''}
        {/* // rule-policy: technical import-stops-on-missing-units 2026-12-05 owner (IMPORT-STOPS-ON-MISSING-UNITS): a stopped import's warning shown in red for the admin; no configurable value. */}
        {(q.warnings ?? []).map((w) => <span key={w} data-testid={w.startsWith('Stopped:') ? 'axcelerate-import-stopped' : undefined}
          className={w.startsWith('Stopped:') ? 'mt-0.5 block rounded-md border border-red-300 bg-red-50 px-2 py-1 font-semibold text-red-800' : 'block text-foreground-600'}>{w.startsWith('Stopped:') ? <><i className="ri-error-warning-line mr-1" aria-hidden="true" />{w}</> : w}</span>)}
        {q.attendance && <span className="block text-foreground-600" data-testid="axcelerate-attendance">Attendance: {q.attendance.marked} class day{q.attendance.marked === 1 ? '' : 's'} imported{q.attendance.kept ? `, ${q.attendance.kept} kept as marked in Skyline` : ''}{q.attendance.skipped ? `, ${q.attendance.skipped} not readable` : ''}</span>}
        {(q.units ?? []).length > 0 && <span className="block text-foreground-600" data-testid="axcelerate-unit-results">
          Unit results: {q.units!.map((u) => `${u.code}${u.outcome ? ` ${OUTCOME_LABEL[u.outcome] ?? u.outcome}` : ''} (${UNIT_ACTION[u.action] ?? u.action}${u.message ? `: ${u.message}` : ''})`).join('; ')}
        </span>}
      </li>)}
    </ul>}
    {r.fees && <p className={r.fees.action === 'error' ? 'text-red-700' : 'text-foreground-700'} data-testid="axcelerate-student-fees">
      Fees: {r.fees.action === 'error' ? r.fees.message : `${r.fees.invoices} invoice${r.fees.invoices === 1 ? '' : 's'}, ${money(r.fees.totalCents)} invoiced, ${money(r.fees.paidCents)} paid, ${money(r.fees.balanceCents)} owing (${r.fees.payments} payment${r.fees.payments === 1 ? '' : 's'})`}
      {(r.fees.warnings ?? []).map((w) => <span key={w} className="block text-foreground-600">{w}</span>)}
    </p>}
    {(r.warnings ?? []).length > 0 && <ul className="mt-1 list-disc pl-5 text-foreground-600">{r.warnings!.map((w) => <li key={w}>{w}</li>)}</ul>}
  </div>;
}

/** IMPORT-SETUP-GATE (owner, 2026-12-01): imported students join an intake only once their course's setup matches its master calendar. */
export type ImportSetup = { courseId: string; code: string; name: string; calendar: string; waiting: number; setup: { ready: boolean; steps: string[] } };
export function ImportSetupNotice({ refreshKey, courseId }: { refreshKey?: unknown; courseId?: string }) {
  const [rows, setRows] = useState<ImportSetup[]>([]);
  useEffect(() => {
    let live = true;
    supabase.rpc('imported_setup_status').then(({ data }) => { if (live) setRows(((data ?? []) as ImportSetup[]).filter((r) => !r.setup.ready && (!courseId || r.courseId === courseId))); });
    return () => { live = false; };
  }, [refreshKey, courseId]);
  if (!rows.length) return null;
  return <div className="space-y-2" data-testid="axcelerate-finish-setup">{rows.map((r) =>
    <div key={`${r.courseId}-${r.calendar}`} role="status" className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900">
      <p className="font-semibold">Finish the {r.code} {r.calendar.toUpperCase()} setup: {r.waiting} imported student{r.waiting === 1 ? ' is' : 's are'} waiting</p>
      <p className="mt-0.5">The course and its units are in. No intake is made until the setup matches the master calendar, so nobody is placed on dates that differ from it. Still to do: {r.setup.steps.join('; ')}.</p>
      <Link to={`/admin/lms/courses?course=${encodeURIComponent(r.courseId)}&setup=1`} className="mt-2 inline-flex rounded-md bg-primary-600 px-2.5 py-1 font-semibold text-white hover:bg-primary-700">Finish setup</Link>
    </div>)}</div>;
}

/**
 * AXCELERATE-SETUP-AFTER-RUN (owner, 2026-12-01): asked only after the import, and only for a course it did not find (created with its
 * units): import its master calendar and daily schedule from aXcelerate? Yes asks CoE and / or VoE, then imports the course's classes again,
 * which builds only those calendars, and places the imported students waiting for it. A course already in Skyline is never changed.
 */
type NewCourse = { courseId: string; code: string; name: string; axcelerateId: string | null; decided: boolean; hasCoe: boolean; hasVoe: boolean };
function NewCourseQuestion({ c, onDone }: { c: NewCourse; onDone: (msg: string) => void }) {
  const [yes, setYes] = useState(false);
  const [cal, setCal] = useState({ coe: false, voe: false });
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const decide = async (importSetup: boolean) => {
    const cals = importSetup ? (['coe', 'voe'] as const).filter((k) => cal[k]) : [];
    if (importSetup && !cals.length) { setError('Tick the CoE master calendar, the VoE master calendar or both.'); return; }
    setError(''); setBusy('Saving…');
    const { data, error: e } = await supabase.rpc('axcelerate_course_setup_decide', { p_course: c.courseId, p_import: importSetup, p_calendars: cals });
    if (e) { setError(e.message); setBusy(''); return; }
    if (!importSetup) { setBusy(''); onDone(`${c.code}: set up its master calendar and daily schedule yourself (Finish setup).`); return; }
    const ax = (data as { axcelerateId?: string | null }).axcelerateId ?? c.axcelerateId;
    if (!ax) { setBusy(''); setError('The aXcelerate course was not found: import the course again from Courses.'); return; }
    try {
      setBusy(`Importing ${c.code} ${cals.map((k) => k.toUpperCase()).join(' and ')} master calendar…`);
      await runAxcelerateImport({ entities: ['classes'], mode: 'page', courses: { courseId: ax } }, (r) => setBusy(r.status === 'running' ? `Importing ${c.code}… (${ENTITY_LABEL[r.cursor?.stage ?? ''] ?? r.cursor?.stage ?? 'starting'})` : 'Placing the imported students…'));
      const placed = await supabase.rpc('imported_place_course', { p_course: c.courseId });
      const res = (placed.data ?? { results: [] }) as { results: { groupId?: string; waiting?: string }[] };
      const n = res.results.filter((x) => x.groupId).length;
      onDone(`${c.code}: ${cals.map((k) => k.toUpperCase()).join(' and ')} master calendar imported.${n ? ` ${n} student${n === 1 ? '' : 's'} placed in the Imported intake.` : ''}`);
    } catch (x) { setError(x instanceof Error ? x.message : 'The import stopped.'); }
    finally { setBusy(''); }
  };
  return <div role="group" className="rounded-md border border-primary-300 bg-primary-50 p-3 text-sm" data-testid="axcelerate-new-course">
    <p className="font-semibold">{c.code} {c.name}</p>
    <p className="mt-1 text-foreground-700"><b>1.</b> Import its master calendar and daily schedule from aXcelerate?</p>
    {!yes ? <div className="mt-2 flex flex-wrap gap-2">
      <Button size="sm" disabled={!!busy} onClick={() => setYes(true)}>Yes</Button>
      <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void decide(false)}>No, I will set it up myself</Button>
    </div> : <div className="mt-2 space-y-2" data-testid="axcelerate-new-course-calendars">
      <p className="font-medium"><b>2.</b> Which master calendar?</p>
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2"><input type="checkbox" checked={cal.coe} disabled={!!busy} onChange={(e) => setCal((x) => ({ ...x, coe: e.target.checked }))} />CoE master calendar{c.hasCoe ? ' (already there, kept)' : ''}</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={cal.voe} disabled={!!busy} onChange={(e) => setCal((x) => ({ ...x, voe: e.target.checked }))} />VoE master calendar{c.hasVoe ? ' (already there, kept)' : ''}</label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!!busy} onClick={() => void decide(true)}>Import</Button>
        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setYes(false)}>Back</Button>
      </div>
    </div>}
    {busy && <p className="mt-2 text-foreground-600" role="status">{busy}</p>}
    {error && <p className="mt-2 text-red-700" role="alert">{error}</p>}
  </div>;
}

/**
 * After a run: a pop-up asks, for each course the run had to create, how to configure its calendar (AXCELERATE-SETUP-POPUP, owner
 * 2026-12-01: "importing a student opens one more pop-up with the questions to configure the calendar"). Closed with Later, the course
 * stays listed with a button that opens the pop-up again. Then what is still to set up.
 */
export function ImportAfterRun({ run }: { run: ImportRun }) {
  const [courses, setCourses] = useState<NewCourse[]>([]);
  const [done, setDone] = useState<string[]>([]);
  const [version, setVersion] = useState(0);
  const [popup, setPopup] = useState(false);
  useEffect(() => {
    if (run.status === 'running') return;
    let live = true;
    supabase.rpc('axcelerate_run_new_courses', { p_run: run.id }).then(({ data }) => {
      if (!live) return;
      const open = ((data ?? []) as NewCourse[]).filter((c) => !c.decided);
      setCourses(open);
      if (open.length) setPopup(true);
    });
    return () => { live = false; };
  }, [run.id, run.status]);
  if (run.status === 'running') return null;
  const answered = (c: NewCourse, msg: string) => {
    setCourses((l) => { const rest = l.filter((x) => x.courseId !== c.courseId); if (!rest.length) setPopup(false); return rest; });
    setDone((l) => [...l, msg]); setVersion((v) => v + 1);
  };
  return <div className="space-y-2">
    {courses.length > 0 && !popup && <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-2.5 text-sm text-amber-900">
      <span>{courses.map((c) => c.code).join(', ')}: the calendar is not configured yet.</span>
      <Button size="sm" className="ml-auto" onClick={() => setPopup(true)}>Configure the calendar</Button>
    </div>}
    <Modal open={popup && courses.length > 0} keepOpen title={courses.length === 1 ? `Configure the ${courses[0].code} calendar` : 'Configure the course calendars'} width="max-w-xl"
      onClose={() => setPopup(false)} footer={<Button variant="outline" onClick={() => setPopup(false)}>Later</Button>}>
      <div className="space-y-3" data-testid="axcelerate-configure-calendar">
        <p className="text-sm text-foreground-600">The student's course was not in Skyline, so it was created with its units. Answer these questions to configure its calendar.</p>
        {courses.map((c) => <NewCourseQuestion key={c.courseId} c={c} onDone={(msg) => answered(c, msg)} />)}
      </div>
    </Modal>
    {done.map((m) => <p key={m} role="status" className="rounded-md border border-green-300 p-2.5 text-sm">{m}</p>)}
    <ImportSetupNotice refreshKey={`${run.status}-${version}`} />
  </div>;
}

/** The run's result in words: counts per record type, notes, the students that need attention. */
export function RunSummary({ run }: { run: ImportRun }) {
  const keys = Object.keys(run.counts ?? {});
  const total = run.cursor?.contacts?.length;
  return <div className="space-y-2 rounded border border-background-200 p-3 text-sm" role="status" data-testid="axcelerate-run-summary">
    <p className="font-medium">{run.status === 'running'
      ? (run.cursor?.stage === 'students' && total ? `Importing… ${run.cursor?.contactIndex ?? 0} of ${total} students` : `Working… (${ENTITY_LABEL[run.cursor?.stage ?? ''] ?? run.cursor?.stage ?? 'starting'})`)
      : run.status === 'done' ? 'Import finished.' : run.status === 'cancelled' ? 'Import cancelled.' : 'Import stopped.'}</p>
    {keys.length > 0 && <ul className="space-y-0.5">{keys.map((k) => <li key={k}>{ENTITY_LABEL[k] ?? k}: {countsText(run.counts[k])}</li>)}</ul>}
    {(run.cursor?.notes ?? []).map((n) => <p key={n} className="text-foreground-600">{n}</p>)}
    {run.status !== 'running' && (run.cursor?.results ?? []).length > 0 && <details open={run.cursor?.scope === 'one'}>
      <summary className="cursor-pointer font-medium">{run.cursor?.scope === 'one' ? 'Result' : `Students that need attention (${run.cursor!.results!.length})`}</summary>
      <div className="mt-2 max-h-80 space-y-2 overflow-y-auto">{run.cursor!.results!.map((r) => <StudentOutcome key={r.contactId} r={r} />)}</div>
    </details>}
    <ImportAfterRun run={run} />
    {run.status !== 'running' && <p><Link className="font-medium text-primary-700 hover:underline" to="/admin/integrations/axcelerate">Open the Import centre</Link> for possible duplicates, conflicts and errors.</p>}
  </div>;
}

/**
 * "Import from aXcelerate" for a screen (students, courses, agents, campuses): import one record (search aXcelerate) or all of them.
 * Every record comes with what it needs first (the engine imports dependencies before the record), so nothing fails for a missing
 * reference. Shown only to holders of the aXcelerate import permission; the Edge Function checks it again. Nothing is sent to aXcelerate.
 */
/** startOpen: opened from another control (e.g. LMS › Courses › Add course › Import from aXcelerate): no button of its own; onClose when shut. */
export default function AxcelerateRecordImport({ kind, label, onDone, startOpen, onClose }: { kind: RecordKind; label?: string; onDone?: () => void; startOpen?: boolean; onClose?: () => void }) {
  const cfg = KINDS[kind];
  const allowed = useImportAllowed();
  const [open, setOpenState] = useState(!!startOpen);
  const setOpen = (v: boolean) => { setOpenState(v); if (!v) onClose?.(); };
  const [step, setStep] = useState<'choose' | 'one' | 'all'>(cfg.one ? 'choose' : 'all');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [runs, setRuns] = useState<Record<string, ImportRun>>({});
  const [changedOnly, setChangedOnly] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (step !== 'one' || !cfg.one) return;
    const q = query.trim();
    if (q.length < cfg.one.min) { setHits(null); return; }
    let live = true;
    const timer = window.setTimeout(() => {
      setSearching(true); setError('');
      const find = kind === 'courses'
        ? searchAxcelerateCourses(q).then((rows) => rows.map((r) => ({ id: r.courseId, title: `${r.code} ${r.name}`.trim(), detail: `aXcelerate course ${r.courseId}` })))
        : (kind === 'agents' ? searchAxcelerateAgents(q) : searchAxcelerateStudents(q)).then((rows) => rows.map((r) => ({
            id: r.contactId, title: r.name || `Contact ${r.contactId}`, detail: [r.email, r.mobile, r.dob].filter(Boolean).join(' · ') || `aXcelerate contact ${r.contactId}`, linkedTo: r.studentId })));
      find.then((rows) => { if (live) setHits(rows); })
        .catch((e: unknown) => { if (live) { setHits([]); setError(e instanceof Error ? e.message : 'aXcelerate could not be searched.'); } })
        .finally(() => { if (live) setSearching(false); });
    }, 400);
    return () => { live = false; window.clearTimeout(timer); };
  }, [query, step, kind, cfg.one]);

  if (!allowed) return null;
  const reset = () => { setStep(cfg.one ? 'choose' : 'all'); setQuery(''); setHits(null); setRuns({}); setError(''); setBusy(null); };
  const working = busy !== null;
  const start = async (key: string, req: Parameters<typeof runAxcelerateImport>[0]) => {
    setBusy(key); setError('');
    try { const run = await runAxcelerateImport(req, (r) => setRuns((m) => ({ ...m, [key]: r }))); setRuns((m) => ({ ...m, [key]: run })); onDone?.(); }
    catch (e) { setError(e instanceof Error ? e.message : 'The import stopped.'); }
    finally { setBusy(null); }
  };
  const importOne = (id: string) => start(id, kind === 'courses' ? { entities: ['classes'], mode: 'page', courses: { courseId: id } }
    : kind === 'agents' ? { entities: ['agents'], mode: 'page', agents: { contactId: id } }
    : { entities: ['students'], mode: 'page', students: { scope: 'one', contactId: id } });
  const importAll = () => start('all', kind === 'students' || kind === 'agents'
    ? { entities: ['students'], mode: 'page', students: { scope: 'all', changedOnly } } : { entities: cfg.entities, mode: 'page' });
  const card = 'flex w-full flex-col items-start gap-1 rounded-lg border border-background-200 p-5 text-left transition-colors hover:border-primary-400 hover:bg-primary-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-400';
  const allRun = runs.all;

  return <>
    {startOpen ? null : <Button variant="outline" icon="ri-download-cloud-2-line" onClick={() => { reset(); setOpen(true); }} data-testid={`axcelerate-import-${kind}`}>{label ?? 'Import from aXcelerate'}</Button>}
    <Modal closable={!working} open={open} title={cfg.title} width="max-w-2xl" keepOpen={working} onClose={() => { if (!working) setOpen(false); }}
      footer={<>
        {cfg.one && step !== 'choose' && <Button variant="outline" disabled={working} onClick={reset}>Back</Button>}
        <Button variant="outline" disabled={working} onClick={() => setOpen(false)}>Close</Button>
        {step === 'all' && allRun?.status !== 'done' && <Button disabled={working} onClick={() => void importAll()} data-testid="axcelerate-import-all-start">
          {busy === 'all' ? 'Importing…' : cfg.all.button}</Button>}
      </>}>
      <div className="space-y-4" data-testid={`axcelerate-import-${kind}-dialog`}>
        {step === 'choose' && cfg.one && <div className="grid gap-3 sm:grid-cols-2">
          <button type="button" className={card} onClick={() => setStep('one')} data-testid="axcelerate-import-one-card">
            <i className="ri-search-line text-2xl text-primary-600" aria-hidden="true" />
            <span className="font-semibold">{cfg.one.label}</span>
            <span className="text-sm text-foreground-600">{cfg.one.text}</span>
          </button>
          <button type="button" className={card} onClick={() => setStep('all')} data-testid="axcelerate-import-all-card">
            <i className="ri-stack-line text-2xl text-primary-600" aria-hidden="true" />
            <span className="font-semibold">{cfg.all.label}</span>
            <span className="text-sm text-foreground-600">{cfg.all.text}</span>
          </button>
        </div>}

        {step === 'one' && cfg.one && <div className="space-y-3">
          <label className="block text-sm font-medium" htmlFor={`axcelerate-search-${kind}`}>{cfg.one.search}</label>
          <input id={`axcelerate-search-${kind}`} className="w-full rounded-md border border-background-300 px-3 py-2 text-sm" value={query} autoFocus autoComplete="off"
            onChange={(e) => setQuery(e.target.value)} aria-describedby={`axcelerate-search-${kind}-hint`} maxLength={100} data-testid="axcelerate-search" />
          <p id={`axcelerate-search-${kind}-hint`} className="text-xs text-foreground-600">{cfg.one.hint}</p>
          {error && <p role="alert" className="rounded border border-red-300 p-3 text-sm text-red-700">{error}</p>}
          {searching && <p className="text-sm text-foreground-600" role="status">Searching aXcelerate…</p>}
          {hits && !searching && !hits.length && !error && <p className="text-sm text-foreground-600">Nothing in aXcelerate matches “{query.trim()}”.</p>}
          {hits && hits.length > 0 && <ul className="divide-y divide-background-200 rounded border border-background-200" data-testid="axcelerate-search-results">
            {hits.map((h) => <li key={h.id} className="space-y-2 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">{h.title}</p>
                  <p className="text-foreground-600">{h.detail}</p>
                  {h.linkedTo && !runs[h.id] && <p className="text-xs text-foreground-500">Already in Skyline: <Link className="text-primary-700 hover:underline" to={`/admin/students/${h.linkedTo}`}>open the student</Link>. Importing again updates them.</p>}
                </div>
                <Button size="sm" disabled={working} onClick={() => void importOne(h.id)} data-testid="axcelerate-import-one">{busy === h.id ? 'Importing…' : cfg.one!.button}</Button>
              </div>
              {runs[h.id] && (kind === 'students' && runs[h.id].cursor?.results?.[0] ? <><StudentOutcome r={runs[h.id].cursor.results![0]} /><ImportAfterRun run={runs[h.id]} /></>
                : kind === 'agents' && runs[h.id].cursor?.agentResult ? <p className="rounded border border-green-300 p-3" role="status">
                    Agent {runs[h.id].cursor.agentResult!.action === 'error' ? <span className="text-red-700">not imported: {runs[h.id].cursor.agentResult!.message}</span>
                      : <>{runs[h.id].cursor.agentResult!.name}{runs[h.id].cursor.agentResult!.business ? ` (${runs[h.id].cursor.agentResult!.business})` : ''}: {runs[h.id].cursor.agentResult!.action}. Inactive until their agent agreement is signed.</>}</p>
                : <RunSummary run={runs[h.id]} />)}
            </li>)}
          </ul>}
        </div>}

        {step === 'all' && <div className="space-y-3 text-sm">
          {(kind === 'students' || kind === 'agents') && <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={changedOnly} disabled={working || !!allRun} onChange={(e) => setChangedOnly(e.target.checked)} data-testid="axcelerate-changed-only" />
            <span>Only students changed since the last import</span>
          </label>}
          <p className="text-foreground-600">{cfg.all.explain}</p>
          {error && <p role="alert" className="rounded border border-red-300 p-3 text-red-700">{error}</p>}
          {allRun && <RunSummary run={allRun} />}
        </div>}
      </div>
    </Modal>
  </>;
}
