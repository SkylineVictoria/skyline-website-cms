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
/** UNIT-COMPLETION-EXCEPTIONS (owner 2026-12-02): what the unit needs before it can finish, and the exception that will be recorded. */
export type ExceptionKind = "finished_while_deferred" | "finished_while_suspended" | "finished_with_missing_dates";
export interface OfficeUseActivity {
  // rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): the office-use unit activity screen; no value of its own.
  enrolmentId: string | null; enrolmentStatus: string | null; rowExists: boolean; missing: ("unit_row" | "start_date" | "location")[];
  needsStart: boolean; needsLocation: boolean; axcelerateLinked: boolean; paused: "deferred" | "suspended" | null; kinds: ExceptionKind[];
  firstAttemptDate: string | null; finalMarkingDate: string | null; suggestedLocationId: string | null; locations: { id: string; name: string }[];
}
export interface UnitException { kinds: ExceptionKind[]; missing: string[]; startDate: string | null; endDate: string | null; location: string | null; axcelerateWaiting: boolean; by: string | null; at: string; note: string | null }
export interface OfficeUseDetail extends OfficeUseRow { attempts: OfficeUseAttempt[]; activity?: OfficeUseActivity | null }
// rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): badge wording for a unit finished as an exception; no value of its own.
export const exceptionBadges = (x: Pick<UnitException, "kinds" | "axcelerateWaiting"> | null | undefined): string[] => !x ? [] : [
  ...(x.kinds.includes("finished_while_deferred") ? ["Finished · was deferred"] : []),
  ...(x.kinds.includes("finished_while_suspended") ? ["Finished · was suspended"] : []),
  ...(x.kinds.includes("finished_with_missing_dates") ? [x.axcelerateWaiting ? "Waiting for the aXcelerate unit row" : "Finished · dates added at office use"] : []),
];
export interface OfficeUseFilters { status?: string; q?: string; courseId?: string; unitId?: string; intakeId?: string; trainer?: string; from?: string; to?: string }

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}
export const officeUseQueue = (filters: OfficeUseFilters) => rpc<{ awaiting: number; rows: OfficeUseRow[] }>("asm_office_use_queue", { p_filters: filters });
export const officeUseGet = (id: string) => rpc<OfficeUseDetail>("asm_office_use_get", { p_id: id });
// rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own.
export const officeUseForEnrolment = (enrolmentId: string) => rpc<Record<string, OfficeUseRow & { exception?: UnitException | null }>>("asm_office_use_for_enrolment", { p_enrolment: enrolmentId });
// ASM-OFFICE-IN-PERSON (owner 2026-12-02): the in-person confirmation is required
// ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): office use edits attempt / marking dates again, each changed attempt with its reason
// UNIT-COMPLETION-EXCEPTIONS (owner 2026-12-02): activity = the unit start date / location when the unit has none
export interface OfficeDateEdit { attemptId: string; attemptOn: string; markedOn: string; reason: string }
export const officeUseConfirm = (data: { officeUseId: string; initials: string; signature: string; officeDate: string; note?: string; inPersonConfirmed: true;
  dates?: OfficeDateEdit[]; activity?: { startDate?: string; locationId?: string } }) =>
  rpc<{ ok: boolean; avetmiss: string; datesChanged: number }>("asm_office_use_confirm", { p_data: data });
export const attemptDatesCorrect = (data: { attemptId: string; attemptOn: string; markedOn: string; reason: string }) =>
  rpc<{ ok: boolean; changes: number }>("asm_attempt_dates_correct", { p_data: data });

// rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): the waiting wording for a final result before office use; no value of its own.
export const awaitingLabel = (r: Pick<OfficeUseRow, "outcome">) => `${r.outcome === "C" ? "Competent" : "Not Yet Competent"} – awaiting office use`;
export const doneLabel = (r: Pick<OfficeUseRow, "initials" | "doneName" | "officeDate">) =>
  `Office use: ${r.initials ?? ""}, ${r.doneName ?? ""}, ${r.officeDate ? new Date(`${r.officeDate}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : ""}`;

/** UNIT-COMPLETION-EXCEPTIONS: every student's every unit with its AVETMISS status and the problems that would fail NAT validation. */
export interface AvetmissUnitRow {
  studentId: string; name: string; number: string | null; courseCode: string | null; unitId: string; unitCode: string | null; unitName: string | null; hasRow: boolean;
  outcome: string | null; outcomeLabel: string | null; status: string | null; assignedStart: string | null; assignedEnd: string | null; start: string | null; end: string | null;
  location: string | null; funding: string | null; officeUse: string | null; kinds: ExceptionKind[] | null; problems: string[];
}
export interface AvetmissUnitsReport { total: number; counts: Record<string, number>; withProblems: number; exceptions: number; rows: AvetmissUnitRow[] }
export const avetmissUnitsReport = (filters: { courseId?: string; outcome?: string; search?: string; problemsOnly?: boolean; exceptionsOnly?: boolean; limit?: number }) =>
  rpc<AvetmissUnitsReport>("avetmiss_units_report", { p_filters: filters });

/** AVETMISS-REPORTS (owner 2026-12-06): the NAT files of a collection period, their problems (with the student to open) and row counts. */
export type AvetmissNatRow = Record<string, unknown>;
export interface AvetmissReportProblem { nat: string; key: string; problem: string; studentId: string | null; studentName: string | null }
export interface AvetmissReport { from: string; to: string; release: string; builtAt: string; counts: Record<string, number>; problems: AvetmissReportProblem[]; files: Record<string, AvetmissNatRow[]>;
  /** AVETMISS-NAT-TEXT: the fields the fixed-width files need beyond the NAT rows (client names, USI, address; completion dates). */
  extra?: { clients: Record<string, AvetmissNatRow>; completed: Record<string, string> };
  /** AVETMISS-81-READINESS: reported clients with no NCVER privacy notice acknowledged (application or portal), and the periods recorded as submitted. */
  privacyMissing?: { client_id: string; studentId: string; name: string | null }[];
  submissions?: { id: string; from: string; to: string; note: string | null; at: string }[] }
export const avetmissReport = (from: string, to: string) => rpc<AvetmissReport>("avetmiss_report", { p_from: from, p_to: to });
/** AVETMISS-81-READINESS: records a period as submitted to NCVER, so its completions are not sent again and its unit start dates stay fixed. */
export const avetmissReportSubmit = (from: string, to: string, note: string) =>
  rpc<string>("avetmiss_report_submit", { p_from: from, p_to: to, p_note: note });
