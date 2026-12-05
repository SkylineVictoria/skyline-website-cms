import { Link } from 'react-router-dom';
import type { Outcome } from '@/lib/axcelerateCourseSetup';

/**
 * AXCELERATE-COURSE-SIDES: after any student import, the courses' started sides are finished (weekly and PreReq calendars, batch week,
 * batches) and the students whose Qualification waited are imported again. `after(run)` does it; `CourseOutcomes` shows what happened,
 * each problem with how to fix it and where (useFinishCourses in '@/lib/axcelerateCourseSetup').
 */
export function CourseOutcomes({ busy, outcomes }: { busy: string; outcomes: Outcome[] }) {
  if (!busy && !outcomes.length) return null;
  return <div className="space-y-1 rounded border border-background-200 p-3 text-sm" data-testid="axcelerate-course-results">
    <p className="font-medium">Course calendars and batches</p>
    {/* // rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): the student import finishes the courses of the sides its students need; wording and flow only, no configurable value. */}
    {busy && <p role="status" className="text-primary-800">{busy}</p>}
    <ul className="list-disc space-y-0.5 pl-5">{outcomes.map((o) => <li key={o.text} className={o.stopped ? 'text-red-700' : ''}>{o.text}
      {o.problems.length > 0 && <ul className="mt-1 space-y-1">{o.problems.map((p) => <li key={p.what} className="list-none rounded border border-red-200 bg-red-50 p-2 text-red-800">
        <p className="font-medium">{p.what}</p><p className="text-foreground-700">How to fix: {p.fix}</p>
        {p.link && <Link className="font-medium text-primary-700 underline" to={p.link.to}>{p.link.label}</Link>}</li>)}</ul>}</li>)}</ul>
  </div>;
}
