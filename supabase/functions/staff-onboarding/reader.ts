// The staff document reader (moved here from the deleted staff-document-extract function, HR-02d2; it only runs through the
// onboarding link). Reads one staff document and records the result. Runtime-neutral (no Deno globals) so the offline tests run
// it with the shared deterministic mock provider. It reuses the student flow's provider adapters and envelope (supabase/functions/
// _shared/document-extraction) but none of its job queue: a staff document is read once, in-process, and the outcome goes to
// hr.staff_documents through a port. portal-document-extract and its lease fencing are not involved.
import { buildExtractionEnvelope, isSupportedDocument, type DocumentExtractionProvider, type ExtractionCategory } from "../_shared/document-extraction/contract.ts";
import { isLocalSupabaseUrl } from "../_shared/captcha.ts";

const OPENAI_ORIGIN = "https://api.openai.com";

/** LAB ONLY: EF_OPENAI_API_URL sends the reader's OpenAI calls to a mock, and only when SUPABASE_URL is local; otherwise plain fetch. */
export function readerFetch(env: Record<string, string | undefined>, doFetch: typeof fetch = fetch): typeof fetch {
  const base = (env.EF_OPENAI_API_URL ?? "").trim().replace(/\/+$/, "");
  if (!base || !isLocalSupabaseUrl(env.SUPABASE_URL ?? "")) return doFetch;
  return ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    return doFetch(url.startsWith(`${OPENAI_ORIGIN}/`) ? base + url.slice(OPENAI_ORIGIN.length) : url, init);
  }) as typeof fetch;
}

/** hr.staff_documents.category -> the reader's document category. */
export const STAFF_READER_CATEGORY: Record<string, ExtractionCategory> = {
  Passport: "Passport", Visa: "Visa", English: "English Test", "Driving Licence": "Driving Licence",
};

export const STAFF_MAX_BYTES = 10 * 1024 * 1024;

/** TRAINER-QUALIFICATIONS-READ (owner 2026-12-19): academic records are read for their training codes only (the database matches them
 *  to a trainer's courses). rule-policy: technical trainer-qualifications-read 2026-12-19 owner (TRAINER-QUALIFICATIONS-READ): no configurable value. */
export const STAFF_CODES_CATEGORY = "Academic";
/** TRAINER-MATRIX (owner 2026-12-21): a trainer's Other files are read for a trainer matrix (the database marks only a trainer's as waiting).
 *  rule-policy: technical trainer-matrix 2026-12-21 owner (TRAINER-MATRIX): no configurable value. */
export const STAFF_MATRIX_CATEGORY = "Other";
export const staffDocumentIsRead = (category: string): boolean => Boolean(STAFF_READER_CATEGORY[category]) || category === STAFF_CODES_CATEGORY || category === STAFF_MATRIX_CATEGORY;
export type TrainerMatrixReader = (file: { bytes: Uint8Array; mime: string; filename: string }) => Promise<{ ok: true; isMatrix: boolean; units: string[] } | { ok: false; message: string }>;

/** Reads whether an Other file is a trainer matrix and its unit codes (extracted.trainer_matrix Yes / No, extracted.matrix_units). */
export async function runStaffMatrixReading(doc: StaffDocument, reader: TrainerMatrixReader, port: StaffExtractionPort): Promise<StaffExtractionStatus> {
  await port.apply("processing", {});
  const bytes = await port.download().catch(() => null);
  if (!bytes) { await port.apply("failed", {}, "The uploaded file could not be found. Upload it again."); return "failed"; }
  if (!bytes.length || bytes.length > STAFF_MAX_BYTES || !isSupportedDocument(bytes, doc.mimeType, doc.filename)) {
    await port.apply("failed", {}, "Only a PDF, JPG or PNG no larger than 10 MB can be read."); return "failed";
  }
  const outcome = await reader({ bytes, mime: doc.mimeType, filename: doc.filename });
  if (!outcome.ok) { await port.apply("failed", {}, outcome.message); return "failed"; }
  await port.apply("done", outcome.isMatrix ? { trainer_matrix: "Yes", matrix_units: outcome.units.join(", ") } : { trainer_matrix: "No" });
  return "done";
}
export type TrainingCodeReader = (file: { bytes: Uint8Array; mime: string; filename: string }) => Promise<{ ok: true; codes: string[] } | { ok: false; message: string }>;

/** Reads the training codes of an academic record; the outcome goes through the same port (extracted.training_codes). */
export async function runStaffCodesReading(doc: StaffDocument, reader: TrainingCodeReader, port: StaffExtractionPort): Promise<StaffExtractionStatus> {
  await port.apply("processing", {});
  const bytes = await port.download().catch(() => null);
  if (!bytes) { await port.apply("failed", {}, "The uploaded file could not be found. Upload it again."); return "failed"; }
  if (!bytes.length || bytes.length > STAFF_MAX_BYTES || !isSupportedDocument(bytes, doc.mimeType, doc.filename)) {
    await port.apply("failed", {}, "The document must be a valid PDF, JPG or PNG no larger than 10 MB."); return "failed";
  }
  const outcome = await reader({ bytes, mime: doc.mimeType, filename: doc.filename });
  if (!outcome.ok) { await port.apply("failed", {}, outcome.message); return "failed"; }
  await port.apply("done", { training_codes: outcome.codes.join(", ") });
  return "done";
}

export interface StaffDocument { id: string; category: string; filename: string; mimeType: string }
export type StaffExtractionStatus = "processing" | "done" | "no_fields" | "failed" | "unavailable";

export interface StaffExtractionPort {
  /** Records the outcome (hr_staff_document_apply_extraction). Only status "done" fills empty profile fields. */
  apply(status: StaffExtractionStatus, extracted: Record<string, string>, error?: string): Promise<void>;
  /** The private file's bytes, or null when it is no longer there. */
  download(): Promise<Uint8Array | null>;
}

export async function runStaffExtraction(doc: StaffDocument, provider: DocumentExtractionProvider | null, port: StaffExtractionPort, signal: AbortSignal = new AbortController().signal): Promise<StaffExtractionStatus> {
  const category = STAFF_READER_CATEGORY[doc.category];
  if (!category) { await port.apply("failed", {}, "This document type cannot be read automatically."); return "failed"; }
  if (!provider) { await port.apply("unavailable", {}, "Automatic reading is not switched on. Enter your details yourself."); return "unavailable"; }
  await port.apply("processing", {});
  const bytes = await port.download().catch(() => null);
  if (!bytes) { await port.apply("failed", {}, "The uploaded file could not be found. Upload it again."); return "failed"; }
  if (!bytes.length || bytes.length > STAFF_MAX_BYTES || !isSupportedDocument(bytes, doc.mimeType, doc.filename)) {
    await port.apply("failed", {}, "The document must be a valid PDF, JPG or PNG no larger than 10 MB."); return "failed";
  }
  const outcome = await provider.extract({ bytes, mimeType: doc.mimeType, filename: doc.filename, category, jobId: doc.id, attempt: 1, signal });
  if (!outcome.ok) { await port.apply("failed", {}, outcome.message); return "failed"; }
  // A wrong kind of document is kept as an outcome but never fills anything (the envelope empties it).
  const envelope = buildExtractionEnvelope(provider, outcome, new Date().toISOString());
  const status: StaffExtractionStatus = envelope.status === "unreviewed" ? "done" : "no_fields";
  await port.apply(status, envelope.extracted, envelope.source.categoryMismatch ? "This does not look like the document type you chose." : undefined);
  return status;
}
