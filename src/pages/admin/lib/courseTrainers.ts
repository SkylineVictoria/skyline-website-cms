// COURSE-TRAINERS (owner, 2026-12-08, step 1 of resource links): a course has many trainers; a trainer teaches the whole course and can
// teach many courses. Read and written only through the database (course_trainers_* / staff_courses_*, Admin / RTO Manager); the nightly
// history refresh fills "suggested" rows and never changes confirmed or removed ones.
// rule-policy: technical course-trainers 2026-12-08 owner (COURSE-TRAINERS): display and calls of the course trainer RPCs; no configurable value.
import { useEffect, useState } from "react";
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
/** TRAINER-COURSES-ON-COURSE-ADD: the qualifications read from the person's documents, with the Skyline course each matches. */
/** TRAINER-MATRIX: per course the trainer matrix touches, its active core units and the ones not covered (matrix + certificates). */
export interface MatrixCourse { courseId: string; code: string; title: string; core: number; missing: string[] | null; linked: CtStatus | null }
/** TRAINER-QUALS-TGA: a code on their documents with what training.gov.au says (found null = not answered yet). */
export interface HeldCode { code: string; found: boolean | null; kind: string | null; title: string | null; status: string | null; supersededBy: string | null; equivalent: boolean | null; qualification: boolean }
export interface HeldQualifications { held?: HeldCode[]; tgaPending?: number; matrixUnits?: number; matrix?: MatrixCourse[]; tae: string | null; units: number; qualifications: { code: string; courseId: string | null; courseTitle: string | null; linked: CtStatus | null }[] }
export const staffHeldQualifications = (staff: string) => call<HeldQualifications>("staff_held_qualifications", { p_staff: staff });
/** TRAINER-QUALS-TGA: stores the training.gov.au answers that arrived and asks about this person's missing codes. */
export const staffTgaRefresh = (staff: string) => call<{ pending: number }>("staff_tga_refresh", { p_staff: staff });
/** TRAINER-QUALS-TGA: the person's held qualifications, read again a few times while training.gov.au answers are on their way. */
// rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): reads again up to 5 times, 4 s apart; display only, no configurable value.
export function useHeldQualifications(staff: string | null | undefined, version: unknown = null): HeldQualifications | null {
  const [held, setHeld] = useState<HeldQualifications | null>(null);
  useEffect(() => {
    if (!staff) { setHeld(null); return; }
    let live = true; let timer: ReturnType<typeof setTimeout> | undefined;
    const read = (left: number) => {
      staffHeldQualifications(staff).then((h) => {
        if (!live) return;
        setHeld(h);
        if ((h?.tgaPending ?? 0) > 0 && left > 0) timer = setTimeout(() => { staffTgaRefresh(staff).catch(() => undefined).finally(() => read(left - 1)); }, 4000);
      }, () => { if (live) setHeld(null); });
    };
    staffTgaRefresh(staff).catch(() => undefined).finally(() => read(5));
    return () => { live = false; if (timer) clearTimeout(timer); };
  }, [staff, version]);
  return held;
}
/** TRAINER-QUALS-TGA: "Superseded by TAE40122 (equivalent)" and the like, for a held code. */
export function heldStatusText(h: HeldCode): string {
  if (h.found === null) return "Checking training.gov.au…";
  if (!h.found) return "Not found on training.gov.au";
  const by = h.supersededBy ? ` by ${h.supersededBy}${h.equivalent === true ? " (equivalent)" : h.equivalent === false ? " (not equivalent)" : ""}` : "";
  // rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): status text; display only, no configurable value.
  return `${h.status ?? "Status unknown"}${/superseded/i.test(h.status ?? "") ? by : ""}`;
}
export const staffCoursesGet = (staff: string) => call<StaffCourse[]>("staff_courses_get", { p_staff: staff }).then((r) => r ?? []);
export const staffCoursesSet = (staff: string, courses: string[], source: "manual" | "onboarding" = "manual") =>
  call<StaffCourse[]>("staff_courses_set", { p_staff: staff, p_courses: courses, p_source: source }).then((r) => r ?? []);

/** A course's trainers, read once per course for the trainer pickers (empty on any error: pickers never wait or block on it). */
const rankCache = new Map<string, Promise<CourseTrainer[]>>();
export function courseTrainersCached(course: string | null | undefined): Promise<CourseTrainer[]> {
  if (!course) return Promise.resolve([]);
  if (!rankCache.has(course)) rankCache.set(course, courseTrainersList(course).catch(() => []));
  return rankCache.get(course)!;
}
const trainerListeners = new Set<() => void>();
/** Drops the cached list (after a change) and lets open trainer pickers read it again. */
export const forgetCourseTrainers = (course?: string) => { if (course) rankCache.delete(course); else rankCache.clear(); trainerListeners.forEach((f) => f()); };
/** COURSE-LINK-ON-PICK (owner 2026-12-08: "When we select trainor we must pick course for him"): a trainer picked for a class who is not
 *  one of the course's trainers is added to the course (confirmed, course_trainers_set), so the course and trainer are always linked. */
// rule-policy: technical course-link-on-pick 2026-12-08 owner (COURSE-LINK-ON-PICK): links the picked trainer to the course; no configurable value.
// COURSE-TRAINERS-ONLY (owner 2026-12-09: "don't allow any other trainer for that course") replaces COURSE-LINK-ON-PICK: picking a trainer
// no longer links them to the course; the pickers offer the course's trainers only and the database refuses anyone else.
export async function addTrainerToCourse(_ref: CourseRef | undefined, _staffId: string, _list: CourseTrainer[]): Promise<void> {
  void _ref; void _staffId; void _list;
}

