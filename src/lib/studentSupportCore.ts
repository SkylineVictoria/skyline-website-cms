// STUDENT-SUPPORT-REGISTER (owner 2026-12-25): the types and words of the Student Support Register, its filters in words and its Excel export (no Supabase client: tests load it).
// "Follow-up due" is worked out by the database when a list is read; nothing runs on a timer.
// rule-policy: technical student-support 2026-12-25 owner (STUDENT-SUPPORT-REGISTER): words and layout; the rules are in the database and on All rules.
import { brandText, rtoZone } from "./brandText";
import type { TicketAttachment } from "@/lib/supportTickets";

export type SupportArea = "academic" | "financial";
export type CaseStatus = "new" | "in_progress" | "follow_up_due" | "closed";
export type Priority = "low" | "normal" | "high" | "urgent";
export type LinkSource = "ticket" | "hub" | "email" | "sms" | "notice";
export const AREA_LABEL: Record<SupportArea, string> = { academic: "Academic", financial: "Financial Plan" };
export const AREAS = Object.keys(AREA_LABEL) as SupportArea[];
export const areasText = (a: SupportArea[]) => a.map((x) => AREA_LABEL[x]).join(" and ");
export const STATUS_WORD: Record<CaseStatus, string> = { new: "New", in_progress: "In progress", follow_up_due: "Follow-up due", closed: "Closed" };
export const PRIORITY_WORD: Record<Priority, string> = { low: "Low", normal: "Normal", high: "High", urgent: "Urgent" };
export const RAISED: Record<string, string> = { portal: "Student portal", email: "Email", phone: "Phone", message: "SMS or WhatsApp", in_person: "In person", staff: "Raised by staff" };
export const SOURCE_WORD: Record<LinkSource, string> = { ticket: "Portal request", hub: "Communication Hub", email: "Email", sms: "SMS", notice: "Portal notice" };

export interface CaseRow {
  id: string; caseNo: string; studentId: string; student: string; studentNumber: string | null; studentEmail: string | null; enrolmentId: string | null; courseId: string | null; courseCode: string | null; course: string | null;
  qualificationStatus: string | null; qualificationStart: string | null; areas: SupportArea[]; raisedHow: string; raisedOn: string; need: string; assignedTo: string | null; assignedName: string | null; priority: Priority; status: CaseStatus;
  followUpOn: string | null; outcome: string | null; outcomeShared: boolean; closedOn: string | null; closedBy: string | null; paymentPlanId: string | null; paymentPlan: string | null; paymentPlanStatus: string | null;
  wellbeingId: string | null; complianceCaseId: string | null; createdBy: string | null; createdAt: string; lastSupport: { on: string; body: string } | null; supportCount: number; linkCount: number; newMessage: boolean;
}
export interface CaseEntry { id: string; kind: "support" | "note"; on: string; body: string; shared: boolean; attachments: TicketAttachment[]; by: string | null; at: string; replaces: string | null; reason: string | null; replaced: boolean }
export interface CaseMessage { id: string; kind?: "message" | "event"; by: string; fromStaff: boolean; internal: boolean; body: string; attachments: TicketAttachment[]; at: string }
export interface CaseLink { id: string; source: LinkSource; sourceId: string; subject: string; body: string | null; direction: "in" | "out"; sender: string | null; at: string; linkedBy: string | null; linkedAt: string; removedAt: string | null; removedBy: string | null; removedReason: string | null; ref: string | null; ticketStatus: string | null; messages: CaseMessage[] | null }
export interface CaseHistory { id: number; action: string; changes: Record<string, { old: unknown; new: unknown }>; reason: string | null; by: string | null; at: string }
export interface CaseFull extends CaseRow { entries: CaseEntry[]; links: CaseLink[]; history: CaseHistory[] }
export interface CaseDetail extends CaseFull { today: string; wellbeing: { id: string; on: string; kind: string; status: string } | null; complaint: { id: string; on: string; kind: string; status: string; summary: string } | null }
export interface CaseOptions {
  id: string; student: string; studentNumber: string | null; openCases: CaseRow[];
  enrolments: { id: string; course: string | null; courseCode: string | null; status: string; start: string | null; current: boolean }[];
  plans: { id: string; name: string; status: string; enrolmentId: string | null }[];
  wellbeing: { id: string; on: string; kind: string; status: string }[]; complaints: { id: string; on: string; kind: string; status: string; summary: string }[];
}
export interface WaitingRequest { ticketId: string; ref: string; studentId: string; student: string; studentNumber: string | null; studentEmail: string | null; areas: SupportArea[]; subject: string; at: string; openCases: number; messages: CaseMessage[] }
export interface Filters { from?: string; to?: string; student?: string; studentName?: string; course?: string; courseName?: string; area?: string; status?: string; staff?: string; staffName?: string; q?: string }
export interface Person { id: string; name: string; email: string }
export interface MyCase { id: string; caseNo: string; areas: SupportArea[]; raisedOn: string; status: "received" | "in_progress" | "closed"; outcome: string | null; closedOn: string | null; entries: { id: string; on: string; body: string; attachments: TicketAttachment[] }[]; tickets: string[] }

