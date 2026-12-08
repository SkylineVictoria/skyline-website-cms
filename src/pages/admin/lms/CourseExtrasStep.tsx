// COURSE-WIZARD-EXTRAS (owner 2026-12-08: "after Hours add Fees (tuition and non-tuition) and Save; also add Trainers and Locations,
// picked from a drop-down"): the course wizard's last step. It shows the course's own Fees, Trainers and Locations panels (the same ones
// as on the course page, each saving as it does there), then Finish asks about the calendars as before.
// rule-policy: technical course-wizard-extras 2026-12-08 owner (COURSE-WIZARD-EXTRAS): fees, trainers and locations as the last setup step; no configurable value.
import { Button, Modal } from "@/pages/admin/components/ui";
import CourseFeesPage from "@/pages/admin/CourseFeesPage";
import CourseTrainersTab from "./CourseTrainersTab";
import CourseLocationsTab from "./CourseLocationsTab";

export default function CourseExtrasStep({ courseId, courseCode, stepLabel, onClose, onBack, onFinish, later }: {
  courseId: string; courseCode: string; stepLabel: string; onClose: () => void; onBack: () => void; onFinish: () => void; later?: () => void;
}) {
  const heading = "mb-2 flex items-center gap-2 font-heading text-sm font-semibold text-foreground-900";
  return <Modal open keepOpen closable={false} title={`${stepLabel} · Fees, trainers and locations · ${courseCode}`} width="max-w-5xl" onClose={onClose}
    footer={<div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex gap-2">
        <Button variant="outline" icon="ri-arrow-left-line" onClick={onBack}>Back: hours</Button>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
      </div>
      <div className="flex gap-2">
        {later ? <Button variant="outline" icon="ri-time-line" onClick={later}>Save and finish later</Button> : null}
        <Button icon="ri-check-line" onClick={onFinish}>Finish and save course</Button>
      </div>
    </div>}>
    <div className="space-y-6" data-testid="course-extras-step">
      <p className="text-sm text-foreground-600">Set the fees, then pick the trainers and locations from the lists. Each part saves on its own; you can change them later on the course page.</p>
      <section><h3 className={heading}><i className="ri-money-dollar-circle-line" aria-hidden="true" />Fees: tuition and non-tuition</h3>
        <CourseFeesPage courseId={courseId} /></section>
      <section><h3 className={heading}><i className="ri-user-star-line" aria-hidden="true" />Trainers</h3>
        <CourseTrainersTab courseId={courseId} canEdit /></section>
      <section><h3 className={heading}><i className="ri-map-pin-line" aria-hidden="true" />Locations</h3>
        <CourseLocationsTab courseId={courseId} canEdit /></section>
    </div>
  </Modal>;
}
