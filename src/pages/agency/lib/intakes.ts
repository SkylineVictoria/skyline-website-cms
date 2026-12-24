// The intakes of a course for the enrolment form (INT-01). The database lists the intakes running today and the next one per study
// load (earliest first) with the label the form shows; for a course with no open intake it lists the fallback months instead
// (the next twelve, as before, made by the database: `fallback: true`, no id). Nothing here makes up a month or a year. The server
// checks the choice again when the draft is saved and when it is submitted.
import { supabase } from "@/pages/admin/lib/supabase";

export interface OpenIntake {
  id: string | null; courseId: string; startDate: string; endDate: string | null; name: string; display: string; fallback?: boolean; running?: boolean;
  /** JOIN-AT-UNIT (owner, 2026-11-20): one entry per upcoming start: the day the student joins (a unit start, or the intake's day one). */
  joinDate?: string; studyLoad?: "coe" | "voe"; unitCode?: string; unitName?: string; firstDay?: boolean; prereqFirst?: boolean; option?: string;
}

/** The dropdown value of an intake: its id, or its label for a fallback month (which has no intake row). */
export const intakeKey = (id: string | null | undefined, label: string | null | undefined, joinDate?: string | null) =>
  (id ? (joinDate ? `${id}@${joinDate}` : id) : label ? `month:${label}` : "");

export const dayText = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** COURSE-END-DATE: the real starts of a later course after the course before it ends (public.course_next_starts). */
export interface NextStart { intakeId: string | null; joinDate: string; startsOn: string; endsOn: string | null; gapDays: number; studyLoad: "coe" | "voe"; unit: string | null; suggested: boolean }
export interface NextStarts { code: string; after: string; suggestedDays: number; minDays: number; weeks: number | null; starts: NextStart[]; suggested: string | null; message: string | null; staff?: boolean; previous?: string | null; previousEnd?: string | null }
export async function nextStarts(courseId: string, side: "coe" | "voe", after: string): Promise<NextStarts> {
  const { data, error } = await supabase.rpc("course_next_starts", { p_course: courseId, p_side: side, p_after: after });
  if (error) throw new Error("The starts could not be loaded. Check your connection and try again.");
  return data as NextStarts;
}
export interface EndPreview { start: string | null; end: string | null; weeks: number | null; block: string | null; note: string | null }
/** The course end date of a start: the start plus the course's weeks, then the next Monday (public.course_end_preview). */
export async function courseEndPreview(courseId: string, start: string, kind: "coe" | "voe"): Promise<EndPreview | null> {
  const { data, error } = await supabase.rpc("course_end_preview", { p_course: courseId, p_start: start, p_kind: kind });
  if (error) throw new Error("The course end date could not be worked out. Check your connection and try again.");
  return data as EndPreview | null;
}

const cache = new Map<string, Promise<OpenIntake[]>>();
/** Drops a course's cached list (an intake was just added), so the next load asks the database again. */
export const forgetIntakes = (courseId: string) => { cache.delete(courseId.trim()); };
/** FRESH-STARTS (owner 2026-12-08): every course's list is asked again (the wizard's course step opens), so a change in the LMS shows without a page reload. */
export const forgetAllIntakes = () => { cache.clear(); };
/** Open intakes of a course (its CMS id, or its slug for the static course list). Cached per page load; a failure is not cached. */
export function openIntakes(courseId: string): Promise<OpenIntake[]> {
  const key = courseId.trim();
  if (!key) return Promise.resolve([]);
  if (!cache.has(key)) {
    const request = (async () => {
      const { data, error } = await supabase.rpc("course_join_options", { p_course: key });
      if (error) throw new Error("The intakes could not be loaded. Check your connection and try again.");
      return (data ?? []) as OpenIntake[];
    })();
    request.catch(() => cache.delete(key));
    cache.set(key, request);
  }
  return cache.get(key)!;
}
