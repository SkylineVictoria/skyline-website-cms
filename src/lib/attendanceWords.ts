// ATTENDANCE-TABLE (owner 2026-12-24): the words and colours of an attendance status.
// rule-policy: technical attendance-table 2026-12-24 owner (ATTENDANCE-TABLE): wording and colours only; no configurable value.
import type { BoardStatus } from "./attendance";

// rule-policy: technical qr-to-computer 2026-12-24 owner (QR-TO-COMPUTER): the computer follows the punch; the minutes to start it are in Settings › Attendance.
export const STATUS_LABEL: Record<BoardStatus, string> = { starting: "Starting computer", not_started: "Computer not started", in: "In", break: "On break", idle: "Idle", out: "Out", leave: "On leave", holiday: "Public holiday", late: "Not in, late", missing: "No punch out", off: "Day off", not_in: "Not in yet", absent: "Did not punch in", future: "Not yet", unused: "Not in use" };
/** Grey and orange from the theme: orange asks for attention, solid orange most. */
export const STATUS_TONE: Record<BoardStatus, string> = {
  starting: "border border-primary-300 bg-primary-50 text-primary-900", not_started: "bg-primary-600 text-background-50",
  in: "bg-primary-100 text-primary-900", break: "border border-primary-300 bg-background-50 text-primary-900", idle: "bg-background-300 text-foreground-900", out: "bg-background-200 text-foreground-800", leave: "bg-background-200 text-foreground-800", holiday: "bg-background-200 text-foreground-800",
  late: "bg-primary-600 text-background-50", missing: "bg-primary-600 text-background-50", absent: "bg-primary-600 text-background-50", off: "border border-background-300 text-foreground-600", not_in: "border border-background-300 text-foreground-600", future: "border border-background-300 text-foreground-600", unused: "border border-background-300 text-foreground-600",
};
