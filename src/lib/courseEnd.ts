// PLAN-LAST-INSTALMENT (owner 2026-12-22): the course end the payment rules use and the latest date the last tuition instalment may be due
// (Business Rules finance.plan_last_instalment_days_before_end, default 7 days before the end, Melbourne dates). The database decides:
// public.qualification_course_end (one shared function for every screen), payment_plan_fit_preview (the two ways to fit the dates),
// qualification_end_extend (Add extended CoE / VoE, Admin or RTO Manager) and qualification_end_correct (an earlier end, with a reason).
import { supabase } from "@/pages/admin/lib/supabase";
import { pdfTextLines } from "@/lib/invoiceHours";
import { parseCoeText, type CoeRead } from "@/lib/courseEndText";
export { isoFrom, lastDueMessage, longDay, parseCoeText, type CoeRead } from "@/lib/courseEndText";

export type CourseEndSource = "extension" | "plan" | "qualification" | "correction";

export interface CourseEndHistory {
  type: "extension" | "correction"; at: string; by: string | null; kind?: "coe" | "voe"; number?: string; from: string; to: string; reason: string; documentId?: string;
}
export interface CourseEndInfo {
  enrolmentId: string; planId: string | null;
  courseEnd: string | null; source: CourseEndSource | null; sourceLabel: string | null; days: number; latestAllowed: string | null;
  lastDue: string | null; ok: boolean; message: string | null;
  timetableEnd: string | null; savedEnd: string | null; timetableDiffers: boolean; lastClassNote: string | null; originalEnd: string | null;
  extensionId: string | null; extensionKind: "coe" | "voe" | null; extensionNumber: string | null;
  currentDocument: { kind: string | null; number: string | null; extension: boolean } | null;
  superseded: { kind: string | null; number: string | null; at: string | null }[];
  history: CourseEndHistory[];
  fittedAtInduction: { note?: string; latestAllowed?: string } | null;
}
export type FitOption = "spread" | "fewer";
export interface FitRow { id: string; amountCents: number; dueDate: string; excluded: boolean; locked: boolean }
export interface FitResult {
  changed: boolean; option: FitOption; rows: FitRow[]; latestAllowed: string | null; courseEnd: string | null;
  totalBeforeCents: number; totalAfterCents: number; instalmentsBefore: number; instalmentsAfter: number;
}

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const courseEndInfo = (enrolmentId: string) => call<CourseEndInfo>("qualification_course_end", { p_enrolment: enrolmentId });
export const fitPreview = (planId: string, option: FitOption) => call<FitResult>("payment_plan_fit_preview", { p_plan: planId, p_option: option });
export const correctCourseEnd = (enrolmentId: string, end: string, reason: string) =>
  call<CourseEndInfo>("qualification_end_correct", { p_enrolment: enrolmentId, p_end: end, p_reason: reason });

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The largest extended CoE / VoE PDF the database keeps (3 MB). */
export const EXTENSION_MAX_BYTES = 3 * 1024 * 1024;

export async function extendCourseEnd(input: { enrolmentId: string; kind: "coe" | "voe"; number: string; end: string; reason: string; file: File }): Promise<CourseEndInfo> {
  const bytes = new Uint8Array(await input.file.arrayBuffer());
  return call<CourseEndInfo>("qualification_end_extend", {
    p_enrolment: input.enrolmentId, p_kind: input.kind, p_number: input.number.trim(), p_end: input.end, p_reason: input.reason.trim(), p_file: input.file.name,
    p_content: base64(bytes), p_sha256: await sha256Hex(bytes),
  });
}

export async function readCoeDocument(file: File): Promise<CoeRead> {
  if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) return { kind: null, number: null, endDate: null, how: "Attach the document as a PDF." };
  try {
    const lines = await pdfTextLines(file);
    if (!lines.join("").trim()) return { kind: null, number: null, endDate: null, how: "The PDF is a scan with no text: type the details." };
    return parseCoeText(lines);
  } catch {
    return { kind: null, number: null, endDate: null, how: "The PDF could not be read: type the details." };
  }
}
