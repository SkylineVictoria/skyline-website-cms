import AttendanceBoard from "@/components/attendance/AttendanceBoard";
import MyAttendance from "@/components/attendance/MyAttendance";
import { StaffPageTitle } from "./StaffPortal";

/** STAFF-ATTENDANCE (owner 2026-12-24): a staff member's own attendance, and a manager's team. */
export function StaffMyAttendancePage() {
  return <div className="mx-auto max-w-5xl"><StaffPageTitle title="My attendance" intro="Punch in when you start, start and end your breaks, and punch out when you finish." /><MyAttendance /></div>;
}
export function TeamAttendancePage() {
  return <div className="mx-auto max-w-6xl"><StaffPageTitle title="Team attendance" intro="Your team today. Click a person for their day and month." /><AttendanceBoard /></div>;
}
