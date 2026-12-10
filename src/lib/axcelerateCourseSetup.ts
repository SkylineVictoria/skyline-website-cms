// AXCELERATE-COURSE-SIDES (owner, 2026-12-05: "merge student and calendar: while bringing a student, spin up his calendar and weekly
// schedule and create the batch that way; no separate calendar import"). The student import builds the master calendar of the side
// the student's class names (CoE or VoE). This library finishes each course afterwards, in the admin's session: the weekly and PreReq
// calendars (axcelerate_course_weeks), the batch week booked from the weekly calendar, the Regular / PreReq / Catch-up batches
// (intake_onboard), then the waiting students are placed and the ones whose Qualification waited are imported again. Only the sides a
// course offers are built; nothing Skyline already has is overwritten.
import { useCallback, useState } from 'react';
import { supabase } from '@/pages/admin/lib/supabase';
import { bookFirstCohort, loadIntakeLoads, rto, type CourseDetail } from '@/pages/admin/lib/rto';
import { masterWeekCall, sessionsOf } from '@/pages/admin/lib/masterWeek';
import { runAxcelerateImport, type ImportRun } from '@/lib/axcelerateImport';

export type Side = 'coe' | 'voe';
export const SIDES: Side[] = ['coe', 'voe'];
export const sideName = (s: Side) => (s === 'coe' ? 'CoE' : 'VoE');
type Flags = { coeMaster: boolean; voeMaster: boolean; coeWeekly: boolean; voeWeekly: boolean; coePrereq: boolean; voePrereq: boolean;
  coePrereqWeekly: boolean; voePrereqWeekly: boolean; coeBatch: boolean; voeBatch: boolean; coePrereqBatch: boolean; voePrereqBatch: boolean };
export type SetupCourse = Flags & { courseId: string; code: string; name: string; axcelerateId: string; units: number; hasPrereq: boolean;
  coeOff?: boolean; voeOff?: boolean; chooseSides?: number };
/** A problem that stopped a step, with how to fix it and where (owner 2026-12-05: "for clashes give a proper error and tell the user how to fix it"). */
export type Problem = { what: string; fix: string; link?: { label: string; to: string } };
export type Outcome = { text: string; problems: Problem[]; stopped?: boolean };
type What = 'Master' | 'Weekly' | 'Prereq' | 'PrereqWeekly' | 'Batch' | 'PrereqBatch';
export const flag = (c: SetupCourse, side: Side, what: What) => c[`${side}${what}` as keyof Flags];
export const sideOff = (c: SetupCourse, side: Side) => !!c[side === 'coe' ? 'coeOff' : 'voeOff'];

// rule-policy: technical axcelerate-course-weeks 2026-12-05 owner (AXCELERATE-COURSE-WEEKS): a side's calendar is finished with its master calendar and weekly timetable, plus the PreReq master calendar and its weekly timetable when the course has prerequisite units; read only, no configurable value.
export const calendarDone = (c: SetupCourse, side: Side) => flag(c, side, 'Master') && flag(c, side, 'Weekly') && (!c.hasPrereq || (flag(c, side, 'Prereq') && flag(c, side, 'PrereqWeekly')));
// rule-policy: technical axcelerate-course-weeks 2026-12-05 owner (AXCELERATE-COURSE-WEEKS): a side is ready for students with its units, a finished calendar, an active Regular batch and, with prerequisite units, a Prerequisite batch; read only, no configurable value.
export const sideReady = (c: SetupCourse, side: Side) => c.units > 0 && calendarDone(c, side) && flag(c, side, 'Batch') && (!c.hasPrereq || flag(c, side, 'PrereqBatch'));
/** The sides being set up: offered, with a master calendar (built when the side's first student is imported). */
export const builtSides = (c: SetupCourse) => SIDES.filter((s) => !sideOff(c, s) && flag(c, s, 'Master'));
// rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a course needs only the sides it offers, not CoE and VoE both; ready when every side it has started is ready; no configurable value.
export const courseReady = (c: SetupCourse) => builtSides(c).length > 0 && builtSides(c).every((s) => sideReady(c, s));
/** A course that can be finished now: units, and a started side that is not ready yet. */
export const needsFinish = (c: SetupCourse) => c.units > 0 && builtSides(c).some((s) => !sideReady(c, s));

export async function loadSetupCourses(): Promise<SetupCourse[]> {
  const { data, error } = await supabase.rpc('axcelerate_setup_courses');
  if (error) throw new Error(error.message);
  return (data ?? []) as SetupCourse[];
}

