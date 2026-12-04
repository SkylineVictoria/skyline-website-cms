/**
 * UPLOAD-FIRST Add assessment (owner 2026-11-26): the workbook PDF chosen in the Add assessment dialog, handed to the new assessment's
 * PDF template tab, which uploads it, finds its fields and runs the unit check as if it had been chosen there. Kept in memory only
 * (one page session): after a reload the tab simply asks for the PDF again.
 * ASM-FILE-WORKBOOK (owner 2026-12-04: "When an assessment is created from a file (or a file is linked to one), that PDF must become
 * its workbook automatically"): a unit document's stored PDF is handed over the same way with autoSave, so the tab saves the reading
 * on the draft at once when nothing waits for a person (unit check, template problems); otherwise it stays on screen to finish.
 */
export type PendingWorkbook = { file: File; autoSave: boolean };
const pending = new Map<string, PendingWorkbook>();

export function setPendingWorkbook(assessmentId: string, file: File, options: { autoSave?: boolean } = {}): void {
  pending.set(assessmentId, { file, autoSave: options.autoSave === true });
}

/** The workbook waiting for this assessment, taken once (null when none). */
export function takePendingWorkbook(assessmentId: string): PendingWorkbook | null {
  const item = pending.get(assessmentId) ?? null;
  pending.delete(assessmentId);
  return item;
}
