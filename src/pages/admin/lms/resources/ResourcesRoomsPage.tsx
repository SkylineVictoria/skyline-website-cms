// RESOURCES-GROUP (owner, 2026-12-04): Resources › Rooms. Every room as a card (seats, in use now, the week's booked hours against its open
// hours); a room opens a side popup with its week, its open hours and closures, and its details. Locations (with their AVETMISS details,
// kept as on the old Locations & rooms screen) are edited in a popup too. Nothing leaves the screen.
// rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): rooms and locations from the existing tables; no configurable value.
import RoomStatusPick from "@/pages/admin/components/RoomStatusPick";
import AvailabilityTimeline from "./AvailabilityTimeline";
import LmsUnitBatchesPage from "@/pages/admin/lms/LmsUnitBatchesPage";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { Modal, SidePopups } from "@/pages/admin/components/ui";
import DeleteNotReadyDrawer from "./DeleteNotReadyDrawer";
import Drawer from "@/components/ui/Drawer";
import { useNavigate } from "react-router-dom";
import LoadingState from "@/components/ui/LoadingState";
import SearchableSelect from "@/components/ui/SearchableSelect";
import AxcelerateRecordImport from "@/components/axcelerate/AxcelerateRecordImport";
import AxcelerateResourceImport from "@/components/axcelerate/AxcelerateResourceImport";
import RoomsBoard from "@/pages/admin/components/rto/RoomsBoard";
import ResourceAvailability, { type ResourceKind } from "@/pages/bookings/ResourceAvailability";
import { roomAvailability, saveRoomAvailability, type AvailabilityRow, type TimeOffRow } from "@/lib/bookingApi";
import { avetmissOptions, useAvetmissCodes } from "@/lib/avetmissCodes";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto, todayIso, type RtoCourse } from "@/pages/admin/lib/rto";
import { CoursesMultiSelect } from "@/pages/admin/lib/courseTrainersUi";
import { courseRoomsSet } from "@/pages/admin/lib/courseStaffChoice";
import { Banner, Chips, Empty, Meter, PopupTabs, ResourceHeader, SearchBox, Toolbar, WeekPlanner, WeekStepper, classHours, dangerBtn, field, fmtH, ghostBtn, label,
  nowTime, primaryBtn, ResourceTable, rowCls, surface, toMin, useWeekClasses } from "./kit";

interface Room { id: string; name: string; capacity: number | null; isActive: boolean; locationId: string | null }
interface Avetmiss { avetmissId: string; suburb: string; postcode: string; stateCode: string; countryCode: string }
interface Location extends Avetmiss { id: string; name: string; address: string | null; kind: "theory" | "practical"; isActive: boolean }
type LocDraft = Avetmiss & { id: string | null; name: string; address: string; kind: "theory" | "practical"; isActive: boolean };
type RoomDraft = { id: string | null; name: string; capacity: string; isActive: boolean; locationId: string | null; courseIds: string[]; mainIds: string[] };
const NEW_AVETMISS: Avetmiss = { avetmissId: "", suburb: "", postcode: "", stateCode: "", countryCode: "1101" };
const ROOM_KIND: ResourceKind = { noun: "room", load: roomAvailability, save: saveRoomAvailability, empty: "No rooms yet." };
// AVETMISS-UI (2026-11-25): the same limits as the database checks on locations.
const avetmissMissing = (l: Avetmiss) => ([["avetmissId", "Location ID"], ["suburb", "Suburb"], ["postcode", "Postcode"], ["stateCode", "State"], ["countryCode", "Country"]] as const)
  .filter(([k]) => !l[k].trim()).map(([, name]) => name);
function avetmissProblem(l: Avetmiss): string | null {
  if (l.avetmissId && !/^[A-Za-z0-9 ]{1,10}$/.test(l.avetmissId)) return "The AVETMISS location ID is up to 10 letters, digits or spaces.";
  if (l.suburb.length > 50) return "The suburb is at most 50 characters.";
  if (l.postcode && !/^[0-9]{4}$/.test(l.postcode)) return "The postcode is 4 digits.";
  if (!/^[0-9]{4}$/.test(l.countryCode)) return "The country code is 4 digits (1101 for Australia).";
  return null;
}
// rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
const openHours = (rows: AvailabilityRow[]) => rows.reduce((s, r) => s + (toMin(r.end) - toMin(r.start)) / 60, 0);
type Status = "all" | "now" | "free" | "closed" | "inactive" | "notready";

