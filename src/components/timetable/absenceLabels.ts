// STUDENT-ABSENCE / SCHEDULE-REQUESTS: status chip colours and words for leave and reschedule requests on My schedule.
import type { AbsenceRequest } from "@/pages/admin/lms/ScheduleApprovalsPage";

export const ABSENCE_TONE: Record<AbsenceRequest["status"], string> = { pending: "bg-amber-100 text-amber-900", approved: "bg-sky-100 text-sky-800", rejected: "bg-red-100 text-red-700", cancelled: "bg-background-200 text-foreground-600" };
export const ABSENCE_LABEL: Record<AbsenceRequest["status"], string> = { pending: "Waiting for the college", approved: "Approved", rejected: "Not approved", cancelled: "Withdrawn" };
