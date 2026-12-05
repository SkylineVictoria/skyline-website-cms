import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button } from '@/pages/admin/components/ui';
import { supabase } from '@/pages/admin/lib/supabase';
import AxcelerateRecordImport from '@/components/axcelerate/AxcelerateRecordImport';
import AxcelerateImportButton from '@/components/axcelerate/AxcelerateImportButton';
import AxcelerateStudentCheck from '@/components/axcelerate/AxcelerateStudentCheck';
import { bookFirstCohort, loadIntakeLoads, rto, type CourseDetail } from '@/pages/admin/lib/rto';
import { masterWeekCall, sessionsOf } from '@/pages/admin/lib/masterWeek';
import { axcelerateCatalogue, ENTITY_LABEL, runAxcelerateImport, type CourseSearchResult, type ImportOverview } from '@/lib/axcelerateImport';

/**
 * AXCELERATE-SETUP-STEPS (owner, 2026-12-05: "fix navigation so the user imports one item at a time, like a course, and the system guides
 * step by step what to bring"; "show all courses and allow to import with the weekly calendar, and show out of how many how many are in,
 * for all"). The Import centre as numbered steps in the order the records depend on each other: connection, campuses, courses (every
 * aXcelerate course listed, each imported on its own with its CoE / VoE master, weekly, PreReq master and PreReq weekly calendars, then
 * its Regular and PreReq batches), trainers and agents (optional), students. Campuses, courses, trainers and agents are listed as imported
 * and ready, with problems, or never imported. Each step says how many of how many are in Skyline. The first step not done is opened and marked Next.
 */
type Flags = { coeMaster: boolean; voeMaster: boolean; coeWeekly: boolean; voeWeekly: boolean; coePrereq: boolean; voePrereq: boolean;
  coePrereqWeekly: boolean; voePrereqWeekly: boolean; coeBatch: boolean; voeBatch: boolean; coePrereqBatch: boolean; voePrereqBatch: boolean };
type SetupCourse = Flags & { courseId: string; code: string; name: string; axcelerateId: string; units: number; hasPrereq: boolean };
type Row = { ax: CourseSearchResult; sk: SetupCourse | null };
type Step = { id: string; title: string; summary: string; done: boolean; optional?: boolean; body: ReactNode };
type Filter = 'all' | 'out' | 'notready' | 'ready';
type Side = 'coe' | 'voe';
/** A problem that stopped a step, with how to fix it and where (AXCELERATE-COURSE-BATCHES, owner 2026-12-05: "for clashes give a proper error and tell the user how to fix it"). */
type Problem = { what: string; fix: string; link?: { label: string; to: string } };
type Outcome = { text: string; problems: Problem[]; stopped?: boolean };
const flag = (c: SetupCourse, side: Side, what: 'Master' | 'Weekly' | 'Prereq' | 'PrereqWeekly' | 'Batch' | 'PrereqBatch') => c[`${side}${what}` as keyof Flags];

// rule-policy: technical axcelerate-course-weeks 2026-12-05 owner (AXCELERATE-COURSE-WEEKS): a side's calendar is finished with its master calendar and weekly timetable, plus the PreReq master calendar and its weekly timetable when the course has prerequisite units; read only, no configurable value.
const calendarDone = (c: SetupCourse, side: Side) => flag(c, side, 'Master') && flag(c, side, 'Weekly') && (!c.hasPrereq || (flag(c, side, 'Prereq') && flag(c, side, 'PrereqWeekly')));
// rule-policy: technical axcelerate-course-weeks 2026-12-05 owner (AXCELERATE-COURSE-WEEKS): a side is ready for students with its units, a finished calendar, an active Regular batch and, with prerequisite units, a Prerequisite batch; read only, no configurable value.
const sideReady = (c: SetupCourse, side: Side) => c.units > 0 && calendarDone(c, side) && flag(c, side, 'Batch') && (!c.hasPrereq || flag(c, side, 'PrereqBatch'));
const courseReady = (c: SetupCourse) => sideReady(c, 'coe') || sideReady(c, 'voe');
const calendarsDone = (c: SetupCourse) => calendarDone(c, 'coe') && calendarDone(c, 'voe');
const of = (n: number, total: number | null | undefined) => (total === null || total === undefined ? `${n} in` : `${n} of ${total} in`);
const ITEM: Record<string, string> = { master: 'master calendar', weekly: 'weekly calendar', prereq: 'PreReq master calendar', prereqWeekly: 'PreReq weekly calendar' };

