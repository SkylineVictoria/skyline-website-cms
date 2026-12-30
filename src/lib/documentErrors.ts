// DOCUMENT-GONE (owner 2026-12-22, PRISMS-SECURITY message 3 item 5: "Show a clear message such as 'This document is no longer
// available' instead of error 500"): the database answers "not found" (P0002, which the API sends as HTTP 500) when a document was
// replaced or removed, or is not the caller's to read. The screens that open a document show one plain message instead.
/** The message a person sees when a document cannot be opened any more. */
import { brandText } from "./brandText";
export const DOCUMENT_GONE = brandText("This document is no longer available. It may have been replaced or removed; ask SLIT if you need a copy.");

/** The database functions that read one stored document or file (each answers P0002 when it is not there for the caller). */
export const DOCUMENT_READERS = new Set([
  "qualification_document_get", "induction_document", "student_invoice_document", "payment_receipt_document",
  "agency_onboarding_file", "agency_onboarding_attachment_file", "agency_onboarding_revision_file",
]);

/** The error to throw for a failed database call: a document reader's "not found" becomes DOCUMENT_GONE (the code is kept). */
export function documentError(fn: string, error: { code?: string; message?: string } | null | undefined, fallback = "Something went wrong. Please try again."): Error & { code?: string } {
  const gone = DOCUMENT_READERS.has(fn) && error?.code === "P0002";
  return Object.assign(new Error(gone ? DOCUMENT_GONE : error?.message || fallback), { code: error?.code });
}
