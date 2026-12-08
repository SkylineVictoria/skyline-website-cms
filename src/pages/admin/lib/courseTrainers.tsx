// COURSE-TRAINERS (owner, 2026-12-08, step 1 of resource links): a course has many trainers; a trainer teaches the whole course and can
// teach many courses. Read and written only through the database (course_trainers_* / staff_courses_*, Admin / RTO Manager); the nightly
// history refresh fills "suggested" rows and never changes confirmed or removed ones.
// rule-policy: technical course-trainers 2026-12-08 owner (COURSE-TRAINERS): display and calls of the course trainer RPCs; no configurable value.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

export type CtStatus = "suggested" | "confirmed" | "removed";
export type CtSource = "axcelerate" | "skyline" | "manual" | "onboarding";
export interface CourseTrainer { staffId: string; name: string; email: string | null; staffStatus: string | null; status: CtStatus; isMain: boolean; classesTaught: number; lastTaught: string | null; source: CtSource }
export interface StaffCourse { courseId: string; code: string; title: string; status: CtStatus; isMain: boolean; classesTaught: number; lastTaught: string | null; source: CtSource }
export interface CourseReview { courseId: string; code: string; title: string; confirmed: number; suggested: number }

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}
export const courseTrainersList = (course: string) => call<{ courseId: string; trainers: CourseTrainer[] }>("course_trainers_list", { p_course: course }).then((r) => r?.trainers ?? []);
export const courseTrainersSet = (course: string, staff: string, status: "confirmed" | "removed" | null, main: boolean | null = null) =>
  call<{ courseId: string; trainers: CourseTrainer[] }>("course_trainers_set", { p_course: course, p_staff: staff, p_status: status, p_main: main }).then((r) => r?.trainers ?? []);
export const courseTrainersReview = () => call<CourseReview[]>("course_trainers_review").then((r) => r ?? []);
export const staffCoursesGet = (staff: string) => call<StaffCourse[]>("staff_courses_get", { p_staff: staff }).then((r) => r ?? []);
export const staffCoursesSet = (staff: string, courses: string[], source: "manual" | "onboarding" = "manual") =>
  call<StaffCourse[]>("staff_courses_set", { p_staff: staff, p_courses: courses, p_source: source }).then((r) => r ?? []);

