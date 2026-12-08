// COURSE-LOCATIONS (owner, 2026-12-08): room picker options for a course's class (logic in courseLocations.ts).
// rule-policy: technical course-locations 2026-12-08 owner (COURSE-LOCATIONS): display only; no configurable value.
import { orderRooms, type CourseLocations, type UseFor } from "@/pages/admin/lib/courseLocations";

export function RoomOptions<T extends { id: string; name: string; locationId?: string | null; kind?: string | null }>({ list, course, useFor, extra }: {
  list: T[]; course: CourseLocations | null; useFor: UseFor; extra?: (r: T) => { suffix?: string; title?: string } }) {
  const { mine, kind, others } = orderRooms(list, course, useFor);
  const opt = (r: T, tag = "") => { const x = extra?.(r) ?? {}; return <option key={r.id} value={r.id} title={x.title}>{r.name}{tag}{x.suffix ?? ""}</option>; };
  // COURSE-ROOMS-ONLY (owner 2026-12-08: "For rooms we are selecting in course wizard so allow only selected rooms only"): when the course
  // has locations of this kind (Course setup), only their rooms are listed: the confirmed ones, else the suggested ones; no other room.
  // rule-policy: technical course-rooms-only 2026-12-08 owner (COURSE-ROOMS-ONLY): which rooms a picker lists; no configurable value.
  const links = (course?.[useFor] ?? []).filter((l) => l.status !== "removed");
  const sure = links.some((l) => l.status === "confirmed");
  // rule-policy: technical course-rooms-only 2026-12-08 owner (COURSE-ROOMS-ONLY): confirmed locations win over suggested ones; no configurable value.
  if (links.length) {
    const own = mine.filter((r) => (sure ? r.tier <= 2 : true));
    if (!own.length) return <option value="" disabled>None of this course's rooms is free then</option>;
    return <optgroup label="This course's rooms">{own.map((r) => opt(r, r.tier === 1 ? " ★ main location" : r.tier === 3 ? " · suggested" : ""))}</optgroup>;
  }
  if (!mine.length && !kind.length) return <>{list.map((r) => opt(r))}</>;
  return <>
    {mine.length ? <optgroup label="This course's rooms">{mine.map((r) => opt(r, r.tier === 1 ? " ★ main location" : r.tier === 3 ? " · suggested" : ""))}</optgroup> : null}
    {kind.length ? <optgroup label="Other rooms of this kind">{kind.map((r) => opt(r))}</optgroup> : null}
    {others.length ? <optgroup label="Other rooms">{others.map((r) => opt(r))}</optgroup> : null}
  </>;
}
