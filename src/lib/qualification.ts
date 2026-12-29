import { supabase } from "@/pages/admin/lib/supabase";
import type { NextStarts } from "@/pages/agency/lib/intakes";
import { documentError } from "@/lib/documentErrors";
import { newestFirst } from "@/lib/historyOrder";

export const QUALIFICATION_WORKSPACE_ROUTE = "/admin/lms/enrolments";

export function qualificationWorkspaceLink(id: string) {
  return `${QUALIFICATION_WORKSPACE_ROUTE}?${new URLSearchParams({ enrolment: id, tab: "details" })}`;
}

/**
 * QUALIFICATION (owner, 2026-11-27): a student's course enrolment record (public.intake_enrolments) is shown everywhere as the
 * "Qualification". The database keeps the status values; screens show these labels (same as public.qualification_label).
 */
export type QualificationStatus = "tentative" | "active" | "deferred" | "suspended" | "withdrawn" | "completed";

export const QUALIFICATION_LABELS: Record<QualificationStatus, string> = {
  tentative: "Tentative",
  active: "In Progress",
  deferred: "Deferred",
  suspended: "Suspended",
  withdrawn: "Cancelled",
  completed: "Completed",
};
export const QUALIFICATION_STATUSES = Object.keys(QUALIFICATION_LABELS) as QualificationStatus[];

export const qualificationLabel = (status: string) => QUALIFICATION_LABELS[status as QualificationStatus] ?? status;

const TONES: Record<QualificationStatus, string> = {
  tentative: "border-background-300 bg-background-100 text-foreground-700",
  active: "border-primary-200 bg-primary-50 text-primary-800",
  deferred: "border-amber-200 bg-amber-50 text-amber-800",
  suspended: "border-amber-300 bg-amber-100 text-amber-900",
  withdrawn: "border-red-200 bg-red-50 text-red-800",
  completed: "border-green-200 bg-green-50 text-green-800",
};
export const qualificationTone = (status: string) => TONES[status as QualificationStatus] ?? TONES.tentative;

export interface QualificationRow {
  id: string;
  status: QualificationStatus;
  label: string;
  type: string;
  studentId: string;
  studentName: string | null;
  studentNumber: string | null;
  courseId: string;
  courseCode: string | null;
  courseName: string | null;
  intakeId: string;
  intakeName: string | null;
  startDate: string | null;
  endDate: string | null;
  enrolledOn: string | null;
  resumeDate: string | null;
  withdrawnOn: string | null;
  statusChangedAt: string | null;
  archived: boolean;
  applicationId: string | null;
  applicationReference: string | null;
  coeNumber: string | null;
  voeNumber: string | null;
  openTasks: number;
}

export interface QualificationDocument {
  id: string;
  kind: string;
  title: string;
  fileName: string | null;
  mimeType: string | null;
  size: number | null;
  copyState: "copied" | "pending" | "failed";
  sourceBucket: string | null;
  sourcePath: string | null;
  studentVisible: boolean;
  createdAt: string;
}

export interface QualificationTask {
  id: string;
  // rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
  kind: "place_manually" | "prisms_report" | "refund_check" | "resume_check" | "induction_change" | "induction_placement" | "payment_plan" | "course_waiting" | "next_course_ready" | "course_dates_review" | "last_class_late";
  event: string | null;
  title: string;
  detail: string | null;
  dueOn: string | null;
  status: "open" | "done";
  prismsReference: string | null;
  closedNote: string | null;
  closedAt: string | null;
}

