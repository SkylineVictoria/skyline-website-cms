import { supabase } from "@/pages/admin/lib/supabase";
import { announceDataChanged } from "@/lib/liveData";

/**
 * Browser-side calls for the HRMS (time & attendance, pay schedules, leave, public holidays, Payroll). Every call is a
 * SECURITY DEFINER function in public (the hr schema is not exposed); the server decides who may see or change what.
 */

function fail(error: { message?: string } | null, fallback: string): never {
  throw new Error(error?.message || fallback);
}
async function rpc<T>(name: string, args: Record<string, unknown> | undefined, fallback: string): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) fail(error, fallback);
  return data as T;
}

/* ------------------------------------------------------------------ settings */
export interface HrSettings {
  timezone: string; state: string; ordinaryHoursWeek: number; openShiftFlagHours: number; usualWorkDays: number[]; breaksPaid: boolean; updatedAt: string; serverNow: string;
}
export const getHrSettings = () => rpc<HrSettings>("hr_settings", undefined, "The HR settings could not be loaded.");
export const saveHrSettings = (settings: Partial<HrSettings>) => rpc<HrSettings>("hr_admin_settings_save", { p_settings: settings }, "The HR settings could not be saved.");

/* ------------------------------------------------------------------ public holidays */
export type HolidaySourceKind = "seed" | "api" | "manual" | "import";
export type HolidaySyncSource = "data.gov.au" | "nager";
export interface Holiday {
  id: string; date: string; name: string; isOptional: boolean; type: "public" | "optional"; state: string; status: "review" | "confirmed"; note: string;
  source: HolidaySourceKind; syncSource: HolidaySyncSource | null; syncedAt: string | null; updatedAt: string;
}
export const listHolidays = (from?: string, to?: string) => rpc<Holiday[]>("hr_public_holidays", { p_from: from ?? null, p_to: to ?? null }, "The public holidays could not be loaded.");
/** Several holidays in one go (20261113150000): each a single date or a range (one row per day), public or optional; all or nothing. */
export interface NewHolidayInput { name: string; startDate: string; endDate?: string; isOptional: boolean; note?: string; status?: "review" | "confirmed" }
export const addHolidays = (rows: NewHolidayInput[]) => rpc<{ inserted: number; updated: number; holidays: Holiday[] }>("hr_admin_holidays_add", { p_rows: rows }, "The holidays could not be added.");

/* ------------------------------------------------------------------ public holiday sync (holiday-sync Edge Function + weekly cron) */
export interface HolidaySyncRun {
  id: number; trigger: "cron" | "manual"; status: "running" | "ok" | "failed"; startedAt: string; finishedAt: string | null; years: number[];
  sources: Record<string, HolidaySyncSource>; inserted: number; updated: number; demoted: number; keptManual: number; unchanged: number; error: string; errors: Record<string, string>;
  detail: { skipped?: string[] } & Record<string, unknown>;
}
export interface HolidaySyncStatus { lastRun: HolidaySyncRun | null; lastOk: HolidaySyncRun | null; runs: HolidaySyncRun[]; cronActive: boolean; cronSchedule: string | null; dispatchReady: boolean; serverNow: string }
export const holidaySyncStatus = () => rpc<HolidaySyncStatus>("hr_admin_holiday_sync_status", undefined, "The sync status could not be loaded.");
/** "Sync now": the function fetches this year and next from data.gov.au / Nager.Date and records a run; the database applies the lists. */
export async function syncHolidaysNow(): Promise<HolidaySyncRun> {
  const { data, error } = await supabase.functions.invoke("holiday-sync", { body: { action: "sync", trigger: "manual" } });
  if (error) {
    let message = error.message;
    const context = (error as { context?: unknown }).context;
    if (context instanceof Response) { try { const parsed = (await context.clone().json()) as { error?: string }; if (parsed?.error) message = parsed.error; } catch { /* keep the generic message */ } }
    throw new Error(message || "The holidays could not be synced.");
  }
  return (data as { run: HolidaySyncRun }).run;
}
/** The warning the holidays page shows, or null when the last sync is fine and recent. */
export function holidaySyncWarning(s: HolidaySyncStatus | null): string | null {
  if (!s) return null;
  const run = s.lastRun;
  if (!run) return "The holidays have never been synced. Press Sync now, or wait for the weekly job.";
  if (run.status === "failed") return `The last sync (${run.trigger === "cron" ? "weekly job" : "Sync now"}) failed: ${run.error || "the holiday sources could not be read"}. Existing holidays were left as they were.`;
  const errors = Object.entries(run.errors ?? {});
  if (errors.length) return `The last sync could not read ${errors.map(([y, e]) => `${y} (${e})`).join("; ")}. The other year was updated.`;
  const age = (Date.parse(s.serverNow) - Date.parse(run.startedAt)) / 86400000;
  if (age > 10) return `The last successful sync was ${Math.floor(age)} days ago; the weekly job may not be running.`;
  if (!s.cronActive) return "The weekly sync job is paused; holidays update only when someone presses Sync now.";
  if (!s.dispatchReady) return "The weekly sync job cannot run until its Vault secrets are set (see docs/SUPABASE.md); press Sync now meanwhile.";
  return null;
}

/* ------------------------------------------------------------------ optional holidays (employees pick up to a yearly allowance; approved like leave) */
export type OptionalStatus = "pending" | "approved" | "rejected" | "cancelled";
export interface OptionalRule { year: number; allowance: number; isPaid: boolean; isSet?: boolean; updatedAt: string | null; optionalHolidays?: number; picked?: number }
export interface OptionalRequest {
  id: string; profileId: string; personName: string; holidayId: string; date: string; name: string; year: number; holidayStatus: "review" | "confirmed"; isPaid: boolean; hours: number;
  status: OptionalStatus; note: string; isAdminEntry: boolean; createdAt: string; decidedAt: string | null; decisionNote: string; cancelledAt: string | null;
}
export interface MyOptionalHolidays { profileId: string; year: number; allowance: number; isPaid: boolean; used: number; remaining: number; today: string; holidays: (Holiday & { request: OptionalRequest | null })[]; requests: OptionalRequest[] }
export const myOptionalHolidays = (year?: number) => rpc<MyOptionalHolidays>("hr_optional_holidays_my", { p_year: year ?? null }, "Your optional holidays could not be loaded.");
export const pickOptionalHoliday = (holidayId: string, note?: string) => rpc<OptionalRequest>("hr_optional_holiday_pick", { p_holiday: holidayId, p_note: note ?? null }, "The optional holiday could not be picked.");
export const cancelOptionalHoliday = (id: string, note?: string) => rpc<OptionalRequest>("hr_optional_holiday_cancel", { p_id: id, p_note: note ?? null }, "The request could not be cancelled.");
export const decideOptionalHoliday = (id: string, decision: "approved" | "rejected", note?: string) =>
  rpc<OptionalRequest>("hr_optional_holiday_decide", { p_id: id, p_decision: decision, p_note: note ?? null }, "The decision could not be saved.");
