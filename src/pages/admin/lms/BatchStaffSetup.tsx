// ASSIGN-SETS-STAFF (owner 2026-12-10: "before Assign it must check whether it has a Regular active batch; if not, first open the assignment
// of Trainer and Room and make sure that trainer and room have availability for this batch's timing; don't activate this batch till you
// assign a student in the batch"; "don't show students on this page, make the UI clean"; "in place of this, put the view with Monday to
// Sunday, morning, afternoon and evening, easy to change"): step 1 of Assign batch for a side whose Regular batch is not active yet is
// the slot planner (BatchSlotPlanner): the week's boxes with who is free in each, then the trainer and room free in every picked box.
// Nothing is booked here: the pick goes with the student's placement, which books them and makes them the batch's own (the database
// checks them again, BATCH-NEEDS-STAFF). The course's trainers (with their availability) and rooms open in drawers here.
// rule-policy: technical batch-needs-staff 2026-12-10 owner (ASSIGN-SETS-STAFF): the batch's week, trainer and room are picked first, booked with the first placement; no configurable value.
import { useState } from "react";
import CourseTrainersDrawer from "@/pages/admin/lms/CourseTrainersDrawer";
import CourseRoomsDrawer from "@/pages/admin/lms/CourseRoomsDrawer";
import BatchSlotPlanner, { type SlotPick } from "@/pages/admin/lms/BatchSlotPlanner";

export type StaffPick = SlotPick;

export default function BatchStaffSetup({ batchId, courseId, from, label, canManage, onPick }: {
  batchId: string; courseId: string; from: string | null; label: string; canManage: boolean; onPick: (p: StaffPick) => void;
}) {
  const [drawer, setDrawer] = useState<"" | "trainers" | "theory" | "practical">("");
  const day = from ? new Date(`${from}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "";
  return <div className="rounded-xl border border-amber-300 bg-amber-50/60 p-4" data-testid="batch-staff-setup">
    <div className="flex flex-wrap items-start gap-2">
      <p className="flex items-center gap-2 text-sm font-bold text-amber-950"><span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-amber-600 text-[11px] text-white">1</span>
        {label}: its week, trainer and room</p>
      {canManage ? <span className="ml-auto flex gap-3">
        <button type="button" onClick={() => setDrawer("trainers")} className="text-xs font-semibold text-primary-700 underline">Course trainers and their hours</button>
        {/* // rule-policy: technical rooms-separate 2026-12-18 owner (ROOMS-SEPARATE): Theory and Practical rooms open as separate screens; no configurable value. */}
        <button type="button" onClick={() => setDrawer("theory")} className="text-xs font-semibold text-primary-700 underline">Theory rooms</button>
        <button type="button" onClick={() => setDrawer("practical")} className="text-xs font-semibold text-primary-700 underline">Practical rooms</button>
      </span> : null}
    </div>
    <p className="mt-1 mb-3 text-xs text-amber-900">The batch is not active yet. Pick its class times{day ? ` (checked from ${day})` : ""}, then a trainer and room free in all of them;
      they are booked, and the batch becomes active, when the first student is assigned.</p>
    <div className="rounded-lg bg-white p-3"><BatchSlotPlanner batchId={batchId} courseId={courseId} from={from} onPick={onPick} /></div>
    {drawer === "trainers" ? <CourseTrainersDrawer courseId={courseId} onClose={() => setDrawer("")} /> : null}
    {drawer === "theory" || drawer === "practical" ? <CourseRoomsDrawer courseId={courseId} only={drawer} onClose={() => setDrawer("")} /> : null}
  </div>;
}