export interface ExportData { exportId: string; at: string; by: string; cases: CaseFull[] }
export const problem = (e: unknown, fallback = "That could not be done. Try again.") => (e instanceof Error && e.message ? e.message : fallback);
/** The fields of a case, as its form holds them. */
export interface CaseFields { areas: SupportArea[]; need: string; raisedOn: string; enrolmentId: string; paymentPlanId: string; wellbeingId: string; complianceCaseId: string; assignedTo: string; priority: Priority; followUpOn: string }
export const fieldsMissing = (v: CaseFields) => [v.areas.length ? "" : "an area", v.need.trim().length >= 3 ? "" : "the support need"];

const MEL = rtoZone();
export const dayText = (d: string | null | undefined) => (d ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "");
export const timeText = (d: string | null | undefined) => (d ? new Date(d).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: MEL }) : "");
export const melbourneToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: MEL }).format(new Date());

const FIELD: Record<string, string> = { areas: "Area", need: "Support need", raised_on: "Date raised", priority: "Priority", follow_up_on: "Follow-up date", enrolment_id: "Qualification", payment_plan_id: "Payment plan", wellbeing_id: "Wellbeing record", compliance_case_id: "Complaint or appeal",
  assigned_name: "Assigned to", status: "Status", outcome: "Outcome", outcome_shared: "Outcome shared with the student", closed_on: "Closed", body: "Words", entry_on: "Date", shared: "Shared with the student", subject: "Communication" };
const ONLY_NAMED = new Set(["enrolment_id", "payment_plan_id", "wellbeing_id", "compliance_case_id"]);
const word = (key: string, v: unknown): string => {
  if (v === null || v === undefined || v === "") return "nothing";
  if (Array.isArray(v)) return areasText(v as SupportArea[]);
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (/_on$/.test(key)) return dayText(String(v));
  if (key === "status") return STATUS_WORD[v as CaseStatus] ?? String(v);
  if (key === "priority") return PRIORITY_WORD[v as Priority] ?? String(v);
  return String(v);
};
/** What a step of the history changed, line by line. */
export const changeLines = (h: CaseHistory): string[] => Object.entries(h.changes).map(([k, v]) => {
  const name = FIELD[k] ?? k.replace(/_/g, " ");
  if (ONLY_NAMED.has(k)) return `${name}: ${v.new ? (v.old ? "changed" : "linked") : "taken off"}`;
  return v.old === null || v.old === undefined ? `${name}: ${word(k, v.new)}` : `${name}: from ${word(k, v.old)} to ${word(k, v.new)}`;
});
/** The filters of a list or an export in words; "All cases" when there are none. */
export function filterWords(f: Filters): string {
  const out = [f.from || f.to ? `Raised ${f.from && f.to ? `${dayText(f.from)} to ${dayText(f.to)}` : f.from ? `from ${dayText(f.from)}` : `up to ${dayText(f.to)}`}` : "", f.student ? `Student: ${f.studentName ?? "one student"}` : "", f.course ? `Course: ${f.courseName ?? f.course}` : "",
    f.area ? `Area: ${AREA_LABEL[f.area as SupportArea]}` : "", f.status ? `Status: ${f.status === "open" ? "All open" : STATUS_WORD[f.status as CaseStatus]}` : "", f.staff ? `Staff member: ${f.staff === "none" ? "Nobody" : f.staffName ?? "one person"}` : "", f.q?.trim() ? `Search: ${f.q.trim()}` : ""].filter(Boolean);
  return out.length ? out.join("; ") : "All cases";
}

