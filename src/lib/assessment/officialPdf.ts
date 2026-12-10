/**
 * OFFICIAL-PDF-DOWNLOAD (owner 2026-12-02) + ONE-RENDERER (owner 2026-12-02): every place an attempt's workbook PDF is viewed or
 * downloaded (the student's "Show my workbook" and "Download the official PDF", the admin attempt drawer, the assessment's Students
 * list, the Qualification record) goes through attemptPdf, so they always show the same file:
 * - Final attempt: the official stored copy, newest first (the office-use copy once office use is done, else an acknowledged copy made
 *   before 2026-12-02, else the sign-off copy), named by its SHA-256. Earlier copies stay stored but are never the default.
 *   Office use done but its copy never stored: staff screens store it once (the same renderer) and use it; the student's screen draws
 *   it live with the same placement (never the sign-off copy without office use).
 * - Returned (Not Yet Satisfactory) attempt, or nothing stored: drawn live on its workbook (answers, marks, signatures).
 * The live drawing (buildStampedPdf) stamps office use into the workbook's own boxes (no attempt-history page: the history stays on
 * staff screens); the separate office-use page only for a workbook with no office-use box found.
 */
import { buildStampedPdf, downloadOutput, ensureOfficeUseCopy, loadPdfAttempt, reissueOfficeUseCopy } from "@/lib/assessment/pdfTemplate/api";
import type { PdfBundle, StoredPdf } from "@/lib/assessment/pdfTemplate/output";

export const OFFICIAL_ORDER: NonNullable<StoredPdf["kind"]>[] = ["office_use", "acknowledged", "final"];

/** The official stored copy of an attempt: office use, else acknowledged, else sign-off; of one kind the newest (highest revision). */
export function officialOutput(outputs: StoredPdf[] | undefined): StoredPdf | null {
  for (const kind of OFFICIAL_ORDER) {
    const o = (outputs ?? []).filter((x) => (x.kind ?? "final") === kind).sort((a, b) => (b.revision ?? 1) - (a.revision ?? 1))[0];
    if (o) return o;
  }
  return null;
}

const current = (b: PdfBundle) => b.attempts.find((x) => x.attemptNo === b.attemptNo) ?? null;

export interface AttemptPdf { bytes: Uint8Array; stored: StoredPdf | null; bundle: PdfBundle }

/** The one renderer: the attempt's PDF as described above. `store` (staff screens): store a missing office-use copy first. */
export async function attemptPdf(bundle: PdfBundle, opts: { store?: boolean } = {}): Promise<AttemptPdf> {
  let b = bundle;
  let a = current(b);
  if (!a) throw new Error("The attempt did not load.");
  if (a.state === "final") {
    const missingOfficeCopy = !!b.officeUse && !(a.outputs ?? []).some((o) => o.kind === "office_use");
    if (missingOfficeCopy && opts.store) {
      try { if (await ensureOfficeUseCopy(b)) { b = (await loadPdfAttempt(a.id)) ?? b; a = current(b) ?? a; } } catch { /* drawn live below */ }
    }
    // ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): dates corrected after the stored copy: staff screens store the next revision first
    // (the old copies stay); until it is stored the PDF is drawn live with the corrected dates
    if (b.officeUse?.copyDue && opts.store && !missingOfficeCopy) {
      try { await reissueOfficeUseCopy(b, `Dates corrected: ${b.officeUse.copyDue.reason ?? ""}`.trim()); b = (await loadPdfAttempt(a.id)) ?? b; a = current(b) ?? a; } catch { /* drawn live below */ }
    }
    const stillMissing = !!b.officeUse && (!(a.outputs ?? []).some((o) => o.kind === "office_use") || !!b.officeUse.copyDue);
    const out = stillMissing ? null : officialOutput(a.outputs);
    if (out) return { bytes: await downloadOutput(out.path), stored: out, bundle: b };
  }
  return { bytes: await buildStampedPdf(b, { trainer: a.state === "returned" || a.state === "final" }), stored: null, bundle: b };
}

export function savePdf(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes.slice()], { type: "application/pdf" }));
  const link = document.createElement("a"); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export interface DownloadedPdf { kind: "official" | "attempt"; storedKind: StoredPdf["kind"] | null; sha256: string | null }

/** Staff download (Students list, Qualification record, attempt drawer): attemptPdf, saved under a readable name. */
export async function downloadAttemptPdf(attemptId: string, fileStem: string): Promise<DownloadedPdf> {
  const bundle = await loadPdfAttempt(attemptId);
  if (!bundle) throw new Error("This attempt has no workbook PDF.");
  const a = current(bundle);
  if (!a) throw new Error("The attempt did not load.");
  if (a.state !== "final" && a.state !== "returned") throw new Error("Only a marked attempt has a PDF to download.");
  const r = await attemptPdf(bundle, { store: true });
  savePdf(r.bytes, `${fileStem}-attempt-${a.attemptNo}${a.state === "final" ? "-official" : ""}.pdf`);
  return r.stored ? { kind: "official", storedKind: r.stored.kind ?? "final", sha256: r.stored.pdfSha256 } : { kind: a.state === "final" ? "official" : "attempt", storedKind: null, sha256: null };
}
