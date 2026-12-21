// INDUCTION-SETUP-COMPLETE (owner 2026-12-21): "✓ Induction form signed · ○ Payment plan · ○ Training plan" with Attach payment plan
// (the student's Payments tab, in the record drawer) and Allocate training plan (TrainingPlanDrawer). The induction completes by itself when
// the last item is done; there is no manual "mark complete". Used on the student's induction panel, the Inductions page and the Students page.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useDataChanged } from "@/lib/liveData";
import { inductionSetupState, type InductionSetup } from "@/lib/inductionSetup";
import TrainingPlanDrawer from "@/components/shared/induction/TrainingPlanDrawer";

function Item({ done, label }: { done: boolean; label: string }) {
  return <span className={`inline-flex items-center gap-1 ${done ? "text-green-800" : "text-foreground-600"}`} data-testid="induction-setup-item" data-done={done}>
    <i className={done ? "ri-checkbox-circle-fill text-green-600" : "ri-checkbox-blank-circle-line text-foreground-400"} aria-hidden="true" />{label}</span>;
}

/** The checklist for one application; `setup` given = no load of its own (lists that already have it). */
export default function InductionSetupChecklist({ applicationId, setup: given, compact = false, showComplete = false }: {
  applicationId: string; setup?: InductionSetup; compact?: boolean; showComplete?: boolean;
}) {
  const [loaded, setLoaded] = useState<InductionSetup | null>(null);
  const [training, setTraining] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (given) return;
    try { setLoaded(await inductionSetupState(applicationId)); } catch { setLoaded(null); }
  }, [applicationId, given]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const s = given ?? loaded;
  if (!s || !s.signed || (s.completedAt && !showComplete)) return null;
  const needPlan = s.qualifications.filter((q) => !q.paymentPlan.done);
  const needTraining = s.qualifications.filter((q) => !q.trainingPlan.done);
  const many = s.qualifications.length > 1;
  return <div className={`${compact ? "" : "rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2"} text-xs`} data-testid="induction-setup-checklist" data-complete={Boolean(s.completedAt)}>
    {!compact ? <p className="mb-1 font-semibold text-foreground-900">{s.completedAt ? "Induction completed" : "Signed – setup pending"}
      {!s.completedAt ? <span className="font-normal text-foreground-600"> · the student becomes Active once both plans are done</span> : null}</p> : null}
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Item done={s.signed} label="Induction form signed" />
      <Item done={s.paymentPlan} label={s.paymentPlanDraft && !s.paymentPlan ? "Payment plan (draft to confirm)" : "Payment plan"} />
      <Item done={s.trainingPlan} label="Training plan" />
      {!s.completedAt && s.studentId && needPlan.length ? <Link to={`/admin/students/${s.studentId}?tab=payments`} className="font-semibold text-primary-700 hover:underline" data-testid="induction-setup-attach-plan">
        <i className="ri-bank-card-line" aria-hidden="true" /> {s.paymentPlanDraft ? "Confirm payment plan" : "Attach payment plan"}</Link> : null}
      {!s.completedAt ? needTraining.map((q) => <button key={q.enrolmentId} type="button" className="font-semibold text-primary-700 hover:underline" onClick={() => setTraining(q.enrolmentId)}
        data-testid="induction-setup-allocate-training"><i className="ri-calendar-check-line" aria-hidden="true" /> Allocate training plan{many && q.code ? ` (${q.code})` : ""}</button>) : null}
    </div>
    {training ? <TrainingPlanDrawer enrolmentId={training} onClose={() => setTraining(null)} onDone={() => void load()} /> : null}
  </div>;
}
