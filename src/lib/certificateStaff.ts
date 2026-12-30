/**
 * CERT-ONE-SCREEN / CERT-ISSUED-EMAIL / COMPLETION-LETTER (owner 2026-12-23): what the staff Certificates screen and the document drawer read
 * and do. The database decides who may do what; these calls only pass its answers on.
 */
import { brandText } from "./brandText";
import { supabase } from "@/pages/admin/lib/supabase";
import { functionMessage } from "@/lib/certificateIssue";
import type { Completion } from "@/pages/CertificatePage";

export type EmailState = { state: "queued" | "sent" | "failed" | "held" | "no_email"; to: string | null; sends: number; lastSentAt: string; canSendAgainAt: string } | null;
export type StaffDocument = Completion & {
  isTest: boolean; email: EmailState; canManage: boolean; copies: number;
  letters: { id: string; createdAt: string; title: string }[];
  events: { event: string; at: string; by: string | null; detail: Record<string, unknown> }[];
};
export type ReadyUnit = { code: string; name: string; outcome: string | null; date: string | null; how?: string | null };
export type ReadyRow = { enrolmentId: string; studentId: string; studentName: string; enrolmentStatus: string; units: ReadyUnit[]; completions: Completion[]; courseId: string; courseCode: string; courseName: string };
export type Dues = { totalCents: number; items: { label: string; amountCents: number; dueDate: string | null }[] };

export async function readyList(): Promise<{ rows: ReadyRow[]; dues: Record<string, Dues>; usiMissing: string[]; duesKnown: boolean }> {
  const { data, error } = await supabase.rpc("certificate_ready_list");
  if (error) throw new Error(error.message);
  const d = data as { rows: ReadyRow[]; dues: Record<string, Dues>; usiMissing: string[]; duesKnown: boolean };
  return { rows: d.rows ?? [], dues: d.dues ?? {}, usiMissing: d.usiMissing ?? [], duesKnown: !!d.duesKnown };
}

export async function staffDocument(id: string): Promise<StaffDocument> {
  const { data, error } = await supabase.rpc("certificate_staff_detail", { p_id: id });
  if (error || !data) throw new Error(error?.message ?? "This certificate could not be found.");
  return data as StaffDocument;
}

/** The email state in plain words for staff (CERT-ISSUED-EMAIL). */
export function emailLine(e: EmailState): string {
  // rule-policy: technical cert-issued-email 2026-12-23 owner (CERT-ISSUED-EMAIL): Queued, Sent, Failed or Held (testing mode), as the database reports; no configurable value.
  if (!e) return "Email: not sent yet (it goes out when the official PDF is stored).";
  if (e.state === "no_email") return "Issued. No email sent: the student has no email address.";
  const to = e.to ? ` to ${e.to}` : "";
  if (e.state === "sent") return `Email sent${to}.`;
  if (e.state === "queued") return `Email queued${to}.`;
  if (e.state === "held") return brandText(`Email held${to}: Skyline is in testing mode.`);
  return `Email failed${to}. Use Send again.`;
}

export async function sendAgain(id: string): Promise<EmailState> {
  const { data, error } = await supabase.rpc("certificate_issued_email_resend", { p_completion: id });
  if (error) throw new Error(error.message);
  return data as EmailState;
}

export async function revokeDocument(id: string, reason: string): Promise<void> {
  const { error } = await supabase.rpc("course_completion_revoke", { p_id: id, p_reason: reason });
  if (error) throw new Error(error.message);
}

type LetterSource = Parameters<typeof import("../../supabase/functions/_shared/student-letter").buildStudentLetterPdf>[0] & { missing: string[]; previous: number; fileName: string };

/** The completion letter's preview, built in the browser with the same builder as the server copy; `missing` names values still empty. */
export async function letterPreview(id: string, fill: Record<string, string>): Promise<{ bytes: Uint8Array | null; missing: { key: string; label: string }[]; previous: number; form?: unknown }> {
  const { data, error } = await supabase.rpc("completion_letter_data", { p_completion: id, p_fill: fill });
  if (error) throw new Error(error.message);
  const source = data as LetterSource;
  const labels = Object.fromEntries(source.registry.map((v) => [v.key, v.label]));
  const missing = (source.missing ?? []).map((key) => ({ key, label: labels[key] ?? key }));
  const form = (data as { form?: unknown }).form;
  if (missing.length) return { bytes: null, missing, previous: source.previous, form };
  const { buildStudentLetterPdf, studentLetterImages } = await import("../../supabase/functions/_shared/student-letter");
  const images: Record<string, Uint8Array> = {};
  await Promise.all(studentLetterImages(source).map(async (url) => {
    try { const r = await fetch(url); if (r.ok) images[url] = new Uint8Array(await r.arrayBuffer()); } catch { /* left out */ }
  }));
  const made = await buildStudentLetterPdf(source, images, false);
  return { bytes: made.bytes, missing: made.missing.map((key) => ({ key, label: labels[key] ?? key })), previous: source.previous, form };
}

/** Makes the signed letter on the server (certificate-sign, action completion_letter) and stores it on the Qualification. */
export async function createLetter(id: string, fill: Record<string, string>, reason?: string): Promise<void> {
  const { error } = await supabase.functions.invoke("certificate-sign", { body: { action: "completion_letter", completionId: id, fill, reason: reason || undefined } });
  if (error) throw new Error(await functionMessage(error, "The letter could not be made. Please try again."));
}

/** A completion letter's PDF (staff, or its own student while the certificate is valid). */
export async function letterBlob(documentId: string): Promise<{ blob: Blob; fileName: string; certificateRevoked: boolean }> {
  const { data, error } = await supabase.rpc("completion_letter_get", { p_document: documentId });
  if (error || !data) throw new Error(error?.message === "Document not found" ? "This letter cannot be opened." : error?.message ?? "This letter cannot be opened.");
  const d = data as { fileName: string; content: string; certificateRevoked: boolean };
  const bytes = Uint8Array.from(atob(d.content), (ch) => ch.charCodeAt(0));
  return { blob: new Blob([bytes], { type: "application/pdf" }), fileName: d.fileName, certificateRevoked: d.certificateRevoked };
}