const ITEM: Record<string, string> = { master: 'master calendar', weekly: 'weekly calendar', prereq: 'PreReq master calendar', prereqWeekly: 'PreReq weekly calendar' };
const weeklyLink = (c: SetupCourse, side: Side) => ({ label: `Open the ${sideName(side)} weekly calendar`, to: `/admin/lms/master-calendar?course=${encodeURIComponent(c.courseId)}&load=${side}` });
const bookingLink = (c: SetupCourse, side: Side) => ({ label: `Open ${sideName(side)} weekly class times`, to: `/admin/lms/courses?course=${encodeURIComponent(c.courseId)}&setup=1` });

/**
 * A week the server refused to book, in plain words with its fix: a trainer or room clash (23P01 from the class clash check) names the
 * other class; the fix is another trainer / room or other times on that weekday of the weekly calendar.
 */
export function bookingProblem(name: string, message: string, link: Problem['link']): Problem {
  const day = /on (\d{1,2} \w{3} \d{4})/.exec(message)?.[1];
  const [dd, mon, yyyy] = (day ?? '').split(' ');
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(mon ?? '');
  const weekday = day && month >= 0 ? new Date(Date.UTC(Number(yyyy), month, Number(dd))).toLocaleDateString('en-AU', { weekday: 'long', timeZone: 'UTC' }) : '';
  const when = day ? ` (${weekday ? `${weekday}s, first on ${day}` : day})` : '';
  // rule-policy: technical axcelerate-course-batches 2026-12-05 owner (AXCELERATE-COURSE-BATCHES): a trainer or a room cannot be in two classes at once; the clash is explained with its fix; no configurable value.
  if (/already teaches/i.test(message)) return { what: `${name} week not booked, trainer clash: ${message}`,
    fix: `In the ${name} weekly calendar, choose another trainer for that day${when}, or move the class to times when this trainer is free. Save it, then press Finish setup again.`, link };
  // rule-policy: technical axcelerate-course-batches 2026-12-05 owner (AXCELERATE-COURSE-BATCHES): a trainer or a room cannot be in two classes at once; the clash is explained with its fix; no configurable value.
  if (/room is already used/i.test(message)) return { what: `${name} week not booked, room clash: ${message}`,
    fix: `In the ${name} weekly calendar, choose another room for that day${when}, or move the class to times when the room is free. Save it, then press Finish setup again.`, link };
  // rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): the student import finishes the courses of the sides its students need; wording and flow only, no configurable value.
  return { what: `${name} week not booked: ${message}`, fix: `Check the ${name} weekly calendar (days, times, rooms, trainers), save it, then press Finish setup again.`, link };
}

/**
 * AXCELERATE-COURSE-BATCHES (owner, 2026-12-05: "batches didn't get created with import"): each started side whose calendar is finished
 * and that has no batches gets its week booked from its weekly calendar (days, times, rooms, trainers; the course wizard's own steps),
 * then intake_onboard creates its Regular, Prerequisite and Catch-up batches. A side that already has batches is left as it is.
 */
