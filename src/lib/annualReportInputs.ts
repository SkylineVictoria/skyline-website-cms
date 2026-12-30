/** ANNUAL-REPORTING-INPUTS: the answers an admin types per yearly report (public.annual_report_inputs). */
import { brandText } from "./brandText";
import type { ReportKey } from "@/lib/annualReports";

export interface ReportInput { id?: string; data: Record<string, string | boolean>; lodged_on: string | null; reference: string | null }
export type Inputs = Partial<Record<ReportKey, ReportInput>>;

// rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): display; no configurable value.
export type Field = { key: string; label: string; kind: "tick" | "number" | "money" | "date" | "text" | "long"; required?: boolean; hint?: string };
// rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): the questions each regulator asks that Skyline does not hold (ASQA ADC 2026, ASQA QI webform, invoices); no configurable value.
const invoice: Field[] = [
  { key: "invoice_no", label: "Invoice number", kind: "text", required: true },
  // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): display; no configurable value.
  { key: "amount", label: "Amount payable (AUD)", kind: "money", required: true },
  { key: "due_on", label: "Due date on the invoice", kind: "date", required: true },
  // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): display; no configurable value.
  { key: "paid_on", label: "Paid on", kind: "date", required: true },
  { key: "receipt", label: "Payment / receipt reference", kind: "text" },
];
// rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): the questions per report; no configurable value.
export const FIELDS: Record<ReportKey, { steps: string[]; fields: Field[] }> = {
  avetmiss: { steps: ["Fix every problem on Reports › AVETMISS reports (each has a Fix link).", "Download the NAT files and load them into NCVER's AVETMISS Validation Software (AVS) between 1 January and 28 February.", "Submit in AVS, then record the date and the AVS submission number here."], fields: [] },
  adc: {
    steps: ["ASQA emails a unique link to the CEO (asqanet email) for the declaration window.", "The CEO confirms each statement below, then makes the same declarations on ASQA's form.", "Save the PDF copy of the submitted declaration and record the date here."],
    fields: [
      // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): display; no configurable value.
      { key: "nvr_compliance", label: brandText("SLIT complied with the NVR Act, including the Outcome Standards and the Compliance Requirements, and monitored its compliance"), kind: "tick", required: true },
      { key: "records_current", label: brandText("ASQA holds up-to-date, accurate and complete records of SLIT (contacts, people in control, scope, delivery sites)"), kind: "tick", required: true },
      // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): display; no configurable value.
      { key: "fit_proper", label: brandText("Every person in control of SLIT meets the Fit and Proper Person Requirements"), kind: "tick", required: true },
      { key: "notes", label: "Notes (anything declared as not met, and why)", kind: "long" },
    ],
  },
  // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): display; no configurable value.
  tps: { steps: ["The TPS sends its Request for Information in early February; it is due in early March.", "Enter the overseas tuition fees received and the domestic enrolments from this pack (international enrolments come from PRISMS).", "Pay the levy invoice by its due date; record the RFI submission here."], fields: [
    { key: "domestic_enrolments", label: "Domestic enrolments declared", kind: "number" },
  ] },
  qi: {
    steps: ["Send the Learner engagement survey to learners and the Employer satisfaction survey to employers during the year.", "Count the surveys sent and returned and summarise what they said.", "Enter it on ASQA's Quality Indicator webform by 30 June; record the date here."],
    fields: [
      // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): display / answer format; no configurable value.
      { key: "learner_sent", label: "Learner surveys sent", kind: "number", required: true },
      { key: "learner_returned", label: "Learner surveys returned", kind: "number", required: true },
      // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): display / answer format; no configurable value.
      { key: "employer_sent", label: "Employer surveys sent", kind: "number", required: true },
      { key: "employer_returned", label: "Employer surveys returned", kind: "number", required: true },
      // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): display / answer format; no configurable value.
      { key: "findings", label: "Main findings and trends", kind: "long", required: true },
      { key: "actions", label: "Improvements made because of the feedback", kind: "long", required: true },
    ],
  },
  // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): display / answer format; no configurable value.
  agents: { steps: ["The Department asks in PRISMS for each period; a nil return is required when nothing was paid.", "Enter the figures per agent from this pack (direct and indirect amounts in AUD, excluding GST).", "Describe any non-monetary benefits below, then record the PRISMS submission here."], fields: [
    { key: "non_monetary", label: "Non-monetary benefits given to agents (describe, per agent)", kind: "long" },
  ] },
  arc: { steps: ["ASQA invoices the Annual Registration Charge in August, based on the scope at 30 June and the students reported.", "Pay by the due date on the invoice.", "Enter the invoice and payment here."], fields: invoice },
  carc: { steps: ["The Department sends the CARC notice from late November, based on the year's CoEs.", "Pay by the due date on the invoice (usually late March).", "Enter the invoice and payment here."], fields: invoice },
};

