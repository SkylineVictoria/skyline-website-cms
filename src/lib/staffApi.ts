import type { StaffForm } from "@/lib/staffForm";
import { supabase } from "@/pages/admin/lib/supabase";
import { hrNumber } from "@/lib/hrRules";
import type { Leaving } from "@/lib/leaving";
import type { StaffDocCategory, StaffDocReview, StaffRole, StaffStatus } from "@/lib/staffStatus";

export type { StaffDocCategory } from "@/lib/staffStatus";

/** Browser-side calls for staff self-registration. Every write is a SECURITY DEFINER function (the hr schema is not exposed). */

export interface StaffProfile {
  id: string; first_name: string; middle_name: string; last_name: string; date_of_birth: string | null; email: string; phone_e164: string;
  address_street: string; address_line2: string; address_suburb: string; address_state: string; address_postcode: string; address_country: string;
  emergency_name: string; emergency_relationship: string; emergency_phone_e164: string | null; is_australian_citizen: boolean | null;
  /** Read from the documents or typed in the onboarding wizard (20261112090000). */
  nationality: string; passport_number: string; visa_subclass: string; visa_conditions: string;
  /** Tax and super (20261112110000): the declaration answers and the super choice; '' = unanswered. No tax file number is ever stored; an HR admin gives it to Xero. */
  tax_residency: string; tax_free_threshold: string; study_loan: string; super_choice: string;
  super_fund_name: string; super_fund_abn: string; super_usi: string; super_member_number: string;
  status: StaffStatus; created_at: string; updated_at: string;
}
export interface StaffApplicationRow { id: string; requested_role: StaffRole | null; submitted_at: string | null; review_note: string; reviewed_at: string | null }
export interface StaffDocument {
  id: string; category: string; filename: string; mimeType: string; fileSize: number; storagePath: string;
  extractionStatus: "pending" | "processing" | "done" | "no_fields" | "failed" | "unavailable"; extracted: Record<string, string>; extractionError?: string | null;
  createdAt: string; expiryDate: string | null; status: StaffDocReview; reviewNote: string; reviewedAt: string | null;
  /** STAFF-DOC-RENAME: the name staff gave it (null = its type). */
  title?: string | null;
}
/** hr.staff_doc_summary: required document types, how many have a file, how many are fully approved, any expiring within 30 days. */
export interface StaffDocSummary { required: number; uploaded: number; files?: number; approved: number; rejected: number; expiringSoon: boolean; nextExpiry: string | null }
export interface StaffEvent { from: StaffStatus | null; to: StaffStatus; actorKind: string; note: string; at: string }
/** hr.employment (HR-02j): the employment details; the joining date is set at activation. */
export interface StaffEmployment {
  department: string; jobTitle: string; employmentType: "full_time" | "part_time" | "contract" | "casual" | null; joiningDate: string | null;
  /** The department of HR settings (HR-JOB-FORM-TIDY); null while only a name was typed. */ departmentId?: string | null; managerEmail?: string | null;
  managerId: string | null; managerName: string | null; workLocation: string; candidateId: string | null; since: string;
  /** The work location from HRMS > Locations (null while none is chosen) and the pay type, i.e. the pay schedule's frequency. */
  locationId: string | null; payType: "fortnightly" | "monthly" | null;
}
/** A work location (hr.locations): the list admins manage under HRMS > Locations. */
export interface StaffLocation { id: string; name: string; address: string; isActive: boolean; updatedAt?: string; employeeCount?: number }
/** hr_staff_me: the signed-in person's own staff record (documents, employment and the signed offer once they are active). */
export interface MyStaff {
  profile: StaffProfile; status: StaffStatus; role: StaffRole | null; joiningDate: string | null; documents: StaffDocument[];
  employment: StaffEmployment | null; jobApplications: StaffJobApplication[];
  signedOffer: { id: string; signedAt: string; signedPath: string; filename: string } | null;
}

function fail(error: { message?: string } | null, fallback: string): never {
  throw new Error(error?.message || fallback);
}

