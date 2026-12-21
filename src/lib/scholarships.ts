// SCHOLARSHIPS (client 2026-12-10): a scholarship on an active payment plan (public.payment_scholarship_admin). Staff preview the new
// schedule, send it for approval (RTO Manager, then CEO), and once applied the student gets a scholarship letter (made by the server from
// the active scholarship_letter template); staff can preview that letter in the browser from the same builder. Every rule (roles, amounts,
// which instalments may change) is the database's; its messages are shown as they are.
import { supabase } from "@/pages/admin/lib/supabase";
import { centsToDollars } from "@/lib/financeAdmin";
import { addQualificationDocument } from "@/lib/qualification";
import type { ApprovalStep } from "@/lib/studentPayments";
import type { BadgeTone } from "@/lib/studentPaymentsRules";
import type { LetterValue, LetterVariable } from "../../supabase/functions/_shared/letter-variables";

export type ScholarshipType = "merit" | "hardship" | "early_bird" | "other";
export type ScholarshipStatus = "pending" | "returned" | "rejected" | "applied" | "cancelled";
export type ScholarshipBasis = "amount" | "percent";
export type ApplyMode = "last_first" | "spread" | "pick";

/** One tuition instalment in a preview: paid ones are never changed; an invoiced one is reduced by a credit note. */
export interface ScholarshipRow {
  id: string; seq: number; dueDate: string; amountCents: number; reductionCents: number; newAmountCents: number; invoiced: boolean; invoiceNumber: string | null;
  paid: boolean; paidCents: number; action: "none" | "reduce" | "waive" | "credit";
}
export interface ScholarshipPreview {
  errors: string[]; rows: ScholarshipRow[]; amountCents: number; unpaidCents: number; courseFeeCents: number; scholarshipsBeforeCents: number;
  totalBeforeCents: number; totalAfterCents: number; percent?: number | null; basis?: ScholarshipBasis;
  /** SCHOLARSHIP-SCHEDULE-FIX: read from the plan's versions (a scholarship made by a CEO-approved plan change). */
  fromPlan?: boolean;
}
/** What the student sees (portal) and the shared part of the staff record. */
export interface StudentScholarship {
  id: string; planId: string; enrolmentId: string; studentId: string; studentName: string; studentNumber: string | null; courseCode: string | null; courseTitle: string | null;
  name: string; type: ScholarshipType; typeLabel: string; basis: ScholarshipBasis; percent: number | null; amountCents: number; status: ScholarshipStatus;
  appliedAt: string | null; totalBeforeCents: number; totalAfterCents: number; letterDocumentId: string | null;
}
export interface ScholarshipEmail { at: string; kind: "first" | "resend"; by: string | null; to: string | null; state: string; stateReason: string | null }
/** The staff record (finance staff). */
export interface Scholarship extends StudentScholarship {
  reason?: string; evidenceDocumentId?: string | null; evidenceName?: string | null; applyMode?: ApplyMode; picked?: string[] | null;
  preview?: ScholarshipPreview | null; result?: ScholarshipPreview | null; requestedBy?: string | null; createdAt?: string; submittedAt?: string | null;
  decidedAt?: string | null; appliedVersion?: number | null; letterSha256?: string | null; letterMadeAt?: string | null; letterQueuedAt?: string | null;
  letterError?: string | null; creditNotes?: { id: string; number: string | null; amountCents: number; invoiceNumber: string | null }[];
  emails?: ScholarshipEmail[]; approvals?: ApprovalStep[] | null;
}
export interface ScholarshipInput {
  planId: string; basis: ScholarshipBasis; amountCents?: number | null; percent?: number | null; applyMode: ApplyMode; picked: string[];
}
export interface ScholarshipSubmit extends ScholarshipInput { id?: string; name: string; type: ScholarshipType; reason: string; evidenceDocumentId?: string | null }
export interface ScholarshipLetterSource {
  template: { id?: string; title: string | null; headerHtml: string | null; headerLaterHtml: string | null; bodyHtml: string | null; footerHtml: string | null };
  registry: LetterVariable[]; values: Record<string, LetterValue>; fileName?: string; status?: string;
}

