// SCHOLARSHIP-SCHEDULE-FIX (owner 2026-12-21): "Schedule as applied" of a scholarship the CEO approved as a plan change (a variation of type
// Scholarship, or a plan activated below the signed offer) showed $0.00 everywhere: that path records the scholarship without its schedule.
// The schedule is the plan version before the change against the version it made, instalment by instalment (matched by id, else by order).
import type { Scholarship, ScholarshipPreview, ScholarshipRow } from "@/lib/scholarships";
import type { StaffPlan, StaffVersion } from "@/lib/studentPayments";

/** A stored schedule that has rows (an older plan-made scholarship stores none). */
export function usableSchedule(p: ScholarshipPreview | null | undefined): ScholarshipPreview | null {
  return p && Array.isArray(p.rows) && p.rows.length ? p : null;
}

type Snap = NonNullable<StaffVersion["snapshot"]>["instalments"][number];
const tuition = (v: StaffVersion | undefined) => (v?.snapshot?.instalments ?? []).filter((i) => i.kind === "tuition")
  .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

/** The versions before and after the change that made the scholarship: its variation's base / applied versions, else the first pair of
 *  versions whose totals are the scholarship's before and after totals. */
function versionsOf(s: Scholarship, plan: StaffPlan): [StaffVersion, StaffVersion] | null {
  const byNo = (n: number | null | undefined) => plan.versions.find((v) => v.version === n);
  const variation = [...plan.variations].reverse().find((v) => v.status === "applied" && v.totalBeforeCents === s.totalBeforeCents && v.totalAfterCents === s.totalAfterCents);
  if (variation) { const a = byNo(variation.baseVersion); const b = byNo(variation.appliedVersion); if (a?.snapshot && b?.snapshot) return [a, b]; }
  const sorted = [...plan.versions].filter((v) => v.snapshot).sort((a, b) => a.version - b.version);
  for (let n = 1; n < sorted.length; n++) {
    if (sorted[n - 1].snapshot!.totalCents === s.totalBeforeCents && sorted[n].snapshot!.totalCents === s.totalAfterCents) return [sorted[n - 1], sorted[n]];
  }
  return null;
}

/** The schedule a plan change applied, from the plan's own versions; null when the plan does not hold them. */
export function scheduleFromPlan(s: Scholarship, plan: StaffPlan | null | undefined): ScholarshipPreview | null {
  if (!plan) return null;
  const pair = versionsOf(s, plan); if (!pair) return null;
  const before = tuition(pair[0]); const after = tuition(pair[1]);
  if (!after.length) return null;
  const live = new Map(plan.instalments.map((i) => [i.id, i]));
  const beforeOf = (i: Snap, n: number) => before.find((b) => b.id === i.id) ?? before[n];
  const rows: ScholarshipRow[] = after.map((i, n) => {
    const was = beforeOf(i, n)?.amountCents ?? i.amountCents; const cut = Math.max(0, was - i.amountCents); const now = live.get(i.id);
    return { id: i.id, seq: n + 1, dueDate: i.dueDate, amountCents: was, reductionCents: cut, newAmountCents: i.amountCents, invoiced: Boolean(now?.invoiceNumber),
      invoiceNumber: now?.invoiceNumber ?? null, paid: false, paidCents: 0, action: cut > 0 ? "reduce" : "none" };
  });
  return { errors: [], rows, amountCents: s.amountCents, unpaidCents: rows.reduce((n, r) => n + r.amountCents, 0), courseFeeCents: s.totalBeforeCents,
    scholarshipsBeforeCents: 0, totalBeforeCents: s.totalBeforeCents, totalAfterCents: s.totalAfterCents, basis: s.basis, percent: s.percent, fromPlan: true };
}
