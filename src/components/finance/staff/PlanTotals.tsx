// PAYMENT-CHARTS (owner 2026-12-09, chart 03): the plan's live totals (library plan, agreed Letter of Offer tuition, revised total and the
// difference) with the database's checks: activation needs a difference of 0 and no blocking check. The initial fees (enrolment and
// material) are separate non-tuition fees and are never taken off the tuition.
import type { LooTuition, PlanChecks, StaffPlan } from "@/lib/studentPayments";
import { minus } from "@/lib/scholarships";
import { money } from "./format";

const Stat = ({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "ok" | "bad" }) =>
  <div className="rounded-lg border border-background-200 bg-background-50 p-3">
    <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{label}</p>
    <p className={`mt-0.5 text-lg font-bold ${tone === "bad" ? "text-red-700" : tone === "ok" ? "text-primary-800" : "text-foreground-950"}`}>{value}</p>
    {hint ? <p className="text-xs text-foreground-500">{hint}</p> : null}
  </div>;

/** Template total, LOO tuition, revised total and difference, then the checks (errors block activation, warnings do not). */
export function PlanChecksPanel({ checks, loo }: { checks: PlanChecks | null; loo: LooTuition | null }) {
  if (!checks) return null;
  const diff = checks.differenceCents;
  return <div className="space-y-2" data-testid="payments-checks">
    <div className="grid gap-2 sm:grid-cols-4">
      <Stat label="Library plan total" value={checks.templateTotalCents != null ? money(checks.templateTotalCents) : "—"} />
      <Stat label="Signed offer tuition" value={checks.looTuitionCents != null ? money(checks.looTuitionCents) : "—"} hint={checks.looSource ?? loo?.source ?? undefined} />
      <Stat label="Revised total" value={money(checks.revisedTotalCents)} hint={`${checks.instalments} instalment${checks.instalments === 1 ? "" : "s"}`} />
      <Stat label="Difference" value={money(diff)} tone={diff === 0 ? "ok" : "bad"} hint={diff === 0 ? "Matches the signed offer" : `${diff > 0 ? "More" : "Less"} than the signed offer: the CEO approves it`} />
    </div>
    {checks.templateTotalCents != null && checks.looTuitionCents != null && checks.templateTotalCents !== checks.looTuitionCents ? (
      <p className="text-xs text-foreground-600" data-testid="payments-offer-fit">
        Library plan {money(checks.templateTotalCents)}, signed offer {money(checks.looTuitionCents)}: difference {money(checks.looTuitionCents - checks.templateTotalCents)}, taken from the last instalments first.
        Source: {checks.looSource ?? loo?.source ?? "standard tuition"}.</p>) : null}
    {checks.errors.length ? <ul className="space-y-1 rounded-md border border-red-200 bg-red-50/60 p-2 text-sm text-red-800" data-testid="payments-check-errors">
      {checks.errors.map((e) => <li key={e} className="flex gap-1.5"><i className="ri-close-circle-line mt-0.5" aria-hidden="true" />{e}</li>)}</ul> : null}
    {checks.warnings.length ? <ul className="space-y-1 rounded-md border border-amber-200 bg-amber-50 p-2 text-sm text-amber-900">
      {checks.warnings.map((e) => <li key={e} className="flex gap-1.5"><i className="ri-error-warning-line mt-0.5" aria-hidden="true" />{e}</li>)}</ul> : null}
  </div>;
}

/** SCHOLARSHIPS (client 2026-12-10): course fee, each applied scholarship as its own line ("Scholarship: Merit −$2,000.00") and the total payable. */
export function ScholarshipLines({ plan }: { plan: StaffPlan }) {
  const applied = (plan.scholarships ?? []).filter((s) => s.status === "applied");
  const l = plan.lines; const sch = l.scholarshipCents ?? applied.reduce((n, s) => n + s.amountCents, 0);
  if (!applied.length && !sch) return null;
  const line = (label: string, value: string, strong = false, key?: string) => <div key={key} className={`flex justify-between gap-3 ${strong ? "font-semibold" : ""}`}><span>{label}</span><span>{value}</span></div>;
  return <div className="max-w-md rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-sm" data-testid="payments-scholarship-lines">
    {line("Course fee (tuition before scholarships)", money(l.courseFeeCents ?? l.totalPayableCents + sch))}
    {applied.map((s) => line(`Scholarship: ${s.typeLabel}${s.name ? ` (${s.name})` : ""}`, minus(s.amountCents), false, s.id))}
    {line("Total payable", money(l.totalPayableCents), true)}
  </div>;
}

/** An active plan's money: payable, paid, balance, overdue, credit; with scholarships, their lines above. */
export function PlanMoney({ plan }: { plan: StaffPlan }) {
  const l = plan.lines;
  return <div className="space-y-2"><ScholarshipLines plan={plan} /><div className="grid gap-2 sm:grid-cols-5" data-testid="payments-lines">
    <Stat label="Tuition payable" value={money(l.totalPayableCents)} hint={l.gstCents > 0 ? `incl. GST ${money(l.gstCents)}` : "GST-free"} />
    <Stat label="Paid (Qualification)" value={money(l.paidCents)} hint={l.chargesCents > 0 ? `Other charges ${money(l.chargesCents)}` : undefined} />
    <Stat label="Balance" value={money(l.balanceCents)} />
    <Stat label="Overdue" value={money(l.overdueCents)} tone={l.overdueCents > 0 ? "bad" : undefined} />
    <Stat label="Credit" value={money(l.creditCents)} hint={l.reservedCents > 0 ? `${money(l.reservedCents)} reserved for a refund` : undefined} />
  </div></div>;
}