export interface StaffApplyInput {
  firstName: string; lastName: string; email: string; phone: string; resume: File; agreed: boolean; captchaToken: string; website?: string;
  /** Careers (HR-02i): the open job applied for, an optional cover letter text and/or file. */
  jobId?: string; coverLetter?: string; coverLetterFile?: File | null;
}

/**
 * Sends the public staff application (multipart: details, resume, CAPTCHA token) to the staff-register function. No login is
 * created. A clash with an existing application gets the same thank-you as a success. Errors carry the field to highlight.
 */
export async function applyAsStaff(input: StaffApplyInput): Promise<void> {
  const body = new FormData();
  body.set("action", "apply");
  body.set("firstName", input.firstName);
  body.set("lastName", input.lastName);
  body.set("email", input.email);
  body.set("phone", input.phone);
  body.set("agreed", input.agreed ? "true" : "false");
  body.set("captchaToken", input.captchaToken);
  body.set("website", input.website ?? "");
  body.set("resume", input.resume, input.resume.name);
  if (input.jobId) body.set("jobId", input.jobId);
  if (input.coverLetter?.trim()) body.set("coverLetter", input.coverLetter);
  if (input.coverLetterFile) body.set("coverLetterFile", input.coverLetterFile, input.coverLetterFile.name);
  const { data, error } = await supabase.functions.invoke("staff-register", { body });
  if (error) {
    let message = error.message;
    let field: string | undefined;
    let body: unknown = null;
    const context = (error as { context?: unknown }).context;
    if (context instanceof Response) {
      try {
        const parsed = (await context.clone().json()) as { error?: string; field?: string };
        body = parsed;
        if (parsed?.error) message = parsed.error;
        field = parsed?.field;
      } catch { /* keep the generic message */ }
    }
    // The parsed body stays on `cause` so a 409 email_taken reaches the email field (isEmailTakenError).
    throw Object.assign(new Error(message || "We could not send your application. Please try again.", { cause: body ?? error }), { field });
  }
  if (data?.error) throw new Error(String(data.error));
}

/** After the Auth invite: offer_signed > active for the signed-in person (idempotent; returns My HR). */
export async function claimStaffAccount(): Promise<MyStaff | null> {
  const { data, error } = await supabase.rpc("hr_staff_claim_account");
  if (error) fail(error, "We could not finish setting up your staff account.");
  return (data ?? null) as MyStaff | null;
}

export async function getMyStaff(): Promise<MyStaff | null> {
  const { data, error } = await supabase.rpc("hr_staff_me");
  if (error) fail(error, "We could not load your staff record.");
  return (data ?? null) as MyStaff | null;
}

/** A short-lived signed link: the bucket is private, so files are never public URLs. */
export async function staffDocumentUrl(storagePath: string, seconds = 300): Promise<string> {
  const { data, error } = await supabase.storage.from("staff-documents").createSignedUrl(storagePath, seconds);
  if (error || !data?.signedUrl) throw new Error("The document could not be opened.");
  return data.signedUrl;
}

/** hr_staff_access: where the signed-in user stands ("none" when they have no staff application). */
export async function staffAccessState(): Promise<StaffStatus | "none"> {
  const { data, error } = await supabase.rpc("hr_staff_access");
  if (error) return "none";
  return (typeof data === "string" ? data : "none") as StaffStatus | "none";
}

/* ------------------------------------------------------------------ admin */