// rule-policy: technical scholarships 2026-12-10 client (SCHOLARSHIPS): labels of the database's values; no configurable value.
export const SCHOLARSHIP_TYPES: { value: ScholarshipType; label: string }[] = [
  { value: "merit", label: "Merit" }, { value: "hardship", label: "Hardship" }, { value: "early_bird", label: "Early-bird" }, { value: "other", label: "Other" },
];
export const SCHOLARSHIP_STATUS: Record<ScholarshipStatus, { label: string; tone: BadgeTone }> = {
  pending: { label: "Waiting for approval", tone: "warn" }, returned: { label: "Returned for changes", tone: "accent" }, rejected: { label: "Rejected", tone: "secondary" },
  applied: { label: "Applied", tone: "success" }, cancelled: { label: "Cancelled", tone: "muted" },
};
export const APPLY_MODES: { value: ApplyMode; label: string; hint: string }[] = [
  { value: "last_first", label: "Reduce the last instalments first", hint: "The last unpaid instalments are reduced (or waived) first." },
  { value: "spread", label: "Spread equally across unpaid instalments", hint: "Every unpaid instalment is reduced by about the same amount." },
  { value: "pick", label: "Pick instalments", hint: "Only the unpaid instalments you tick are reduced, the last ones first." },
];
/** "Scholarship: Merit −$2,000.00" (U+2212 minus). */
export const scholarshipLine = (s: Pick<StudentScholarship, "typeLabel" | "amountCents">) => `Scholarship: ${s.typeLabel} −${centsToDollars(s.amountCents)}`;
export const minus = (cents: number) => `−${centsToDollars(cents)}`;

async function call<T>(action: string, data: Record<string, unknown>): Promise<T> {
  const r = await supabase.rpc("payment_scholarship_admin", { p_action: action, p_data: data });
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}
const body = (i: ScholarshipInput) => ({
  planId: i.planId, basis: i.basis, applyMode: i.applyMode, picked: i.applyMode === "pick" ? i.picked : [],
  ...(i.basis === "percent" ? { percent: i.percent ?? null } : { amountCents: i.amountCents ?? 0 }),
});

export const previewScholarship = (i: ScholarshipInput) => call<ScholarshipPreview>("preview", body(i));
export const submitScholarship = (i: ScholarshipSubmit) =>
  call<Scholarship>("submit", { ...body(i), ...(i.id ? { id: i.id } : {}), name: i.name, type: i.type, reason: i.reason, evidenceDocumentId: i.evidenceDocumentId ?? null });
export const cancelScholarship = (id: string) => call<Scholarship>("cancel", { id });
/** Emails the letter again, or asks the server to make it when it is not made yet. */
export const resendScholarshipLetter = (id: string) => call<Scholarship>("resend", { id });
export const listScholarships = (status = "") => call<Scholarship[]>("list", status ? { status } : {});
export const getScholarship = (id: string) => call<Scholarship>("get", { id });
export const scholarshipLetterSource = (id: string) => call<ScholarshipLetterSource>("letter", { id });

/** The evidence file, stored on the Qualification (staff only); returns its document id. */
export const uploadScholarshipEvidence = (enrolmentId: string, file: File, name: string) =>
  addQualificationDocument({ id: enrolmentId, kind: "evidence", title: `Scholarship evidence${name ? `: ${name}` : ""}`.slice(0, 200), file, studentVisible: false });

const imageCache = new Map<string, Promise<Uint8Array | null>>();
const loadImage = (url: string) => {
  if (!imageCache.has(url)) imageCache.set(url, fetch(url).then(async (r) => (r.ok ? new Uint8Array(await r.arrayBuffer()) : null), () => null));
  return imageCache.get(url)!;
};
/** The letter as it would be made now, built in the browser from the same builder as the official copy; `missing` lists variables still without a value. */
export async function buildScholarshipLetter(id: string): Promise<{ bytes: Uint8Array; missing: string[]; fileName: string; labels: Record<string, string> }> {
  const [{ buildStudentLetterPdf, studentLetterImages }, source] = await Promise.all([import("../../supabase/functions/_shared/student-letter"), scholarshipLetterSource(id)]);
  const images: Record<string, Uint8Array> = {};
  await Promise.all(studentLetterImages(source).map(async (url) => { const bytes = await loadImage(url); if (bytes) images[url] = bytes; }));
  const made = await buildStudentLetterPdf(source, images, false);
  const labels = Object.fromEntries(source.registry.map((v) => [v.key, v.label]));
  return { bytes: made.bytes, missing: made.missing, fileName: source.fileName || "Scholarship-letter.pdf", labels };
}
