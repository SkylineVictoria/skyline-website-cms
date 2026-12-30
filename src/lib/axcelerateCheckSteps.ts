// AXCELERATE-STUDENT-WIZARD (owner 2026-12-10: "inside student import create wizard to check one step at time and either import or fix";
// "for one student and 5 both"). The steps a student goes through before import, in the order the import needs them, and which step each
// problem of the check before import (axcelerate_precheck_student) belongs to. Shared by the students table and the wizard.
import { brandText } from "./brandText";
import type { PrecheckProblem, StudentResult } from '@/lib/axcelerateImport';

// rule-policy: technical axcelerate-student-wizard 2026-12-10 owner (AXCELERATE-STUDENT-WIZARD): the check's problem kinds as ordered steps; wording and grouping only, no configurable value.
export type CheckStep = 'student' | 'side' | 'course' | 'units' | 'campus' | 'class' | 'rooms' | 'calendars' | 'batch';
export const CHECK_STEPS: { id: CheckStep; title: string; icon: string; what: string }[] = [
  { id: 'student', title: 'Student details', icon: 'ri-user-line', what: brandText('Not a duplicate of a Skyline student, with the AVETMISS details the import needs (the USI is asked later).') },
  { id: 'side', title: 'Side (CoE / VoE)', icon: 'ri-passport-line', what: 'The side comes from the visa: Student Visa = CoE, any other = VoE. It decides the calendar and the batch.' },
  { id: 'course', title: 'Course', icon: 'ri-book-2-line', what: brandText('The course of the enrolment is in Skyline.') },
  { id: 'units', title: 'Units', icon: 'ri-stack-line', what: brandText('Every unit the student is enrolled in is in the Skyline course, so their results have somewhere to go.') },
  { id: 'campus', title: 'Campus', icon: 'ri-map-pin-line', what: brandText("The class's campus is in Skyline with its AVETMISS location ID.") },
  { id: 'class', title: 'Class', icon: 'ri-team-line', what: 'The class can be brought in: it has a start date and its hours match the master calendar.' },
  { id: 'rooms', title: 'Rooms and trainers', icon: 'ri-door-open-line', what: brandText("The class's room and trainer are in Skyline.") },
  { id: 'calendars', title: 'Calendars', icon: 'ri-calendar-2-line', what: "The side's master and weekly calendar (and the PreReq ones when the course needs them)." },
  { id: 'batch', title: 'Batch seat', icon: 'ri-armchair-line', what: 'An active Regular batch on the side with a free seat (and a PreReq batch when needed).' },
];
/** The Import centre step drawer that fixes a check step. */
export const FIX_STEP: Partial<Record<CheckStep, string>> = { course: 'courses', units: 'courses', campus: 'campuses', rooms: 'rooms', calendars: 'weekly', batch: 'batches' };

/** The check steps one problem belongs to (a calendar problem naming neither part is both master and weekly: one step). */
export function stepsOf(p: PrecheckProblem): CheckStep[] {
  if (p.area === 'course') return ['course'];
  if (p.area === 'units') return ['units'];
  if (p.area === 'batch') return ['batch'];
  if (p.area === 'calendar') return ['calendars'];
  if (p.area === 'side') return ['side'];
  if (p.area === 'avetmiss' || p.area === 'student') return ['student'];
  if (/campus|location/i.test(p.problem)) return ['campus'];
  if (/\broom|trainer/i.test(p.problem)) return ['rooms'];
  return ['class'];
}
/** Every problem of one checked student. */
export const problemsOf = (r?: Pick<StudentResult, 'check'> | null) => [...(r?.check?.problems ?? []), ...(r?.check?.qualifications ?? []).flatMap((q) => q.problems ?? [])];
/** One student's problems grouped by step. */
export function problemsByStep(r?: Pick<StudentResult, 'check'> | null): Record<CheckStep, PrecheckProblem[]> {
  const out = Object.fromEntries(CHECK_STEPS.map((s) => [s.id, [] as PrecheckProblem[]])) as Record<CheckStep, PrecheckProblem[]>;
  for (const p of problemsOf(r)) for (const s of stepsOf(p)) out[s].push(p);
  return out;
}