export interface StaffListRow {
  id: string; name: string; email: string; phone: string; status: StaffStatus; requestedRole: StaffRole | null; role: StaffRole | null;
  submittedAt: string | null; updatedAt: string; docs: StaffDocSummary; hasResume?: boolean; inviteExpiresAt?: string | null; emailFailed?: boolean; jobTitle?: string | null;
  department?: string; joiningDate?: string | null; employmentType?: string | null; /** A last working day is set. */ leaving?: Leaving | null;
}
/** A job application on the person's record (HR-02i/j): Careers or a manual candidate, with its recruitment stage. */
export interface StaffJobApplication {
  id: string; jobId: string; jobTitle: string; jobStatus: "draft" | "open" | "closed"; status: "applied" | "hired" | "declined" | "withdrawn";
  stage: "screening" | "shortlisted" | "interview" | "selected"; source: "careers" | "manual"; appliedAt: string; decidedAt: string | null; decisionNote: string;
  coverLetter: string; coverLetterFile: { filename: string; storagePath: string; mimeType: string | null } | null;
}
export interface StaffInvite { id: string; purpose: "documents" | "reupload" | "offer" | "account"; createdAt: string; expiresAt: string; usedAt: string | null; lastSeenAt: string | null; state: "live" | "used" | "revoked" | "replaced" | "expired" }
export interface StaffOffer {
  id: string; filename: string; fileSize: number; storagePath: string; sha256: string; uploadedAt: string; sentAt: string | null; withdrawnAt: string | null;
  signedAt: string | null; signerName: string | null; signedPath: string | null; signedSha256: string | null;
}
export interface StaffEmail { id: number; kind: string; audience: "applicant" | "admin"; state: "queued" | "sending" | "sent" | "failed" | "skipped"; createdAt: string; sentAt: string | null; error: string | null; attempts: number; retryable: boolean }
export interface StaffApplicationDetail extends StaffApplicationRow {
  resume_path: string | null; resume_filename: string | null; resume_mime: string | null; resume_size: number | null; account_invited_at: string | null; files_purged_at: string | null;
}
export interface StaffDetail {
  profile: StaffProfile; application: StaffApplicationDetail; documents: StaffDocument[]; requiredCategories: StaffDocCategory[]; summary: StaffDocSummary;
  roles: Array<{ role: StaffRole; grantedAt: string; revokedAt: string | null }>; events: StaffEvent[]; hasCmsAccess: boolean; hasAccount: boolean;
  invites: StaffInvite[]; offers: StaffOffer[]; emails: StaffEmail[]; emailFailed: boolean; jobApplications: StaffJobApplication[]; employment: StaffEmployment | null;
  /** STUDIO-FORMS-REST: the added questions of the registration form this person started with, and their answers. */ registrationForm?: StaffForm | null;
}
/** The editable employment fields (hr_admin_staff_employment_save); the joining date is set at activation, not here. */
export interface StaffEmploymentForm { departmentId: string; jobTitle: string; employmentType: "full_time" | "part_time" | "contract" | "casual" | ""; managerId: string; locationId: string }

/** One or more statuses (p_statuses); an empty list means every status. */
export async function adminListStaff(statuses: readonly StaffStatus[], search: string, limit = 50, offset = 0): Promise<{ total: number; rows: StaffListRow[] }> {
  const { data, error } = await supabase.rpc("hr_admin_staff_list", { p_statuses: statuses.length ? statuses : null, p_search: search || null, p_limit: limit, p_offset: offset });
  if (error) fail(error, "The staff list could not be loaded.");
  return data as { total: number; rows: StaffListRow[] };
}

/** Delete a staff record that is not Active (the database refuses anyone with work or signing records), then its files. */
export async function adminDeleteStaff(id: string): Promise<{ email: string; filesLeft: number }> {
  // rule-policy: technical rpc-call hr_admin_staff_delete decides what may be deleted.
  const { data, error } = await supabase.rpc("hr_admin_staff_delete", { p_id: id });
  if (error) fail(error, "The staff member could not be deleted.");
  // STAFF-DELETE-LOGIN-AND-FILES (owner 2026-12-09): signed documents and offer letters go too (signing-documents and staff-documents).
  const result = data as { email: string; paths: string[]; signingPaths?: string[] };
  let filesLeft = 0;
  for (const [bucket, paths] of [["staff-documents", result.paths], ["signing-documents", result.signingPaths ?? []]] as const) {
    if (!paths.length) continue;
    const { error: removeError } = await supabase.storage.from(bucket).remove([...paths]);
    // rule-policy: technical cleanup-count The record is already gone; files that could not be removed are only counted.
    if (removeError) filesLeft += paths.length;
  }
  return { email: result.email, filesLeft };
}

export async function adminStaffDetail(id: string): Promise<StaffDetail> {
  const { data, error } = await supabase.rpc("hr_admin_staff_detail", { p_id: id });
  if (error) fail(error, "The application could not be loaded.");
  return data as StaffDetail;
}

