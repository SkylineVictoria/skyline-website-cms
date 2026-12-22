/**
 * CERT-OFFICIAL-COPY (owner 2026-12-22): the official PDF of an issued Certificate / Statement of Attainment. At issue it is built with the
 * default certificate template, its verification code and QR, stored in the private bucket "certificates" as <document id>/<sha256>.pdf and
 * logged (course_completion_file_record). A copy is never replaced: a new one is a new file with a reason. Downloads use the latest copy.
 */
import { supabase } from "@/pages/admin/lib/supabase";
import { certificatePdf, draftOfCertificate, listCertificateTemplates } from "@/lib/certificateTemplates";
import type { Completion } from "@/pages/CertificatePage";

export interface OfficialCopy { id: string; sha256: string; path: string; bytes: number; template_name: string | null; reason: string | null; created_at: string }

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
export const verifyUrlFor = (code: string) => `${window.location.origin}/verify/${code}`;

export async function verifyCodeOf(id: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("course_completion_verify_code", { p_id: id });
  if (error) throw new Error(error.message);
  return (data as string | null) ?? null;
}

/** The PDF of a document with the chosen template (else the default, else the first one), its verification code and QR. */
export async function buildDocumentPdf(c: Completion, chosenTemplate?: string | null): Promise<{ bytes: Uint8Array; templateId: string | null }> {
  const [templates, code] = await Promise.all([listCertificateTemplates(), verifyCodeOf(c.id)]);
  // rule-policy: technical cert-official-copy 2026-12-22 owner (CERT-OFFICIAL-COPY): part of the rule recorded in fixedRules.ts; no configurable value.
  const t = chosenTemplate ? templates.find((x) => x.id === chosenTemplate) : templates.find((x) => x.is_default) ?? templates[0];
  if (!t && chosenTemplate) throw new Error("The chosen certificate design is no longer available. Choose another one.");
  if (!t) throw new Error("There is no certificate template yet (Templates › Certificates).");
  const bytes = await certificatePdf({
    kind: c.kind, certificateNo: c.certificateNo, studentName: c.studentName, studentId: null, courseCode: c.courseCode, courseName: c.courseName,
    units: c.units, issuedAt: c.issuedAt, verifyUrl: code ? verifyUrlFor(code) : null, verifyCode: code,
  }, draftOfCertificate(t));
  return { bytes, templateId: t.id };
}

/** Builds, uploads and records the official copy. A later copy needs a reason (the database refuses one without). */
export async function storeOfficialCopy(c: Completion, reason?: string, chosenTemplate?: string | null): Promise<OfficialCopy> {
  const { bytes, templateId } = await buildDocumentPdf(c, chosenTemplate);
  const sha = hex(await crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer));
  const path = `${c.id}/${sha}.pdf`;
  const up = await supabase.storage.from("certificates").upload(path, new Blob([bytes as unknown as ArrayBuffer], { type: "application/pdf" }), { upsert: false, contentType: "application/pdf" });
  if (up.error && !/exists|duplicate/i.test(up.error.message)) throw new Error(`The PDF could not be stored: ${up.error.message}`);
  const { data, error } = await supabase.rpc("course_completion_file_record", { p_completion: c.id, p_sha256: sha, p_bytes: bytes.length, p_template: templateId, p_reason: reason ?? null });
  if (error) throw new Error(error.message);
  return data as OfficialCopy;
}

export async function officialCopies(completionId: string): Promise<OfficialCopy[]> {
  const { data } = await supabase.from("course_completion_files").select("id, sha256, path, bytes, template_name, reason, created_at")
    .eq("completion_id", completionId).order("created_at", { ascending: false });
  return (data ?? []) as OfficialCopy[];
}

const save = (blob: Blob, name: string) => {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = href; a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); window.setTimeout(() => URL.revokeObjectURL(href), 10_000);
};
export const fileNameOf = (c: Completion) => `${c.certificateNo.replace(/[^A-Za-z0-9-]/g, "")}-${c.kind}.pdf`;

/** Downloads the latest official copy; a document issued before copies were stored is built on the spot (same design and code). */
export async function downloadDocument(c: Completion): Promise<"official" | "built"> {
  const [latest] = await officialCopies(c.id);
  if (latest) {
    const { data, error } = await supabase.storage.from("certificates").download(latest.path);
    if (!error && data) { save(data, fileNameOf(c)); return "official"; }
  }
  const { bytes } = await buildDocumentPdf(c);
  save(new Blob([bytes as unknown as ArrayBuffer], { type: "application/pdf" }), fileNameOf(c));
  return "built";
}

/** CERT-PORTAL-PREVIEW (owner 2026-12-22): the document's PDF to show on screen: the latest official copy, else (staff) built now. */
export async function documentPdfBlob(c: Completion): Promise<Blob> {
  const [latest] = await officialCopies(c.id);
  if (latest) {
    const { data, error } = await supabase.storage.from("certificates").download(latest.path);
    if (!error && data) return new Blob([data], { type: "application/pdf" });
  }
  try {
    const { bytes } = await buildDocumentPdf(c);
    return new Blob([bytes as unknown as ArrayBuffer], { type: "application/pdf" });
  } catch {
    throw new Error("Your certificate PDF is not ready yet. Please ask the college to store its official copy.");
  }
}