export const listOptionalHolidayRequests = (filter: { status?: OptionalStatus | null; profileId?: string | null; year?: number | null } = {}) =>
  rpc<{ scope: "company" | "team"; requests: OptionalRequest[] }>("hr_optional_holiday_list", { p_status: filter.status ?? null, p_profile: filter.profileId ?? null, p_year: filter.year ?? null }, "The optional holiday requests could not be loaded.");
export const adminAddOptionalHoliday = (profileId: string, holidayId: string, note?: string) =>
  rpc<OptionalRequest>("hr_admin_optional_holiday_add", { p_profile: profileId, p_holiday: holidayId, p_note: note ?? null }, "The optional holiday could not be entered.");
export const listOptionalRules = () => rpc<OptionalRule[]>("hr_admin_optional_rules", undefined, "The optional holiday settings could not be loaded.");
export const saveOptionalRule = (year: number, rule: { allowance: number; isPaid: boolean }) => rpc<OptionalRule>("hr_admin_optional_rule_save", { p_year: year, p_rule: rule }, "The optional holiday setting could not be saved.");
export const saveHoliday = (id: string | null, holiday: Partial<Pick<Holiday, "date" | "name" | "isOptional" | "state" | "status" | "note">>) =>
  rpc<Holiday>("hr_admin_holiday_save", { p_id: id, p_holiday: holiday }, "The holiday could not be saved.");
export const deleteHoliday = (id: string) => rpc<Holiday>("hr_admin_holiday_delete", { p_id: id }, "The holiday could not be deleted.");
/** Many holidays at once (20261110220000): all or nothing; the same date + name + state updates the existing row. */
export const importHolidays = (rows: Array<{ date: string; name: string; isOptional: boolean; state?: string; note?: string }>, status: "review" | "confirmed") =>
  rpc<{ inserted: number; updated: number }>("hr_admin_holidays_import", { p_rows: rows, p_status: status }, "The holidays could not be imported.");

/* ------------------------------------------------------------------ time & attendance */
export type PunchKind = "punch_in" | "break_start" | "break_end" | "punch_out";
export type ShiftFlag = "missing_punch_out" | "unclosed_break" | "weekend" | "public_holiday";
export interface Shift { workDate: string; startedAt: string; endedAt: string | null; breakMinutes: number; workedMinutes: number; isOpen: boolean; flags: ShiftFlag[]; eventIds: string[] }
export interface TimeStatus {
  profileId: string; state: PunchKind | "none"; since: string | null; nextKinds: PunchKind[];
  openShift: { startedAt: string; breakMinutes: number; workedMinutes: number; flags: ShiftFlag[] } | null;
  today: string; todayShifts: Shift[]; serverNow: string; timezone: string;
}
export interface TimeEvent {
  id: string; kind: PunchKind | "void"; at: string; source: "web" | "mobile" | "correction"; supersedes: string | null; reason: string;
  recordedAt: string; recordedBy: string; supersededBy: string | null; workDate: string;
}
export interface EmployeePunches { profileId: string; from: string; to: string; timezone: string; name: string; state: { state: string; since: string | null; last_id: string | null }; events: TimeEvent[]; shifts: Shift[] }

export const getTimeStatus = () => rpc<TimeStatus>("hr_time_status", undefined, "Your punch status could not be loaded.");
export const punch = (kind: PunchKind, source: "web" | "mobile" = "web") => rpc<TimeStatus>("hr_time_punch", { p_kind: kind, p_source: source }, "The punch could not be recorded.");
export const myShifts = (from: string, to: string) => rpc<{ from: string; to: string; timezone: string; shifts: Shift[] }>("hr_time_my_shifts", { p_from: from, p_to: to }, "Your shifts could not be loaded.");
export const employeePunches = (profileId: string, from: string, to: string) =>
  rpc<EmployeePunches>("hr_admin_employee_punches", { p_profile: profileId, p_from: from, p_to: to }, "The punches could not be loaded.");
export const correctTime = (profileId: string, supersedes: string | null, kind: PunchKind | "void", at: string | null, reason: string) =>
  rpc<EmployeePunches & { correctionId: string }>("hr_admin_time_correct", { p_profile: profileId, p_supersedes: supersedes, p_kind: kind, p_at: at, p_reason: reason }, "The correction could not be saved.");

/* ------------------------------------------------------------------ pay schedules and periods */
export type PeriodStatus = "open" | "locked" | "exported";
export interface PayPeriod { id: string; scheduleId: string; startDate: string; endDate: string; payDate: string; status: PeriodStatus; lockedAt: string | null; exportedAt: string | null; /** Why a locked period cannot be unlocked (Admins only). */ unlockBlocked?: string | null; scheduleName: string; frequency: "fortnightly" | "monthly" }
export interface PaySchedule { id: string; name: string; frequency: "fortnightly" | "monthly"; anchorDate: string; payDateOffsetDays: number; isActive: boolean; updatedAt: string; employeeCount?: number; periods?: PayPeriod[] }
export interface EmployeePay {
  profileId: string; payScheduleId: string | null; payScheduleName: string | null; payBasis: "salary" | "hourly" | null; rate: number | null; ordinaryHoursWeek: number | null;
  usualWorkDays: number[] | null; award: string; xeroEmployeeId: string; xeroEmployeeName?: string | null; updatedAt: string | null; effectiveOrdinaryHoursWeek: number; effectiveUsualWorkDays: number[]; dailyHours: number; schedules?: PaySchedule[]; /** XERO-PAY-SYNC: where this person stands in Xero. */ xero?: XeroStaff;
}

/* ------------------------------------------------------------------ locations (HRMS > Locations) */
export interface HrLocation { id: string; name: string; address: string; isActive: boolean; updatedAt: string; employeeCount?: number }
export const listLocations = () => rpc<HrLocation[]>("hr_admin_locations", undefined, "The locations could not be loaded.");
export const saveLocation = (id: string | null, location: { name?: string; address?: string; isActive?: boolean }) =>
  rpc<HrLocation>("hr_admin_location_save", { p_id: id, p_location: location }, "The location could not be saved.");

