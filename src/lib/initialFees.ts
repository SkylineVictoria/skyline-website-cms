// INITIAL-FEES (owner 2026-12-11) + OFFER-SIGN-PAY (client 2026-12-16): an application's initial fees (enrolment + material), invoiced
// unpaid when the offer is signed. The same signing link then shows step 2 "Pay your initial fees" for the amount due now (worked out by
// the database, never chosen by the student); one "Offer letter signed – payment pending" email if nothing is paid. Only an Admin may split
// (first part from the minimum, reason logged, no email): the link then asks for the first part, then the rest. Staff see one line
// ("Offer signed · payment pending" / "Initial payment part-paid · $X pending" / "Initial payment done"); Admin / RTO Manager may record a
// payment received or email the link again. Issue CoE / VoE opens once at least the minimum is received.
// The database enforces every rule (initial_fees_get / initial_fees_admin); its messages are shown as they are.
import { supabase } from "@/pages/admin/lib/supabase";
import { announceDataChanged } from "@/lib/liveData";
import { paymentsAction } from "@/lib/signingApi";

export type InitialFeesState = "none" | "paid" | "due" | "partial";
export interface InitialFees {
  applicationId: string;
  state: InitialFeesState;
  billedCents: number; paidCents: number; balanceCents: number; creditedCents: number;
  /** Due now: the balance, or what is left of an Admin's split first part; pending after it: the rest, due by restDueDate (the course start). */
  dueNowCents: number; pendingAfterCents: number; laterCents: number; dueDate: string | null; restDueDate: string | null;
  /** The pay link takes exactly dueNowCents (minPayCents = maxPayCents = dueNowCents). */
  minPayCents: number; maxPayCents: number; minFirstPartCents: number; neededCents: number;
  /** An Admin's split (first part, reason, who, when), or null. */
  split: { firstPartCents: number; reason: string; by: string | null; at: string; remainderDueDate: string | null } | null;
  /** Admin only: may set or remove the split (before any payment). */
  canSplit?: boolean;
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
  | { action: "resend" }
  | { action: "split_set"; firstPartCents: number; reason: string }
  | { action: "split_cancel"; reason: string };

export async function initialFeesAction(applicationId: string, input: InitialFeesAction): Promise<InitialFees> {
  const { action, ...data } = input;
  const { data: out, error } = await supabase.rpc("initial_fees_admin", { p_application: applicationId, p_action: action, p_data: data });
  if (error) throw new Error(error.message);
  announceDataChanged();
  // a split changes the amount due: Stripe sessions opened for the old amount are expired at once (best effort; the pay step does it too)
  if (action === "split_set" || action === "split_cancel") void paymentsAction({ action: "initial_expire", applicationId }).catch(() => undefined);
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
/** "Offer signed · payment pending" / "Part-paid · $X pending" / "Done", for "Initial payment: …". */
export function initialPaymentWord(state: InitialFeesState, paidCents: number, billedCents: number): string {
  if (state === "paid") return "Done";
  if (state === "partial") return `Part-paid · ${dollars(Math.max(billedCents - paidCents, 0))} pending`;
  return state === "none" ? "None" : "Offer signed · payment pending";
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
