// COURSE-WIZARD-EXTRAS (owner 2026-12-08: "after Hours add Fees (tuition and non-tuition) and Save; also add Trainers and Locations,
// picked from a drop-down"): the course wizard's last step. It shows the course's own Fees, Trainers and Locations panels (the same ones
// as on the course page, each saving as it does there), then Finish asks about the calendars as before.
// rule-policy: technical course-wizard-extras 2026-12-08 owner (COURSE-WIZARD-EXTRAS): fees, trainers and locations as the last setup step; no configurable value.
// EXTRAS-TABS (owner 2026-12-08: "seems clutter, fix the view of adding fees, trainer and room"): one part at a time in tabs.
import { useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import CourseFeesPage from "@/pages/admin/CourseFeesPage";
import PaymentOptions from "@/pages/admin/finance/CourseInstalments";
import CourseTrainersTab from "./CourseTrainersTab";
import CourseLocationsTab from "./CourseLocationsTab";

type Part = "fees" | "payments" | "trainers" | "locations";
const PARTS: { id: Part; label: string; icon: string; hint: string }[] = [
  { id: "fees", label: "Fees", icon: "ri-money-dollar-circle-line", hint: "Type the tuition fee and the non-tuition fees, then Save fees." },
  // COURSE-PAYMENT-OPTIONS (owner 2026-12-08): right after Fees, the course's payment options (instalment plans) the admin offers students.
  { id: "payments", label: "Payment options", icon: "ri-bank-card-line", hint: "The non-tuition fees are paid with the offer letter. Add how students pay the full tuition fee with New plan (e.g. 50% on day one, the rest after 3 months). Each student then gets one with Set up plan." },
  { id: "trainers", label: "Trainers", icon: "ri-user-star-line", hint: "Pick a trainer from the list and Add trainer. Star the main one." },
  { id: "locations", label: "Locations and rooms", icon: "ri-map-pin-line", hint: "Pick the locations and rooms from the lists and confirm them. Star the main one." },
];

export default function CourseExtrasStep({ courseId, courseCode, stepLabel, onClose, onBack, onFinish, later }: {
  courseId: string; courseCode: string; stepLabel: string; onClose: () => void; onBack: () => void; onFinish: () => void; later?: () => void;
}) {
  const [part, setPart] = useState<Part>("fees");
  const at = PARTS.findIndex((p) => p.id === part);
  const nextPart = PARTS[at + 1];
  return <Modal open keepOpen closable={false} title={`${stepLabel} · Fees, payment options, trainers and locations · ${courseCode}`} width="max-w-5xl" onClose={onClose}
    footer={<div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex gap-2">
        <Button variant="outline" icon="ri-arrow-left-line" onClick={onBack}>Back: hours</Button>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
      </div>
      <div className="flex gap-2">
        {later ? <Button variant="outline" icon="ri-time-line" onClick={later}>Save and finish later</Button> : null}
        {nextPart ? <Button icon="ri-arrow-right-line" onClick={() => setPart(nextPart.id)}>Next: {nextPart.label.toLowerCase()}</Button>
          : <Button icon="ri-check-line" onClick={onFinish}>Finish and save course</Button>}
      </div>
    </div>}>
    <div className="space-y-4" data-testid="course-extras-step">
      <div role="tablist" aria-label="Fees, trainers and locations" className="grid grid-cols-4 gap-1 rounded-xl bg-background-100 p-1">
        {PARTS.map((p, i) => <button key={p.id} type="button" role="tab" aria-selected={part === p.id} onClick={() => setPart(p.id)} data-testid={`extras-tab-${p.id}`}
          className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition ${part === p.id ? "bg-white text-primary-800 shadow-sm" : "text-foreground-600 hover:bg-white/60"}`}>
          <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${part === p.id ? "bg-primary-600 text-white" : "bg-background-300 text-foreground-700"}`}>{i + 1}</span>
          <i className={p.icon} aria-hidden="true" /><span className="hidden sm:inline">{p.label}</span></button>)}
      </div>
      <p className="text-sm text-foreground-600">{PARTS[at].hint} Each part saves on its own; you can change it later on the course page.</p>
      <div role="tabpanel">
        {part === "fees" ? <CourseFeesPage courseId={courseId} />
          : part === "payments" ? <PaymentOptions fixedCourseId={courseId} />
          : part === "trainers" ? <CourseTrainersTab courseId={courseId} canEdit />
          : <CourseLocationsTab courseId={courseId} canEdit />}
      </div>
    </div>
  </Modal>;
}