export default function ResourcesRoomsPage() {
  const week = useWeekClasses();
  const [locations, setLocations] = useState<Location[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [hours, setHours] = useState<Record<string, number>>({});
  const [roomAvail, setRoomAvail] = useState<Record<string, { hours: AvailabilityRow[]; off: TimeOffRow[] }>>({});
  const [canEdit, setCanEdit] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [place, setPlace] = useState("");
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  const [status, setStatus] = useState<Status>("all");
  const [open, setOpen] = useState<{ id: string; tab: "slots" | "week" | "hours" | "details" } | null>(null);
  // SLOT-STATES: "Book anyway" on a shared slot opens the catch-up batches (where a class is booked); the database confirms the room.
  const [booking, setBooking] = useState(false);
  const [roomDraft, setRoomDraft] = useState<RoomDraft | null>(null);
  const [loc, setLoc] = useState<LocDraft | null>(null);
  const [board, setBoard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<Room[] | null>(null);
  const [deleteError, setDeleteError] = useState("");
  // ROOM-COURSES (owner 2026-12-10: "on rooms allow to assign from there", like a trainer's courses): each room lists the courses that use it
  // (course_default_rooms) and an Admin / RTO Manager ticks courses from the room; every changed course is saved with course_rooms_set
  // (the course drawer's own save and checks: active rooms only, a running course keeps an active room).
  const [courseList, setCourseList] = useState<RtoCourse[]>([]);
  const [roomCourses, setRoomCourses] = useState<{ courseId: string; roomId: string; isMain: boolean }[]>([]);
  const [picking, setPicking] = useState<{ room: Room; ids: string[] } | null>(null);
  const [pickError, setPickError] = useState("");
  const { codes } = useAvetmissCodes();
  const navigate = useNavigate();

  const load = useCallback(async () => {
    const [l, r] = await Promise.all([
      supabase.from("locations").select("id, name, address, kind, is_active, sort, avetmiss_location_id, suburb, postcode, state_code, country_code").order("sort").order("name"),
      supabase.from("classrooms").select("id, name, capacity, is_active, location_id, sort").order("sort").order("name"),
    ]);
    if (l.error) throw new Error(l.error.message);
    if (r.error) throw new Error(r.error.message);
    type LRow = { id: string; name: string; address: string | null; kind: "theory" | "practical"; is_active: boolean; avetmiss_location_id: string | null; suburb: string | null; postcode: string | null; state_code: string | null; country_code: string | null };
    type RRow = { id: string; name: string; capacity: number | null; is_active: boolean; location_id: string | null };
    setLocations(((l.data ?? []) as LRow[]).map((x) => ({ id: x.id, name: x.name, address: x.address, kind: x.kind, isActive: x.is_active,
      avetmissId: x.avetmiss_location_id ?? "", suburb: x.suburb ?? "", postcode: x.postcode ?? "", stateCode: x.state_code ?? "", countryCode: x.country_code ?? "" })));
    const list = ((r.data ?? []) as RRow[]).map((x) => ({ id: x.id, name: x.name, capacity: x.capacity, isActive: x.is_active, locationId: x.location_id }));
    setRooms(list);
    // rule-policy: technical room-courses 2026-12-10 owner (ROOM-COURSES): a room's courses shown and picked from Resources › Rooms; saved by course_rooms_set with its checks; no configurable value.
    const [cr, cl] = await Promise.all([supabase.from("course_default_rooms").select("course_id, room_id, is_main"),
      rto<RtoCourse[]>("course_list").catch(() => [] as RtoCourse[])]);
    if (!cr.error) setRoomCourses(((cr.data ?? []) as { course_id: string; room_id: string; is_main: boolean }[]).map((x) => ({ courseId: x.course_id, roomId: x.room_id, isMain: !!x.is_main })));
    setCourseList(cl ?? []);
    // Each room's weekly open hours (Bookings), for its use this week.
    // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
    const got = await Promise.all(list.map((rm) => roomAvailability(rm.id).then((a) => [rm.id, { hours: a.availability, off: a.timeOff }] as const).catch(() => [rm.id, { hours: [] as AvailabilityRow[], off: [] as TimeOffRow[] }] as const)));
    setRoomAvail(Object.fromEntries(got));
    setHours(Object.fromEntries(got.map(([id, a]) => [id, openHours(a.hours)])));
  }, []);
  useEffect(() => {
    Promise.all([load(), rto<{ rtoManager: boolean }>("me").then((me) => setCanEdit(me.rtoManager))])
      .catch((e) => setError(e instanceof Error ? e.message : "The rooms could not be loaded."))
      .finally(() => setLoading(false));
  }, [load]);
  useDataChanged(() => load().catch((e) => setError(e instanceof Error ? e.message : "The rooms could not be loaded.")));

  const today = todayIso(), now = nowTime();
  const classes = useMemo(() => week.classes ?? [], [week.classes]);
  const byRoom = useMemo(() => {
    const m = new Map<string, typeof classes>();
    for (const c of classes) if (c.roomId) m.set(c.roomId, [...(m.get(c.roomId) ?? []), c]);
    return m;
  }, [classes]);
  const locName = (id: string | null) => locations.find((l) => l.id === id)?.name ?? "No location";
  const inUse = (id: string) => (byRoom.get(id) ?? []).find((c) => c.date === today && c.start <= now && now < c.end);
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  const statusOf = (r: Room): Exclude<Status, "all"> => !r.isActive ? "inactive" : !hours[r.id] ? "closed" : inUse(r.id) ? "now" : "free";
  const q = search.trim().toLowerCase();
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  // DELETE-NOT-READY (owner 2026-12-10: "allow me to delete room trainer ... u can delete anything which is not ready"): a room without seats,
  // a location or a course is not ready; it is shown as such and can be deleted here (one, or every not-ready room shown).
  // rule-policy: technical delete-not-ready 2026-12-10 owner (DELETE-NOT-READY): a room is ready with seats, a location and at least one course; no configurable value.
  const missing = (r: Room) => [!r.capacity ? "seats" : "", !r.locationId ? "location" : "", !roomCourses.some((x) => x.roomId === r.id) ? "courses" : ""].filter(Boolean);
  const notReady = (r: Room) => missing(r).length > 0;
  const shown = rooms.filter((r) => (!place || (r.locationId ?? "") === place) && (status === "all" || (status === "notready" ? notReady(r) : statusOf(r) === status))
    && (!q || r.name.toLowerCase().includes(q) || locName(r.locationId).toLowerCase().includes(q)));
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  const count = (s: Exclude<Status, "all" | "notready">) => rooms.filter((r) => statusOf(r) === s).length;
  const seats = rooms.filter((r) => r.isActive).reduce((s, r) => s + (r.capacity ?? 0), 0);
  // ROOMS-UNDER-LOCATIONS: every location shows as a heading (also one without rooms yet) unless a search or status filter is on.
  const groups = [...new Set([...shown.map((r) => r.locationId ?? ""), ...(q || status !== "all" ? [] : locations.filter((l) => !place || l.id === place).map((l) => l.id))])]
    .sort((a, b) => locName(a || null).localeCompare(locName(b || null)));
  const current = rooms.find((r) => r.id === open?.id) ?? null;
  const coursesOf = (roomId: string) => roomCourses.filter((x) => x.roomId === roomId).map((x) => { const c = courseList.find((k) => k.id === x.courseId); return c ? { ...c, isMain: x.isMain } : null; })
    .filter((c): c is RtoCourse & { isMain: boolean } => !!c).sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.code.localeCompare(b.code));
  const savePick = async () => {
    if (!picking) return;
    const room = picking.room, before = new Set(roomCourses.filter((x) => x.roomId === room.id).map((x) => x.courseId)), after = new Set(picking.ids);
    const changed = courseList.filter((c) => before.has(c.id) !== after.has(c.id));
    if (!changed.length) { setPicking(null); return; }
    // rule-policy: technical add-rooms-drawer 2026-12-10 owner (ADD-ROOMS-DRAWER / ROOM-COURSES): a course keeps at least one room; no configurable value.
    const lonely = changed.filter((c) => !after.has(c.id) && roomCourses.filter((x) => x.courseId === c.id && x.roomId !== room.id).length === 0);
    if (lonely.length) { setPickError(`${lonely.map((c) => c.code).join(", ")} would have no room left. Add another room to ${lonely.length === 1 ? "it" : "them"} first.`); return; }
    // rule-policy: technical room-seats-courses 2026-12-10 owner (ROOM-SEATS-COURSES): an active room keeps at least one course, as the database checks; no configurable value.
    if (room.isActive && !after.size) { setPickError(`${room.name} is active: it needs at least one course. Make it inactive first to take every course off.`); return; }
    setBusy(true); setPickError("");
    const done: string[] = [];
    try {
      for (const c of [...changed].sort((a, b) => Number(!after.has(a.id)) - Number(!after.has(b.id)))) {
        const others = roomCourses.filter((x) => x.courseId === c.id && x.roomId !== room.id);
        const ids = after.has(c.id) ? [...others.map((x) => x.roomId), room.id] : others.map((x) => x.roomId);
        const main = others.find((x) => x.isMain)?.roomId ?? null;
        await courseRoomsSet(c.id, ids, main);
        done.push(c.code);
      }
      setPicking(null); setNotice(`Courses saved for ${room.name} (${done.join(", ")}).`);
    } catch (e) {
      setPickError(`${done.length ? `Saved ${done.join(", ")}; ` : ""}${e instanceof Error ? e.message : "Not saved."}`);
    } finally { setBusy(false); void load(); }
  };

  const run = async (work: () => PromiseLike<{ error: { message: string } | null }>, message: string, after?: () => void) => {
    setBusy(true); setError(""); setNotice("");
    try {
      const { error: e } = await work();
      if (e) throw new Error(/duplicate|unique/i.test(e.message) ? (/avetmiss/i.test(e.message) ? "That AVETMISS location ID is already used by another location." : "That name is already used.") : e.message);
      await load(); setNotice(message); after?.();
    } catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(false); }
  };
  // ROOM-SEATS-COURSES (owner 2026-12-10: "Seats are mandatory for every room ... rooms are linked to courses the same way trainers are"):
  // a room is saved with its seats, location and courses (and the courses it is the main room of) in one call; the database refuses the same.
  // rule-policy: technical room-seats-courses 2026-12-10 owner (ROOM-SEATS-COURSES): seats and courses of a room, saved by room_save with its checks; no configurable value.
  const saveRoom = (d: RoomDraft, after?: () => void) => {
    if (!d.name.trim()) return;
    const cap = Number(d.capacity);
    // rule-policy: technical room-seats-courses 2026-12-10 owner (ROOM-SEATS-COURSES): seats and courses of a room; the database decides; no configurable value.
    if (!d.capacity.trim() || !Number.isInteger(cap) || cap < 1 || cap > 10000) { setError("Seats must be a whole number from 1 to 10000."); return; }
    if (!d.locationId) { setError("Choose the room's location."); return; }
    if (d.isActive && !d.courseIds.length) { setError("Pick the courses that use the room before making it active."); return; }
    void run(async () => {
      // rule-policy: technical room-seats-courses 2026-12-10 owner (ROOM-SEATS-COURSES): seats and courses of a room; the database decides; no configurable value.
      const { error: e } = await supabase.rpc("room_save", { p_id: d.id, p_name: d.name.trim(), p_capacity: cap, p_location: d.locationId, p_active: d.isActive,
        p_courses: d.courseIds, p_main: d.mainIds.filter((id) => d.courseIds.includes(id)) });
      return { error: e };
    }, `${d.name.trim()} saved.`, after);
  };
  // ROOM-STATUS-PICK (owner 2026-12-09): the Status drop-down. ROOM-SEATS-COURSES: Active on a room without seats or courses opens its Details first.
  const setRoomStatus = async (r: Room, p: { isActive: boolean; capacity?: number }) => {
    const { error: e } = await supabase.from("classrooms").update({ is_active: p.isActive, ...(p.capacity ? { capacity: p.capacity } : {}) }).eq("id", r.id);
    if (e) throw new Error(e.message);
    await load(); setError(""); setNotice(`${r.name} ${p.isActive ? `is active${p.capacity ? ` with ${p.capacity} seats` : ""}` : "is inactive"}.`);
  };
  // rule-policy: technical room-seats-courses 2026-12-10 owner (ROOM-SEATS-COURSES): seats and courses of a room; the database decides; no configurable value.
  const needsSetup = (r: Room) => { setError(""); setNotice(`${r.name}: ${!r.capacity ? "enter its seats" : ""}${!r.capacity && !coursesOf(r.id).length ? " and " : ""}${!coursesOf(r.id).length ? "pick the courses that use it" : ""}, then tick Active and save.`); setOpen({ id: r.id, tab: "details" }); };
  const deleteNotReady = async () => {
    if (!deleting) return;
    setBusy(true); setDeleteError("");
    const gone: string[] = [], failed: string[] = [];
    for (const r of deleting) {
      const { error: e } = await supabase.from("classrooms").delete().eq("id", r.id);
      if (e) failed.push(`${r.name}: ${e.message}`); else gone.push(r.name);
    }
    setBusy(false);
    if (failed.length) setDeleteError(`${gone.length ? `Deleted: ${gone.join(", ")}. ` : ""}Not deleted: ${failed.join("; ")}`);
    else { setDeleting(null); setNotice(`Deleted: ${gone.join(", ")}.`); }
    if (gone.length) { if (open && gone.length && deleting.some((r) => r.id === open.id)) setOpen(null); await load(); }
  };
  const deleteRoom = (r: Room) => {
    if (!window.confirm(`Delete the room ${r.name}? Classes booked in it will show "No room". To keep them, untick Active instead.`)) return;
    void run(() => supabase.from("classrooms").delete().eq("id", r.id), `${r.name} deleted.`, () => setOpen(null));
  };
  const saveLocation = () => {
    if (!loc || !loc.name.trim()) return;
    const d = { ...loc, avetmissId: loc.avetmissId.trim(), suburb: loc.suburb.trim(), postcode: loc.postcode.trim(), countryCode: loc.countryCode.trim() || "1101" };
    const problem = avetmissProblem(d);
    if (problem) { setError(problem); return; }
    const values = { name: loc.name.trim(), address: loc.address.trim() || null, kind: loc.kind, is_active: loc.isActive,
      avetmiss_location_id: d.avetmissId || null, suburb: d.suburb || null, postcode: d.postcode || null, state_code: loc.stateCode || null, country_code: d.countryCode };
    void run(() => loc.id ? supabase.from("locations").update(values).eq("id", loc.id) : supabase.from("locations").insert(values), `${values.name} saved.`, () => setLoc(null));
  };
  const deleteLocation = (l: Location) => {
    const n = rooms.filter((r) => r.locationId === l.id).length;
    if (!window.confirm(`Delete the location ${l.name}? Its ${n} room(s) stay, without a location.`)) return;
    void run(() => supabase.from("locations").delete().eq("id", l.id), `${l.name} deleted.`, () => setLoc(null));
  };
  const editLoc = (l: Location) => setLoc({ id: l.id, name: l.name, address: l.address ?? "", kind: l.kind, isActive: l.isActive, avetmissId: l.avetmissId,
    suburb: l.suburb, postcode: l.postcode, stateCode: l.stateCode, countryCode: l.countryCode || "1101" });

  // ROOMS-UNDER-LOCATIONS (owner 2026-12-09: "Make room and location properly show as sub since room is sub of location and make all columns as
  // clickable drawers"): each location is a heading row (kind, rooms, seats, AVETMISS, edit, add room) with its rooms indented under it; every
  // cell opens a drawer: the room (Details / week / open hours), the class's batch, or the location.
  // rule-policy: technical rooms-under-locations 2026-12-09 owner (ROOMS-UNDER-LOCATIONS): layout and drawers only; no configurable value.
  const locRow = (g: string) => {
    const l = locations.find((x) => x.id === g) ?? null, list = rooms.filter((r) => (r.locationId ?? "") === g), missing = l ? avetmissMissing(l) : [];
    // ROOM-SEATS-COURSES: the location's seats add up every room's seats (the active rooms' share shown when some are inactive).
    // rule-policy: technical room-seats-courses 2026-12-10 owner (ROOM-SEATS-COURSES): seats and courses of a room; the database decides; no configurable value.
    const seatsHere = list.reduce((s2, r) => s2 + (r.capacity ?? 0), 0), seatsOn = list.filter((r) => r.isActive).reduce((s2, r) => s2 + (r.capacity ?? 0), 0);
    return <tr key={`loc-${g}`} className={`cursor-pointer bg-background-100/70 hover:bg-primary-50/50 ${l && !l.isActive ? "opacity-60" : ""}`} onClick={() => { if (l && canEdit) editLoc(l); }} data-testid="location-row">
      <td colSpan={10} className="px-3 py-2"><span className="flex flex-wrap items-center gap-2 text-sm">
        <i className="ri-map-pin-2-line text-primary-600" aria-hidden="true" /><b className="text-foreground-950" title={l?.address ?? undefined}>{l?.name ?? "No location"}</b>
        {l ? <span className="text-xs capitalize text-foreground-600">{l.kind}{l.isActive ? "" : " · inactive"}</span> : null}
        <span className="text-xs text-foreground-600" data-testid="location-seats">· {list.length} room{list.length === 1 ? "" : "s"} · {seatsHere} seats{seatsOn !== seatsHere ? ` (${seatsOn} in active rooms)` : ""}</span>
        {missing.length ? <span title={`Missing: ${missing.join(", ")}`} className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900 ring-1 ring-amber-200"><i className="ri-error-warning-line mr-0.5" aria-hidden="true" />AVETMISS</span> : null}
        {l && canEdit ? <span className="ml-auto flex gap-1.5">
          <button type="button" onClick={(e) => { e.stopPropagation(); editLoc(l); }} className="rounded-md px-2 py-0.5 text-xs font-semibold text-primary-700 hover:bg-primary-100"><i className="ri-pencil-line mr-0.5" aria-hidden="true" />Edit location</button>
          {/* // rule-policy: technical room-seats-courses 2026-12-10 owner (ROOM-SEATS-COURSES): seats and courses of a room; the database decides; no configurable value. */}
          <button type="button" onClick={(e) => { e.stopPropagation(); setNotice(""); setRoomDraft({ id: null, name: "", capacity: "", isActive: false, locationId: l.id, courseIds: [], mainIds: [] }); }}
            className="rounded-md px-2 py-0.5 text-xs font-semibold text-primary-700 hover:bg-primary-100" data-testid="location-add-room"><i className="ri-add-line mr-0.5" aria-hidden="true" />Add room</button></span> : null}
      </span></td>
    </tr>;
  };
  const row = (r: Room) => {
    // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
    const st = statusOf(r), list = byRoom.get(r.id) ?? [], used = list.filter((c) => !c.tentative).reduce((s, c) => s + classHours(c), 0), live = inUse(r.id), cap = hours[r.id] ?? 0;
    const pill = { now: ["bg-primary-50 text-primary-800 ring-primary-200", "In use now"], free: ["bg-emerald-50 text-emerald-800 ring-emerald-200", "Free now"],
      closed: ["bg-amber-50 text-amber-900 ring-amber-200", "No open hours"], inactive: ["bg-background-100 text-foreground-600 ring-background-200", "Inactive"] }[st];
    const go = (tab: "slots" | "week" | "hours" | "details") => (e: React.MouseEvent) => { e.stopPropagation(); setOpen({ id: r.id, tab }); };
    const openLive = (e: React.MouseEvent) => { e.stopPropagation(); if (live?.cohortId) navigate(`/admin/lms/batch/${live.cohortId}?tab=classes&class=${live.id}`); else setOpen({ id: r.id, tab: "week" }); };
    return <tr key={r.id} className={`${rowCls} ${r.isActive ? "" : "opacity-60"}`} onClick={() => setOpen({ id: r.id, tab: "slots" })} data-testid="room-row">
      <td className="py-2 pl-7 pr-3"><button type="button" className="flex items-center gap-1.5 text-left font-semibold text-foreground-950 hover:underline" onClick={go("details")} title="Open the room">
        <i className="ri-corner-down-right-line text-foreground-400" aria-hidden="true" />{r.name}</button></td>
      <td className="px-3 py-2 text-right tabular-nums hover:underline" onClick={go("details")} title="Seats">{r.capacity ?? (r.isActive ? <span className="text-xs font-semibold text-amber-800" data-testid="room-needs-seats">Add seats</span> : "—")}</td>
      <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}><span className="flex flex-wrap items-center gap-1.5">
        {canEdit ? <RoomStatusPick name={r.name} isActive={r.isActive} capacity={r.capacity} courses={coursesOf(r.id).length} onNeedsSetup={() => needsSetup(r)} disabled={busy} onSave={(p) => setRoomStatus(r, p)} /> : null}
        {st !== "inactive" || !canEdit ? <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${pill[0]}`}>{pill[1]}</span> : null}
        {notReady(r) ? <span className="whitespace-nowrap rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-800 ring-1 ring-red-200" title={`Not ready: no ${missing(r).join(", no ")}`} data-testid="room-not-ready">Not ready: no {missing(r).join(", ")}</span> : null}
        {notReady(r) && canEdit ? <button type="button" className="inline-flex items-center gap-0.5 text-xs font-semibold text-red-700 hover:underline" disabled={busy} onClick={() => setDeleting([r])} data-testid="room-delete">
          <i className="ri-delete-bin-line" aria-hidden="true" />Delete</button> : null}</span></td>
      <td className="max-w-[16rem] px-3 py-2" onClick={(e) => e.stopPropagation()} data-testid="room-courses">{(() => {
        // rule-policy: technical room-courses 2026-12-10 owner (ROOM-COURSES): a room's courses shown and picked from Resources › Rooms; saved by course_rooms_set with its checks; no configurable value.
        const mine = coursesOf(r.id), open2 = () => { setNotice(""); setPickError(""); setPicking({ room: r, ids: mine.map((c) => c.id) }); };
        const can = canEdit;
        return <span className="flex flex-wrap items-center gap-1">
          {/* // rule-policy: technical room-courses 2026-12-10 owner (ROOM-COURSES): a room's courses shown and picked from Resources › Rooms; saved by course_rooms_set with its checks; no configurable value. */}
          {mine.slice(0, 3).map((c) => <span key={c.id} title={`${c.name}${c.isMain ? " (main room of this course)" : ""}`} data-testid={c.isMain ? "room-course-main" : undefined}
            className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ring-1 ${c.isMain ? "bg-accent-50 text-accent-900 ring-accent-300" : "bg-primary-50 text-primary-800 ring-primary-200"}`}>{c.isMain ? <i className="ri-star-fill mr-0.5" aria-hidden="true" /> : null}{c.code}</span>)}
          {/* // rule-policy: technical room-courses 2026-12-10 owner (ROOM-COURSES): a room's courses shown and picked from Resources › Rooms; saved by course_rooms_set with its checks; no configurable value. */}
          {mine.length > 3 ? <span className="text-[11px] text-foreground-600" title={mine.slice(3).map((c) => c.code).join(", ")}>+{mine.length - 3}</span> : null}
          {/* // rule-policy: technical room-courses 2026-12-10 owner (ROOM-COURSES): a room's courses shown and picked from Resources › Rooms; saved by course_rooms_set with its checks; no configurable value. */}
          {!mine.length ? <span className="text-xs text-foreground-500">No courses</span> : null}
          {/* // rule-policy: technical room-courses 2026-12-10 owner (ROOM-COURSES): a room's courses shown and picked from Resources › Rooms; saved by course_rooms_set with its checks; no configurable value. */}
          {can ? <button type="button" onClick={open2} className="text-xs font-semibold text-primary-700 hover:underline" data-testid="room-courses-pick">{mine.length ? "Change" : "Pick courses"}</button> : null}
        </span>; })()}</td>
      <td className="max-w-[18rem] truncate px-3 py-2 text-xs text-foreground-600 hover:underline" onClick={openLive} title={live ? "Open the class's batch" : "Open the week"}>{live ? <><b className="text-foreground-900">{live.unitCode ?? live.courseCode}</b> · {live.cohortName ?? live.batch} until {live.end.slice(0, 5)}</> : "—"}</td>
      <td className="px-3 py-2 text-right tabular-nums hover:underline" onClick={go("week")} title="Open the week">{list.length}</td>
      <td className="px-3 py-2 text-right tabular-nums hover:underline" onClick={go("week")} title="Open the week">{fmtH(used)}</td>
      <td className="px-3 py-2 text-right tabular-nums hover:underline" onClick={go("hours")} title="Open hours">{cap ? fmtH(cap) : "closed"}</td>
      <td className="w-28 px-3 py-2" onClick={go("hours")} title="Open hours"><Meter value={used} max={cap} /></td>
    </tr>;
  };

  return <SidePopups><div className="mx-auto max-w-7xl space-y-5 pb-12" data-testid="resources-rooms">
    <ResourceHeader icon="ri-door-open-line" title="Rooms"
      subtitle={loading ? "Loading…" : `${rooms.filter((r) => r.isActive).length} active rooms in ${locations.length} location${locations.length === 1 ? "" : "s"} · ${seats} seats`}
      actions={<>
        <button type="button" className={ghostBtn} onClick={() => setBoard(true)}><i className="ri-layout-grid-line" aria-hidden="true" />Room use by week</button>
        {canEdit ? <AxcelerateResourceImport kind="rooms" onDone={() => void load()} /> : null}
        {canEdit ? <button type="button" className={ghostBtn} onClick={() => { setNotice(""); setLoc({ id: null, name: "", address: "", kind: "theory", isActive: true, ...NEW_AVETMISS }); }}><i className="ri-map-pin-add-line" aria-hidden="true" />Add location</button> : null}
        {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
        {canEdit ? <button type="button" className={primaryBtn} onClick={() => { setNotice(""); setRoomDraft({ id: null, name: "", capacity: "", isActive: false, locationId: place || locations[0]?.id || null, courseIds: [], mainIds: [] }); }}><i className="ri-add-line" aria-hidden="true" />Add room</button> : null}
      </>} />

    <Toolbar>
      <SearchBox value={search} onChange={setSearch} placeholder="Search rooms" />
      {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
      <Chips label="Room status" value={status} onChange={setStatus} options={[{ id: "all", label: "All", count: rooms.length }, { id: "now", label: "In use", count: count("now") },
        { id: "free", label: "Free", count: count("free") }, { id: "closed", label: "No hours", count: count("closed") }, { id: "inactive", label: "Inactive", count: count("inactive") },
        { id: "notready", label: "Not ready", count: rooms.filter(notReady).length }]} />
      {canEdit && status === "notready" && shown.length ? <button type="button" className={dangerBtn} onClick={() => setDeleting(shown)} data-testid="rooms-delete-not-ready">
        <i className="ri-delete-bin-line" aria-hidden="true" />Delete {shown.length} not ready</button> : null}
      <SearchableSelect aria-label="Location" value={place} onChange={(e) => setPlace(e.target.value)} className="rounded-xl border-0 bg-background-100 px-3 py-2 text-sm">
        <option value="">All locations</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </SearchableSelect>
      <WeekStepper week={week} />
    </Toolbar>

    {deleting ? <DeleteNotReadyDrawer noun="room" items={deleting.map((r) => ({ id: r.id, name: r.name, why: `no ${missing(r).join(", no ")}` }))}
      goes={["The room and its course links", "Classes booked in it show \"No room\" until another room is picked", "A room from aXcelerate waits again under Import rooms from aXcelerate after the next import, and is imported only with its location, seats and courses"]}
      busy={busy} error={deleteError} onCancel={() => { setDeleting(null); setDeleteError(""); }} onConfirm={() => void deleteNotReady()} /> : null}
    {error ? <Banner tone="error" onClose={() => setError("")}>{error}</Banner> : null}
    {notice ? <Banner tone="ok" onClose={() => setNotice("")}>{notice}</Banner> : null}

    {loading ? <LoadingState variant="list" rows={6} label="Loading rooms" />
      : !rooms.length ? <Empty icon="ri-door-open-line" title="No rooms yet" text="Add the rooms classes are held in. Batches, timetables and the Resource calendar pick rooms from here." />
      : !shown.length ? <Empty icon="ri-search-line" title="No rooms match" text="Try another search or filter." />
      // rule-policy: technical room-courses 2026-12-10 owner (ROOM-COURSES): a room's courses shown and picked from Resources › Rooms; saved by course_rooms_set with its checks; no configurable value.
      : <ResourceTable head={["Location / room", "Seats", "Status", "Courses", "In use now", "Classes", "Booked h", "Open h", "Use"]} right={[1, 5, 6, 7]}>{groups.flatMap((g) => [locRow(g), ...shown.filter((r) => (r.locationId ?? "") === g).map(row)])}</ResourceTable>}

    {current && open ? <Drawer title={`${current.name} · ${locName(current.locationId)}`} onClose={() => setOpen(null)} testId="room-drawer">
      {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
      <p className="mb-3 text-sm text-foreground-600">{locName(current.locationId)} · {current.capacity ? `${current.capacity} seats` : "seats not set"}{current.isActive ? "" : " · inactive"}</p>
      <PopupTabs value={open.tab} onChange={(tab) => setOpen({ ...open, tab })} tabs={[{ id: "slots", label: "Availability", icon: "ri-layout-row-line" }, { id: "week", label: week.thisWeek ? "This week" : "That week", icon: "ri-calendar-line" },
        // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
        { id: "hours", label: "Open hours", icon: "ri-time-line" }, { id: "details", label: "Details", icon: "ri-settings-3-line" }]} />
      {open.tab === "slots" ? <AvailabilityTimeline key={current.id} kind="room" id={current.id} onBook={() => setBooking(true)} />
        : open.tab === "week" ? <WeekPlanner monday={week.monday} classes={byRoom.get(current.id) ?? []} hours={roomAvail[current.id]?.hours ?? []} timeOff={roomAvail[current.id]?.off ?? []} show="room" />
        // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
        : open.tab === "hours" ? <ResourceAvailability key={current.id} single kind={ROOM_KIND} canEdit={canEdit} initial={current.id}
          options={[{ id: current.id, name: current.name, group: locName(current.locationId), detail: "" }]}
          onSaved={(m) => { setNotice(m); void load(); }} onError={(e) => setError(e instanceof Error ? e.message : "Not saved.")} />
        : <RoomForm key={current.id} initial={{ id: current.id, name: current.name, capacity: current.capacity ? String(current.capacity) : "", isActive: current.isActive, locationId: current.locationId,
            courseIds: coursesOf(current.id).map((c) => c.id), mainIds: coursesOf(current.id).filter((c) => c.isMain).map((c) => c.id) }}
          locations={locations} courses={courseList} canEdit={canEdit} busy={busy} onSave={(d) => saveRoom(d)} onDelete={() => deleteRoom(current)} />}
    </Drawer> : null}
    {picking ? <Drawer width="narrow" title={`Courses that use ${picking.room.name}`} onClose={() => { if (!busy) setPicking(null); }} testId="room-courses-drawer">
      <div className="space-y-3 p-4 sm:p-5">
        <p className="text-sm text-foreground-700">Tick the courses that can use this room: their batches and classes can be put in it. Each course also shows it under its Rooms.
          {picking.room.isActive ? " An active room keeps at least one course." : " This room is inactive: pick its courses now, then make it active."}</p>
        {pickError ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{pickError}</p> : null}
        <CoursesMultiSelect courses={courseList} value={picking.ids} onChange={(ids) => setPicking({ ...picking, ids })} disabled={busy} emptyNote="No course uses this room" />
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostBtn} disabled={busy} onClick={() => setPicking(null)}>Cancel</button>
          <button type="button" className={primaryBtn} disabled={busy} onClick={() => void savePick()} data-testid="room-courses-save">{busy ? "Saving…" : "Save courses"}</button>
        </div>
      </div>
    </Drawer> : null}
    {booking ? <Modal open title="Book a class: catch-up batches" width="max-w-6xl" onClose={() => setBooking(false)}><LmsUnitBatchesPage type="catchup" /></Modal> : null}

    {roomDraft ? <Modal open title="Add room" width="max-w-md" onClose={() => setRoomDraft(null)}>
      <RoomForm initial={roomDraft} locations={locations} courses={courseList} canEdit busy={busy} onSave={(d) => saveRoom(d, () => setRoomDraft(null))} />
    </Modal> : null}

    {loc ? <Drawer width="narrow" title={loc.id ? `Location · ${loc.name}` : "Add location"} onClose={() => setLoc(null)} testId="location-drawer"
      actions={<>
        {loc.id ? <button type="button" className={`${dangerBtn} mr-auto`} disabled={busy} onClick={() => { const l = locations.find((x) => x.id === loc.id); if (l) deleteLocation(l); }}>Delete</button> : null}
        <button type="button" className={ghostBtn} onClick={() => setLoc(null)}>Cancel</button>
        <button type="button" className={primaryBtn} disabled={busy || !loc.name.trim()} onClick={saveLocation}>{busy ? "Saving…" : "Save location"}</button></>}>
      <div className="space-y-3">
        {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
        <label className={label}>Name<input autoFocus maxLength={120} className={field} value={loc.name} placeholder="e.g. Level 8, 123 Example St" onChange={(e) => setLoc({ ...loc, name: e.target.value })} /></label>
        <label className={label}>Address<input maxLength={300} className={field} value={loc.address} onChange={(e) => setLoc({ ...loc, address: e.target.value })} /></label>
        <label className={label}>Used for
          <SearchableSelect className={field} value={loc.kind} onChange={(e) => setLoc({ ...loc, kind: e.target.value as LocDraft["kind"] })}>
            <option value="theory">Theory classes</option><option value="practical">Practical classes (workshop)</option>
          </SearchableSelect></label>
        <label className="flex items-center gap-2 text-sm text-foreground-800"><input type="checkbox" checked={loc.isActive} onChange={(e) => setLoc({ ...loc, isActive: e.target.checked })} />Active (shown in room lists)</label>
        <fieldset className="rounded-xl border border-background-200 p-3" data-testid="location-avetmiss-form">
          <legend className="px-1 text-xs font-semibold text-foreground-700">AVETMISS / NCVER</legend>
          <div className="grid grid-cols-2 gap-3">
            {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
            <label className={label}>Location ID<input maxLength={10} className={field} value={loc.avetmissId} placeholder="e.g. MELB1" onChange={(e) => setLoc({ ...loc, avetmissId: e.target.value.replace(/[^A-Za-z0-9 ]/g, "") })} /></label>
            <label className={label}>Suburb<input maxLength={50} className={field} value={loc.suburb} onChange={(e) => setLoc({ ...loc, suburb: e.target.value })} /></label>
            {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
            <label className={label}>Postcode<input inputMode="numeric" maxLength={4} className={field} value={loc.postcode} onChange={(e) => setLoc({ ...loc, postcode: e.target.value.replace(/\D/g, "") })} /></label>
            <label className={label}>State
              <SearchableSelect className={field} value={loc.stateCode} onChange={(e) => setLoc({ ...loc, stateCode: e.target.value })}>
                <option value="">Choose</option>{avetmissOptions(codes, "state", loc.stateCode).map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
              </SearchableSelect></label>
            {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
            <label className={label}>Country code<input inputMode="numeric" maxLength={4} className={field} value={loc.countryCode} placeholder="1101" onChange={(e) => setLoc({ ...loc, countryCode: e.target.value.replace(/\D/g, "") })} />
              <span className="mt-0.5 block font-normal text-foreground-500">1101 = Australia</span></label>
          </div>
        </fieldset>
        {loc.id ? <div className="rounded-xl border border-background-200 p-3" data-testid="location-rooms">
          <p className="mb-1.5 text-xs font-semibold text-foreground-700">Rooms in this location</p>
          {rooms.filter((r) => r.locationId === loc.id).map((r) => <button key={r.id} type="button" onClick={() => { setLoc(null); setOpen({ id: r.id, tab: "details" }); }}
            className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-sm hover:bg-primary-50"><span><i className="ri-corner-down-right-line mr-1 text-foreground-400" aria-hidden="true" />{r.name}</span>
            <span className="text-xs text-foreground-600">{r.capacity ? `${r.capacity} seats` : "no seats"}{r.isActive ? "" : " · inactive"}</span></button>)}
          {/* // rule-policy: technical room-seats-courses 2026-12-10 owner (ROOM-SEATS-COURSES): seats and courses of a room; the database decides; no configurable value. */}
          {canEdit ? <button type="button" className="mt-1 text-xs font-semibold text-primary-700 hover:underline" onClick={() => { const id = loc.id; setLoc(null); setRoomDraft({ id: null, name: "", capacity: "", isActive: false, locationId: id, courseIds: [], mainIds: [] }); }}>
            <i className="ri-add-line mr-0.5" aria-hidden="true" />Add room here</button> : null}
        </div> : null}
        <div className="flex justify-end"><AxcelerateRecordImport kind="locations" onDone={() => void load()} /></div>
      </div>
    </Drawer> : null}

    {board ? <Modal open title="Room use by week" width="max-w-6xl" onClose={() => setBoard(false)}><RoomsBoard canEdit={canEdit} /></Modal> : null}
  </div></SidePopups>;
}

function RoomForm({ initial, locations, courses, canEdit, busy, onSave, onDelete }: {
  initial: RoomDraft; locations: Location[]; courses: RtoCourse[]; canEdit: boolean; busy: boolean; onSave: (d: RoomDraft) => void; onDelete?: () => void;
}) {
  const [d, setD] = useState(initial);
  // rule-policy: technical room-seats-courses 2026-12-10 owner (ROOM-SEATS-COURSES): seats and courses of a room, saved by room_save with its checks; no configurable value.
  const seats = Number(d.capacity), seatsOk = !!d.capacity && Number.isInteger(seats) && seats >= 1 && seats <= 10000;
  const missing = [!d.name.trim() ? "a name" : "", !seatsOk ? "the seats" : "", !d.locationId ? "a location" : ""].filter(Boolean);
  const canActivate = seatsOk && d.courseIds.length > 0;
  const toggleMain = (id: string) => setD({ ...d, mainIds: d.mainIds.includes(id) ? d.mainIds.filter((x) => x !== id) : [...d.mainIds, id] });
  return <div className="space-y-3">
    {/* // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value. */}
    <label className={label}>Room name <span className="text-red-700">*</span><input autoFocus disabled={!canEdit} maxLength={120} className={field} value={d.name} placeholder="e.g. Room 8.1" onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
    {/* // rule-policy: technical room-seats-courses 2026-12-10 owner (ROOM-SEATS-COURSES): seats are required, a whole number from 1 to 10000; no configurable value. */}
    <label className={label}>Seats <span className="text-red-700">*</span><input required disabled={!canEdit} inputMode="numeric" className={field} value={d.capacity} placeholder="e.g. 25" onChange={(e) => setD({ ...d, capacity: e.target.value.replace(/\D/g, "") })} data-testid="room-seats" />
      {d.capacity && !seatsOk ? <span className="mt-0.5 block font-normal text-red-700">A whole number from 1 to 10000.</span> : null}</label>
    <label className={label}>Location <span className="text-red-700">*</span>
      <SearchableSelect disabled={!canEdit} className={field} value={d.locationId ?? ""} onChange={(e) => setD({ ...d, locationId: e.target.value || null })}>
        <option value="">Choose a location</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </SearchableSelect></label>
    <div data-testid="room-form-courses">
      <p className={`${label} mb-1`}>Courses that use this room {d.isActive ? <span className="text-red-700">*</span> : null}</p>
      <CoursesMultiSelect courses={courses} value={d.courseIds} disabled={!canEdit} emptyNote="No course yet: the room stays inactive until it has one"
        onChange={(ids) => setD({ ...d, courseIds: ids, mainIds: d.mainIds.filter((x) => ids.includes(x)), isActive: d.isActive && ids.length > 0 })} />
      {d.courseIds.length ? <div className="mt-1.5 flex flex-wrap gap-1" data-testid="room-form-main">
        <span className="w-full text-[11px] text-foreground-600">Star the courses this is the main room of{d.isActive ? "" : " (an inactive room is never a main room)"}:</span>
        {courses.filter((c) => d.courseIds.includes(c.id)).map((c) => { const on = d.mainIds.includes(c.id);
          return <button key={c.id} type="button" disabled={!canEdit || !d.isActive} onClick={() => toggleMain(c.id)} aria-pressed={on} title={on ? "Main room of this course" : "Make this the course's main room"}
            className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ring-1 disabled:opacity-60 ${on ? "bg-accent-50 text-accent-900 ring-accent-300" : "bg-primary-50 text-primary-800 ring-primary-200"}`}>
            <i className={`${on ? "ri-star-fill" : "ri-star-line"} mr-0.5`} aria-hidden="true" />{c.code}</button>; })}
      </div> : null}
    </div>
    <label className="flex items-center gap-2 text-sm text-foreground-800"><input disabled={!canEdit || (!d.isActive && !canActivate)} type="checkbox" checked={d.isActive} onChange={(e) => setD({ ...d, isActive: e.target.checked })} data-testid="room-active" />Active (can be booked)</label>
    {!canActivate ? <p className="text-xs font-semibold text-amber-800" data-testid="room-seats-first">{!seatsOk && !d.courseIds.length ? "Enter the seats and pick a course first" : !seatsOk ? "Enter the seats first" : "Pick a course first"}: a room is active only with its seats and at least one course.</p> : null}
    {canEdit ? <div className="flex flex-wrap items-center gap-2 pt-2">
      {onDelete ? <button type="button" className={dangerBtn} disabled={busy} onClick={onDelete}><i className="ri-delete-bin-line" aria-hidden="true" />Delete</button> : null}
      {missing.length ? <span className="ml-auto text-xs text-foreground-600">Add {missing.join(", ")} to save.</span> : null}
      <button type="button" className={`${primaryBtn} ${missing.length ? "" : "ml-auto"}`} disabled={busy || missing.length > 0} onClick={() => onSave(d)} data-testid="room-save">{busy ? "Saving…" : "Save room"}</button>
    </div> : <p className="text-sm text-foreground-600">Only an RTO Manager can change rooms.</p>}
  </div>;
}
