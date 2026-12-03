/**
 * ASM-EXTENSION-SHOW (owner, 2026-12-03: "when an assessment assignment's due date is extended for a student, show the extension on the
 * student's profile in that unit's row, next to the unit start / end dates, with the reason on hover; also on the Assignments tab").
 * Staff screens only; the PDF does not change. No configurable value: an extension is read from the rows the database already keeps.
 *
 * An extension is a student's due date later than the one they would have had:
 *   - a Qualification row (assessments from the Qualification): the dates were overridden for the student and the due day is after the
 *     unit's end (their own unit dates, else the master calendar's), which is where an un-overridden due date sits;
 *   - an older batch / intake assignment: the student's own due date is after the assignment's.
 * Pure (no Supabase client), so the offline tests load it.
 */
import { institutionTimeZone } from "../../../supabase/functions/_shared/time-zone";

export interface ExtensionSource {
  unitId: string;
  title: string;
  /** The student's own due date (timestamptz), or null. */
  dueAt: string | null;
  /** The assignment's due date (timestamptz), or null. */
  assignmentDueAt: string | null;
  fromQualification: boolean;
  override: boolean;
  reason: string | null;
  /** The unit's end for this student as the Qualification row was dated (own unit dates, else master), when known. */
  unitEnd?: string | null;
}

export interface Extension { unitId: string; title: string; dueAt: string; dueDay: string; reason: string | null }

/** A timestamptz as the institution's calendar day (yyyy-mm-dd). */
export function institutionDay(at: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: institutionTimeZone(), year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
}

/** dd/mm/yyyy for a yyyy-mm-dd day. */
export const ddmmyyyy = (day: string): string => { const [y, m, d] = day.slice(0, 10).split("-"); return `${d}/${m}/${y}`; };

/** The extension this row gives, or null. `unitEnd` (yyyy-mm-dd) is the unit's end for this student (own dates, else master). */
export function extensionOf(row: ExtensionSource, unitEnd: string | null | undefined): Extension | null {
  if (!row.dueAt) return null;
  const dueDay = institutionDay(row.dueAt);
  // rule-policy: technical asm-extension-show ASM-EXTENSION-SHOW (owner 2026-12-03): an extension is read from the dates the database keeps; no configurable value.
  const extended = row.fromQualification
    ? row.override && !!(row.unitEnd ?? unitEnd) && dueDay > (row.unitEnd ?? unitEnd)!.slice(0, 10)
    : !!row.assignmentDueAt && new Date(row.dueAt).getTime() > new Date(row.assignmentDueAt).getTime();
  return extended ? { unitId: row.unitId, title: row.title, dueAt: row.dueAt, dueDay, reason: row.reason?.trim() || null } : null;
}

/** The latest extension for a unit (a unit can have more than one assessment), or null. */
export function unitExtension(rows: ExtensionSource[], unitId: string, unitEnd: string | null | undefined): Extension | null {
  return rows.filter((r) => r.unitId === unitId).map((r) => extensionOf(r, unitEnd)).filter((e): e is Extension => !!e)
    // rule-policy: technical asm-extension-show ASM-EXTENSION-SHOW (owner 2026-12-03): an extension is read from the dates the database keeps; no configurable value.
    .sort((a, b) => b.dueAt.localeCompare(a.dueAt))[0] ?? null;
}

/** "Assessment extended to dd/mm/yyyy" and its hover text (the reason, with the assessment when the unit has several). */
export function extensionLabel(e: Extension, withTitle = false): { text: string; hover: string } {
  const hover = [withTitle ? e.title : "", e.reason ? `Reason: ${e.reason}` : "No reason recorded"].filter(Boolean).join(" · ");
  // rule-policy: technical asm-extension-show ASM-EXTENSION-SHOW (owner 2026-12-03): an extension is read from the dates the database keeps; no configurable value.
  return { text: `Assessment extended to ${ddmmyyyy(e.dueDay)}`, hover };
}
