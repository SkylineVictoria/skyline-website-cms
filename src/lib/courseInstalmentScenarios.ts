// COURSE-INSTALMENT-SCENARIOS (owner, 2026-12-07: "inject all possible scenarios how SLIT can collect money"): the ways an RTO
// commonly collects a course fee, as ready-made steps for Finance › Payment plans › Course instalments. Choosing one fills the plan's
// steps (still editable before saving); the database checks them as any plan (payment_plan_steps_problem).
// rule-policy: technical course-instalment-scenarios 2026-12-07 owner (COURSE-INSTALMENT-SCENARIOS): starting values for SLIT's own plan; every value is editable before saving.
import type { PlanStep } from "@/lib/paymentPlans";

export interface CourseFees { totalCents: number; tuitionCents: number; enrolmentCents: number; materialCents: number; depositCents: number }
export type ScenarioParam = "deposit" | "count" | "every" | "unit" | "lead" | "length";
export interface ScenarioInput { deposit: string; count: number; every: number; unit: "weeks" | "months"; lead: number; length: number }
export interface Scenario { id: string; group: string; name: string; hint: string; params: ScenarioParam[]; defaults?: Partial<ScenarioInput>; build: (p: ScenarioInput, fees: CourseFees | null) => { name: string; steps: PlanStep[] } }

const dollars = (cents: number) => (cents / 100).toFixed(2);
const step = (label: string, kind: PlanStep["kind"], value: string | undefined, offset: number, unit: PlanStep["unit"]): PlanStep =>
  ({ label, kind, ...(kind === "rest" ? {} : { value }), offset: String(Math.round(offset)), unit });
const clampCount = (n: number) => Math.min(Math.max(Math.round(n) || 1, 1), 59);

/** n equal parts of what is left after `fixedCents`: fixed dollar amounts from the course total when known, else equal percentages; the last is "the rest". */
function equalParts(n: number, label: (k: number) => string, offset: (k: number) => number, unit: PlanStep["unit"], fees: CourseFees | null, fixedCents: number, pctOfTotal = 100): PlanStep[] {
  const out: PlanStep[] = [];
  const base = fees?.totalCents ? Math.max(fees.totalCents * (pctOfTotal / 100) - fixedCents, 0) : 0;
  for (let k = 1; k <= n; k += 1) {
    if (k === n) { out.push(step(label(k), "rest", undefined, offset(k), unit)); break; }
    if (base > 0) out.push(step(label(k), "amount", dollars(Math.floor(base / n)), offset(k), unit));
    else out.push(step(label(k), "percent", (Math.floor((100 / n) * 100) / 100).toFixed(2), offset(k), unit));
  }
  return out;
}
const depositCents = (p: ScenarioInput) => Math.round(Number(p.deposit.replace(/[$,\s]/g, "")) * 100) || 0;
const depositStep = (p: ScenarioInput) => step("Deposit", "amount", dollars(depositCents(p)), -p.lead, "weeks");