export interface QualificationDetail extends QualificationRow {
  /** COURSE-END-DATE: what the course end date was worked out from, and the last class (staff only). */
  courseEnd?: { start: string | null; weeks: number | null; basis: "rule" | "extension" | "correction" | null; lastClass: string | null; note: string | null; weeksNote: string | null };
  /** QUALIFICATION-BRIEF (owner 2026-11-27) */
  actualCompletionDate?: string | null; awardIssuedDate?: string | null; canEditDates?: boolean;
  personalDocuments?: { id: string; category: string; fileName: string | null; mimeType: string | null; bucket: string | null; path: string; isCurrent: boolean; createdAt: string }[];
  reason: string | null;
  note: string | null;
  studyReason: string | null;
  fundingSource: string | null;
  /** MULTI-COURSE (MC-1): why a Tentative course can't start yet (null message = it may start); canOverride = this RTO Manager may start it with a reason. */
  /** MULTI-COURSE (MC-2): the agency and agent of this Qualification (direct = Direct, no agency, no commission). */
  /** MC-3: a later course's material fee (absent for a first or only course). */
  // rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses; no configurable value.
  /** MC-4: the start checklist of a later course while it is Tentative. */
  /** MC-6: a course added by staff (Add another course). */
  /** MC-6: every CoE recorded for this later course, newest first (number, dates, document). */
  coeVersions?: { coeNumber: string; start: string; end: string; documentId: string; reason: string; recordedByName: string; recordedAt: string }[];
  added?: { addedByName: string; addedAt: string; note: string | null; cancelledAt: string | null; cancelReason: string | null; canCancel: boolean } | null;
  nextStart?: { course: string; previousDone: boolean; waitMessage: string | null; paymentPlan: boolean; trainingPlan: boolean; batch: boolean; coe: boolean; materialFeeCents: number | null; materialFeeMissing: boolean; materialFeeUnpaid: boolean; left: string[]; canStart: boolean; allowed: boolean } | null;
  // rule-policy: technical multi-course 2026-12-23 owner (MC-4): an Admin starts the next course with its plans in place; no configurable value.
  laterFee?: { state: "waiting_offer" | "scheduled" | "invoiced" | "cancelled"; amountCents: number | null; missing: boolean; previousCourse: string | null; previousCompleted: boolean | null; dueDate: string | null; invoiceId: string | null; invoiceNumber: string | null; note: string | null } | null;
  agency?: { id: string | null; name: string | null; direct: boolean; agentId: string | null; agentName: string | null; reason: string | null; changedAt: string | null; canChange: boolean; confirmed?: boolean } | null;
  startCheck?: { message: string | null; kind?: "running" | "earlier" | "withdrawn"; owedCents?: number; studyDone?: boolean; canOverride?: boolean } | null;
  canChange: boolean;
  canUndo: boolean;
  moves: { status: QualificationStatus; label: string }[];
  reasons: { id: string; status: string; label: string; isOther: boolean }[];
  units: { unitId: string; code: string; name: string; startDate: string | null; endDate: string | null; assessment: string | null; assessmentOn: string | null; avetmissOutcome: string | null; hasResult: boolean }[];
  documents: QualificationDocument[];
  history: { id: string; from: string | null; fromLabel: string; to: string; toLabel: string; reason: string | null; note: string | null; evidenceId: string | null; effectiveOn: string; by: string | null; at: string }[];
  tasks: QualificationTask[];
}

/** What a student or agent sees on an application: status, dates and their documents (no reasons or internal notes). */
export interface PortalQualification {
  id: string;
  status: QualificationStatus;
  label: string;
  courseCode: string | null;
  courseName: string | null;
  intakeName: string | null;
  startDate: string | null;
  endDate: string | null;
  resumeDate: string | null;
  documents: { id: string; kind: string; title: string; fileName: string | null }[];
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw documentError(name, error);
  return data as T;
}

/**
 * QUALIFICATION-FILTERS (owner 2026-11-27): the open tasks behind the list's "Needs placement" (Place student manually: the placement
 * at Enrolled did not go through, so there may be no Qualification yet) and "PRISMS to report" filters. Staff read qualification_tasks.
 */