export async function adminReviewStaffDocument(documentId: string, decision: "approved" | "rejected", note: string): Promise<StaffDetail> {
  const { data, error } = await supabase.rpc("hr_admin_staff_document_review", { p_doc: documentId, p_decision: decision, p_note: note || null });
  if (error) fail(error, "The review could not be saved.");
  return data as StaffDetail;
}

/* ------------------------------------------------------------------ admin actions (HR-02g) */

/** What staff-admin answers. A link email that could not be sent cancels that link (emailSent false, linkCancelled true); with
 *  email switched off the link is returned ONCE (link) for the admin to pass on. */
export interface StaffAdminResult {
  detail?: StaffDetail | null; emailSent?: boolean; linkCancelled?: boolean; link?: string; note?: string; expiresAt?: string;
  inviteSent?: boolean; activated?: boolean; existingLogin?: boolean; resent?: boolean; offer?: StaffOffer; pages?: number; profileId?: string;
  ok?: boolean; which?: "resume" | "cover_letter"; filename?: string;
  /** Onboarding flow: a generated letter (title, template), the offer sent with the login, an email that failed and was undone. */
  title?: string; templateName?: string; needsPassword?: boolean; firstSend?: boolean; rolledBack?: boolean; missing?: string[];
  /** offer_preview: the PDF exactly as it will be sent (base64), the letter's HTML and whether it differs from the template's render. */
  pdfBase64?: string; html?: string; edited?: boolean; unsupported?: string; code?: string;
}
export class StaffAdminError extends Error {
  readonly status: number;
  readonly result: StaffAdminResult;
  /** `cause` is the parsed body too, so isEmailTakenError(err) sees a 409 email_taken. */
  constructor(message: string, status: number, result: StaffAdminResult) { super(message, { cause: result }); this.status = status; this.result = result; }
}

async function staffAdmin(body: Record<string, unknown> | FormData): Promise<StaffAdminResult> {
  const { data, error } = await supabase.functions.invoke("staff-admin", { body });
  if (error) {
    let message = error.message, status = 500, result: StaffAdminResult = {};
    const context = (error as { context?: unknown }).context;
    if (context instanceof Response) {
      status = context.status;
      try { const parsed = (await context.clone().json()) as StaffAdminResult & { error?: string }; result = parsed; if (parsed?.error) message = parsed.error; } catch { /* keep the generic message */ }
    }
    throw new StaffAdminError(message || "That could not be done.", status, result);
  }
  return (data ?? {}) as StaffAdminResult;
}