export async function makeBatches(c: SetupCourse, say: (t: string) => void): Promise<{ parts: string[]; problems: Problem[] }> {
  const parts: string[] = [];
  const problems: Problem[] = [];
  const label = c.code || c.name;
  const todo = builtSides(c).filter((s) => calendarDone(c, s) && !flag(c, s, 'Batch'));
  if (!todo.length) return { parts, problems };
  const [detail, loads] = await Promise.all([rto<CourseDetail>('course_get', { courseId: c.courseId }), loadIntakeLoads(c.courseId).catch(() => ({} as Record<string, Side>))]);
  const taken = detail.intakes.map((i) => i.customName || i.name);
  const booked: Side[] = [];
  for (const side of todo) {
    const name = sideName(side);
    const wk = await supabase.rpc('cohort_week', { p_course: c.courseId, p_calendar: side });
    if (((wk.data as { times?: unknown[] } | null)?.times?.length ?? 0) > 0) { booked.push(side); continue; }
    // rule-policy: technical axcelerate-course-batches 2026-12-05 owner (AXCELERATE-COURSE-BATCHES): a side's open cohort is booked in place on Weekly class times, never a second one; no configurable value.
    if (detail.intakes.some((i) => i.status !== 'closed' && (loads[i.id] ?? 'coe') === side)) { problems.push({ what: `${name}: the course already has an open ${name} intake whose week is not booked.`, fix: `Book its week (days, times, rooms, trainers) on the course's ${name} weekly class times, then press Finish setup again.`, link: bookingLink(c, side) }); continue; }
    say(`${label}: booking the ${name} week…`);
    const master = await supabase.rpc(side === 'coe' ? 'rto_master_timetable' : 'rto_voe_calendar', { p_action: 'get', p_data: { courseId: c.courseId } });
    const start = (master.data as { startDate?: string | null } | null)?.startDate ?? null;
    if (!start) { problems.push({ what: `${name}: the master calendar has no start date, so its week cannot be booked.`, fix: `Open the ${name} master calendar, set its start date and save it, then press Finish setup again.`, link: weeklyLink(c, side) }); continue; }
    const set = await masterWeekCall('get', { courseId: c.courseId, calendar: side });
    const sessions = set.week ? sessionsOf(set.week) : [];
    if (!sessions.length || sessions.some((x) => !x.roomId || !x.trainerId)) { problems.push({ what: `${name}: some classes of the ${name} weekly calendar have no room or no trainer.`, fix: `Give every class of the ${name} weekly calendar a room and a trainer and save it, then press Finish setup again.`, link: weeklyLink(c, side) }); continue; }
    try {
      await bookFirstCohort({ courseId: c.courseId, courseCode: c.code, load: side, start, campus: detail.course.campus ?? '', takenNames: taken,
        week: { sessions: sessions.map((x) => ({ weekday: x.weekday, startTime: x.start, endTime: x.end, type: x.type, roomId: x.roomId, trainerId: x.trainerId })), capacity: '',
          trainerIds: [...new Set(sessions.map((x) => x.trainerId))] } });
      parts.push(`${name} week booked from ${start}`);
      booked.push(side);
    } catch (e) { problems.push(bookingProblem(name, e instanceof Error ? e.message : 'The week could not be booked.', weeklyLink(c, side))); }
  }
  for (const side of booked) {
    const name = sideName(side);
    say(`${label}: creating the ${name} batches…`);
    const ob = await supabase.rpc('intake_onboard', { p_course: c.courseId, p_calendar: side });
    const r = (ob.data ?? null) as { created?: { calendar: string }[]; skipped?: { calendar: string; reason: string }[] } | null;
    if (ob.error) {
      // rule-policy: technical axcelerate-course-batches 2026-12-05 owner (AXCELERATE-COURSE-BATCHES): no intake before the side's setup is finished (55000); the steps still to do are listed; no configurable value.
      problems.push({ what: `${name} batches not created: ${ob.error.message}`, fix: ob.error.code === '55000' ? 'Finish the steps listed, then press Finish setup again.' : 'Fix what the message says, then press Finish setup again.', link: bookingLink(c, side) });
    } else if (r?.created?.length) parts.push(`${name} Regular${c.hasPrereq ? ', PreReq' : ''} and Catch-up batches created`);
    else if (r?.skipped?.length) problems.push({ what: `${name} batches not created: ${r.skipped.map((x) => x.reason).join(', ')}.`, fix: 'Book the week on the course\'s weekly class times, then press Finish setup again.', link: bookingLink(c, side) });
  }
  return { parts, problems };
}

/**
 * Finishes one course's started sides: the missing weekly and PreReq calendars, the batch week and batches, then the students waiting
 * for the course are placed. `changed` says whether anything was made (then waiting students are worth importing again).
 */
export async function finishCourse(c: SetupCourse, say: (t: string) => void): Promise<Outcome & { changed: boolean }> {
  const label = c.code || c.name;
  const parts: string[] = [];
  const problems: Problem[] = [];
  let changed = false;
  say(`${label}: weekly and PreReq calendars…`);
  // rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): the student import finishes the courses of the sides its students need; wording and flow only, no configurable value.
  const weeks = await supabase.rpc('axcelerate_course_weeks', { p_course: c.courseId });
  if (weeks.error) problems.push({ what: `${label}: the weekly / PreReq calendars could not be made: ${weeks.error.message}`, fix: 'Fix what the message says, then press Finish setup again.', link: weeklyLink(c, builtSides(c)[0] ?? 'coe') });
  else for (const w of (weeks.data ?? []) as { calendar: Side; item: string; action: string; message?: string | null }[]) {
    const what = `${sideName(w.calendar)} ${ITEM[w.item] ?? w.item}`;
    if (w.action === 'created') { parts.push(`${what} made`); changed = true; }
    else if (w.action === 'error' || w.action === 'missing') problems.push({ what: `${what} not made: ${w.message ?? 'unknown reason'}`, fix: `Open the ${sideName(w.calendar)} calendars and complete it, then press Finish setup again.`, link: weeklyLink(c, w.calendar) });
  }
  const now = (await loadSetupCourses()).find((x) => x.courseId === c.courseId) ?? c;
  const made = await makeBatches(now, say);
  parts.push(...made.parts); problems.push(...made.problems);
  if (made.parts.length) changed = true;
  await supabase.rpc('imported_place_course', { p_course: c.courseId });
  const after = (await loadSetupCourses()).find((x) => x.courseId === c.courseId) ?? now;
  const waiting = builtSides(after).filter((s) => !calendarDone(after, s)).map(sideName);
  if (waiting.length) parts.push(`${waiting.join(' and ')} calendar not finished yet`);
  if (courseReady(after)) parts.push('ready for students');
  if (problems.length) parts.push(`${problems.length} problem${problems.length === 1 ? '' : 's'} to fix (below)`);
  return { text: `${label}: ${parts.length ? parts.join('; ') : 'nothing to do'}.`, problems, changed };
}

