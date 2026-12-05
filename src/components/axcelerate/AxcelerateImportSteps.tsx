import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '@/pages/admin/components/ui';
import { supabase } from '@/pages/admin/lib/supabase';
import AxcelerateRecordImport from '@/components/axcelerate/AxcelerateRecordImport';
import AxcelerateImportButton from '@/components/axcelerate/AxcelerateImportButton';
import AxcelerateCalendarImport from '@/components/axcelerate/AxcelerateCalendarImport';
import AxcelerateStudentCheck from '@/components/axcelerate/AxcelerateStudentCheck';
import type { ImportOverview } from '@/lib/axcelerateImport';

/**
 * AXCELERATE-SETUP-STEPS (owner, 2026-12-05: "fix navigation so the user imports one item at a time, like a course, and the system guides
 * step by step what to bring"). The Import centre as numbered steps in the order the records depend on each other: connection, campuses,
 * courses (one at a time or all), each course made ready (units, CoE / VoE master calendars, Regular batches), trainers and breaks
 * (optional), then students (checked first, Ready ones imported, the others held with their fixes). The first step not done is opened and
 * marked "Next"; any step can be opened. Step 4 lists every course linked to aXcelerate with what it still misses and where to fix it.
 */
type SetupCourse = { courseId: string; code: string; name: string; axcelerateId: string; units: number; coeMaster: boolean; voeMaster: boolean; coeBatch: boolean; voeBatch: boolean };
type Step = { id: string; title: string; summary: string; done: boolean; optional?: boolean; body: ReactNode };

// rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): a course is ready for students on a side with its units, that side's master calendar and an active Regular batch; read only, no configurable value.
const sideReady = (c: SetupCourse, side: 'coe' | 'voe') => c.units > 0 && (side === 'coe' ? c.coeMaster && c.coeBatch : c.voeMaster && c.voeBatch);
const courseReady = (c: SetupCourse) => sideReady(c, 'coe') || sideReady(c, 'voe');

function Mark({ ok, label }: { ok: boolean; label: string }) {
  return <span className={`inline-flex items-center gap-1 ${ok ? 'text-green-700' : 'text-red-700'}`}>
    <i className={ok ? 'ri-checkbox-circle-fill' : 'ri-close-circle-fill'} aria-hidden="true" />{label}</span>;
}

function CourseReadiness({ courses }: { courses: SetupCourse[] | null }) {
  if (courses === null) return <p className="text-foreground-600">Loading courses…</p>;
  if (!courses.length) return <p className="text-foreground-600">No course is linked to aXcelerate yet: do step 3 first.</p>;
  return <ul className="divide-y divide-background-200 rounded border border-background-200" data-testid="axcelerate-setup-courses">
    {courses.map((c) => {
      const setup = `/admin/lms/courses?course=${encodeURIComponent(c.courseId)}&setup=1`;
      return <li key={c.courseId} className="space-y-1 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{c.code}</span><span className="text-foreground-600">{c.name}</span>
          {courseReady(c) ? <Badge tone="success">Ready for students</Badge> : <Badge tone="warn">Not ready</Badge>}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          <Mark ok={c.units > 0} label={c.units ? `${c.units} units` : 'No units'} />
          <span className="text-foreground-500">CoE:</span><Mark ok={c.coeMaster} label="master calendar" /><Mark ok={c.coeBatch} label="Regular batch" />
          <span className="text-foreground-500">VoE:</span><Mark ok={c.voeMaster} label="master calendar" /><Mark ok={c.voeBatch} label="Regular batch" />
        </div>
        {!courseReady(c) && <ul className="list-disc space-y-0.5 pl-5 text-xs text-foreground-700">
          {!c.units && <li>Units: import the course again (step 3) or add them from training.gov.au. <Link className="font-medium text-primary-700 hover:underline" to={setup}>Open course setup</Link></li>}
          {(!c.coeMaster || !c.voeMaster) && <li>Master calendar: use <span className="font-medium">Import calendars</span> below (builds only the missing one from the aXcelerate classes; nothing is overwritten).</li>}
          {(!c.coeBatch || !c.voeBatch) && <li>Batch: set up the intake with its Regular batch (room, trainer and times you choose; never made automatically). <Link className="font-medium text-primary-700 hover:underline" to={setup}>Set up batches</Link></li>}
        </ul>}
        <p className="text-xs text-foreground-500">A side (CoE or VoE) is needed only if you have students on it; the student check tells you per student.</p>
      </li>;
    })}
  </ul>;
}