function Mark({ ok, label }: { ok: boolean; label: string }) {
  return <span className={`inline-flex items-center gap-1 ${ok ? 'text-green-700' : 'text-red-700'}`}>
    <i className={ok ? 'ri-checkbox-circle-fill' : 'ri-close-circle-fill'} aria-hidden="true" />{label}</span>;
}

/** One side's line: master, weekly, PreReq master and weekly (with prerequisites), then the batches. */
function SideMarks({ c, side }: { c: SetupCourse; side: Side }) {
  const name = side === 'coe' ? 'CoE' : 'VoE';
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
    <span className="w-9 font-semibold text-foreground-700">{name}</span>
    <span className="text-foreground-500">Calendar:</span>
    <Mark ok={flag(c, side, 'Master')} label="Master" /><Mark ok={flag(c, side, 'Weekly')} label="Weekly" />
    {c.hasPrereq && <><Mark ok={flag(c, side, 'Prereq')} label="PreReq master" /><Mark ok={flag(c, side, 'PrereqWeekly')} label="PreReq weekly" /></>}
    <span className="text-foreground-500">Batches:</span>
    <Mark ok={flag(c, side, 'Batch')} label="Regular" />{c.hasPrereq && <Mark ok={flag(c, side, 'PrereqBatch')} label="PreReq" />}
    {sideReady(c, side) ? <Badge tone="success">{name} ready</Badge> : calendarDone(c, side) ? <Badge tone="secondary">Calendar finished</Badge> : null}
  </div>;
}

/**
 * One aXcelerate course into Skyline with its calendars: the course with its classes (units, trainers) when it is not in yet; when a CoE /
 * VoE master calendar is missing, the calendars are asked for and the classes imported again (builds only the missing master; one Skyline
 * already has is never overwritten); then the weekly calendars, and with prerequisite units the PreReq master calendars and their weekly
 * calendars (axcelerate_course_weeks, only what is missing), and students waiting for the course are placed.
 */
