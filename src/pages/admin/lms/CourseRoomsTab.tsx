// COURSE-ROOMS-MANY (owner 2026-12-09: "Show trainor and room screen here"): the course's Rooms tab, one tick list of active rooms by location.
// Ticking saves at once (course_rooms_set); the star picks the main room. A room ticked here also has its location (theory / practical)
// linked to the course (theory / practical by the location's kind). Course rooms come first in the room pickers.
// ADD-ROOMS-DRAWER (owner 2026-12-10): "Add or remove rooms" opens a drawer of every active room by location; the last
// room cannot be unticked (the database also keeps a course without an active room paused, COURSE-NEEDS-STAFF).
// ROOMS-SEPARATE (owner 2026-12-18: "dont mix theory and practical screen. they should be seprate as main screen", then "Yes fix these 2
// also"): the tab shows Theory rooms and Practical rooms as separate sections, each with its own drawer (CourseRoomsDrawer `only`); a room
// used for both shows in both. Unticking a room here takes it off that kind only (course_room_use_set).
// rule-policy: technical rooms-separate 2026-12-18 owner (ROOMS-SEPARATE): display only; course_room_use_set / course_rooms_set as before; no configurable value.
import { useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import CourseRoomsDrawer from "@/pages/admin/lms/CourseRoomsDrawer";
import { courseRoomUseSet, courseRooms, courseRoomsSet, useActiveRooms, useRoomVersion, type RoomUse } from "@/pages/admin/lib/courseStaffChoice";
import { forgetCourseLocations } from "@/pages/admin/lib/courseLocations";

const btn = "inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50";
type Kind = "theory" | "practical";
const LABEL: Record<Kind, string> = { theory: "Theory rooms", practical: "Practical rooms" };

export default function CourseRoomsTab({ courseId, canEdit }: { courseId: string; canEdit: boolean }) {
  const rooms = useActiveRooms();
  const version = useRoomVersion();
  const [mine, setMine] = useState<{ roomId: string; isMain: boolean; use: RoomUse }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [drawer, setDrawer] = useState<Kind | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    void courseRooms(courseId).then((r) => { if (!live) return; if (r === null) { setMine([]); setError("The course's rooms could not be read."); } else setMine(r); });
    return () => { live = false; };
  }, [courseId, version, reload]);

  if (rooms === null || mine === null) return <LoadingState variant="list" rows={4} label="Loading rooms" />;
  const main = mine.find((r) => r.isMain)?.roomId ?? "";
  const has = (u: RoomUse, k: Kind) => u === "both" || u === k;
  const activeMine = mine.filter((m) => rooms.some((r) => r.id === m.roomId));
  const run = async (f: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await f(); forgetCourseLocations(courseId); setReload((n) => n + 1); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(false); }
  };
  // rule-policy: technical add-rooms-drawer 2026-12-10 owner (ADD-ROOMS-DRAWER): a course keeps at least one room; no configurable value.
  const takeOff = (id: string, k: Kind, u: RoomUse) => {
    const t = k === "theory" ? false : has(u, "theory"), p = k === "practical" ? false : has(u, "practical");
    // rule-policy: technical rooms-separate 2026-12-18 owner (ROOMS-SEPARATE): display only; no configurable value.
    if (!t && !p && activeMine.length <= 1 && activeMine[0]?.roomId === id) { setError("A course needs at least one room: add another room first, then take this one off."); return; }
    void run(() => courseRoomUseSet(courseId, id, t, p));
  };
  const makeMain = (id: string) => void run(() => courseRoomsSet(courseId, mine.map((r) => r.roomId), id));
  const gone = mine.filter((m) => !rooms.some((r) => r.id === m.roomId));

  const section = (k: Kind) => {
    const list = activeMine.filter((m) => has(m.use, k)).map((m) => ({ m, r: rooms.find((x) => x.id === m.roomId)! }))
      .sort((a, b) => a.r.location.localeCompare(b.r.location) || a.r.name.localeCompare(b.r.name));
    return <section className="rounded-xl border border-background-300 bg-white" data-testid={`course-rooms-${k}`}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-background-200 px-3 py-2">
        <h3 className="text-sm font-semibold text-foreground-950">{LABEL[k]} <span className="font-normal text-foreground-500">({list.length})</span></h3>
        {canEdit ? <button type="button" onClick={() => setDrawer(k)} data-testid={`course-rooms-add-${k}`}
          className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700"><i className="ri-door-open-line" aria-hidden="true" />Add or remove {k} rooms</button> : null}
      </header>
      {!list.length ? <p className="p-3 text-sm text-foreground-600">No {k} rooms yet{canEdit ? `: use Add or remove ${k} rooms.` : "."}</p> : <ul className="p-1">{list.map(({ m, r }) => {
        const isMain = main === r.id;
        return <li key={r.id} data-testid="course-room-row" className="flex flex-wrap items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-background-50">
          <span className="min-w-0 flex-1 text-sm"><span className="font-semibold text-foreground-950">{isMain ? <i className="ri-star-fill mr-1 text-amber-500" aria-label="Main room" /> : null}{r.name}</span>
            {/* // rule-policy: technical rooms-separate 2026-12-18 owner (ROOMS-SEPARATE): display only; no configurable value. */}
            <span className="block text-xs text-foreground-600">{r.location} · {r.capacity ? `${r.capacity} seats` : "Seats not set"}{m.use === "both" ? " · also used for " + (k === "theory" ? "practical" : "theory") : ""}</span></span>
          {canEdit ? <button type="button" aria-pressed={isMain} disabled={busy || isMain} title={isMain ? "Main room" : "Make main room"}
            className={`${btn} border ${isMain ? "border-amber-400 bg-amber-50 text-amber-900" : "border-background-300 hover:bg-background-100"}`}
            onClick={() => makeMain(r.id)}><i className={isMain ? "ri-star-fill text-amber-500" : "ri-star-line"} aria-hidden="true" />Main</button> : null}
          {canEdit ? <button type="button" disabled={busy} className={`${btn} border border-background-300 hover:bg-background-100`} onClick={() => takeOff(r.id, k, m.use)}
            data-testid="course-room-off"><i className="ri-close-line" aria-hidden="true" />Take off</button> : null}
        </li>; })}</ul>}
    </section>;
  };

  return <div className="space-y-3" data-testid="course-rooms">
    <p className="text-sm text-foreground-600">The rooms this course uses, theory and practical separately. The star marks the main room; the course&rsquo;s rooms are offered first when classes are booked. A course needs at least one room.
      {/* // rule-policy: technical rooms-separate 2026-12-18 owner (ROOMS-SEPARATE): display only; no configurable value. */}
      {!activeMine.length ? <b className="text-amber-900"> No rooms yet.</b> : null}</p>
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    {gone.length ? <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{gone.length} of the course&rsquo;s rooms {gone.length === 1 ? "is" : "are"} no longer active.
      {/* // rule-policy: technical rooms-separate 2026-12-18 owner (ROOMS-SEPARATE): display only; no configurable value. */}
      {canEdit ? <button type="button" className="ml-2 font-semibold underline" disabled={busy} onClick={() => void run(() => courseRoomsSet(courseId, activeMine.map((m) => m.roomId), activeMine.some((m) => m.roomId === main) ? main : activeMine[0]?.roomId ?? null))}>Take off</button> : null}</p> : null}
    {!rooms.length ? <p className="text-sm text-foreground-500">No active rooms. Add rooms (with seats) under Locations first.</p> : null}
    {section("theory")}
    {section("practical")}
    {drawer ? <CourseRoomsDrawer courseId={courseId} canEdit={canEdit} only={drawer} onClose={() => { setDrawer(null); setError(""); setReload((n) => n + 1); }} /> : null}
  </div>;
}
