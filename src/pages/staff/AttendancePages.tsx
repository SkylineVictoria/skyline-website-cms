import AttendanceBoard from "@/components/attendance/AttendanceBoard";
import { StaffPageTitle } from "./StaffPortal";

/** STAFF-ATTENDANCE (owner 2026-12-24): a manager's team. */
export function TeamAttendancePage() {
  return <div className="mx-auto max-w-6xl"><StaffPageTitle title="Team attendance" intro="Your team today. Click a person for their day and month." /><AttendanceBoard /></div>;
}