export interface OpenQualificationTask {
  // rule-policy: technical qualification-filters Display only: the list filters read the open tasks the database raised; no rule is decided here.
  id: string; kind: "place_manually" | "prisms_report"; title: string; detail: string | null; dueOn: string | null;
  enrolmentId: string | null; applicationId: string | null; studentId: string | null; studentName: string | null; applicationReference: string | null;
}
export async function openQualificationTasks(kind: OpenQualificationTask["kind"]): Promise<OpenQualificationTask[]> {
  const { data, error } = await supabase.from("qualification_tasks")
    // rule-policy: technical qualification-filters Display only: the list filters read the open tasks the database raised; no rule is decided here.
    .select("id, kind, title, detail, due_on, enrolment_id, application_id, student_id, student:enrollment_students(full_name), application:enrollment_applications(reference)")
    .eq("status", "open").eq("kind", kind).order("due_on", { ascending: true, nullsFirst: false });
  if (error) throw new Error(error.message);
  // rule-policy: technical qualification-filters Display only: the list filters read the open tasks the database raised; no rule is decided here.
  type Row = { id: string; kind: OpenQualificationTask["kind"]; title: string; detail: string | null; due_on: string | null; enrolment_id: string | null; application_id: string | null;
    student_id: string | null; student: { full_name: string | null } | { full_name: string | null }[] | null; application: { reference: string | null } | { reference: string | null }[] | null };
  const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v);
  return ((data ?? []) as Row[]).map((r) => ({ id: r.id, kind: r.kind, title: r.title, detail: r.detail, dueOn: r.due_on, enrolmentId: r.enrolment_id, applicationId: r.application_id,
    studentId: r.student_id, studentName: one(r.student)?.full_name ?? null, applicationReference: one(r.application)?.reference ?? null }));
}

export const listQualifications = (filter: { status?: string[]; search?: string; studentId?: string; applicationId?: string } = {}) =>
  rpc<QualificationRow[]>("qualification_list", {
    p_status: filter.status?.length ? filter.status : null,
    p_search: filter.search?.trim() || null,
    p_student: filter.studentId ?? null,
    p_application: filter.applicationId ?? null,
  });

export const getQualification = async (id: string) => {
  // rule-policy: technical sql-suites-green-3 2026-12-29 owner (SQL-SUITES-GREEN-3): history lines of the same moment keep the order they happened in; display only.
  const q = await rpc<QualificationDetail>("qualification_get", { p_enrolment: id });
  return q?.history ? { ...q, history: newestFirst(q.history, (h) => h) } : q;
};

// DEFERRAL-REQUESTS (owner, 2026-12-04): a deferral is requested by staff for the student; an Admin / RTO Manager approves or rejects it.
export interface DeferralRequest {
  id: string; enrolmentId: string; effectiveOn: string; resumeDate: string; reason: string; note: string | null; evidenceId: string | null;
  status: "pending" | "approved" | "rejected"; requestedAt: string; requestedBy: string | null; decidedAt: string | null; decidedBy: string | null; decisionNote: string | null; requestedVia?: "staff" | "student";
  /** qualification_deferral_request_json adds the student and course */ studentId?: string; studentName?: string | null; courseCode?: string | null; courseName?: string | null;
}
/** The pending requests (no id) or every request of one Qualification, newest first. */
export const listDeferralRequests = (enrolmentId?: string) => rpc<DeferralRequest[]>("qualification_deferral_requests_list", { p_enrolment: enrolmentId ?? null });
export const requestDeferral = (input: { id: string; effectiveOn: string; resumeDate: string; reason: string; note?: string; evidenceId?: string }) =>
  rpc<DeferralRequest>("qualification_deferral_request", { p_enrolment: input.id, p_effective: input.effectiveOn, p_resume: input.resumeDate, p_reason: input.reason,
    p_note: input.note || null, p_evidence: input.evidenceId || null });
/** DEFERRAL-RETURN-AT-UNIT-START: the days the student can come back on (a unit of theirs starts), after `from`. */
export type ReturnOption = { date: string; units: { code: string; name: string; batchType: string | null }[] };
export const deferralReturnOptions = (enrolmentId: string, from: string, portal = false) =>
  rpc<ReturnOption[]>(portal ? "portal_deferral_return_options" : "qualification_deferral_return_options", { p_enrolment: enrolmentId, p_from: from });
