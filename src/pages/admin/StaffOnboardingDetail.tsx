import { brandText, rtoZone } from "@/lib/brandText";
import { useDataChanged } from "@/lib/liveData";
import { Modal } from "@/components/hr/HrDrawer";
import { ALERT, Badge, NOTICE, PageHeader, Saved } from "@/components/hr/HrUi";
import { Fragment, useCallback, useEffect, useState, type ReactNode } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { STAFF_EMPLOYEES_PATH, staffCandidatePath } from "@/pages/admin/lib/staffRoutes";
import { Button, Card, Field, Select, TextArea, TextInput, SidePopups } from "@/pages/admin/components/ui";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { reasonMissing } from "@/lib/reason";
import {
  StaffAdminError, adminStaffSigning, adminListStaff, adminOnboarding, adminOnboardingExtras, adminReactivateStaff, adminReopenStaff, adminReviewStaffDocument, adminStaffDetail, staffAdminActions, staffDocumentUrl, staffSignedUrl, renameStaffDocument,
  type OnboardingExtras, type StaffAdminResult, type StaffDetail, type StaffDocument, type StaffEmail, type StaffEmployment, type StaffOnboarding, type StaffSigning,
} from "@/lib/staffApi";
import SubjectSigningPanel from "@/pages/admin/components/signing/SubjectSigningPanel";
import EmployeeMessages from "@/pages/admin/components/hrms/EmployeeMessages";
import MessagePersonButton from "@/pages/admin/components/MessagePersonButton";
import OnboardingStepper from "@/pages/admin/components/hrms/OnboardingStepper";
import PayDetailsDialog from "@/pages/admin/components/hrms/PayDetailsDialog";
import { EmploymentPart } from "@/pages/admin/components/hrms/EmploymentDialog";
import InfoCard, { EmailText, type InfoRow } from "@/components/hr/InfoCard";
import { PersonHeader, PersonTabs } from "@/components/hr/PersonPage";
import { type MenuItem } from "@/pages/admin/components/rto/overlay";
import { openPersonMessages } from "@/lib/commPopup";
import SendOfferDialog from "@/pages/admin/components/hrms/SendOfferDialog";
import StaffSignedDocuments from "@/pages/admin/components/hrms/StaffSignedDocuments";
import TrainerPayInvoices from "@/pages/admin/components/hrms/TrainerPayInvoices";
import EmployeePayHours from "@/pages/admin/components/hrms/EmployeePayHours";
import { EXTRACTED_LABEL, SECTION, accountText, timelineText } from "@/pages/admin/lib/onboardingText";
import { READABLE_CATEGORIES, detailsOf, taxSuperRows } from "@/lib/staffOnboardingWizard";
import { staffFormAsked } from "@/lib/staffForm";
import { answerText } from "../../../supabase/functions/_shared/document-form";
import { money, fmtDate, fmtDay, fmtDateTime } from "@/lib/hrTime";
import { EMPLOYMENT_TYPE_LABEL, JOB_APPLICATION_STATUS_LABEL } from "@/lib/jobs";
import { PAY_TYPE_LABEL } from "../../../supabase/functions/_shared/hr-template";
import { usePayrollForm } from "@/pages/admin/components/hrms/usePayrollForm";
import PayrollCard, { PayrollNote, PayrollPartForm } from "@/pages/admin/components/hrms/PayrollCard";
import PersonLeave from "@/pages/admin/components/hrms/PersonLeave";
import StaffStatusPick from "@/pages/admin/components/hrms/StaffStatusPick";
import { staffCoursesGet, staffCoursesSet, forgetCourseTrainers, useHeldQualifications, heldStatusText, type HeldCode } from "@/pages/admin/lib/courseTrainers";
import { CoursesMultiSelect } from "@/pages/admin/lib/courseTrainersUi";
import StaffCoursesCard from "@/pages/admin/components/hrms/StaffCoursesCard";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";
import BankDetailsCard from "@/pages/admin/components/hrms/BankDetailsCard";
import { formatPhone } from "../../../supabase/functions/_shared/validation/phone";
import {
  EMAIL_KIND_LABEL, EMPLOYEE_ACTION, EXPIRING_SOON_DAYS, EMPLOYEE_ACTION_TARGET, ONBOARDING_STAGE_HINT, STAFF_DOC_LABEL, STAFF_STATUS_LABEL, STAFF_STATUS_TONE, employeeActions, expiryState, staffChecklist, staffDocSlug,
  type EmployeeAction, type StaffDocCategory, type StaffRole,
} from "@/lib/staffStatus";
import { institutionToday } from "@/lib/timeZone";

/**
 * HRMS > Employees > one person's onboarding (HR-02g; restored 2026-11-10 next to the simple Employees page, shown for anyone not yet
 * Active or Inactive, and for Active / Inactive people under "Onboarding and offer"). Every action opens a confirmation dialog that says what will happen; the buttons follow
 * the status and what exists (links, rejected documents, offer, activation invite), and the server re-checks each one. Link and
 * offer emails are sent by the staff-admin function: a failed email is shown here with its reason (the link is cancelled; send it
 * again), failed notification emails can be retried, and with email switched off the link is shown ONCE to pass on. Files (resume,
 * documents, offer, signed offer) open through short-lived signed URLs. The status history is at the bottom. HR-02j: the employment
 * details (hr.employment, written by a hire or edited here; the joining date comes with activation), and a Careers applicant or manual
 * candidate gets the document link from Staff > Candidates ("Hire") or from Send document link here, which hires them for that job too.
 *
 * Onboarding flow (2026-11-10): the nine stages are shown as a stepper at the top (hr_admin_onboarding: stage, dates, pay details,
 * login state, history). Only the action that fits the stage is offered: Send document link > review documents > Add pay details
 * > Send offer letter (a template, previewed, emailed with the person's sign-in link) > Activate. Rejecting a document can email
 * the reason with a re-upload link at once. The history lists every action with who did it and when.
 *
 * Onboarding wizard (2026-11-10): what the reader took from each document is listed beside it (TRAINER-QUALS-TGA: with training.gov.au's
 * name and status of each qualification); the bank details are masked until an Admin presses Reveal (which is recorded too). The
 * "Verified by admin" ticks are gone (owner 2026-12-21, STAFF-DOCS-NO-APPROVAL: "I still see admin verification"); they gated nothing.
 */
const STAGE_LABEL = { screening: "Screening", shortlisted: "Shortlisted", interview: "Interview", selected: "Selected" } as const;

const ROLE_LABEL: Record<StaffRole, string> = { admin: "Admin", trainer: "Trainer" };
// STAFF-DOCS-NO-APPROVAL (owner 2026-12-21: "Why approve still need no need plz"): a document counts once it is uploaded; HR only rejects a wrong one.
// rule-policy: technical staff-docs-no-approval 2026-12-21 owner (STAFF-DOCS-NO-APPROVAL): display only; the database counts uploaded, not rejected documents.
const REVIEW_TONE = { pending: "success", approved: "success", rejected: "muted" } as const;
const REVIEW_LABEL = { pending: "Received", approved: "Received", rejected: "Rejected" } as const;
const EMAIL_TONE = { queued: "muted", sending: "muted", sent: "success", failed: "primary", skipped: "warn" } as const;
const LINK_EMAIL_PURPOSE: Record<string, "documents" | "reupload" | "offer" | "login"> = { document_invite: "documents", reupload_invite: "reupload", offer: "offer", login_link: "login" };
const DEFAULT_REJECT_NOTE = "Please upload this document again.";
const HISTORY_SHOWN = 8;
const ACTION_ICON: Record<EmployeeAction, string> = {
  send_documents_link: "ri-mail-send-line", resend_documents_link: "ri-mail-send-line", revoke_link: "ri-link-unlink", send_reupload_link: "ri-upload-2-line", add_pay_details: "ri-money-dollar-circle-line", edit_pay_details: "ri-money-dollar-circle-line", send_offer: "ri-file-paper-2-line", resend_offer: "ri-mail-send-line",
  resend_login: "ri-login-circle-line", withdraw_offer: "ri-arrow-go-back-line", activate: "ri-user-follow-line", resend_activation: "ri-mail-send-line", reject: "ri-close-circle-line", deactivate: "ri-user-unfollow-line", reactivate: "ri-user-follow-line", reopen: "ri-restart-line",
};
const todayIso = () => institutionToday();

// STAFF-TIDY (owner 2026-12-22, "don't show garbage"): a field with nothing in it is left out instead of showing a dash.
function Row({ label, children }: { label: string; children: ReactNode }) {
  if (children === null || children === undefined || children === "" || children === false) return null;
  return <div className="min-w-0"><dt className="text-xs text-foreground-500">{label}</dt><dd className="break-words text-sm text-foreground-900">{children}</dd></div>;
}
function Expiry({ date, bare = false }: { date: string | null; bare?: boolean }) {
  if (!date) return null;
  const state = expiryState(date);
  return (
    <span className={state === "soon" || state === "expired" ? "font-semibold text-foreground-950" : "text-foreground-600"} data-expiry={state}>
      {bare ? "" : "Expires "}{fmtDate(date)}{state === "soon" ? " (expiring soon)" : state === "expired" ? " (expired)" : ""}
    </span>
  );
}
const when = (iso: string | null | undefined) => (iso ? fmtDateTime(iso) : "");

