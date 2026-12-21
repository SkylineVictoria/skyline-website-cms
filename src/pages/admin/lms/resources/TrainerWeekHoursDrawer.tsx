// TRAINER-WEEK-HOURS (owner 2026-12-20: "assign max hrs per week ... billable and nonbillanle hrs"; "Admin put those not trainer";
// "Must equal max"): an Admin / RTO Manager sets a trainer's Max hours a week and splits it into Billable + Non-billable.
// rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): Max = Billable + Non-billable, checked again by the database; no configurable value.
import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { setTrainerWeekLimits, type TrainerWeekRow } from "@/pages/admin/lib/trainerWeekHours";

const inp = "mt-1 w-full rounded-md border border-background-300 px-2 py-1.5 text-sm tabular-nums";
const toNum = (v: string) => (v.trim() === "" ? NaN : Number(v));

export default function TrainerWeekHoursDrawer({ id, name, row, onClose, onSaved }: {
  id: string; name: string; row: TrainerWeekRow | undefined; onClose: () => void; onSaved: (message: string) => void;
}) {
  const [max, setMax] = useState(row?.max != null ? String(row.max) : "");
  const [billable, setBillable] = useState(row?.billable != null ? String(row.billable) : "");
  const [nonBillable, setNonBillable] = useState(row?.nonBillable != null ? String(row.nonBillable) : "");
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const m = toNum(max), b = toNum(billable), n = toNum(nonBillable);
  const filled = [m, b, n].every((x) => Number.isFinite(x));
  // rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): billable + non-billable must equal max; no configurable value.
  const addsUp = filled && Math.abs(b + n - m) < 0.001;
  const problem = !filled ? "Enter all three numbers." : m <= 0 || m > 80 ? "Max hours a week must be more than 0 and at most 80."
    // rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
    : b < 0 || n < 0 ? "Hours cannot be below 0." : !addsUp ? `Billable + non-billable is ${Math.round((b + n) * 100) / 100} h: it must equal the max (${m} h).` : "";
  const run = async (clear: boolean) => {
    setBusy(true); setError("");
    try {
      await (clear ? setTrainerWeekLimits(id, null, null, null) : setTrainerWeekLimits(id, m, b, n));
      // rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
      onSaved(clear ? `${name}: no weekly limit now.` : `${name}: ${m} h a week (${b} billable, ${n} non-billable).`);
    } catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    setBusy(false);
  };
  // rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
  return <Drawer title={`Hours a week · ${name}`} onClose={onClose} testId="trainer-week-hours-drawer"
    actions={<div className="flex gap-2">
      {/* // rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value. */}
      {row?.max != null ? <button type="button" className="rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold" disabled={busy} onClick={() => void run(true)}>No limit</button> : null}
      <button type="button" className="rounded-md bg-primary-700 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50" disabled={busy || !!problem}
        title={problem || undefined} onClick={() => void run(false)} data-testid="twh-save">{busy ? "Saving…" : "Save"}</button></div>}>
    <div className="space-y-3 text-sm">
      <p className="text-foreground-600">The trainer cannot be booked for more than the max in any week (billable and non-billable classes together).
        Each week the first hours up to the billable hours are billable and the rest non-billable, in class order (a class that crosses the line is split).</p>
      {/* // rule-policy: technical trainer-week-hours 2026-12-20 owner (TRAINER-WEEK-HOURS): part of the rule recorded in fixedRules.ts; no configurable value. */}
      <label className="block text-xs font-semibold text-foreground-700">Max hours a week
        <input type="number" min={0} max={80} step={0.5} className={inp} value={max} onChange={(e) => setMax(e.target.value)} data-testid="twh-max" /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-xs font-semibold text-foreground-700">Billable
          <input type="number" min={0} max={80} step={0.5} className={inp} value={billable} onChange={(e) => setBillable(e.target.value)} data-testid="twh-billable" /></label>
        <label className="block text-xs font-semibold text-foreground-700">Non-billable
          <input type="number" min={0} max={80} step={0.5} className={inp} value={nonBillable} onChange={(e) => setNonBillable(e.target.value)} data-testid="twh-non-billable" /></label>
      </div>
      {problem ? <p className="text-xs text-amber-800" data-testid="twh-problem">{problem}</p> : <p className="text-xs text-emerald-800">Adds up: {b} + {n} = {m} h.</p>}
      {row ? <p className="text-xs text-foreground-500">Booked this week: {row.booked} h ({row.bookedBillable} billable, {row.bookedNonBillable} non-billable).</p> : null}
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
    </div>
  </Drawer>;
}
