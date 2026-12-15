// INITIAL-FEES (owner 2026-12-11) + INITIAL-PAYMENT-CHOICE (owner 2026-12-15): an application's initial fees (enrolment + material),
// invoiced unpaid when the offer is signed and emailed once with the permanent pay link (/pay/<token>). On the link the student picks
// any amount from the minimum (Business Rule finance.initial_fee_min_first_part) up to the full initial fees; the rest stays due by the
// course start with the usual reminders. Staff see one line ("Initial payment: Pending / Partial ($X of $Y) / Paid"); Admin / RTO Manager
// may record a payment received or email the link again. Issue CoE / VoE opens once at least the minimum is received.
// The database enforces every rule (initial_fees_get / initial_fees_admin); its messages are shown as they are.
import { supabase } from "@/pages/admin/lib/supabase";
import { announceDataChanged } from "@/lib/liveData";

export type InitialFeesState = "none" | "paid" | "due" | "partial";
export interface InitialFees {
  applicationId: string;
  state: InitialFeesState;
  billedCents: number; paidCents: number; balanceCents: number; creditedCents: number;
  /** Due now: what is still needed to reach the minimum; later: the rest, due by restDueDate (the course start). */
  dueNowCents: number; laterCents: number; dueDate: string | null; restDueDate: string | null;
  /** The pay link accepts from minPayCents (the minimum, or the balance when less) up to maxPayCents (the balance). */
  minPayCents: number; maxPayCents: number; minFirstPartCents: number; neededCents: number;
  payLink: string | null;
  gate: { ok: boolean; state: InitialFeesState; detail: string };
  invoices: { id: string; number: string | null; date: string | null; dueDate: string | null; courseCode: string | null; enrolmentId: string | null;
    totalCents: number; paidCents: number; creditedCents: number; balanceCents: number; void: boolean;
    items: { description: string; feeType: string | null; totalCents: number; gstCents: number }[] }[];
  payments: { id: string; receiptNumber: string | null; amountCents: number; method: string | null; source: string; status: string; paidAt: string | null;
    reference: string | null; receiptUrl: string | null; refundedCents: number; recordedBy: string | null }[];
  refunds: { id: string; number: string; status: string; requestedCents: number; approvedCents: number | null }[];
  /** Staff only: issued, emailed, paid / received, reminders, linked, cancelled, refund. */
  log: { kind: string; summary: string; by: string | null; at: string }[] | null;
  canManage: boolean;
}

export async function initialFees(applicationId: string): Promise<InitialFees> {
  const { data, error } = await supabase.rpc("initial_fees_get", { p_application: applicationId });
  if (error) throw new Error(error.message);
  return data as InitialFees;
}

export type InitialFeesAction =
  | { action: "record_received"; amountCents: number; method: string; reference: string; receivedOn: string; note?: string }
  | { action: "resend" };

export async function initialFeesAction(applicationId: string, input: InitialFeesAction): Promise<InitialFees> {
  const { action, ...data } = input;
  const { data: out, error } = await supabase.rpc("initial_fees_admin", { p_application: applicationId, p_action: action, p_data: data });
  if (error) throw new Error(error.message);
  announceDataChanged();
  return out as InitialFees;
}

/** One line per application for the lists and drawers (application_initial_payments). */
export interface InitialPaymentLine { applicationId: string; state: InitialFeesState; paidCents: number; billedCents: number; neededCents: number; gateOk: boolean; label: string }
export async function initialPaymentLines(applicationIds: string[]): Promise<Record<string, InitialPaymentLine>> {
  if (!applicationIds.length) return {};
  const { data, error } = await supabase.rpc("application_initial_payments", { p_applications: applicationIds });
  if (error) throw new Error(error.message);
  const out: Record<string, InitialPaymentLine> = {};
  for (const r of (data ?? []) as { application_id: string; state: InitialFeesState; paid_cents: number; billed_cents: number; needed_cents: number; gate_ok: boolean; label: string }[]) {
    out[r.application_id] = { applicationId: r.application_id, state: r.state, paidCents: Number(r.paid_cents), billedCents: Number(r.billed_cents),
      neededCents: Number(r.needed_cents), gateOk: !!r.gate_ok, label: r.label };
  }
  return out;
}

/** The Issue CoE / VoE step waits for the minimum initial payment (null: no initial fees on the application). */
export function initialPaymentGate(line: InitialPaymentLine | undefined): { ok: boolean; reason: string } | null {
  if (!line) return null;
  return { ok: line.gateOk, reason: line.gateOk ? "" : `waits for at least ${dollars(line.neededCents)} of the initial payment` };
}

const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** "Pending" / "Partial ($X of $Y)" / "Paid", for "Initial payment: …". */
export function initialPaymentWord(state: InitialFeesState, paidCents: number, billedCents: number): string {
  if (state === "paid") return "Paid";
  if (state === "partial") return `Partial (${dollars(paidCents)} of ${dollars(billedCents)})`;
  if (state === "due" && paidCents > 0) return `Pending (${dollars(paidCents)} of ${dollars(billedCents)} received)`;
  return state === "none" ? "None" : "Pending";
}
export const INITIAL_PAYMENT_TONE: Record<InitialFeesState, string> = {
  none: "bg-background-200 text-foreground-700",
  paid: "bg-emerald-100 text-emerald-800",
  partial: "bg-sky-100 text-sky-900",
  due: "bg-amber-100 text-amber-900",
};
export const INITIAL_FEES_METHODS: { value: string; label: string }[] = [
  { value: "bank_transfer", label: "Bank transfer" }, { value: "eftpos", label: "EFTPOS" }, { value: "cash", label: "Cash" },
  { value: "card_reception", label: "Card at reception" }, { value: "other", label: "Other" },
];
/** "$1,250.00" text → cents (null when it is not an amount). */
export const dollarsToCents = (text: string): number | null => {
  const clean = text.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
};