async function bringCourse(row: Row, reload: () => Promise<SetupCourse[]>, say: (t: string) => void): Promise<Outcome> {
  const problems: Problem[] = [];
  const label = row.ax.code || row.ax.name;
  const progress = (what: string) => (r: { status: string; cursor?: { stage?: string } }) =>
    // rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): import progress and X-of-Y counts shown on the Import centre steps; read only, no configurable value.
    say(`${label}: ${what}${r.status === 'running' ? ` (${ENTITY_LABEL[r.cursor?.stage ?? ''] ?? r.cursor?.stage ?? 'starting'})` : ''}…`);
  let sk = row.sk;
  if (!sk) {
    await runAxcelerateImport({ entities: ['classes'], mode: 'page', courses: { courseId: row.ax.courseId } }, progress('importing the course, its units and classes'));
    sk = (await reload()).find((c) => c.axcelerateId === row.ax.courseId) ?? null;
    if (!sk) return { text: `${label}: not imported (see Errors in the Import centre).`, problems, stopped: true };
  }
  const parts: string[] = [row.sk ? 'already in Skyline' : 'course imported'];
  if (!sk.coeMaster || !sk.voeMaster) {
    const req = await supabase.rpc('axcelerate_calendar_request', { p_course: sk.courseId });
    if (req.error) parts.push(`master calendars: ${req.error.message}`);
    else {
      // rule-policy: technical axcelerate-calendar-import 2026-12-05 owner (AXCELERATE-CALENDAR-IMPORT): the course's classes are imported again, which builds only the missing master calendars; no configurable value.
      await runAxcelerateImport({ entities: ['classes'], mode: 'page', courses: { courseId: row.ax.courseId } }, progress('importing the master calendars'));
      const after = (await reload()).find((c) => c.courseId === sk!.courseId);
      const built = [!sk.coeMaster && after?.coeMaster ? 'CoE' : '', !sk.voeMaster && after?.voeMaster ? 'VoE' : ''].filter(Boolean);
      parts.push(built.length ? `${built.join(' and ')} master calendar imported` : 'no master calendar could be built');
      sk = after ?? sk;
    }
  }
  say(`${label}: weekly and PreReq calendars…`);
  // rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): import progress and X-of-Y counts shown on the Import centre steps; read only, no configurable value.
  const weeks = await supabase.rpc('axcelerate_course_weeks', { p_course: sk.courseId });
  if (weeks.error) parts.push(`weekly / PreReq calendars: ${weeks.error.message}`);
  else for (const w of (weeks.data ?? []) as { calendar: Side; item: string; action: string; message?: string | null }[]) {
    const what = `${w.calendar === 'coe' ? 'CoE' : 'VoE'} ${ITEM[w.item] ?? w.item}`;
    if (w.action === 'created') parts.push(`${what} made`);
    else if (w.action === 'error' || w.action === 'missing') parts.push(`${what} not made: ${w.message ?? 'unknown reason'}`);
  }
  await supabase.rpc('imported_place_course', { p_course: sk.courseId });
  const now = (await reload()).find((c) => c.courseId === sk!.courseId) ?? sk;
  const missing = (['coe', 'voe'] as Side[]).filter((s) => !calendarDone(now, s)).map((s) => (s === 'coe' ? 'CoE' : 'VoE'));
  parts.push(missing.length ? `${missing.join(' and ')} calendar not finished yet (finish it on LMS › Master calendars)` : 'calendars finished');
  if (!missing.length) {
    const made = await makeBatches(now, say);
    parts.push(...made.parts); problems.push(...made.problems);
    const after = (await reload()).find((c) => c.courseId === sk!.courseId) ?? now;
    if (courseReady(after)) parts.push('ready for students');
  }
  if (problems.length) parts.push(`${problems.length} problem${problems.length === 1 ? '' : 's'} to fix (below)`);
  return { text: `${label}: ${parts.join('; ')}.`, problems };
}

/**
 * AXCELERATE-COURSE-BATCHES (owner, 2026-12-05: "batches didn't get created with import"): once both calendars are finished, each CoE / VoE
 * side with no booked week gets it booked from its weekly calendar (days, times, rooms, trainers; the course wizard's own steps), then
 * intake_onboard creates the intake's Regular, Prerequisite and Catch-up batches. A side that already has batches is left as it is.
 */