/** Picker order (owner, 2026-12-08): this course's trainers first (main, confirmed, suggested), then everyone else; nobody is hidden. */
export function orderByCourse<T extends { id: string }>(list: T[], trainers: CourseTrainer[]): { mine: (T & { ct: CourseTrainer })[]; others: T[] } {
  // COURSE-TRAINERS-ONLY: only confirmed course trainers count as the course's.
  const rank = new Map(trainers.filter((t) => t.status === "confirmed").map((t) => [t.staffId, t]));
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
  const [version, setVersion] = useState(0);
  useEffect(() => { const f = () => setVersion((v) => v + 1); trainerListeners.add(f); return () => { trainerListeners.delete(f); }; }, []);
  const key = `${ref?.courseId ?? ""}|${ref?.batchId ?? ""}|${ref?.unitBatchId ?? ""}|${ref?.courseUnitId ?? ""}|${version}`;
  useEffect(() => {
    let live = true;
    void resolveCourse(ref).then((c) => courseTrainersCached(c)).then((l) => { if (live) setList(l); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the ref's ids are the key
  }, [key]);
  return list;
}
// AUTO-TRAINER (owner, 2026-12-08): weekly teaching limits and this week's hours, and the free trainers of a course for a class.
// rule-policy: technical auto-trainer 2026-12-08 owner (AUTO-TRAINER): display and calls of the workload RPCs; the limit is per trainer in the database.
export interface WeekHours { staffId: string; weekHours: number; maxHours: number; isDefault: boolean }
export interface TrainerCandidate { staffId: string; name: string; tier: number; weekHours: number; maxHours: number }
export const trainersWeekHours = (staff: string[], date: string | null = null) => call<WeekHours[]>("trainers_week_hours", { p_staff: staff, p_date: date }).then((r) => r ?? []);
export const trainerWorkloadSet = (staff: string, hours: number) => call<WeekHours>("trainer_workload_set", { p_staff: staff, p_hours: hours });
export const courseTrainerCandidates = (course: string, date: string, start: string, end: string) =>
  call<TrainerCandidate[]>("course_trainer_candidates", { p_course: course, p_date: date, p_start: start, p_end: end }).then((r) => r ?? []);
export const hoursText = (h: { weekHours: number; maxHours: number } | undefined) => (h ? `${fmtHours(h.weekHours)} / ${fmtHours(h.maxHours)} h` : "");
const fmtHours = (n: number) => String(Math.round(Number(n) * 10) / 10);
/** This week's hours and limits of some trainers ({} until read, or on any error). */
export function useTrainerHours(ids: string[], date: string | null = null): Record<string, WeekHours> {
  const [map, setMap] = useState<Record<string, WeekHours>>({});
  const key = [...new Set(ids)].sort().join(",") + "|" + (date ?? "");
  useEffect(() => {
    let live = true;
    const list = key.split("|")[0].split(",").filter(Boolean);
    if (!list.length) { setMap({}); return; }
    trainersWeekHours(list, date).then((r) => { if (live) setMap(Object.fromEntries(r.map((x) => [x.staffId, x]))); }).catch(() => { if (live) setMap({}); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the ids and date are the key
  }, [key]);
  return map;
}

export function splitTrainers<T extends { id: string }>(list: T[], course: CourseTrainer[], o: { all?: T[]; hours?: Record<string, WeekHours>; classHours?: number; freeIds?: Set<string> } = {}) {
  const inList = new Set(list.map((t) => t.id));
  const pool = [...list, ...(o.all ?? []).filter((t) => !inList.has(t.id))];
  const { mine, others } = orderByCourse(pool, course);
  const free: (T & { ct: CourseTrainer })[] = [], busy: (T & { ct: CourseTrainer; why: string })[] = [];
  for (const t of mine) {
    const hw = o.hours?.[t.id], over = !!hw && hw.weekHours + (o.classHours ?? 0) > hw.maxHours;
    const isFree = inList.has(t.id) && (!o.freeIds || o.freeIds.has(t.id));
    if (isFree && !over) free.push(t); else busy.push({ ...t, why: isFree ? "over hours" : "busy then" });
  }
  // COURSE-TRAINERS-ONLY: other trainers are not offered once the course is known (its trainer list read); unknown course: as before.
  return { free, busy, others: course.some((t) => t.status === "confirmed") ? [] : others.filter((t) => inList.has(t.id)) };
}
export const trainerTag = (t: CourseTrainer) => (t.isMain ? " ★ main trainer" : t.status === "suggested" ? " · suggested" : "");

// AUTO-TRAINER: the batch_resources_confirmed audit entry (batch_soft_sync) in words.
export interface ResourcesConfirmed {
  confirmed?: number; roomsSwapped?: number; trainersSwapped?: number;
  roomStillBusy?: string[]; trainerBusy?: string[]; roomStillBusyIds?: string[]; trainerBusyIds?: string[];
}
const n = (x: number | undefined, one: string, many: string) => `${x ?? 0} ${(x ?? 0) === 1 ? one : many}`;

/** The one-line summary (also used by the audit log list). */
export function resourcesConfirmedText(r: ResourcesConfirmed): string {
  const fix = (r.roomStillBusy?.length ?? 0) + (r.trainerBusy?.length ?? 0);
  return `Booked when the first student joined: ${n(r.confirmed, "class", "classes")} · ${n(r.roomsSwapped, "room", "rooms")} moved · ${n(r.trainersSwapped, "trainer", "trainers")} replaced · ${fix} need${fix === 1 ? "s" : ""} a fix`;
}