export const listSchedules = () => rpc<PaySchedule[]>("hr_admin_schedules", undefined, "The pay schedules could not be loaded.");
export const saveSchedule = (id: string | null, schedule: { name?: string; frequency?: string; anchorDate?: string; payDateOffsetDays?: number; isActive?: boolean }) =>
  rpc<PaySchedule>("hr_admin_schedule_save", { p_id: id, p_schedule: schedule }, "The pay schedule could not be saved.");
export const setPeriodStatus = (periodId: string, status: "open" | "locked") => rpc<PayPeriod>("hr_admin_period_set_status", { p_period: periodId, p_status: status }, "The period could not be updated.");

/* ------------------------------------------------------------------ leave */
export type LeaveStatus = "pending" | "approved" | "rejected" | "cancelled";
export interface LeavePolicy {
  id: string; effectiveFrom: string; effectiveTo: string | null; hoursPerYear: number | null; daysPerYear: number | null; daysPerOccasion: number | null;
  paidDaysPerOccasion: number | null; accrualFraction: number | null; qualifyingYears: number | null; note: string; createdAt?: string;
}
export interface LeaveType {
  id: string; code: string; name: string; description: string; isPaid: boolean; /** Paid, but unpaid for casual staff (HR-CASUAL-LEAVE-2; false while the rule is off). */ casualUnpaid?: boolean; requiresBalance: boolean; accrualMethod: "progressive" | "long_service" | "entitlement" | "per_occasion" | "none";
  sortOrder: number; isActive: boolean; policy: LeavePolicy | null; policies?: LeavePolicy[];
}
export interface LeaveBalance {
  leaveTypeId: string; code: string; name: string; isPaid: boolean; casualUnpaid?: boolean; requiresBalance: boolean; accrualMethod: LeaveType["accrualMethod"];
  balanceHours: number; availableHours: number | null; pendingHours: number; serviceYears: number | null; qualifyingYears: number | null;
}
export interface LeaveRequest {
  id: string; profileId: string; personName: string; leaveTypeId: string; leaveTypeCode: string; leaveTypeName: string; isPaid: boolean; /** Unpaid because they are casual on those days. */ casualUnpaid?: boolean; startDate: string; endDate: string;
  unit: "hours" | "days"; quantity: number; hours: number; note: string; status: LeaveStatus; isAdminEntry: boolean; createdAt: string; decidedAt: string | null; decisionNote: string;
  cancelledAt: string | null; days: string[]; evidencePath?: string | null;
}
export interface LeaveRequestInput { leaveTypeId: string; startDate: string; endDate: string; unit: "hours" | "days"; quantity?: number | null; note?: string; decisionNote?: string }
/** Days somebody is casual, first and last included; null = from the start, or until now and on. */
export interface CasualSpan { from: string | null; to: string | null }
export interface MyLeave { profileId: string; casualSpans?: CasualSpan[]; /** Casual today, with the rule that they earn no paid annual or personal leave on. */ casual?: boolean; dailyHours: number; types: LeaveType[]; balances: LeaveBalance[]; requests: LeaveRequest[]; canApprove: boolean }
export interface LedgerEntry { id: number; leaveTypeId: string; leaveTypeName: string; entryKind: "opening" | "accrual" | "taken" | "adjustment"; hours: number; effectiveDate: string; periodId: string | null; requestId: string | null; reason: string; createdAt: string }
export interface LeaveBalances { profileId: string; casual?: boolean; casualSpans?: CasualSpan[]; dailyHours: number; balances: LeaveBalance[]; ledger: LedgerEntry[]; requests: LeaveRequest[] }

export const myLeave = () => rpc<MyLeave>("hr_leave_my", undefined, "Your leave could not be loaded.");
export const requestLeave = (input: LeaveRequestInput) => rpc<LeaveRequest>("hr_leave_request", { p_request: input }, "The leave request could not be sent.");
// LEAVE-CLASS-MOVES (owner 2026-12-06): a trainer's leave request carries a new time for each of their classes on the leave days.
export const requestLeaveWithClasses = (input: LeaveRequestInput, moves: { sessionId: string; date: string; start: string; roomId: string | null; trainerId: string | null }[]) =>
  rpc<LeaveRequest & { classesMoved: number }>("hr_leave_request_classes", { p_request: input, p_moves: moves }, "The leave request could not be sent.");
export const cancelLeave = (id: string, note?: string) => rpc<LeaveRequest>("hr_leave_cancel", { p_id: id, p_note: note ?? null }, "The leave request could not be cancelled.");
// rule-policy: technical leave-class-moves 2026-12-06 owner (LEAVE-CLASS-MOVES): leave carries a new time per class; approving applies them; no configurable value.
export const decideLeave = (id: string, decision: "approved" | "rejected", note?: string, moves?: { sessionId: string; date: string; start: string; roomId: string | null; trainerId: string | null }[]) =>
  rpc<LeaveRequest>("hr_leave_decide", { p_id: id, p_decision: decision, p_note: note ?? null, p_moves: moves ?? null }, "The decision could not be saved.");
export const listLeave = (filter: { status?: LeaveStatus | null; profileId?: string | null; from?: string | null; to?: string | null } = {}) =>
  rpc<{ scope: "company" | "team"; requests: LeaveRequest[] }>("hr_leave_list", { p_status: filter.status ?? null, p_profile: filter.profileId ?? null, p_from: filter.from ?? null, p_to: filter.to ?? null }, "The leave requests could not be loaded.");
export const adminAddLeave = (profileId: string, input: LeaveRequestInput) => rpc<LeaveRequest>("hr_admin_leave_add", { p_profile: profileId, p_request: input }, "The leave could not be entered.");
export const leaveBalances = (profileId: string) => rpc<LeaveBalances>("hr_leave_balances", { p_profile: profileId }, "The leave balances could not be loaded.");
export const adjustLeave = (profileId: string, leaveTypeId: string, hours: number, reason: string, kind: "opening" | "adjustment" = "adjustment") =>
  rpc<LeaveBalances>("hr_admin_leave_adjust", { p_profile: profileId, p_type: leaveTypeId, p_hours: hours, p_reason: reason, p_kind: kind }, "The balance could not be adjusted.");
