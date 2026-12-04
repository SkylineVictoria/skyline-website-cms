// DEFERRAL-RETURN-ALERTS (owner, 2026-12-04): a deferral / suspension past its expected return, or a student asking to come back early,
// reaches the Admin (Students list chip and badge, student record); the Admin extends, resumes (Return wizard) or rejects the early return.
// rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts and requests around a pause's end; no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";

// rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
export interface ReturnRequest { id: string; enrolmentId: string; kind: "return" | "extend"; returnOn: string; note: string | null; status: "pending" | "resumed" | "extended" | "rejected" | "withdrawn"; requestedVia: "staff" | "student"; requestedAt: string; decidedAt: string | null; decisionNote: string | null }
export interface DeferralAlert { enrolmentId: string; studentId: string; student: string | null; status: string; kind: "deferral" | "suspension"; start: string; expectedReturn: string | null; over: boolean; request: ReturnRequest | null }
export interface WeekExceptionRow { week: string; reason: string; at: string; by: string | null }

const call = async <T,>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
};
export const listDeferralAlerts = () => call<DeferralAlert[]>("deferral_alerts").then((x) => x ?? []);
// rule-policy: technical deferral-return-alerts 2026-12-04 owner (DEFERRAL-RETURN-ALERTS): alerts, early-return requests and CoE week exceptions shown to staff; no configurable value.
export const extendDeferral = (enrolmentId: string, until: string, note: string) => call<{ expectedReturn: string }>("deferral_extend", { p_enrolment: enrolmentId, p_until: until, p_note: note || null });
export const rejectReturnRequest = (id: string, note: string) => call<ReturnRequest>("return_request_reject", { p_request: id, p_note: note });
export const weekExceptionCounts = () => call<Record<string, number>>("coe_week_exceptions_counts").then((x) => x ?? {});
export const weekExceptions = (studentId: string) => call<WeekExceptionRow[]>("coe_week_exceptions_list", { p_student: studentId }).then((x) => x ?? []);
/** The alert's one-line label (badge / banner). */
// rule-policy: technical deferral-im-back 2026-12-04 owner (DEFERRAL-IM-BACK): the student says they are back (a return request at the next unit start); no configurable value.
export const alertLabel = (a: DeferralAlert) => a.request ? (a.request.kind === "extend" ? "Asks for more time" : a.request.note?.startsWith("I'm back.") ? "Says they're back" : "Wants to return early") : `${a.kind === "suspension" ? "Suspension" : "Deferral"} period over`;