async function makeBatches(c: SetupCourse, say: (t: string) => void): Promise<{ parts: string[]; problems: Problem[] }> {
  const parts: string[] = [];
  const problems: Problem[] = [];
  const weekly = (side: Side) => ({ label: `Open the ${side === 'coe' ? 'CoE' : 'VoE'} weekly calendar`, to: `/admin/lms/master-calendar?course=${encodeURIComponent(c.courseId)}&load=${side}` });
  const booking = (side: Side) => ({ label: `Open ${side === 'coe' ? 'CoE' : 'VoE'} weekly class times`, to: `/admin/lms/courses?course=${encodeURIComponent(c.courseId)}&setup=1` });
  const label = c.code || c.name;
  if (!calendarsDone(c)) return { parts, problems };
  const [detail, loads] = await Promise.all([rto<CourseDetail>('course_get', { courseId: c.courseId }), loadIntakeLoads(c.courseId).catch(() => ({} as Record<string, Side>))]);
  const taken = detail.intakes.map((i) => i.customName || i.name);
  for (const side of ['coe', 'voe'] as Side[]) {
    const name = side === 'coe' ? 'CoE' : 'VoE';
    if (flag(c, side, 'Batch')) continue;
    const wk = await supabase.rpc('cohort_week', { p_course: c.courseId, p_calendar: side });
    if (((wk.data as { times?: unknown[] } | null)?.times?.length ?? 0) > 0) continue;
    // rule-policy: technical axcelerate-course-batches 2026-12-05 owner (AXCELERATE-COURSE-BATCHES): a side's open cohort is booked in place on Weekly class times, never a second one; no configurable value.
    if (detail.intakes.some((i) => i.status !== 'closed' && (loads[i.id] ?? 'coe') === side)) { problems.push({ what: `${name}: the course already has an open ${name} intake whose week is not booked.`, fix: `Book its week (days, times, rooms, trainers) on the course's ${name} weekly class times, then press Create batches again.`, link: booking(side) }); continue; }
    say(`${label}: booking the ${name} week…`);
    const master = await supabase.rpc(side === 'coe' ? 'rto_master_timetable' : 'rto_voe_calendar', { p_action: 'get', p_data: { courseId: c.courseId } });
    const start = (master.data as { startDate?: string | null } | null)?.startDate ?? null;
    if (!start) { problems.push({ what: `${name}: the master calendar has no start date, so its week cannot be booked.`, fix: `Open the ${name} master calendar, set its start date and save it, then press Create batches again.`, link: weekly(side) }); continue; }
    const set = await masterWeekCall('get', { courseId: c.courseId, calendar: side });
    const sessions = set.week ? sessionsOf(set.week) : [];
    if (!sessions.length || sessions.some((x) => !x.roomId || !x.trainerId)) { problems.push({ what: `${name}: some classes of the ${name} weekly calendar have no room or no trainer.`, fix: `Give every class of the ${name} weekly calendar a room and a trainer and save it, then press Create batches again.`, link: weekly(side) }); continue; }
    try {
      await bookFirstCohort({ courseId: c.courseId, courseCode: c.code, load: side, start, campus: detail.course.campus ?? '', takenNames: taken,
        week: { sessions: sessions.map((x) => ({ weekday: x.weekday, startTime: x.start, endTime: x.end, type: x.type, roomId: x.roomId, trainerId: x.trainerId })), capacity: '',
          trainerIds: [...new Set(sessions.map((x) => x.trainerId))] } });
      parts.push(`${name} week booked from ${start}`);
    } catch (e) { problems.push(bookingProblem(name, e instanceof Error ? e.message : 'The week could not be booked.', weekly(side))); }
  }
  say(`${label}: creating the batches…`);
  for (const side of ['coe', 'voe'] as Side[]) {
    if (flag(c, side, 'Batch')) continue;
    const name = side === 'coe' ? 'CoE' : 'VoE';
    const ob = await supabase.rpc('intake_onboard', { p_course: c.courseId, p_calendar: side });
    const r = (ob.data ?? null) as { created?: { calendar: string }[]; skipped?: { calendar: string; reason: string }[] } | null;
    if (ob.error) {
      // rule-policy: technical axcelerate-course-batches 2026-12-05 owner (AXCELERATE-COURSE-BATCHES): no intake before the whole course setup is finished (55000); the steps still to do are listed; no configurable value.
      if (ob.error.code === '55000') { if (!problems.length) problems.push({ what: `${name} batches not created: ${ob.error.message}`, fix: 'Finish the steps listed, then press Create batches again.', link: booking(side) }); }
      else problems.push({ what: `${name} batches not created: ${ob.error.message}`, fix: 'Fix what the message says, then press Create batches again.', link: booking(side) });
    }
    else if (r?.created?.length) parts.push(`${name} Regular${c.hasPrereq ? ', PreReq' : ''} and Catch-up batches created`);
    else if (r?.skipped?.length) problems.push({ what: `${name} batches not created: ${r.skipped.map((x) => x.reason).join(', ')}.`, fix: 'Book the week on the course\'s weekly class times, then press Create batches again.', link: booking(side) });
  }
  return { parts, problems };
}