/** Missing required answers of one report (empty = complete). */
export function missingInputs(key: ReportKey, input?: ReportInput): string[] {
  // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): display / answer format; no configurable value.
  return FIELDS[key].fields.filter((f) => f.required && (f.kind === "tick" ? input?.data[f.key] !== true : !String(input?.data[f.key] ?? "").trim())).map((f) => f.label);
}

/** The typed answers as CSV rows. */
export function inputRows(key: ReportKey, input?: ReportInput): { item: string; value: string }[] {
  return [...FIELDS[key].fields.map((f) => ({ item: f.label, value: f.kind === "tick" ? (input?.data[f.key] === true ? "Yes" : "Not confirmed") : String(input?.data[f.key] ?? "") })),
    { item: "Lodged / paid on", value: input?.lodged_on ?? "" }, { item: "Reference", value: input?.reference ?? "" }];
}



// rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS, "only allow question answer in such a way user cant enter wrong thing"): the format of each answer; no configurable value.
const MONEY = /^\d{1,9}(\.\d{1,2})?$/;
// rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): a submission / receipt reference: letters, digits, space - / # . (the table check matches); no configurable value.
export const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9 \-/#.]{0,199}$/;
// rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): a written answer says something (at least 10 characters); no configurable value.
const LONG_MIN = 10;

/** Typing filters: digits only for counts, digits and one point with two decimals for money. */
export function cleanTyped(kind: Field["kind"], v: string): string {
  if (kind === "number") return v.replace(/\D/g, "").slice(0, 7);
  if (kind === "money") { const [a, ...b] = v.replace(/[^\d.]/g, "").split("."); return (a.slice(0, 9) + (b.length ? `.${b.join("").slice(0, 2)}` : "")); }
  return v;
}

/** Everything wrong with the answers (field key -> message); Save is blocked while any is left. "lodged" and "reference" are the lodgement fields. */
export function inputProblems(year: number, key: ReportKey, input: ReportInput, today: string): Record<string, string> {
  const out: Record<string, string> = {};
  const d = input.data, v = (k: string) => String(d[k] ?? "").trim();
  const yearStart = `${year}-01-01`;
  for (const f of FIELDS[key].fields) {
    const x = v(f.key);
    if (!x || f.kind === "tick") continue;
    if (f.kind === "money" && !MONEY.test(x)) out[f.key] = "Enter an amount such as 1250 or 1250.50.";
    if (f.kind === "number" && !/^\d{1,7}$/.test(x)) out[f.key] = "Enter a whole number.";
    if (f.kind === "long" && x.length < LONG_MIN) out[f.key] = `Write at least ${LONG_MIN} characters.`;
    if (f.kind === "text" && !REFERENCE.test(x)) out[f.key] = "Use letters, digits, spaces and - / # . only.";
    if (f.kind === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(x)) out[f.key] = "Pick a date.";
  }
  for (const [sent, back] of [["learner_sent", "learner_returned"], ["employer_sent", "employer_returned"]]) {
    if (v(sent) && v(back) && Number(v(back)) > Number(v(sent))) out[back] = "Returned cannot be more than sent.";
  }
  if (v("paid_on") && (v("paid_on") > today || v("paid_on") < yearStart)) out.paid_on = `Pick a date from 1 January ${year} to today.`;
  // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): display / answer format; no configurable value.
  if (v("due_on") && v("due_on") < yearStart) out.due_on = `Pick a date from 1 January ${year}.`;
  const lodged = input.lodged_on ?? "", ref = (input.reference ?? "").trim();
  if (lodged && (lodged > today || lodged < yearStart)) out.lodged = `Pick a date from 1 January ${year} to today.`;
  else if (lodged && missingInputs(key, input).length) out.lodged = "Fill in the answers marked * before marking it lodged.";
  if (ref && !REFERENCE.test(ref)) out.reference = "Use letters, digits, spaces and - / # . only.";
  else if (ref && !lodged) out.lodged = "Pick the date it was lodged.";
  return out;
}