export const listLeaveTypes = () => rpc<LeaveType[]>("hr_admin_leave_types", undefined, "The leave types could not be loaded.");
export const saveLeaveType = (id: string | null, type: Partial<Pick<LeaveType, "code" | "name" | "description" | "isPaid" | "requiresBalance" | "accrualMethod" | "sortOrder" | "isActive">>) =>
  rpc<LeaveType>("hr_admin_leave_type_save", { p_id: id, p_type: type }, "The leave type could not be saved.");
export const saveLeavePolicy = (leaveTypeId: string, policy: Partial<Omit<LeavePolicy, "id" | "effectiveTo" | "createdAt">>) =>
  rpc<LeaveType>("hr_admin_leave_policy_save", { p_type: leaveTypeId, p_policy: policy }, "The policy could not be saved.");

// LEAVE-AU (owner 2026-12-06): calendar, report, evidence; every CMS user and the person's manager manage leave (never their own).
export interface LeaveCalendar {
  from: string; to: string; staff: { profileId: string; name: string; jobTitle: string | null }[];
  // rule-policy: technical leave-au 2026-12-06 owner (LEAVE-AU): Australian leave module (NES types, leave managers, calendar, reports); no configurable value.
  leave: { requestId: string; profileId: string; typeCode: string; typeName: string; isPaid: boolean; casualUnpaid?: boolean; status: "approved" | "pending"; start: string; end: string; hours: number; note: string; days: { date: string; hours: number }[] }[];
  holidays: { date: string; name: string }[];
}
export interface LeaveReport {
  from: string; to: string; types: { id: string; code: string; name: string; isPaid: boolean; requiresBalance: boolean }[];
  rows: { profileId: string; name: string; jobTitle: string | null; employmentType: string | null; casualSpans?: CasualSpan[]; hourlyRate: number | null; balances: Record<string, number>; pending: Record<string, number>; taken: Record<string, number> }[];
}
export const leaveCalendar = (from: string, to: string) => rpc<LeaveCalendar>("hr_leave_calendar", { p_from: from, p_to: to }, "The leave calendar could not be loaded.");
export const leaveReport = (from: string, to: string) => rpc<LeaveReport>("hr_leave_report", { p_from: from, p_to: to }, "The leave report could not be loaded.");
export const setLeaveEvidence = (id: string, path: string | null) => rpc<LeaveRequest>("hr_leave_evidence_set", { p_id: id, p_path: path }, "The evidence could not be saved.");
/** Uploads a medical certificate or other evidence under the leave request and links it. */
export async function uploadLeaveEvidence(requestId: string, file: File): Promise<LeaveRequest> {
  const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-120) || "evidence";
  const path = `${requestId}/${Date.now()}-${safe}`;
  const up = await supabase.storage.from("leave-evidence").upload(path, file, { contentType: file.type || undefined, upsert: false });
  if (up.error) throw new Error("The evidence file could not be uploaded (PDF or image, up to 10 MB).");
  return setLeaveEvidence(requestId, path);
}
export async function leaveEvidenceUrl(path: string): Promise<string> {
  const r = await supabase.storage.from("leave-evidence").createSignedUrl(path, 300);
  if (r.error || !r.data) throw new Error("The evidence could not be opened.");
  return r.data.signedUrl;
}

/* ------------------------------------------------------------------ timesheets and approvals */
export interface LeaveDay { day: string; hours: number; leaveTypeId: string; code: string; name: string; isPaid: boolean; requestId: string }
export interface HolidayDay { day: string; name: string; hours: number; isOptional: boolean; isPaid: boolean; requestId: string | null }
export interface PeriodSummary {
  periodId: string; profileId: string; workedHours: number; breakMinutes: number; openShifts: number; flags: ShiftFlag[]; paidLeaveHours: number; unpaidLeaveHours: number; holidayHours: number; unpaidHolidayHours: number;
  ordinaryHours: number; countedHours: number; overtimeHours: number; payBasis: "salary" | "hourly" | null; rate: number | null; estimatedGross: number | null; xeroEmployeeId: string;
  hasPaySetup: boolean; shifts: Shift[]; leave: LeaveDay[]; holidays: HolidayDay[];
  approval: { status: "approved" | "rejected"; decidedAt: string; note: string; decidedByName: string | null } | null; approvable: boolean;
}
// HOURS-BULK-APPROVAL (owner 2026-12-25): ready or not is worked out by the database (hr.timesheet_state) and checked again when somebody approves.
export interface DayProblem { date: string; problem: "punch_out" | "still_in" | "break" | "short" | "absent"; expected: number; worked: number; away: number; missing: number }
export interface TimesheetRow extends PeriodSummary {
  name: string; email: string; staffNumber: string | null; jobTitle: string; employmentType: "full_time" | "part_time" | "contract" | "casual" | null; managerName: string | null; canDecide: boolean;
  state: "ready" | "look" | "approved"; running: boolean; expectedHours: number; reachedHours: number; missingHours: number; problems: ("punch_out" | "still_in" | "break" | "hours" | "rate" | "changed")[]; problemDays: DayProblem[];
}
export interface BulkResult { approved: { profileId: string; name: string; hours: number }[]; already: { profileId: string; name: string }[]; failed: { profileId: string; name: string; reason: string }[] }
/** One day put right: missing times, paid leave for the hours missing that day, or why the hours stay short. A total cannot be given. */
export interface HoursFix { date: string; kind: "punch" | "leave" | "unpaid" | "other"; reason: string; times?: { kind: PunchKind; at: string }[]; leaveTypeId?: string }
interface FixFigures { worked: number; leave: number; counted: number }
export interface FixResult { preview: boolean; people: { profileId: string; name: string; ok: boolean; error: string | null; changes: string[]; before: FixFigures | null; after: (FixFigures & { state: TimesheetRow["state"]; missing: number }) | null }[] }
export interface HoursLogEntry { id: number; action: "approved" | "rejected" | "removed" | "locked" | "unlocked"; hours: number | null; reasonKind: string | null; note: string; by: string; at: string }
export interface PeriodTimesheets { period: PayPeriod & { ended: boolean }; scope: "company" | "team"; timezone: string; employees: TimesheetRow[] }
export interface MyTimesheet { profileId: string; hasPaySetup: boolean; timezone: string; periods: PayPeriod[]; period: PayPeriod | null; summary: PeriodSummary | null }
export interface TeamReport { profileId: string; name: string; jobTitle: string; status: string; payScheduleId: string | null }
export interface MyTeam { isAdmin: boolean; profileId: string | null; isManager: boolean; reports: TeamReport[]; schedules: (PaySchedule & { periods: PayPeriod[] })[]; pendingLeave: number; pendingOptional: number }

