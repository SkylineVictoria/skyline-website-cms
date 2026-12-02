/** Assessment Management in the CMS: shapes the `asm_admin` RPC returns (camelCase) and small helpers. */
import { asmAdmin } from "@/lib/assessment/api";
import type { UnitMapping } from "@/lib/assessment/types";
import { ruleObject } from "@/lib/businessRules";

export { asmAdmin };

export interface AssessmentRow {
  id: string; courseId: string; courseName: string; unitId: string | null; unitCode: string | null; unitName: string | null; code: string | null; title: string; description: string;
  isTemplate: boolean; archivedAt: string | null; updatedAt: string; currentVersionNo: number | null; currentVersionStatus: string | null; hasDraft: boolean; assignments: number;
}
export interface UnitElement { id: string; kind: string; parentId: string | null; code: string; text: string; sort: number; isActive?: boolean }
export interface VersionSummary { id: string; versionNo: number; status: "draft" | "published" | "retired"; publishedAt: string | null; checksum: string | null; createdAt: string; assignments: number; attempts: number }
export interface AssignmentRow {
  onlyStudent?: { id: string; name: string } | null;
  id: string; assessmentId: string; versionId: string; batchId: string; batchName: string; intakeId: string; intake: string; courseId: string; courseName: string; assessmentTitle: string; assessmentCode: string | null;
  unitId: string | null; unitCode: string | null; unitName: string | null; versionNo: number; availableFrom: string; dueAt: string; lateUntil: string | null; status: "open" | "closed" | "cancelled";
  reassignRule: "follow_master" | "keep"; notes: string; trainers: { staffId: string; name: string; source: "batch" | "assignment" }[];
  events: { id: string; kind: string; title: string; startsAt: string; endsAt: string | null; roomId: string | null; trainerStaffId: string | null; notes: string }[]; eligibleCount: number;
  toMark?: number; submitted?: number; final?: number;
  /** CONTINUOUS-ENROLMENT 6.3: set when assigned to a unit batch (one unit's delivery) instead of an intake. */
  unitBatchId?: string | null; unitBatch?: { id: string; name: string; startDate: string; endDate: string; type: string } | null;
}
/** A unit batch the assessment can be assigned to (asm_unit_batches). */
// rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): an assessment is assigned to a unit batch or an intake; fixed, no configurable value.
export interface UnitBatchOption { id: string; name: string; type: string; startDate: string; endDate: string; status: string; load: "coe" | "voe" | null; students: number; trainer: string | null }
export interface AssessmentDetail {
  id: string; courseId: string; unitId: string | null; code: string | null; title: string; description: string; isTemplate: boolean; settingsOverride: Record<string, unknown>; archivedAt: string | null;
  currentVersionId: string | null; updatedAt: string; effectiveSettings: Record<string, unknown>;
  /** The draft (else the published version): whether its workbook PDF template is saved and how many questions it has, and its unit mapping. */
  editing: { versionId: string; versionNo: number; status: string; updatedAt: string; hasTemplate: boolean; questions: number; mappings: UnitMapping[] } | null;
  versions: VersionSummary[]; elements: UnitElement[]; assignments: AssignmentRow[];
}
/** ASM-END-DATE-RESET: attemptNo is numbered within its round (1..max after each reset); absoluteAttemptNo is the stored number. */
export interface AttemptChip { id: string; attemptNo: number; state: string; outcome: string | null; submittedAt: string | null; dueAt: string | null; receiptNo?: string | null; absoluteAttemptNo?: number; round?: number; removed?: boolean;
  /** ASM-VOID-RESET-REASONS: why a voided attempt was voided, the Reset that came after it, and whether it counts towards the limit. */
  voidReason?: string | null; voidedAt?: string | null; reset?: AttemptResetInfo | null; counted?: boolean }