import type { SurveySummary } from "@/lib/qiSurvey";

/** What Skyline knows that helps answer (from the year's build). */
export interface SuggestCtx {
  year: number; learners: number | null; domesticEnrolments: number | null; carcEnrolments: number | null;
  nonMonetary: string[]; providerComplete: boolean; avetProblems: number | null; privacyMissing: number | null;
  /** QI-SURVEYS: the year's survey results (sent / returned / findings), when surveys exist. */
  qi?: { learner: SurveySummary; employer: SurveySummary };
  /** The student ids of the learners reported (AVETMISS NAT00080), for the survey links. */
  learnerIds?: string[];
}
export interface Suggestion { value: string; why: string }

// rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS, "put default answer for user ... so it pass compliance"): CARC charge published by the Department of Education (base $222 + $321 + $5 per CARC enrolment); no configurable value.
export const carcEstimate = (enrolments: number) => 222 + 321 + 5 * enrolments;

/** Suggested answers from Skyline's records (never for a declaration tick: the CEO confirms those). */
export function suggestions(key: ReportKey, c: SuggestCtx): Record<string, Suggestion> {
  const out: Record<string, Suggestion> = {};
  // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): suggested answers / display; no configurable value.
  if (key === "tps" && c.domesticEnrolments !== null) out.domestic_enrolments = { value: String(c.domesticEnrolments), why: brandText(`Domestic enrolments studying in ${c.year}, from Skyline's enrolments`) };
  if (key === "agents") out.non_monetary = c.nonMonetary.length
    // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): suggested answers / display; no configurable value.
    ? { value: c.nonMonetary.join("\n"), why: "From the non-monetary benefits recorded under agent commissions" }
    : { value: "None. No non-monetary benefits were given to education agents in this period.", why: "No non-monetary benefit is recorded under agent commissions" };
  // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): every learner reported is offered the learner survey (ASQA QI); no configurable value.
  if (key === "qi" && c.qi && (c.qi.learner.sent || c.qi.employer.sent)) {
    const L = c.qi.learner, E = c.qi.employer, why = brandText("From the survey answers in Skyline");
    out.learner_sent = { value: String(L.sent), why }; out.learner_returned = { value: String(L.returned), why };
    out.employer_sent = { value: String(E.sent), why }; out.employer_returned = { value: String(E.returned), why };
    const findings = [L.findings, E.findings].filter(Boolean).join(" "), actions = [L.actions, E.actions].filter(Boolean).join(" ");
    if (findings) out.findings = { value: findings, why };
    if (actions) out.actions = { value: actions, why };
    return out;
  }
  if (key === "qi" && c.learners !== null) out.learner_sent = { value: String(c.learners), why: `Every learner reported in ${c.year} (${c.learners}, AVETMISS NAT00080) is to be offered the survey` };
  if (key === "carc" && c.carcEnrolments !== null) out.amount = { value: carcEstimate(c.carcEnrolments).toFixed(2), why: `Estimate: $222 + $321 + $5 × ${c.carcEnrolments} CARC enrolments. Use the amount printed on the invoice if it differs` };
  // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): a declaration with all three met needs no note; no configurable value.
  if (key === "adc") out.notes = { value: brandText("All three declarations are met. Evidence is kept in Skyline (Manage Rules, AVETMISS reports, staff and provider records)."), why: "Standard note when every declaration is met" };
  return out;
}