export const periodTimesheets = (periodId: string) => rpc<PeriodTimesheets>("hr_period_timesheets", { p_period: periodId }, "The timesheets could not be loaded.");
export const decideTimesheet = (periodId: string, profileId: string, decision: "approved" | "rejected", note?: string) =>
  rpc<PeriodSummary>("hr_timesheet_decide", { p_period: periodId, p_profile: profileId, p_decision: decision, p_note: note ?? null }, "The decision could not be saved.");
export const approveTimesheets = (periodId: string, profileIds: string[]) => rpc<BulkResult>("hr_timesheets_approve", { p_period: periodId, p_profiles: profileIds }, "The hours could not be approved.");
/** With preview nothing is saved: it says exactly what would change for each person. */
export const fixTimesheets = async (periodId: string, profileIds: string[], fixes: HoursFix[], approve: boolean, preview: boolean): Promise<FixResult> => {
  const r = await rpc<FixResult>("hr_timesheet_fix", { p_period: periodId, p_profiles: profileIds, p_fixes: fixes, p_approve: approve, p_preview: preview }, "The hours could not be changed.");
  if (!preview) announceDataChanged();
  return r;
};
export const timesheetHistory = (periodId: string, profileId: string) => rpc<HoursLogEntry[]>("hr_timesheet_history", { p_period: periodId, p_profile: profileId }, "The history could not be loaded.");
/** The email and staff number of everybody the signed-in person looks after, to tell two people with the same name apart. */
export const personIds = () => rpc<Record<string, [string, string | null]>>("hr_person_ids", undefined, "The staff list could not be loaded.");
export const myTimesheet = (periodId?: string | null) => rpc<MyTimesheet>("hr_my_timesheet", { p_period: periodId ?? null }, "Your timesheet could not be loaded.");
export const myTeam = () => rpc<MyTeam>("hr_my_team", undefined, "Your team could not be loaded.");

/* ------------------------------------------------------------------ the CSV of a pay period */
export interface XeroLine { profileId: string; xeroEmployeeId: string; employeeName: string; date: string; payItem: string; hours: number; leaveTypeCode: string | null }
export interface XeroExport { id: string; periodId: string; exportedAt: string; employeeCount: number; lineCount: number; exportedByName: string | null; /** Made as a CSV, or when every timesheet was in Xero. */ via?: "csv" | "xero"; tenantName?: string | null; period: PayPeriod; lines?: XeroLine[]; csv?: string }
export interface XeroReadiness { period: PayPeriod; /** How many of its timesheets are already in Xero. */ inXero?: number; employees: { profileId: string; name: string; xeroEmployeeId: string; approved: boolean }[]; exports: XeroExport[] }

export const xeroReadiness = (periodId: string) => rpc<XeroReadiness>("hr_admin_xero_readiness", { p_period: periodId }, "The export readiness could not be loaded.");
export const xeroExport = (periodId: string) => rpc<XeroExport>("hr_admin_xero_export", { p_period: periodId }, "The export could not be produced.");
export const xeroExports = (id?: string | null) => rpc<XeroExport[] | XeroExport>("hr_admin_xero_exports", { p_id: id ?? null }, "The exports could not be loaded.");

/** Offers a text file for download (the Xero CSV). */
export function downloadText(filename: string, text: string, type = "text/csv;charset=utf-8"): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.rel = "noopener";
  document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ------------------------------------------------------------------ trainer hours (TRAINER-HOURS, TRAINER-BILLABLE-SPLIT) */
// rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): hours from delivered classes split by the trainer's billable hours, signed off weekly; no configurable value.
export type TrainerWeekStatus = "open" | "ready" | "signed" | "adjustment";
export interface TrainerSplitClass { id: string; ids: string[]; date: string; start: string; end: string; hours: number; billable: number; nonBillable: number;
  unit: string | null; unitName: string | null; batchId: string | null; batch: string | null }
export interface TrainerWeek {
  monday: string; sunday: string; status: TrainerWeekStatus; delivered: number; pending: number;
  live: { billable: number; nonBillable: number; total: number }; billable: number; nonBillable: number; total: number;
  signoff: { by: string | null; at: string; note: string | null; billable: number; nonBillable: number; total: number } | null;
  dismissed: { by: string | null; at: string; reason: string } | null;
  adjustment: { billable: number; nonBillable: number; total: number;
    classes: { id: string; change: "added" | "removed" | "changed"; before: TrainerSplitClass | null; after: TrainerSplitClass | null }[] } | null;
  canSign: boolean;
}
export interface TrainerHoursRow {
  profileId: string; name: string; billable: number; nonBillable: number; classHours: number; classesDelivered: number; classesPending: number;
  weeks: TrainerWeek[]; batches: { batchId: string | null; batch: string; hours: number; billable: number; nonBillable: number; classes: number }[];
}
export interface TrainerHoursDay {
  date: string;
  // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
  classes: { id: string; start: string; end: string; hours: number; unit: string | null; batch: string | null; state: "delivered" | "upcoming" | "waiting";
    billable: number | null; nonBillable: number | null; tag: "billable" | "non_billable" | "split" | "joined" | null }[];
}
export interface TrainerHoursDetail extends TrainerHoursRow {
  from: string; to: string; timezone: string; canSign: boolean;
  units: { batch: string; unit: string | null; unitName: string | null; delivered: number; hours: number; billable: number; nonBillable: number; pending: number }[];
  days: TrainerHoursDay[];
}
export interface TrainerSignoffRow { profileId: string; trainer: string; week: string; billable: number; nonBillable: number; total: number; signedBy: string | null; signedAt: string; note: string | null }
export const trainerHours = (from: string, to: string) =>
  // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
  rpc<{ from: string; to: string; timezone: string; canSign: boolean; rows: TrainerHoursRow[] }>("hr_trainer_hours", { p_from: from, p_to: to }, "The trainer hours could not be loaded.");
export const trainerHoursDetail = (profileId: string, from: string, to: string) =>
  rpc<TrainerHoursDetail>("hr_trainer_hours_detail", { p_profile: profileId, p_from: from, p_to: to }, "The trainer's hours could not be loaded.");
