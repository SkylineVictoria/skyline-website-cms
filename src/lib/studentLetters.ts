// STUDENT-LETTERS (owner 2026-12-23): a student asks for a letter; standard letters are made at once, others after staff approval.
// The database decides every step (supabase/migrations/20261223140000_student_letters.sql); certificate-sign makes and signs the PDF.
import { brandText } from "./brandText";
import { supabase } from "@/pages/admin/lib/supabase";

// rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
export type LetterType = "enrolment" | "attendance" | "completion" | "holiday" | "bank_address" | "other" | "transcript" | "leave";
export type LetterStatus = "requested" | "approved" | "ready" | "refused" | "cancelled";
export type LetterChoice = { type: LetterType; label: string; needsApproval: boolean; available: boolean; why: string | null; /** DYNAMIC-DOCUMENTS: what the letter's document asks staff (staff screens only). */ form?: unknown };
export type LetterRequest = {
  id: string; type: LetterType; label: string; details: string | null; status: LetterStatus; needsApproval: boolean; letterNo: string | null;
  createdAt: string; readyAt: string | null; refusedReason: string | null; cancelledReason: string | null; cancelledAt: string | null; hasFile: boolean;
  studentId?: string; studentName?: string; studentNumber?: string | null; staffText?: string | null; form?: unknown; answers?: Record<string, string>;
  history?: { action: string; note: string | null; at: string; by: string }[];
};

const fail = (error: { message?: string } | null, fallback: string) => new Error(error?.message || fallback);

export async function lettersMine(): Promise<{ choices: LetterChoice[]; requests: LetterRequest[] }> {
  // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  const { data, error } = await supabase.rpc("student_letters_mine");
  if (error) throw fail(error, "Your letters could not be loaded.");
  return data as { choices: LetterChoice[]; requests: LetterRequest[] };
}
export async function letterRequest(type: LetterType, details: string): Promise<LetterRequest> {
  const { data, error } = await supabase.rpc("student_letter_request", { p_type: type, p_details: details || null });
  if (error) throw fail(error, "The request could not be sent.");
  return data as LetterRequest;
}
/** Where staff add each detail a letter needs (shown when a letter cannot be made yet). */
// rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): where staff add each detail a letter needs; no configurable value.
const MISSING_WHERE: Record<string, string> = {
  "letter.signatory_name": "the signer (Certificates › Design: the default design's signer)",
  "letter.student_id": "the student number (student record)",
  "letter.student_name": "the student's name (student record)",
  "letter.course_code": "the course code (Courses)",
  "letter.course_name": "the course name (Courses)",
  "letter.address": "the student's address (student record)",
  "letter.cricos_code": "the CRICOS course code (Courses)",
  "letter.course_start_date": "the course start date (Qualification)",
  "letter.course_end_date": "the course end date (Qualification)",
  "letter.break_name": "the next term break (Academic calendar)",
  // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): where staff add the attendance a letter needs; no configurable value.
  "letter.attendance_percent": "the student's attendance: no classes are marked yet (Attendance)",
  // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): the attendance hint is shown once for both attendance values; no configurable value.
  "letter.attendance_classes": "",
  // STUDENT-LETTERS-MORE: a transcript needs at least one unit achieved.
  "letter.units_record": "the units achieved: no unit is Competent, recognised or credited yet (Qualification)",
  "letter.units_summary": "",
};
export const missingText = (keys: string[]) => keys.map((k) => k.startsWith("x_") ? `the answer to “${k.slice(2).replace(/_/g, " ")}”` : MISSING_WHERE[k] ?? k.replace(/^[a-z]+\./, "").replace(/_/g, " ")).filter(Boolean).join("; ");
/** Makes an approved letter (the student's own standard letter, or staff for any). A missing detail leaves it with staff. */
export async function letterMake(id: string): Promise<{ ok: true } | { ok: false; message: string; missing?: string[] }> {
  const { data, error } = await supabase.functions.invoke("certificate-sign", { body: { action: "student_letter", requestId: id } });
  if (!error) return { ok: true };
  let body: { error?: string; missing?: string[] } = {};
  try { body = await (error as { context?: Response }).context?.json?.() ?? {}; } catch { body = {}; }
  void data;
  return { ok: false, message: body.error || brandText("The letter could not be made now. SLIT staff will finish it."), missing: body.missing };
}
export async function letterBlob(id: string): Promise<Blob> {
  const { data, error } = await supabase.rpc("student_letter_get", { p_request: id });
  if (error || !data) throw new Error("This letter cannot be opened.");
  const bytes = Uint8Array.from(atob((data as { content: string }).content), (ch) => ch.charCodeAt(0));
  return new Blob([bytes], { type: "application/pdf" });
}
export async function lettersStaff(filter: string, search: string): Promise<LetterRequest[]> {
  const { data, error } = await supabase.rpc("student_letters_staff", { p_filter: filter, p_search: search || null });
  if (error) throw fail(error, "The letter requests could not be loaded.");
  return data as LetterRequest[];
}
export async function letterStaffOpen(id: string): Promise<LetterRequest> {
  const { data, error } = await supabase.rpc("student_letter_staff_open", { p_request: id });
  if (error) throw fail(error, "The request could not be opened.");
  return data as LetterRequest;
}
export async function letterDecide(id: string, approve: boolean, reason: string, text: string): Promise<LetterRequest> {
  // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  const { data, error } = await supabase.rpc("student_letter_decide", { p_request: id, p_approve: approve, p_reason: reason || null, p_text: text || null });
  if (error) throw fail(error, "The request could not be answered.");
  return data as LetterRequest;
}
/** DYNAMIC-DOCUMENTS: staff's answers to the questions of a letter that is not made yet. */
export async function letterAnswersSave(id: string, answers: Record<string, string>): Promise<void> {
  const { error } = await supabase.rpc("student_letter_answers_save", { p_request: id, p_answers: answers });
  if (error) throw fail(error, "The answers could not be saved.");
}

