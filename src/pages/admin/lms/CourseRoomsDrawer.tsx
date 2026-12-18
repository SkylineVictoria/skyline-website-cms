// ROOMS-BY-LOCATION (owner 2026-12-10: "show locations and rooms combined so it's easy to look at, and its status too"): the course's
// "Rooms for this course" drawer lists every location with all its rooms and each room's status (Active / Inactive). Tick an active room
// to let the course use it, untick to take it off (each tick saves at once, course_rooms_set; the room's location is linked to the course);
// an inactive room can't be ticked, only taken off. A course keeps at least one room (ADD-ROOMS-DRAWER). Opened from the course's Rooms
// tab and from a batch's Step 1 in Cohorts.
// ROOM-USE-BOTH (owner 2026-12-13: "Practical should show all open rooms with practical and theory one room can be used for both plz make ui
// proper"): Theory and Practical tabs, each listing every open room of every location; a room ticked in both is used for both
// (course_room_use_set). Closed rooms (and aXcelerate import placeholders) are folded away; Hours and Main are icon buttons.
// rule-policy: technical room-use-both 2026-12-13 owner (ROOM-USE-BOTH): a course room is used for theory, practical or both; no configurable value.
// rule-policy: technical add-rooms-drawer 2026-12-10 owner (ADD-ROOMS-DRAWER): a course keeps at least one room; display and course_rooms_set calls; no configurable value.
import { useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { rtoFlow, type LocationRooms } from "@/pages/admin/lib/rto";
import { courseRoomUseSet, courseRooms, courseRoomsSet, useRoomVersion, type RoomUse } from "@/pages/admin/lib/courseStaffChoice";
import { forgetCourseLocations } from "@/pages/admin/lib/courseLocations";
import { useDataVersion } from "@/lib/liveData";
import AvailabilityTimeline from "@/pages/admin/lms/resources/AvailabilityTimeline";
import TrainerDayHours from "@/pages/admin/lms/resources/TrainerDayHours";


// ROOMS-SEPARATE (owner 2026-12-18: "dont mix theory and practical screen. they should be seprate as main screen"): with `only` the drawer is
// one screen for that kind (its own title, no Theory / Practical tabs); Add to batch opens Theory rooms and Practical rooms separately.
// rule-policy: technical rooms-separate 2026-12-18 owner (ROOMS-SEPARATE): display only; course_room_use_set as before; no configurable value.
export default function CourseRoomsDrawer({ courseId, canEdit = true, only, onClose, onChanged }: { courseId: string; canEdit?: boolean; only?: "theory" | "practical"; onClose: () => void; onChanged?: () => void }) {
  const version = useRoomVersion();
  const live = useDataVersion();
  const [locs, setLocs] = useState<LocationRooms[] | null>(null);
  const [mine, setMine] = useState<{ roomId: string; isMain: boolean; use: RoomUse }[] | null>(null);
  const [tab, setTab] = useState<"theory" | "practical">(only ?? "theory");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<{ locationId: string; name: string; seats: string } | null>(null);
  const [activating, setActivating] = useState<{ id: string; seats: string } | null>(null);
  const [done, setDone] = useState("");
  const [error, setError] = useState("");
  // ROOM-HOURS-HERE (owner 2026-12-10): a room's week opens in a drawer over this one (TrainerDayHours kind room, saveRoomAvailability).
  const [hoursOf, setHoursOf] = useState<{ id: string; name: string } | null>(null);
  const [dayOf, setDayOf] = useState<string | null>(null);
  const [hoursKey, setHoursKey] = useState(0);
  const [hoursMsg, setHoursMsg] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => { rtoFlow<LocationRooms[]>("locations_rooms").then(setLocs).catch(() => { setLocs([]); setError("The rooms could not be read."); }); }, [version, live]);
  useEffect(() => {
    let on = true;
    void courseRooms(courseId).then((r) => { if (on) setMine(r ?? []); });
    return () => { on = false; };
  }, [courseId, version, live, reload]);

  const all = (locs ?? []).filter((l) => l.id).flatMap((l) => l.rooms.map((r) => ({ ...r, locationId: l.id as string, kind: l.kind })));
  const placeholder = (name: string) => /^axcelerate import/i.test(name.trim());
  const roomUseOf = (id: string) => mine?.find((r) => r.roomId === id)?.use ?? null;
  const has = (id: string, k: "theory" | "practical") => { const u = roomUseOf(id); return u === "both" || u === k; };
  const main = (mine ?? []).find((r) => r.isMain)?.roomId ?? "";
  const activeMine = (mine ?? []).filter((r) => all.find((x) => x.id === r.roomId)?.isActive);
  const setUse = async (id: string, theory: boolean, practical: boolean) => {
    if (!theory && !practical && activeMine.length <= 1 && activeMine[0]?.roomId === id) {
      setError("A course needs at least one room: tick another room first, then untick this one."); return;
    }
    setBusy(true); setError(""); setDone("");
    try { await courseRoomUseSet(courseId, id, theory, practical); forgetCourseLocations(courseId); setReload((n) => n + 1); onChanged?.(); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(false); }
  };
  const toggle = (id: string) => {
    const t = has(id, "theory"), p = has(id, "practical");
    return tab === "theory" ? setUse(id, !t, p) : setUse(id, t, !p);
  };
  const makeMain = async (id: string) => {
    setBusy(true); setError("");
    try { await courseRoomsSet(courseId, (mine ?? []).map((r) => r.roomId), id); setReload((n) => n + 1); onChanged?.(); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(false); }
  };
  // ROOM-ADD-HERE (owner 2026-12-10): an inactive room is activated here (seats asked when not set) and a new room added to a location
  // (room_save, as under Locations); either is then ticked for this course, for the tab it was added on.
  // rule-policy: technical room-add-here 2026-12-10 owner (ROOM-ADD-HERE): room_save as under Locations, then course_room_use_set; no configurable value.
  const roomSave = async (data: Record<string, unknown>, label: string) => {
    setBusy(true); setError(""); setDone("");
    try {
      const next = await rtoFlow<LocationRooms[]>("room_save", data);
      setLocs(next);
      const id = (data.id as string | undefined) ?? next.flatMap((l) => l.rooms.map((r) => ({ ...r, loc: l.id }))).find((r) => r.loc === data.locationId && r.name.trim().toLowerCase() === String(data.name).trim().toLowerCase())?.id;
      if (id) await courseRoomUseSet(courseId, id, tab === "theory" || has(id, "theory"), tab === "practical" || has(id, "practical"));
      forgetCourseLocations(courseId); setReload((n) => n + 1); onChanged?.();
      setAdding(null); setActivating(null); setDone(label);
    } catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(false); }
  };
  const s = q.trim().toLowerCase();
  const match = (name: string, loc: string) => !s || `${name} ${loc}`.toLowerCase().includes(s);
  const count = (k: "theory" | "practical") => activeMine.filter((r) => r.use === "both" || r.use === k).length;
  const closed = (locs ?? []).filter((l) => l.id).flatMap((l) => l.rooms.filter((r) => (!r.isActive || placeholder(r.name)) && match(r.name, l.name)).map((r) => ({ ...r, loc: l.name })));
  const iconBtn = "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-background-300 text-foreground-600 hover:bg-background-100 disabled:opacity-50";

  return <Drawer title={only === "theory" ? "Theory rooms for this course" : only === "practical" ? "Practical rooms for this course" : "Rooms for this course"} onClose={onClose} testId="course-rooms-drawer">
    {error ? <p role="alert" className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    {done ? <p role="status" className="mb-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{done}</p> : null}
    {locs === null || mine === null ? <LoadingState variant="list" rows={4} label="Loading rooms" /> : <div className="space-y-3">
      {only ? null : <div role="tablist" className="grid grid-cols-2 gap-1 rounded-lg bg-background-100 p-1" data-testid="course-rooms-tabs">
        {(["theory", "practical"] as const).map((k) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={`course-rooms-tab-${k}`}
          className={`rounded-md px-2 py-1.5 text-sm font-semibold ${tab === k ? "bg-white text-foreground-950 shadow-sm" : "text-foreground-600"}`}>{k === "theory" ? "Theory" : "Practical"} · {count(k)}</button>)}
      </div>}
      <p className="text-sm text-foreground-600">Tick the rooms this course uses for {tab === "theory" ? "theory (and assessment)" : "practical"} classes. Every open room is listed; one room can be ticked for theory and practical. Each tick saves at once.</p>
      <label className="relative block"><span className="sr-only">Search rooms</span>
        <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-foreground-400" aria-hidden="true" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search rooms or locations" className="block w-full rounded-lg border border-background-300 py-2 pl-9 pr-3 text-sm" /></label>
      {!locs.some((l) => l.id && l.rooms.length) ? <p className="text-sm text-foreground-600">No rooms yet. Add rooms (with seats) under Locations first.</p> : null}
      {locs.filter((l) => l.id).map((l) => {
        const rooms = l.rooms.filter((r) => r.isActive && !placeholder(r.name) && match(r.name, l.name)).sort((a, b) => a.name.localeCompare(b.name));
        if (!rooms.length && !(adding?.locationId === l.id) && (s || !canEdit)) return null;
        return <section key={l.id} className="overflow-hidden rounded-xl border border-background-200 bg-white" data-testid="course-rooms-location">
          <header className="flex flex-wrap items-center gap-x-2 gap-y-0.5 bg-background-50 px-3 py-2">
            <span className="font-semibold text-foreground-950">{l.name}</span>
            {l.address ? <span className="min-w-0 truncate text-xs text-foreground-500">{l.address}</span> : null}
            {canEdit ? <button type="button" disabled={busy} onClick={() => setAdding({ locationId: l.id as string, name: "", seats: "" })} data-testid="course-rooms-add-room"
              className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold text-primary-700 hover:bg-primary-50"><i className="ri-add-line" aria-hidden="true" />Add a room</button> : null}
            {adding?.locationId === l.id ? <span className="flex w-full flex-wrap items-end gap-2 pt-1">
              <label className="text-xs font-semibold text-foreground-700">Room name<input autoFocus value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} className="mt-0.5 block w-40 rounded-md border border-background-300 px-2 py-1 text-sm" /></label>
              <label className="text-xs font-semibold text-foreground-700">Seats<input type="number" min={1} value={adding.seats} onChange={(e) => setAdding({ ...adding, seats: e.target.value })} className="mt-0.5 block w-20 rounded-md border border-background-300 px-2 py-1 text-sm" /></label>
              <button type="button" disabled={busy || !adding.name.trim() || !(Number(adding.seats) > 0)} onClick={() => void roomSave({ name: adding.name.trim(), locationId: adding.locationId, capacity: adding.seats }, `${adding.name.trim()} added and ticked for ${tab}.`)}
                className="rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50">Add and use</button>
              <button type="button" onClick={() => setAdding(null)} className="text-xs font-semibold text-foreground-600 underline">Cancel</button>
            </span> : null}
          </header>
          {rooms.length ? <ul>{rooms.map((r) => {
            const on = has(r.id, tab), other = has(r.id, tab === "theory" ? "practical" : "theory"), isMain = main === r.id && !!roomUseOf(r.id);
            return <li key={r.id} className="flex items-center gap-3 border-t border-background-100 px-3 py-2" data-testid="course-room-row">
              <input type="checkbox" aria-label={`Use ${r.name} for ${tab}`} className="h-5 w-5 shrink-0 accent-primary-600" checked={on} disabled={!canEdit || busy} onChange={() => void toggle(r.id)} data-testid="course-room-tick" />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-foreground-950">{r.name}
                  {other ? <span className="rounded bg-primary-50 px-1.5 py-0.5 text-[11px] font-bold text-primary-700" data-testid="course-room-also">Also {tab === "theory" ? "practical" : "theory"}</span> : null}</span>
                <span className="block text-xs text-foreground-500">{r.capacity ? `${r.capacity} seats` : "Seats not set"}{isMain ? " · Main room" : ""}</span>
              </span>
              {canEdit && roomUseOf(r.id) ? <button type="button" aria-pressed={isMain} disabled={busy || isMain} title={isMain ? "Main room" : "Make main room"} aria-label={isMain ? `${r.name} is the main room` : `Make ${r.name} the main room`}
                onClick={() => void makeMain(r.id)} className={`${iconBtn} ${isMain ? "border-amber-400 bg-amber-50" : ""}`}><i className={isMain ? "ri-star-fill text-amber-500" : "ri-star-line"} aria-hidden="true" /></button> : null}
              <button type="button" title="Open hours" aria-label={`Open hours of ${r.name}`} onClick={() => { setHoursMsg(""); setHoursOf({ id: r.id, name: r.name }); }} data-testid="course-room-hours" className={iconBtn}>
                <i className="ri-time-line" aria-hidden="true" /></button>
            </li>; })}</ul> : <p className="border-t border-background-100 px-3 py-2 text-xs text-foreground-500">No open room here{canEdit ? ": add one" : ""}.</p>}
        </section>; })}
      {closed.length ? <details className="rounded-xl border border-background-200 bg-white" data-testid="course-rooms-closed">
        <summary className="cursor-pointer px-3 py-2 text-sm text-foreground-600">{closed.length} closed room{closed.length === 1 ? "" : "s"} <span className="text-xs">({closed.slice(0, 3).map((r) => r.name).join(", ")}{closed.length > 3 ? "…" : ""})</span></summary>
        <ul>{closed.map((r) => <li key={r.id} className="flex flex-wrap items-center gap-2 border-t border-background-100 px-3 py-2 text-sm text-foreground-600">
          <span className="min-w-0 flex-1"><b className="text-foreground-800">{r.name}</b><span className="block text-xs">{r.loc}{placeholder(r.name) ? " · import placeholder" : " · inactive"}{roomUseOf(r.id) ? " · still on this course" : ""}</span></span>
          {roomUseOf(r.id) && canEdit ? <button type="button" disabled={busy} onClick={() => void setUse(r.id, false, false)} className="text-xs font-semibold text-red-700 underline">Take off</button> : null}
          {!r.isActive && canEdit ? activating?.id === r.id ? <span className="flex items-center gap-1.5">
            {!r.capacity ? <input type="number" min={1} placeholder="Seats" aria-label={`Seats in ${r.name}`} value={activating.seats} onChange={(e) => setActivating({ ...activating, seats: e.target.value })} className="w-16 rounded border border-background-300 px-1.5 py-0.5 text-xs" /> : null}
            <button type="button" disabled={busy || (!r.capacity && !(Number(activating.seats) > 0))} onClick={() => void roomSave({ id: r.id, isActive: true, ...(!r.capacity ? { capacity: activating.seats } : {}) }, `${r.name} is active and ticked for ${tab}.`)}
              className="rounded-md bg-primary-600 px-2 py-1 text-xs font-semibold text-white disabled:opacity-50">Activate and use</button>
            <button type="button" onClick={() => setActivating(null)} className="text-xs underline">Cancel</button></span>
            : <button type="button" disabled={busy} onClick={() => setActivating({ id: r.id, seats: "" })} data-testid="course-rooms-activate"
              className="rounded-md border border-background-300 bg-white px-2 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-50">Activate</button> : null}
        </li>)}</ul>
      </details> : null}
    </div>}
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
