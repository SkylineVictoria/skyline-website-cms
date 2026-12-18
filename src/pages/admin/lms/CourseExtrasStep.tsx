// COURSE-WIZARD-EXTRAS (owner 2026-12-08: "after Hours add Fees (tuition and non-tuition) and Save; also add Trainers and Locations,
// picked from a drop-down"): the course wizard's last step. It shows the course's own Fees, Trainers and Locations panels (the same ones
// as on the course page, each saving as it does there), then Finish asks about the calendars as before.
// rule-policy: technical course-wizard-extras 2026-12-08 owner (COURSE-WIZARD-EXTRAS): fees, trainers and locations as the last setup step; no configurable value.
// EXTRAS-TABS (owner 2026-12-08: "seems clutter, fix the view of adding fees, trainer and room"): one part at a time in tabs.
// EXTRAS-TIDY (owner 2026-12-08: "fees, trainers and location screen seems clutter, fix it"): a short title, labelled step chips, one short
// hint, no repeated intros inside the parts, and a light footer (Back steps through the parts, then to Hours).
import { useCallback, useEffect, useRef, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import { courseHasTuitionFee, fillDefaultFees, money } from "@/pages/admin/lib/rto";
import { Button, Modal } from "@/pages/admin/components/ui";
import CourseFeesPage from "@/pages/admin/CourseFeesPage";
import LoadingState from "@/components/ui/LoadingState";
import PaymentOptions from "@/pages/admin/finance/CourseInstalments";

// RESOURCES-FOLLOW-STUDENTS (owner 2026-12-08): this step is fees and payments only. Trainers come from staff onboarding (the courses
// they teach) and rooms from Locations; a batch gets its room and trainer when students join.
type Part = "fees" | "payments";
const PARTS: { id: Part; label: string; icon: string; hint: string }[] = [
  { id: "fees", label: "Fees", icon: "ri-money-dollar-circle-line", hint: "Type the tuition fee and the non-tuition fees." },
  // COURSE-PAYMENT-OPTIONS (owner 2026-12-08): right after Fees, the course's payment options (instalment plans) the admin offers students.
  { id: "payments", label: "Payments", icon: "ri-bank-card-line", hint: "Non-tuition fees are paid with the offer letter. Add a plan for the tuition fee." },
];

export default function CourseExtrasStep({ courseId, courseCode, stepLabel, onClose, onBack, onFinish, later }: {
  courseId: string; courseCode: string; stepLabel: string; onClose: () => void; onBack: () => void; onFinish: () => void; later?: () => void;
}) {
  const [part, setPart] = useState<Part>("fees");
  // MANUAL-ROOM-TRAINER (owner 2026-12-09: "don't auto assign trainer and room for now, admin does it manually"): no note about automatic trainers.
  const at = PARTS.findIndex((p) => p.id === part);
  // FEE-BEFORE-SETUP (owner 2026-12-12: "Without course fee don't allow wizard to go ahead"): Next and Finish wait for a tuition fee above 0.
  // rule-policy: technical fee-before-setup 2026-12-12 owner (FEE-BEFORE-SETUP): the setup waits for a tuition fee; no configurable value.
  const [hasFee, setHasFee] = useState<boolean | null>(null);
  const readFee = useCallback(() => { void courseHasTuitionFee(courseId).then(setHasFee); }, [courseId]);
  useEffect(readFee, [readFee]);
  // DEFAULT-FEES (owner 2026-12-13: "insert default fees ... so user don't get stopped in wizard"): a course with no tuition fee gets the
  // default fees saved once when this step opens; staff change them here or on the Fees tab.
  // rule-policy: technical default-fees 2026-12-13 owner (DEFAULT-FEES): default fees saved when the step opens without a tuition fee; no configurable value.
  const [filled, setFilled] = useState("");
  const [fillError, setFillError] = useState("");
  const tried = useRef(false);
  const [feesKey, setFeesKey] = useState(0);
  useEffect(() => {
    if (hasFee !== false || tried.current) return;
    tried.current = true;
    void fillDefaultFees(courseId).then((r) => {
      if (r) setFilled(`Default fees filled in: tuition ${money(r.tuitionCents)} and the usual non-tuition fees. Change any of them below; they save as you type.`);
      setFeesKey((k) => k + 1); // the fee boxes load again with the filled-in fees (a focused box would otherwise wait for its blur)
      readFee();
    }).catch((e: unknown) => setFillError(e instanceof Error ? e.message : "The default fees were not saved."));
  }, [hasFee, courseId, readFee]);
  useDataChanged(readFee);
  // COURSE-SETUP-ORDER (owner 2026-12-18): step 5 is the payment plan; Publish waits for an active payment plan for the course.
  // rule-policy: technical course-setup-order 2026-12-18 owner (COURSE-SETUP-ORDER): Publish needs an active payment plan; no configurable value.
  const [hasPlan, setHasPlan] = useState<boolean | null>(null);
  const readPlan = useCallback(() => {
    void supabase.from("payment_plan_templates").select("id", { count: "exact", head: true }).eq("course_id", courseId).eq("status", "active")
      .then(({ count, error }) => setHasPlan(error ? null : (count ?? 0) > 0));
  }, [courseId]);
  useEffect(readPlan, [readPlan]);
  useDataChanged(readPlan);
  const planMissing = hasPlan === false;
  const feeMissing = hasFee !== true;
  const feeHint = hasFee === null ? "Checking the tuition fee…" : !tried.current || (!filled && !fillError) ? "Filling in the default fees…" : "Add the tuition fee (above $0) to go on.";
  const nextPart = PARTS[at + 1], prevPart = PARTS[at - 1];
  return <Modal open keepOpen closable title={`${stepLabel} · ${courseCode}`} width="max-w-4xl" onClose={later ?? onClose}
    footer={<div className="flex items-center gap-2">
      <Button variant="outline" icon="ri-arrow-left-line" onClick={() => (prevPart ? setPart(prevPart.id) : onBack())}>Back</Button>
      {later ? <Button variant="ghost" onClick={later}>Finish later</Button> : <Button variant="ghost" onClick={onClose}>Cancel</Button>}
      <span className="ml-auto" />
      {feeMissing ? <span className="text-xs font-medium text-amber-800" data-testid="extras-fee-missing">{feeHint}</span> : null}
      {nextPart ? <Button icon="ri-arrow-right-line" disabled={feeMissing} title={feeMissing ? feeHint : undefined} onClick={() => setPart(nextPart.id)}>Next: {nextPart.label}</Button>
        : <>{planMissing && !feeMissing ? <span className="text-xs font-medium text-amber-800" data-testid="extras-plan-missing">Save and activate a payment plan for this course to publish it.</span> : null}
          <Button icon="ri-rocket-line" disabled={feeMissing || planMissing} title={feeMissing ? feeHint : planMissing ? "Save and activate a payment plan first." : "Step 6 of 6: make the course live on the website and the enrolment form"} onClick={onFinish} data-testid="extras-publish">Publish the course</Button></>}
    </div>}>
    <div className="space-y-3" data-testid="course-extras-step">
      <div role="tablist" aria-label="Fees and payments" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
        {PARTS.map((p, i) => <button key={p.id} type="button" role="tab" aria-selected={part === p.id} disabled={p.id !== "fees" && feeMissing} onClick={() => setPart(p.id)} data-testid={`extras-tab-${p.id}`}
          className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold sm:text-sm ${part === p.id ? "border-primary-600 bg-primary-600 text-white" : i < at ? "border-primary-200 bg-primary-50 text-primary-800" : "border-background-300 bg-white text-foreground-600 hover:bg-background-100"}`}>
          {i < at ? <i className="ri-check-line" aria-hidden="true" /> : <span className="tabular-nums">{i + 1}</span>}
          <span>{p.label}</span></button>)}
      </div>
      <p className="text-xs text-foreground-500"><i className={`${PARTS[at].icon} mr-1 text-primary-600`} aria-hidden="true" />{PARTS[at].hint} It saves on its own; change it later on the course page.</p>
      {filled ? <p role="status" data-testid="extras-default-fees" className="rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">{filled}</p> : null}
      {fillError ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{fillError}</p> : null}
      <div role="tabpanel">
        {part === "fees" ? (hasFee === false && !filled && !fillError ? <LoadingState variant="spinner" label="Filling in the default fees" tips={["Adding the $10,000 tuition fee…", "Adding the application and material fees…", "Almost there…"]} /> : <CourseFeesPage key={feesKey} courseId={courseId} />)
          : <PaymentOptions fixedCourseId={courseId} compact />}
      </div>
    </div>
  </Modal>;
}
