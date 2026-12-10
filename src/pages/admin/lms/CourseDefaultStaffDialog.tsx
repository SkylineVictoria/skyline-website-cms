// DEFAULT-TRAINER-ROOM (owner 2026-12-09: "we don't check whether the trainer is free here, the same for the room: just create the batches;
// the next page asks this and tells the user we are not assigning a trainer and room to the classes now, but when a new student comes they
// are assigned automatically"): the course's default trainer and room (every trainer and every active room, no availability check).
// STAFF-BEFORE-FINISH (owner 2026-12-09): they are picked on the setup's last screen before Finish (CourseStaffFields); this dialog is for a
// course that has its batches but no trainer or room linked yet. Save links them to the course (confirmed, main); nothing is written into the classes or
// batches. Students joining a batch get them (batch_soft_sync: the course's main / confirmed trainers and the course's rooms first; a class
// where they are busy gets another free one of the course).
// rule-policy: technical course-room-trainer 2026-12-09 owner (DEFAULT-TRAINER-ROOM): the course's default trainer and room, linked to the course; no configurable value.
import { useState } from "react";
import CourseTrainersDrawer from "@/pages/admin/lms/CourseTrainersDrawer";
import { Button, Modal } from "@/pages/admin/components/ui";
import type { CourseStaffChoice } from "@/pages/admin/lib/courseStaffChoice";
import { useCourseStaffChoice } from "@/pages/admin/lib/courseStaffChoice";

