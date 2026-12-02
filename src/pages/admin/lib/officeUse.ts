// ASM-OFFICE-USE (owner, 2026-12-01): after a trainer's final result (Competent, or Not Yet Competent on the last attempt) an Admin or
// RTO Manager completes office use: reviews / edits the attempt and marking dates, initials, signature and the office-use date. Until then
// the unit is not finished (AVETMISS outcome, prerequisites, completion and certificates wait). The database checks every rule.
import { supabase } from "@/pages/admin/lib/supabase";

export interface OfficeUseRow {
  // rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own.
  id: string; status: "awaiting" | "done" | "superseded"; outcome: "C" | "NYC"; code: string; createdAt: string;
  student: { id: string; name: string; email: string | null } | null;
  unit: { id: string; code: string; name: string; courseId: string } | null;
  assessment: { id: string; title: string } | null;
  intake: string | null; trainer: string | null; signedAt: string | null;
  doneAt: string | null; doneName: string | null; initials: string | null; officeDate: string | null; note: string | null;
}
export interface OfficeUseChange { field: "attempt_on" | "marked_on"; old: string | null; new: string | null; kind: "office_use" | "correction"; reason: string | null; by: string | null; at: string }
export interface OfficeUseAttempt {
  id: string; attemptNo: number; state: string; outcome: string | null; submittedAt: string | null;
  attemptOn: string | null; attemptOnSet: boolean; markedOn: string | null; markedBy: string | null; changes: OfficeUseChange[];
}
export interface OfficeUseDetail extends OfficeUseRow { attempts: OfficeUseAttempt[] }
export interface OfficeUseFilters { status?: string; q?: string; courseId?: string; unitId?: string; intakeId?: string; trainer?: string; from?: string; to?: string }

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}
export const officeUseQueue = (filters: OfficeUseFilters) => rpc<{ awaiting: number; rows: OfficeUseRow[] }>("asm_office_use_queue", { p_filters: filters });
export const officeUseGet = (id: string) => rpc<OfficeUseDetail>("asm_office_use_get", { p_id: id });
// rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own.
export const officeUseForEnrolment = (enrolmentId: string) => rpc<Record<string, OfficeUseRow>>("asm_office_use_for_enrolment", { p_enrolment: enrolmentId });
// ASM-OFFICE-IN-PERSON (owner 2026-12-02): the in-person confirmation is required; office use changes no dates (corrections: attemptDatesCorrect)
export const officeUseConfirm = (data: { officeUseId: string; initials: string; signature: string; officeDate: string; note?: string; inPersonConfirmed: true }) =>
  rpc<{ ok: boolean; avetmiss: string; datesChanged: number }>("asm_office_use_confirm", { p_data: data });
export const attemptDatesCorrect = (data: { attemptId: string; attemptOn: string; markedOn: string; reason: string }) =>
  rpc<{ ok: boolean; changes: number }>("asm_attempt_dates_correct", { p_data: data });

// rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): the waiting wording for a final result before office use; no value of its own.
export const awaitingLabel = (r: Pick<OfficeUseRow, "outcome">) => `${r.outcome === "C" ? "Competent" : "Not Yet Competent"} – awaiting office use`;
export const doneLabel = (r: Pick<OfficeUseRow, "initials" | "doneName" | "officeDate">) =>
  `Office use: ${r.initials ?? ""}, ${r.doneName ?? ""}, ${r.officeDate ? new Date(`${r.officeDate}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : ""}`;
