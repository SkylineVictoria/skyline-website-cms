import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button } from '@/pages/admin/components/ui';
import { CourseOutcomes } from '@/components/axcelerate/AxcelerateCourseOutcomes';
import { useFinishCourses } from '@/lib/axcelerateCourseSetup';
import { ENTITY_LABEL, runAxcelerateImport, STUDENT_OUTCOME, type ImportRun, type PrecheckProblem, type StudentResult } from '@/lib/axcelerateImport';

/**
 * AXCELERATE-PRECHECK (owner, 2026-12-05: "check the prerequisites first, course and units, master, weekly and all, so nothing is missed";
 * "explain what fix you are going to apply"; "one thing at a time: whatever is ready import it, tell the user clearly what the problem
 * is, and allow the user to import the others in case he wants"). "Check and import" goes through the enrolled aXcelerate students one
 * at a time: each is checked first (nothing written), a Ready student is imported at once, a student with problems is held back and
 * listed with each problem, the fix that will be applied and where, and an "Import anyway" button. "Check only" checks without importing.
 * Problems shared by several students (a course's missing master calendar, batch or units, a class that cannot be imported) are shown
 * once with the students they hold back.
 */
// rule-policy: technical axcelerate-precheck 2026-12-05 owner (AXCELERATE-PRECHECK): these problem kinds belong to a course or class and are listed once for every student they hold back; wording and grouping only, no configurable value.
const SHARED = new Set(['course', 'units', 'calendar', 'class', 'batch']);
const AREA: Record<string, string> = { course: 'Course', units: 'Units', calendar: 'Master calendar', class: 'Class', batch: 'Batch', avetmiss: 'AVETMISS', student: 'Student' };
// What "Import anyway" does with each kind of problem (shown before the admin confirms).
const ANYWAY: Record<string, string> = {
  avetmiss: 'the student is created and their Qualification waits as a draft application until the missing AVETMISS answers are completed and it is submitted',
  student: 'a possible duplicate waits under Possible duplicates for you to Link or Create; a record Skyline cannot save is not imported',
  course: 'the course is created from aXcelerate with the class (its master calendars, intake and batches still to be set up)',
  units: 'the Qualification is made but its unit results are not written until the missing units are in the course (they wait under Units outside the course)',
  calendar: 'the student is imported; if their class cannot be placed without the master calendar, the Qualification waits as a draft application with the course (import them again once it exists)',
  class: 'the class is not imported, so the Qualification is not made (the student gets a draft application with the course)',
  batch: 'the student is imported; if no batch has a seat, the Qualification waits as a draft application with the course (import them again once a batch has a seat)',
};

const held = (r: StudentResult) => r.action === 'held' || r.action === 'blocked';
const name = (r: StudentResult) => r.name ?? `aXcelerate ${r.contactId}`;
// AXCELERATE-PICK-FIVE (owner, 2026-12-05: "show me the students who are good to go and the ones that need a fix, so I can import 5 at a
// time, not all"): the admin picks up to this many students from the last check and imports only those.
// rule-policy: technical axcelerate-pick-five 2026-12-05 owner (AXCELERATE-PICK-FIVE): at most 5 students per pick-and-import; fixed, no configurable value.
const PICK_MAX = 5;
// rule-policy: technical axcelerate-pick-five 2026-12-05 owner (AXCELERATE-PICK-FIVE): an aXcelerate enrolment is not active when it is completed, withdrawn, cancelled, discontinued, deferred or suspended (the import's own reading); no configurable value.
const NOT_ACTIVE = /(withdraw|cancel|discontinu|complete|defer|suspend)/i;
/** true: at least one aXcelerate course enrolment is active; false: none is; null: the check did not read the status (check again). */
const isActive = (r: StudentResult) => (r.courses?.length ? r.courses.some((c) => !NOT_ACTIVE.test(c.status)) : null);
type Show = 'active' | 'inactive' | 'all';

