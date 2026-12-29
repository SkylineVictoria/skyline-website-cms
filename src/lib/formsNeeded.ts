// FORMS-CATALOGUE (owner 2026-12-29: "implement all allforms"; spec "SLIT, Complete Forms and Policies Management" sections 3 and 17):
// every form the policy catalogue names, by department, with a name no other form shares. Display data only; making one creates a draft.
// rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): the catalogue of forms the college needs; display only, a form made from it is a draft.
import { POLICIES_NEEDED } from "@/lib/policiesNeeded";
import { departmentName } from "@/lib/departments";

export type FormNeed = { name: string; dept: string; code: string; policy: string; sends?: string; handled?: string };

/* FORMS-MATCH (owner 2026-12-29, spec "Complete and Simplify" section 16): the catalogue is a checklist, not proof a new form is needed.
   An entry SLIT already handles on an existing screen or workflow says where; it is never offered as a new form. */
const HANDLED: Array<[RegExp, string]> = [
  [/^application for enrolment/i, "Admissions › the application wizard (Workflow connections › Application for Enrolment)"],
  [/^(offer acceptance|written agreement acceptance|declarations \(student written)/i, "Admissions › Letter of Offer, signed and accepted by the student"],
  [/^(usi consent|identity verification|exemption record \(usi)/i, "Admissions › the application wizard (USI and identity steps)"],
  [/^leave application \(attendance/i, "Timetable › Leave (student leave requests)"],
  [/^leave application \(staff/i, "HR › Leave (staff leave requests)"],
  [/^deferral request/i, "Student › Qualification › deferral requests"],
  [/^(transfer request|release application)/i, "Compliance › Registers › release requests"],
  [/^(complaint|appeal|investigation and outcome)/i, "Compliance › Registers › Complaints and appeals"],
  [/^incident report \(critical/i, "Compliance › Registers › Critical incidents"],
  [/^(document request|enrolment letter|transcript request)/i, "Student › Letter requests"],
  [/^refund application/i, "Finance › Refunds (the student's refund form)"],
  [/^(agent application|references \(agent)/i, "Agents › agent application and referee check (Workflow connections)"],
  [/^staff registration/i, "HR › Staff registration (Workflow connections)"],
  [/^(bank details|tax details|superannuation details)/i, "HR › Staff registration (bank, tax and super steps)"],
  [/^(assessment submission|assessment outcome|reassessment request)/i, "Assessments › submissions, marking and resubmission"],
];

/** The existing request a form of this name can send (picked in its Form Builder). */
const SENDS: Array<[RegExp, string]> = [
  [/^refund application/i, "Refund request"], [/^complaint/i, "Complaint"], [/^appeal/i, "Appeal"],
  [/^transfer request/i, "Transfer to another provider"], [/^incident report \(critical/i, "Critical incident report"],
  [/^leave application \(attendance/i, "Leave of absence request"], [/^deferral request/i, "Deferral request"],
  [/^(document request|enrolment letter|transcript request)/i, "Letter request"],
];

const topic = (policy: string) => policy.replace(/ Policy$/, "");

function build(): FormNeed[] {
  const raw = POLICIES_NEEDED.flatMap((g) => g.list.flatMap((p) => p.forms.map((f) => ({ f, dept: g.group, code: g.code, policy: p.name }))));
  const count = new Map<string, number>();
  for (const r of raw) count.set(r.f.toLowerCase(), (count.get(r.f.toLowerCase()) ?? 0) + 1);
  const seen = new Set<string>();
  const out: FormNeed[] = [];
  for (const r of raw) {
    // a name used by two policies, or one word on its own, says which policy it belongs to
    // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): the forms the college needs, made as drafts; display only.
    const name = (count.get(r.f.toLowerCase())! > 1 || !r.f.includes(" ")) ? `${r.f} (${topic(r.policy)})` : r.f;
    if (seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): the forms the college needs, made as drafts; display only.
    out.push({ name, dept: r.dept, code: r.code, policy: r.policy, sends: SENDS.find(([re]) => re.test(name))?.[1], handled: HANDLED.find(([re]) => re.test(name))?.[1] });
  }
  return out;
}

export const FORMS_NEEDED: FormNeed[] = build();

// FORMS-AUDIENCE (owner 2026-12-29: "staff should display its forms not others"): who fills in a department's forms.
// rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): the audience of each department's forms; display only.
export const AUDIENCE_OF: Record<string, string> = { A: "student", B: "student", C: "student", D: "student", E: "agent", F: "staff", G: "management", H: "staff" };
/** The audience of a form not yet published anywhere, from its department ("" when the department is not in the catalogue). */
export const audienceOfDepartment = (dept: string | null | undefined) => { const d = departmentName(dept), f = FORMS_NEEDED.find((n) => n.dept === d); return f ? AUDIENCE_OF[f.code] ?? "" : ""; };
/** FORM-POLICIES (owner 2026-12-29: "show only staff related policies"): who a policy, clause or signature section is for: its own department, else where the policy catalogue lists it ("" = not known). */
export const audienceOfPolicy = (i: { name: string; department?: string | null }) => {
  const own = audienceOfDepartment(i.department); if (own) return own;
  const n = i.name.trim().toLowerCase(), g = POLICIES_NEEDED.find((x) => x.list.some((p) => p.name.trim().toLowerCase() === n));
  return g ? AUDIENCE_OF[g.code] ?? "" : "";
};
