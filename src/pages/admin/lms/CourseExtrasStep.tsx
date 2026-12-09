// COURSE-WIZARD-EXTRAS (owner 2026-12-08: "after Hours add Fees (tuition and non-tuition) and Save; also add Trainers and Locations,
// picked from a drop-down"): the course wizard's last step. It shows the course's own Fees, Trainers and Locations panels (the same ones
// as on the course page, each saving as it does there), then Finish asks about the calendars as before.
// rule-policy: technical course-wizard-extras 2026-12-08 owner (COURSE-WIZARD-EXTRAS): fees, trainers and locations as the last setup step; no configurable value.
// EXTRAS-TABS (owner 2026-12-08: "seems clutter, fix the view of adding fees, trainer and room"): one part at a time in tabs.
// EXTRAS-TIDY (owner 2026-12-08: "fees, trainers and location screen seems clutter, fix it"): a short title, labelled step chips, one short
// hint, no repeated intros inside the parts, and a light footer (Back steps through the parts, then to Hours).
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { Button, Modal } from "@/pages/admin/components/ui";
import CourseFeesPage from "@/pages/admin/CourseFeesPage";
import PaymentOptions from "@/pages/admin/finance/CourseInstalments";

// RESOURCES-FOLLOW-STUDENTS (owner 2026-12-08): this step is fees and payments only. Trainers come from staff onboarding (the courses
// they teach) and rooms from Locations; a batch gets its room and trainer when students join.
type Part = "fees" | "payments";
const PARTS: { id: Part; label: string; icon: string; hint: string }[] = [
  { id: "fees", label: "Fees", icon: "ri-money-dollar-circle-line", hint: "Type the tuition fee and the non-tuition fees; they save on their own." },
  // COURSE-PAYMENT-OPTIONS (owner 2026-12-08): right after Fees, the course's payment options (instalment plans) the admin offers students.
  { id: "payments", label: "Payments", icon: "ri-bank-card-line", hint: "Non-tuition fees are paid with the offer letter. Add a plan for the tuition fee." },
];

export default function CourseExtrasStep({ courseId, courseCode, stepLabel, onClose, onBack, onFinish, later }: {
  courseId: string; courseCode: string; stepLabel: string; onClose: () => void; onBack: () => void; onFinish: () => void; later?: () => void;
}) {
  const [part, setPart] = useState<Part>("fees");
  // RESOURCES-FOLLOW-STUDENTS (owner 2026-12-09): batches take their trainers from the course's linked trainers; warn when there are none.
  const [trainers, setTrainers] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    supabase.from("course_trainers").select("staff_id", { count: "exact", head: true }).eq("course_id", courseId).neq("status", "removed")
      .then(({ count, error }) => { if (live) setTrainers(error ? null : count ?? 0); });
    return () => { live = false; };
  }, [courseId]);
  const at = PARTS.findIndex((p) => p.id === part);
  const nextPart = PARTS[at + 1], prevPart = PARTS[at - 1];
  return <Modal open keepOpen closable={false} title={`${stepLabel} · ${courseCode}`} width="max-w-4xl" onClose={onClose}
    footer={<div className="flex items-center gap-2">
      <Button variant="outline" icon="ri-arrow-left-line" onClick={() => (prevPart ? setPart(prevPart.id) : onBack())}>Back</Button>
      {later ? <Button variant="ghost" onClick={later}>Finish later</Button> : <Button variant="ghost" onClick={onClose}>Cancel</Button>}
      <span className="ml-auto" />
      {nextPart ? <Button icon="ri-arrow-right-line" onClick={() => setPart(nextPart.id)}>Next: {nextPart.label}</Button>
        : <Button icon="ri-check-line" onClick={onFinish}>Finish</Button>}
    </div>}>
    <div className="space-y-3" data-testid="course-extras-step">
      {trainers === 0 ? <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="course-no-trainer">
        <i className="ri-alert-line mr-1" aria-hidden="true" />No trainer is linked to this course yet. Classes get their trainer from the course&rsquo;s trainers when students join: link trainers in Staff onboarding (the courses they teach) (Staff › a staff member › Courses they teach).</p> : null}
      <div role="tablist" aria-label="Fees and payments" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
        {PARTS.map((p, i) => <button key={p.id} type="button" role="tab" aria-selected={part === p.id} onClick={() => setPart(p.id)} data-testid={`extras-tab-${p.id}`}
          className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold sm:text-sm ${part === p.id ? "border-primary-600 bg-primary-600 text-white" : i < at ? "border-primary-200 bg-primary-50 text-primary-800" : "border-background-300 bg-white text-foreground-600 hover:bg-background-100"}`}>
          {i < at ? <i className="ri-check-line" aria-hidden="true" /> : <span className="tabular-nums">{i + 1}</span>}
          <span>{p.label}</span></button>)}
      </div>
      <p className="text-xs text-foreground-500"><i className={`${PARTS[at].icon} mr-1 text-primary-600`} aria-hidden="true" />{PARTS[at].hint} It saves on its own; change it later on the course page.</p>
      <div role="tabpanel">
        {part === "fees" ? <CourseFeesPage courseId={courseId} />
          : <PaymentOptions fixedCourseId={courseId} compact />}
      </div>
    </div>
  </Modal>;
}
