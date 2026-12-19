import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Drawer from '@/components/ui/Drawer';
import { CourseOutcomes } from '@/components/axcelerate/AxcelerateCourseOutcomes';
import { ghostBtn, primaryBtn } from '@/pages/admin/lms/resources/kit';
import { useFinishCourses } from '@/lib/axcelerateCourseSetup';
import { CHECK_STEPS, FIX_STEP, problemsByStep, stepsOf, type CheckStep } from '@/lib/axcelerateCheckSteps';
import { runAxcelerateImport, STUDENT_OUTCOME, type ImportRun, type PrecheckProblem, type RosterEntry, type StudentResult, useImportLock } from '@/lib/axcelerateImport';

/**
 * AXCELERATE-STUDENT-WIZARD (owner 2026-12-10: "inside student import create wizard to check one step at time and either import or fix so
 * it get imported easily"; "for one student and 5 both it will works"). One to five students go through the nine checks one step at a
 * time (the check before import writes nothing), then Review and import. A step shows only its own problems with their fix; a fix opens the
 * Import centre step that does it, and the students are checked again when it is closed. Next moves the green students on; the others are
 * left for later. Nobody is imported until all nine checks are green.
 */
// rule-policy: technical axcelerate-student-wizard 2026-12-10 owner (AXCELERATE-STUDENT-WIZARD): at most 5 students, steps in the import's order, import only when every check is green; no configurable value.
type Result = StudentResult & { at?: string };
const IMPORT_AT = CHECK_STEPS.length;
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '?';
const pill = 'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs';
const amberBtn = 'inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-600 disabled:opacity-50';
const sideName = (s?: string) => (s ? (s.toLowerCase() === 'coe' ? 'CoE' : s.toLowerCase() === 'voe' ? 'VoE' : s) : '');
const checked = (r?: Result) => !!r?.check || r?.action === 'ready' || r?.action === 'blocked';

/** A student's problems by step; a check that stopped without naming a problem counts against Student details. */
function stepProblems(r?: Result): Record<CheckStep, PrecheckProblem[]> {
  const by = problemsByStep(r);
  if (r && r.action !== 'ready' && !CHECK_STEPS.some((s) => by[s.id].length))
    by.student.push({ area: 'student', problem: r.message ?? STUDENT_OUTCOME[r.action] ?? 'The check did not pass.', fix: 'Check again; if it stays, open the student in aXcelerate.' });
  return by;
}

function FixLink({ p, onFix }: { p: PrecheckProblem; onFix?: (step: string) => void }) {
  const cls = 'inline-flex shrink-0 items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100';
  const step = FIX_STEP[stepsOf(p)[0]];
  const target = step === 'rooms' && /trainer/i.test(p.problem) ? 'trainers' : step;
  if (target && onFix) return <button type="button" className={cls} onClick={() => onFix(target)}>{p.action?.label ?? 'Fix it'}<i className="ri-arrow-right-line" aria-hidden="true" /></button>;
  return p.action?.path ? <Link className={cls} to={p.action.path}>{p.action.label}<i className="ri-arrow-right-line" aria-hidden="true" /></Link> : null;
}

