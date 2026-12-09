// DEFAULT-TRAINER-ROOM (owner 2026-12-09: "we don't check whether the trainer is free here, the same for the room: just create the batches;
// the next page asks this and tells the user we are not assigning a trainer and room to the classes now, but when a new student comes they
// are assigned automatically"): the course's default trainer and room (every trainer and every active room, no availability check).
// STAFF-BEFORE-FINISH (owner 2026-12-09): they are picked on the setup's last screen before Finish (CourseStaffFields); this dialog is for a
// course that has its batches but no trainer or room linked yet. Save links them to the course (confirmed, main); nothing is written into the classes or
// batches. Students joining a batch get them (batch_soft_sync: the course's main / confirmed trainers and the course's rooms first; a class
// where they are busy gets another free one of the course).
// rule-policy: technical course-room-trainer 2026-12-09 owner (DEFAULT-TRAINER-ROOM): the course's default trainer and room, linked to the course; no configurable value.
import { useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import type { CourseStaffChoice } from "@/pages/admin/lib/courseStaffChoice";
import { useCourseStaffChoice } from "@/pages/admin/lib/courseStaffChoice";

const SEL = "mt-1 block w-full rounded-lg border border-background-300 bg-white px-2 py-1.5 text-sm font-normal disabled:bg-background-100";

/** The two pickers (trainer, room); they wrap to one column on a phone. COURSE-DEFAULT-ROOM (owner 2026-12-09: "in the drop-down show the
 *  trainer and room who are assigned"): the ones assigned to the course come first, marked "assigned". */
export function CourseStaffFields({ choice, disabled }: { choice: CourseStaffChoice; disabled?: boolean }) {
  const { staff, rooms, trainerId, roomId, setTrainerId, setRoomId, assignedTrainers, assignedRooms } = choice;
  const tIn = (staff ?? []).filter((t) => assignedTrainers.has(t.id)), tOut = (staff ?? []).filter((t) => !assignedTrainers.has(t.id));
  const rIn = (rooms ?? []).filter((r) => assignedRooms.has(r.id)), rOut = (rooms ?? []).filter((r) => !assignedRooms.has(r.id));
  return <div className="grid gap-4 sm:grid-cols-2">
    <label className="min-w-0 text-sm font-semibold text-foreground-800">Trainer
      <select className={SEL} disabled={disabled || staff === null} value={trainerId} onChange={(e) => setTrainerId(e.target.value)} aria-label="Default trainer for the course">
        <option value="" disabled>{staff === null ? "Loading…" : "Pick a trainer"}</option>
        {tIn.length ? <optgroup label="Assigned to this course">{tIn.map((t) => <option key={t.id} value={t.id}>{t.name} (assigned)</option>)}</optgroup> : null}
        {tIn.length ? <optgroup label="Other trainers">{tOut.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>
          : tOut.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select></label>
    <label className="min-w-0 text-sm font-semibold text-foreground-800">Room
      <select className={SEL} disabled={disabled || rooms === null} value={roomId} onChange={(e) => setRoomId(e.target.value)} aria-label="Default room for the course">
        <option value="" disabled>{rooms === null ? "Loading…" : "Pick a room"}</option>
        {rIn.length ? <optgroup label="Assigned to this course">{rIn.map((r) => <option key={r.id} value={r.id}>{r.name} (assigned)</option>)}</optgroup> : null}
        {rIn.length ? <optgroup label="Other rooms">{rOut.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</optgroup>
          : rOut.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
      </select></label>
  </div>;
}

/** COURSE-DEFAULT-ROOM (owner 2026-12-09: "allow me to see and change trainer and room"): the course's trainer and room on one line, with
 *  Change for an Admin / RTO Manager (opens the default trainer and room dialog). Wraps on a phone. */
export function CourseStaffLine({ courseId, courseCode, canChange }: { courseId: string; courseCode: string; canChange: boolean }) {
  const choice = useCourseStaffChoice(courseId);
  const [open, setOpen] = useState(false);
  const none = <span className="font-semibold text-amber-800">not set</span>;
  return <div className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-foreground-700" data-testid="course-staff-line">
    <span className="min-w-0"><i className="ri-user-star-line mr-1" aria-hidden="true" />Default trainer: {choice.currentTrainer ? <b className="text-foreground-900">{choice.currentTrainer}</b> : none}</span>
    <span className="min-w-0"><i className="ri-door-open-line mr-1" aria-hidden="true" />Default room: {choice.currentRoom ? <b className="text-foreground-900">{choice.currentRoom}</b> : none}</span>
    {canChange ? <button type="button" onClick={() => setOpen(true)} data-testid="change-course-staff" title="The course default is given to new students. Each batch has its own trainer and room: pick the batch to change them."
      className="inline-flex items-center gap-1 rounded-md border border-primary-300 bg-white px-2 py-0.5 font-semibold text-primary-700 hover:bg-primary-50"><i className="ri-edit-line" aria-hidden="true" />Change default</button> : null}
    {open ? <CourseDefaultStaffDialog courseId={courseId} courseCode={courseCode} onClose={() => setOpen(false)} /> : null}
  </div>;
}

export default function CourseDefaultStaffDialog({ courseId, courseCode, onClose }: { courseId: string; courseCode: string; onClose: (saved: boolean) => void }) {
  const choice = useCourseStaffChoice(courseId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    if (!choice.ready || busy) return;
    setBusy(true); setError("");
    try { await choice.save(); onClose(true); }
    catch (e) { setError(e instanceof Error ? e.message : "The trainer and room were not saved."); } finally { setBusy(false); }
  };
  return <Modal open title={`Default trainer and room · ${courseCode}`} width="max-w-xl" onClose={() => { if (!busy) onClose(false); }}
    footer={<div className="flex flex-wrap justify-end gap-2">
      <Button variant="outline" disabled={busy} onClick={() => onClose(false)}>Later</Button>
      <Button icon="ri-check-line" disabled={busy || !choice.ready} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Button>
    </div>}>
    <div className="space-y-3" data-testid="course-default-staff">
      <p className="text-sm text-foreground-700">We are <b>not assigning a trainer and room</b> to the classes now. Pick the course&rsquo;s default trainer and room: when a new student joins a batch, they are assigned to that student&rsquo;s classes automatically (another trainer or room of the course where they are busy).</p>
      <CourseStaffFields choice={choice} disabled={busy} />
      <p className="text-xs text-foreground-500">The course setup is finished and enrolments can be opened once the course has a trainer and a room. You can change them later from the course.</p>
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}
