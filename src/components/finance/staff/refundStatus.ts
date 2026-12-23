// REFUND-RULES-2 (owner 2026-12-16): the staff refund status per Qualification / application (finance_refund_status) and its greyed-out line.
// rule-policy: technical refund-rules-2 2026-12-16 owner (REFUND-RULES-2): screen states of finance_refund_status; no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";

export interface RefundException { id: string; status: "pending" | "approved" | "rejected" | "returned" | "cancelled"; reason: string; raisedBy: string | null; raisedAt: string;
  decidedBy: string | null; decidedAt: string | null; comments: string | null }
/** One Qualification (or an application with no Qualification) as finance_refund_status gives it. */
// rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
export interface RefundScope { enrolmentId: string | null; applicationId: string | null; label: string; stage: "before_induction" | "after_induction" | "before_course_start"; blocked: boolean; rule: string;
  paidCents: number; keptCents: number; suggestedCents: number; inductedOn: string | null; exception: RefundException | null }

export const NO_REFUND = "Student has started: no refund";
export const EXCEPTION_STATE: Record<string, { label: string; tone: "warn" | "success" | "secondary" | "muted" }> = {
  pending: { label: "Exception waiting for CEO", tone: "warn" }, approved: { label: "Exception approved by the CEO", tone: "success" },
  rejected: { label: "Exception rejected", tone: "secondary" }, returned: { label: "Exception returned by the CEO", tone: "secondary" } };

/** The staff's refund status of a student, per Qualification / application. */
export async function refundStatus(studentId: string): Promise<RefundScope[]> {
  const r = await supabase.rpc("finance_refund_status", { p_student: studentId });
  if (r.error) throw new Error(r.error.message);
  return (r.data ?? []) as RefundScope[];
}

/** Why the refund action is greyed out, or null when it may be used. */
export function refundBlockedWhy(scope: RefundScope | null | undefined): string | null {
  if (!scope?.blocked) return null;
  const s = scope.exception?.status ? EXCEPTION_STATE[scope.exception.status] : null;
  return s ? `${NO_REFUND} · ${s.label}` : `${NO_REFUND}. A refund needs a CEO-approved exception.`;
}


/** PAYMENTS-DECLUTTER (owner 2026-12-18): the refund actions as "More" menu items (same rules as RefundAction). */
export function refundMenuItems({ scope, canRefund, canRaise, onRefund, onException }: {
  scope: RefundScope | null | undefined; canRefund: boolean; canRaise: boolean; onRefund: () => void; onException: () => void;
}): { label: string; icon: string; disabled?: boolean; onClick: () => void }[] {
  const why = refundBlockedWhy(scope);
  const exceptionOpen = scope?.exception && ["pending", "approved"].includes(scope.exception.status);
  const items: { label: string; icon: string; disabled?: boolean; onClick: () => void }[] = [];
  if (canRefund) items.push({ label: why ? `Refund request (${NO_REFUND})` : "Refund request", icon: "ri-refund-2-line", disabled: Boolean(why), onClick: onRefund });
  if (scope?.stage === "after_induction" && !exceptionOpen && canRaise) items.push({ label: "Refund exception", icon: "ri-shield-star-line", onClick: onException });
  return items;
}
