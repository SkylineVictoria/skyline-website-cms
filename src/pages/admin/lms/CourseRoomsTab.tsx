// COURSE-ROOMS-MANY (owner 2026-12-09: "Show trainor and room screen here"): the course's Rooms tab, one tick list of active rooms by location.
// Tick = the room is one of the course's rooms (each tick saves at once, course_rooms_set), the star = the main room; the room's location is
// linked to the course (theory / practical by the location's kind). Course rooms come first in the room pickers.
// ADD-ROOMS-DRAWER (owner 2026-12-10: "add or remove must be allowed in trainers and rooms both, but an active course must have at least one
// trainer and room"): the tab lists the course's own rooms; "Add or remove rooms" opens a drawer of every active room by location; the last
// room cannot be unticked (the database also keeps a course without an active room paused, COURSE-NEEDS-STAFF).
// rule-policy: technical course-room-trainer 2026-12-09 owner (COURSE-ROOMS-MANY): display and course_rooms_set calls; no configurable value.
import { useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import CourseRoomsDrawer from "@/pages/admin/lms/CourseRoomsDrawer";
import { courseRooms, courseRoomsSet, useActiveRooms, useRoomVersion } from "@/pages/admin/lib/courseStaffChoice";
import { courseLocationsSet, forgetCourseLocations } from "@/pages/admin/lib/courseLocations";

const btn = "inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50";

export default function CourseRoomsTab({ courseId, canEdit }: { courseId: string; canEdit: boolean }) {
  const rooms = useActiveRooms();
  const version = useRoomVersion();
  const [mine, setMine] = useState<{ roomId: string; isMain: boolean }[] | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    let live = true;
    void courseRooms(courseId).then((r) => { if (!live) return; if (r === null) { setMine([]); setError("The course's rooms could not be read."); } else setMine(r); });
    return () => { live = false; };
  }, [courseId, version]);

  if (rooms === null || mine === null) return <LoadingState variant="list" rows={4} label="Loading rooms" />;
  const picked = mine.map((r) => r.roomId);
  const main = mine.find((r) => r.isMain)?.roomId ?? "";
  const save = async (ids: string[], mainId: string, linkRoom?: string) => {
    setBusy(true); setError("");
    try {
      await courseRoomsSet(courseId, ids, ids.includes(mainId) ? mainId : ids[0] ?? null);
      const room = linkRoom ? rooms.find((r) => r.id === linkRoom) : undefined;
      if (room) { await courseLocationsSet(courseId, room.locationId, room.kind === "practical" ? "practical" : "theory", "confirmed"); forgetCourseLocations(courseId); }
    } catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(false); }
  };
  // rule-policy: technical add-rooms-drawer 2026-12-10 owner (ADD-ROOMS-DRAWER): a course keeps at least one room; no configurable value.
  const toggle = (id: string) => {
    if (picked.includes(id) && picked.filter((x) => rooms.some((r) => r.id === x)).length <= 1 && rooms.some((r) => r.id === id)) { setError("A course needs at least one room: tick another room first, then untick this one."); return; }
    return picked.includes(id) ? save(picked.filter((x) => x !== id), main) : save([...picked, id], main || id, id);
  };

  const s = q.trim().toLowerCase();
  const shown = rooms.filter((r) => !s || `${r.name} ${r.location}`.toLowerCase().includes(s));
  const list = (items: typeof rooms) => [...new Set(items.map((r) => r.location))].sort((a, b) => a.localeCompare(b)).map((g) => <div key={g} className="border-b border-background-100 last:border-b-0">
        <h4 className="px-3 pt-2 text-xs font-semibold uppercase tracking-wide text-foreground-500">{g}</h4>
        <ul className="p-1">{items.filter((r) => r.location === g).sort((a, b) => a.name.localeCompare(b.name)).map((r) => {
          const on = picked.includes(r.id), isMain = on && main === r.id;
          return <li key={r.id} data-testid="course-room-row" className="flex flex-wrap items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-background-50">
            <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={on} disabled={!canEdit || busy} onChange={() => void toggle(r.id)} data-testid="course-room-tick" />
              <span className="min-w-0 flex-1"><span className="font-semibold text-foreground-950">{isMain ? <i className="ri-star-fill mr-1 text-amber-500" aria-label="Main room" /> : null}{r.name}</span>
      {/* // rule-policy: technical add-rooms-drawer 2026-12-10 owner (ADD-ROOMS-DRAWER): display and course_rooms_set calls; no configurable value. */}
                <span className="block text-xs text-foreground-600">{r.capacity ? `${r.capacity} seats` : "Seats not set"}{r.kind ? ` · ${r.kind}` : ""}</span></span>
            </label>
            {canEdit && on ? <button type="button" aria-pressed={isMain} disabled={busy || isMain} title={isMain ? "Main room" : "Make main room"}
              className={`${btn} border ${isMain ? "border-amber-400 bg-amber-50 text-amber-900" : "border-background-300 hover:bg-background-100"}`}
              onClick={() => void save(picked, r.id)}><i className={isMain ? "ri-star-fill text-amber-500" : "ri-star-line"} aria-hidden="true" />Main</button> : null}
          </li>; })}</ul>
      </div>);
  // the course's own rooms that are no longer active still show (so they can be taken off)
  const gone = mine.filter((m) => !rooms.some((r) => r.id === m.roomId));

  return <div className="space-y-3" data-testid="course-rooms">
    <p className="text-sm text-foreground-600">The rooms this course uses. The star marks the main room; the course&rsquo;s rooms are offered first when classes are booked. A course needs at least one room.
      {!picked.length ? <b className="text-amber-900"> No rooms yet.</b> : null}</p>
    {canEdit ? <button type="button" onClick={() => setAdding(true)} data-testid="course-rooms-add"
      className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700"><i className="ri-door-open-line" aria-hidden="true" />Add or remove rooms</button> : null}
    {adding ? <CourseRoomsDrawer courseId={courseId} canEdit={canEdit} onClose={() => { setAdding(false); setError(""); }} /> : null}
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    <div className="rounded-xl border border-background-300 bg-white">
      <label className="relative block border-b border-background-200"><span className="sr-only">Search rooms</span>
        <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-foreground-400" aria-hidden="true" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search rooms or locations" className="block w-full rounded-t-xl py-2 pl-9 pr-3 text-sm" /></label>
      {!rooms.length ? <p className="p-3 text-sm text-foreground-500">No active rooms. Add rooms (with seats) under Locations first.</p> : null}
      {gone.length ? <p className="border-b border-background-200 px-3 py-2 text-xs text-amber-900">{gone.length} of the course&rsquo;s rooms {gone.length === 1 ? "is" : "are"} no longer active.
        {canEdit ? <button type="button" className="ml-2 font-semibold underline" disabled={busy} onClick={() => void save(picked.filter((x) => rooms.some((r) => r.id === x)), main)}>Take off</button> : null}</p> : null}
      {list(shown.filter((r) => picked.includes(r.id)))}
      {!picked.length ? <p className="p-3 text-sm text-foreground-600">No rooms yet: use Add or remove rooms.</p> : null}
    </div>
  </div>;
}