/** Ready-made wording to pick for the written QI answers (edit to match the survey results). */
// rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): starting wording for the QI webform; no configurable value.
export const CHOICES: Record<string, string[]> = {
  findings: [
    "Most learners agreed the training met their needs and trainers were knowledgeable. The lowest scores were for access to learning resources and timetable changes.",
    "Satisfaction was similar to last year. Learners valued practical tasks and trainer support; some asked for clearer assessment instructions.",
    "Employers were satisfied that graduates had the skills for the job; a few asked for more workplace-relevant practice.",
  ],
  actions: [
    "Assessment instructions were rewritten in plain English and reviewed with trainers; learning resources were updated and made available online.",
    "Timetable changes are now announced at least two weeks ahead; extra support sessions were added for learners at risk.",
    "Industry consultation was held to update practical tasks; trainers completed professional development in their vocational area.",
  ],
};

/** What backs each ADC declaration, from Skyline's records. */
export function adcEvidence(c: SuggestCtx): Record<string, { ok: boolean; text: string }> {
  return {
    nvr_compliance: c.avetProblems === 0 && !c.privacyMissing
      ? { ok: true, text: "AVETMISS data has no problems and every student acknowledged the NCVER privacy notice" }
      : { ok: false, text: `Fix first: ${c.avetProblems ?? "?"} AVETMISS problem(s), ${c.privacyMissing ?? "?"} student(s) without the NCVER privacy notice` },
    records_current: c.providerComplete
      ? { ok: true, text: "Provider details (legal name, ABN, RTO and CRICOS codes) are complete. Check ASQA's records match them" }
      : { ok: false, text: "Provider details are incomplete in Settings: complete them and update ASQA first" },
    fit_proper: { ok: true, text: "Confirm each person in control has signed a Fit and Proper Person declaration this year" },
  };
}

export interface PersonInControl { id: string; full_name: string; role: string; declared_on: string | null; active: boolean }
// rule-policy: regulatory persons-in-control 2026-12-22 owner (PERSONS-IN-CONTROL): who is a person in control (the table check matches); no configurable value.
export const CONTROL_ROLES = ["CEO", "Director", "Owner / shareholder with control", "RTO Manager / high managerial agent", "Other person in control"];

/** Fit and Proper evidence: every active person in control declared on or after 1 January of the reporting year. */
export function fitProperEvidence(people: PersonInControl[], year: number): { ok: boolean; text: string } {
  const active = people.filter((p) => p.active);
  if (!active.length) return { ok: false, text: "Add the people in control below, with the date each signed their Fit and Proper declaration" };
  // rule-policy: regulatory persons-in-control 2026-12-22 owner (PERSONS-IN-CONTROL): a declaration counts for the reporting year when signed on or after 1 January of it; no configurable value.
  const late = active.filter((p) => !p.declared_on || p.declared_on < `${year}-01-01`);
  return late.length
    ? { ok: false, text: `No declaration since 1 January ${year} from: ${late.map((p) => p.full_name).join(", ")}` }
    : { ok: true, text: `All ${active.length} people in control signed a Fit and Proper declaration since 1 January ${year}` };
}

/** The answers to start a report with when nothing is saved yet: every suggestion, and each declaration whose evidence is met. */
export function startingAnswers(key: ReportKey, c: SuggestCtx, evidence: Record<string, { ok: boolean }>): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = Object.fromEntries(Object.entries(suggestions(key, c)).map(([k, g]) => [k, g.value]));
  for (const [k, e] of Object.entries(evidence)) if (e.ok) out[k] = true;
  if (key === "adc" && Object.values(evidence).some((e) => !e.ok)) delete out.notes;
  return out;
}