/** STAFF-DOC-RENAME (owner 2026-12-22): give a document a name of its own (e.g. "Trainer matrix"); empty = its type. */
function RenameDoc({ doc, onSaved, onError }: { doc: StaffDocument; onSaved: () => Promise<void>; onError: (m: string) => void }) {
  const [value, setValue] = useState(doc.title ?? "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await renameStaffDocument(doc.id, value); await onSaved(); } catch (e) { onError(e instanceof Error ? e.message : "The document could not be renamed."); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* // rule-policy: technical staff-doc-rename 2026-12-22 owner (STAFF-DOC-RENAME): display; the database enforces the rule; no configurable value. */}
      <TextInput className="!w-full max-w-80 !py-1 text-sm" value={value} maxLength={120} onChange={(e) => setValue(e.target.value)} placeholder="Name this document (e.g. Trainer matrix)" aria-label="Document name" data-testid={`staff-doc-name-${doc.id}`} />
      <Button size="sm" variant="outline" disabled={busy || value.trim() === (doc.title ?? "")} onClick={() => void save()} data-testid={`staff-doc-rename-${doc.id}`}>{busy ? "Saving…" : "Rename"}</Button>
    </div>
  );
}

type Preview = { title: string; url: string; kind: "pdf" | "image" | "other" };

/** What the reader took from a document, beside it; or why there is nothing. */
function ExtractedDetails({ doc, held }: { doc: StaffDocument; held?: HeldCode[] }) {
  // TRAINER-QUALS-TGA: the qualifications on a certificate, with training.gov.au's title and status.
  const codes = String(doc.extracted?.training_codes ?? "").split(",").map((c) => c.trim().toUpperCase()).filter(Boolean);
  const tga = (held ?? []).filter((h) => h.qualification && codes.includes(h.code));
  const entries = Object.entries(doc.extracted ?? {}).filter(([, value]) => String(value ?? "").trim() !== "");
  if (doc.extractionStatus === "done" && entries.length) {
    return (
      <div className="mt-2 rounded-md bg-background-100 px-3 py-2" data-testid={`staff-doc-extracted-${doc.id}`}>
        <p className="mb-1 text-xs font-medium text-foreground-600">Read from the document</p>
        <dl className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
          {entries.map(([key, value]) => (
            <div key={key} className="flex justify-between gap-3"><dt className="text-foreground-500">{EXTRACTED_LABEL[key] ?? key.replace(/_/g, " ")}</dt><dd className="min-w-0 break-words text-right font-medium text-foreground-900">{String(value)}</dd></div>
          ))}
        </dl>
        {/* // rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): what training.gov.au says about each qualification on it; display only, no configurable value. */}
        {tga.length ? <div className="mt-2 border-t border-background-200 pt-1.5" data-testid={`staff-doc-tga-${doc.id}`}>
          <p className="mb-0.5 text-xs font-medium text-foreground-600">On training.gov.au</p>
          {/* // rule-policy: technical trainer-quals-tga 2026-12-21 owner (TRAINER-QUALS-TGA): display only, no configurable value. */}
          <ul className="space-y-0.5 text-xs">{tga.map((h) => <li key={h.code}><b className="text-foreground-900">{h.code}</b> {h.title ?? ""} <span className="text-foreground-500">· {heldStatusText(h)}</span></li>)}</ul>
        </div> : null}
      </div>
    );
  }
  const text = !READABLE_CATEGORIES.includes(doc.category) ? "This document type is not read automatically: check it by eye."
    : doc.extractionStatus === "pending" || doc.extractionStatus === "processing" ? "Not read yet."
      : doc.extractionStatus === "failed" ? `Reading failed${doc.extractionError ? `: ${doc.extractionError}` : "."}`
        : doc.extractionStatus === "unavailable" ? "Automatic reading is switched off." : "Nothing could be read from this file.";
  return <p className="mt-1 text-xs text-foreground-500" data-testid={`staff-doc-extracted-${doc.id}`}>{text}</p>;
}

/** Offer details (position, job type, start date, pay, hours, pay cycle, location, manager, award) can be set from Add employee until the offer goes out. */
const OFFER_DETAILS_STATUSES: readonly string[] = ["applied", "invited", "documents_submitted"];

