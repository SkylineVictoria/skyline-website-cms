import { portalSections } from "@/pages/agency/lib/portalSections";
import type { SigningTemplate } from "@/lib/signingApi";
import { ENROLMENT_STEPS, type FilledBy, type FormStep } from "../../supabase/functions/_shared/document-form";

/** DYNAMIC-DOCUMENTS: what a document's own form is made of: Skyline's questions, the steps, who answers and what a new field may fill. */
export interface FormSpec { sections: readonly unknown[]; steps: readonly FormStep[]; who: readonly FilledBy[]; links: readonly { value: string; label: string }[]; whoLabel: Record<FilledBy, string> }
const WHO: Record<FilledBy, string> = { student: "Student", agent: "Agent", staff: "SLIT staff" };

export function formSpecOf(t: Pick<SigningTemplate, "category">): FormSpec | null {
  if (t.category === "application_form") return {
    sections: portalSections, steps: ENROLMENT_STEPS, who: ["student", "agent", "staff"], whoLabel: WHO,
    // rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): what a new field may fill besides being stored and printed; never fees, commission, reporting, signing or approvals.
    links: [{ value: "preferred_name", label: "Fill the student's preferred name" }, { value: "alternative_email", label: "Fill the student's second email" }, { value: "phone", label: "Fill the student's other phone" }, { value: "ec_email", label: "Fill the emergency contact's email" }],
  };
  return null;
}