export interface AttemptResetInfo { mode: "keep" | "remove"; reason: string; at: string; afterAttemptNo: number; by: string | null }
// rule-policy: technical asm-void-reset-reasons ASM-VOID-RESET-REASONS (owner 2026-12-02): suggested wording for a void / Reset reason; any reason of 3+ characters is accepted.
export const ATTEMPT_REASON_PRESETS = ["Technical fault", "Re-enrolment", "Appeal upheld"] as const;
/** Why an attempt does not count towards the attempt limit, for staff screens (null when it counts). */
export function notCountedLine(t: { state: string; voidReason?: string | null; reset?: AttemptResetInfo | null }): string | null {
  if (t.state === "void") return `Voided${t.voidReason ? `: ${t.voidReason}` : ""} (does not count)`;
  if (t.reset) return `Before the Reset${t.reset.by ? ` by ${t.reset.by}` : ""}: ${t.reset.reason} (does not count)`;
  return null;
}
export interface AttemptReset { id: string; afterAttemptNo: number; mode: "keep" | "remove"; at: string; by: string | null; attempts: number; hardDeleted: boolean; reason?: string }
// rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no value of its own.
export interface AssignmentStudent { studentId: string; name: string; email: string; dueAt: string; excluded: boolean; addedManually: boolean; note: string; attempts: AttemptChip[]; endAt?: string | null; extensionNeeded?: boolean; resets?: AttemptReset[]; availableFrom?: string | null; override?: boolean; overrideReason?: string | null; officeUse?: import("@/pages/admin/lib/officeUse").OfficeUseRow | null }
/** asm_admin assignment_attempt_reset_preview: what a reset would touch, or why it is refused. */
export interface ResetPreview { blocked: string | null; testStudent: boolean; maxAttempts: number; attempts: number; roundAttempts: number; files: number; endAt: string | null; resets: AttemptReset[] }
export interface PendingRow { attemptId: string; assignmentId: string; studentId: string; studentName: string; attemptNo: number; state: string; submittedAt: string; assessmentTitle: string; batchName: string; unitCode?: string | null; receiptNo?: string | null; dueAt?: string | null }
export interface Overview { assignments: number; eligible: number; notStarted: number; draft: number; submitted: number; returned: number; final: number; overdue: number; reassessmentsOpen: number; pendingMarking: PendingRow[] }
export interface StaffOption { id: string; name: string; email: string; isTrainer: boolean }
export interface BatchOption { id: string; name: string; intakeId: string; intake: string; courseId: string; courseName: string; students: number; isActive: boolean }
export interface Settings {
  id: string; tenant_id: string | null; max_attempts: number; reassessment_days: number; late_submission: "allow" | "block"; rollup_rule: "all_satisfactory" | "assessor_only"; due_soon_days: number;
  declaration_text: string; instructions: string; evidence_max_mb: number; evidence_allowed_types: string[]; require_trainer_role: boolean;
}
export interface OutcomeRow { id: string; studentId: string; studentName: string; unitId: string; unitCode: string; unitName: string; assessmentId: string | null; batchId: string | null; outcome: "C" | "NYC"; signedName: string; signedRole: string; signedAt: string; notes: string; supersedesId: string | null; current: boolean }
export interface AuditRow { id: number; actor: string | null; role: string; action: string; targetType: string; targetId: string; detail: Record<string, unknown>; at: string }
export interface BankRow { id: string; title: string; tags: string[]; type: string; unitId: string | null; courseId: string | null; versionNo: number; updatedAt: string }
export interface Coverage { versionId: string; unitId: string | null; elements: (UnitElement & { mapped: { questionId: string; criterionId: string | null }[] })[]; gaps: UnitElement[]; unmappedQuestions: string[] }

export const ELEMENT_KINDS: { id: string; label: string; short: string }[] = [
  { id: "element", label: "Element", short: "E" }, { id: "performance_criterion", label: "Performance criterion", short: "PC" },
  { id: "performance_evidence", label: "Performance evidence", short: "PE" }, { id: "knowledge_evidence", label: "Knowledge evidence", short: "KE" },
  { id: "assessment_condition", label: "Assessment condition", short: "AC" }, { id: "foundation_skill", label: "Foundation skill", short: "FS" },
];
export const kindShort = (k: string) => ELEMENT_KINDS.find((x) => x.id === k)?.short ?? k;

/** Rows to a CSV download (the reports tab). */
export function downloadCsv(name: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => { const s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
export function downloadJson(name: string, value: unknown) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" })); a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

/** The maximum attempts an administrator may enter (Business Rules assessment.attempts_allowed_range; the database checks it too). */
export function attemptsRange(): { minimum: number; maximum: number } {
  const r = ruleObject("assessment.attempts_allowed_range", { minimum: 1, maximum: 10 });
  const minimum = Math.min(10, Math.max(1, Number(r.minimum) || 1));
  return { minimum, maximum: Math.max(minimum, Math.min(10, Number(r.maximum) || 10)) };
}