/**
 * A week the server refused to book, in plain words with its fix: a trainer or room clash (23P01 from the class clash check) names the
 * other class; the fix is another trainer / room or other times on that weekday of the weekly calendar.
 */
function bookingProblem(name: string, message: string, link: Problem['link']): Problem {
  const day = /on (\d{1,2} \w{3} \d{4})/.exec(message)?.[1];
  const [dd, mon, yyyy] = (day ?? '').split(' ');
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(mon ?? '');
  const weekday = day && month >= 0 ? new Date(Date.UTC(Number(yyyy), month, Number(dd))).toLocaleDateString('en-AU', { weekday: 'long', timeZone: 'UTC' }) : '';
  const when = day ? ` (${weekday ? `${weekday}s, first on ${day}` : day})` : '';
  // rule-policy: technical axcelerate-course-batches 2026-12-05 owner (AXCELERATE-COURSE-BATCHES): a trainer or a room cannot be in two classes at once; the clash is explained with its fix; no configurable value.
  if (/already teaches/i.test(message)) return { what: `${name} week not booked, trainer clash: ${message}`,
    fix: `In the ${name} weekly calendar, choose another trainer for that day${when}, or move the class to times when this trainer is free. Save it, then press Create batches again.`, link };
  // rule-policy: technical axcelerate-course-batches 2026-12-05 owner (AXCELERATE-COURSE-BATCHES): a trainer or a room cannot be in two classes at once; the clash is explained with its fix; no configurable value.
  if (/room is already used/i.test(message)) return { what: `${name} week not booked, room clash: ${message}`,
    fix: `In the ${name} weekly calendar, choose another room for that day${when}, or move the class to times when the room is free. Save it, then press Create batches again.`, link };
  // rule-policy: technical axcelerate-course-batches 2026-12-05 owner (AXCELERATE-COURSE-BATCHES): a trainer or a room cannot be in two classes at once; the clash is explained with its fix; no configurable value.
  return { what: `${name} week not booked: ${message}`, fix: `Check the ${name} weekly calendar (days, times, rooms, trainers), save it, then press Create batches again.`, link };
}