export const staffAdminActions = {
  sendLink: (profileId: string, purpose: "documents" | "reupload") => staffAdmin({ action: "send_invite", profileId, purpose }),
  revokeLink: (profileId: string) => staffAdmin({ action: "revoke_invite", profileId }),
  reject: (profileId: string, note: string, notify: boolean) => staffAdmin({ action: "reject", profileId, note, notify }),
  uploadOffer: (profileId: string, file: File) => {
    const form = new FormData();
    form.set("action", "offer_upload"); form.set("profileId", profileId); form.set("file", file, file.name);
    return staffAdmin(form);
  },
  sendOffer: (profileId: string) => staffAdmin({ action: "offer_send", profileId }),
  /** Onboarding flow: the document link from the employee page (a Careers applicant is hired for their open job application). */
  sendDocuments: (profileId: string) => staffAdmin({ action: "send_documents", profileId }),
  /** Fills an offer letter template for the person and stores the PDF with the rendered letter. */
  generateOffer: (profileId: string, templateId: string, html?: string | null, answers: Record<string, string> = {}) => staffAdmin({ action: "offer_generate", profileId, templateId, answers, ...(html ? { html } : {}) }),
  /** The letter as the PDF will look (same letterhead, fonts and header), filled in, with the admin's edits when given. Nothing is stored. */
  previewOffer: (profileId: string, templateId: string, html?: string | null, answers: Record<string, string> = {}) => staffAdmin({ action: "offer_preview", profileId, templateId, answers, ...(html ? { html } : {}) }),
  /** Staff > Employees: a sign-in link for an ACTIVE employee who never came through onboarding (My HR: punch in / out, timesheet, leave). */
  inviteLogin: (profileId: string) => staffAdmin({ action: "invite_login", profileId }),
  /** Sends the prepared offer with the person's login (one email with a one-time set-password link). Also the resend. */
  sendOfferWithLogin: (profileId: string, emailTemplateId: string | null) => staffAdmin({ action: "offer_send_login", profileId, emailTemplateId }),
  /** A new one-time set-password link, while the person has not chosen a password. */
  resendLogin: (profileId: string) => staffAdmin({ action: "resend_login", profileId }),
  withdrawOffer: (profileId: string, note: string) => staffAdmin({ action: "offer_withdraw", profileId, note }),
  activate: (profileId: string, role: StaffRole, joiningDate: string, confirmAdmin: boolean) => staffAdmin({ action: "activate", profileId, role, joiningDate, confirmAdmin }),
  resendActivation: (profileId: string) => staffAdmin({ action: "resend_activation", profileId }),
  retryEmail: (emailId: number) => staffAdmin({ action: "retry_email", emailId }),
  /** HR-02i: an application on the person's behalf, then the document link at once. */
  add: (person: { firstName: string; lastName: string; email: string; phone?: string; roleType?: string | null; offerFirst?: boolean }) => staffAdmin({ action: "add", ...person }),
  /** HR-02j Candidates: "Hire and send document link" for a candidate application (selected stage); answers like sendLink, plus profileId. */
  hire: (applicationId: string) => staffAdmin({ action: "hire", applicationId }),
  /** HR-02j: a manual candidate's resume or cover letter, checked by content and stored by the function. */
  candidateFile: (applicationId: string, which: "resume" | "cover_letter", file: File) => {
    const form = new FormData();
    form.set("action", "candidate_file"); form.set("applicationId", applicationId); form.set("which", which); form.set("file", file, file.name);
    return staffAdmin(form);
  },
};

/** The employment details on Staff > Employees (department, title, type, manager, location). */
export async function adminSaveEmployment(id: string, form: StaffEmploymentForm): Promise<StaffDetail> {
  const { data, error } = await supabase.rpc("hr_admin_staff_employment_save", { p_id: id, p_employment: { ...form, employmentType: form.employmentType || null, managerId: form.managerId || null, locationId: form.locationId || null } });
  if (error) fail(error, "The employment details could not be saved.");
  return data as StaffDetail;
}

async function adminRpc(name: string, args: Record<string, unknown>, fallback: string): Promise<StaffDetail> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) fail(error, fallback);
  return data as StaffDetail;
}
/** `removeAccess`: for someone who is also an Admin or Editor, whether that access goes too; null is refused by the database for them (STAFF-USERS). */
/** `lastDay`: today makes them inactive at once, a later day after it is over (HR-JOB-FORM-TIDY); saving again changes the day. */
export const adminDeactivateStaff = (id: string, note: string, removeAccess: boolean | null, lastDay: string) => adminRpc("hr_admin_staff_deactivate", { p_id: id, p_note: note || null, p_remove_access: removeAccess, p_last_day: lastDay || null }, "That could not be done.");
/** They stay: the last working day is removed. */
export const adminKeepActive = (id: string) => adminRpc("hr_admin_staff_keep_active", { p_id: id }, "That could not be done.");
export interface LeavingPreview {
  /** Today in Melbourne. */ today: string; /** After the last day; from today when that is today. */ classes: number; firstClass: string | null; onlyTrainerOf: string | null;
  leave: { type: string; from: string; to: string; status: "pending" | "approved"; after: boolean }[]; /** Pay periods with hours that nobody approved yet. */ hours: { from: string; to: string }[]; requests: number;
}
export async function adminLeavingPreview(id: string, lastDay: string | null): Promise<LeavingPreview> {
  const { data, error } = await supabase.rpc("hr_admin_staff_leaving_preview", { p_id: id, p_last_day: lastDay });
  if (error) fail(error, "Their classes, leave and hours could not be read.");
  return data as LeavingPreview;
}
/** `jobType`: needed for somebody who has none yet (HR-CASUAL-LEAVE). */
export const adminReactivateStaff = (id: string, note: string, jobType = "") => adminRpc("hr_admin_staff_activate", { p_id: id, p_note: note || null, ...(jobType ? { p_job_type: jobType } : {}) }, "That could not be done.");
export const adminReopenStaff = (id: string, note: string) => adminRpc("hr_staff_reopen", { p_id: id, p_note: note }, "That could not be done.");