export const myHours = (from: string, to: string) => rpc<TrainerHoursRow>("hr_my_hours", { p_from: from, p_to: to }, "Your hours could not be loaded.");
export const trainerWeekSignoff = (profileId: string, week: string, note: string | null) =>
  rpc<TrainerWeek>("trainer_week_signoff", { p_profile: profileId, p_week: week, p_note: note }, "The week was not signed off.");
export const trainerWeekSignoffMany = (items: { profileId: string; week: string }[], note: string | null) =>
  // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
  rpc<{ signed: number; failed: { profileId: string; week: string; error: string }[] }>("trainer_week_signoff_many", { p_items: items, p_note: note }, "The weeks were not signed off.");
export const trainerWeekSignoffUndo = (profileId: string, week: string, reason: string) =>
  rpc<{ undone: boolean }>("trainer_week_signoff_undo", { p_profile: profileId, p_week: week, p_reason: reason }, "The sign-off was not undone.");
export const trainerWeekAdjustmentDismiss = (profileId: string, week: string, reason: string) =>
  rpc<{ dismissed: boolean }>("trainer_week_adjustment_dismiss", { p_profile: profileId, p_week: week, p_reason: reason }, "The adjustment was not dismissed.");
export const trainerWeekSignoffsList = (from: string, to: string) =>
  // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
  rpc<TrainerSignoffRow[]>("trainer_week_signoffs_list", { p_from: from, p_to: to }, "The signed-off weeks could not be loaded.");

/* ------------------------------------------------------------------ Xero Payroll AU (XERO-LINK, XERO-EMPLOYEE-EXCHANGE 2026-12-28) */
// rule-policy: technical xero-employee-exchange 2026-12-28 owner (XERO-EMPLOYEE-EXCHANGE): the shapes of the answers; the rules are in the database and fixedRules.ts.
export type XeroPersonStatus = "matched" | "different" | "gone" | "terminated" | "suggested" | "choose" | "missing" | "add";
export interface XeroCompare { field: string; label: string; here: string; there: string; /** "unread": not read from Xero yet; "payroll": only payroll can change it there. */ state: "same" | "missing_here" | "missing_there" | "different" | "unread" | "payroll"; /** Can be taken from Xero. */ fill: boolean; /** Can be sent to Xero; when not, `note` says why. */ send: boolean; note: string }
/** XERO-PAY-SYNC: the ordinary pay, "50.00" an hour or "85000.00" a year with the weekly hours. */
export interface XeroPay { kind: "" | "hourly" | "salary" | "several" | "other"; amount: string; hoursWeek: string; payable?: boolean }
export interface XeroPersonDetails { firstName: string; middleNames: string; lastName: string; email: string; phone: string; dateOfBirth: string; startDate: string; jobTitle: string;
  address: { line1: string; line2: string; suburb: string; state: string; postcode: string; country?: string };
  /** The ordinary pay item chosen in Payroll setup ("" when none), and what payroll would otherwise set by hand. */ ordinaryRateId: string; ordinaryRateName: string; employmentType: string; incomeType: string; payScheduleId: string; weeklyHours: string; pay: XeroPay;
  /** XERO-BANK-TAX: the saved bank account, masked (last 3 digits), and the tax answers. */ bank: { accountName: string; bsb: string; last3: string; statementText: string }; tax: XeroTaxHere;
  /** PAYROLL-ONE-PLACE: their super fund (its bank account masked) and the regular extras. */ super: PayrollSuper; extras: { kind: PayExtraKind; id: string; name: string; amount: string; description: string; removed: boolean }[] }
export type PayExtraKind = "allowance" | "deduction" | "reimbursement";
export interface PayrollSuper { choice: "" | "default" | "own" | "smsf"; fundId: string; fundName: string; fundAbn: string; usi: string; member: string; accountName: string; serviceAddress: string; bsb: string; last3: string; missing: string[]; text: string }
/** Ready to be paid: what is missing stops their hours, a warning does not. */
export interface PayReady { ready: boolean; missing: { field: string; label: string }[]; warnings: { field: string; label: string }[] }
/** `whm`: payroll sets their tax in Xero. The tax file number itself is never here, only that Xero has it (who, when) or, where the business rule allows it, why there is none. */
export interface XeroTaxHere { whm: boolean; residency: "" | "resident" | "foreign"; threshold: "" | "yes" | "no"; loan: "" | "yes" | "no"; jobType: "" | "full_time" | "part_time" | "casual"; tfnReason: string; tfnGivenAt: string; tfnGivenBy: string; /** The business rule is on: no reason can be chosen in place of the number. */ numberRequired: boolean }
/** `tfn`: "number" when one is typed for this request (never the number itself), or why there is none. */
export interface TaxForm { taxResidency: string; taxThreshold: string; studyLoan: string; jobType: string; tfn: string }
export interface XeroPerson {
  profileId: string; name: string; email: string | null; staffNumber: string | null; xeroEmployeeId: string | null; matchedBy: string | null; xeroName: string | null; status: XeroPersonStatus;
  /** Another active staff member has the same name. */ twin: boolean; candidates: { id: string; name: string; email: string; by: "email" | "name" }[]; missing: string[]; compare: XeroCompare[];
  /** How many blanks Xero can fill. */ fill: number; adding: boolean; missingFields: { field: string; label: string }[]; /** An update Xero has not taken yet. */ pending: { fields: string[]; sending: boolean; at: string; reason: string } | null; detailsAt: string | null; /** What would be sent; only while there is no match. */ details: XeroPersonDetails | null; ready: PayReady; /** "Test details only" was ticked for them (Demo Company). */ demoOk: boolean;
}
export interface XeroLinkState {
  connection: { id: string; status: string; updatedAt: string } | null;
  tenantId: string | null; tenantName: string | null; isDemo: boolean; /** null: Xero did not say. */ canAdd: boolean | null;
  organisations: { id: string; name: string }[]; orgChange: { from: string; to: string; at: string } | null;
  earningsRateId: string | null; overtimeRateId: string | null; payrollCalendarId: string | null; syncedAt: string | null;
  rates: { id: string; name: string; type: string; rateType: string }[];
  calendars: { id: string; name: string; type: string; startDate: string | null; paymentDate: string | null }[];
  employees: { id: string; name: string; email: string; status: string }[];
  staff: XeroPerson[];
  pushes: { id: string; from: string; to: string; status: "sent" | "partial" | "failed"; tenantName: string | null; timesheets: number; result: Record<string, unknown>; at: string }[];
  // LEAVE-AU: Xero Payroll leave types and the Skyline (NES) leave type each is matched to
  leaveTypes?: { id: string; name: string; isPaid: boolean; units: string }[];
  // PAYROLL-ONE-PLACE: the super funds in Xero, what the sign-in allows (null: not known) and who is not paid through Xero
  superFunds: XeroFund[]; defaultSuperFundId: string | null; access: string[] | null; notInXero: { profileId: string; name: string }[];
  skylineLeaveTypes?: { id: string; code: string; name: string; isPaid: boolean; casualUnpaid?: boolean; xeroLeaveTypeId: string | null }[];
  /** The pay item of paid public holidays (null: the ordinary one), and each pay schedule with its Xero calendar; `fits`: the calendars with the same dates. */ holidayRateId: string | null;
  schedules: { id: string; name: string; frequency: string; calendarId: string | null; from: string | null; to: string | null; payDate: string | null; fits: string[]; people: number }[];
}
export interface XeroFund { id: string; name: string; type: string; abn: string; usi: string }
/** One person for their own page (HR admins only). `pay` is the pay in Xero as it was last read (person.detailsAt). */
export interface XeroStaff { connected: boolean; canAdd: boolean | null; isDemo: boolean; tenantName: string | null; inPayroll: boolean; calendarName: string | null; hasOrdinaryItem: boolean; person: XeroPerson | null; here: XeroPersonDetails | null; pay: XeroPay | null; defaultHoursWeek: number | null }
export interface XeroArrived { label: string; /** "sent": Xero took it and does not show it back. */ state: "arrived" | "blank" | "other" | "sent"; field?: string }
export type XeroHoursState = "look" | "running" | "outside" | "blocked" | "check" | "failed" | "waiting" | "sending" | "ready" | "done" | "none";
export interface XeroHoursLeave { requestId: string; type: string; isPaid: boolean; from: string; to: string; /** In this period, and altogether. */ hours: number; allHours: number; state: "ready" | "sending" | "sent" | "check" | "failed" | "blocked" | "not_sent"; reason: string | null }
export interface XeroHoursPerson { profileId: string; name: string; /** Their last working day, when it is in this period. */ lastDay?: string | null; email: string | null; xeroEmployeeId: string | null; payBasis: string | null; state: XeroHoursState; reason: string | null; /** Where it is put right. */ fix: "hours" | "payroll" | "setup" | null;
  /** The signed-in Admin. */ self: boolean; approved: boolean; approvedByYou: boolean; ordinary: number; overtime: number; holiday: number; leaveHours: number; unpaidLeaveHours: number; days: { date: string; ordinary: number; overtime: number; holiday: number }[];
  leave: XeroHoursLeave[]; /** Every line that does not go to Xero, with the reason. */ notSent: { item: string; hours: number; reason: string }[]; warnings: { field: string; label: string }[]; demoOk: boolean;
  time: { state: "none" | "ready" | "draft" | "sending" | "approved" | "check" | "failed"; reason: string | null; xeroStatus: string | null; xeroHours: number | null } }
