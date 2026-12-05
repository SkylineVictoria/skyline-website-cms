import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/pages/admin/components/ui';
import { supabase } from '@/pages/admin/lib/supabase';
import { ENTITY_LABEL, runAxcelerateImport } from '@/lib/axcelerateImport';

/**
 * AXCELERATE-CALENDAR-IMPORT (owner, 2026-12-05: "a separate import for master calendars and weekly calendars, so imported students have a
 * smooth ride"; "if the calendar is there don't overwrite, if it's not there create it"; "one course or all; only courses without their
 * master"; "both always"). Lists the courses linked to aXcelerate that miss the CoE or the VoE master calendar; for one or all of them it
 * asks for both calendars, imports the course's classes from aXcelerate (which builds only the missing calendar with its weekly timetable /
 * VoE calendar, never overwriting one) and places the imported students waiting for it.
 */
type CalendarCourse = { courseId: string; code: string; name: string; axcelerateId: string; hasCoe: boolean; hasVoe: boolean };
const ALL = '__all';

export default function AxcelerateCalendarImport({ disabled, onDone }: { disabled?: boolean; onDone?: () => void }) {
  const [courses, setCourses] = useState<CalendarCourse[] | null>(null);
  const [pick, setPick] = useState(ALL);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [results, setResults] = useState<string[]>([]);

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('axcelerate_calendar_courses');
    if (e) { setError(e.message); setCourses([]); return null; }
    const list = (data ?? []) as CalendarCourse[];
    setCourses(list);
    return list;
  }, []);
  useEffect(() => { void load(); }, [load]);

  const missing = (c: { hasCoe: boolean; hasVoe: boolean }) => [!c.hasCoe ? 'CoE' : '', !c.hasVoe ? 'VoE' : ''].filter(Boolean).join(' and ');

  const run = async () => {
    const todo = (courses ?? []).filter((c) => pick === ALL || c.courseId === pick);
    if (!todo.length) return;
    setError(''); setResults([]);
    const out: string[] = [];
    for (const c of todo) {
      try {
        setBusy(`${c.code}: asking for its master calendars…`);
        const req = await supabase.rpc('axcelerate_calendar_request', { p_course: c.courseId });
        if (req.error) throw new Error(req.error.message);
        // rule-policy: technical axcelerate-calendar-import 2026-12-05 owner (AXCELERATE-CALENDAR-IMPORT): the course's classes are imported again, which builds only the missing master calendars; no configurable value.
        await runAxcelerateImport({ entities: ['classes'], mode: 'page', courses: { courseId: c.axcelerateId } },
          (r) => setBusy(r.status === 'running' ? `${c.code}: importing from aXcelerate… (${ENTITY_LABEL[r.cursor?.stage ?? ''] ?? r.cursor?.stage ?? 'starting'})` : `${c.code}: placing the imported students…`));
        const placed = await supabase.rpc('imported_place_course', { p_course: c.courseId });
        const n = ((placed.data ?? { results: [] }) as { results: { groupId?: string }[] }).results.filter((x) => x.groupId).length;
        const after = (await load())?.find((x) => x.courseId === c.courseId);
        const built = [!c.hasCoe && (!after || after.hasCoe) ? 'CoE' : '', !c.hasVoe && (!after || after.hasVoe) ? 'VoE' : ''].filter(Boolean);
        const kept = [c.hasCoe ? 'CoE' : '', c.hasVoe ? 'VoE' : ''].filter(Boolean);
        const still = after ? missing(after) : '';
        out.push(`${c.code}: ${built.length ? `${built.join(' and ')} master calendar imported` : 'nothing imported'}`
          + `${kept.length ? `; ${kept.join(' and ')} already there, kept` : ''}`
          + `${still ? `; ${still} still missing (aXcelerate has no class with unit dates for this course: set it up in Skyline)` : ''}`
          + `${n ? `; ${n} student${n === 1 ? '' : 's'} placed` : ''}.`);
      } catch (x) {
        out.push(`${c.code}: stopped: ${x instanceof Error ? x.message : 'the import stopped.'}`);
      }
      setResults([...out]);
    }
    setBusy('');
    setPick(ALL);
    onDone?.();
  };

  return <div className="space-y-2 rounded border border-background-200 p-3" data-testid="axcelerate-calendar-import">
    <p className="font-medium">Master calendars (CoE and VoE, with the weekly timetable)</p>
    <p className="text-foreground-600">Imports a course&rsquo;s master calendars from its aXcelerate classes. Only courses missing one are listed; a calendar Skyline already has is never overwritten.</p>
    {courses === null ? <p className="text-foreground-600">Loading courses…</p>
      : !courses.length ? <p className="text-foreground-600" data-testid="axcelerate-calendar-none">Every course linked to aXcelerate has its CoE and VoE master calendars.</p>
      : <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Course" value={pick} disabled={!!busy || disabled} onChange={(e) => setPick(e.target.value)}
          className="min-w-[16rem] rounded-lg border border-background-300 bg-white px-3 py-1.5 text-sm" data-testid="axcelerate-calendar-course">
          <option value={ALL}>All {courses.length} course{courses.length === 1 ? '' : 's'} without master calendars</option>
          {courses.map((c) => <option key={c.courseId} value={c.courseId}>{c.code} · {c.name} (missing {missing(c)})</option>)}
        </select>
        <Button size="sm" icon="ri-calendar-schedule-line" disabled={!!busy || disabled} onClick={() => void run()} data-testid="axcelerate-calendar-run">Import calendars</Button>
      </div>}
    {busy && <p className="text-foreground-600" role="status">{busy}</p>}
    {error && <p className="text-red-700" role="alert">{error}</p>}
    {results.length ? <ul className="list-disc pl-5" data-testid="axcelerate-calendar-results">{results.map((r) => <li key={r} className={r.includes(': stopped:') ? 'text-red-700' : ''}>{r}</li>)}</ul> : null}
  </div>;
}
