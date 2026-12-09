// DEFAULT-TRAINER-ROOM (owner 2026-12-09: "we don't check whether the trainer is free here, the same for the room: just create the batches;
// the next page asks this and tells the user we are not assigning a trainer and room to the classes now, but when a new student comes they
// are assigned automatically"): after Finish has created the batches, the course's default trainer and room are asked (every trainer and
// every active room, no availability check). Save links them to the course (confirmed, main); nothing is written into the classes or
// batches. Students joining a batch get them (batch_soft_sync: the course's main / confirmed trainers and the course's rooms first; a class
// where they are busy gets another free one of the course).
// rule-policy: technical course-room-trainer 2026-12-09 owner (DEFAULT-TRAINER-ROOM): the course's default trainer and room, linked to the course; no configurable value.
import { useEffect, useMemo, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { rto, rtoFlow, type LocationRooms, type StaffOption } from "@/pages/admin/lib/rto";
import { courseTrainersSet, forgetCourseTrainers, useCourseTrainers } from "@/pages/admin/lib/courseTrainers";
import { courseLocationsSet, forgetCourseLocations, useCourseLocations } from "@/pages/admin/lib/courseLocations";

type Room = { id: string; name: string; locationId: string; kind: string | null };

export default function CourseDefaultStaffDialog({ courseId, courseCode, onClose }: { courseId: string; courseCode: string; onClose: (saved: boolean) => void }) {
  const [staff, setStaff] = useState<StaffOption[] | null>(null);
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [trainerId, setTrainerId] = useState("");
  const [roomId, setRoomId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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
    if (!trainerId || !roomId || busy) return;
    setBusy(true); setError("");
    try {
      await courseTrainersSet(courseId, trainerId, "confirmed", true);
      const room = rooms?.find((r) => r.id === roomId);
      if (room) await courseLocationsSet(courseId, room.locationId, room.kind === "practical" ? "practical" : "theory", "confirmed", true);
      forgetCourseTrainers(courseId); forgetCourseLocations(courseId);
      onClose(true);
    } catch (e) { setError(e instanceof Error ? e.message : "The trainer and room were not saved."); } finally { setBusy(false); }
  };
  const sel = "mt-1 block w-full rounded-lg border border-background-300 bg-white px-2 py-1.5 text-sm font-normal disabled:bg-background-100";
  return <Modal open title={`Default trainer and room · ${courseCode}`} width="max-w-xl" onClose={() => { if (!busy) onClose(false); }}
    footer={<div className="flex flex-wrap justify-end gap-2">
      <Button variant="outline" disabled={busy} onClick={() => onClose(false)}>Later</Button>
      <Button icon="ri-check-line" disabled={busy || !trainerId || !roomId} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Button>
    </div>}>
    <div className="space-y-3" data-testid="course-default-staff">
      <p className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-900">The batches are created.</p>
      <p className="text-sm text-foreground-700">We are <b>not assigning a trainer and room</b> to the classes now. Pick the course&rsquo;s default trainer and room: when a new student joins a batch, they are assigned to that student&rsquo;s classes automatically (another trainer or room of the course where they are busy).</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-semibold text-foreground-800">Trainer
          <select className={sel} disabled={busy || staff === null} value={trainerId} onChange={(e) => setTrainerId(e.target.value)} aria-label="Default trainer for the course">
            <option value="" disabled>{staff === null ? "Loading…" : "Pick a trainer"}</option>
            {(staff ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select></label>
        <label className="text-sm font-semibold text-foreground-800">Room
          <select className={sel} disabled={busy || rooms === null} value={roomId} onChange={(e) => setRoomId(e.target.value)} aria-label="Default room for the course">
            <option value="" disabled>{rooms === null ? "Loading…" : "Pick a room"}</option>
            {(rooms ?? []).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select></label>
      </div>
      <p className="text-xs text-foreground-500">Enrolments can be opened once the course has a trainer and a room. You can change them later from the course.</p>
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}