export default function AxcelerateStudentWizard({ students, initial, onClose, onDone, onFix, fixOpen, onReport }: {
  students: RosterEntry[]; initial: Record<string, Result>; onClose: () => void; onDone?: () => void;
  /** Opens the Import centre step that fixes a problem, over this drawer. */ onFix?: (step: string) => void; /** That step's drawer is open. */ fixOpen?: boolean;
  onReport?: (run: ImportRun) => void;
}) {
  const [results, setResults] = useState<Record<string, Result>>(initial);
  const [at, setAt] = useState<number | null>(null);
  const [left, setLeft] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[]>(students.map((s) => s.id));
  const [busy, setBusy] = useState('');
  const importLock = useImportLock();
  const [error, setError] = useState('');
  const awaiting = useRef(false);
  const finish = useFinishCourses();
  const one = students.length === 1;
  const s0Checked = checked(results[students[0]?.id ?? '']);

  const active = useMemo(() => students.filter((s) => !left.includes(s.id)), [students, left]);
  const by = useMemo(() => Object.fromEntries(students.map((s) => [s.id, stepProblems(results[s.id])])) as Record<string, Record<CheckStep, PrecheckProblem[]>>, [students, results]);
  const firstProblem = useCallback((ids: string[], res: Record<string, Result>) => {
    const i = CHECK_STEPS.findIndex((s) => ids.some((id) => stepProblems(res[id])[s.id].length));
    return i < 0 ? IMPORT_AT : i;
  }, []);

  const check = useCallback(async (ids: string[]) => {
    if (!ids.length) return;
    setError(''); setBusy(`Checking ${ids.length === 1 ? 'the student' : `${ids.length} students`}…`);
    try {
      const run = await runAxcelerateImport({ entities: ['students'], mode: 'page', check: true, students: { scope: 'list', contactIds: ids } },
        (x) => setBusy(`Checking… ${x.cursor?.contactIndex ?? 0} of ${ids.length}`));
      const got = Object.fromEntries(((run.cursor?.results ?? []) as Result[]).map((r) => [r.contactId, r]));
      setResults((prev) => {
        const next = { ...prev, ...got };
        setAt((cur) => Math.min(cur ?? IMPORT_AT, firstProblem(ids, next)));
        return next;
      });
      onDone?.();
    } catch (e) { setError(e instanceof Error ? e.message : 'The check stopped.'); }
    setBusy('');
  }, [firstProblem, onDone]);

  // Open: check the students not checked yet; start at the first step that is not green.
  useEffect(() => {
    const todo = students.filter((s) => !checked(initial[s.id])).map((s) => s.id);
    if (todo.length) void check(students.map((s) => s.id));
    else setAt(firstProblem(students.map((s) => s.id), initial));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A fix drawer was closed: check again.
  useEffect(() => {
    if (fixOpen) return;
    if (awaiting.current) { awaiting.current = false; void check(active.map((s) => s.id)); }
  }, [fixOpen, active, check]);
  const fix = onFix ? (step: string) => { awaiting.current = true; onFix(step); } : undefined;

  const step = at === null ? null : at < IMPORT_AT ? CHECK_STEPS[at] : null;
  const green = (id: string, i: number) => !by[id][CHECK_STEPS[i].id].length;
  const here = step ? active.map((s) => ({ s, problems: by[s.id][step.id] })) : [];
  const ok = here.filter((x) => !x.problems.length);
  const bad = here.filter((x) => x.problems.length);
  const greenCount = s0Checked ? CHECK_STEPS.filter((x) => !by[students[0].id][x.id].length).length : 0;
  const ready = at === IMPORT_AT ? active : [];

  const next = () => {
    if (at === null || at >= IMPORT_AT) return;
    if (bad.length) setLeft((l) => [...l, ...bad.map((x) => x.s.id)]);
    const ids = ok.map((x) => x.s.id);
    let n = at + 1;
    while (n < IMPORT_AT && ids.every((id) => green(id, n))) n++;
    setAt(n);
    setPicked(ids);
  };
  const importNow = async () => {
    const ids = picked.filter((id) => ready.some((s) => s.id === id));
    if (!ids.length) return;
    setError(''); setBusy(`Importing ${ids.length === 1 ? 'the student' : `${ids.length} students`}…`);
    try {
      const run = await runAxcelerateImport({ entities: ['students'], mode: 'page', students: { scope: 'list', contactIds: ids } },
        (x) => setBusy(`Importing… ${x.cursor?.contactIndex ?? 0} of ${ids.length}`));
      await finish.after(run);
      onDone?.();
      setBusy('');
      onReport?.(run);
      onClose();
    } catch (e) { setError(e instanceof Error ? e.message : 'The import stopped.'); setBusy(''); }
  };

  const s0 = students[0];
  const title = one ? `Import ${s0?.name || `aXcelerate ${s0?.id}`} · step by step` : `Import ${students.length} students · step by step`;
  const rail = <ol className="space-y-1">{[...CHECK_STEPS, { id: 'import', title: 'Review and import', icon: 'ri-download-cloud-2-line', what: '' }].map((x, i) => {
    const now = at === i, done = at !== null && i < at, lock = at === null || i > at;
    const fixN = i < IMPORT_AT ? active.filter((s) => !green(s.id, i)).length : 0;
    const count = one || at === null ? '' : i < IMPORT_AT ? (lock ? 'waits' : `${active.length - fixN} green${fixN ? ` · ${fixN} to fix` : ''}`) : now ? `${active.length} ready` : '';
    const dot = done ? 'bg-emerald-500 text-white' : now ? (fixN ? 'bg-amber-400 text-white ring-4 ring-amber-100' : 'bg-primary-600 text-white ring-4 ring-primary-100') : 'bg-background-200 text-foreground-400';
    return <li key={x.id} className={`flex items-center gap-3 rounded-xl px-2.5 py-2 ${now ? 'bg-primary-50 ring-1 ring-primary-200' : ''}`} data-testid={`wizard-step-${x.id}`}>
      <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${dot}`}>{done ? <i className="ri-check-line" aria-hidden="true" /> : lock && !now ? <i className="ri-lock-line" aria-hidden="true" /> : i + 1}</span>
      <span className="min-w-0 flex-1"><span className={`block text-sm ${now ? 'font-bold text-foreground-950' : lock ? 'text-foreground-400' : 'font-medium text-foreground-800'}`}>{x.title}</span>
        {count ? <span className={`block text-[11px] ${count.includes('fix') ? 'text-amber-700' : count === 'waits' ? 'text-foreground-400' : 'text-emerald-700'}`}>{count}</span> : null}</span>
      <i className={`${x.icon} text-foreground-300`} aria-hidden="true" /></li>;
  })}</ol>;

  return <Drawer title={<span className="flex items-center gap-2"><span className="grid h-8 w-8 place-items-center rounded-lg bg-primary-50 text-primary-700"><i className={one ? 'ri-graduation-cap-line' : 'ri-group-line'} aria-hidden="true" /></span>{title}</span>}
    onClose={() => { if (!busy) onClose(); }} testId="axcelerate-student-wizard">
    <div className="-mx-5 -mt-1 flex flex-wrap items-center gap-2 bg-gradient-to-b from-background-50 to-white px-5 pb-4 pt-1">
      {one && s0 ? <>
        <span className="grid h-11 w-11 place-items-center rounded-full bg-violet-100 text-sm font-bold text-violet-800">{initials(s0.name)}</span>
        <span className="min-w-0 flex-1"><b className="text-foreground-950">{s0.name || `aXcelerate ${s0.id}`}</b> <span className="text-xs text-foreground-400">#{s0.id}</span>
          <span className="mt-0.5 flex flex-wrap gap-1"><span className={`${pill} bg-background-100 text-foreground-600`}>{s0.course || 'Class not named'}</span>
            {results[s0.id]?.check?.side ? <span className={`${pill} bg-primary-50 text-primary-800`}>{sideName(results[s0.id]?.check?.side)}</span> : null}
            <span className={`${pill} bg-background-100 text-foreground-600`}>aXcelerate: {s0.status}</span></span></span>
        <span className="w-56"><span className="flex justify-between text-xs font-semibold text-foreground-700"><span>{greenCount} of {IMPORT_AT} checks green</span><span>{at === null ? '' : `Step ${at + 1}`}</span></span>
          <span className="mt-1.5 block h-2 overflow-hidden rounded-full bg-background-100"><span className="block h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${(greenCount / IMPORT_AT) * 100}%` }} /></span></span>
      </> : <>
        {students.map((s) => { const out = left.includes(s.id); const st = out ? 'later' : at === null ? 'todo' : step && !green(s.id, at) ? 'fix' : 'ok';
          return <span key={s.id} className={`inline-flex items-center gap-1.5 rounded-full bg-white py-1 pl-1 pr-3 text-xs font-semibold ring-1 ring-background-200 ${out ? 'opacity-50' : ''}`}>
            <span className={`grid h-6 w-6 place-items-center rounded-full text-[10px] font-bold ${st === 'ok' ? 'bg-emerald-100 text-emerald-800' : st === 'fix' ? 'bg-amber-100 text-amber-800' : 'bg-background-100 text-foreground-500'}`}>{initials(s.name)}</span>
            {s.name || s.id}{out ? <span className="font-normal text-foreground-500">· later</span> : null}</span>; })}
        <span className="ml-auto text-xs font-semibold text-foreground-600">{active.length} in this import{left.length ? ` · ${left.length} left for later` : ''}</span>
      </>}
    </div>
    {busy ? <p role="status" className="mt-3 font-medium text-primary-800">{busy}</p> : null}
    {error ? <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    <CourseOutcomes busy={finish.busy} outcomes={finish.outcomes} />

    <div className="mt-4 grid gap-5 md:grid-cols-[16rem_1fr]">
      <div className="h-fit rounded-2xl bg-white p-2 ring-1 ring-background-200">{rail}</div>
      <div className="space-y-4">
        {at === null ? <div className="space-y-2">{[0, 1, 2].map((n) => <div key={n} className="h-16 animate-pulse rounded-2xl bg-background-100" />)}</div>
        : step ? <div className={`rounded-2xl bg-white p-5 ring-1 ${bad.length ? 'ring-amber-300' : 'ring-emerald-300'}`} data-testid="wizard-current">
          <p className={`text-[11px] font-bold uppercase tracking-wide ${bad.length ? 'text-amber-700' : 'text-emerald-700'}`}>Step {at + 1} of {IMPORT_AT + 1} · {bad.length ? (one ? 'needs a fix' : `${bad.length} to fix`) : 'green'}</p>
          <h3 className="mt-1 flex items-center gap-2 text-lg font-bold text-foreground-950"><i className={`${step.icon} ${bad.length ? 'text-amber-500' : 'text-emerald-600'}`} aria-hidden="true" />{step.title}</h3>
          <p className="mt-1 text-sm text-foreground-600">{step.what}</p>
          {bad.length > 1 && FIX_STEP[step.id] && fix ? <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl bg-amber-50/70 p-3 ring-1 ring-amber-200">
            <span className="min-w-[14rem] flex-1 text-sm text-amber-900"><b>Fix once for {bad.length} students:</b> open {step.title.toLowerCase()} and fix what is listed below, then they are checked again.</span>
            <button type="button" className={amberBtn} onClick={() => fix(FIX_STEP[step.id]!)}>Open {step.title.toLowerCase()}<i className="ri-arrow-right-line" aria-hidden="true" /></button></div> : null}
          <ul className="mt-3 space-y-2">{here.map(({ s, problems }) => <li key={s.id} className={`rounded-xl px-3 py-2.5 ring-1 ${problems.length ? 'bg-white ring-amber-300' : 'bg-emerald-50/40 ring-emerald-200'}`} data-testid="wizard-row">
            <div className="flex flex-wrap items-center gap-3">
              {!one ? <span className={`grid h-8 w-8 place-items-center rounded-full text-xs font-bold ${problems.length ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>{initials(s.name)}</span> : null}
              <span className="min-w-[12rem] flex-1">{!one ? <><b className="text-sm text-foreground-950">{s.name || s.id}</b> <span className={`${pill} bg-background-100 text-foreground-600`}>{s.course || 'Class not named'}</span></> : null}
                {!problems.length ? <span className="block text-xs text-emerald-700">{step.id === 'side' && results[s.id]?.check?.side ? `${sideName(results[s.id]?.check?.side)} (from the visa)` : 'Nothing to fix here'}</span> : null}</span>
              {!problems.length ? <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800"><i className="ri-check-line" aria-hidden="true" /> Green</span> : null}
            </div>
            {problems.length ? <div className="mt-2 space-y-2">{problems.map((p) => <div key={p.problem} className="flex flex-wrap items-start gap-3 rounded-lg bg-amber-50/70 p-3 ring-1 ring-amber-200">
              <span className="min-w-[14rem] flex-1 text-sm text-amber-900"><b>{p.problem}</b><span className="mt-0.5 block text-xs text-foreground-700"><b>Fix: </b>{p.fix}</span></span>
              <FixLink p={p} onFix={fix} /></div>)}</div> : null}
          </li>)}</ul>
        </div>
        : <div className="rounded-2xl bg-white p-5 ring-1 ring-emerald-300" data-testid="wizard-import">
          <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-700">Step {IMPORT_AT + 1} of {IMPORT_AT + 1} · {ready.length ? 'all checks green' : 'nobody left to import'}</p>
          <h3 className="mt-1 flex items-center gap-2 text-lg font-bold text-foreground-950"><i className="ri-download-cloud-2-line text-emerald-600" aria-hidden="true" />Review and import</h3>
          <ul className="mt-3 space-y-2">{students.map((s) => { const ok2 = ready.some((x) => x.id === s.id);
            return <li key={s.id} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 ring-1 ring-background-200 ${ok2 ? 'bg-white' : 'bg-background-50 opacity-70'}`}>
              <input type="checkbox" className="h-4 w-4 accent-primary-600" checked={ok2 && picked.includes(s.id)} disabled={!ok2 || !!busy} aria-label={`Import ${s.name}`}
                onChange={() => setPicked((p) => (p.includes(s.id) ? p.filter((x) => x !== s.id) : [...p, s.id]))} />
              <span className="grid h-8 w-8 place-items-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-800">{initials(s.name)}</span>
              <span className="flex-1"><b className="text-sm">{s.name || s.id}</b><span className="block text-xs text-foreground-600">{s.course || 'Class not named'}{results[s.id]?.check?.side ? ` · ${sideName(results[s.id]?.check?.side)}` : ''}</span></span>
              {ok2 ? <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">Ready</span>
                : <span className="rounded-full bg-background-100 px-2.5 py-1 text-xs font-semibold text-foreground-500"><i className="ri-lock-line" aria-hidden="true" /> Later</span>}
            </li>; })}</ul>
          <p className="mt-4 text-sm font-semibold text-foreground-900">Comes in with each student</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">{['Agent and agency', 'Qualification', 'Unit results', 'Attendance', 'Invoices and payments', 'Documents', 'Photo, notes and custom fields'].map((x) =>
            <span key={x} className={`${pill} bg-emerald-50 text-emerald-800`}><i className="ri-check-line" aria-hidden="true" />{x}</span>)}</div>
          {left.length ? <p className="mt-3 text-xs text-foreground-600">Left for later: fix them, then open the wizard again from the student list.</p> : null}
        </div>}
      </div>
    </div>

    <div className="sticky bottom-0 -mx-5 mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-background-200 bg-white/95 px-5 py-3 backdrop-blur">
      <button type="button" className={ghostBtn} disabled={!!busy || !at} onClick={() => setAt((a) => Math.max(0, (a ?? 0) - 1))}><i className="ri-arrow-left-line" aria-hidden="true" />Back</button>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={ghostBtn} disabled={!!busy || !!importLock || !active.length} onClick={() => void check(active.map((s) => s.id))} data-testid="wizard-check"><i className="ri-search-eye-line" aria-hidden="true" />Check again</button>
        {at !== null && at < IMPORT_AT
          ? <button type="button" className={`${primaryBtn} disabled:cursor-not-allowed`} disabled={!!busy || !ok.length} onClick={next} data-testid="wizard-next"
            title={!ok.length ? 'Fix this step first (or check again)' : undefined}>
            {!ok.length ? `Fix ${one ? 'this step' : 'a student'} to go on` : bad.length ? `Next with ${ok.length} green · ${bad.length} for later` : `Next: ${at + 1 < IMPORT_AT ? CHECK_STEPS[at + 1].title : 'Review and import'}`}<i className="ri-arrow-right-line" aria-hidden="true" /></button>
          // rule-policy: technical axcelerate-import-lock 2026-12-19 owner (AXCELERATE-IMPORT-LOCK): other imports wait while one runs; no configurable value.
          : at === IMPORT_AT ? <button type="button" className={`${primaryBtn} disabled:cursor-not-allowed`} disabled={!!busy || !!importLock || !picked.some((id) => ready.some((s) => s.id === id))} onClick={() => void importNow()} data-testid="wizard-import-run">
            <i className="ri-download-cloud-2-line" aria-hidden="true" />Import {picked.filter((id) => ready.some((s) => s.id === id)).length} student{picked.filter((id) => ready.some((s) => s.id === id)).length === 1 ? '' : 's'}</button> : null}
      </div>
    </div>
  </Drawer>;
}
