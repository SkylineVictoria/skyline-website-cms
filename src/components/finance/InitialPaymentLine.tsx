// INITIAL-PAYMENT-CHOICE (owner 2026-12-15): the line under an application's status after the offer is accepted:
// "Initial payment pending" / "Initial payment received · Partial" / "· Full" (application_initial_payments), and the Issue CoE / VoE gate it sets.
// rule-policy: technical initial-payment-choice 2026-12-15 owner (INITIAL-PAYMENT-CHOICE): status wording only; amounts and the minimum come from the database.
import type { InitialPaymentLine as Line } from "@/lib/initialFees";

const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function InitialPaymentLine({ line, className = "mt-1" }: { line: Line | undefined; className?: string }) {
  if (!line) return null;
  const tone = line.state === "paid" ? "text-emerald-800" : line.state === "partial" ? "text-sky-800" : "text-amber-800";
  const icon = line.state === "due" ? "ri-time-line" : "ri-checkbox-circle-line";
  return <p className={`${className} flex items-center gap-1 text-xs font-medium ${tone}`} data-testid="initial-payment-line" data-state={line.state}
    title={`${dollars(line.paidCents)} of ${dollars(line.billedCents)} received`}>
    <i className={icon} aria-hidden="true" />{line.label}</p>;
}
