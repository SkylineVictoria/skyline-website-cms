import { useEffect, useRef, useState } from "react";
import IntakeSelect from "@/pages/agency/components/IntakeSelect";
import { intakeKey, type OpenIntake } from "@/pages/agency/lib/intakes";
import { useShownStart } from "@/pages/agency/lib/shownStart";

/**
 * The intake on the full application form (INT-01). That form is read from its controls by name, so this posts two hidden values:
 * `intake_id` (the chosen intake row; empty for a fallback month) and `preferred_intake` (the intake's own label, or the month). It
 * follows the course checkboxes of the same form: a new course clears the intake and lists that course's intakes.
 */
// rule-policy: technical prereq-start-shown 2026-12-14 owner (PREREQ-START-SHOWN): the saved PreReq start is shown as the start; display only, no configurable value.
export default function WorkspaceIntakeField({ formId, courseField, courseIdOf, initialIntakeId, initialLabel, initialJoinDate = "", prereqDate = "", disabled, className, onPicked }: {
  /** PREREQ-START-SHOWN (owner 2026-12-14): the saved PreReq start (prereq_join_date); shown as the start while no Regular batch runs. */
  prereqDate?: string;
  formId: string; courseField: string; courseIdOf: (label: string) => string | null; initialIntakeId: string; initialLabel: string; initialJoinDate?: string; disabled?: boolean; className: string;
  /** Called once the hidden values hold a new start (picked, or cleared by a course change): the form re-checks and saves. Picking a
   * date on the calendar fires no input event on the form, so without this the start was neither counted nor saved (owner 2026-11-27). */
  onPicked?: () => void;
}) {
  const [course, setCourse] = useState<string | null>(null);
  const [intake, setIntake] = useState<{ id: string; label: string; joinDate: string }>({ id: initialIntakeId, label: initialLabel, joinDate: initialJoinDate });
  // START-SHOWN-FIRST-DAY (owner 2026-12-18): the PreReq run picked with the start is saved too (prereq_join_date), as the student's wizard does
  const [prereq, setPrereq] = useState(prereqDate);
  useEffect(() => {
    const form = document.getElementById(formId);
    if (!form) return undefined;
    const read = () => {
      const box = form.querySelector<HTMLInputElement>(`input[name="${courseField}[]"]:checked`);
      const next = box?.value ?? null;
      setCourse((previous) => {
        if (previous !== null && previous !== next) { setIntake({ id: "", label: "", joinDate: "" }); setPrereq(""); }
        return next;
      });
    };
    const frame = requestAnimationFrame(read);
    form.addEventListener("change", read);
    form.addEventListener("input", read);
    return () => { cancelAnimationFrame(frame); form.removeEventListener("change", read); form.removeEventListener("input", read); };
  }, [formId, courseField]);
  const firstRef = useRef(true);
  const pickedRef = useRef(onPicked);
  pickedRef.current = onPicked;
  useEffect(() => {
    if (firstRef.current) { firstRef.current = false; return; }
    pickedRef.current?.();
  }, [intake.id, intake.label, intake.joinDate, prereq]);
  // PREREQ-START-SHOWN (owner 2026-12-14: "Show it on the agent and staff forms too"): the saved PreReq start belongs to the saved start only.
  // rule-policy: technical prereq-start-shown 2026-12-14 owner (PREREQ-START-SHOWN): display only; no configurable value.
  const shown = useShownStart(course ? courseIdOf(course) : null, intake.label, intake.joinDate, prereq);
  const choose = (picked: OpenIntake | null) => setIntake({ id: picked?.id ?? "", label: picked?.display ?? "", joinDate: picked?.joinDate ?? "" });
  return (
    <div>
      <IntakeSelect id={`${formId}-preferred_intake`} courseId={course ? courseIdOf(course) : null} value={intakeKey(intake.id, intake.label, intake.joinDate)} onChange={choose} disabled={disabled} className={className}
        prereqValue={prereq} onPrereq={setPrereq} />
      {shown.loading && intake.joinDate ? <p className="mt-1.5 flex items-center gap-1 text-xs text-foreground-500" data-testid="workspace-start-loading"><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Loading the start date&hellip;</p> : null}
      {shown.prereq ? <p className="mt-1.5 rounded-md bg-primary-50 px-2.5 py-1.5 text-xs text-primary-900" data-testid="workspace-start-prereq">Start date: <b>{shown.text}</b></p> : null}
      <input type="hidden" name="intake_id" value={intake.id} readOnly />
      <input type="hidden" name="preferred_intake" value={intake.label} readOnly />
      <input type="hidden" name="intake_join_date" value={intake.joinDate} readOnly />
      <input type="hidden" name="prereq_join_date" value={prereq} readOnly />
    </div>
  );
}
