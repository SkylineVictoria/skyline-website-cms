// PAYMENT-CHARTS (owner 2026-12-09, chart 03): the plan's live totals (library plan, agreed Letter of Offer tuition, revised total and the
// difference) with the database's checks: activation needs a difference of 0 and no blocking check. The initial fees (enrolment and
// material) are separate non-tuition fees and are never taken off the tuition.
import type { ReactNode } from "react";
import type { LooTuition, PlanChecks, StaffPlan } from "@/lib/studentPayments";
import { minus } from "@/lib/scholarships";
import { money } from "./format";

const Stat = ({ label, value, hint, tone, extra, testId }: { label: string; value: string; hint?: string; tone?: "ok" | "bad" | "warn"; extra?: ReactNode; testId?: string }) =>
  <div className={`rounded-lg border p-3 ${tone === "warn" ? "border-amber-300 bg-amber-50" : "border-background-200 bg-background-50"}`} data-testid={testId}>
    <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{label}</p>
    <p className={`mt-0.5 text-lg font-bold ${tone === "bad" ? "text-red-700" : tone === "warn" ? "text-amber-800" : tone === "ok" ? "text-primary-800" : "text-foreground-950"}`}>{value}</p>
    {hint ? <p className={`text-xs ${tone === "warn" ? "text-amber-900" : "text-foreground-500"}`}>{hint}</p> : null}
    {extra}
  </div>;

/** "−$1,000.00" for a reduction, "+$500.00" above the offer, "$0.00" when equal. */
const signed = (cents: number) => cents > 0 ? `−${money(cents)}` : cents < 0 ? `+${money(-cents)}` : money(0);

/** PLAN-CEO-CHANGES (owner 2026-12-18): Signed offer tuition | Scholarship | Revised total. The scholarship is the signed offer's tuition minus
 *  the revised total; above the offer it shows as "Above offer" in amber. A change waiting for the CEO keeps the current figures and adds its line. */
export function PlanSummaryCards({ offerCents, offerHint, revisedCents, instalments, pendingRevisedCents }: {
  offerCents: number | null; offerHint?: string | null; revisedCents: number; instalments: number; pendingRevisedCents?: number | null;
}) {
  const sch = offerCents != null ? offerCents - revisedCents : null;
  const above = sch != null && sch < 0;
  const pendingSch = offerCents != null && pendingRevisedCents != null ? offerCents - pendingRevisedCents : null;
  const pending = pendingSch != null
    ? <p className="mt-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-900" data-testid="payments-pending-scholarship">Pending: {signed(pendingSch)} awaiting CEO approval</p> : null;
  return <div className="grid gap-2 sm:grid-cols-3" data-testid="payments-summary-cards">
    <Stat label="Signed offer tuition" value={offerCents != null ? money(offerCents) : "—"} hint={offerHint ?? undefined} />
    {sch == null ? <Stat label="Scholarship" value="—" hint="No signed offer tuition yet" extra={pending} testId="payments-scholarship-card" />
      : above ? <Stat label="Above offer" value={signed(sch)} tone="warn" hint="Revised total is higher than the signed offer" extra={pending} testId="payments-scholarship-card" />
      : <Stat label="Scholarship" value={signed(sch)} tone={sch === 0 ? "ok" : undefined} hint={sch === 0 ? "Matches the signed offer" : "Reduced from the signed offer"} extra={pending} testId="payments-scholarship-card" />}
    <Stat label="Revised total" value={money(revisedCents)} hint={`${instalments} instalment${instalments === 1 ? "" : "s"}`} />
  </div>;
}

/** Template total, LOO tuition, revised total and difference, then the checks (errors block activation, warnings do not). */
export function PlanChecksPanel({ checks, loo }: { checks: PlanChecks | null; loo: LooTuition | null }) {
  if (!checks) return null;
  const ea = checks.endApproval;
  const waitingCeo = Boolean(ea && (ea.status === "pending" || ea.status === "waiting") && ea.roles?.includes("ceo"));
  return <div className="space-y-2" data-testid="payments-checks">
    <PlanSummaryCards offerCents={checks.looTuitionCents} offerHint={checks.looSource ?? loo?.source} revisedCents={checks.revisedTotalCents} instalments={checks.instalments}
      pendingRevisedCents={waitingCeo && ea?.tuitionDiffers ? ea.planCents ?? null : null} />
    {waitingCeo ? <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm font-semibold text-amber-900" data-testid="payments-change-awaiting-ceo">Change awaiting CEO approval</p> : null}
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

/** PAYMENTS-ROWS (owner 2026-12-21): a live plan's money in one muted line under the summary cards (the cards already show the offer,
 *  the scholarship and the revised total, so they are not repeated). */
export function PlanMoneyLine({ plan }: { plan: StaffPlan }) {
  const l = plan.lines;
  const parts = [`Paid ${money(l.paidCents)}`, `Balance ${money(l.balanceCents)}`,
    `Credit ${money(l.creditCents)}${l.reservedCents > 0 ? ` (${money(l.reservedCents)} reserved for a refund)` : ""}`,
    l.chargesCents > 0 ? `Other charges ${money(l.chargesCents)}` : null, l.gstCents > 0 ? `incl. GST ${money(l.gstCents)}` : "GST-free"].filter(Boolean);
  return <p className="text-xs text-foreground-500" data-testid="payments-lines">{parts.join(" · ")}
    {l.overdueCents > 0 ? <span className="font-semibold text-red-700"> · Overdue {money(l.overdueCents)}</span> : null}</p>;
}