export const returnOptionLabel = (o: ReturnOption) =>
  `${new Date(`${o.date}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" })} · ${o.units.map((u) => u.code).join(", ")} starts`;
export const decideDeferral = (requestId: string, approve: boolean, note?: string) =>
  rpc<DeferralRequest>("qualification_deferral_decide", { p_request: requestId, p_approve: approve, p_note: note || null });

// MULTI-COURSE MC-7: the student leaves the package: the later courses not started yet are withdrawn and their scheduled fees removed
// (preview: only which ones).
// rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
export const leaveQualificationPackage = (input: { id: string; reason: string; note?: string; preview?: boolean }) =>
  rpc<{ ok: boolean; cancelled: string[] }>("qualification_leave_package", { p_enrolment: input.id, p_reason: input.reason, p_note: input.note || null, p_preview: Boolean(input.preview) });

export const setQualificationStatus = (input: { id: string; status: string; reason?: string; note?: string; effectiveOn?: string; resumeDate?: string; evidenceId?: string }) =>
  rpc<QualificationRow>("qualification_set_status", {
    p_enrolment: input.id, p_status: input.status, p_reason: input.reason || null, p_note: input.note || null,
    p_effective_on: input.effectiveOn || null, p_resume_date: input.resumeDate || null, p_evidence: input.evidenceId || null,
  });

// MULTI-COURSE (MC-1): an RTO Manager starts a course after a cancelled one, with a reason (the status reason from the list stays).
// rule-policy: technical multi-course 2026-12-23 owner (MC-1): after a cancelled course only an RTO Manager starts the next, with a reason; no configurable value.
// MULTI-COURSE (MC-2): an Admin or RTO Manager sets the agency of one Qualification (or Direct), with a reason; commission already earned stays.
// rule-policy: technical multi-course 2026-12-23 owner (MC-2): agency per qualification; Admin / RTO Manager change with a reason; no configurable value.
export type QualificationAgencyOption = { id: string; name: string; direct: boolean; agreementInForce: boolean; agents: { id: string; name: string }[] };
export const qualificationAgencyOptions = () => rpc<QualificationAgencyOption[]>("qualification_agency_options", {});
export const setQualificationAgency = (id: string, agencyId: string, agentId: string | null, reason: string) =>
  // rule-policy: security multi-course 2026-12-23 owner (MC-2): an agency sees only its own courses of a student; no configurable value.
  rpc<{ ok: boolean; direct: boolean; agreementInForce: boolean }>("qualification_set_agency", { p_enrolment: id, p_agency: agencyId, p_agent: agentId, p_reason: reason });

/** MC-4: an Admin / RTO Manager starts a later course (payment plan and training plan required; an unpaid material fee needs a reason). */
export const startNextQualification = (input: { id: string; reason?: string; note?: string; effectiveOn?: string; feeReason?: string }) =>
  // rule-policy: technical multi-course 2026-12-23 owner (MC-4): an Admin starts the next course with its plans in place; no configurable value.
  rpc<QualificationRow>("qualification_start_next", { p_enrolment: input.id, p_reason: input.reason || null, p_note: input.note || null, p_effective_on: input.effectiveOn || null, p_fee_reason: input.feeReason || null });

/** MC-5: an Admin / RTO Manager records the CoE number of a later course while it is Tentative. MC-6: with the CoE document and the course dates on it. */
export const setQualificationCoe = async (id: string, input: { coeNumber: string; reason: string; start: string; end: string; file: File }) =>
  // rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
  rpc<{ ok: boolean; coeNumber: string }>("qualification_set_coe", { p_enrolment: id, p_number: input.coeNumber, p_reason: input.reason, p_start: input.start, p_end: input.end,
    p_file_name: input.file.name, p_mime: input.file.type, p_content: toBase64(new Uint8Array(await input.file.arrayBuffer())) });