/** Finishes every course that can be finished now (or only those listed). */
export async function finishCourses(say: (t: string) => void, only?: string[]): Promise<{ outcomes: Outcome[]; changed: boolean }> {
  const todo = (await loadSetupCourses()).filter((c) => needsFinish(c) && (!only || only.includes(c.courseId)));
  const outcomes: Outcome[] = [];
  let changed = false;
  for (const c of todo) {
    try { const o = await finishCourse(c, say); outcomes.push(o); changed ||= o.changed; }
    catch (e) { outcomes.push({ text: `${c.code || c.name}: stopped: ${e instanceof Error ? e.message : 'the setup stopped.'}`, problems: [], stopped: true }); }
  }
  return { outcomes, changed };
}

// rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): a Qualification that was imported (created, updated or unchanged) is done; any other outcome waited and is imported again once its course is finished; no configurable value.
const DONE = new Set(['created', 'updated', 'unchanged', 'linked']);
/** The students of a run whose Qualification waited (its course was not set up yet, or it stopped). */
export const waitingStudents = (run: ImportRun | null | undefined) =>
  (run?.cursor?.results ?? []).filter((r) => r.id && (r.qualifications ?? []).some((q) => !DONE.has(q.action))).map((r) => r.contactId);

/**
 * After a student import: finish the courses, then import again (once) the students whose Qualification waited, so they join the
 * batches just made. Returns what was done, for the screen.
 */
export async function finishAfterStudents(run: ImportRun | null | undefined, say: (t: string) => void): Promise<Outcome[]> {
  const { outcomes, changed } = await finishCourses(say);
  const again = waitingStudents(run);
  if (changed && again.length) {
    say(`Importing ${again.length} waiting student${again.length === 1 ? '' : 's'} again…`);
    try {
      const r = await runAxcelerateImport(again.length === 1 ? { entities: ['students'], mode: 'page', students: { scope: 'one', contactId: again[0] } }
        : { entities: ['students'], mode: 'page', students: { scope: 'list', contactIds: again.slice(0, 500) } });
      const still = waitingStudents(r).length;
      outcomes.push({ text: `${again.length - still} of ${again.length} waiting student${again.length === 1 ? '' : 's'} placed in the new batches${still ? `; ${still} still waiting (see their results)` : ''}.`, problems: [] });
    } catch (e) { outcomes.push({ text: `The waiting students were not imported again: ${e instanceof Error ? e.message : 'the import stopped.'}`, problems: [], stopped: true }); }
  }
  say('');
  return outcomes;
}

/** After any student import: finish the courses and import the waiting students again (`after(run)`); its state for CourseOutcomes. */
export function useFinishCourses() {
  const [busy, setBusy] = useState('');
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const after = useCallback(async (run: ImportRun | null | undefined) => {
    // rule-policy: technical axcelerate-course-sides 2026-12-05 owner (AXCELERATE-COURSE-SIDES): the student import finishes the courses of the sides its students need; wording and flow only, no configurable value.
    if (!run || run.status !== 'done' || !run.entities.includes('students') || run.cursor?.check) return;
    setOutcomes([]);
    try { setOutcomes(await finishAfterStudents(run, setBusy)); }
    catch (e) { setOutcomes([{ text: `The courses were not finished: ${e instanceof Error ? e.message : 'the setup stopped.'} Finish them in the Import centre (Courses).`, problems: [], stopped: true }]); }
    finally { setBusy(''); }
  }, []);
  return { busy, outcomes, after };
}
