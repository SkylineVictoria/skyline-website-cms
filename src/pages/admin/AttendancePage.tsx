import { PageHeader } from "./components/ui";
import AttendanceBoard from "@/components/attendance/AttendanceBoard";

/** STAFF-ATTENDANCE (owner 2026-12-24): HR › Attendance, everyone's day. */
export default function AttendancePage() {
  return <div><PageHeader title="Attendance" description="Who is in, on a break or away. Click a person for their day, month and screenshots." /><AttendanceBoard /></div>;
}
