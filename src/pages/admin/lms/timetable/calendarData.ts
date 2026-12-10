// Data for LMS > Timetable views (migration 20261119061533_admin_class_calendar; Admins and RTO Managers).
import { supabase } from "@/pages/admin/lib/supabase";
import { tentativeIds } from "@/pages/admin/lib/tentative";

export interface CalClass {
  id: string; date: string; start: string; end: string; type: string; status: string;
  batchId: string; batch: string; intakeId: string; intakeStart: string; intakeEnd: string | null;
  courseId: string; courseCode: string; courseName: string; unitId: string | null; unitCode: string | null; unitName: string | null;
  roomId: string | null; room: string | null; campus: string | null; trainers: { id: string; name: string }[];
  students: number; attendance: string | null;
  /** A class of the course's Prerequisite class (late joiners' prerequisite units), with its students listed. */
  prerequisite?: boolean; studentList?: { id: string; name: string; email: string | null }[];
  /** SOFT-HOLD-UI: a class of an empty CoE / VoE batch (holds no room or trainer), from resource_calendar. */
  tentative?: boolean;
}
export interface CalFilter { courseId?: string; intakeId?: string; batchId?: string; staffId?: string; roomId?: string; studentId?: string }
export interface CalPeople {
  courses: { id: string; code: string; name: string }[];
  intakes: { id: string; courseId: string; startDate: string; endDate: string | null; status: string }[];
  batches: { id: string; name: string; intakeId: string }[];
  trainers: { id: string; name: string }[];
  rooms: { id: string; name: string; campus: string | null }[];
  students: { id: string; name: string; email: string | null }[];
}
export interface ClassStudent { id: string; name: string; email: string | null; joined: string | null; carryOver: boolean; prereqFirst: boolean; status: string; mark: string | null }

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}
export async function loadCalendar(from: string, to: string, filter: CalFilter = {}) {
  const p = { p_from: from, p_to: to, p_filter: Object.fromEntries(Object.entries(filter).filter(([, v]) => v)) };
  // SOFT-HOLD-UI (owner, 2026-12-07): admin_class_calendar has no soft flag; resource_calendar's `tentative` marks the same classes by id.
  // rule-policy: technical soft-hold-ui 2026-12-07 owner (SOFT-HOLD-UI): display of the database's soft flag; no configurable value.
  const [main, pre, soft] = await Promise.all([call<CalClass[]>("admin_class_calendar", p), call<CalClass[]>("admin_prereq_sessions", p).catch(() => [] as CalClass[]),
    tentativeIds(from, to).catch(() => new Set<string>())]);
  return [...main.map((c) => (soft.has(c.id) ? { ...c, tentative: true } : c)), ...pre].sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}
export const loadPeople = () => call<CalPeople>("admin_calendar_people", {});
export const loadClassStudents = (id: string) => call<ClassStudent[]>("admin_class_session_students", { p_session: id });

/** A steady colour per course (the same course is the same colour in every view). */
const PALETTE = [
  "bg-sky-100 text-sky-900 border-sky-300", "bg-amber-100 text-amber-900 border-amber-300", "bg-emerald-100 text-emerald-900 border-emerald-300",
  "bg-violet-100 text-violet-900 border-violet-300", "bg-rose-100 text-rose-900 border-rose-300", "bg-teal-100 text-teal-900 border-teal-300",
  "bg-orange-100 text-orange-900 border-orange-300", "bg-indigo-100 text-indigo-900 border-indigo-300",
];
const hash = (s: string) => [...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
export const courseColour = (courseId: string) => PALETTE[hash(courseId) % PALETTE.length];

/** Two classes of the same trainer (or room) on the same day whose times overlap. */
// SOFT-HOLD-UI: a tentative class holds no room or trainer, so it never clashes.
export const overlaps = (a: CalClass, b: CalClass) => a.id !== b.id && !a.tentative && !b.tentative && a.date === b.date && a.start < b.end && b.start < a.end;
export const trainerNames = (c: CalClass) => (c.trainers.length ? c.trainers.map((t) => t.name).join(", ") : "No trainer");
