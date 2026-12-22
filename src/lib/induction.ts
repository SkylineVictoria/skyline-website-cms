// INDUCTION-ONLINE (owner 2026-12-08): the student's online induction (portal dialog), the staff panel and the induction form template.
// The database decides who may sign and what is stored (public.induction_form / induction_submit / induction_office_use_save ...,
// migration 20261208160000_online_induction). The signed 4-page PDF is built here from the values the database returns, with the
// letterhead of the offer letters (the shared document engine), one engine section per page, merged and numbered "PAGE n OF N".
import { supabase } from "@/pages/admin/lib/supabase";
import { documentError } from "@/lib/documentErrors";
import { buildInductionPdf, toBase64, witnessLabel, type InductionContent, type InductionDetails, type InductionForm, type InductionInPerson, type InductionMedia, type InductionOffice, type InductionOshc, type InductionSession, type InductionStep } from "@/lib/inductionPdf";

import type { InductionContact, PublishedDocument } from "@/lib/inductionInteractive";

export * from "@/lib/inductionPdf";

export interface InductionMine { applicationId: string; reference: string | null; status: string; course: string | null; todo: boolean; done: boolean; signedAt: string | null; afterSteps: InductionStep[] | null;
  /** INDUCTION-SESSIONS: signed, waiting for staff to confirm attendance; the note when staff marked the student not present. */
  waiting?: boolean; notPresent?: string | null; inductedOn?: string | null;
  /** INDUCTION-SETUP-COMPLETE: signed, the payment plan / training plan still to do. */ setupPending?: boolean }
export interface InductionTemplate { version: number; content: InductionContent; headerHtml: string | null; footerHtml: string | null; defaultHeaderHtml: string; savedBy: string | null; savedAt: string; canEdit: boolean; used: number }
export interface InductionFile { name: string; content: string }

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  // the SQLSTATE stays on the error (the dialog tells "busy, press Sign again" from a refusal)
  if (error) throw documentError(name, error);
  return data as T;
}

export const inductionForm = (applicationId: string) => rpc<InductionForm>("induction_form", { p_application: applicationId });
export const inductionMine = () => rpc<InductionMine[]>("induction_mine");
export const inductionTemplate = () => rpc<InductionTemplate>("induction_template_get");
export const saveInductionTemplate = (baseVersion: number, content: InductionContent, headerHtml: string | null, footerHtml: string | null) =>
  rpc<InductionTemplate>("induction_template_save", { p_base_version: baseVersion, p_content: content, p_header_html: headerHtml, p_footer_html: footerHtml });
export const sendInductionLink = (applicationId: string) => rpc<{ email: string; state: string; link: string }>("induction_send_link", { p_application: applicationId });
export const requestInductionChange = (applicationId: string, note: string) => rpc<{ taskId: string }>("induction_change_request", { p_application: applicationId, p_note: note });
export const withdrawMediaConsent = (applicationId: string, choice: "publications" | "events", noticeOn: string, note: string) =>
  rpc<{ choice: string }>("induction_media_consent_withdraw", { p_application: applicationId, p_choice: choice, p_notice_on: noticeOn, p_note: note || null });
export const closeInductionTask = (taskId: string, note: string) => rpc<void>("qualification_task_close", { p_task: taskId, p_reference: null, p_note: note || null });

/* INDUCTION-INTERACTIVE (owner 2026-12-22, migration 20261222100000) */
export const inductionContact = (applicationId: string) => rpc<InductionContact>("induction_contact_get", { p_application: applicationId });
export const saveInductionContact = (applicationId: string, changes: Partial<InductionContact>) =>
  rpc<InductionContact & { changed: number }>("induction_contact_save", { p_application: applicationId, p_values: changes });
export interface StudentIdPhoto { id: string; at: string; image: string }
export const studentIdPhoto = (of: { studentId?: string; applicationId?: string }) =>
  rpc<StudentIdPhoto | null>("student_id_photo", { p_student: of.studentId ?? null, p_application: of.applicationId ?? null });