/* ------------------------------------------------------------------ onboarding flow (stages, pay details, history) */

export type OnboardingStageKey = "applied" | "shortlisted" | "documents_requested" | "documents_submitted" | "documents_approved" | "pay_details" | "offer_sent" | "offer_signed" | "active";
export interface OnboardingStep { key: OnboardingStageKey; label: string; state: "done" | "current" | "todo"; at: string | null }
export interface OnboardingTimelineEntry {
  at: string; type: "status" | "action" | "recruitment" | "email"; action: string; detail: Record<string, unknown>;
  actorKind: "admin" | "applicant" | "system"; actorName: string;
}
export interface OnboardingPay {
  payScheduleId: string | null; payScheduleName: string | null; payBasis: "salary" | "hourly" | null; rate: number | null; ordinaryHoursWeek: number | null;
  usualWorkDays: number[] | null; award: string; xeroEmployeeId: string; xeroEmployeeName?: string | null; effectiveOrdinaryHoursWeek: number;
}
export interface OnboardingPayDetails {
  employment: StaffEmployment | null; pay: OnboardingPay; completedAt: string | null; schedules: Array<{ id: string; name: string; frequency: string }>;
  locations: StaffLocation[];
}
export interface OnboardingAccount {
  hasLogin: boolean; passwordSet: boolean; lastSignInAt: string | null;
  link: { sentAt: string; expiresAt: string; usedAt: string | null; state: "live" | "used" | "revoked" | "replaced" | "expired" } | null;
}
/** hr_admin_onboarding: where the person is in the nine stages, with the date of each step, the pay details, the login and the history. */
export interface StaffOnboarding {
  stage: OnboardingStageKey; index: number; closed: "rejected" | "inactive" | null; steps: OnboardingStep[];
  documentsApproved: boolean; documentsProblem: string | null; payComplete: boolean; payProblem: string | null;
  payDetails: OnboardingPayDetails; documentLinkSentAt: string | null; account: OnboardingAccount;
  offerLetter: { offerId: string; templateName: string; title: string; createdAt: string } | null;
  timeline: OnboardingTimelineEntry[];
  /** COURSE-TRAINERS: the courses this person teaches (staff_courses_get), when the database sends them. */
  courses?: { courseId: string; code: string; title: string; status: "suggested" | "confirmed" | "removed" }[];
}
export async function adminOnboarding(id: string): Promise<StaffOnboarding> {
  const { data, error } = await supabase.rpc("hr_admin_onboarding", { p_id: id });
  if (error) fail(error, "The onboarding progress could not be loaded.");
  return data as StaffOnboarding;
}

/**
 * What an administrator sees on top of the onboarding record (hr_admin_onboarding_extras): the bank details MASKED, and the
 * "verified by admin" tick of each section (personal, bank, tax, and one per document type by its slug: passport, visa, english,
 * academic, driving-licence, health-insurance).
 */
export type OnboardingSection = "personal" | "bank" | "tax" | "passport" | "visa" | "english" | "academic" | "driving-licence" | "health-insurance";
export interface OnboardingCheck { verifiedAt: string; verifiedByName: string }
export interface OnboardingExtras {
  bank: { accountName: string; bsb: string; accountNumber: string; bankName: string; updatedAt: string; masked: boolean } | null;
  checks: Partial<Record<OnboardingSection, OnboardingCheck>>;
}
export async function adminOnboardingExtras(id: string): Promise<OnboardingExtras> {
  const { data, error } = await supabase.rpc("hr_admin_onboarding_extras", { p_id: id });
  if (error) fail(error, "The verification ticks could not be loaded.");
  return data as OnboardingExtras;
}
/** Ticks or unticks a section as verified (written to the history with who and when). */
export async function adminOnboardingCheck(id: string, section: OnboardingSection, verified: boolean): Promise<OnboardingExtras> {
  const { data, error } = await supabase.rpc("hr_admin_onboarding_check", { p_id: id, p_section: section, p_verified: verified });
  if (error) fail(error, "The tick could not be saved.");
  return data as OnboardingExtras;
}