const SOURCE: Record<CtSource, { label: string; tone: string }> = {
  axcelerate: { label: "aXcelerate", tone: "bg-sky-50 text-sky-800 ring-sky-200" },
  skyline: { label: "Skyline", tone: "bg-primary-50 text-primary-800 ring-primary-200" },
  manual: { label: "Manual", tone: "bg-background-100 text-foreground-700 ring-background-300" },
  onboarding: { label: "Onboarding", tone: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
};
export function SourceBadge({ source }: { source: CtSource }) {
  const s = SOURCE[source] ?? SOURCE.manual;
  return <span className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${s.tone}`}>{s.label}</span>;
}
export function SuggestedTag() {
  return <span className="inline-flex shrink-0 rounded-full border border-dashed border-amber-400 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900">Suggested</span>;
}

/** A course's trainers, read once per course for the trainer pickers (empty on any error: pickers never wait or block on it). */
const rankCache = new Map<string, Promise<CourseTrainer[]>>();
export function courseTrainersCached(course: string | null | undefined): Promise<CourseTrainer[]> {
  if (!course) return Promise.resolve([]);
  if (!rankCache.has(course)) rankCache.set(course, courseTrainersList(course).catch(() => []));
  return rankCache.get(course)!;
}
export const forgetCourseTrainers = (course?: string) => { if (course) rankCache.delete(course); else rankCache.clear(); };

/** Picker order (owner, 2026-12-08): this course's trainers first (main, confirmed, suggested), then everyone else; nobody is hidden. */
export function orderByCourse<T extends { id: string }>(list: T[], trainers: CourseTrainer[]): { mine: (T & { ct: CourseTrainer })[]; others: T[] } {
  const rank = new Map(trainers.filter((t) => t.status !== "removed").map((t) => [t.staffId, t]));
  const score = (t: CourseTrainer) => (t.isMain ? 0 : t.status === "confirmed" ? 1 : 2);
  const mine = list.filter((x) => rank.has(x.id)).map((x) => ({ ...x, ct: rank.get(x.id)! }))
    .sort((a, b) => score(a.ct) - score(b.ct) || b.ct.classesTaught - a.ct.classesTaught);
  return { mine, others: list.filter((x) => !rank.has(x.id)) };
}
/** Which course a picker is for: a course id, or a batch / unit batch whose course is read (Admin / RTO Manager can read batches). */
export interface CourseRef { courseId?: string | null; batchId?: string | null; unitBatchId?: string | null; courseUnitId?: string | null }
export async function resolveCourse(ref: CourseRef | undefined): Promise<string | null> {
  if (!ref) return null;
  if (ref.courseId) return ref.courseId;
  try {
    let batch = ref.batchId ?? null;
    if (!batch && ref.unitBatchId) { const { data } = await supabase.from("intake_batch_units").select("batch_id").eq("id", ref.unitBatchId).maybeSingle(); batch = (data as { batch_id?: string } | null)?.batch_id ?? null; }
    if (!batch && ref.courseUnitId) { const { data } = await supabase.from("cms_course_units").select("course_id").eq("id", ref.courseUnitId).maybeSingle(); return (data as { course_id?: string } | null)?.course_id ?? null; }
    if (!batch) return null;
    const { data } = await supabase.from("intake_batches").select("course_id").eq("id", batch).maybeSingle();
    return (data as { course_id?: string } | null)?.course_id ?? null;
  } catch { return null; }
}
/** The trainers of the course a picker is for ([] when unknown). */
export function useCourseTrainers(ref: CourseRef | undefined): CourseTrainer[] {
  const [list, setList] = useState<CourseTrainer[]>([]);
  const key = `${ref?.courseId ?? ""}|${ref?.batchId ?? ""}|${ref?.unitBatchId ?? ""}|${ref?.courseUnitId ?? ""}`;
  useEffect(() => {
    let live = true;
    void resolveCourse(ref).then((c) => courseTrainersCached(c)).then((l) => { if (live) setList(l); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the ref's ids are the key
  }, [key]);
  return list;
}
/** Picker options: "This course's trainers" first, then "Other trainers" (owner, 2026-12-08: never block picking other trainers). */
export function TrainerOptions<T extends { id: string; name: string }>({ list, course, extra }: { list: T[]; course: CourseTrainer[]; extra?: (t: T) => { suffix?: string; title?: string } }) {
  const { mine, others } = orderByCourse(list, course);
  const opt = (t: T, tag = "") => { const x = extra?.(t) ?? {}; return <option key={t.id} value={t.id} title={x.title}>{t.name}{tag}{x.suffix ?? ""}</option>; };
  if (!mine.length) return <>{list.map((t) => opt(t))}</>;
  return <><optgroup label="This course's trainers">{mine.map((t) => opt(t, trainerTag(t.ct)))}</optgroup>
    {others.length ? <optgroup label="Other trainers">{others.map((t) => opt(t))}</optgroup> : null}</>;
}
export const trainerTag = (t: CourseTrainer) => (t.isMain ? " ★ main trainer" : t.status === "suggested" ? " · suggested" : "");

/** Searchable checklist of courses; `suggested` ids show a Suggested tag. */
export function CoursesMultiSelect({ courses, value, onChange, suggested = [], disabled }: {
  courses: { id: string; code: string; name: string }[]; value: string[]; onChange: (ids: string[]) => void; suggested?: string[]; disabled?: boolean;
}) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s ? courses.filter((c) => `${c.code} ${c.name}`.toLowerCase().includes(s)) : courses;
    return [...list].sort((a, b) => Number(!value.includes(a.id)) - Number(!value.includes(b.id)) || a.code.localeCompare(b.code));
  }, [courses, q, value]);
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return <div className="rounded-xl border border-background-300 bg-white" data-testid="courses-multiselect">
    <label className="relative block border-b border-background-200"><span className="sr-only">Search courses</span>
      <i className="ri-search-line absolute left-3 top-2.5 text-foreground-400" aria-hidden="true" />
      <input value={q} onChange={(e) => setQ(e.target.value)} disabled={disabled} placeholder="Search code or name" className="w-full rounded-t-xl bg-transparent py-2 pl-9 pr-2 text-sm focus:outline-none" /></label>
    <ul className="max-h-60 overflow-auto p-1">
      {shown.length ? shown.map((c) => <li key={c.id}><label className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-background-100">
        <input type="checkbox" className="mt-0.5" checked={value.includes(c.id)} disabled={disabled} onChange={() => toggle(c.id)} />
        <span className="min-w-0 flex-1"><b className="text-foreground-950">{c.code}</b> <span className="text-foreground-600">{c.name}</span></span>
        {suggested.includes(c.id) ? <SuggestedTag /> : null}</label></li>)
        : <li className="px-2 py-3 text-center text-xs text-foreground-500">No matching courses</li>}
    </ul>
    <p className="border-t border-background-200 px-3 py-1.5 text-xs text-foreground-500">{value.length ? `${value.length} selected` : "None selected (optional)"}</p>
  </div>;
}
