// STAFF-BEFORE-FINISH (owner 2026-12-09): the course's default trainer and room as picked on the course setup's last screen and in the
// default trainer and room dialog (every trainer and every active room, no availability check; the current ones picked first).
// rule-policy: technical course-room-trainer 2026-12-09 owner (STAFF-BEFORE-FINISH): the course's default trainer and room come before Finish; no configurable value.
import { useEffect, useMemo, useState } from "react";
import { rto, rtoFlow, type LocationRooms, type StaffOption } from "@/pages/admin/lib/rto";
import { courseTrainersSet, forgetCourseTrainers, useCourseTrainers } from "@/pages/admin/lib/courseTrainers";
import { courseLocationsSet, forgetCourseLocations, useCourseLocations } from "@/pages/admin/lib/courseLocations";

export type CourseRoomOption = { id: string; name: string; locationId: string; kind: string | null };

// (owner 2026-12-09: "Finish should come in the wizard once we select trainer and room; till that time setup is not
// finished"): the course's default trainer and room are picked on the setup's last screen; Finish stays off until both are picked and saves
// them before the batches are made. The same picker is used by the dialog for a course that already has its batches.
// rule-policy: technical course-room-trainer 2026-12-09 owner (STAFF-BEFORE-FINISH): the course's default trainer and room come before Finish; no configurable value.
export type CourseStaffChoice = { staff: StaffOption[] | null; rooms: CourseRoomOption[] | null; trainerId: string; roomId: string;
  setTrainerId: (v: string) => void; setRoomId: (v: string) => void; ready: boolean; save: () => Promise<void> };

/** The course's default trainer and room: every trainer and every active room (no availability check), the current ones picked first. */
export function useCourseStaffChoice(courseId: string): CourseStaffChoice {
  const [staff, setStaff] = useState<StaffOption[] | null>(null);
  const [rooms, setRooms] = useState<CourseRoomOption[] | null>(null);
  const [trainerId, setTrainerId] = useState("");
  const [roomId, setRoomId] = useState("");
  useEffect(() => {
    rto<StaffOption[]>("staff_list").then(setStaff).catch(() => setStaff([]));
    rtoFlow<LocationRooms[]>("locations_rooms").then((l) => setRooms(l.flatMap((x) => x.id ? x.rooms.filter((r) => r.isActive)
      .map((r) => ({ id: r.id, name: `${r.name} · ${x.name}`, locationId: x.id as string, kind: x.kind })) : []))).catch(() => setRooms([]));
  }, []);
  const ref = useMemo(() => ({ courseId }), [courseId]);
  const ct = useCourseTrainers(ref);
  const locs = useCourseLocations(ref);
  // The course's current default (its main trainer, else a confirmed one; a room of a linked location) is shown first.
  useEffect(() => {
    if (trainerId || !ct.length) return;
    const t = ct.find((x) => x.status === "confirmed" && x.isMain) ?? ct.find((x) => x.status === "confirmed");
    if (t) setTrainerId(t.staffId);
  }, [ct, trainerId]);
  useEffect(() => {
    if (roomId || !rooms?.length || !locs) return;
    const linked = new Set([...locs.theory, ...locs.practical].filter((l) => l.status === "confirmed").map((l) => l.locationId));
    const r = rooms.find((x) => linked.has(x.locationId));
    if (r) setRoomId(r.id);
  }, [rooms, locs, roomId]);
  const save = async () => {
    if (!trainerId || !roomId) throw new Error("Pick the course's trainer and room first.");
    await courseTrainersSet(courseId, trainerId, "confirmed", true);
    const room = rooms?.find((r) => r.id === roomId);
    if (room) await courseLocationsSet(courseId, room.locationId, room.kind === "practical" ? "practical" : "theory", "confirmed", true);
    forgetCourseTrainers(courseId); forgetCourseLocations(courseId);
  };
  return { staff, rooms, trainerId, roomId, setTrainerId, setRoomId, ready: !!trainerId && !!roomId, save };
}

