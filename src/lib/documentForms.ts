import { brandText } from "./brandText";
import { portalSections } from "@/pages/agency/lib/portalSections";
import type { SigningTemplate } from "@/lib/signingApi";
import { ENROLMENT_STEPS, FIELD_TYPES, type FilledBy, type FormFieldType, type FormStep } from "../../supabase/functions/_shared/document-form";
import { QUESTION_TYPES, partsOf, takesQuestions } from "../../supabase/functions/_shared/letter-questions";
import { usedVariables } from "../../supabase/functions/_shared/template-variables-used";
import { signingHtml } from "../../supabase/functions/_shared/signing";
import { readForm } from "../../supabase/functions/_shared/document-form";
import { STAFF_FORM_KEY, STAFF_FORM_STEPS, STAFF_FORM_TYPES, staffSections } from "@/lib/staffForm";
import { AGENT_DOC_OF_KEY, AGENT_STEPS, agentSections } from "../../supabase/functions/_shared/agent-form";

/** DYNAMIC-DOCUMENTS: what a document's own form is made of: Skyline's questions, the steps, who answers and what a new field may fill. */
export interface FormSpec { sections: readonly unknown[]; steps: readonly FormStep[]; who: readonly FilledBy[]; links: readonly { value: string; label: string }[]; whoLabel: Record<FilledBy, string>; /** The kinds of question it can ask (absent = all). */ types?: readonly FormFieldType[];
  /** A written document (offer letter, student letter, staff offer, contract): its questions stand in the wording and staff answer them before it is made. */ letter?: boolean;
  /** Skyline's own questions keep their words (the staff registration form). */ ownFixed?: boolean }
const WHO: Record<FilledBy, string> = { student: "Student", agent: "Agent", staff: brandText("SLIT staff") };

export const agentDocOf = (t: Pick<SigningTemplate, "system_key">) => (t.system_key ? AGENT_DOC_OF_KEY[t.system_key] ?? null : null);
type Doc = Pick<SigningTemplate, "category" | "system_key"> & Partial<Pick<SigningTemplate, "kind" | "title" | "subject" | "body" | "body_html" | "header_html" | "footer_html" | "form">>;
/** Whether a document has fields to manage (quick: the list asks it for every row). */
export const hasFields = (t: Doc) => Boolean(agentDocOf(t)) || t.category === "application_form" || takesQuestions(t);
export const isLetter = (t: Doc) => !agentDocOf(t) && takesQuestions(t);
export const letterHtml = (t: Pick<Doc, "body" | "body_html">) => (t.body_html?.trim() ? t.body_html : signingHtml(t.body ?? ""));
const detailLabel = (token: string) => { const words = token.replace(/[{}[\]]/g, "").replace(/[._]+/g, " ").trim(); return words.charAt(0).toUpperCase() + words.slice(1); };
export function formSpecOf(t: Doc): FormSpec | null {
  const agent = agentDocOf(t);
  // rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): who answers a question of the agent documents, and that only the application form takes files; no configurable value.
  if (agent) return { sections: agentSections(agent), steps: AGENT_STEPS[agent], who: agent === "referee" ? ["agent"] : ["agent", "staff"], links: [], whoLabel: { ...WHO, agent: agent === "referee" ? "Referee" : "Agency" },
    types: agent === "form" ? FIELD_TYPES : FIELD_TYPES.filter((t) => t !== "file") };
  // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
  // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
  if (t.system_key === "custom_form") return { sections: [], steps: [{ id: "questions", label: "Questions", anchor: "" }], who: ["student"], links: [], whoLabel: { ...WHO, student: "The person filling it in" }, types: FIELD_TYPES };
  if (t.system_key === STAFF_FORM_KEY) return { sections: staffSections, steps: STAFF_FORM_STEPS, who: ["staff"], links: [], whoLabel: { ...WHO, staff: "The new staff member" }, types: STAFF_FORM_TYPES, ownFixed: true };
  if (t.category === "application_form") return {
    sections: portalSections, steps: ENROLMENT_STEPS, who: ["student", "agent", "staff"], whoLabel: WHO,
    // rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): what a new field may fill besides being stored and printed; never fees, commission, reporting, signing or approvals.
    links: [{ value: "preferred_name", label: "Fill the student's preferred name" }, { value: "alternative_email", label: "Fill the student's second email" }, { value: "phone", label: "Fill the student's other phone" }, { value: "ec_email", label: "Fill the emergency contact's email" }],
  };
  // rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): a letter's questions are answered by staff and print text; no configurable value.
  if (takesQuestions(t)) return {
    letter: true, who: ["staff"], whoLabel: WHO, links: [], types: QUESTION_TYPES, steps: partsOf(letterHtml(t), readForm(t.form)).map((p) => ({ id: p.id, label: p.label, anchor: "" })),
    sections: [{ title: brandText("Filled by Skyline"), fields: usedVariables(t).filter((v) => !/^\{\{(#|x_)/.test(v)).map((v) => ({ name: v, label: detailLabel(v), type: "text" })) }],
  };
  return null;
}