function StudentRow({ r, on, full, disabled, onToggle }: { r: StudentResult; on: boolean; full: boolean; disabled: boolean; onToggle: () => void }) {
  const problems = r.check?.problems ?? [];
  const own = problems.filter((p) => !SHARED.has(p.area));
  const common = problems.filter((p) => SHARED.has(p.area));
  return <li className={`rounded border p-2 ${held(r) ? 'border-red-200' : 'border-green-200'}`} data-testid="axcelerate-pick-row">
    <label className="flex min-h-[44px] cursor-pointer items-start gap-2">
      <input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={on} disabled={disabled || (!on && full)} onChange={onToggle} aria-label={`Tick ${name(r)}`} />
      <span className="min-w-0 flex-1">
        <span className="font-semibold">{name(r)}</span>{' '}
        <span className="text-foreground-600">(aXcelerate {r.contactId}{r.check?.side ? `, ${r.check.side}` : ''})</span>
        <span className="mt-1 flex flex-wrap gap-1">
          {/* // rule-policy: technical axcelerate-pick-five 2026-12-05 owner (AXCELERATE-PICK-FIVE): show each student's aXcelerate enrolment status (active / not active); wording only, no configurable value. */}
          {(r.courses ?? []).map((c) => <Badge key={`${c.name}${c.status}`} tone={NOT_ACTIVE.test(c.status) ? 'muted' : 'success'}>{c.name}: {c.status}</Badge>)}
          {!r.courses?.length ? <Badge tone="muted">Status not read: check again</Badge> : null}
        </span>
      </span>
    </label>
    {held(r) ? <details className="mt-1 pl-7">
      <summary className="cursor-pointer font-medium text-red-800">{problems.length || 1} thing{problems.length === 1 ? '' : 's'} to fix</summary>
      <div className="mt-1 space-y-2">
        {own.map((p) => <div key={p.problem}><p className="text-xs font-semibold uppercase tracking-wide text-red-800">{AREA[p.area] ?? p.area}</p><Fix p={p} /></div>)}
        {common.map((p) => <div key={p.problem}><p className="text-xs font-semibold uppercase tracking-wide text-amber-800">{AREA[p.area] ?? p.area} (shared, see Course and class problems)</p><Fix p={p} /></div>)}
        {r.message && !problems.length ? <p className="text-red-700">{r.message}</p> : null}
      </div>
    </details> : null}
  </li>;
}

function Fix({ p }: { p: PrecheckProblem }) {
  return <div className="space-y-1">
    <p className="font-medium text-foreground-900">{p.problem}</p>
    <p className="text-foreground-700"><span className="font-semibold">Fix: </span>{p.fix}</p>
    {p.action?.path ? <Link className="inline-flex items-center gap-1 font-medium text-primary-700 hover:underline" to={p.action.path}>
      <i className="ri-arrow-right-up-line" aria-hidden="true" />{p.action.label}</Link> : null}
  </div>;
}