export interface XeroHours { period: PayPeriod & { ended: boolean }; /** The period has not ended, or somebody needs a look first. */ wait: string | null; readAt: string | null; holidayRateId: string | null;
  /** Cancelled here after Xero got it. */ remove: { requestId: string; profileId: string; name: string; type: string; from: string; to: string; hours: number }[]; /** In no pay period. */ noSchedule: { profileId: string; name: string }[]; tenantName: string | null; isDemo: boolean; calendar: { id?: string; name: string; ok?: boolean; from?: string; to?: string } | null; earningsRateId: string | null; overtimeRateId: string | null;
  /** What stops the whole period. */ block: string[]; staff: XeroHoursPerson[]; ready: number; left: number;
  /** The pay run in Xero: never an amount. */ payRun: { status: "creating" | "draft" | "posted" | "failed"; payDate: string | null; madeAt: string; postedAt: string | null; error: string | null; changed: { profileId: string; name: string; what: "hours" | "details" }[] } | null;
  /** Inactive here, still active in Xero. */ leavers: { profileId: string; name: string }[]; payChangePercent: number }
/** PAYROLL-ONE-PLACE: read from Xero for the screen; nothing of it is stored. */
export interface PayRunPerson { payslipId: string; xeroEmployeeId: string; profileId: string | null; name: string; gross: number; tax: number; super: number; net: number; warnings: string[] }
export interface PayRunAnswer { run: { status: "DRAFT" | "POSTED"; payDate: string | null; totals: { gross: number; tax: number; super: number; net: number } } | null; people?: PayRunPerson[]; missing?: { profileId: string; name: string }[]; comparedWith?: { from: string; to: string } | null; hours: XeroHours }
export interface PayslipHours { payslipId: string; hours: number; skyline: number | null; differs: boolean }
export interface XeroAddResult { profileId: string; name: string; outcome: string; reason: string; candidates?: XeroPerson["candidates"]; /** Read back from Xero after adding. */ checklist?: XeroArrived[]; /** What Xero refused; the person is in Xero without it. */ left?: string[] }

/** A change of the link: the other open screens load again. */
const changed = async <T>(answer: Promise<T>): Promise<T> => { const r = await answer; announceDataChanged(); return r; };
export const xeroLeaveMap = (leaveTypeId: string, xeroLeaveTypeId: string | null) => rpc<XeroLinkState>("hr_xero_leave_map", { p_type: leaveTypeId, p_xero_leave_type_id: xeroLeaveTypeId }, "The match could not be saved.");
export const xeroLinkState = () => rpc<XeroLinkState>("hr_xero_state", undefined, "The Xero link could not be loaded.");
/** `confirmed`: the admin saw that both the name and the email are different. */
export const xeroMap = (profileId: string, xeroEmployeeId: string | null, confirmed = false) => changed(rpc<XeroLinkState>("hr_xero_map", { p_profile: profileId, p_xero_employee_id: xeroEmployeeId, p_confirmed: confirmed }, "The match could not be saved."));
/** The database's question before such a match. */
export const isOtherPerson = (message: string) => message.startsWith("The name and the email are both different.");
// rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): screen only; the rules are on the server and in fixedRules.ts; no configurable value.
export const staffXero = (profileId: string) => rpc<XeroStaff>("hr_admin_staff_xero", { p_profile: profileId }, "Their Xero details could not be loaded.");
/* PAYROLL-ONE-PLACE (owner 2026-12-29): the one payroll form of an employee. Saving is all or nothing; a look ahead (preview) saves nothing and says what would change in Xero. */
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): the shapes of the answers; the rules are in the database and fixedRules.ts; no configurable value.
export interface Payroll { profileId: string; name: string; email: string | null; active: boolean; contractor: boolean; inXero: boolean; here: XeroPersonDetails; pay: EmployeePay; bankName: string; schedules: PaySchedule[]; xero: XeroStaff;
  /** Their details in Xero as last read. */ inXeroNow: { phone?: string; dateOfBirth?: string; startDate?: string; jobTitle?: string; address?: Record<string, string>; pay?: XeroPay; super?: { memberships: { id: string; fundId: string; fundName: string; number: string }[]; lines: number; lineId: string } } | null;
  choices: { funds: XeroFund[]; defaultFundId: string; allowances: { id: string; name: string }[]; deductions: { id: string; name: string }[]; reimbursements: { id: string; name: string }[] } | null }