/** The columns of the register in an export. */
export const EXPORT_COLUMNS: { label: string; width: number; value: (c: CaseFull) => string }[] = [
  { label: "Case", width: 13, value: (c) => c.caseNo }, { label: "Student", width: 24, value: (c) => c.student }, { label: "Student ID", width: 14, value: (c) => c.studentNumber ?? "" },
  { label: "Course", width: 32, value: (c) => [c.courseCode, c.course].filter(Boolean).join(" ") }, { label: "Qualification", width: 22, value: (c) => [c.qualificationStatus, c.qualificationStart ? `starts ${dayText(c.qualificationStart)}` : ""].filter(Boolean).join(", ") },
  { label: "Area", width: 22, value: (c) => areasText(c.areas) }, { label: "How raised", width: 16, value: (c) => RAISED[c.raisedHow] ?? c.raisedHow }, { label: "Date raised", width: 13, value: (c) => dayText(c.raisedOn) },
  { label: "Support need", width: 44, value: (c) => c.need }, { label: "Staff member", width: 20, value: (c) => c.assignedName ?? "" }, { label: "Priority", width: 10, value: (c) => PRIORITY_WORD[c.priority] },
  { label: "Support provided", width: 60, value: (c) => c.entries.filter((e) => e.kind === "support" && !e.replaced).map((e) => `${dayText(e.on)} (${e.by ?? "Staff"}): ${e.body}`).join("\n") },
  { label: "Follow-up", width: 13, value: (c) => dayText(c.followUpOn) }, { label: "Status", width: 14, value: (c) => STATUS_WORD[c.status] }, { label: "Outcome", width: 40, value: (c) => c.outcome ?? "" }, { label: "Closed", width: 13, value: (c) => dayText(c.closedOn) },
  { label: "Payment plan", width: 22, value: (c) => c.paymentPlan ?? "" }, { label: "Communications", width: 40, value: (c) => c.links.filter((l) => !l.removedAt).map((l) => `${dayText(l.at)} ${l.ref ?? SOURCE_WORD[l.source]}: ${l.subject}`).join("\n") },
  { label: "Files", width: 30, value: (c) => c.entries.filter((e) => !e.replaced).flatMap((e) => e.attachments.map((a) => a.name)).join(", ") },
];
export function saveFile(file: Blob | Uint8Array, name: string): void {
  const url = URL.createObjectURL(file instanceof Blob ? file : new Blob([new Uint8Array(file)], { type: "application/pdf" })), a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
/** A cell that starts like a formula is kept as words. */
const plain = (v: string) => (/^[=+\-@\t]/.test(v) ? `'${v}` : v).slice(0, 32_000);
/** The register as an Excel workbook: the cases, their full history, and what was exported (filters, date, who). */
export async function registerWorkbook(data: ExportData, filters: Filters): Promise<Blob> {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  const head = (labels: string[]) => labels.map((value) => ({ value, fontWeight: "bold" as const }));
  const text = (v: string) => (v ? { type: String, value: plain(v), wrap: true, alignVertical: "top" as const } : null);
  return writeXlsxFile([
    { sheet: "Student Support Register", stickyRowsCount: 1, columns: EXPORT_COLUMNS.map((c) => ({ width: c.width })), data: [head(EXPORT_COLUMNS.map((c) => c.label)), ...data.cases.map((c) => EXPORT_COLUMNS.map((col) => text(col.value(c))))] },
    { sheet: "History", stickyRowsCount: 1, columns: [13, 24, 22, 26, 60, 40, 22].map((width) => ({ width })), data: [head(["Case", "Student", "When", "What", "Changes", "Reason", "Who"]), ...data.cases.flatMap((c) => c.history.map((h) => [c.caseNo, c.student, timeText(h.at), h.action, changeLines(h).join("\n"), h.reason ?? "", h.by ?? ""].map(text)))] },
    { sheet: "About this export", columns: [{ width: 20 }, { width: 80 }], data: [["Register", "Student Support Register"], ["Filters", filterWords(filters)], ["Cases", String(data.cases.length)], ["Created", brandText(`${timeText(data.at)} (Melbourne)`)], ["Created by", data.by], ["Export number", data.exportId]].map(([a, b]) => [{ value: a, fontWeight: "bold" as const }, text(b)]) },
  ]).toBlob();
}
