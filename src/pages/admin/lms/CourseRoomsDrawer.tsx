// ROOMS-BY-LOCATION (owner 2026-12-10: "show locations and rooms combined so it's easy to look at, and its status too"): the course's
// "Rooms for this course" drawer lists every location with all its rooms and each room's status (Active / Inactive). Tick an active room
// to let the course use it, untick to take it off (each tick saves at once, course_rooms_set; the room's location is linked to the course);
// an inactive room can't be ticked, only taken off. A course keeps at least one room (ADD-ROOMS-DRAWER). Opened from the course's Rooms
// tab and from a batch's Step 1 in Cohorts.
// rule-policy: technical add-rooms-drawer 2026-12-10 owner (ADD-ROOMS-DRAWER): a course keeps at least one room; display and course_rooms_set calls; no configurable value.
import { useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { rtoFlow, type LocationRooms } from "@/pages/admin/lib/rto";
import { courseRooms, courseRoomsSet, useRoomVersion } from "@/pages/admin/lib/courseStaffChoice";
import { courseLocationsSet, forgetCourseLocations } from "@/pages/admin/lib/courseLocations";
import { useDataVersion } from "@/lib/liveData";
import AvailabilityTimeline from "@/pages/admin/lms/resources/AvailabilityTimeline";
import TrainerDayHours from "@/pages/admin/lms/resources/TrainerDayHours";

const btn = "inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50";

export default function CourseRoomsDrawer({ courseId, canEdit = true, onClose, onChanged }: { courseId: string; canEdit?: boolean; onClose: () => void; onChanged?: () => void }) {
  const version = useRoomVersion();
  const live = useDataVersion();
  const [locs, setLocs] = useState<LocationRooms[] | null>(null);
  const [mine, setMine] = useState<{ roomId: string; isMain: boolean }[] | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<{ locationId: string; name: string; seats: string } | null>(null);
  const [activating, setActivating] = useState<{ id: string; seats: string } | null>(null);
  const [done, setDone] = useState("");
  const [error, setError] = useState("");
  // ROOM-HOURS-HERE (owner 2026-12-10: a room "closed at this time" can be opened from here): a room's week opens in a drawer over this
  // one; a day's open hours / time off are changed there (TrainerDayHours kind room, saveRoomAvailability), without leaving the page.
  const [hoursOf, setHoursOf] = useState<{ id: string; name: string } | null>(null);
  const [dayOf, setDayOf] = useState<string | null>(null);
  const [hoursKey, setHoursKey] = useState(0);
  const [hoursMsg, setHoursMsg] = useState("");
  useEffect(() => { rtoFlow<LocationRooms[]>("locations_rooms").then(setLocs).catch(() => { setLocs([]); setError("The rooms could not be read."); }); }, [version, live]);
  useEffect(() => {
    let on = true;
    void courseRooms(courseId).then((r) => { if (on) setMine(r ?? []); });
    return () => { on = false; };
  }, [courseId, version, live]);

  const all = (locs ?? []).filter((l) => l.id).flatMap((l) => l.rooms.map((r) => ({ ...r, locationId: l.id as string, kind: l.kind })));
  const isActive = (id: string) => !!all.find((r) => r.id === id)?.isActive;
  const picked = (mine ?? []).map((r) => r.roomId);
  const main = (mine ?? []).find((r) => r.isMain)?.roomId ?? "";
  const save = async (ids: string[], mainId: string, linkRoom?: string) => {
    setBusy(true); setError("");
    try {
      await courseRoomsSet(courseId, ids, ids.includes(mainId) ? mainId : ids[0] ?? null);
      const room = linkRoom ? all.find((r) => r.id === linkRoom) : undefined;
      if (room) { await courseLocationsSet(courseId, room.locationId, room.kind === "practical" ? "practical" : "theory", "confirmed"); forgetCourseLocations(courseId); }
      onChanged?.();
    } catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(false); }
  };
  const toggle = (id: string) => {
    if (picked.includes(id)) {
      if (isActive(id) && picked.filter(isActive).length <= 1) { setError("A course needs at least one room: tick another room first, then untick this one."); return; }
      return save(picked.filter((x) => x !== id), main);
    }
    return save([...picked, id], main || id, id);
  };
  const s = q.trim().toLowerCase();
  // ROOM-ADD-HERE (owner 2026-12-10: "allow me to add a room too"): an inactive room is activated here (its seats asked when not set) and a
  // new room added to a location (room_save, as under Locations); either is then ticked for this course.
  // rule-policy: technical room-add-here 2026-12-10 owner (ROOM-ADD-HERE): room_save as under Locations, then course_rooms_set; no configurable value.
  const roomSave = async (data: Record<string, unknown>, label: string) => {
    setBusy(true); setError("");
    try {
      const next = await rtoFlow<LocationRooms[]>("room_save", data);
      setLocs(next);
      const id = (data.id as string | undefined) ?? next.flatMap((l) => l.rooms.map((r) => ({ ...r, loc: l.id }))).find((r) => r.loc === data.locationId && r.name.trim().toLowerCase() === String(data.name).trim().toLowerCase())?.id;
      setBusy(false);
      if (id && !picked.includes(id)) {
        const room = next.flatMap((l) => l.rooms.map((r) => ({ ...r, locationId: l.id as string, kind: l.kind }))).find((r) => r.id === id);
        await courseRoomsSet(courseId, [...picked, id], main || id);
        if (room) { await courseLocationsSet(courseId, room.locationId, room.kind === "practical" ? "practical" : "theory", "confirmed"); forgetCourseLocations(courseId); }
        onChanged?.();
      }
      setAdding(null); setActivating(null); setDone(label);
    } catch (e) { setError(e instanceof Error ? e.message : "Not saved."); setBusy(false); }
  };

  return <Drawer title="Rooms for this course" onClose={onClose} testId="course-rooms-drawer">
    <p className="mb-3 text-sm text-foreground-600">Every location with its rooms and their status. Tick an active room to let this course use it; untick to take it off. Each tick saves at once. The star marks the main room.</p>
    {error ? <p role="alert" className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    {done ? <p role="status" className="mb-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{done}</p> : null}
    {locs === null || mine === null ? <LoadingState variant="list" rows={4} label="Loading rooms" /> : <>
      <label className="relative mb-3 block"><span className="sr-only">Search rooms</span>
        <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-foreground-400" aria-hidden="true" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search rooms or locations" className="block w-full rounded-lg border border-background-300 py-2 pl-9 pr-3 text-sm" /></label>
      {!locs.some((l) => l.id && l.rooms.length) ? <p className="text-sm text-foreground-600">No rooms yet. Add rooms (with seats) under Locations first.</p> : null}
      <div className="space-y-3">
        {locs.filter((l) => l.id && l.rooms.length).map((l) => {
          const rooms = l.rooms.filter((r) => !s || `${r.name} ${l.name}`.toLowerCase().includes(s)).sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name));
          if (!rooms.length) return null;
          const used = l.rooms.filter((r) => picked.includes(r.id)).length;
          return <section key={l.id} className="rounded-xl border border-background-200 bg-white" data-testid="course-rooms-location">
            <header className="flex flex-wrap items-center gap-2 border-b border-background-100 px-3 py-2">
              <i className="ri-map-pin-line text-foreground-500" aria-hidden="true" />
              <span className="font-semibold text-foreground-950">{l.name}</span>
              <span className="rounded-full bg-background-100 px-2 py-0.5 text-[11px] font-semibold text-foreground-700">{l.kind === "practical" ? "Practical" : "Theory"}</span>
              <span className="text-xs text-foreground-500">{l.rooms.filter((r) => r.isActive).length} of {l.rooms.length} rooms active{used ? ` · ${used} used by this course` : ""}</span>
              {canEdit ? <button type="button" disabled={busy} onClick={() => setAdding({ locationId: l.id as string, name: "", seats: "" })} data-testid="course-rooms-add-room"
                className="ml-auto inline-flex items-center gap-1 rounded-md border border-background-300 bg-white px-2 py-0.5 text-xs font-semibold text-primary-700 hover:bg-primary-50"><i className="ri-add-line" aria-hidden="true" />Add a room</button> : null}
              {l.address ? <span className="block w-full truncate text-xs text-foreground-500">{l.address}</span> : null}
              {adding?.locationId === l.id ? <span className="flex w-full flex-wrap items-end gap-2 pt-1">
                <label className="text-xs font-semibold text-foreground-700">Room name<input autoFocus value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} className="mt-0.5 block w-44 rounded-md border border-background-300 px-2 py-1 text-sm" /></label>
                <label className="text-xs font-semibold text-foreground-700">Seats<input type="number" min={1} value={adding.seats} onChange={(e) => setAdding({ ...adding, seats: e.target.value })} className="mt-0.5 block w-20 rounded-md border border-background-300 px-2 py-1 text-sm" /></label>
                <button type="button" disabled={busy || !adding.name.trim() || !(Number(adding.seats) > 0)} onClick={() => void roomSave({ name: adding.name.trim(), locationId: adding.locationId, capacity: adding.seats }, `${adding.name.trim()} added and ticked for this course.`)}
                  className="rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50">Add and use</button>
                <button type="button" onClick={() => setAdding(null)} className="text-xs font-semibold text-foreground-600 underline">Cancel</button>
              </span> : null}
            </header>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[11px] uppercase tracking-wide text-foreground-500"><th className="w-10 px-3 py-1.5"><span className="sr-only">Use</span></th><th className="py-1.5">Room</th><th className="py-1.5">Seats</th><th className="py-1.5">Status</th><th className="px-3 py-1.5"><span className="sr-only">Main</span></th></tr></thead>
              <tbody>{rooms.map((r) => {
                const on = picked.includes(r.id), isMain = on && main === r.id;
                return <tr key={r.id} className={`border-t border-background-100 ${r.isActive ? "" : "bg-background-50 text-foreground-500"}`} data-testid="course-room-row">
                  <td className="px-3 py-1.5"><input type="checkbox" aria-label={`Use ${r.name}`} className="h-4 w-4" checked={on} disabled={!canEdit || busy || (!r.isActive && !on)}
                    title={!r.isActive && !on ? "Inactive room: activate it under Locations first" : undefined} onChange={() => void toggle(r.id)} data-testid="course-room-tick" /></td>
                  <td className="py-1.5 font-semibold">{isMain ? <i className="ri-star-fill mr-1 text-amber-500" aria-label="Main room" /> : null}{r.name}</td>
                  <td className="py-1.5 text-xs">{r.capacity ?? "Not set"}</td>
                  <td className="py-1.5">{r.isActive ? <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-800">Active</span>
                    : <span className="inline-flex flex-wrap items-center gap-1.5"><span className="rounded-full bg-background-200 px-2 py-0.5 text-[11px] font-semibold text-foreground-700">Inactive</span>
                      {canEdit ? activating?.id === r.id ? <>
                        {!r.capacity ? <input type="number" min={1} placeholder="Seats" aria-label={`Seats in ${r.name}`} value={activating.seats} onChange={(e) => setActivating({ ...activating, seats: e.target.value })} className="w-16 rounded border border-background-300 px-1.5 py-0.5 text-xs" /> : null}
                        <button type="button" disabled={busy || (!r.capacity && !(Number(activating.seats) > 0))} onClick={() => void roomSave({ id: r.id, isActive: true, ...(!r.capacity ? { capacity: activating.seats } : {}) }, `${r.name} is active and ticked for this course.`)}
                          className="rounded-md bg-primary-600 px-2 py-0.5 text-[11px] font-semibold text-white disabled:opacity-50">Activate and use</button>
                        <button type="button" onClick={() => setActivating(null)} className="text-[11px] text-foreground-600 underline">Cancel</button></>
                      : <button type="button" disabled={busy} onClick={() => setActivating({ id: r.id, seats: "" })} data-testid="course-rooms-activate"
                          className="rounded-md border border-background-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-primary-700 hover:bg-primary-50">Activate</button> : null}</span>}</td>
                  <td className="px-3 py-1.5 text-right">{r.isActive ? <button type="button" onClick={() => { setHoursMsg(""); setHoursOf({ id: r.id, name: r.name }); }} data-testid="course-room-hours"
                    className={`${btn} mr-1 border border-background-300 hover:bg-background-100`}><i className="ri-time-line" aria-hidden="true" />Hours</button> : null}
                    {canEdit && on && r.isActive ? <button type="button" aria-pressed={isMain} disabled={busy || isMain} title={isMain ? "Main room" : "Make main room"}
                    className={`${btn} border ${isMain ? "border-amber-400 bg-amber-50 text-amber-900" : "border-background-300 hover:bg-background-100"}`}
                    onClick={() => void save(picked, r.id)}><i className={isMain ? "ri-star-fill text-amber-500" : "ri-star-line"} aria-hidden="true" />Main</button> : null}</td>
                </tr>; })}</tbody>
            </table>
          </section>; })}
      </div>
    </>}
    {hoursOf ? <Drawer title={`${hoursOf.name}: open hours`} onClose={() => { setHoursOf(null); setDayOf(null); }} testId="course-room-hours-drawer">
      {/* // rule-policy: technical room-hours-here 2026-12-10 owner (ROOM-HOURS-HERE): display and saveRoomAvailability; no configurable value. */}
      <p className="mb-3 text-sm text-foreground-600">The room&rsquo;s week: classes, free time and closed time. Press Set hours on a day to change when it is open or add time off.</p>
      {hoursMsg ? <p role="status" className="mb-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{hoursMsg}</p> : null}
      <AvailabilityTimeline kind="room" id={hoursOf.id} onSetDay={(d) => setDayOf(d)} reload={hoursKey} />
      {dayOf ? <TrainerDayHours kind="room" staffId={hoursOf.id} name={hoursOf.name} date={dayOf} onClose={() => setDayOf(null)}
        onSaved={(m) => { setDayOf(null); setHoursMsg(m); setHoursKey((k) => k + 1); }} /> : null}
    </Drawer> : null}
  </Drawer>;
}