/** The pay details form (hr_admin_onboarding_pay_save): everything the offer letter and payroll need, validated again by the database. */
export interface PayDetailsForm {
  jobTitle: string; departmentId: string; employmentType: "full_time" | "part_time" | "contract" | ""; startDate: string; locationId: string; managerId: string;
  payBasis: "hourly" | "salary" | ""; rate: string; payScheduleId: string; hoursPerWeek: string; award: string;
  /** COURSE-TRAINERS: optional, the courses they teach (saved as confirmed, source onboarding). */
  courseIds?: string[];
}
export async function adminSavePayDetails(id: string, form: PayDetailsForm): Promise<StaffOnboarding> {
  const { data, error } = await supabase.rpc("hr_admin_onboarding_pay_save", { p_id: id, p_details: form });
  if (error) fail(error, "The pay details could not be saved.");
  return data as StaffOnboarding;
}

/* ------------------------------------------------------------------ STAFF-SIGN: signed documents before activation */

export interface StaffSignedUpload { id: string; title: string; fileName: string; path: string; size: number; createdAt: string }
export interface StaffSigning { problem: string | null; uploads: StaffSignedUpload[] }
const SIGNED_BUCKET = "staff-signed-documents";

/** The signed copies uploaded for this person, and what still stops activation (null = they can be activated). */
export async function adminStaffSigning(id: string): Promise<StaffSigning> {
  const { data, error } = await supabase.rpc("hr_admin_staff_signed_uploads", { p_id: id });
  if (error) fail(error, "The signed documents could not be loaded.");
  return data as StaffSigning;
}

/** Uploads a copy signed on paper (PDF, image or Word, up to Business Rule hrms.signed_copy_upload_max_mib) and records it against the person. */
export async function adminUploadStaffSigned(id: string, title: string, file: File): Promise<void> {
  const maxMb = hrNumber("hrms.signed_copy_upload_max_mib", 15);
  if (file.size > maxMb * 1024 * 1024) throw new Error(`The file is larger than ${maxMb} MB.`);
  const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80) || "document";
  const path = `${id}/${crypto.randomUUID()}-${safe}`;
  const up = await supabase.storage.from(SIGNED_BUCKET).upload(path, file, { contentType: file.type || undefined, upsert: false });
  if (up.error) throw new Error(up.error.message || "The file could not be uploaded.");
  const { error } = await supabase.rpc("hr_admin_staff_signed_upload_add", { p_id: id, p_title: title, p_path: path, p_name: file.name, p_size: file.size });
  if (error) fail(error, "The document could not be saved.");
}

export async function adminRemoveStaffSigned(uploadId: string): Promise<void> {
  const { error } = await supabase.rpc("hr_admin_staff_signed_upload_remove", { p_upload: uploadId });
  if (error) fail(error, "The document could not be removed.");
}

export async function staffSignedUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(SIGNED_BUCKET).createSignedUrl(path, 120);
  if (error || !data?.signedUrl) throw new Error("The document could not be opened.");
  return data.signedUrl;
}

/* ------------------------------------------------------------------ TRAINER-PAY-INVOICES (owner 2026-12-22) */

export interface TrainerInvoice { id: string; path: string; filename: string; size: number; number: string | null; hours: number | null; amount: number | null;
  // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): client call; the database enforces the rule; no configurable value.
  hoursSource: "read" | "typed" | "none"; uploadedAt: string; uploadedBy: string | null; hoursChangedBy: string | null; hoursChangedAt: string | null }
// rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): client call; the database enforces the rule; no configurable value.
export type InvoiceMatch = "match" | "mismatch" | "no_hours" | "no_invoice";
export interface TrainerPayPeriod { periodId: string | null; start: string; end: string; payDate: string | null; current: boolean;
  hours: number; billable: number; nonBillable: number; classes: number; invoice: TrainerInvoice | null; older: number; match: InvoiceMatch }
