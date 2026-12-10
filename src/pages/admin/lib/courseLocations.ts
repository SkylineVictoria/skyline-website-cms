// COURSE-LOCATIONS (owner, 2026-12-08, step 2 of resource links): where a course's theory (and assessment) and practical classes are held.
// Read and written only through the database (course_locations_* / course_room_candidates, Admin / RTO Manager); the nightly history
// refresh fills "suggested" rows and never changes confirmed, removed or main.
// rule-policy: technical course-locations 2026-12-08 owner (COURSE-LOCATIONS): display and calls of the course location RPCs; no configurable value.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { resolveCourse, useCourseTrainers, type CourseRef, type CtSource, type CtStatus } from "@/pages/admin/lib/courseTrainers";

export type UseFor = "theory" | "practical";
export interface CourseLocation { locationId: string; name: string; kind: UseFor | null; active: boolean; rooms: number; status: CtStatus; isMain: boolean; classesHeld: number; lastUsed: string | null; source: CtSource }
export interface CourseLocations { courseId: string; practicalHours: boolean; theory: CourseLocation[]; practical: CourseLocation[]; warning?: string | null }
export interface LocationReview { courseId: string; code: string; title: string; theoryConfirmed: number; practicalConfirmed: number; suggested: number; practicalHours: boolean }
export interface RoomCandidate { roomId: string; name: string; locationId: string; locationName: string; tier: number }

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}
const EMPTY = (courseId: string): CourseLocations => ({ courseId, practicalHours: false, theory: [], practical: [] });
export const courseLocationsList = (course: string) => call<CourseLocations>("course_locations_list", { p_course: course }).then((r) => r ?? EMPTY(course));
export const courseLocationsSet = (course: string, location: string, useFor: UseFor, status: "confirmed" | "removed" | null, main: boolean | null = null) =>
  call<CourseLocations>("course_locations_set", { p_course: course, p_location: location, p_use_for: useFor, p_status: status, p_main: main }).then((r) => r ?? EMPTY(course));
export const courseLocationsReview = () => call<LocationReview[]>("course_locations_review").then((r) => r ?? []);
export const courseRoomCandidates = (course: string, sessionType: string, date: string, start: string, end: string, seats: number | null = null) =>
  call<RoomCandidate[]>("course_room_candidates", { p_course: course, p_session_type: sessionType, p_date: date, p_start: start, p_end: end, p_seats: seats }).then((r) => r ?? []);

/** "Theory ✓ · Practical –" for the courses list (practical shown as not needed when the course's units have no practical hours). */
export function locationsSummary(r: LocationReview | undefined): string {
  if (!r) return "";
  return `Theory ${r.theoryConfirmed ? "✓" : "–"} · Practical ${r.practicalConfirmed ? "✓" : r.practicalHours ? "–" : "not needed"}`;
}

const cache = new Map<string, Promise<CourseLocations>>();
export function courseLocationsCached(course: string | null | undefined): Promise<CourseLocations | null> {
  if (!course) return Promise.resolve(null);
  if (!cache.has(course)) cache.set(course, courseLocationsList(course).catch(() => EMPTY(course)));
  return cache.get(course)!;
}
const listeners = new Set<() => void>();
/** Drops the cached list (after a change) and lets open room pickers read it again. */
export function forgetCourseLocations(course?: string) { if (course) cache.delete(course); else cache.clear(); listeners.forEach((f) => f()); }

/** The locations of the course a room picker is for (null when unknown). */
export function useCourseLocations(ref: CourseRef | undefined): CourseLocations | null {
  const [list, setList] = useState<CourseLocations | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => { const f = () => setVersion((v) => v + 1); listeners.add(f); return () => { listeners.delete(f); }; }, []);
  const key = `${ref?.courseId ?? ""}|${ref?.batchId ?? ""}|${ref?.unitBatchId ?? ""}|${ref?.courseUnitId ?? ""}|${version}`;
  useEffect(() => {
    let live = true;
    void resolveCourse(ref).then((c) => courseLocationsCached(c)).then((l) => { if (live) setList(l); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the ref's ids are the key
  }, [key]);
  return list;
}

/** theory also covers assessment classes. */
export const kindOfClass = (sessionType: string | null | undefined): UseFor => (sessionType === "practical" ? "practical" : "theory");

/** Rooms ordered for a course's class: "This course's rooms" (main location, confirmed, suggested), "Other rooms of this kind", "Other rooms".
 *  Every room stays pickable (owner, 2026-12-08: never block other rooms). */
export function orderRooms<T extends { id: string; locationId?: string | null; kind?: string | null }>(list: T[], course: CourseLocations | null, useFor: UseFor) {
  const links = course ? course[useFor] : [];
  const tier = new Map(links.filter((l) => l.status !== "removed").map((l) => [l.locationId, l.status === "confirmed" ? (l.isMain ? 1 : 2) : 3]));
  const mine: (T & { tier: number })[] = [], kind: T[] = [], others: T[] = [];
  for (const r of list) {
    const t = r.locationId ? tier.get(r.locationId) : undefined;
    if (t) mine.push({ ...r, tier: t }); else if (r.kind === useFor) kind.push(r); else others.push(r);
  }
  mine.sort((a, b) => a.tier - b.tier);
  return { mine, kind, others };
}

// COURSE-ROOMS-ONLY / COURSE-ONLY-PICKS (owner 2026-12-08): the rooms and trainers chosen in Course setup: the confirmed ones, else the
// suggested ones; null when the course has none (everyone then).
// rule-policy: technical course-rooms-only 2026-12-08 owner (COURSE-ROOMS-ONLY): which rooms and trainers are offered; no configurable value.
function chosenIds<T>(links: T[], id: (x: T) => string, state: (x: T) => string): Set<string> | null {
  const sure = links.filter((x) => state(x) === "confirmed"), kept = links.filter((x) => state(x) !== "removed");
  const use = sure.length ? sure : kept;
  return use.length ? new Set(use.map(id)) : null;
}
/** The availability with only the course's chosen theory rooms and trainers (for Pick the week and Fill with AI). */
export function useCourseOnly<A extends { rooms: { id: string; locationId: string | null }[]; staff: { id: string }[] }>(av: A, ref: CourseRef | undefined): A {
  const trainers = useCourseTrainers(ref);
  const locs = useCourseLocations(ref);
  return useMemo(() => {
    const t = chosenIds(trainers, (x) => x.staffId, (x) => x.status);
    const l = chosenIds(locs?.theory ?? [], (x) => x.locationId, (x) => x.status);
    return { ...av, rooms: l ? av.rooms.filter((r) => !!r.locationId && l.has(r.locationId)) : av.rooms, staff: t ? av.staff.filter((x) => t.has(x.id)) : av.staff };
  }, [av, trainers, locs]);
}
/** COURSE-ROOMS-ONLY / COURSE-TRAINERS-ONLY: the course's chosen trainer ids and location ids (theory and practical); null = none chosen (everyone). */
export function useCourseChoice(ref: CourseRef | undefined): { trainers: Set<string> | null; places: Set<string> | null } {
  const trainers = useCourseTrainers(ref);
  const locs = useCourseLocations(ref);
  return useMemo(() => {
    const t = chosenIds(trainers, (x) => x.staffId, (x) => x.status);
    const th = chosenIds(locs?.theory ?? [], (x) => x.locationId, (x) => x.status), pr = chosenIds(locs?.practical ?? [], (x) => x.locationId, (x) => x.status);
    const places = th || pr ? new Set([...(th ?? []), ...(pr ?? [])]) : null;
    return { trainers: t, places };
  }, [trainers, locs]);
}