export default function AxcelerateImportSteps({ data, disabled, onDone }: { data: ImportOverview | null; disabled?: boolean; onDone: () => void }) {
  const [courses, setCourses] = useState<SetupCourse[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const loadCourses = useCallback(async () => {
    const { data: rows, error: e } = await supabase.rpc('axcelerate_setup_courses');
    if (e) { setError(e.message); setCourses([]); return; }
    setError(''); setCourses((rows ?? []) as SetupCourse[]);
  }, []);
  useEffect(() => { void loadCourses(); }, [loadCourses, data]);
  const done = () => { onDone(); void loadCourses(); };

  const linked = data?.linked ?? {};
  const conn = data?.connection;
  const running = data?.runs.find((r) => r.status === 'running');
  const off = disabled || !conn?.saved;
  const readyCourses = (courses ?? []).filter(courseReady).length;

  const steps: Step[] = [
    { id: 'connect', title: 'Connect aXcelerate', done: !!conn?.saved && conn.status === 'connected',
      summary: conn?.saved ? (conn.status === 'connected' ? 'Connected' : 'Saved, not checked') : 'Not set up',
      body: <p>Add the aXcelerate subdomain and the two tokens in <Link className="font-medium text-primary-700 hover:underline" to="/admin/integrations/applications">External Integrations › aXcelerate (Accelerate CRM)</Link>, then <span className="font-medium">Check connection</span>. Skyline only reads aXcelerate.</p> },
    { id: 'campuses', title: 'Campuses', done: (linked.location ?? 0) > 0,
      summary: linked.location ? `${linked.location} imported` : 'Nothing imported yet',
      body: <div className="space-y-2"><p>Bring aXcelerate&rsquo;s delivery locations in as campuses first: classes and AVETMISS reporting need them. A location with an incomplete address is created switched off until it is completed.</p>
        <AxcelerateRecordImport kind="locations" label="Import campuses" onDone={done} /></div> },
    { id: 'courses', title: 'Courses (one at a time)', done: (linked.course ?? 0) > 0,
      summary: linked.course ? `${linked.course} imported` : 'Nothing imported yet',
      body: <div className="space-y-2"><p>Import one course at a time: search it by code or name. It comes with its units, classes and trainers; a course Skyline does not have is created as a Draft. You can also import all courses at once from the same button.</p>
        <AxcelerateRecordImport kind="courses" label="Import a course" onDone={done} /></div> },
    { id: 'ready', title: 'Get each course ready for students', done: !!courses?.length && readyCourses === courses.length,
      summary: courses === null ? '…' : courses.length ? `${readyCourses} of ${courses.length} ready` : 'No course yet',
      body: <div className="space-y-3"><p>Before students come in, each course needs its units, the master calendar of the side its students study on (CoE / VoE) and an active Regular batch. Fix what is red, course by course.</p>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <CourseReadiness courses={courses} />
        <AxcelerateCalendarImport disabled={off} onDone={done} /></div> },
    { id: 'trainers', title: 'Trainers and breaks', optional: true, done: (linked.trainer ?? 0) > 0,
      summary: linked.trainer ? `${linked.trainer} trainers` : 'Optional',
      body: <div className="space-y-2"><p>Optional: a course import already brings its classes&rsquo; trainers. Use these to bring every trainer named in aXcelerate, or aXcelerate&rsquo;s calendar events as term breaks.</p>
        <div className="flex flex-wrap gap-2">
          <AxcelerateImportButton entities={['trainers']} label="Import trainers" size="sm" onDone={done} />
          <AxcelerateImportButton entities={['breaks']} label="Import breaks" size="sm" onDone={done} />
        </div></div> },
    { id: 'students', title: 'Students', done: (linked.student ?? 0) > 0,
      summary: linked.student ? `${linked.student} imported` : 'Nothing imported yet',
      body: <div className="space-y-3"><p>Check before importing: each student is checked against steps 2 to 4. Ready students are imported; the others are held back with the problem, the fix and a link, and you can still import them anyway. Each student&rsquo;s agent and agency come with them.</p>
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
