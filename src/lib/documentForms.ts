import { portalSections } from "@/pages/agency/lib/portalSections";
import type { SigningTemplate } from "@/lib/signingApi";
import { ENROLMENT_STEPS, FIELD_TYPES, type FilledBy, type FormFieldType, type FormStep } from "../../supabase/functions/_shared/document-form";
import { AGENT_DOC_OF_KEY, AGENT_STEPS, agentSections } from "../../supabase/functions/_shared/agent-form";

/** DYNAMIC-DOCUMENTS: what a document's own form is made of: Skyline's questions, the steps, who answers and what a new field may fill. */
export interface FormSpec { sections: readonly unknown[]; steps: readonly FormStep[]; who: readonly FilledBy[]; links: readonly { value: string; label: string }[]; whoLabel: Record<FilledBy, string>; /** The kinds of question it can ask (absent = all). */ types?: readonly FormFieldType[] }
const WHO: Record<FilledBy, string> = { student: "Student", agent: "Agent", staff: "SLIT staff" };

export const agentDocOf = (t: Pick<SigningTemplate, "system_key">) => (t.system_key ? AGENT_DOC_OF_KEY[t.system_key] ?? null : null);
export function formSpecOf(t: Pick<SigningTemplate, "category" | "system_key">): FormSpec | null {
  const agent = agentDocOf(t);
  // rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): who answers a question of the agent documents, and that only the application form takes files; no configurable value.
  if (agent) return { sections: agentSections(agent), steps: AGENT_STEPS[agent], who: agent === "referee" ? ["agent"] : ["agent", "staff"], links: [], whoLabel: { ...WHO, agent: agent === "referee" ? "Referee" : "Agency" },
    types: agent === "form" ? FIELD_TYPES : FIELD_TYPES.filter((t) => t !== "file") };
  if (t.category === "application_form") return {
    sections: portalSections, steps: ENROLMENT_STEPS, who: ["student", "agent", "staff"], whoLabel: WHO,
    // rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): what a new field may fill besides being stored and printed; never fees, commission, reporting, signing or approvals.
    links: [{ value: "preferred_name", label: "Fill the student's preferred name" }, { value: "alternative_email", label: "Fill the student's second email" }, { value: "phone", label: "Fill the student's other phone" }, { value: "ec_email", label: "Fill the emergency contact's email" }],
  };
  return null;
}