export default function AxcelerateStudentCheck({ runs, disabled, onDone }: { runs?: ImportRun[]; disabled?: boolean; onDone?: () => void }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [mine, setMine] = useState<ImportRun | null>(null);
  const [anyway, setAnyway] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<string[]>([]);
  const [size, setSize] = useState(5);
  const [show, setShow] = useState<Show | null>(null);
  const finish = useFinishCourses();
  // The latest check (or check and import): this screen's own, else the last finished one in the import history.
  // rule-policy: technical axcelerate-precheck 2026-12-05 owner (AXCELERATE-PRECHECK): check-and-import outcomes (ready / held / imported anyway); wording only, no configurable value.
  const run = mine ?? runs?.find((r) => (r.cursor?.check || r.cursor?.checkImport) && r.status === 'done') ?? null;
  const imports = !!run?.cursor?.checkImport;
  const results = useMemo(() => (run?.cursor?.results ?? []) as StudentResult[], [run]);
  // rule-policy: technical axcelerate-precheck 2026-12-05 owner (AXCELERATE-PRECHECK): check-and-import outcomes (ready / held / imported anyway); wording only, no configurable value.
  const imported = results.filter((r) => r.check?.status === 'ready' && imports);
  const ready = results.filter((r) => r.action === 'ready' && !anyway[r.contactId]);
  const blocked = results.filter((r) => held(r) && !anyway[r.contactId]);
  const skipped = results.filter((r) => r.action === 'skipped');
  const shared = useMemo(() => {
    const m = new Map<string, { p: PrecheckProblem; students: string[] }>();
    for (const r of blocked) for (const p of r.check?.problems ?? []) {
      if (!SHARED.has(p.area)) continue;
      const k = `${p.area}|${p.problem}`;
      const g = m.get(k) ?? { p, students: [] };
      if (!g.students.includes(name(r))) g.students.push(name(r));
      m.set(k, g);
    }
    return [...m.values()].sort((a, b) => b.students.length - a.students.length);
  }, [blocked]);

  const start = async (importToo: boolean) => {
    setError(''); setAnyway({}); setPicked([]); setBusy(importToo ? 'Checking and importing students…' : 'Checking students…');
    try {
      // rule-policy: technical axcelerate-precheck 2026-12-05 owner (AXCELERATE-PRECHECK): every enrolled student is checked one at a time; only Ready ones are imported; no configurable value.
      const r = await runAxcelerateImport({ entities: ['students'], mode: 'page', ...(importToo ? { checkImport: true } : { check: true }), students: { scope: 'all', changedOnly: false } },
        (r) => setBusy(r.status === 'running' ? `${importToo ? 'Checking and importing' : 'Checking'} students… ${r.cursor?.contactIndex ?? 0} of ${r.cursor?.contacts?.length ?? '?'} (${ENTITY_LABEL[r.cursor?.stage ?? ''] ?? r.cursor?.stage ?? 'starting'})` : ''));
      setMine(r);
      if (importToo) await finish.after(r);
    } catch (e) { setError(e instanceof Error ? e.message : 'The check stopped.'); }
    setBusy(''); onDone?.();
  };
  const importList = async (list: StudentResult[], label: string) => {
    if (!list.length) return;
    setError(''); setBusy(`${label}…`);
    try {
      const r = await runAxcelerateImport(list.length === 1 ? { entities: ['students'], mode: 'page', students: { scope: 'one', contactId: list[0].contactId } }
        : { entities: ['students'], mode: 'page', students: { scope: 'list', contactIds: list.map((x) => x.contactId) } },
        // rule-policy: technical axcelerate-precheck 2026-12-05 owner (AXCELERATE-PRECHECK): check-and-import outcomes (ready / held / imported anyway); wording only, no configurable value.
        (x) => setBusy(x.status === 'running' ? `${label}… ${x.cursor?.contactIndex ?? 0} of ${list.length}` : ''));
      const out = new Map((r.cursor?.results ?? []).map((x) => [x.contactId, x]));
      setAnyway((a) => ({ ...a, ...Object.fromEntries(list.map((x) => {
        const o = out.get(x.contactId);
        return [x.contactId, o ? `${STUDENT_OUTCOME[o.action] ?? o.action}${o.message ? `: ${o.message}` : ''}` : 'Imported'];
      })) }));
      await finish.after(r);
    } catch (e) { setError(e instanceof Error ? e.message : 'The import stopped.'); }
    setBusy(''); onDone?.();
  };
  // Held-back students are imported only after the admin confirms what happens to each kind of problem.
  const confirmAnyway = (list: StudentResult[]) => {
    if (!list.length) return true;
    const kinds = [...new Set(list.flatMap((r) => (r.check?.problems ?? []).map((p) => p.area)))];
    const what = kinds.map((k) => `• ${AREA[k] ?? k}: ${ANYWAY[k] ?? 'the problem stays until it is fixed'}.`).join('\n');
    // rule-policy: technical axcelerate-precheck 2026-12-05 owner (AXCELERATE-PRECHECK): importing a held-back student needs the admin's confirmation with what will happen; no configurable value.
    return window.confirm(`Import ${list.length === 1 ? name(list[0]) : `${list.length} students`} with problems still to fix?\n\nWhat happens:\n${what}\n\nNothing already in Skyline is overwritten.`);
  };
  const importPicked = () => {
    const list = results.filter((r) => picked.includes(r.contactId));
    if (!list.length || !confirmAnyway(list.filter(held))) return;
    setPicked([]);
    void importList(list, list.length === 1 ? `Importing ${name(list[0])}` : `Importing ${list.length} ticked students`);
  };
  // Active / not active (aXcelerate enrolment status); until a check has read the statuses, every student is shown.
  const known = results.some((r) => isActive(r) !== null);
  const view: Show = show ?? (known ? 'active' : 'all');
  const fits = (r: StudentResult) => view === 'all' || isActive(r) === (view === 'active');
  const good = ready.filter(fits);
  const fix = blocked.filter(fits);
  const count = (v: Show) => [...ready, ...blocked].filter((r) => v === 'all' || isActive(r) === (v === 'active')).length;
  const full = picked.length >= size;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < size ? [...p, id] : p));
  const tickNext = () => setPicked((p) => [...p, ...good.map((r) => r.contactId).filter((id) => !p.includes(id))].slice(0, size));

  return <div className="space-y-3 rounded border border-background-200 p-3" data-testid="axcelerate-student-check">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <p className="font-medium">Students: check and import</p>
        {/* // rule-policy: technical axcelerate-precheck 2026-12-05 owner (AXCELERATE-PRECHECK): check-and-import outcomes (ready / held / imported anyway); wording only, no configurable value. */}
        <p className="text-foreground-600">Goes through every enrolled student in aXcelerate one at a time and checks everything their import needs: the course and its units, the CoE / VoE master calendar with its weekly timetable, the class (times, campus), a Regular / PreReq batch, the student&rsquo;s AVETMISS details and possible duplicates. A student with no problem is imported straight away; a student with a problem is held back and listed below with the fix, and you can still import them anyway.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" icon="ri-shield-check-line" disabled={!!busy || disabled} onClick={() => void start(true)} data-testid="axcelerate-check-import-run">Check and import students</Button>
        <Button size="sm" variant="outline" icon="ri-search-eye-line" disabled={!!busy || disabled} onClick={() => void start(false)} data-testid="axcelerate-check-run">Check only</Button>
      </div>
    </div>
    {busy && <p className="text-foreground-600" role="status">{busy}</p>}
    {error && <p className="text-red-700" role="alert">{error}</p>}
    <CourseOutcomes busy={finish.busy} outcomes={finish.outcomes} />
    {run ? <>
      <div className="flex flex-wrap items-center gap-2" data-testid="axcelerate-check-summary">
        <span className="text-foreground-600">{imports ? 'Checked and imported' : 'Checked'} {new Date(run.started_at).toLocaleString()}:</span>
        {imports ? <Badge tone="success">{imported.length} imported</Badge> : <Badge tone="success">{ready.length} ready</Badge>}
        <Badge tone={blocked.length ? 'warn' : 'muted'}>{blocked.length} held back</Badge>
        {Object.keys(anyway).length ? <Badge tone="primary">{Object.keys(anyway).length} imported anyway</Badge> : null}
        {skipped.length ? <Badge tone="muted">{skipped.length} on the Skipped list</Badge> : null}
      </div>

      {shared.length ? <div className="space-y-2" data-testid="axcelerate-check-shared">
        <p className="font-medium">Course and class problems (fix once: every student listed is held back by it)</p>
        <ul className="space-y-2">{shared.map((g) => <li key={`${g.p.area}|${g.p.problem}`} className="rounded border border-amber-300 bg-amber-50 p-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">{AREA[g.p.area] ?? g.p.area} · holds back {g.students.length} student{g.students.length === 1 ? '' : 's'}</p>
          <Fix p={g.p} />
          <p className="mt-1 text-xs text-foreground-600">{g.students.join(', ')}</p>
        </li>)}</ul>
      </div> : null}

      {ready.length || blocked.length ? <div className="space-y-2 rounded border border-primary-200 p-2" data-testid="axcelerate-check-picker">
        <p className="font-medium">Choose students to import</p>
        {/* // rule-policy: technical axcelerate-pick-five 2026-12-05 owner (AXCELERATE-PICK-FIVE): at most 5 or 10 students per pick-and-import, the admin's choice; wording only, no configurable value. */}
        <p className="text-foreground-600">Tick up to {size} students and press Import. Good to go students are imported straight away; a student that needs a fix is imported with the problem still open, after you confirm what will happen.</p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-foreground-700">At a time
            <select className="rounded border border-background-300 bg-background-50 px-2 py-1" value={size} data-testid="axcelerate-pick-size"
              onChange={(e) => { const n = Number(e.target.value); setSize(n); setPicked((p) => p.slice(0, n)); }}>
              {[5, 10].map((n) => <option key={n} value={n}>{n} students</option>)}
            </select>
          </label>
          {(['active', 'inactive', 'all'] as Show[]).map((v) => <Button key={v} size="sm" variant={view === v ? 'primary' : 'outline'} onClick={() => setShow(v)} data-testid={`axcelerate-pick-show-${v}`}>
            {v === 'active' ? 'Active' : v === 'inactive' ? 'Not active' : 'All'} ({count(v)})</Button>)}
        </div>
        {!known ? <p className="text-foreground-600">Press Check only again to see who is active in aXcelerate.</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={picked.length ? 'primary' : 'muted'}>{picked.length} of {size} ticked</Badge>
          <Button size="sm" icon="ri-download-2-line" disabled={!picked.length || !!busy || disabled} onClick={importPicked} data-testid="axcelerate-pick-import">Import {picked.length || ''} ticked</Button>
          {good.length ? <Button size="sm" variant="outline" disabled={full || !!busy || disabled} onClick={tickNext} data-testid="axcelerate-pick-next">Tick next {size} good to go</Button> : null}
          {picked.length ? <Button size="sm" variant="ghost" onClick={() => setPicked([])}>Clear</Button> : null}
        </div>
        <details open>
          <summary className="cursor-pointer font-medium text-green-800">Good to go ({good.length})</summary>
          {good.length ? <ul className="mt-1 space-y-1">{good.map((r) => <StudentRow key={r.contactId} r={r} on={picked.includes(r.contactId)} full={full} disabled={!!busy || !!disabled} onToggle={() => toggle(r.contactId)} />)}</ul>
            : <p className="mt-1 text-foreground-600">No {view === 'all' ? '' : view === 'active' ? 'active ' : 'not active '}student is ready to import.</p>}
        </details>
        <details open={!good.length}>
          <summary className="cursor-pointer font-medium text-red-800">Needs a fix ({fix.length})</summary>
          {fix.length ? <ul className="mt-1 space-y-1">{fix.map((r) => <StudentRow key={r.contactId} r={r} on={picked.includes(r.contactId)} full={full} disabled={!!busy || !!disabled} onToggle={() => toggle(r.contactId)} />)}</ul>
            : <p className="mt-1 text-foreground-600">Nothing to fix here.</p>}
        </details>
      </div> : null}

      {Object.keys(anyway).length ? <details open>
        <summary className="cursor-pointer text-foreground-700">Imported anyway ({Object.keys(anyway).length})</summary>
        <ul className="mt-1 list-disc pl-5 text-foreground-700">{results.filter((r) => anyway[r.contactId]).map((r) => <li key={r.contactId}>{name(r)}: {anyway[r.contactId]}</li>)}</ul>
      </details> : null}
      {imports && imported.length ? <details>
        <summary className="cursor-pointer text-foreground-700">Imported ({imported.length})</summary>
        <ul className="mt-1 list-disc pl-5 text-foreground-700">{imported.map((r) => <li key={r.contactId}>{name(r)}: {STUDENT_OUTCOME[r.action] ?? r.action}{r.message ? ` (${r.message})` : ''}</li>)}</ul>
      </details> : null}
      {results.some((r) => r.check?.warnings?.length) ? <details>
        <summary className="cursor-pointer text-foreground-700">Notes (not blocking)</summary>
        <ul className="mt-1 list-disc pl-5 text-foreground-600">{results.flatMap((r) => (r.check?.warnings ?? []).map((w) => <li key={`${r.contactId}${w}`}>{name(r)}: {w}</li>))}</ul>
      </details> : null}
    </> : !busy ? <p className="text-foreground-600">Nothing checked yet.</p> : null}
  </div>;
}
