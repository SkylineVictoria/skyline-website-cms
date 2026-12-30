// STUDIO-FORMS-REST (owner 2026-12-28): the staff registration form (the wizard on /staff/onboard) as Document Studio manages it: Skyline's own
// questions, which stay as they are, and the steps a question SLIT adds can join. The database keeps the version a person started with and checks the answers.
// rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): what the staff registration form asks and where a question can stand (fixed rules STUDIO-FORMS-REST); no configurable value.
import { brandText } from "./brandText";
import { answerProblem, conditionHolds, type AddedField, type FormFieldType, type FormStep } from "../../supabase/functions/_shared/document-form";
import { TAX_RESIDENCY_LABEL, type StaffDetails } from "../../supabase/functions/_shared/validation/staff-onboarding";

export const STAFF_FORM_KEY = "staff_registration_form";
export const STAFF_FORM_TYPES: readonly FormFieldType[] = ["text", "long_text", "number", "date", "yes_no", "choice"];
export const STAFF_FORM_STEPS: readonly FormStep[] = [
  { id: "prefill", label: "Check details", anchor: "first_name" }, { id: "personal", label: "Personal details", anchor: "phone" }, { id: "tax", label: "Tax", anchor: "tax_residency" },
];
type Own = { name: string; label: string; type: string; required?: boolean; options?: string[]; showIf?: { field: string; equals: string[] } };
// rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): what the staff registration form asks and when an added question applies (fixed rules STUDIO-FORMS-REST); no configurable value.
const q = (name: string, label: string, type = "text", required = true, more: Partial<Own> = {}): Own => ({ name, label, type, required, ...more });
const YN = { options: ["Yes", "No"] };
export const staffSections: readonly { title: string; fields: Own[] }[] = [
  { title: "Check details", fields: [q("is_australian_citizen", "Are you an Australian citizen?", "radio", true, YN), q("first_name", "First name"), q("middle_name", "Middle name", "text", false), q("last_name", "Last name"), q("date_of_birth", "Date of birth", "date"),
    q("nationality", "Nationality"), q("passport_number", "Passport number"), q("visa_subclass", "Visa type or subclass", "text", true, { showIf: { field: "is_australian_citizen", equals: ["No"] } }),
    q("visa_conditions", "Work conditions", "textarea", false, { showIf: { field: "is_australian_citizen", equals: ["No"] } })] },
  { title: "Personal details", fields: [q("phone", "Mobile", "tel"), q("address_street", "Street address"), q("address_suburb", "Suburb"), q("address_state", "State"), q("address_postcode", "Postcode"), q("address_country", "Country"),
    q("emergency_name", "Emergency contact name"), q("emergency_phone", "Emergency contact mobile", "tel"), q("emergency_relationship", "Emergency contact relationship")] },
  { title: "Tax", fields: [q("tax_residency", "Are you a resident for tax purposes?", "radio", true, { options: [TAX_RESIDENCY_LABEL.resident, TAX_RESIDENCY_LABEL.foreign] }),
    // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): what the staff registration form asks and when an added question applies (fixed rules STUDIO-FORMS-REST); no configurable value.
    q("tax_free_threshold", brandText("Do you want to claim the tax-free threshold from Skyline?"), "radio", true, { ...YN, showIf: { field: "tax_residency", equals: [TAX_RESIDENCY_LABEL.resident] } }), q("study_loan", "Do you have a study or training support loan?", "radio", true, YN)] },
];

export interface StaffForm { version: number; label: string | null; added: AddedField[]; answers: Record<string, string> }
const yesNo = (v: string) => (v === "yes" ? "Yes" : v === "no" ? "No" : "");
/** The answers a condition looks at, in the words the wizard shows (hr.staff_form_values). */
export const staffFormValues = (d: StaffDetails, answers: Record<string, string>): Record<string, unknown> => ({
  ...answers, is_australian_citizen: d.is_australian_citizen === null ? "" : d.is_australian_citizen ? "Yes" : "No",
  // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): what the staff registration form asks and when an added question applies (fixed rules STUDIO-FORMS-REST); no configurable value.
  tax_residency: d.tax_residency === "resident" || d.tax_residency === "foreign" ? TAX_RESIDENCY_LABEL[d.tax_residency] : "", tax_free_threshold: yesNo(d.tax_free_threshold), study_loan: yesNo(d.study_loan),
});
export const staffFormStep = (f: AddedField): string => (STAFF_FORM_STEPS.some((s) => s.id === f.step) ? f.step : "personal");
/** The added questions a person is asked now, with what is wrong with each answer ("" = fine). */
export function staffFormAsked(form: StaffForm | null | undefined, d: StaffDetails, answers: Record<string, string>): Array<{ field: AddedField; problem: string }> {
  const values = staffFormValues(d, answers);
  return (form?.added ?? []).filter((f) => conditionHolds(f.showIf, values)).map((field) => ({ field, problem: answerProblem(field, answers[field.key]) }));
}
