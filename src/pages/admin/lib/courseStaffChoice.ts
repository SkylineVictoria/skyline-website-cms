// STAFF-BEFORE-FINISH (owner 2026-12-09): the course's trainers and rooms as picked on the course setup's last screen, in the
// trainers and rooms dialog and on the course's Rooms tab (every trainer and every active room, no availability check; the current ones ticked).
// COURSE-ROOMS-MANY (owner 2026-12-09: "in wizard allow adding more than one room and trainor"): any number of trainers and rooms, one
// main trainer and one main room. Trainers are the course's confirmed trainers (course_trainers_set; an unticked one is removed), rooms
// the course's rooms (course_rooms_set, migration 20261209460000). Nothing is written into classes or batches.
// rule-policy: technical course-room-trainer 2026-12-09 owner (STAFF-BEFORE-FINISH, COURSE-ROOMS-MANY): the course's trainers and rooms come before Finish; no configurable value.
import { asmAdmin } from "@/lib/assessment/api";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto, rtoFlow, type LocationRooms, type StaffOption } from "@/pages/admin/lib/rto";
import { courseTrainersSet, forgetCourseTrainers, useCourseTrainers } from "@/pages/admin/lib/courseTrainers";
import { courseLocationsSet, forgetCourseLocations, useCourseLocations } from "@/pages/admin/lib/courseLocations";

export type CourseRoomOption = { id: string; name: string; locationId: string; location: string; kind: string | null; capacity: number | null };

export type CourseStaffChoice = { staff: StaffOption[] | null; rooms: CourseRoomOption[] | null;
  trainerIds: string[]; roomIds: string[]; mainTrainer: string; mainRoom: string;
  toggleTrainer: (id: string) => void; toggleRoom: (id: string) => void; setMainTrainer: (id: string) => void; setMainRoom: (id: string) => void;
  ready: boolean; save: () => Promise<void>;
  /** The trainers and rooms assigned to the course now. */
  assignedTrainers: Set<string>; assignedRooms: Set<string>; currentTrainer: string; currentRoom: string };

// The rooms picked for the course (course_default_rooms, one row per room, one main); null = not readable.
const roomListeners = new Set<() => void>();
export type RoomUse = "theory" | "practical" | "both";
export async function courseRooms(courseId: string): Promise<{ roomId: string; isMain: boolean; use: RoomUse }[] | null> {
  const { data, error } = await supabase.from("course_default_rooms").select("room_id, is_main, use_for").eq("course_id", courseId);
  if (error) return null;
  return ((data ?? []) as { room_id: string; is_main: boolean; use_for: RoomUse | null }[]).map((r) => ({ roomId: r.room_id, isMain: !!r.is_main, use: r.use_for ?? "theory" }));
}
// ROOM-USE-BOTH (owner 2026-12-13): one room's use for the course (theory, practical, both; both false = taken off), course_room_use_set.
// rule-policy: technical room-use-both 2026-12-13 owner (ROOM-USE-BOTH): a course room is used for theory, practical or both; no configurable value.
export async function courseRoomUseSet(courseId: string, roomId: string, theory: boolean, practical: boolean): Promise<void> {
  const { error } = await supabase.rpc("course_room_use_set", { p_course: courseId, p_room: roomId, p_theory: theory, p_practical: practical });
  if (error) throw new Error(error.message);
  roomListeners.forEach((f) => f());
}
/** The course's main room (kept for callers that need one). */
export async function courseDefaultRoom(courseId: string): Promise<string | null> {
  const list = await courseRooms(courseId);
  return list?.find((r) => r.isMain)?.roomId ?? list?.[0]?.roomId ?? null;
}
export async function courseRoomsSet(courseId: string, roomIds: string[], mainRoom: string | null): Promise<void> {
  const { error } = await supabase.rpc("course_rooms_set", { p_course: courseId, p_rooms: roomIds, p_main: mainRoom || null });
  if (error) throw new Error(error.message);
  roomListeners.forEach((f) => f());
}
export function useRoomVersion(): number {
  const [v, setV] = useState(0);
  useEffect(() => { const f = () => setV((x) => x + 1); roomListeners.add(f); return () => { roomListeners.delete(f); }; }, []);
  return v;
}

// ACTIVE-TRAINERS-ONLY (owner 2026-12-10: "only active must be visible to tick"): active staff with the Trainer role. rto_admin's staff_list
// has no isTrainer (every trainer showed "Not a trainer role"); asm_admin's has it. Unreadable = rto_admin's active staff, as before.
// rule-policy: technical active-trainers-only 2026-12-10 owner (ACTIVE-TRAINERS-ONLY): pickers list active staff with the Trainer role; no configurable value.
export async function activeTrainers(): Promise<StaffOption[]> {
  try { return (await asmAdmin<StaffOption[]>("staff_list")).filter((s) => s.isTrainer); }
  catch { return rto<StaffOption[]>("staff_list"); }
}

/** Active rooms with their location, for the pickers. */
export function useActiveRooms(): CourseRoomOption[] | null {
  const [rooms, setRooms] = useState<CourseRoomOption[] | null>(null);
  useEffect(() => {
    rtoFlow<LocationRooms[]>("locations_rooms").then((l) => setRooms(l.flatMap((x) => x.id ? x.rooms.filter((r) => r.isActive)
      .map((r) => ({ id: r.id, name: r.name, locationId: x.id as string, location: x.name, kind: x.kind, capacity: r.capacity ?? null })) : []))).catch(() => setRooms([]));
  }, []);
  return rooms;
}