export const SCENARIOS: Scenario[] = [
  { id: "upfront-before", group: "Pay in full", name: "Full fee before the course starts", hint: "One invoice for everything, due before day one.", params: ["lead"],
    build: (p) => ({ name: "Full fee before start", steps: [step("Full course fee", "rest", undefined, -p.lead, "weeks")] }) },
  { id: "upfront-day1", group: "Pay in full", name: "Full fee on the first day", hint: "One invoice, due on the course start.", params: [],
    build: () => ({ name: "Full fee on day one", steps: [step("Full course fee", "rest", undefined, 0, "days")] }) },
  { id: "deposit-balance-before", group: "Deposit then balance", name: "Deposit, balance before the start", hint: "Deposit to secure the place, the balance 1 week before day one.", params: ["deposit", "lead"],
    build: (p) => ({ name: "Deposit + balance before start", steps: [depositStep(p), step("Balance", "rest", undefined, -1, "weeks")] }) },
  { id: "deposit-balance-day1", group: "Deposit then balance", name: "Deposit, balance on the first day", hint: "Deposit, then everything else on day one.", params: ["deposit", "lead"],
    build: (p) => ({ name: "Deposit + balance on day one", steps: [depositStep(p), step("Balance", "rest", undefined, 0, "days")] }) },
  { id: "deposit-balance-later", group: "Deposit then balance", name: "Deposit, balance part-way through", hint: "Deposit, then the balance a set time after the start.", params: ["deposit", "lead", "every", "unit"], defaults: { every: 3, unit: "months" },
    build: (p) => ({ name: `Deposit + balance after ${p.every} ${p.unit}`, steps: [depositStep(p), step("Balance", "rest", undefined, p.every, p.unit)] }) },
  { id: "deposit-weekly", group: "Deposit then regular instalments", name: "Deposit, then weekly", hint: "Deposit, then equal weekly instalments from day one.", params: ["deposit", "lead", "count"],
    build: (p, f) => { const n = clampCount(p.count); return { name: `Deposit + ${n} weekly`, steps: [depositStep(p), ...equalParts(n, (k) => `Week ${k}`, (k) => k - 1, "weeks", f, depositCents(p))] }; } },
  { id: "deposit-fortnightly", group: "Deposit then regular instalments", name: "Deposit, then fortnightly", hint: "Deposit, then equal instalments every 2 weeks from day one.", params: ["deposit", "lead", "count"],
    build: (p, f) => { const n = clampCount(p.count); return { name: `Deposit + ${n} fortnightly`, steps: [depositStep(p), ...equalParts(n, (k) => `Fortnight ${k}`, (k) => (k - 1) * 2, "weeks", f, depositCents(p))] }; } },
  { id: "deposit-monthly", group: "Deposit then regular instalments", name: "Deposit, then monthly", hint: "Deposit, then equal monthly instalments from day one.", params: ["deposit", "lead", "count"],
    build: (p, f) => { const n = clampCount(p.count); return { name: `Deposit + ${n} monthly`, steps: [depositStep(p), ...equalParts(n, (k) => `Month ${k}`, (k) => k - 1, "months", f, depositCents(p))] }; } },
  { id: "deposit-quarterly", group: "Deposit then regular instalments", name: "Deposit, then quarterly", hint: "Deposit, then equal instalments every 3 months from day one.", params: ["deposit", "lead", "count"],
    build: (p, f) => { const n = clampCount(p.count); return { name: `Deposit + ${n} quarterly`, steps: [depositStep(p), ...equalParts(n, (k) => `Quarter ${k}`, (k) => (k - 1) * 3, "months", f, depositCents(p))] }; } },
  { id: "equal-regular", group: "Regular instalments, no deposit", name: "Equal instalments, no deposit", hint: "The same amount every week, fortnight or month, the first on day one.", params: ["count", "every", "unit"],
    build: (p, f) => { const n = clampCount(p.count); return { name: `${n} × every ${p.every} ${p.unit}`, steps: equalParts(n, (k) => `Instalment ${k}`, (k) => (k - 1) * p.every, p.unit, f, 0) }; } },
  { id: "study-periods", group: "Study periods / terms", name: "Per study period (term)", hint: "One payment per study period, each due a week before its period starts (the first before day one).", params: ["count", "every", "lead"], defaults: { count: 4, every: 13 },
    build: (p, f) => { const n = clampCount(p.count); return { name: `${n} study periods of ${p.every} weeks`, steps: equalParts(n, (k) => `Study period ${k}`, (k) => (k === 1 ? -p.lead : (k - 1) * p.every - 1), "weeks", f, 0) }; } },
  { id: "esos-international", group: "International students (CRICOS)", name: "International: at most 50% of tuition before the start", hint: "ESOS: before the course starts the provider may receive at most 50% of the tuition fees (courses over 24 weeks, unless the student chooses to pay more). Enrolment and material fees first, then the tuition by study period.", params: ["count", "every", "lead"], defaults: { count: 4, every: 13 },
    build: (p, f) => {
      const n = Math.max(clampCount(p.count), 2); const out: PlanStep[] = [];
      if (f?.enrolmentCents) out.push(step("Enrolment fee", "amount", dollars(f.enrolmentCents), -p.lead, "weeks"));
      if (f?.materialCents) out.push(step("Material fee", "amount", dollars(f.materialCents), -p.lead, "weeks"));
      const fixed = (f?.enrolmentCents ?? 0) + (f?.materialCents ?? 0);
      const tuition = f?.tuitionCents || Math.max((f?.totalCents ?? 0) - fixed, 0);
      for (let k = 1; k <= n; k += 1) {
        const label = `Tuition, study period ${k}`; const off = k === 1 ? -p.lead : (k - 1) * p.every - 1;
        if (k === n) out.push(step(label, "rest", undefined, off, "weeks"));
        else if (tuition > 0) out.push(step(label, "amount", dollars(Math.floor(tuition / n)), off, "weeks"));
        else out.push(step(label, "percent", (Math.floor((100 / n) * 100) / 100).toFixed(2), off, "weeks"));
      }
      return { name: `International: ${n} tuition study periods`, steps: out };
    } },
  { id: "fees-then-tuition", group: "Fees by type", name: "Enrolment and material fees first, tuition in instalments", hint: "Non-tuition fees before the start, the tuition spread monthly.", params: ["count", "lead"],
    build: (p, f) => {
      const n = clampCount(p.count); const out: PlanStep[] = [];
      out.push(step("Enrolment fee", "amount", dollars(f?.enrolmentCents || 25000), -p.lead, "weeks"));
      if (f?.materialCents) out.push(step("Material fee", "amount", dollars(f.materialCents), 0, "days"));
      const fixed = (f?.enrolmentCents || 25000) + (f?.materialCents ?? 0);
      return { name: `Fees first + ${n} monthly tuition`, steps: [...out, ...equalParts(n, (k) => `Tuition ${k}`, (k) => k - 1, "months", f, fixed)] };
    } },
  { id: "halves", group: "Milestones", name: "Two halves: start and halfway", hint: "50% before the start, the rest halfway through the course.", params: ["lead", "length"],
    build: (p) => ({ name: "50% + 50% halfway", steps: [step("First half", "percent", "50", -p.lead, "weeks"), step("Second half", "rest", undefined, Math.round(p.length / 2), "months")] }) },
  { id: "thirds", group: "Milestones", name: "Start, middle and near the end (30 / 30 / 40)", hint: "30% before the start, 30% halfway, the rest a month before the end.", params: ["lead", "length"],
    build: (p) => ({ name: "30 / 30 / 40 milestones", steps: [step("Start", "percent", "30", -p.lead, "weeks"), step("Halfway", "percent", "30", Math.round(p.length / 2), "months"),
      step("Final", "rest", undefined, Math.max(p.length - 1, Math.round(p.length / 2) + 1), "months")] }) },
  { id: "deposit-start-end", group: "Milestones", name: "Deposit, on the start, before completion", hint: "Deposit, 50% on day one, the rest a month before the course ends.", params: ["deposit", "lead", "length"],
    build: (p) => ({ name: "Deposit + start + before completion", steps: [depositStep(p), step("On the start", "percent", "50", 0, "days"), step("Before completion", "rest", undefined, Math.max(p.length - 1, 1), "months")] }) },
  { id: "percent-monthly", group: "Regular instalments, no deposit", name: "Percentage each month", hint: "The same percentage of the total every month (e.g. 10% for 10 months), the first on day one.", params: ["count"],
    build: (p) => { const n = clampCount(p.count); const pct = (Math.floor((100 / n) * 100) / 100).toFixed(2);
      return { name: `${n} × ${pct}% monthly`, steps: Array.from({ length: n }, (_, i) => (i === n - 1 ? step(`Month ${i + 1}`, "rest", undefined, i, "months") : step(`Month ${i + 1}`, "percent", pct, i, "months"))) }; } },
];

export const DEFAULT_INPUT = (fees: CourseFees | null): ScenarioInput =>
  ({ deposit: fees?.depositCents ? dollars(fees.depositCents) : "500.00", count: 6, every: 1, unit: "months", lead: 2, length: 12 });

/** The share of the plan due before the course starts, in cents, for a laid-out plan (ESOS 50% warning). */
export const dueBeforeStart = (rows: { dueDate: string; amountCents: number }[], start: string) =>
  rows.filter((r) => r.dueDate < start).reduce((t, r) => t + r.amountCents, 0);