export const saveInductionPhoto = async (applicationId: string, file: File, source: "camera" | "upload") =>
  rpc<StudentIdPhoto>("induction_photo_save", { p_application: applicationId, p_photo: await fileToInductionFile(file), p_source: source });
/** Published website documents (Website › Documents), all or the ones named. */
export async function publishedDocuments(ids?: string[]): Promise<PublishedDocument[]> {
  // rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): layout, wording or size only; no configurable value.
  let query = supabase.from("cms_documents").select("id,name,url,category").eq("status", "Published").order("category", { ascending: false }).order("display_order");
  if (ids) query = query.in("id", ids);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as PublishedDocument[];
}

export interface InductionAnswers { /** The topics acknowledged one by one. */ topics?: string[]; oshc: InductionOshc; topicsConfirmed: boolean; cctvAcknowledged: boolean; media: InductionMedia }
/** INDUCTION-SESSIONS: the student signs with the pass of an open session; staff sign on their device only as the in-person witness. */
export interface DeviceWitness { witness: true }
export function submitInduction(input: { form: InductionForm; answers: InductionAnswers; signature: string; pdf: Uint8Array; oshcCard: InductionFile | null; photo: InductionFile | null;
  session?: { sessionId: string; pass: string } | null; device?: DeviceWitness | null }) {
  return rpc<{ status: string; label: string; submissionId: string; method: "session" | "device"; awaitingConfirmation?: boolean; placementPending?: boolean }>("induction_submit", {
    p_application: input.form.applicationId, p_template_version: input.form.template.version, p_signed_on: input.form.today,
    p_answers: input.answers, p_signature: input.signature,
    p_pdf: { name: "induction.pdf", content: toBase64(input.pdf) }, p_oshc_card: input.oshcCard, p_photo: input.photo,
    p_session: input.session ?? null, p_device: input.device ?? null,
  });
}

/* ------------------------------------------------------------------ INDUCTION-SESSIONS (migration 20261209320000) */
export interface SessionJoin { ok: boolean; error?: string; rateLimited?: boolean; notStarted?: boolean; applicationId?: string; sessionId?: string; pass?: string; campus?: string; room?: string | null; endsAt?: string; alreadySigned?: boolean }
export const joinInductionSession = (args: { sessionId?: string | null; token?: string | null; code?: string | null }) =>
  rpc<SessionJoin>("induction_session_join", { p_session: args.sessionId ?? null, p_token: args.token ?? null, p_code: args.code ?? null });
/** INDUCTION-EXPECTED: the students ticked for the session are stored with it (any screen lists who has not joined yet). */
/** INDUCTION-NO-PLACE (owner 2026-12-15): a session is its end time and the ticked students (no campus / room). */
export const startInductionSession = (endsAt: Date, expected: string[] = [], startsAt: Date | null = null, name: string | null = null) =>
  rpc<InductionSession>("induction_session_start", { p_ends_at: endsAt.toISOString(), p_expected: expected, p_starts_at: startsAt ? startsAt.toISOString() : null, p_name: name?.trim() || null });
/** INDUCTION-COMPLETES: add students Awaiting induction to a planned or running session (they then join it without a code). */
export const addToInductionSession = (sessionId: string, applicationIds: string[]) =>
  rpc<{ added: number; session: InductionSession }>("induction_session_add", { p_session: sessionId, p_applications: applicationIds });
/** INDUCTION-COMPLETES: Student › Documents: the submitted Enrollment Forms and the stored induction forms. */
export interface StudentFormDocuments { applications: { id: string; reference: string | null; status: string; label: string; submittedAt: string | null }[];
  inductions: { id: string; title: string; fileName: string | null; createdAt: string; applicationId: string; reference: string | null }[];
  /** INDUCTION-SETUP-COMPLETE: the payment plan and training plan PDFs (every version). */
  plans?: { id: string; kind: "payment_plan" | "training_plan"; title: string; fileName: string | null; createdAt: string; applicationId: string | null }[] }