export interface PaySchedule { id: string; name: string; frequency: string }
export interface TrainerPayPeriods { schedule: PaySchedule | null; canAttach: boolean; hasPayDetails: boolean; schedules: PaySchedule[]; periods: TrainerPayPeriod[] }

/** TRAINER-PAY-SCHEDULE: switch the trainer between the pay schedules (fortnightly / monthly); set first with the offer's pay details. */
export async function setTrainerPaySchedule(profileId: string, scheduleId: string): Promise<PaySchedule> {
  // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): client call; the database enforces the rule; no configurable value.
  const { data, error } = await supabase.rpc("hr_trainer_pay_schedule_set", { p_profile: profileId, p_schedule: scheduleId });
  // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): client call; the database enforces the rule; no configurable value.
  if (error) fail(error, "The pay schedule could not be changed.");
  return data as PaySchedule;
}

/** STAFF-DOC-RENAME: an Admin's own name for a staff document (empty = shown by its type). */
export async function renameStaffDocument(documentId: string, title: string): Promise<void> {
  // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): client call; the database enforces the rule; no configurable value.
  const { error } = await supabase.rpc("hr_admin_staff_doc_rename", { p_doc: documentId, p_title: title });
  if (error) fail(error, "The document could not be renamed.");
}

/** Delivered hours per pay period (billable / non-billable) with the invoice attached to each. */
export async function trainerPayPeriods(profileId: string, count = 12): Promise<TrainerPayPeriods> {
  const { data, error } = await supabase.rpc("hr_trainer_pay_periods", { p_profile: profileId, p_count: count });
  // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): client call; the database enforces the rule; no configurable value.
  if (error) fail(error, "The hours could not be loaded.");
  const r = data as TrainerPayPeriods;
  const n = (v: unknown) => Number(v ?? 0);
  return { ...r, periods: (r.periods ?? []).map((p) => ({ ...p, hours: n(p.hours), billable: n(p.billable), nonBillable: n(p.nonBillable),
    invoice: p.invoice ? { ...p.invoice, hours: p.invoice.hours === null ? null : n(p.invoice.hours), amount: p.invoice.amount === null ? null : n(p.invoice.amount) } : null })) };
}

/** Uploads the invoice file for a pay period and records it with the hours read (or typed). Replaces the period's current invoice. */
export async function attachTrainerInvoice(profileId: string, period: { start: string; end: string }, file: File,
  // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): client call; the database enforces the rule; no configurable value.
  read: { hours: number | null; source: "read" | "typed"; number: string | null; amount: number | null }): Promise<TrainerInvoice> {
  if (file.size > 15 * 1024 * 1024) throw new Error("The file is larger than 15 MB.");
  const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80) || "invoice.pdf";
  const path = `${profileId}/invoices/${period.start}-${crypto.randomUUID()}-${safe}`;
  const up = await supabase.storage.from(SIGNED_BUCKET).upload(path, file, { contentType: file.type || undefined, upsert: false });
  if (up.error) throw new Error(up.error.message || "The invoice could not be uploaded.");
  const { data, error } = await supabase.rpc("hr_trainer_invoice_attach", { p_profile: profileId, p_start: period.start, p_end: period.end, p_path: path,
    p_filename: file.name, p_size: file.size, p_hours: read.hours, p_hours_source: read.source, p_number: read.number, p_amount: read.amount });
  if (error) fail(error, "The invoice could not be saved.");
  return data as TrainerInvoice;
}

export async function setTrainerInvoiceHours(invoiceId: string, hours: number): Promise<TrainerInvoice> {
  // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): client call; the database enforces the rule; no configurable value.
  const { data, error } = await supabase.rpc("hr_trainer_invoice_hours_set", { p_invoice: invoiceId, p_hours: hours });
  // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): client call; the database enforces the rule; no configurable value.
  if (error) fail(error, "The hours could not be saved.");
  return data as TrainerInvoice;
}
