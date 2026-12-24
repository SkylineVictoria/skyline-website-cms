import { Link } from "react-router-dom";
import { PageHeader } from "./components/ui";
import AttendanceBoard from "@/components/attendance/AttendanceBoard";

/** STAFF-ATTENDANCE (owner 2026-12-24): HR › Attendance, everyone's day. */
export default function AttendancePage() {
  // rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): a link to the setting; no configurable value.
  return <div><PageHeader title="Attendance" description="Who is in, on a break or away. Click a person for their day, month and screenshots." actions={<Link className="text-sm underline" to="/admin/settings/attendance?tab=divisions">Office QR</Link>} /><AttendanceBoard /></div>;
}
