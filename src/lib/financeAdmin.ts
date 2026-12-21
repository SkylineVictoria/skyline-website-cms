// PAYMENT-CHARTS (owner 2026-12-09, the client's charts 01-05F): the Finance RPCs. Every rule (roles, approvals, totals, dates) is enforced in the
// database; these are thin, typed calls. Roles: Admin, RTO Manager, CEO, Accountant (CEO / Accountant are permissions of an Admin login);
// none of them act in Switch view.
import { supabase } from "@/pages/admin/lib/supabase";

export type FinanceRoleKey = "admin" | "rto_manager" | "ceo" | "accountant";
export interface FinanceRoles { admin: boolean; rtoManager: boolean; ceo: boolean; accountant: boolean; switchView?: boolean; noSelfApproval?: boolean }

export type FinanceRpc = "payment_library_admin" | "student_payment_plan_admin" | "finance_credit_note_admin" | "finance_fee_admin" | "finance_hold_admin"
  | "finance_assessment_admin" | "finance_refund_admin" | "finance_debt_admin" | "finance_report_admin" | "finance_role_admin";

/** One action of a Finance RPC (p_action / p_data). The database's message is shown as it is. */
export async function financeRpc<T>(fn: FinanceRpc, action: string, data: Record<string, unknown> = {}): Promise<T> {
  const r = await supabase.rpc(fn, { p_action: action, p_data: data });
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

/** The signed-in staff member's finance roles (all false in Switch view). */
export async function myFinanceRoles(): Promise<FinanceRoles> {
  const r = await supabase.rpc("finance_my_roles");
  if (r.error) throw new Error(r.error.message);
  return r.data as FinanceRoles;
}

export interface ApprovalRow {
  id: string; subjectType: string; subjectId: string; action: string; step: number; role: string; roleLabel?: string; status: string; summary: string | null;
  link: string | null; requestedByName: string | null; requestedAt: string; decidedByName?: string | null; decidedRole?: string | null; decidedAt?: string | null;
  comments?: string | null; [key: string]: unknown;
}
export interface ApprovalQueue { roles: FinanceRoles; pending: ApprovalRow[]; recent: ApprovalRow[]; [key: string]: unknown }

/** Approvals waiting for (or recently decided by) the signed-in staff member's roles. */
export async function approvalQueue(filter: Record<string, unknown> = {}): Promise<ApprovalQueue> {
  const r = await supabase.rpc("finance_approval_queue", { p_data: filter });
  if (r.error) throw new Error(r.error.message);
  return r.data as ApprovalQueue;
}

/** Approve, reject or return (reject / return need a comment). The role acted as is recorded with the name. */
export async function decideApproval(id: string, decision: "approve" | "reject" | "return", comments?: string, role?: FinanceRoleKey): Promise<unknown> {
  const r = await supabase.rpc("finance_approval_decide", { p_approval: id, p_decision: decision, p_comments: comments?.trim() || null, p_role: role ?? null });
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

export const centsToDollars = (cents: number | null | undefined) =>
  (cents ?? 0) < 0 ? `-$${(Math.abs(cents ?? 0) / 100).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : `$${((cents ?? 0) / 100).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// APPROVAL-DEEP-LINK (owner 2026-12-21): one approval, opened from its own address (Overview, an email, a pasted link).
export interface ApprovalDetail {
  id: string; subjectType: string; subjectId: string; action: string; round: number; step: number; role: string; roleLabel: string; status: string;
  summary: string | null; link: string | null; deepLink: string; studentId: string | null; studentName: string | null;
  requestedBy: string | null; requestedAt: string; mine: boolean; canDecide: boolean; selfBlocked: boolean;
  decidedBy: string | null; decidedRole: string | null; decidedAt: string | null; comments: string | null;
  current: { id: string; roleLabel: string; step: number; round: number } | null;
  change: { beforeCents: number | null; afterCents: number | null; type: string | null; reason: string | null; evidence: string | null } | null;
  steps: { id: string; round: number; step: number; role: string; roleLabel: string; status: string; decidedBy: string | null; decidedRole: string | null; decidedAt: string | null; comments: string | null }[];
}

/** One approval (finance staff; the database checks who may see and decide it). */
export async function approvalDetail(id: string): Promise<ApprovalDetail> {
  const r = await supabase.rpc("finance_approval_get", { p_id: id });
  if (r.error) throw new Error(r.error.message);
  return r.data as ApprovalDetail;
}
