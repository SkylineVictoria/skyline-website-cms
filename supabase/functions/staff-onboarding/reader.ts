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
// TRAINER-TAE-REQUIRED (owner 2026-12-20): a trainer's TAE certificate is read the same way.
export const STAFF_CODES_CATEGORIES: readonly string[] = ["Academic", "TAE"];
export const staffDocumentReadForCodes = (category: string): boolean => STAFF_CODES_CATEGORIES.includes(category);
export const staffDocumentIsRead = (category: string): boolean => Boolean(STAFF_READER_CATEGORY[category]) || staffDocumentReadForCodes(category);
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