/** MULTI-COURSE (MC-6): Add another course (Admin / RTO Manager). */
// rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
export interface AddCourseIntake { id: string; label: string; start: string; end: string | null; load: "coe" | "voe" }
export interface AddCourseOptions {
  courses: { id: string; code: string; name: string; level: string | null; intakes: AddCourseIntake[] }[];
  agencies: QualificationAgencyOption[];
}
export interface AddCoursePreview {
  course: { id: string; code: string; name: string; level: string | null; aqf: number | null };
  kind: "CoE" | "VoE" | "Domestic";
  intake: { id: string | null; label: string; start: string; end: string | null; joinDate: string | null; weeks: number | null };
  waitsFor: { id: string; code: string; name: string | null; status: string; statusLabel: string; start: string | null; end: string | null } | null;
  gapDays: number | null;
  materialFee: { cents: number | null; missing: boolean; due: string };
  commission: { direct: boolean; agency: string | null; agent: string | null; agreementInForce: boolean; text: string };
  blocks: string[];
  warnings: string[];
  canSave: boolean;
  email: string;
}
export interface AddCourseInput { studentId: string; courseId: string; kind: "coe" | "voe" | "domestic"; intakeId: string | null; start: string; agencyId: string | null; agentId: string | null; note?: string }
export const canChangeQualifications = () => rpc<boolean>("qualification_can_change", {});
export const addCourseOptions = (studentId: string) => rpc<AddCourseOptions>("qualification_add_course_options", { p_student: studentId });
export const addCoursePreview = (i: AddCourseInput) => rpc<AddCoursePreview>("qualification_add_course_preview", { p_student: i.studentId, p_course: i.courseId, p_kind: i.kind, p_intake: i.intakeId, p_agency: i.agencyId, p_agent: i.agentId, p_start: i.start });
/** COURSE-END-DATE: the real starts of the course after the student's latest course ends. */
export const addCourseStarts = (studentId: string, courseId: string, kind: AddCourseInput["kind"]) => rpc<NextStarts>("qualification_add_course_starts", { p_student: studentId, p_course: courseId, p_kind: kind });
// rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
export const addCourse = (i: AddCourseInput) => rpc<{ ok: boolean; enrolmentId: string }>("qualification_add_course", { p_student: i.studentId, p_course: i.courseId, p_kind: i.kind, p_intake: i.intakeId, p_agency: i.agencyId, p_agent: i.agentId, p_note: i.note || null, p_start: i.start });
export const cancelAddedCourse = (id: string, reason: string) => rpc<{ ok: boolean }>("qualification_cancel_added", { p_enrolment: id, p_reason: reason });
/** MC-6: the agency uploads a file on its own course (only it, SLIT staff and the student open it). */
export async function addAgencyCourseFile(input: { id: string; title: string; file: File }) {
  const content = toBase64(new Uint8Array(await input.file.arrayBuffer()));
  // rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
  return rpc<string>("qualification_agency_document_add", { p_enrolment: input.id, p_title: input.title, p_file_name: input.file.name, p_mime: input.file.type || "application/octet-stream", p_content: content });
}

export const startQualificationLater = (input: { id: string; reason?: string; override: string; note?: string; effectiveOn?: string }) =>
  rpc<QualificationRow>("qualification_start_later", { p_enrolment: input.id, p_reason: input.reason || null, p_override: input.override, p_note: input.note || null, p_effective_on: input.effectiveOn || null });

// rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value.
export const undoQualification = (id: string, reason: string, note = "") => rpc<QualificationRow>("qualification_undo", { p_enrolment: id, p_reason: reason, p_note: note });
/** QUALIFICATION-BRIEF: an Admin changes commencement and expected completion (logged in the history). */
export const setQualificationDates = (id: string, commencement: string, expected: string, note = "") =>
  // rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value.
  rpc<QualificationDetail>("qualification_set_dates", { p_enrolment: id, p_commencement: commencement, p_expected: expected, p_note: note });

