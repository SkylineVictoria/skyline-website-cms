// PAYMENT-PLAN-ROWS (owner 2026-12-09): "Calculate by: Amount per instalment | Number of instalments" above a plan's rows (library plan form
// and student plan editors). Amount: n x the amount and the balance row last ($8,000 at $1,300 = 6 x $1,300 + $200). Number: equal amounts
// rounded by the Business Rule finance.plan_round_to and the remainder last ($8,000 over 6 = 5 x $1,333 + $1,335). After a row is edited by
// hand the plan is "Custom"; Recalculate (after a confirmation) goes back to the calculated rows.
import { useState } from "react";
import { Badge, Button, ConfirmDialog, TextInput } from "@/pages/admin/components/ui";

export type CalcBasis = "amount" | "count";

export default function PlanCalcBar({ basis, custom, amount, onAmount, count, onCount, onCalculate, calculatedCount, summary, roundTo, busy, error, readOnly }: {
  basis: CalcBasis; custom: boolean; amount: string; onAmount: (v: string) => void; count: string; onCount: (v: string) => void;
  /** Lays the rows out again by this basis. */
  onCalculate: (basis: CalcBasis) => void;
  calculatedCount: number | null; summary: string; roundTo?: string | null; busy?: boolean; error?: string; readOnly?: boolean;
}) {
  const [confirm, setConfirm] = useState<CalcBasis | null>(null);
  const pick = (b: CalcBasis) => { if (custom) setConfirm(b); else onCalculate(b); };
  const option = (b: CalcBasis, label: string) => <button type="button" role="radio" aria-checked={basis === b} disabled={readOnly || busy} onClick={() => pick(b)}
    className={`px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed ${basis === b ? "bg-primary-600 text-white" : "bg-white text-foreground-700 hover:bg-background-100"}`}
    data-testid={`plan-calc-${b}`}>{label}</button>;
  const rounding = roundTo === "cents" ? "Rounded to the cent (Business Rules › Finance)" : "Rounded to whole dollars (Business Rules › Finance)";

  return <div className="space-y-2 rounded-md border border-background-200 bg-background-50 p-3" data-testid="plan-calc">
    <div className="flex flex-wrap items-center gap-3">
      <span className="text-sm font-medium text-foreground-800">Calculate by</span>
      <div role="radiogroup" aria-label="Calculate by" className="inline-flex overflow-hidden rounded-md border border-background-300 divide-x divide-background-300">
        {option("amount", "Amount per instalment")}{option("count", "Number of instalments")}
      </div>
      {custom ? <><Badge tone="accent">Custom</Badge>
        {!readOnly ? <Button size="sm" variant="outline" icon="ri-refresh-line" disabled={busy} onClick={() => setConfirm(basis)} data-testid="plan-recalculate">Recalculate</Button> : null}</> : null}
    </div>
    <div className="flex flex-wrap items-center gap-3 text-sm">
      {basis === "amount" ? <label className="flex items-center gap-2">Amount per instalment
        <span className="relative"><span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-foreground-500">$</span>
          <TextInput inputMode="decimal" className="!w-36 pl-6" value={amount} placeholder="0.00" disabled={readOnly} onChange={(e) => onAmount(e.target.value)} data-testid="plan-calc-amount-input" /></span></label>
        : <label className="flex items-center gap-2">Number of instalments
          <TextInput type="number" min={1} max={260} className="!w-24" value={count} disabled={readOnly} onChange={(e) => onCount(e.target.value)} data-testid="plan-calc-count-input" /></label>}
      <span className="text-foreground-700" data-testid="plan-calc-result">
        {busy ? "Calculating…" : summary ? <>{basis === "amount" && calculatedCount != null ? <>{calculatedCount} instalment{calculatedCount === 1 ? "" : "s"} (calculated): </> : null}{summary}</> : null}
      </span>
    </div>
    {basis === "count" ? <p className="text-xs text-foreground-500">{rounding}; the remainder goes in the balance row, last.</p> : null}
    {custom ? <p className="text-xs text-foreground-600">Rows edited by hand. Recalculate lays them out again by the {basis === "amount" ? "amount per instalment" : "number of instalments"} (your changes to the rows are lost).</p> : null}
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    <ConfirmDialog open={confirm !== null} title="Recalculate the instalments?" confirmLabel="Recalculate"
      message={`The rows are laid out again by the ${confirm === "count" ? "number of instalments" : "amount per instalment"}. The changes you made to the rows by hand are lost.`}
      onCancel={() => setConfirm(null)} onConfirm={() => { const b = confirm; setConfirm(null); if (b) onCalculate(b); }} />
  </div>;
}