/** The course's trainers and rooms: every trainer and every active room (no availability check), the current ones ticked. */
export function useCourseStaffChoice(courseId: string): CourseStaffChoice {
  const [staff, setStaff] = useState<StaffOption[] | null>(null);
  const rooms = useActiveRooms();
  const [trainerIds, setTrainerIds] = useState<string[] | null>(null);
  const [roomIds, setRoomIds] = useState<string[] | null>(null);
  const [mainTrainer, setMainTrainer] = useState("");
  const [mainRoom, setMainRoom] = useState("");
  const [saved, setSaved] = useState<{ roomId: string; isMain: boolean }[] | null | undefined>(undefined);
  const roomVersion = useRoomVersion();
  useEffect(() => { let live = true; void courseRooms(courseId).then((r) => { if (live) setSaved(r); }); return () => { live = false; }; }, [courseId, roomVersion]);
  useEffect(() => { activeTrainers().then(setStaff).catch(() => setStaff([])); }, []);
  const ref = useMemo(() => ({ courseId }), [courseId]);
  const ct = useCourseTrainers(ref);
  const locs = useCourseLocations(ref);
  const confirmed = useMemo(() => ct.filter((x) => x.status === "confirmed"), [ct]);
  // Ticked at first: the course's confirmed trainers (main first). They load after the staff list, so the ticks follow them until staff
  // tick or untick one (they were set once to none, before the course's trainers had loaded: "0 picked").
  const trainersTouched = useRef(false);
  useEffect(() => {
    if (trainersTouched.current || !staff) return;
    setTrainerIds(confirmed.map((x) => x.staffId));
    setMainTrainer((confirmed.find((x) => x.isMain) ?? confirmed[0])?.staffId ?? "");
  }, [confirmed, staff]);
  const linked = useMemo(() => new Set([...(locs?.theory ?? []), ...(locs?.practical ?? [])].filter((l) => l.status === "confirmed").map((l) => l.locationId)), [locs]);
  // Ticked at first: the course's saved rooms; without any, the only room of a linked location (if there is just one).
  useEffect(() => {
    if (roomIds !== null || !rooms || saved === undefined || !locs) return;
    const mine = (saved ?? []).filter((r) => rooms.some((x) => x.id === r.roomId));
    if (mine.length) { setRoomIds(mine.map((r) => r.roomId)); setMainRoom((mine.find((r) => r.isMain) ?? mine[0]).roomId); return; }
    const inLinked = rooms.filter((x) => linked.has(x.locationId));
    setRoomIds(inLinked.length === 1 ? [inLinked[0].id] : []); setMainRoom(inLinked.length === 1 ? inLinked[0].id : "");
  }, [rooms, saved, locs, linked, roomIds]);
  const tIds = useMemo(() => trainerIds ?? [], [trainerIds]);
  const rIds = useMemo(() => roomIds ?? [], [roomIds]);
  const toggleTrainer = (id: string) => { trainersTouched.current = true; setTrainerIds((cur) => {
    const list = cur ?? []; const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
    setMainTrainer((m) => (next.includes(m) ? m : next[0] ?? ""));
    return next;
  }); };
  const toggleRoom = (id: string) => setRoomIds((cur) => {
    const list = cur ?? []; const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
    setMainRoom((m) => (next.includes(m) ? m : next[0] ?? ""));
    return next;
  });
  const assignedTrainers = useMemo(() => new Set(confirmed.map((x) => x.staffId)), [confirmed]);
  const assignedRooms = useMemo(() => new Set((saved ?? []).map((r) => r.roomId)), [saved]);
  const currentTrainer = (confirmed.find((x) => x.isMain) ?? confirmed[0])?.name ?? "";
  const savedMain = (saved ?? []).find((r) => r.isMain)?.roomId;
  const mainOpt = savedMain ? rooms?.find((r) => r.id === savedMain) : undefined;
  const currentRoom = mainOpt ? `${mainOpt.name} · ${mainOpt.location}` : "";
  const save = async () => {
    if (!tIds.length || !rIds.length) throw new Error("Pick at least one trainer and one room for the course first.");
    const main = tIds.includes(mainTrainer) ? mainTrainer : tIds[0];
    // the main trainer first (one main per course), then the others; trainers unticked here are taken off the course
    for (const id of [main, ...tIds.filter((x) => x !== main)]) await courseTrainersSet(courseId, id, "confirmed", id === main);
    for (const x of confirmed) if (!tIds.includes(x.staffId)) await courseTrainersSet(courseId, x.staffId, "removed");
    const mainR = rIds.includes(mainRoom) ? mainRoom : rIds[0];
    await courseRoomsSet(courseId, rIds, mainR);
    // each room's location is linked to the course (theory or practical by the location's kind); the main room's location is the main one
    const done = new Set<string>();
    for (const id of [mainR, ...rIds.filter((x) => x !== mainR)]) {
      const room = rooms?.find((r) => r.id === id);
      if (!room || done.has(room.locationId)) continue;
      done.add(room.locationId);
      await courseLocationsSet(courseId, room.locationId, room.kind === "practical" ? "practical" : "theory", "confirmed", id === mainR ? true : null);
    }
    forgetCourseTrainers(courseId); forgetCourseLocations(courseId);
  };
  return { staff, rooms, trainerIds: tIds, roomIds: rIds, mainTrainer, mainRoom, toggleTrainer, toggleRoom, setMainTrainer, setMainRoom,
    ready: tIds.length > 0 && rIds.length > 0, save, assignedTrainers, assignedRooms, currentTrainer, currentRoom };
}
