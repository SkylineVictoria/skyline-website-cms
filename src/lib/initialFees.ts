// INITIAL-FEES (owner 2026-12-11): an application's initial fees (enrolment + material), invoiced unpaid when the offer is accepted and
// paid through the permanent pay link (/pay/<token>) or recorded by staff. Admin / RTO Manager may split them (first part at least
// finance.initial_fee_min_first_part, in effect once received), record a payment, email them again or override the Issue CoE / VoE gate
// (only when nothing has been received). The database enforces every rule (initial_fees_get / initial_fees_admin); its messages are shown as they are.
import { supabase } from "@/pages/admin/lib/supabase";
import { announceDataChanged } from "@/lib/liveData";

export type InitialFeesState = "none" | "paid" | "due" | "split_waiting" | "split";
export interface InitialFees {
  applicationId: string;
  state: InitialFeesState;
  billedCents: number; paidCents: number; balanceCents: number; creditedCents: number;
  /** What is due now: the first part while a split waits for it, else the balance (0 once split and the first part is in). */
  dueNowCents: number; dueDate: string | null;
  /** The pay link accepts from minPayCents (the first part, or the balance) up to maxPayCents (the balance). */
  minPayCents: number; maxPayCents: number; minFirstPartCents: number;
  split: { id: string; firstPartCents: number; remainderCents: number; remainderDueDate: string; reason: string; setBy: string | null; setAt: string;
    effectiveAt: string | null; waitingCents: number } | null;
  payLink: string | null;
  gate: { ok: boolean; state: InitialFeesState; detail: string; override: { by: string | null; at: string; reason: string } | null };
  invoices: { id: string; number: string | null; date: string | null; dueDate: string | null; courseCode: string | null; enrolmentId: string | null;
    totalCents: number; paidCents: number; creditedCents: number; balanceCents: number; void: boolean;
    items: { description: string; feeType: string | null; totalCents: number; gstCents: number }[] }[];
  payments: { id: string; receiptNumber: string | null; amountCents: number; method: string | null; source: string; status: string; paidAt: string | null;
    reference: string | null; receiptUrl: string | null; refundedCents: number; recordedBy: string | null }[];
  refunds: { id: string; number: string; status: string; requestedCents: number; approvedCents: number | null }[];
  /** Staff only: issued, emailed, split, paid / received, reminders, override, linked, cancelled, refund. */
  log: { kind: string; summary: string; by: string | null; at: string }[] | null;
  canManage: boolean;
}

export async function initialFees(applicationId: string): Promise<InitialFees> {
  const { data, error } = await supabase.rpc("initial_fees_get", { p_application: applicationId });
  if (error) throw new Error(error.message);
  return data as InitialFees;
}

export type InitialFeesAction =
  | { action: "split_set"; firstPartCents: number; remainderDueDate: string; reason: string }
  | { action: "split_cancel"; reason: string }
  | { action: "record_received"; amountCents: number; method: string; reference: string; receivedOn: string; note?: string }
  | { action: "resend" }
  | { action: "override"; reason: string };

export async function initialFeesAction(applicationId: string, input: InitialFeesAction): Promise<InitialFees> {
  const { action, ...data } = input;
  const { data: out, error } = await supabase.rpc("initial_fees_admin", { p_application: applicationId, p_action: action, p_data: data });
  if (error) throw new Error(error.message);
  announceDataChanged();
  return out as InitialFees;
}

export const INITIAL_FEES_STATE: Record<InitialFeesState, { label: string; cls: string }> = {
  none: { label: "No initial fees", cls: "bg-background-200 text-foreground-700" },
  paid: { label: "Paid", cls: "bg-emerald-100 text-emerald-800" },
  due: { label: "To pay", cls: "bg-amber-100 text-amber-900" },
  split_waiting: { label: "Split: waiting for the first payment", cls: "bg-amber-100 text-amber-900" },
  split: { label: "Split: first part received", cls: "bg-sky-100 text-sky-900" },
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