// DRAWERS-ONLY (owner 2026-12-09: "in place of a popup can we only use a drawer"): every popup on this screen slides in from the right.
export default function StaffOnboardingDetail() {
  return <SidePopups><StaffOnboardingDetailScreen /></SidePopups>;
}
function StaffOnboardingDetailScreen() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const [detail, setDetail] = useState<StaffDetail | null>(null);
  const [flow, setFlow] = useState<StaffOnboarding | null>(null);
  const [extras, setExtras] = useState<OnboardingExtras | null>(null);
  // TRAINER-QUALS-TGA: the qualifications on their certificates, with what training.gov.au says.
  const held = useHeldQualifications(detail?.profile.id, detail);
  const [signing, setSigning] = useState<StaffSigning | null>(null);
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState("");
  const [payOpen, setPayOpen] = useState(false);
  const [offerOpen, setOfferOpen] = useState<"send" | "resend" | null>(null);
  const [offerAuto, setOfferAuto] = useState(false); // SAVE-AND-SEND: the offer drawer sends at once when the letter is ready
  const [emailReject, setEmailReject] = useState(true);
  const [error, setError] = useState("");
  const location = useLocation();
  const [notice, setNotice] = useState((location.state as { message?: string } | null)?.message ?? "");
  const [action, setAction] = useState<EmployeeAction | null>(null);
  const [note, setNote] = useState("");
  const [notify, setNotify] = useState(true);
  const [role, setRole] = useState<StaffRole>("trainer");
  const [joiningDate, setJoiningDate] = useState("");
  const [confirmAdmin, setConfirmAdmin] = useState(false);
  // COURSE-TRAINERS-ONLY (owner 2026-12-09: "when a trainer is getting active we must select his courses"): the courses a Trainer
  // teaches are picked on Activate / Reactivate and saved first (staff_courses_set); the database refuses a Trainer without courses.
  // rule-policy: technical course-trainers-only 2026-12-09 owner (COURSE-TRAINERS-ONLY): at least one course for a Trainer; no configurable value.
  const [actCourses, setActCourses] = useState<string[]>([]);
  const [courseList, setCourseList] = useState<RtoCourse[]>([]);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState("");
  const [shownLink, setShownLink] = useState<{ link: string; expiresAt?: string } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [openDocs, setOpenDocs] = useState<string[]>([]);
  const [historyAll, setHistoryAll] = useState(false);
  const [rejecting, setRejecting] = useState<StaffDocument | null>(null);
  const [docNote, setDocNote] = useState("");
  const [docBusy, setDocBusy] = useState("");
  const [retrying, setRetrying] = useState(0);
  const [editingEmployment, setEditingEmployment] = useState(false), [editingWho, setEditingWho] = useState<"" | "personal" | "contact">("");
  const [payFor, setPayFor] = useState<string | null>(null);
  const payroll = usePayrollForm({ profileId: payFor, added: true, onClose: () => { setAction(null); setPayFor(null); }, onDone: setNotice });

  const load = useCallback(async () => {
    try {
      const [next, progress, more, signed] = await Promise.all([adminStaffDetail(id), adminOnboarding(id), adminOnboardingExtras(id), adminStaffSigning(id).catch(() => null)]);
      setDetail(next); setFlow(progress); setExtras(more); setSigning(signed); setError(""); return next;
    } catch (e) { setError(e instanceof Error ? e.message : "The application could not be loaded."); return null; }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  // STAFF-OFFER-FULL-PART-TIME: Add employee › Start onboarding lands here and asks the offer details at once (step 2 of 2).
  const askOfferDetails = Boolean((location.state as { offerDetails?: boolean } | null)?.offerDetails);
  const [askedOffer, setAskedOffer] = useState(false);
  useEffect(() => {
    if (askOfferDetails && !askedOffer && flow?.payDetails && !flow.payDetails.completedAt) { setAskedOffer(true); setPayOpen(true); }
  }, [askOfferDetails, askedOffer, flow]);

  const openAction = (next: EmployeeAction) => {
    setError(""); setNotice("");
    if (next === "add_pay_details" || next === "edit_pay_details") { setPayOpen(true); return; }
    if (next === "send_offer" || next === "resend_offer") { setOfferOpen(next === "send_offer" ? "send" : "resend"); return; }
    setAction(next); setNote(""); setNotify(true); setConfirmAdmin(false); setDialogError("");
    setRole(detail?.roles.find((r) => !r.revokedAt)?.role ?? detail?.application.requested_role ?? "trainer");
    setJoiningDate(detail?.employment?.joiningDate ?? "");
    if (next === "activate" || next === "reactivate") {
      setActCourses([]);
      if (!courseList.length) rto<RtoCourse[]>("course_list").then(setCourseList).catch(() => setCourseList([]));
      if (detail) staffCoursesGet(detail.profile.id).then((r) => setActCourses(r.filter((x) => x.status === "confirmed").map((x) => x.courseId))).catch(() => undefined);
    }
  };
  const needsCourses = (action === "activate" && role === "trainer") || (action === "reactivate" && (detail?.roles.find((r) => !r.revokedAt)?.role ?? "") === "trainer");

  const run = async (): Promise<StaffAdminResult | StaffDetail | null> => {
    const pid = detail!.profile.id;
    switch (action) {
      case "send_documents_link": return staffAdminActions.sendDocuments(pid);
      case "resend_documents_link": return staffAdminActions.sendLink(pid, "documents");
      case "resend_login": return staffAdminActions.resendLogin(pid);
      case "send_reupload_link": return staffAdminActions.sendLink(pid, "reupload");
      case "revoke_link": return staffAdminActions.revokeLink(pid);
      case "withdraw_offer": return staffAdminActions.withdrawOffer(pid, note.trim());
      case "activate":
        if (needsCourses && actCourses.length) { await staffCoursesSet(pid, actCourses, "onboarding"); forgetCourseTrainers(); }
        return staffAdminActions.activate(pid, role, joiningDate, confirmAdmin);
      case "resend_activation": return staffAdminActions.resendActivation(pid);
      case "reject": return staffAdminActions.reject(pid, note.trim(), notify);
      case "reactivate":
        if (needsCourses && actCourses.length) { await staffCoursesSet(pid, actCourses, "manual"); forgetCourseTrainers(); }
        return adminReactivateStaff(pid, note.trim());
      case "reopen": return adminReopenStaff(pid, note.trim());
      default: return null;
    }
  };

  const confirm = async () => {
    if (!action || !detail) return;
    const spec = EMPLOYEE_ACTION[action];
    if (spec.note === "required" && !note.trim()) { setDialogError("Add the reason."); return; }
    if (action === "activate") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(joiningDate)) { setDialogError("Enter the joining date."); return; }
      if (role === "admin" && !confirmAdmin) { setDialogError("Tick the box to confirm this person should become an Admin."); return; }
    }
    // TRAINER-NO-COURSE-NEEDED (owner 2026-12-21): courses are optional at activation; what they hold comes from their certificates.
    // Status check: refuse if someone else changed this person since the page was loaded (the server checks again).
    const fresh = await adminStaffDetail(detail.profile.id).catch(() => null);
    if (fresh && fresh.profile.status !== detail.profile.status) {
      setDetail(fresh); setAction(null);
      setError(`This person is now ${STAFF_STATUS_LABEL[fresh.profile.status]} (changed by someone else). Nothing was done; check and try again.`);
      return;
    }
    setBusy(true); setDialogError(""); setNotice("");
    try {
      const result = (await run()) as StaffAdminResult | null;
      // PAYROLL-ONE-PLACE (owner 2026-12-29): once somebody is activated, the Payroll form follows in the same drawer.
      // rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): screen only; the rules are on the server and in fixedRules.ts; no configurable value.
      if (action === "activate" && result?.activated && !result.link) setPayFor(detail.profile.id); else setAction(null);
      if (result && "link" in result && result.link) setShownLink({ link: result.link, expiresAt: result.expiresAt });
      await load();
      setNotice(doneMessage(action, result));
    } catch (e) {
      // A failed link email also cancelled that link: show why, and refresh so the failure appears under Emails.
      setDialogError(e instanceof Error ? e.message : "That could not be done.");
      if (e instanceof StaffAdminError && e.status === 502) await load();
    } finally { setBusy(false); }
  };

  const view = async (title: string, path: string, mime: string | null) => {
    setError("");
    try {
      const url = await staffDocumentUrl(path, 120);
      const kind = mime === "application/pdf" ? "pdf" : mime?.startsWith("image/") ? "image" : "other";
      if (kind === "other") window.open(url, "_blank", "noopener,noreferrer");
      else setPreview({ title, url, kind });
    } catch (e) { setError(e instanceof Error ? e.message : "The file could not be opened."); }
  };

  const review = async (doc: StaffDocument, decision: "approved" | "rejected", text = "", emailNow = false) => {
    setDocBusy(doc.id); setDialogError(""); setError(""); setNotice("");
    try {
      // The reason is optional for the admin; the record (and the email) always carries one.
      const next = await adminReviewStaffDocument(doc.id, decision, decision === "rejected" ? text.trim() || DEFAULT_REJECT_NOTE : "");
      setDetail(next); setRejecting(null);
      if (decision === "rejected" && emailNow) {
        // The re-upload email lists every rejected document with its reason and carries the link.
        try {
          const sent = await staffAdminActions.sendLink(next.profile.id, "reupload");
          if (sent.link) setShownLink({ link: sent.link, expiresAt: sent.expiresAt });
          setNotice(sent.link ? "Email is switched off: copy the re-upload link from the window and send it yourself." : "The document was rejected and the person was emailed the reason with a link to upload it again.");
        } catch (e) { setError(`The document was rejected, but the email could not be sent: ${e instanceof Error ? e.message : "error"} Use “Ask for documents again”.`); }
      }
      await load();
    }
    catch (e) { (decision === "rejected" ? setDialogError : setError)(e instanceof Error ? e.message : "The review could not be saved."); }
    finally { setDocBusy(""); }
  };

  const retry = async (email: StaffEmail) => {
    setRetrying(email.id); setError(""); setNotice("");
    try { await staffAdminActions.retryEmail(email.id); await load(); setNotice("The email was queued again and sent."); }
    catch (e) { setError(e instanceof Error ? e.message : "The email could not be retried."); }
    finally { setRetrying(0); }
  };

  if (error && !detail) return <div><PageHeader title="Staff member" /><p role="alert" className={ALERT}>{error}</p></div>;
  if (!detail) return <LoadingState variant="page" label="Loading staff member" />;
  const { profile, application, summary } = detail;
  // HR-JOB-FORM-TIDY (owner 2026-12-30): name, email and mobile are edited here, with the same form as on the employee page
  const payPerson = { firstName: profile.first_name, lastName: profile.last_name, email: profile.email, phone: profile.phone_e164 ?? "", hasLogin: detail.hasAccount };
  const whoSaved = (message: string) => { setEditingWho(""); setError(""); setNotice(message); void load(); };
  const activeRole = detail.roles.find((r) => !r.revokedAt)?.role;
  const openOffer = detail.offers.find((o) => !o.withdrawnAt && !o.signedAt) ?? null;
  const signedOffer = detail.offers.find((o) => o.signedAt) ?? null;
  const liveLinks = detail.invites.filter((i) => i.state === "live");
  const openJob = detail.jobApplications.find((j) => j.status === "applied") ?? null;
  const statusPick = profile.status === "active" || profile.status === "inactive";
  const actions = employeeActions({
    status: profile.status,
    liveDocumentLink: liveLinks.some((i) => i.purpose !== "offer"),
    rejectedDocuments: detail.documents.filter((d) => d.status === "rejected").length,
    // rule-policy: technical staff-docs-no-approval 2026-12-21 owner (STAFF-DOCS-NO-APPROVAL): same check as the database (uploaded, current, unexpired, not rejected).
    allApproved: flow ? flow.documentsApproved : summary.uploaded >= summary.required && summary.rejected === 0,
    offer: openOffer ? { sent: Boolean(openOffer.sentAt) } : null,
    activationInvited: profile.status === "offer_signed" && Boolean(application.account_invited_at),
    openJobApplication: openJob !== null,
    payComplete: flow?.payComplete ?? false,
    hasLogin: flow?.account?.hasLogin ?? false,
    passwordSet: flow?.account?.passwordSet ?? false,
    signaturesReady: signing !== null && signing.problem === null,
  });
  const pay = flow?.payDetails ?? null;
  const stageHint = flow && !flow.closed ? ONBOARDING_STAGE_HINT[flow.stage] : null;
  const employment = detail.employment;
  const joining = employment?.joiningDate ?? null;
  // REVIEW-AFTER-OFFER (owner 2026-12-09): the offer now goes first, so documents are reviewed at any stage once submitted (the database checks the same).
  const canReview = !["applied", "invited", "rejected", "inactive"].includes(profile.status);
  const address = [profile.address_line2, profile.address_street, profile.address_suburb, profile.address_state, profile.address_postcode, /^(australia|au)?$/i.test((profile.address_country ?? "").trim()) ? "" : profile.address_country].filter(Boolean).join(", ");
  const checklist = staffChecklist(detail.documents, profile.is_australian_citizen);
  // STAFF-TIDY (owner 2026-12-22, "don't show garbage"): emails stay in the Emails list; uploads made together read as one line.
  type HistoryLine = { key: string; type: string; action: string; text: string; note?: string; at: string; actor: string; files?: string[] };
  const historyLines = (flow?.timeline ?? []).reduce<HistoryLine[]>((out, entry, i) => {
    if (entry.type === "email") return out;
    const line = timelineText(entry);
    if (!line) return out;
    const prev = out[out.length - 1];
    const file = String((entry.detail ?? {}).filename ?? "") || line.text.replace(/^Uploaded /, "");
    if (entry.action === "document_uploaded" && prev?.files && prev.actor === (entry.actorName || "System") && Math.abs(Date.parse(prev.at) - Date.parse(entry.at)) < 30 * 60_000) {
      prev.files.push(file); prev.text = `Uploaded ${prev.files.length} documents`; prev.note = prev.files.join(", ");
      return out;
    }
    out.push({ key: `${entry.at}-${entry.type}-${i}`, type: entry.type, action: entry.action, text: line.text, note: line.note, at: entry.at, actor: entry.actorName || "System",
      files: entry.action === "document_uploaded" ? [file] : undefined });
    return out;
  }, []);
  const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: rtoZone() }) : "—");
  type DocLine = { key: string; label: string; type?: string; file: string | null; date: string | null; expiry?: string | null; badge: ReactNode; note?: string; doc?: StaffDocument; open?: () => void; muted?: boolean; required?: boolean };
  const docLines: DocLine[] = [
    ...checklist.flatMap((item): DocLine[] => {
      const rows = detail.documents.filter((d) => d.category === item.kind.category);
      // rule-policy: technical staff-docs-table 2026-12-22 owner (STAFF-DOCS-TABLE): a checklist type with no file shows as Missing / Not provided; display only.
      if (!rows.length) return [{ key: item.kind.category, label: `${item.kind.label}${item.kind.required ? "" : " (optional)"}`, file: null, date: null, muted: true, required: item.kind.required, badge: <Badge tone="muted">{item.kind.required ? "Missing" : "Not provided"}</Badge> }];
      return rows.map((d) => ({ key: d.id, label: d.title || item.kind.label, type: d.title ? item.kind.label : undefined, file: d.filename, date: d.createdAt, expiry: d.expiryDate, doc: d, note: d.status === "rejected" ? d.reviewNote : "", badge: <Badge tone={REVIEW_TONE[d.status]}>{REVIEW_LABEL[d.status]}</Badge>, open: () => void view(`${item.kind.label}: ${d.filename}`, d.storagePath, d.mimeType) }));
    }),
    ...detail.documents.filter((d) => !checklist.some((i) => i.kind.category === d.category)).map((d): DocLine => {
      const label = STAFF_DOC_LABEL[d.category as StaffDocCategory] ?? d.category;
      // rule-policy: technical staff-docs-table 2026-12-22 owner (STAFF-DOCS-TABLE): a file of a type outside the checklist is still listed; display only.
      return { key: d.id, label: d.title || label, type: d.title ? label : undefined, file: d.filename, date: d.createdAt, expiry: d.expiryDate, doc: d, badge: <Badge tone={REVIEW_TONE[d.status]}>{REVIEW_LABEL[d.status]}</Badge>, open: () => void view(`${label}: ${d.filename}`, d.storagePath, d.mimeType) };
    }),
    ...detail.offers.filter((o) => !o.withdrawnAt).flatMap((o): DocLine[] => [
      { key: `${o.id}-sent`, label: "Offer and contract", file: o.filename, date: o.sentAt ?? o.uploadedAt, badge: <Badge tone={o.signedAt ? "success" : "secondary"}>{o.signedAt ? "Signed" : o.sentAt ? "Waiting for signature" : "Not sent"}</Badge>, open: () => void view(`Offer: ${o.filename}`, o.storagePath, "application/pdf") },
      ...(o.signedAt && o.signedPath ? [{ key: `${o.id}-signed`, label: "Signed offer and contract", file: o.filename, date: o.signedAt, badge: <Badge tone="success">Signed online</Badge>, note: o.signerName ? `Signed by ${o.signerName}` : "", open: () => void view(`Signed offer: ${o.filename}`, o.signedPath!, "application/pdf") }] : []),
    ]),
    ...(signing?.uploads ?? []).map((u): DocLine => ({ key: u.id, label: u.title, file: u.fileName, date: u.createdAt, badge: <Badge tone="success">Signed on paper</Badge>,
      open: () => void staffSignedUrl(u.path).then((url) => window.open(url, "_blank", "noopener")).catch((e: unknown) => setError(e instanceof Error ? e.message : "The document could not be opened.")) })),
  ];
  // A failure stops counting once an email of the same kind was sent later (same rule as hr.staff_email_failed and the list badge).
  const resolved = (e: StaffEmail) => detail.emails.some((l) => l.kind === e.kind && l.state === "sent" && l.id > e.id);
  const failedEmails = detail.emails.filter((e) => e.state === "failed" && !resolved(e));
  const name = [profile.first_name, profile.middle_name, profile.last_name].filter(Boolean).join(" ") || profile.email || "Personal data removed (retention)";
  const spec = action ? EMPLOYEE_ACTION[action] : null;
  const target = action ? EMPLOYEE_ACTION_TARGET[action] : null;

  // EMPLOYEE-PAGE-LAYOUT (2026-11-24, owner): same layout as the business page: back link, header, summary strip, tabs (?tab=).
  // rule-policy: technical staff-doc-rename 2026-12-22 owner (STAFF-DOC-RENAME): display; the database enforces the rule; no configurable value.
  const tab = (["details", "documents", "offer", "hours", "signing", "messages", "emails"] as const).find((t) => t === params.get("tab")) ?? "details";
  const goTab = (next: string) => {
    const nextParams = new URLSearchParams(params);
    if (next === "details") nextParams.delete("tab"); else nextParams.set("tab", next);
    setParams(nextParams);
  };
  const tabs: Array<{ id: string; label: string; count?: number | string }> = [
    { id: "details", label: "Details" },
    { id: "documents", label: "Documents", count: summary.required ? `${summary.uploaded} / ${summary.required}` : detail.documents.length },
    { id: "offer", label: "Offer and pay" },
    // TRAINER-PAY-INVOICES (owner 2026-12-22): a trainer's delivered hours per pay period, with their invoices.
    // rule-policy: technical staff-doc-rename 2026-12-22 owner (STAFF-DOC-RENAME): display; the database enforces the rule; no configurable value.
    // EMPLOYEE-PAY-HOURS: everyone else's hours from their punches and leave (no invoices).
    { id: "hours", label: (activeRole ?? application.requested_role) === "trainer" ? "Hours and invoices" : "Hours" },
    { id: "signing", label: "Signing" },
    { id: "messages", label: "Messages" },
    { id: "emails", label: "Emails and history", count: detail.emails.length },
  ];
  // HR-SCREENS-FINISH (owner 2026-12-30): the header, menu, tabs and cards of the employee page. The step that is next is the one button; every other action is in the menu.
  // rule-policy: technical hr-screens-finish 2026-12-30 owner (HR-SCREENS-FINISH): screen layout; which actions are possible is decided as before; no configurable value.
  const possible = actions.filter((a) => !(statusPick && (a === "deactivate" || a === "reactivate"))), next = possible.find((a) => !EMPLOYEE_ACTION[a].danger);
  // OFFER-FOCUS (owner 2026-12-09): while the offer details are open, the header keeps only the status; the form's own buttons do the work.
  const menu: MenuItem[] = payOpen ? [] : [
    ...(next ? [{ label: "Message", icon: "ri-chat-3-line", onClick: () => { void openPersonMessages("staff", profile.id).then((problem) => { if (problem) setError(`Could not open messages with ${name}: ${problem}`); }); }, testId: "message-staff" }] : []),
    ...(statusPick ? [{ label: "Employee page", icon: "ri-user-line", onClick: () => setParams({}), testId: "staff-employee-page" }] : []),
    ...possible.filter((a) => a !== next).map((a) => ({ label: EMPLOYEE_ACTION[a].label, icon: ACTION_ICON[a], danger: EMPLOYEE_ACTION[a].danger, onClick: () => openAction(a), testId: `staff-action-${a}` })),
  ];
  const role_ = activeRole ? ROLE_LABEL[activeRole] : "", job = employment?.jobTitle ?? "", started = !!joining && joining <= todayIso();
  const has = (rows: InfoRow[]) => rows.filter((r) => r.value !== "" && r.value !== null && r.value !== undefined);
  const trainer = (activeRole ?? application.requested_role) === "trainer";

  return (
    <div>
      <PersonHeader id={profile.id} name={name} testId="staff-header" menu={menu}
        line={`${[role_, job].filter(Boolean).join(" · ") || "No job title yet"} · ${joining ? `${started ? "Started" : "Starts"} ${fmtDate(joining)}` : "No start date yet"}`}
        /* TRAINER-STATUS-COURSES (owner 2026-12-09): Active / Inactive is a drop-down; Active for a Trainer asks for their courses first. */
        status={<span data-testid="staff-detail-status">{statusPick
          ? <StaffStatusPick id={profile.id} name={name} status={profile.status} isTrainer={activeRole === "trainer"} onDone={(m) => { setError(""); setNotice(m); void load(); }} onError={setError} />
          : <Badge tone={STAFF_STATUS_TONE[profile.status]}>{STAFF_STATUS_LABEL[profile.status]}</Badge>}</span>}
        main={payOpen ? null : next ? <Button onClick={() => openAction(next)} data-testid={`staff-action-${next}`}>{EMPLOYEE_ACTION[next].label}</Button> : <MessagePersonButton kind="staff" refId={profile.id} name={name} />} />
      {error ? <p role="alert" className={`mb-4 ${ALERT}`}>{error}</p> : null}
      {payOpen && pay ? <PayDetailsDialog inline position={detail.application.requested_role ? ROLE_LABEL[detail.application.requested_role] : undefined} profileId={profile.id} current={pay} courses={flow?.courses} onClose={() => setPayOpen(false)}
        onSaved={(next) => { setPayOpen(false); setFlow(next); setNotice("The pay details were saved. You can send the offer letter now."); void load(); }}
        onSent={(next, result, message) => { setPayOpen(false); setFlow(next); if (result.link) setShownLink({ link: result.link, expiresAt: result.expiresAt }); setNotice(message); void load(); }} /> : null}
      {payOpen ? null : <>
      <Saved text={notice} onDone={() => setNotice("")} testId="staff-notice" />
      {failedEmails.length ? (
        <p className={`mb-4 ${ALERT}`} data-testid="staff-email-failed">
          {failedEmails.length === 1 ? "An email" : `${failedEmails.length} emails`} to or about this person could not be sent. See Emails and history to retry or resend the link.
        </p>
      ) : null}
      {flow ? (
        <Card className="mb-4 p-4"><div data-testid="staff-onboarding-progress" data-stage={flow.stage}>
          <OnboardingStepper steps={flow.steps} closed={flow.closed} />
          <p className="mt-3 text-sm text-foreground-800" data-testid="staff-stage-hint">
            {flow.closed === "rejected" ? "This application was withdrawn or rejected. Reopen it to continue."
              : flow.closed === "inactive" ? "This person is inactive. Their record and documents are kept."
                : stageHint}
            {!flow.closed && flow.stage === "documents_requested" && flow.documentLinkSentAt ? <span className="text-foreground-600"> Link last sent {when(flow.documentLinkSentAt)}.</span> : null}
            {!flow.closed && flow.stage === "documents_submitted" && summary.rejected > 0 ? <span className="text-foreground-600"> {summary.rejected === 1 ? "One document is" : `${summary.rejected} documents are`} rejected: use “Ask for documents again” if the person has not been emailed yet.</span> : null}
            {!flow.closed && flow.stage === "offer_sent" && flow.account.hasLogin && !flow.account.passwordSet ? <span className="text-foreground-600"> They have not chosen a password yet.</span> : null}
          </p>
        </div></Card>
      ) : null}
      {profile.status === "active" ? <PayrollNote profileId={profile.id} onDone={setNotice} /> : null}
      <PersonTabs tabs={tabs} active={tab} onPick={goTab} testId="staff-tab" />

      {profile.status === "applied" && openJob ? (
        <p className={`mb-4 ${NOTICE}`} data-testid="staff-hire-hint">
          This person applied for <strong>{openJob.jobTitle}</strong> ({STAGE_LABEL[openJob.stage]}). Sending the document link also marks that application as hired, the same as hiring them from{" "}
          <Link to={staffCandidatePath(openJob.id)} className="font-semibold text-foreground-950 hover:underline">Candidates</Link>.
        </p>
      ) : null}
      {application.files_purged_at ? <p className={`mb-4 ${NOTICE}`} data-testid="staff-files-purged">The resume, documents and offer files were deleted on {fmtDay(application.files_purged_at)} under the retention rule. The record stays.</p> : null}
      {summary.expiringSoon ? <p className={`mb-4 ${ALERT}`} data-testid="staff-detail-expiring">A document expires within {EXPIRING_SOON_DAYS} days or has expired. Check the dates below.</p> : null}

      {tab === "details" ? (<>
        <div className="space-y-4">
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2"><div className="min-w-0 space-y-4">
          <InfoCard title="Personal" testId="staff-personal" onEdit={() => setEditingWho("personal")} editing={editingWho === "personal" ? <PayrollPartForm profileId={profile.id} part="personal" person={payPerson} onClose={() => setEditingWho("")} onDone={whoSaved} /> : null} rows={has([{ label: "Name", value: name }, { label: "Date of birth", value: profile.date_of_birth ? fmtDate(profile.date_of_birth) : "" },
            { label: "Australian citizen", value: profile.is_australian_citizen === null ? "" : profile.is_australian_citizen ? "Yes" : "No" }, { label: "Nationality", value: profile.nationality }, { label: "Passport number", value: profile.passport_number },
            { label: "Visa", value: [profile.visa_subclass, profile.visa_conditions].filter(Boolean).join(" · ") }])} />
          <InfoCard title="Contact and address" testId="staff-contact" onEdit={() => setEditingWho("contact")} editing={editingWho === "contact" ? <PayrollPartForm profileId={profile.id} part="contact" person={payPerson} onClose={() => setEditingWho("")} onDone={whoSaved} /> : null} rows={has([{ label: "Email", value: <EmailText value={profile.email ?? ""} /> }, { label: "Mobile", value: formatPhone(profile.phone_e164) }, { label: "Home address", value: address },
            { label: "Login", value: flow ? accountText(flow.account, when) : detail.hasAccount ? "Yes" : "None yet", testId: "staff-login-state" }, { label: "Admin console access", value: detail.hasCmsAccess ? "Yes (Admin)" : "No" }])} />
          {profile.emergency_name || profile.emergency_phone_e164 ? <InfoCard title="Emergency contact" testId="staff-emergency" rows={has([{ label: "Name", value: profile.emergency_name }, { label: "Phone", value: profile.emergency_phone_e164 ? formatPhone(profile.emergency_phone_e164) : "" }, { label: "Relationship", value: profile.emergency_relationship }])} /> : null}
        </div><div className="min-w-0 space-y-4">
          <InfoCard title="Job" testId="staff-employment" onEdit={() => setEditingEmployment(true)}
            editing={editingEmployment ? <EmploymentPart profileId={profile.id} active={profile.status === "active"} employment={employment} onClose={() => setEditingEmployment(false)} onSaved={(saved) => { setEditingEmployment(false); setDetail(saved); setNotice("The employment details were saved."); }} /> : null}
            rows={[{ label: "Job title", value: employment?.jobTitle }, { label: "Job type", value: employment?.employmentType ? EMPLOYMENT_TYPE_LABEL[employment.employmentType] : "" }, { label: "Work location", value: employment?.workLocation }, { label: "Department", value: employment?.department },
              { label: "Manager", value: employment?.managerId ? <Link to={`${STAFF_EMPLOYEES_PATH}/${employment.managerId}`} className="font-semibold text-foreground-950 hover:underline">{employment.managerName ?? "Manager"}</Link> : "" },
              { label: "Pay type", value: employment?.payType ? PAY_TYPE_LABEL[employment.payType] : <span className="text-foreground-600">Set with the pay details</span>, fixed: true }, { label: "Start date", value: joining ? fmtDate(joining) : <span className="text-foreground-600">Set with the pay details</span>, fixed: true }]} />
          <InfoCard title="Application" testId="staff-application" rows={has([{ label: "Applied", value: when(profile.created_at) }, { label: "Documents submitted", value: when(application.submitted_at) },
            { label: "Resume", value: application.resume_path && !application.files_purged_at ? <button type="button" className="cursor-pointer break-all text-left font-semibold text-foreground-950 hover:underline" data-testid="staff-resume-view"
              onClick={() => void view(`Resume: ${application.resume_filename ?? "resume"}`, application.resume_path!, application.resume_mime)}>{application.resume_filename ?? "Open resume"}</button> : "" }])}>
            {liveLinks.some((l) => l.purpose !== "offer") ? <div className="mt-3 border-t border-background-200 pt-3 text-xs text-foreground-600" data-testid="staff-live-link">
              {liveLinks.filter((l) => l.purpose !== "offer").map((l) => <p key={l.id}>Live {l.purpose === "account" ? "sign-in" : l.purpose === "reupload" ? "re-upload" : "document"} link until {fmtDay(l.expiresAt)}{l.lastSeenAt ? ` · last opened ${when(l.lastSeenAt)}` : " · not opened yet"}</p>)}</div> : null}
          </InfoCard>
        </div></div>
      {detail.jobApplications.length ? (
        <Card className="p-4"><div data-testid="staff-job-applications">
          <h2 className="mb-3 font-heading text-base font-semibold text-foreground-950">Job applications</h2>
          <ul className="space-y-3 text-sm">
            {detail.jobApplications.map((j) => (
              <li key={j.id} className="rounded-md border border-background-200 px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span><span className="font-semibold text-foreground-900">{j.jobTitle}</span>{j.jobStatus !== "open" ? <span className="ml-1 text-xs text-foreground-500">({j.jobStatus})</span> : null}
                    <span className="block text-xs text-foreground-600">{j.source === "manual" ? "Entered by an administrator" : "Applied"} {when(j.appliedAt)}{j.decidedAt ? ` · ${j.status === "hired" ? "hired, document link sent" : j.status} ${when(j.decidedAt)}` : ""}</span></span>
                  <span className="flex items-center gap-2">
                    <Badge tone={j.status === "hired" ? "success" : j.status === "applied" ? "warn" : "muted"}>{j.status === "applied" ? STAGE_LABEL[j.stage] : JOB_APPLICATION_STATUS_LABEL[j.status]}</Badge>
                    <Link to={staffCandidatePath(j.id)} className="text-xs font-semibold text-foreground-950 hover:underline">Open in Candidates</Link>
                    {j.coverLetterFile && !application.files_purged_at ? <Button size="sm" variant="outline" onClick={() => void view(`Cover letter: ${j.coverLetterFile!.filename}`, j.coverLetterFile!.storagePath, j.coverLetterFile!.mimeType)}>Cover letter</Button> : null}
                  </span>
                </div>
                {j.coverLetter ? <details className="mt-2"><summary className="cursor-pointer text-xs font-semibold text-foreground-950">Cover letter</summary><p className="mt-1 whitespace-pre-wrap text-foreground-800" data-testid="staff-job-cover-letter">{j.coverLetter}</p></details> : null}
              </li>
            ))}
          </ul>
        </div></Card>
      ) : null}
      {/* // rule-policy: technical trainer-drawer-courses 2026-12-21 owner (TRAINER-DRAWER-COURSES, "Add on employees plz"): a trainer's courses and training.gov.au qualifications, as Employee › Courses; display only, no configurable value. */}
      {trainer ? <StaffCoursesCard profileId={profile.id} onSaved={(m) => { setNotice(m); setError(""); }} /> : null}
      {/* // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the questions SLIT added to the staff registration form, shown as they were asked (fixed rules STUDIO-FORMS-REST); no configurable value. */}
      {detail.registrationForm ? <Card className="p-4"><div data-testid="staff-registration-questions">
        <div className="mb-1 flex flex-wrap items-center gap-3"><h2 className="flex-1 font-heading text-base font-semibold text-foreground-950">Registration form</h2>
          <Button size="sm" variant="outline" disabled={printing} title="The form with this person's answers, as a PDF on the letterhead in use. Nothing is stored." data-testid="staff-registration-pdf"
            onClick={() => { setPrinting(true); setPrintError(""); const form = detail.registrationForm!, d = detailsOf(profile as unknown as Record<string, unknown>);
              void import("@/lib/staffFormPdf").then(async (m) => { const bytes = await m.staffFormPdf(m.staffFormHtml(d, form.added, form.answers, name, form.label)); const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
                const a = document.createElement("a"); a.href = url; a.download = `Staff registration form - ${name}.pdf`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000); })
                .catch((e: unknown) => setPrintError(e instanceof Error ? e.message : "The PDF could not be made.")).finally(() => setPrinting(false)); }}>{printing ? "Making the PDF…" : "Download as PDF"}</Button></div>
        <p className="mb-3 text-xs text-foreground-600">Filled in online{detail.registrationForm.label ? `, form version ${detail.registrationForm.label}` : ""}. This person keeps the version they started with.{detail.registrationForm.added.length ? brandText(" The questions SLIT added:") : ""}</p>
        {printError ? <p role="alert" className="mb-3 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{printError}</p> : null}
        {detail.registrationForm.added.length ? <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{staffFormAsked(detail.registrationForm, detailsOf(profile as unknown as Record<string, unknown>), detail.registrationForm.answers).map((x) => <Row key={x.field.key} label={x.field.label}>{answerText(x.field, detail.registrationForm!.answers[x.field.key] ?? "") || <span className="text-foreground-500">Not answered</span>}</Row>)}</dl> : null}
      </div></Card> : null}
      </div></>) : null}

      {tab === "documents" ? (<>
        <Card className="p-4">
          <h2 className="mb-3 font-heading text-base font-semibold text-foreground-950">Documents</h2>
          {!canReview ? <p className="mb-3 text-xs text-foreground-600">{profile.status === "applied" || profile.status === "invited" ? "Documents can be reviewed once they are submitted." : "Documents are not reviewed at this stage."}</p> : null}
          {/* // rule-policy: technical staff-docs-table 2026-12-22 owner (STAFF-DOCS-TABLE, "make documents as table format ... show all uploaded docs"): every file on the person's record in one table; display only, no configurable value. */}
          {/* // rule-policy: technical staff-docs-compact 2026-12-22 owner (STAFF-DOCS-COMPACT, "table is coming clutter"): one line per file; optional types without a file in one line below; display only. */}
          <div className="overflow-x-auto rounded-md border border-background-200">
          <table className="w-full text-sm max-md:block" data-testid="staff-documents">
            <thead className="bg-background-100 max-md:hidden text-left text-xs font-semibold text-foreground-600">
              {/* // rule-policy: technical staff-docs-compact 2026-12-22 owner (STAFF-DOCS-COMPACT): display / design data; no configurable value. */}
              <tr><th className="px-3 py-2">Document</th><th className="px-3 py-2 max-md:hidden">File</th><th className="px-3 py-2 max-md:hidden">Added</th><th className="px-3 py-2 max-md:hidden">Expires</th><th className="px-3 py-2">Status</th><th className="w-20 px-2 py-2"><span className="sr-only">Actions</span></th></tr>
            </thead>
            <tbody className="divide-y divide-background-200 max-md:block">
            {docLines.filter((l) => !(l.muted && !l.required)).map((l) => {
              const d = l.doc;
              const expanded = !!d && openDocs.includes(d.id);
              return (
                <Fragment key={l.key}>
                <tr className={`max-md:flex max-md:flex-wrap max-md:items-start max-md:py-1.5 ${l.muted ? "bg-background-50 text-foreground-500" : ""}`} data-testid={d ? `staff-doc-row-${d.id}` : `staff-doc-line-${l.key}`}>
                  <td className="min-w-0 px-3 py-1.5 font-medium text-foreground-950 max-md:flex-1">{l.label}{l.type ? <span className="ml-1.5 text-xs font-normal text-foreground-500">{l.type}</span> : null}{l.note ? <span className="block text-xs font-normal text-foreground-950">{l.note}</span> : null}
                    {l.file ? <span className="block text-xs font-normal text-foreground-600 [overflow-wrap:anywhere] md:hidden">{l.file}{l.date ? ` · ${fmtDate(l.date)}` : ""}</span> : null}{l.expiry ? <span className="block text-xs font-normal md:hidden"><Expiry date={l.expiry} /></span> : null}</td>
                  <td className="max-w-[16rem] truncate px-3 py-1.5 max-md:hidden text-xs text-foreground-600" title={l.file ?? ""}>{l.file ?? "—"}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-xs text-foreground-600 max-md:hidden">{l.date ? fmtDate(l.date) : "—"}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-xs text-foreground-600 max-md:hidden">{l.expiry ? <Expiry date={l.expiry} bare /> : "—"}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 max-md:order-last max-md:w-full max-md:pt-0">{l.badge}</td>
                  <td className="whitespace-nowrap px-2 py-1 text-right">
                    {l.open && !application.files_purged_at ? <Button size="sm" variant="ghost" icon="ri-eye-line" onClick={l.open} aria-label={`Preview ${l.label}`} data-testid={d ? `staff-doc-view-${d.id}` : undefined} /> : null}
                    {d ? <Button size="sm" variant="ghost" icon={expanded ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"} aria-label={expanded ? "Hide details" : "Show details"} aria-expanded={expanded}
                      onClick={() => setOpenDocs((h) => (h.includes(d.id) ? h.filter((x) => x !== d.id) : [...h, d.id]))} data-testid={`staff-doc-details-${d.id}`} /> : null}
                  </td>
                </tr>
                {expanded && d ? <tr className="max-md:block"><td colSpan={6} className="space-y-2 max-md:block bg-background-50 px-3 pb-3 pt-1">
                    <RenameDoc doc={d} onSaved={async () => { await load(); }} onError={setError} />
                    <ExtractedDetails doc={d} held={held?.held} />
                    {/* // rule-policy: technical staff-docs-table 2026-12-22 owner (STAFF-DOCS-TABLE): Reject as before (reviewable stage, not already rejected), now inside the row's details. */}
                    {canReview && d.status !== "rejected" ? <Button size="sm" variant="outline" onClick={() => { setRejecting(d); setDocNote(""); setEmailReject(true); setDialogError(""); }} disabled={docBusy === d.id} data-testid={`staff-doc-reject-${d.id}`}>Reject and ask again</Button> : null}
                </td></tr> : null}
                </Fragment>
              );
            })}
            </tbody>
          </table>
          </div>
          {/* // rule-policy: technical staff-docs-compact 2026-12-22 owner (STAFF-DOCS-COMPACT): display / design data; no configurable value. */}
          {docLines.some((l) => l.muted && !l.required) ? <p className="mt-2 text-xs text-foreground-500" data-testid="staff-docs-not-provided">Not provided (optional): {docLines.filter((l) => l.muted && !l.required).map((l) => l.label.replace(/ \(optional\)$/, "")).join(", ")}</p> : null}
        </Card>
      {["documents_submitted", "offer_sent", "offer_signed"].includes(profile.status) ? (
        <StaffSignedDocuments profileId={profile.id} name={name} signing={signing} onChanged={load}
          esigned={detail.offers.filter((o) => o.signedAt && o.signedPath && !o.withdrawnAt)}
          onView={(o) => void view(`Signed offer: ${o.filename}`, o.signedPath!, "application/pdf")} />
      ) : null}
      </>) : null}

      {tab === "offer" ? (<div className="space-y-4">
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2"><div className="min-w-0 space-y-4">
      {pay && (flow?.documentsApproved || pay.completedAt || OFFER_DETAILS_STATUSES.includes(profile.status)) ? (
        <InfoCard title="Pay details" testId="staff-pay-details" status={<Badge tone={flow?.payComplete ? "success" : "warn"}>{flow?.payComplete ? "Complete" : "Needed before the offer"}</Badge>}
          action={pay.completedAt ? "Edit" : "Add"} onEdit={OFFER_DETAILS_STATUSES.includes(profile.status) ? () => setPayOpen(true) : undefined}
          rows={pay.completedAt ? has([{ label: "Position", value: pay.employment?.jobTitle }, { label: "Job type", value: pay.employment?.employmentType ? EMPLOYMENT_TYPE_LABEL[pay.employment.employmentType] : "" }, { label: "Work location", value: pay.employment?.workLocation },
            { label: "Start date", value: pay.employment?.joiningDate ? fmtDate(pay.employment.joiningDate) : "" }, { label: "Pay", value: pay.pay.payBasis === "salary" ? `${money(pay.pay.rate)} a year` : pay.pay.payBasis === "hourly" ? `${money(pay.pay.rate)} an hour` : "" },
            { label: "Pay type", value: `${pay.pay.payScheduleName ?? ""}${pay.employment?.payType ? ` (${PAY_TYPE_LABEL[pay.employment.payType]})` : ""}` }, { label: "Hours per week", value: pay.pay.ordinaryHoursWeek ?? (pay.employment?.employmentType === "contract" || pay.employment?.employmentType === "casual" ? "As agreed" : "") },
            { label: "Reporting manager", value: pay.employment?.managerName }, { label: "Xero employee", value: pay.pay.xeroEmployeeName || pay.pay.xeroEmployeeId || <span className="text-foreground-600">Not set yet</span> }]) : []}>
          {pay.completedAt ? null : <p className="text-sm text-foreground-600">{flow?.payProblem ?? "Add the pay details to continue."} They fill the offer letter and set up payroll.</p>}
        </InfoCard>
      ) : null}
        <Card className="p-4"><div data-testid="staff-offer-card">
          <h2 className="mb-3 font-heading text-base font-semibold text-foreground-950">Offer</h2>
          {openOffer || signedOffer ? (
            <ul className="space-y-2 text-sm">
              {[signedOffer, openOffer].filter(Boolean).map((o) => (
                <li key={o!.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-background-200 px-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-foreground-800">{o!.filename}</span>
                    <span className="text-xs text-foreground-600">{o!.signedAt ? `Signed by ${o!.signerName} on ${when(o!.signedAt)}` : o!.sentAt ? `Sent ${when(o!.sentAt)}, not signed yet` : `Uploaded ${when(o!.uploadedAt)}, not sent`}</span>
                  </span>
                  <span className={`flex gap-2 ${application.files_purged_at ? "hidden" : ""}`}>
                    <Button size="sm" variant="outline" onClick={() => void view(`Offer: ${o!.filename}`, o!.storagePath, "application/pdf")} data-testid="staff-offer-view">Offer</Button>
                    {o!.signedPath ? <Button size="sm" variant="outline" onClick={() => void view(`Signed offer: ${o!.filename}`, o!.signedPath!, "application/pdf")} data-testid="staff-offer-signed-view">Signed copy</Button> : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-foreground-600">No offer yet. It is made from a template once the documents are in and the pay details are added.</p>}
          {flow?.offerLetter ? <p className="mt-2 text-xs text-foreground-600" data-testid="staff-offer-template">Letter “{flow.offerLetter.title}” made from the “{flow.offerLetter.templateName}” template on {when(flow.offerLetter.createdAt)}. Later template edits do not change it.</p> : null}
        </div></Card>
      </div>
      {/* PAYROLL-ONE-PLACE (owner 2026-12-29): active and former staff have the one Payroll card; before that, what the person entered is checked here */}
      {statusPick ? null : <div className="min-w-0 space-y-4"><BankDetailsCard profileId={profile.id} onChanged={() => void load()} />
        <InfoCard title="Tax and super" testId="staff-tax-super" rows={profile.tax_residency || profile.super_choice ? has(taxSuperRows(profile).map(([label, value]) => ({ label, value }))) : []}>
          {profile.tax_residency || profile.super_choice ? null : <p className="text-sm text-foreground-600">Not answered yet. The person answers the tax questions on their onboarding link, which never asks for the tax file number. Payroll takes their super.</p>}
        </InfoCard></div>}
      </div>
      {statusPick ? <><PayrollCard profileId={profile.id} person={{ firstName: profile.first_name, lastName: profile.last_name, email: profile.email, phone: profile.phone_e164 ?? "", hasLogin: detail.hasAccount }} onChanged={() => void load()} /><PersonLeave profileId={profile.id} name={name} active={profile.status === "active"} /></> : null}
      </div>) : null}

      {/* // rule-policy: technical staff-doc-rename 2026-12-22 owner (STAFF-DOC-RENAME): display; the database enforces the rule; no configurable value. */}
      {tab === "hours" ? (trainer ? <TrainerPayInvoices profileId={profile.id} /> : <EmployeePayHours profileId={profile.id} />) : null}
      {tab === "signing" ? <SubjectSigningPanel type="employee" id={profile.id} name={name} /> : null}
      {tab === "messages" ? <EmployeeMessages profileId={profile.id} /> : null}

      {tab === "emails" ? (<div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card className="min-w-0 p-4"><div data-testid="staff-emails">
          <h2 className="mb-3 font-heading text-base font-semibold text-foreground-950">Emails</h2>
          {detail.emails.length ? (
            <ul className="divide-y divide-background-200 text-sm">
              {detail.emails.map((e) => (
                <li key={e.id} className="flex flex-wrap items-start justify-between gap-2 py-2" data-testid={`staff-email-${e.id}`}>
                  <span className="min-w-0">
                    <span className="block text-foreground-900">{EMAIL_KIND_LABEL[e.kind] ?? e.kind}</span>
                    <span className="text-xs text-foreground-600">{e.state === "sent" ? `Sent ${when(e.sentAt)}` : e.state === "skipped" ? "Not sent (email switched off)" : `${when(e.createdAt)}${e.attempts ? ` · ${e.attempts} attempt${e.attempts === 1 ? "" : "s"}` : ""}`}</span>
                    {e.state === "failed" && e.error ? <span className="block text-xs text-foreground-950">Reason: {e.error}</span> : null}
                  </span>
                  <span className="flex items-center gap-2">
                    {e.state === "failed" && resolved(e) ? <Badge tone="muted">Failed, sent again later</Badge> : <Badge tone={EMAIL_TONE[e.state]}>{e.state === "failed" ? "Failed" : e.state === "sent" ? "Sent" : e.state === "skipped" ? "Skipped" : "Waiting"}</Badge>}
                    {e.state === "failed" && !resolved(e) && e.retryable ? <Button size="sm" variant="outline" disabled={retrying === e.id} onClick={() => void retry(e)} data-testid={`staff-email-retry-${e.id}`}>{retrying === e.id ? "Retrying…" : "Retry"}</Button> : null}
                    {e.state === "failed" && !resolved(e) && !e.retryable && LINK_EMAIL_PURPOSE[e.kind] ? <span className="text-xs text-foreground-600">Use “{LINK_EMAIL_PURPOSE[e.kind] === "offer" ? "Send the offer email again" : LINK_EMAIL_PURPOSE[e.kind] === "login" ? "Resend login" : "Resend link"}”</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-foreground-600">No emails yet.</p>}
        </div></Card>

      <Card className="min-w-0 p-4"><div data-testid="staff-history">
        <h2 className="mb-1 font-heading text-base font-semibold text-foreground-950">History</h2>
        <p className="mb-3 text-xs text-foreground-600">Newest first.</p>
        {flow ? (
          <>
          <ol className="relative space-y-2.5 border-l border-background-200 pl-4" data-testid="staff-timeline">
            {/* // rule-policy: technical staff-tidy 2026-12-22 owner (STAFF-TIDY): the newest 8 lines, the rest behind "Show all"; display only. */}
            {historyLines.map((h, i) => (
              <li key={h.key} className={`relative text-sm ${i >= HISTORY_SHOWN && !historyAll ? "hidden" : ""}`} data-testid="staff-timeline-entry" data-type={h.type} data-action={h.action}>
                {/* // rule-policy: technical staff-tidy 2026-12-22 owner (STAFF-TIDY): status changes stand out; display only. */}
                <span aria-hidden="true" className={`absolute -left-[20.5px] top-1.5 h-2 w-2 rounded-full ${h.type === "status" ? "bg-primary-500" : "bg-background-300"}`} />
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  {/* // rule-policy: technical staff-tidy 2026-12-22 owner (STAFF-TIDY): status lines in bold; display only. */}
                  <span className={h.type === "status" ? "font-semibold text-foreground-950" : "text-foreground-900"}>{h.text}</span>
                  <span className="text-2xs text-foreground-500">{fmtDate(h.at)} · {h.actor}</span>
                </div>
                {h.note ? <p className="truncate text-xs text-foreground-600" title={h.note}>{h.note}</p> : null}
              </li>
            ))}
          </ol>
          {historyLines.length > HISTORY_SHOWN ? <button type="button" onClick={() => setHistoryAll((v) => !v)} className="mt-3 text-xs font-semibold text-foreground-950 hover:underline">
            {historyAll ? "Show fewer" : `Show all ${historyLines.length}`}</button> : null}
          </>
        ) : (
          <ol className="space-y-2">
            {[...detail.events].reverse().map((e, i) => (
              <li key={`${e.at}-${i}`} className="text-sm"><span className="font-semibold">{e.from ? `${STAFF_STATUS_LABEL[e.from]} → ` : ""}{STAFF_STATUS_LABEL[e.to]}</span>
                <span className="ml-2 text-xs text-foreground-500">{when(e.at)} · {e.actorKind === "admin" ? "an administrator" : e.actorKind === "applicant" ? "the applicant" : e.actorKind}</span>{e.note ? <p className="text-foreground-700">{e.note}</p> : null}</li>
            ))}
          </ol>
        )}
      </div></Card>
      </div>) : null}
      </>}

      <Modal open={preview !== null} title={preview?.title ?? ""} onClose={() => setPreview(null)}
        footer={<>{preview ? <a href={preview.url} target="_blank" rel="noopener noreferrer" className="mr-auto text-sm font-semibold text-foreground-950">Open in a new tab</a> : null}<Button variant="outline" onClick={() => setPreview(null)}>Close</Button></>}>
        {preview ? (
          <div className="h-[65vh] w-full overflow-auto rounded-md bg-background-100" data-testid="staff-doc-preview">
            {preview.kind === "pdf"
              ? <iframe title={preview.title} src={`${preview.url}#toolbar=0&navpanes=0`} className="h-full w-full border-0" />
              : <img src={preview.url} alt={preview.title} className="mx-auto max-h-full object-contain" />}
          </div>
        ) : null}
      </Modal>

      <Modal open={rejecting !== null} title={rejecting ? `Reject ${rejecting.filename}` : ""} onClose={() => setRejecting(null)}
        footer={<><Button variant="outline" onClick={() => setRejecting(null)}>Cancel</Button><Button variant="danger" onClick={() => rejecting && void review(rejecting, "rejected", docNote, emailReject)} disabled={docBusy !== ""} data-testid="staff-doc-reject-confirm">{docBusy ? "Working…" : emailReject ? "Reject and email" : "Reject document"}</Button></>}>
        <div className="space-y-3">
          <Field label="Reason (optional)" hint={`They are told this. Left empty, it reads “${DEFAULT_REJECT_NOTE}”`}><TextArea rows={3} value={docNote} onChange={(e) => setDocNote(e.target.value)} data-testid="staff-doc-reject-note" /></Field>
          <label className="flex cursor-pointer items-start gap-2.5 text-sm text-foreground-800">
            <input type="checkbox" checked={emailReject} onChange={(e) => setEmailReject(e.target.checked)} className="mt-0.5 h-4 w-4" data-testid="staff-doc-reject-email" />
            <span>Email them now with the reason and a link to upload it again. The application goes back to <strong>Documents requested</strong> until they do. Untick this to reject more documents first, then use “Ask for documents again” (one email lists them all).</span>
          </label>
          {dialogError ? <p role="alert" className={ALERT}>{dialogError}</p> : null}
        </div>
      </Modal>

      <Modal open={action !== null} width={payFor ? "max-w-2xl" : undefined} fresh={payFor ? payroll.fresh : ""} closable={!payroll.busy} title={payFor ? payroll.title : spec ? `${spec.label}: ${name}` : ""} onClose={() => { setAction(null); setPayFor(null); }}
        footer={payFor ? payroll.footer : <><Button variant="outline" onClick={() => setAction(null)}>Cancel</Button><NeedsButton variant={spec?.danger ? "danger" : "primary"} missing={spec?.note === "required" ? [reasonMissing(note)] : []} onClick={() => void confirm()} disabled={busy} data-testid="staff-decision-confirm">{busy ? "Working…" : spec?.confirm ?? ""}</NeedsButton></>}>
        {payFor ? payroll.body : spec ? (
          <div className="space-y-4" data-testid="staff-action-dialog">
            <p className="text-sm text-foreground-700">{spec.explain}</p>
            <p className="text-xs text-foreground-600" data-testid="staff-action-status">
              Now: <strong>{STAFF_STATUS_LABEL[profile.status]}</strong>{target && target !== profile.status ? <> → after this: <strong>{STAFF_STATUS_LABEL[target]}</strong></> : " (the status does not change)"}
            </p>
            {action === "send_documents_link" && openJob ? (
              <p className={NOTICE} data-testid="staff-action-hire-note">They applied for <strong>{openJob.jobTitle}</strong>. This also marks that job application as hired and fills the employment details from the job, the same as Candidates › Hire.</p>
            ) : null}
            {action === "send_documents_link" || action === "resend_documents_link" || action === "send_reupload_link" || action === "resend_login" ? (
              <p className="text-sm text-foreground-800" data-testid="staff-action-email-note">An email goes to <strong>{profile.email}</strong>.</p>
            ) : null}
            {action === "activate" ? (
              <>
                <Field label="Role" required>
                  <div role="radiogroup" aria-label="Role" className="flex gap-2">
                    {(["trainer", "admin"] as StaffRole[]).map((r) => (
                      <button key={r} type="button" role="radio" aria-checked={role === r} data-testid={`staff-grant-${r}`} onClick={() => { setRole(r); setConfirmAdmin(false); }}
                        className={`cursor-pointer rounded-md border px-4 py-2 text-sm font-semibold ${role === r ? "border-primary-500 bg-background-100 text-foreground-950" : "border-background-300 text-foreground-700"}`}>{ROLE_LABEL[r]}</button>
                    ))}
                  </div>
                </Field>
                <Field label="Joining date" required>
                  <TextInput type="date" value={joiningDate} min={todayIso()} onChange={(e) => setJoiningDate(e.target.value)} data-testid="staff-joining-date" />
                </Field>
                {role === "admin" ? (
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-background-300 bg-background-100 px-3 py-2.5 text-sm text-foreground-950">
                    <input type="checkbox" data-testid="staff-confirm-admin" checked={confirmAdmin} onChange={(e) => setConfirmAdmin(e.target.checked)} className="mt-0.5 h-4 w-4" />
                    <span>I confirm that <strong>{profile.email}</strong> should become an <strong>Admin</strong>, with full access to the admin console.</span>
                  </label>
                ) : <p className="text-xs text-foreground-600">A Trainer gets My HR but no admin console access.</p>}
              </>
            ) : null}
            {needsCourses ? <Field label={brandText("Skyline courses they teach (optional)")}>
              <div data-testid="staff-activate-courses">
                <p className="mb-1.5 text-xs text-foreground-600">A trainer can only be put on the batches and classes of these courses (CoE, VoE, PreReq and catch-up).</p>
                <CoursesMultiSelect courses={courseList} value={actCourses} onChange={setActCourses} />
              </div>
            </Field> : null}
            {action === "reject" ? (
              <label className="flex cursor-pointer items-start gap-2.5 text-sm text-foreground-800">
                <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} className="mt-0.5 h-4 w-4" data-testid="staff-reject-notify" />
                <span>Email them that we are not continuing with the application (a short, polite message without your note).</span>
              </label>
            ) : null}
            {spec.note === "required" ? <ReasonBox value={note} onChange={setNote} testId="staff-decision-note" /> : spec.note ? <Field label="Reason (optional)"><TextArea rows={3} value={note} onChange={(e) => setNote(e.target.value)} data-testid="staff-decision-note" /></Field> : null}
            {dialogError ? <p role="alert" className={ALERT} data-testid="staff-action-error">{dialogError}</p> : null}
          </div>
        ) : null}
      </Modal>

      {offerOpen ? <SendOfferDialog profileId={profile.id} name={name} email={profile.email} resend={offerOpen === "resend"} autoSend={offerAuto && offerOpen === "send"} onClose={() => { setOfferOpen(null); setOfferAuto(false); void load(); }}
        onDone={(result, message) => { setOfferOpen(null); setOfferAuto(false); if (result.link) setShownLink({ link: result.link, expiresAt: result.expiresAt }); setNotice(message); void load(); }} /> : null}

      <Modal open={shownLink !== null} title="Email is switched off: pass this link on" onClose={() => setShownLink(null)}
        footer={<Button onClick={() => setShownLink(null)}>I have copied it</Button>}>
        {shownLink ? (
          <div className="space-y-3" data-testid="staff-shown-link">
            <p className="text-sm text-foreground-700">This private link is shown only now and is not stored. Send it to {profile.email} yourself{shownLink.expiresAt ? `; it works until ${fmtDay(shownLink.expiresAt)}` : ""}.</p>
            <TextInput readOnly value={shownLink.link} onFocus={(e) => e.currentTarget.select()} />
            <Button variant="outline" size="sm" onClick={() => void navigator.clipboard?.writeText(shownLink.link)}>Copy</Button>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

function doneMessage(action: EmployeeAction, result: StaffAdminResult | null): string {
  if (result?.link) return "Email is switched off: copy the link from the window and send it yourself.";
  switch (action) {
    case "send_documents_link": case "resend_documents_link": return "The document link was emailed.";
    case "resend_login": return "A new sign-in link was emailed.";
    case "add_pay_details": case "edit_pay_details": return "The pay details were saved.";
    case "send_reupload_link": return "The re-upload link was emailed.";
    case "revoke_link": return "The link was revoked.";
    case "send_offer": case "resend_offer": return "The offer was emailed.";
    case "withdraw_offer": return "The offer was withdrawn.";
    case "activate": return result?.activated ? "Activated. They are a current employee now and were emailed that their staff access is ready." : "The set-a-password email was sent. They become active when they set it.";
    case "resend_activation": return "A new set-a-password email was sent.";
    case "reject": return "The application was withdrawn.";
    case "deactivate": return "Marked inactive.";
    case "reactivate": return "Reactivated.";
    case "reopen": return "Reopened.";
  }
}

