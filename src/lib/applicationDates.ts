// APPLICATION-DATES (owner 2026-12-16): an Admin or RTO Manager corrects the dates on an application (submitted, offer issued, offer signed,
// CoE / VoE issued, the Qualification's start and end). Every check is in the database (application_date_edit); this module loads the Dates
// section, makes the stored documents that print the changed date again (applicationDatesRender.ts, only the dates differ) and saves.
// rule-policy: technical application-dates 2026-12-16 owner (APPLICATION-DATES): client wrapper only; every rule is enforced in application_date_edit.
import { supabase } from "@/pages/admin/lib/supabase";
import type { ApplicationDetail } from "@/pages/agency/lib/portalApplications";

export type AppDateField = "submitted" | "offer_issued" | "offer_signed" | "coe_issued" | "qualification_start" | "qualification_end" | "induction";
export type DateReason = "correction" | "paper_enrolment" | "match_prisms";
export const DATE_REASONS: Record<DateReason, string> = {
  correction: "Correction",
  paper_enrolment: "Earlier paper enrolment",
  match_prisms: "Correct to match PRISMS",
};
export type AppDocKind = "offer_letter" | "signed_offer" | "payment_copy" | "application_form";
export const DOC_LABELS: Record<AppDocKind, string> = {
  offer_letter: "Offer letter",
  signed_offer: "Signed offer letter",
  payment_copy: "Offer letter with the payment confirmed",
  application_form: "Signed application form",
};
export interface AppDateDoc { document: AppDocKind; id: string | null; version?: number | null; sha256: string; label: string }
export interface AppDateRow {
  field: AppDateField; target: string | null; label: string; value: string | null;
  min?: string | null; max?: string | null; minLabel?: string | null; maxLabel?: string | null;
  editable: boolean; reasons?: DateReason[]; documents: AppDateDoc[]; note?: string | null; opensInduction?: boolean;
}
export interface AppDateLog {
  id: number; field: AppDateField; target: string | null; old: string | null; new: string; reasonKind: DateReason; reason: string; by: string | null; at: string;
  evidence: string | null; documents: Array<{ document: AppDocKind; versionId: string; old: string; new: string }>;
}
export interface AppDocVersion { id: string; document: AppDocKind; revision: number; sha256: string; replacedBy: string; changeId: number; at: string; bytes: number }
export interface ApplicationDates { canEdit: boolean; today: string; dates: AppDateRow[]; log: AppDateLog[]; versions: AppDocVersion[] }

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const applicationDates = (applicationId: string) => rpc<ApplicationDates>("application_dates_get", { p_application: applicationId });

const base64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
export const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** One correction: the documents that print the date are made again first (nothing is saved when one would change in more than its dates). */
export async function editApplicationDate(input: {
  application: ApplicationDetail; row: AppDateRow; value: string; reasonKind: DateReason; reason: string; evidence: File | null; onStep?: (step: string) => void;
}): Promise<ApplicationDates> {
  const { application, row, value } = input;
  let documents: Array<{ document: AppDocKind; base: string; content: string; values?: Record<string, string> }> = [];
  if (row.documents.length) {
    input.onStep?.("Making the documents again with the new date…");
    const { remakeDocuments } = await import("@/lib/applicationDatesRender");
    documents = (await remakeDocuments(application, row, value)).map((d) => ({ document: d.document, base: d.base, content: base64(d.bytes), values: d.values }));
  }
  input.onStep?.("Saving…");
  const evidence = input.evidence ? { name: input.evidence.name, content: base64(new Uint8Array(await input.evidence.arrayBuffer())) } : null;
  return rpc<ApplicationDates>("application_date_edit", {
    p_application: application.id, p_field: row.field, p_value: value, p_reason_kind: input.reasonKind, p_reason: input.reason,
    p_target: row.target, p_evidence: evidence, p_documents: documents,
  });
}

function save(name: string, mime: string, content: string) {
  const url = URL.createObjectURL(new Blob([fromBase64(content) as unknown as ArrayBuffer], { type: mime || "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url; link.download = name;
  document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** An earlier copy of a document (staff only). */
export async function downloadDocumentVersion(id: string) {
  const f = await rpc<{ fileName: string; mimeType: string; content: string }>("application_document_version_file", { p_id: id });
  save(f.fileName, f.mimeType, f.content);
}
/** The evidence attached to a change (staff only). */
export async function downloadDateEvidence(changeId: number) {
  const f = await rpc<{ fileName: string; mimeType: string; content: string }>("application_date_evidence", { p_change: changeId });
  save(f.fileName, f.mimeType, f.content);
}