export const studentFormDocuments = (studentId: string) => rpc<StudentFormDocuments>("student_form_documents", { p_student: studentId });
export interface SessionToken { open: boolean; session: InductionSession; token?: string; code?: string; secondsLeft?: number }
export const inductionSessionToken = (sessionId: string) => rpc<SessionToken>("induction_session_token", { p_session: sessionId });
export interface SessionStudent { applicationId: string; reference: string | null; name: string | null; studentId: string | null; status: "scanned" | "signed" | "confirmed" | "not_present"; scannedAt: string; lastScanAt: string; signedAt: string | null; signed: boolean; note: string | null; inducted: boolean }
export interface ExpectedStudent { applicationId: string; reference: string | null; name: string | null; studentId: string | null; joined: boolean }
export const inductionSessionLive = (sessionId: string) => rpc<{ session: InductionSession; students: SessionStudent[]; expected?: ExpectedStudent[] }>("induction_session_live", { p_session: sessionId });
export interface ReviewStudent { applicationId: string; reference: string | null; name: string | null; studentId: string | null; signedAt: string; origin: "this" | "earlier"; campus: string; room: string | null; sessionDay: string; confirmSessionId: string; signedSessionId: string | null }
export const endInductionSession = (sessionId: string) => rpc<{ session: InductionSession; review: ReviewStudent[] }>("induction_session_end", { p_session: sessionId });
export const inductionSessionReview = (sessionId: string | null) => rpc<ReviewStudent[]>("induction_session_review", { p_session: sessionId });
export const confirmInductionPresent = (sessionId: string, applicationId: string, pdf: Uint8Array) =>
  rpc<{ status: string; placementPending: boolean; placementProblem: string | null }>("induction_session_confirm", {
    p_session: sessionId, p_application: applicationId, p_witness: true, p_pdf: { name: "induction.pdf", content: toBase64(pdf) },
  });
export const markInductionAbsent = (sessionId: string, applicationId: string, note: string | null) =>
  rpc<{ status: string; note: string }>("induction_session_absent", { p_session: sessionId, p_application: applicationId, p_note: note });
export interface AwaitingRow { applicationId: string; reference: string | null; name: string | null; studentId: string | null; course: string | null; intakeId: string | null;
  // rule-policy: technical induction-no-qualification 2026-12-17 owner (INDUCTION-NO-QUALIFICATION): display flag; the rule is in fixedRules.ts.
  /** INDUCTION-NO-QUALIFICATION: false when the application has no Tentative / In Progress Qualification (cannot join a session). */
  qualificationReady?: boolean; startDate: string | null; daysToStart: number | null; coeVoe: string | null; domestic: boolean; oshc: { state: "uploaded" | "on application" | "missing"; expiry?: string | null; provider?: string | null } | null; state: "awaiting" | "signed" | "not_present"; signedAt: string | null; note: string | null; canConfirm: boolean;
  /** INDUCTION-COMPLETES: the session the student is in now (confirm them there, also while it runs). */
  confirmSession?: string | null }
export interface PastSession extends InductionSession { students: number; notPresent: number; confirmed: { applicationId: string; name: string | null; reference: string | null; studentId: string | null; confirmedAt: string; confirmedBy: string | null; documentId: string | null }[] }
export interface InductionOverviewData { canRun: boolean; me?: import("./inductionPdf").InductionWitness | null; switchView?: boolean; awaiting: AwaitingRow[]; sessions: PastSession[] }
export const inductionOverview = () => rpc<InductionOverviewData>("induction_overview");
/** INDUCTION-SESSIONS-PAGE: LMS › Inductions reads its sessions a page at a time ('current' = today and later; 'past' = 25 at a time, newest first). */
export interface SessionsPageRow extends InductionSession { day: string; backdated?: boolean; expectedCount: number; attended: number; didNotJoin: number }
export interface SessionsPage { sessions: SessionsPageRow[]; more: boolean; total: number | null; today: string }
export const inductionSessionsPage = (args: { scope: "current" | "past"; q?: string; from?: string; to?: string; after?: { startsAt: string; id: string } | null; limit?: number }) =>
  rpc<SessionsPage>("induction_sessions_page", { p_scope: args.scope, p_q: args.q || null, p_from: args.from || null, p_to: args.to || null,
    p_after: args.after ?? null, p_limit: args.limit ?? 25 });