export async function letterCancel(id: string, reason: string): Promise<LetterRequest> {
  const { data, error } = await supabase.rpc("student_letter_cancel", { p_request: id, p_reason: reason });
  if (error) throw fail(error, "The letter could not be cancelled.");
  return data as LetterRequest;
}
/** STUDENT-LETTER-STAFF-NEW: what staff can make for this student now, with the reason when not. */
export async function letterStaffChoices(student: string): Promise<LetterChoice[]> {
  const { data, error } = await supabase.rpc("student_letter_staff_choices", { p_student: student });
  if (error) throw fail(error, "The letters for this student could not be loaded.");
  return data as LetterChoice[];
}
/** STUDENT-LETTER-STAFF-NEW: staff make a letter for a student (approved by them; then made with letterMake). */
export async function letterStaffNew(student: string, type: LetterType, details: string, text: string): Promise<LetterRequest> {
  const { data, error } = await supabase.rpc("student_letter_staff_new", { p_student: student, p_type: type, p_details: details || null, p_text: text || null });
  if (error) throw fail(error, "The letter could not be started.");
  return data as LetterRequest;
}
export async function lettersWaiting(): Promise<string[]> {
  const { data, error } = await supabase.rpc("student_letters_waiting");
  return error ? [] : ((data as string[] | null) ?? []);
}
export type LetterCheck = { valid: true; type: string; issued: string; name: string } | { valid: false };
export async function letterCheck(code: string): Promise<LetterCheck> {
  const { data, error } = await supabase.rpc("student_letter_check", { p_code: code });
  if (error || !data) throw new Error("This letter could not be checked now. Please try again.");
  return data as LetterCheck;
}

// rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): the words each step shows to the student; no configurable value.
export const STATUS_TEXT: Record<LetterStatus, { label: string; tone: string; icon: string }> = {
  requested: { label: brandText("Waiting for SLIT"), tone: "bg-amber-50 text-amber-900", icon: "ri-time-line" },
  // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  approved: { label: "Being made", tone: "bg-sky-50 text-sky-900", icon: "ri-loader-4-line" },
  ready: { label: "Ready", tone: "bg-green-50 text-green-900", icon: "ri-checkbox-circle-line" },
  refused: { label: "Not made", tone: "bg-red-50 text-red-900", icon: "ri-close-circle-line" },
  cancelled: { label: "Cancelled", tone: "bg-background-200 text-foreground-700", icon: "ri-forbid-line" },
};
export const ACTION_TEXT: Record<string, string> = {
  // rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  requested: "Asked for", approved: "Approved", refused: "Not made", made: "Letter made", cancelled: "Cancelled", emailed: "Email sent",
};
// rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
export const letterWhen = (iso: string) => new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
/** LETTER-PREVIEW (owner 2026-12-23: "show whats request. show preview also"): an approved letter built in the browser with the same builder
 * as the signed copy, before staff choose Make the letter. `missing` names what still has to be added. */
export async function letterPreview(id: string): Promise<{ blob: Blob | null; missing: string[] }> {
  const { data, error } = await supabase.rpc("student_letter_data", { p_request: id });
  if (error) throw fail(error, "The preview could not be made.");
  type Source = Parameters<typeof import("../../supabase/functions/_shared/student-letter").buildStudentLetterPdf>[0] & { missing?: string[] };
  const source = data as Source;
  if (source.missing?.length) return { blob: null, missing: source.missing };
  const { buildStudentLetterPdf, studentLetterImages } = await import("../../supabase/functions/_shared/student-letter");
  const images: Record<string, Uint8Array> = {};
  await Promise.all(studentLetterImages(source).map(async (url) => {
    try { const r = await fetch(url); if (r.ok) images[url] = new Uint8Array(await r.arrayBuffer()); } catch { /* left out */ }
  }));
  const made = await buildStudentLetterPdf(source, images, false);
  if (made.missing.length) return { blob: null, missing: made.missing };
  return { blob: new Blob([made.bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), missing: [] };
}