export interface PayrollInput { phone: string; dateOfBirth: string; address: { line1: string; line2: string; suburb: string; state: string; postcode: string }; jobTitle: string; startDate: string; startReason: string; startConfirm: boolean; payScheduleId: string; payBasis: "" | "hourly" | "salary"; rate: string; hoursWeek: string; usualWorkDays: number[]; award: string;
  /** A blank number keeps the saved account. */ bank?: { accountName: string; bsb: string; accountNumber: string; statementText: string; bankName: string }; tax?: Partial<TaxForm>; inXero?: boolean;
  super?: { choice: string; fundId: string; fundName: string; fundAbn: string; usi: string; member: string; bsb: string; accountNumber: string; accountName: string; serviceAddress: string }; extras?: { kind: PayExtraKind; id: string; amount: string; description: string }[] }
export type PayrollSaved = { saved: true; changed: string[]; payroll: Payroll } | { saved: false; errors: Record<string, string> } | { saved: false; warning: string };
export const getPayroll = (profileId: string) => rpc<Payroll>("hr_admin_payroll", { p_profile: profileId }, "Their payroll details could not be loaded.");
export const savePayroll = (profileId: string, input: PayrollInput) => changed(rpc<PayrollSaved>("hr_admin_payroll_save", { p_profile: profileId, p: input }, "The payroll details could not be saved."));
export type PayrollPart = "bank" | "tax" | "super";
/** PAYROLL-LIVE-TEST: details saved by mistake, removed in Skyline with a reason. Nothing goes to Xero. */
export const clearPayroll = (profileId: string, parts: PayrollPart[], reason: string) => changed(rpc<{ removed: string[]; payroll: Payroll }>("hr_admin_payroll_clear", { p_profile: profileId, p_parts: parts, p_reason: reason }, "The details could not be removed."));
export const previewPayroll = (profileId: string, input: PayrollInput) => rpc<{ errors: Record<string, string>; xero: XeroStaff }>("hr_admin_payroll_save", { p_profile: profileId, p: input, p_preview: true }, "The changes could not be checked.");
/** Only the given choices change. */
export const xeroSettingsSave = (s: { earningsRateId?: string | null; overtimeRateId?: string | null; payrollCalendarId?: string | null; defaultSuperFundId?: string | null; holidayRateId?: string | null; scheduleId?: string; scheduleCalendarId?: string | null }) => changed(rpc<XeroLinkState>("hr_xero_settings_save", { p_settings: s }, "The Xero settings could not be saved."));
export const xeroChangeSeen = () => rpc<XeroLinkState>("hr_xero_change_seen", undefined, "The notice could not be closed.");
export const xeroHours = (periodId: string) => rpc<XeroHours>("hr_xero_hours", { p_period: periodId }, "The hours could not be loaded.");

/** `quiet`: a screen was opened; what was read in the last five minutes is still good. */
type XeroCall = { action: "sync"; tenantId?: string; quiet?: boolean } | { action: "details"; profileIds: string[]; quiet?: boolean } | { action: "calendar"; scheduleId: string } | { action: "add"; profileIds: string[]; confirmDemo?: boolean; /** For one person; goes to Xero only. */ taxFileNumber?: string }
  | { action: "update"; profileId: string; fields: string[]; /** What the screen showed as Xero's value, per field. */ seen: Record<string, string>; confirmDemo?: boolean; /** Goes to Xero only. */ taxFileNumber?: string } | { action: "funds"; usi?: string; abn?: string } | { action: "preview"; periodId: string; quiet?: boolean } | { action: "push"; periodId: string; profileIds?: string[]; confirmDemo?: boolean }
  | { action: "payrun"; periodId: string; /** Make the draft when there is none. */ prepare?: boolean } | { action: "payslips"; periodId: string; payslipIds: string[] };
/** The Xero function (HR admins only): 'sync' reads Xero, 'add' / 'update' send employee details, 'preview' / 'push' check and send hours and leave, 'calendar' makes a payroll calendar, 'payrun' / 'payslips' read the pay run and make its draft. */
export async function xeroCall<T = Record<string, unknown>>(body: XeroCall): Promise<T> {
  const { data, error } = await supabase.functions.invoke("xero-push", { body });
  if (error) {
    let message = error.message, code = "";
    const context = (error as { context?: unknown }).context;
    if (context instanceof Response) { try { const parsed = (await context.clone().json()) as { error?: string; details?: string[]; code?: string }; code = parsed?.code ?? ""; if (parsed?.error) message = [parsed.error, ...(parsed.details ?? [])].join(" "); } catch { /* keep the generic message */ } }
    announceDataChanged(); // what Xero said before it stopped is kept
    throw Object.assign(new Error(message || "Xero could not be reached."), { code });
  }
  if (!(data as { fresh?: boolean } | null)?.fresh) announceDataChanged();
  return data as T;
}

/* EMPLOYEE-PAY-HOURS (owner 2026-12-22): an employee's hours per pay period (punches, leave incl. half days, holidays) with the approval. */
export interface EmployeePayPeriod extends PayPeriod { current: boolean; summary: PeriodSummary }
export interface EmployeePayPeriods { schedule: { id: string; name: string; frequency: string } | null; hasPayDetails: boolean; canAttach: boolean; canDecide: boolean;
  timezone: string; schedules: { id: string; name: string; frequency: string }[]; periods: EmployeePayPeriod[] }
export const employeePayPeriods = (profileId: string, count = 6) =>
  // rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
  rpc<EmployeePayPeriods>("hr_employee_pay_periods", { p_profile: profileId, p_count: count }, "The hours could not be loaded.");
