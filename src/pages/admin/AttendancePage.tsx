import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { AdminError, AdminLoading, PageHeader, SectionTabs } from "./components/ui";
import AttendanceBoard from "@/components/attendance/AttendanceBoard";
import TimesheetTable from "@/pages/admin/components/hrms/TimesheetTable";
import { PAY_SCHEDULE_PATH, approveHoursPath } from "@/pages/admin/lib/staffRoutes";
import { myTeam, type MyTeam } from "@/lib/hrmsApi";
import { useDataChanged } from "@/lib/liveData";

/** HR-PORTAL-TIDY (owner 2026-12-25): "Approve hours", the former Timesheets page: worked out from the punches, breaks, leave and public holidays. */
function ApproveHours({ periodId }: { periodId?: string }) {
  const [team, setTeam] = useState<MyTeam | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setError(""); setTeam(await myTeam()); } catch (e) { setError(e instanceof Error ? e.message : "The hours could not be loaded."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  if (error) return <AdminError message={error} onRetry={() => void load()} />;
  return team ? <TimesheetTable key={periodId ?? ""} team={team} admin initialPeriodId={periodId} settingsPath={PAY_SCHEDULE_PATH} /> : <AdminLoading label="Loading the hours" variant="table" />;
}

/** STAFF-ATTENDANCE (owner 2026-12-24): HR › Attendance: everyone's day, and the hours to approve per pay period. */
export default function AttendancePage() {
  const [params, setParams] = useSearchParams(), hours = params.get("tab") === "hours";
  // rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): a link to the setting; no configurable value.
  return <div><PageHeader breadcrumb="HR" title="Attendance" description={hours ? "Hours per pay period, worked out from punches, breaks, approved leave and public holidays." : "Who is in, on a break or away. Open a person for their day, month and screenshots."}
    actions={hours ? undefined : <Link className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground-700 underline underline-offset-2 hover:text-foreground-950" to="/admin/settings/attendance?tab=divisions"><i className="ri-qr-code-line" aria-hidden="true" />Office QR</Link>} />
    <SectionTabs active={hours ? "hours" : "daily"} onChange={(id) => setParams(id === "hours" ? { tab: "hours" } : {})} tabs={[{ id: "daily", label: "Daily attendance", icon: "ri-user-follow-line" }, { id: "hours", label: "Approve hours", icon: "ri-check-double-line" }]} />
    {hours ? <ApproveHours periodId={params.get("period") ?? undefined} /> : <AttendanceBoard />}</div>;
}

/** The old Timesheets address, with the pay period it named. */
export function TimesheetsRedirect() {
  const [params] = useSearchParams();
  return <Navigate to={approveHoursPath(params.get("period"))} replace />;
}