export const closeQualificationTask = (id: string, reference: string, note: string) =>
  rpc<void>("qualification_task_close", { p_task: id, p_reference: reference || null, p_note: note || null });

export const portalQualifications = (applicationId: string) => rpc<PortalQualification[]>("portal_qualifications", { p_application: applicationId });

const toBase64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

export async function addQualificationDocument(input: { id: string; kind: string; title: string; file: File; studentVisible: boolean }) {
  const content = toBase64(new Uint8Array(await input.file.arrayBuffer()));
  return rpc<string>("qualification_document_add", {
    p_enrolment: input.id, p_kind: input.kind, p_title: input.title, p_file_name: input.file.name,
    p_mime: input.file.type || "application/octet-stream", p_content: content, p_student_visible: input.studentVisible,
  });
}

/** Opens (downloads) a Qualification document; the database checks who may read it. */
/** PDF-PREVIEW (owner 2026-12-21): a stored Qualification document as bytes (the preview drawer). */
export async function qualificationDocumentFile(documentId: string): Promise<{ bytes: Uint8Array; fileName: string }> {
  const doc = await rpc<{ fileName: string; mimeType: string; content: string }>("qualification_document_get", { p_document: documentId });
  return { bytes: Uint8Array.from(atob(doc.content), (c) => c.charCodeAt(0)), fileName: doc.fileName };
}
export async function openQualificationDocument(documentId: string) {
  const doc = await rpc<{ fileName: string; mimeType: string; content: string }>("qualification_document_get", { p_document: documentId });
  const bytes = Uint8Array.from(atob(doc.content), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: doc.mimeType }));
  const link = document.createElement("a");
  link.href = url;
  link.download = doc.fileName;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * The application's uploaded files are copied onto the Qualification (a new copy, never a shared file): the database lists them as
 * pending, a staff screen reads each from storage and stores the copy. Returns how many were copied.
 */
export async function copyPendingDocuments(documents: QualificationDocument[]): Promise<number> {
  let copied = 0;
  for (const doc of documents) {
    if (doc.copyState !== "pending" || !doc.sourceBucket || !doc.sourcePath) continue;
    let content = "";
    try {
      const { data, error } = await supabase.storage.from(doc.sourceBucket).createSignedUrl(doc.sourcePath, 120);
      if (!error && data?.signedUrl) {
        const res = await fetch(data.signedUrl);
        if (res.ok) content = toBase64(new Uint8Array(await res.arrayBuffer()));
      }
    } catch {
      content = "";
    }
    await rpc<void>("qualification_document_store_copy", { p_document: doc.id, p_content: content });
    if (content) copied++;
  }
  return copied;
}

/** After "Mark as enrolled": copy the application's files onto the new Qualification(s). */
export async function copyApplicationDocumentsToQualifications(applicationId: string) {
  const rows = await listQualifications({ applicationId });
  for (const row of rows) {
    const detail = await getQualification(row.id);
    await copyPendingDocuments(detail.documents);
  }
}

export const DOCUMENT_KIND_LABELS: Record<string, string> = {
  coe: "CoE", voe: "VoE", signed_offer: "Signed offer", application_document: "From the application", evidence: "Evidence", certificate: "Certificate", other: "Other",
  induction: "Induction form", oshc: "Health insurance (OSHC)", photo: "ID card photo",
};

export const TASK_KIND_LABELS: Record<QualificationTask["kind"], string> = {
  place_manually: "Place student manually", prisms_report: "Report in PRISMS", refund_check: "Check for a refund", resume_check: "Resume or extend",
  induction_change: "Induction: details to correct",
  induction_placement: "Induction done: placement needs attention",
  payment_plan: "Set up the payment plan",
  course_waiting: "Course waiting",
  next_course_ready: "Next course ready",
  course_dates_review: "Review the later course's dates",
  last_class_late: "Classes run past the course end date",
};

export const formatQualificationDate = (iso: string | null | undefined) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "2-digit", month: "short", year: "numeric" }) : "";
