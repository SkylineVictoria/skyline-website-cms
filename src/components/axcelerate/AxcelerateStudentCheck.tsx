import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button } from '@/pages/admin/components/ui';
import { ENTITY_LABEL, runAxcelerateImport, type ImportRun, type PrecheckProblem, type StudentResult } from '@/lib/axcelerateImport';

/**
 * AXCELERATE-PRECHECK (owner, 2026-12-05: "when we import a student check the prerequisites first, course and units, master, weekly and
 * all, so nothing is missed"; "when you give a fix link explain what fix you are going to apply"). "Check before import" reads every
 * enrolled aXcelerate student as the import does and checks them without writing anything. Problems shared by several students (a
 * course's missing master calendar, batch or units, a class that cannot be imported) are listed once with the students they hold back;
 * a student's own problems (AVETMISS details, a possible duplicate) under the student. Each problem says what is wrong, the fix that
 * will be applied and where; "Import ready students" imports only the students the check found Ready.
 */
// rule-policy: technical axcelerate-precheck 2026-12-05 owner (AXCELERATE-PRECHECK): these problem kinds belong to a course or class and are listed once for every student they hold back; wording and grouping only, no configurable value.
const SHARED = new Set(['course', 'units', 'calendar', 'class', 'batch']);
const AREA: Record<string, string> = { course: 'Course', units: 'Units', calendar: 'Master calendar', class: 'Class', batch: 'Batch', avetmiss: 'AVETMISS', student: 'Student' };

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
  const [imported, setImported] = useState('');
  // The latest check: this screen's own, else the last finished check in the import history.
  const run = mine ?? runs?.find((r) => r.cursor?.check && r.status === 'done') ?? null;
  const results = useMemo(() => (run?.cursor?.results ?? []) as StudentResult[], [run]);
  const ready = results.filter((r) => r.action === 'ready');
  const blocked = results.filter((r) => r.action === 'blocked');
  const skipped = results.filter((r) => r.action === 'skipped');
  const shared = useMemo(() => {
    const m = new Map<string, { p: PrecheckProblem; students: string[] }>();
    for (const r of blocked) for (const p of r.check?.problems ?? []) {
      if (!SHARED.has(p.area)) continue;
      const k = `${p.area}|${p.problem}`;
      const g = m.get(k) ?? { p, students: [] };
      if (!g.students.includes(r.name ?? r.contactId)) g.students.push(r.name ?? r.contactId);
      m.set(k, g);
    }
    return [...m.values()].sort((a, b) => b.students.length - a.students.length);
  }, [blocked]);

  const check = async () => {
    setError(''); setImported(''); setBusy('Checking students in aXcelerate…');
    try {
      // rule-policy: technical axcelerate-precheck 2026-12-05 owner (AXCELERATE-PRECHECK): the check reads every enrolled student and writes nothing; no configurable value.
      setMine(await runAxcelerateImport({ entities: ['students'], mode: 'page', check: true, students: { scope: 'all', changedOnly: false } },
        (r) => setBusy(r.status === 'running' ? `Checking students… ${r.cursor?.contactIndex ?? 0} of ${r.cursor?.contacts?.length ?? '?'} (${ENTITY_LABEL[r.cursor?.stage ?? ''] ?? r.cursor?.stage ?? 'starting'})` : '')));
    } catch (e) { setError(e instanceof Error ? e.message : 'The check stopped.'); }
    setBusy(''); onDone?.();
  };
  const importReady = async () => {
    if (!ready.length) return;
    setError(''); setBusy(`Importing ${ready.length} ready student${ready.length === 1 ? '' : 's'}…`);
    try {
      const r = await runAxcelerateImport({ entities: ['students'], mode: 'page', students: { scope: 'list', contactIds: ready.map((x) => x.contactId) } },
        (x) => setBusy(x.status === 'running' ? `Importing ready students… ${x.cursor?.contactIndex ?? 0} of ${ready.length}` : ''));
      setImported(`Import finished: ${(r.cursor?.results ?? []).length ? `${(r.cursor?.results ?? []).length} student(s) need a look (see the import below)` : 'every ready student was imported'}. Check again to see what is left.`);
    } catch (e) { setError(e instanceof Error ? e.message : 'The import stopped.'); }
    setBusy(''); onDone?.();
  };

  return <div className="space-y-3 rounded border border-background-200 p-3" data-testid="axcelerate-student-check">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <p className="font-medium">Check before import (students)</p>
        <p className="text-foreground-600">Reads every enrolled student in aXcelerate and checks everything their import needs: the course and its units, the CoE / VoE master calendar with its weekly timetable, the class (times, campus), a Regular / PreReq batch, the student&rsquo;s AVETMISS details and possible duplicates. Nothing is written. Each problem says what is wrong and the fix that will be applied.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" icon="ri-shield-check-line" disabled={!!busy || disabled} onClick={() => void check()} data-testid="axcelerate-check-run">{run ? 'Check again' : 'Check students'}</Button>
        {ready.length ? <Button size="sm" icon="ri-download-2-line" disabled={!!busy || disabled} onClick={() => void importReady()} data-testid="axcelerate-check-import">Import {ready.length} ready student{ready.length === 1 ? '' : 's'}</Button> : null}
      </div>
    </div>
    {busy && <p className="text-foreground-600" role="status">{busy}</p>}
    {error && <p className="text-red-700" role="alert">{error}</p>}
    {imported && <p className="text-green-800" role="status">{imported}</p>}
    {run ? <>
      <div className="flex flex-wrap items-center gap-2" data-testid="axcelerate-check-summary">
        <span className="text-foreground-600">Checked {new Date(run.started_at).toLocaleString()}:</span>
        <Badge tone="success">{ready.length} ready</Badge>
        <Badge tone={blocked.length ? 'warn' : 'muted'}>{blocked.length} to fix first</Badge>
        {skipped.length ? <Badge tone="muted">{skipped.length} on the Skipped list</Badge> : null}
      </div>
      {shared.length ? <div className="space-y-2" data-testid="axcelerate-check-shared">
        <p className="font-medium">Course and class problems (fix once, for every student listed)</p>
        <ul className="space-y-2">{shared.map((g) => <li key={`${g.p.area}|${g.p.problem}`} className="rounded border border-amber-300 bg-amber-50 p-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">{AREA[g.p.area] ?? g.p.area} · holds back {g.students.length} student{g.students.length === 1 ? '' : 's'}</p>
          <Fix p={g.p} />
          <p className="mt-1 text-xs text-foreground-600">{g.students.join(', ')}</p>
        </li>)}</ul>
      </div> : null}
      {blocked.some((r) => (r.check?.problems ?? []).some((p) => !SHARED.has(p.area))) ? <div className="space-y-2" data-testid="axcelerate-check-students">
        <p className="font-medium">Student problems</p>
        <ul className="space-y-2">{blocked.filter((r) => (r.check?.problems ?? []).some((p) => !SHARED.has(p.area))).map((r) => <li key={r.contactId} className="rounded border border-red-200 p-2">
          <p className="font-semibold">{r.name ?? r.contactId} <span className="font-normal text-foreground-600">(aXcelerate {r.contactId}{r.check?.side ? `, ${r.check.side}` : ''})</span></p>
          <div className="mt-1 space-y-2">{(r.check?.problems ?? []).filter((p) => !SHARED.has(p.area)).map((p) => <div key={p.problem}>
            <p className="text-xs font-semibold uppercase tracking-wide text-red-800">{AREA[p.area] ?? p.area}</p><Fix p={p} /></div>)}</div>
        </li>)}</ul>
      </div> : null}
      {results.some((r) => r.check?.warnings?.length) ? <details>
        <summary className="cursor-pointer text-foreground-700">Notes (not blocking)</summary>
        <ul className="mt-1 list-disc pl-5 text-foreground-600">{results.flatMap((r) => (r.check?.warnings ?? []).map((w) => <li key={`${r.contactId}${w}`}>{r.name ?? r.contactId}: {w}</li>))}</ul>
      </details> : null}
      {ready.length ? <details>
        <summary className="cursor-pointer text-foreground-700">Ready to import ({ready.length})</summary>
        <p className="mt-1 text-foreground-600">{ready.map((r) => r.name ?? r.contactId).join(', ')}</p>
      </details> : null}
    </> : !busy ? <p className="text-foreground-600">No check yet.</p> : null}
  </div>;
}