/** One tick list (trainers or rooms) with a Main button per ticked line; a search box when the list is long. */
function TickList({ label, items, picked, main, onToggle, onMain, disabled, loading, testid }: { label: string; items: { id: string; name: string; sub?: string; assigned: boolean }[] | null;
  picked: string[]; main: string; onToggle: (id: string) => void; onMain: (id: string) => void; disabled?: boolean; loading: string; testid: string }) {
  const [q, setQ] = useState("");
  const s = q.trim().toLowerCase();
  const list = (items ?? []).filter((x) => !s || `${x.name} ${x.sub ?? ""}`.toLowerCase().includes(s))
    .sort((a, b) => Number(picked.includes(b.id)) - Number(picked.includes(a.id)) || Number(b.assigned) - Number(a.assigned) || a.name.localeCompare(b.name));
  return <fieldset className="min-w-0" data-testid={testid}>
    <legend className="text-sm font-semibold text-foreground-800">{label} <span className="font-normal text-foreground-500">({picked.length} picked)</span></legend>
    <div className="mt-1 rounded-lg border border-background-300 bg-white">
      {(items?.length ?? 0) > 6 ? <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label={`Search ${label.toLowerCase()}`}
        className="block w-full rounded-t-lg border-b border-background-200 px-2 py-1.5 text-sm" /> : null}
      {items === null ? <p className="px-2 py-2 text-sm text-foreground-500">{loading}</p> : <ul className="max-h-56 overflow-y-auto p-1">
        {list.map((x) => { const on = picked.includes(x.id), isMain = on && main === x.id;
          return <li key={x.id} className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-background-50">
            <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={on} disabled={disabled} onChange={() => onToggle(x.id)} />
              <span className="min-w-0 break-words">{isMain ? <i className="ri-star-fill mr-1 text-amber-500" aria-label="Main" /> : null}{x.name}
                {x.sub ? <span className="text-foreground-500"> · {x.sub}</span> : null}{x.assigned ? <span className="ml-1 text-[11px] font-semibold text-emerald-700">assigned</span> : null}</span>
            </label>
            {on && picked.length > 1 ? <button type="button" aria-pressed={isMain} disabled={disabled || isMain} onClick={() => onMain(x.id)} title={isMain ? "Main" : "Make main"}
              className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${isMain ? "border-amber-400 bg-amber-50 text-amber-900" : "border-background-300 hover:bg-background-100"}`}>
              <i className={isMain ? "ri-star-fill text-amber-500" : "ri-star-line"} aria-hidden="true" /> Main</button> : null}
          </li>; })}
        {!list.length ? <li className="px-1.5 py-1 text-sm text-foreground-500">Nothing matches.</li> : null}
      </ul>}
    </div>
  </fieldset>;
}

/** The trainers and rooms of the course (tick lists; they wrap to one column on a phone). COURSE-ROOMS-MANY (owner 2026-12-09): any number
 *  of trainers and rooms, one main of each (star); the ones assigned to the course now are marked "assigned". */
export function CourseStaffFields({ choice, disabled, courseId }: { choice: CourseStaffChoice; disabled?: boolean; /** ADD-TRAINERS-DRAWER: the course, for Add or remove trainers */ courseId?: string }) {
  const [adding, setAdding] = useState(false);
  const { staff, rooms, trainerIds, roomIds, mainTrainer, mainRoom, toggleTrainer, toggleRoom, setMainTrainer, setMainRoom, assignedTrainers, assignedRooms } = choice;
  // COURSE-TRAINERS-LINKED (owner 2026-12-10: "can't show trainers who don't belong here"): only the active trainers linked to the course;
  // a trainer is linked to a course under Resources > Trainers (Courses).
  // rule-policy: technical course-trainers-linked 2026-12-10 owner (COURSE-TRAINERS-LINKED): the picker lists the course's own active trainers; no configurable value.
  const none = staff !== null && !staff.some((t) => assignedTrainers.has(t.id));
  return <div className="grid gap-4 sm:grid-cols-2">
    {none ? <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 sm:col-span-2" data-testid="course-staff-no-trainers">
      No active trainer teaches this course yet: use Add or remove trainers.</p> : null}
    {courseId ? <div className="sm:col-span-2"><button type="button" onClick={() => setAdding(true)} disabled={disabled} data-testid="course-staff-add-trainers"
      className="inline-flex items-center gap-1.5 rounded-lg border border-primary-300 bg-white px-3 py-1.5 text-xs font-semibold text-primary-700 hover:bg-primary-50 disabled:opacity-50"><i className="ri-user-add-line" aria-hidden="true" />Add or remove trainers</button></div> : null}
    {adding && courseId ? <CourseTrainersDrawer courseId={courseId} onClose={() => setAdding(false)} /> : null}
    <TickList label="Trainers" testid="course-staff-trainers" loading="Loading…" disabled={disabled} picked={trainerIds} main={mainTrainer} onToggle={toggleTrainer} onMain={setMainTrainer}
      items={staff === null ? null : staff.filter((t) => assignedTrainers.has(t.id)).map((t) => ({ id: t.id, name: t.name, assigned: false }))} />
    <TickList label="Rooms" testid="course-staff-rooms" loading="Loading…" disabled={disabled} picked={roomIds} main={mainRoom} onToggle={toggleRoom} onMain={setMainRoom}
      items={rooms === null ? null : rooms.map((r) => ({ id: r.id, name: r.name, sub: r.location, assigned: assignedRooms.has(r.id) }))} />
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
    catch (e) { setError(e instanceof Error ? e.message : "The trainers and rooms were not saved."); } finally { setBusy(false); }
  };
  return <Modal open title={`Trainers and rooms · ${courseCode}`} width="max-w-xl" onClose={() => { if (!busy) onClose(false); }}
    footer={<div className="flex flex-wrap justify-end gap-2">
      <Button variant="outline" disabled={busy} onClick={() => onClose(false)}>Later</Button>
      <Button icon="ri-check-line" disabled={busy || !choice.ready} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Button>
    </div>}>
    <div className="space-y-3" data-testid="course-default-staff">
      <p className="text-sm text-foreground-700">We are <b>not assigning a trainer and room</b> to the classes now. Pick the course&rsquo;s trainers and rooms (tick as many as you need; the star marks the main one). Classes get them when you book them.</p>
      <CourseStaffFields choice={choice} disabled={busy} courseId={courseId} />
      <p className="text-xs text-foreground-500">The course setup is finished and enrolments can be opened once the course has a trainer and a room. You can change them later from the course.</p>
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}
