/**
 * COMPLIANCE-MODULE section 6 (owner 2026-12-23): pure helpers of Compliance › Validation plan (drawer addresses, states, filters,
 * greyed reasons). The risk, due dates and states themselves come from the database (compliance_validation_list).
 */
// rule-policy: regulatory validation-and-currency 2026-12-23 owner (VALIDATION-AND-CURRENCY): why a validation is done (Standard 1.5(2)(b)-(d)); source https://www.legislation.gov.au/F2025L00354/asmade/text; no configurable value.
export const REASONS: [string, string][] = [["scheduled", "Planned (at least every 5 years)"], ["risk", "A risk to training outcomes"], ["product_change", "The training product changed"],
  ["feedback", "Feedback from students, trainers or industry"], ["first_cohort", "First cohort finished (Training and Education qualification)"]];

export type Risk = "low" | "medium" | "high";
export type PlanState = "overdue" | "due_soon" | "planned" | "ok";
export type Validator = { staffId?: string; external?: boolean; name: string };
export type PastValidation = { id: string; on: string; reason: string; components: string; sample: number; validators: string; outcome: string; changes: string | null; independentValidator: boolean };
export type PlanRow = {
  courseId: string; code: string | null; name: string | null; planId: string | null; riskAuto: Risk; risk: Risk; reasons: { kind: string; text: string }[];
  override: Risk | null; overrideReason: string | null; last: string | null; due: string; plannedOn: string | null; unitsSample: string | null;
  validators: Validator[]; years: number; state: PlanState; validations: PastValidation[];
};

export const RISK: Record<Risk, { label: string; chip: string }> = {
  high: { label: "High", chip: "bg-red-100 text-red-800" },
  medium: { label: "Medium", chip: "bg-amber-100 text-amber-900" },
  low: { label: "Low", chip: "bg-emerald-100 text-emerald-800" },
};
export const PLAN_STATE: Record<PlanState, { label: string; chip: string }> = {
  overdue: { label: "Overdue", chip: "bg-red-100 text-red-800" },
  due_soon: { label: "Due soon", chip: "bg-amber-100 text-amber-900" },
  planned: { label: "Planned", chip: "bg-sky-100 text-sky-900" },
  ok: { label: "Up to date", chip: "bg-emerald-100 text-emerald-800" },
};
export const PLAN_FILTERS: [string, string][] = [["action", "Needs a plan"], ["all", "All courses"], ["overdue", "Overdue"], ["due_soon", "Due soon"], ["planned", "Planned"], ["ok", "Up to date"], ["high", "High risk"]];

export function matchesPlanFilter(r: Pick<PlanRow, "state" | "risk">, filter: string): boolean {
  if (filter === "all") return true;
  if (filter === "action") return r.state === "overdue" || r.state === "due_soon";
  if (filter === "high") return r.risk === "high";
  return r.state === filter;
}
export function matchesPlanSearch(q: string, r: Pick<PlanRow, "code" | "name" | "validators">): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return [r.code, r.name, ...r.validators.map((v) => v.name)].some((x) => (x ?? "").toLowerCase().includes(s));
}

/** ?open= addresses: course:<id> (the course drawer), validate:<id> (record a validation), validation:<id> (a past validation). */
export function parsePlanOpen(open: string | null): { kind: "course" | "validate" | "validation"; id: string } | null {
  const m = /^(course|validate|validation):(.+)$/.exec(open ?? "");
  return m ? { kind: m[1] as "course" | "validate" | "validation", id: m[2] } : null;
}

type AccessLike = { edit?: boolean; ceo?: boolean; switchView?: boolean };
export function planEditReason(a: AccessLike): string {
  if (a.switchView) return "Switch view is read-only.";
  if (a.ceo && !a.edit) return "The CEO reads the validation plan; an Admin or RTO Manager changes it.";
  return a.edit ? "" : "Only an Admin or RTO Manager can change the validation plan.";
}
// rule-policy: technical compliance-validation-plan 2026-12-23 owner (COMPLIANCE-MODULE): the same checks the database makes, shown before saving; no configurable value.
export function overrideWhy(level: string, reason: string, current: Risk | null): string {
  if ((level || null) === current) return current ? "Choose another level, or Worked out to go back." : "Choose a level.";
  if (level && reason.trim().length < 10) return "Write why the risk is different (at least 10 characters).";
  return "";
}
export function planWhy(date: string, sample: string, today: string): string {
  if (!date) return "Choose the planned date.";
  if (date < today) return "The planned date cannot be in the past.";
  if (sample.trim().length < 3) return "Write which units and how many assessments will be checked.";
  return "";
}
export function validatorWhy(pick: { staffId: string; external: string }, staff: { id: string; name: string; delivers: boolean }[], current: Validator[]): string {
  if (current.length >= 10) return "A plan has at most 10 validators.";
  if (pick.staffId) {
    const s = staff.find((x) => x.id === pick.staffId);
    if (!s) return "Choose an active staff member.";
    if (s.delivers) return `${s.name} delivers this course, so cannot be its independent validator.`;
    if (current.some((v) => v.staffId === s.id)) return `${s.name} is already on the plan.`;
    return "";
  }
  const n = pick.external.trim();
  if (n.length < 3) return "Choose a staff member, or write an outside validator's name.";
  if (current.some((v) => !v.staffId && v.name.toLowerCase() === n.toLowerCase())) return `${n} is already on the plan.`;
  return "";
}
/** The validation form's starting values from the plan. */
export function validationPrefill(r: Pick<PlanRow, "unitsSample" | "validators">): { components: string; validators: string } {
  return { components: r.unitsSample ?? "", validators: r.validators.map((v) => `${v.name}${v.external ? " (outside validator)" : ""}`).join("\n") };
}
