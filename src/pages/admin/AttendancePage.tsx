import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { AdminError, AdminLoading } from "./components/ui";
import { Choice, Line, PageHeader } from "@/components/hr/HrUi";
import AttendanceBoard from "@/components/attendance/AttendanceBoard";
import TimesheetTable from "@/pages/admin/components/hrms/TimesheetTable";
import { PAY_SCHEDULE_PATH, approveHoursPath, staffEmployeePath } from "@/pages/admin/lib/staffRoutes";
import { myTeam, type MyTeam } from "@/lib/hrmsApi";
import { useDataChanged } from "@/lib/liveData";

/** HR-PORTAL-TIDY (owner 2026-12-25): "Approve hours", the former Timesheets page: worked out from the punches, breaks, leave and public holidays. */
function ApproveHours({ countsIn }: { countsIn: HTMLElement | null }) {
  const [team, setTeam] = useState<MyTeam | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setError(""); setTeam(await myTeam()); } catch (e) { setError(e instanceof Error ? e.message : "The hours could not be loaded."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  if (error) return <AdminError message={error} onRetry={() => void load()} />;
  return team ? <TimesheetTable team={team} admin countsIn={countsIn} settingsPath={PAY_SCHEDULE_PATH} employeePath={staffEmployeePath} /> : <AdminLoading label="Loading the hours" variant="table" />;
}

/** STAFF-ATTENDANCE (owner 2026-12-24): HR › Attendance: everyone's day, and the hours to approve per pay period. */
export default function AttendancePage() {
  const [params, setParams] = useSearchParams(), hours = params.get("tab") === "hours";
  // rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): a link to the setting; no configurable value.
  const [counts, setCounts] = useState<HTMLElement | null>(null);
  const tabs = <Choice label="Attendance" active={hours ? "hours" : "daily"} onPick={(id) => setParams(id === "hours" ? { tab: "hours" } : {})} items={[{ id: "daily", label: "Daily attendance", icon: "ri-user-follow-line" }, { id: "hours", label: "Approve hours", icon: "ri-check-double-line" }]} />;
  return <div><PageHeader title="Attendance"
    actions={hours ? undefined : <Link className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground-700 underline underline-offset-2 hover:text-foreground-950" to="/admin/settings/attendance?tab=divisions"><i className="ri-qr-code-line" aria-hidden="true" />Office QR</Link>} />
    <Line>{tabs}<div ref={setCounts} /></Line>
    <div key={hours ? "hours" : "daily"} className="fade-in">{hours ? <ApproveHours countsIn={counts} /> : <AttendanceBoard countsIn={counts} />}</div></div>;
}

/** The old Timesheets address, with the pay period it named. */
export function TimesheetsRedirect() {
  const [params] = useSearchParams();
  return <Navigate to={`${approveHoursPath(params.get("period"))}${params.get("open") ? `&open=${encodeURIComponent(params.get("open") as string)}` : ""}`} replace />;
}