/** INDUCTION-STUDENTS-TAB (owner 2026-12-21): LMS › Inductions › Students: everyone Awaiting induction, with the planned date
 *  (session, else the Letter of Offer's orientation date, else the start) and the last reminder. */
export interface AwaitingStudent { applicationId: string; reference: string | null; studentId: string | null; name: string | null; studentNumber: string | null; hasEmail: boolean;
  courseCode: string | null; course: string | null; intake: string | null; intakeLabel: string | null; coeVoe: string | null;
  plannedDate: string | null; dateKind: "session" | "orientation" | "start" | null; orientation: string | null; start: string | null;
  sessionId: string | null; sessionName: string | null; sessionStartsAt: string | null; sessionEndsAt: string | null; joined: boolean;
  lastRemindedAt: string | null; lastRemindedBy: string | null }
export const inductionAwaitingStudents = () => rpc<{ today: string; students: AwaitingStudent[] }>("induction_awaiting_students");
/** INDUCTION-REMINDER: the hub template "Induction reminder" as it will be sent; recent = a reminder went out in the last 24 hours. */
export interface ReminderPreview { applicationId: string; studentId: string | null; name: string; email: string | null; subject: string; body: string; template: string;
  inSession: boolean; last: { at: string; by: string | null } | null; recent: boolean }
export const inductionReminderPreview = (applicationId: string) => rpc<ReminderPreview>("induction_reminder_preview", { p_application: applicationId });
export const sendInductionReminder = (applicationId: string) => rpc<{ messageId: string; deliveryId: string | null; email: string; name: string }>("induction_reminder_send", { p_application: applicationId });
export const inductionDocument = (documentId: string) => rpc<{ id: string; title: string; fileName: string | null; mimeType: string; applicationId: string; content: string }>("induction_document", { p_document: documentId });
export interface InductionStatusEntry { applicationId: string; reference: string | null; status: string; state: "awaiting" | "signed" | "setup_pending" | "inducted" | null; completedAt?: string | null; inductedOn: string | null; by: string | null; campus: string | null; room: string | null; method: string | null; signedAt: string | null; canDevice: boolean; canConfirm: boolean; note: string | null }
export const inductionStatus = (args: { applicationId?: string; studentId?: string }) =>
  rpc<InductionStatusEntry[]>("induction_status", { p_application: args.applicationId ?? null, p_student: args.studentId ?? null });

/**
 * The office-use copy staff store when they confirm a student present: the student's signed form rebuilt from what they signed,
 * with "Completed in person at <campus>, <room>, witnessed by <staff>, <date>" in the office-use area.
 */
export async function buildConfirmedInductionPdf(applicationId: string, inPerson: InductionInPerson): Promise<Uint8Array> {
  const form = await inductionForm(applicationId);
  const sub = form.submission;
  if (!sub) throw new Error("The student has not signed the induction yet.");
  return buildInductionPdf({ form, signedOn: sub.signedOn, signature: sub.signature, oshc: form.oshc,
    media: { publications: sub.media.publicationsSigned, events: sub.media.eventsSigned },
    office: { smsBy: sub.office.smsBy, smsOn: sub.office.smsOn, prismsBy: sub.office.prismsBy, prismsOn: sub.office.prismsOn, inPerson } });
}
export const saveInductionOfficeUse = (applicationId: string, office: InductionOffice, pdf: Uint8Array) =>
  rpc<{ revision: number }>("induction_office_use_save", {
    p_application: applicationId, p_sms_by: office.smsBy || null, p_sms_on: office.smsOn || null, p_prisms_by: office.prismsBy || null, p_prisms_on: office.prismsOn || null,
    p_pdf: { name: "induction.pdf", content: toBase64(pdf) },
  });

