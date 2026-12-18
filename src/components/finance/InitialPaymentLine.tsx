// INITIAL-PAYMENT-CHOICE (owner 2026-12-15): the application's initial payment (application_initial_payments) and the Issue CoE / VoE gate it sets.
// APPLICATION-STATUS-DECLUTTER (owner 2026-12-15, "too much clutter"): no line under the status any more; a small icon beside the status badge
// (green tick = paid in full, amber half = part paid, grey clock = pending), shown from Offer accepted onwards only.
// STATUS-COLUMN-LAYOUT (owner 2026-12-18): its tooltip says what the icon means and the amounts: "Initial payment part paid: $1,000 of $1,500".
// rule-policy: technical initial-payment-choice 2026-12-15 owner (INITIAL-PAYMENT-CHOICE): status wording only; amounts and the minimum come from the database.
import type { InitialPaymentLine as Line } from "@/lib/initialFees";
import { statusInfo, useApplicationStatuses } from "@/lib/applicationStatuses";

/** $1,000 or $1,000.50 (cents only when there are some). */
const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-AU", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** "Initial payment part paid: $1,000 of $1,500": what the icon means, then the amounts. */
const initialPaymentTitle = (line: Line, word: string) => `Initial payment ${word}: ${dollars(line.paidCents)} of ${dollars(line.billedCents)}`;

const LOOK: Record<string, { icon: string; tone: string; word: string }> = {
  paid: { icon: "ri-checkbox-circle-fill", tone: "text-emerald-600", word: "paid in full" },
  partial: { icon: "ri-contrast-fill", tone: "text-amber-500", word: "part paid" },
  due: { icon: "ri-time-line", tone: "text-foreground-400", word: "pending" },
};

/** The icon beside the status badge, from Offer accepted onwards (nothing before, nothing without initial fees). */
export default function InitialPaymentDot({ line, status }: { line: Line | undefined; status: string }) {
  const workflow = useApplicationStatuses();
  // rule-policy: technical application-status-declutter 2026-12-15 owner (APPLICATION-STATUS-DECLUTTER): shown from Offer accepted onwards; status keys only, no configurable value.
  const fromOffer = workflow.ready && statusInfo(workflow, status).sort >= statusInfo(workflow, "offer_accepted").sort;
  const look = line ? LOOK[line.state] : undefined;
  if (!line || !look || !fromOffer) return null;
  const title = initialPaymentTitle(line, look.word);
  return <span role="img" aria-label={title} title={title} data-testid="initial-payment-dot" data-state={line.state}
    className={`inline-flex h-5 w-5 shrink-0 cursor-help items-center justify-center text-[15px] leading-none ${look.tone}`}>
    <i className={look.icon} aria-hidden="true" /></span>;
}
