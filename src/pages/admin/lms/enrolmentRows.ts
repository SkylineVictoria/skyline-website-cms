// The Qualification / Enrolment list rows (enrolments_workspace merged with the Qualifications list) and the task filters, shared by the
// enrolment workspace and the merged Students list (STUDENTS-ONE-LIST, 2026-12-02).
import type { QualificationRow } from "@/lib/qualification";

export interface Row {
  id: string; status: string; label: string; type: string; studentId: string; studentName: string | null; studentNumber: string | null; email: string | null; usi: string | null;
  courseId: string; courseCode: string | null; courseName: string | null; homeCohortId: string | null; homeCohort: string | null; startDate: string | null; expectedEnd: string | null;
  agentId: string | null; agentName: string | null; applicationId: string | null; applicationReference: string | null; openTasks: number; problems: number; unitsDone: number; unitsTotal: number;
  qualification?: QualificationRow;
  onCatchUp?: boolean; pause?: { kind: "suspension" | "deferral"; start: string; expectedReturn: string | null } | null; outsidePending?: number;
}

export const TASK_FILTERS = [
  { id: "place", kind: "place_manually", label: "Needs placement" },
  { id: "prisms", kind: "prisms_report", label: "PRISMS to report" },
] as const;

// Both APIs return intake_enrolments IDs. The Qualifications list also includes archived records.
export function mergeEnrolmentRows(enrolments: Row[], qualifications: QualificationRow[]): Row[] {
  const rows = new Map(enrolments.map((row) => [row.id, row]));
  for (const qualification of qualifications) {
    const existing = rows.get(qualification.id);
    rows.set(qualification.id, existing ? { ...existing, qualification } : {
      ...qualification, email: null, usi: null, homeCohortId: null, homeCohort: null, expectedEnd: qualification.endDate, agentId: null, agentName: null,
      problems: 0, unitsDone: 0, unitsTotal: 0, qualification,
    });
  }
  return [...rows.values()].sort((a, b) => (a.studentName ?? "").localeCompare(b.studentName ?? ""));
}