/**
 * INDUCTION-OSHC (owner 2026-12-09): reads the student's OSHC certificate with the document reader (document-classify, purpose
 * induction-oshc; the file is not stored there). The values come back for review; "" where nothing was read.
 */
export interface OshcRead { type: string; mismatch: boolean; fields: { provider: string; policyNumber: string; memberName: string; coverType: string; start: string; expiry: string } }
export async function readOshcCertificate(applicationId: string, file: File): Promise<OshcRead> {
  const body = new FormData();
  body.append("applicationId", applicationId);
  body.append("purpose", "induction-oshc");
  body.append("file", file);
  const { data, error } = await supabase.functions.invoke<OshcRead & { error?: string }>("document-classify", { body });
  if (error) {
    const context = (error as { context?: Response }).context;
    const detail = context && typeof context.json === "function" ? await context.json().catch(() => null) as { error?: string } | null : null;
    throw new Error(detail?.error || "We couldn't read the certificate right now. Try again, or enter the details yourself.");
  }
  if (!data?.fields) throw new Error("We couldn't read the certificate right now. Try again, or enter the details yourself.");
  return data;
}

export async function fileToInductionFile(file: File): Promise<InductionFile> {
  return { name: file.name.slice(0, 200), content: toBase64(new Uint8Array(await file.arrayBuffer())) };
}

/**
 * INDUCTION-DATES (owner 2026-12-16): the dates on a student's induction (induction date, form signed on, health insurance start / expiry),
 * their limits and the change log. An Admin changes one with a reason; when the student signed online, the form is rebuilt here with the new
 * date and stored by the database as a new copy (earlier copies kept). The database checks every date again.
 */
export type InductionDateField = "inducted_on" | "signed_on" | "oshc_cover_start" | "oshc_expiry";
export interface InductionDates {
  canEdit: boolean; today: string; coeIssueDate: string | null; signedOnline: boolean; revision: number | null;
  dates: { field: InductionDateField; label: string; value: string | null; min: string | null; max: string | null }[];
  log: { field: InductionDateField; old: string | null; new: string; reason: string; by: string | null; at: string; revision: number | null }[];
}
export const inductionDates = (applicationId: string) => rpc<InductionDates>("induction_dates_get", { p_application: applicationId });
export async function editInductionDate(applicationId: string, field: InductionDateField, value: string, reason: string): Promise<InductionDates> {
  const form = await inductionForm(applicationId);
  const sub = form.submission;
  let pdf: { name: string; content: string } | null = null;
  if (sub) {
    const inducted = form.inducted;
    const inPersonDate = field === "inducted_on" ? value : inducted?.on ?? null;
    const inPerson = inducted?.witness && inPersonDate ? { campus: inducted.campus, room: inducted.room, witness: witnessLabel(inducted.witness, inducted.witnessRole), date: inPersonDate } : null;
    const oshc = { ...form.oshc, ...(field === "oshc_cover_start" ? { start: value } : field === "oshc_expiry" ? { expiry: value } : {}) };
    const bytes = await buildInductionPdf({ form, signedOn: field === "signed_on" ? value : sub.signedOn, signature: sub.signature, oshc,
      media: { publications: sub.media.publicationsSigned, events: sub.media.eventsSigned },
      office: { smsBy: sub.office.smsBy, smsOn: sub.office.smsOn, prismsBy: sub.office.prismsBy, prismsOn: sub.office.prismsOn, inPerson } });
    pdf = { name: "induction.pdf", content: toBase64(bytes) };
  }
  return rpc<InductionDates>("induction_date_edit", { p_application: applicationId, p_field: field, p_value: value, p_reason: reason, p_pdf: pdf });
}