function CourseList({ rows, total, loading, busy, onBring, onBringAll }: {
  rows: Row[]; total: number | null; loading: boolean; busy: string; onBring: (r: Row) => void; onBringAll: (rs: Row[]) => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const counts = { all: rows.length, out: rows.filter((r) => !r.sk).length, notready: rows.filter((r) => r.sk && !courseReady(r.sk)).length, ready: rows.filter((r) => r.sk && courseReady(r.sk)).length };
  const shown = rows.filter((r) => (filter === 'all' || (filter === 'out' ? !r.sk : filter === 'ready' ? r.sk && courseReady(r.sk) : r.sk && !courseReady(r.sk)))
    && (!q || `${r.ax.code} ${r.ax.name}`.toLowerCase().includes(q.toLowerCase())));
  const todo = shown.filter((r) => !r.sk || !courseReady(r.sk));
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
        onClick={() => { if (window.confirm(`Import ${todo.length} course${todo.length === 1 ? '' : 's'} with their calendars and batches, one at a time? Nothing in Skyline is overwritten.`)) onBringAll(todo); }}>
        Import these {todo.length} with calendars and batches</Button>}
    </div>
    {total !== null && rows.length > total && <p className="text-xs text-foreground-500">Some Skyline courses are linked to aXcelerate courses no longer listed there.</p>}
    <ul className="divide-y divide-background-200 rounded border border-background-200" data-testid="axcelerate-setup-courses">
      {shown.map((r) => {
        const c = r.sk;
        const setup = c ? `/admin/lms/courses?course=${encodeURIComponent(c.courseId)}&setup=1` : '';
        const needsCal = !c || !calendarsDone(c);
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
            {needsCal && <Button size="sm" icon="ri-calendar-2-line" disabled={!!busy} onClick={() => onBring(r)}
              data-testid="axcelerate-course-bring">{c ? 'Import calendars' : 'Import with calendars'}</Button>}
            {c && c.units === 0 && <Link className="text-sm font-medium text-primary-700 hover:underline" to={setup}>Add units</Link>}
            {c && calendarsDone(c) && !courseReady(c) && <Button size="sm" icon="ri-team-line" disabled={!!busy} onClick={() => onBring(r)}
              data-testid="axcelerate-course-batches">Create batches</Button>}
            {c && calendarsDone(c) && !courseReady(c) && <Link className="text-sm font-medium text-primary-700 hover:underline" to={setup}>Set up batches by hand</Link>}
          </div>
        </li>;
      })}
      {!shown.length && <li className="p-3 text-foreground-600">No course here.</li>}
    </ul>
    <p className="text-xs text-foreground-500">A side (CoE or VoE) is needed only if you have students on it; the student check tells you per student. A Regular batch is never made automatically (you choose the room, trainer and times); saving a PreReq calendar adds the PreReq batch to an intake that has a Regular batch.</p>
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
    const { data: rows, error: e } = await supabase.rpc('axcelerate_setup_courses');
    if (e) { setError(e.message); setSetup([]); return []; }
    const list = (rows ?? []) as SetupCourse[];
    setError(''); setSetup(list); return list;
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
      try { out.push(await bringCourse(r, loadSetup, setBusy)); }
      catch (e) { out.push({ text: `${r.ax.code || r.ax.name}: stopped: ${e instanceof Error ? e.message : 'the import stopped.'}`, problems: [], stopped: true }); }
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
    { id: 'courses', title: 'Courses with their calendars', done: coursesIn > 0 && coursesReady === coursesIn,
      summary: courseTotal === null && !rows.length ? (catalogueError ? 'aXcelerate could not be read' : '…') : `${of(coursesIn, courseTotal)} · ${coursesReady} ready for students`,
      body: <div className="space-y-3">
        <p>Every course in aXcelerate is listed. Import one at a time with <span className="font-medium">Import with calendars</span>: the course comes with its units, classes and trainers, then on each side (CoE and VoE) its master calendar and weekly calendar, and when the course has prerequisite units its PreReq master calendar and PreReq weekly calendar. Nothing Skyline already has is overwritten. A side&rsquo;s calendar is finished only when all of these are there; then create its Regular batch (and PreReq batch). A course is ready when one side has units, a finished calendar and its batches.</p>
        {catalogueError && <p role="alert" className="text-red-700">aXcelerate&rsquo;s course list could not be read: {catalogueError}. Only courses already in Skyline are shown.</p>}
        {error && <p role="alert" className="text-red-700">{error}</p>}
        // rule-policy: technical axcelerate-setup-steps 2026-12-05 owner (AXCELERATE-SETUP-STEPS): import progress and X-of-Y counts shown on the Import centre steps; read only, no configurable value.
        {busy && <p role="status" className="font-medium text-primary-800">{busy}</p>}
        {results.length > 0 && <ul className="list-disc space-y-0.5 pl-5" data-testid="axcelerate-course-results">{results.map((o) => <li key={o.text} className={o.stopped ? 'text-red-700' : ''}>{o.text}
          {o.problems.length > 0 && <ul className="mt-1 space-y-1">{o.problems.map((p) => <li key={p.what} className="list-none rounded border border-red-200 bg-red-50 p-2 text-red-800">
            <p className="font-medium">{p.what}</p><p className="text-foreground-700">How to fix: {p.fix}</p>
            {p.link && <Link className="font-medium text-primary-700 underline" to={p.link.to}>{p.link.label}</Link>}</li>)}</ul>}</li>)}</ul>}
        <CourseList rows={rows} total={courseTotal} loading={setup === null || (saved && !catalogue && !catalogueError)} busy={busy || (off ? 'off' : '')}
          onBring={(r) => void bring([r])} onBringAll={(rs) => void bring(rs)} />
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
