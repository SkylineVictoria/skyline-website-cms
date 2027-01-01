import FinishApplicationPanel from "@/pages/agency/components/FinishApplicationPanel";
import { AgentHandoffPanel, EditAndResignButton, HandoffStrip } from "@/pages/agency/components/ApplicationHandoff";
import { HANDOFF_STATE_LABEL } from "@/pages/agency/lib/handoff";
import { useHandoff } from "@/pages/agency/lib/handoff";
import StudentPortalInvite from "@/pages/agency/components/StudentPortalInvite";
import StudentWithdraw from "@/pages/agency/components/StudentWithdraw";
import DeleteDraftButton from "@/pages/agency/components/DeleteDraftButton";
import ResponsiveTable from "@/components/ui/ResponsiveTable";
import DocumentPreviewModal from "@/pages/agency/components/DocumentPreviewModal";
import { Modal } from "@/pages/admin/components/ui";
import QualificationCard from "@/components/shared/qualification/QualificationCard";
import SignedApplicationCard from "@/pages/agency/components/SignedApplicationCard";
import MessagePersonButton from "@/pages/admin/components/MessagePersonButton";
import { useCallback, useEffect, useRef, useState } from "react";
import { carryPreviousDocuments } from "@/lib/validatedDocumentUpload";

import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useCloseRecordDrawer } from "@/router/recordDrawerCore";
import { usePortalAuth } from "@/pages/agency/lib/portalAuthContext";
import { formatDate, listMyBusinessAgents } from "@/pages/agency/lib/portalData";
import { isEditableStatus, statusInfo, useApplicationStatuses, isDraftStatus, STUDENT_STATUS_LABEL } from "@/lib/applicationStatuses";
import { applicationLock } from "@/lib/studentSigning";
import StatusBadge, { StatusPill } from "@/components/shared/application-status/StatusBadge";
import TakeActionMenu from "@/components/shared/application-status/TakeActionMenu";
import Toast from "@/components/shared/application-form/Toast";
import { useToast } from "@/components/shared/application-form/useToast";
import { AgentMetaEditor, ApplicantStatusBanner, OfferDepositCard, OfferLettersList } from "@/pages/agency/components/ApplicationStatusPanels";
import InitialFeesCard from "@/components/finance/InitialFeesCard";
import { initialPaymentGate, initialPaymentLines, type InitialPaymentLine as PaymentLine } from "@/lib/initialFees";
import { useDataChanged, useDataVersion } from "@/lib/liveData";
import {
  assignApplicationAgent,
  deleteApplicationDocument,
  getApplication,
  listApplications,
  needsInitialWizard,
  getDocumentSignedUrl,
  listApplicationDocuments,
  listAssignableAgents,
  listStatusHistory,
  queueDocumentExtraction,
  type AgentOption,
  type ApplicationDetail,
  type DocumentRow,
  type StatusHistoryRow,
} from "@/pages/agency/lib/portalApplications";
import ApplicationFormPanel from "@/pages/agency/components/ApplicationFormPanel";
import ApplicationWorkspace from "@/pages/agency/components/ApplicationWorkspace";
import NotificationGateBanner from "@/pages/admin/components/NotificationGateBanner";
import NotificationLogTable from "@/pages/admin/components/NotificationLogTable";
import { downloadApplicationPdf, logAdminAccess } from "@/pages/agency/lib/applicationPdf";
import { cmsPaths, useApplicationPaths } from "@/pages/agency/lib/applicationPaths";
import ApplicationWizard from "@/pages/agency/components/ApplicationWizard";
import { ApplicationBranchName } from "@/pages/agency/components/AgencyBranches";
import ApplicationMessages from "@/pages/agency/components/ApplicationMessages";
import StudentProfilePanel from "@/components/students/StudentProfilePanel";
import InductionPanel from "@/components/shared/induction/InductionPanel";
import ApplicationDatesSection from "@/components/shared/application-dates/ApplicationDatesSection";
import InductionStatusLine from "@/components/shared/induction/InductionStatusLine";
import { PortalEmpty, PortalError, PortalLoading } from "@/pages/agency/components/PortalUI";

import { portalScopeCacheKey } from "@/lib/portalScope";
import { StatusSelect } from "@/components/shared/application-status/StatusSelect";

/** Reports the Review step’s open problems to the page (the header’s Take action asks for an override note while there are any). */
function ReviewIssuesReporter({ count, onCount }: { count: number; onCount: (n: number) => void }) {
  useEffect(() => { onCount(count); }, [count, onCount]);
  return null;
}

type Tab = "form" | "student" | "signing" | "documents" | "history" | "messages" | "notifications" | "induction";

const AGENT_TABS: Tab[] = ["form", "documents", "messages"];
const TABS: Array<{ id: Tab; label: string; icon: string }> = [
  { id: "form", label: "Application form", icon: "ri-file-edit-line" },
  { id: "student", label: "Student details", icon: "ri-user-3-line" },
  { id: "documents", label: "Documents", icon: "ri-folder-3-line" },
  { id: "history", label: "Status history", icon: "ri-history-line" },
  { id: "messages", label: "Messages", icon: "ri-chat-3-line" },
];

function wizardOpenKey(applicationId: string): string {
  return `slit-portal-wizard-open:${portalScopeCacheKey()}:${applicationId}`;
}

function wasWizardOpen(applicationId: string): boolean {
  try { return window.localStorage.getItem(wizardOpenKey(applicationId)) === "1"; } catch { return false; }
}

/** The document reader's state in plain words (was the raw status, e.g. "unreviewed"). */
const EXTRACTION_LABEL: Record<string, string> = {
  queued: "Waiting to be read", processing: "Being read", unreviewed: "Read", confirmed: "Read and checked",
  rejected: "Read, details not used", no_fields: "Nothing to read", failed: "Could not be read", cancelled: "Cancelled",
};
const extractionLabel = (status: string | undefined) => (status ? EXTRACTION_LABEL[status] ?? status : "Not read");

export default function ApplicationDetailPage() {
  const { id = "" } = useParams();
  const paths = useApplicationPaths();
  const navigate = useNavigate();
  // WIZARD-STAYS (owner 2026-12-14: "drawer is changing size after closing wizard; it's opening diff screens once wizard is finished"):
  // in a record drawer, closing or finishing the draft's wizard closes the drawer and leaves the screen under it as it was.
  // rule-policy: technical wizard-stays 2026-12-14 owner (WIZARD-STAYS): layout only; no configurable value.
  const closeDrawer = useCloseRecordDrawer();
  const { role, profile, agency, adminBranch } = usePortalAuth();
  // APPLICATION-STUDENT-SIGNS: who has the application (the database enforces it; this keeps the screens in step).
  const { handoff, loaded: handoffLoaded, reload: reloadHandoff } = useHandoff(id);

  const [application, setApplication] = useState<ApplicationDetail | null>(null);
  // INITIAL-PAYMENT-CHOICE (owner 2026-12-15): the initial payment line under the status, and the Issue CoE / VoE step it gates.
  const [payLine, setPayLine] = useState<PaymentLine | null>(null);
  const dataVersion = useDataVersion();
  const appIdForLine = application?.id ?? "";
  const appStatusForLine = application?.status ?? "";
  useEffect(() => {
    let live = true;
    if (!appIdForLine) return undefined;
    void initialPaymentLines([appIdForLine]).then((lines) => { if (live) setPayLine(lines[appIdForLine] ?? null); }, () => undefined);
    return () => { live = false; };
  }, [appIdForLine, appStatusForLine, dataVersion]);
  const [history, setHistory] = useState<StatusHistoryRow[]>([]);
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [tab, setTab] = useState<Tab>("form");
  // APPLICATION-DATES: the induction date in the application's Dates opens the Induction tab with its own Dates section open.
  const [inductionDatesOpen, setInductionDatesOpen] = useState(false);
  const [reviewIssues, setReviewIssues] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const workflow = useApplicationStatuses();
  const toast = useToast();
  // ?wizard=1 (a student just added from the Students page) opens the document wizard straight away.
  const [searchParams, setSearchParams] = useSearchParams();
  const [wizardOpen, setWizardOpen] = useState(() => wasWizardOpen(id) || searchParams.get("wizard") === "1");
  useEffect(() => {
    if (searchParams.get("wizard") !== "1") return;
    try { window.localStorage.setItem(wizardOpenKey(id), "1"); } catch { /* session storage unavailable */ }
    setWizardOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete("wizard");
    setSearchParams(next, { replace: true });
  }, [id, searchParams, setSearchParams]);
  // ?edit=course opens the course step; ?focus=usi (Issue CoE / VoE › Open the USI panel) opens the step with the USI panel in view.
  const initialEdit = searchParams.get("edit") === "course" ? "courses_of_interest" : searchParams.get("focus") === "usi" ? "usi_number" : undefined;
  const [workspaceKey, setWorkspaceKey] = useState(0);
  // DOCUMENT-CARRY: once per opened draft, copy the student's documents from their earlier application if any are still waiting.
  const [carryKey, setCarryKey] = useState(0);
  const carriedFor = useRef<string | null>(null);
  const [documentBusy, setDocumentBusy] = useState("");

  const isSlit = role === "slit_admin";
  const agentView = role === "agent" || role === "agency_admin";
  // BRANCH-ADMIN (owner 2026-12-21): a Branch Admin moves their branch's applications between the branch's consultants
  // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): a Branch Admin reassigns within the branch; no configurable value.
  const isBranchAdmin = role === "agent" && Boolean(adminBranch);
  const canManageAssignment = role === "agency_admin" || isSlit || isBranchAdmin;

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const detail = await getApplication(id, false);
      if (!detail) {
        setApplication(null);
        setError("This application could not be found, or you do not have access to it.");
        return;
      }
      setApplication(detail);
      const [hist, docs] = await Promise.all([listStatusHistory(id), listApplicationDocuments(id)]);
      setHistory(hist);
      setDocuments(docs);
      if (role === "agency_admin") setAgents(await listAssignableAgents(detail.agencyId));
      else if (isSlit) setAgents(await listAssignableAgents(detail.agencyId));
      // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): Branch Admin screens and checks; no configurable value.
      else if (isBranchAdmin) setAgents((await listMyBusinessAgents()).filter((a) => a.role === "agent" && a.status === "Active" && a.profileId)
        .map((a) => ({ profileId: String(a.profileId), fullName: a.name, email: a.email, agencyId: detail.agencyId, agencyName: "" })));
    } catch (e) {
      setError(e instanceof Error ? e.message : "We could not load this application.");
    } finally {
      setLoading(false);
    }
  }, [id, role, isSlit, isBranchAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  // STAY-CURRENT (2026-12-18): when data changes (here, in another tab, or on coming back to this tab after a minute: e.g. the student
  // accepted the offer) the header status and history load again in place, without the loading screen.
  // rule-policy: technical stay-current 2026-12-18 owner (Screen rules): open screens load again in place after a data change; no configurable value.
  useDataChanged(() => { void Promise.all([getApplication(id, false), listStatusHistory(id)]).then(([detail, hist]) => { if (detail) { setApplication(detail); setHistory(hist); } }).catch(() => undefined); });
  const refreshAfterSave = useCallback(() => { void getApplication(id, false).then(detail => { if (detail) setApplication(detail); }).catch(e => setActionError(e.message)); }, [id]);

  const openWizard = useCallback(() => {
    try { window.localStorage.setItem(wizardOpenKey(id), "1"); } catch { /* session storage unavailable */ }
    setWizardOpen(true);
  }, [id]);

  const closeWizard = useCallback(() => {
    try { window.localStorage.removeItem(wizardOpenKey(id)); } catch { /* session storage unavailable */ }
    setWizardOpen(false);
  }, [id]);

  const handleReassign = async (agentProfileId: string) => {
    if (!application) return;
    setBusy(true);
    setActionError("");
    try {
      await assignApplicationAgent(application.id, agentProfileId || null);
      await load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "We could not reassign this application.");
    } finally {
      setBusy(false);
    }
  };

  // Preview on the page (owner 2026-11-26), not a new tab.
  const [preview, setPreview] = useState<{ doc: DocumentRow; url: string } | null>(null);
  const handleDocumentAction = async (doc: DocumentRow, action: "preview" | "download" | "retry" | "delete") => {
    setDocumentBusy(`${action}:${doc.id}`);
    setActionError("");
    try {
      if (action === "preview" || action === "download") {
        if (isSlit) await logAdminAccess(id, action === "download" ? "document_downloaded" : "document_viewed", { documentId: doc.id, filename: doc.filename, category: doc.category });
        const signedUrl = await getDocumentSignedUrl(doc.storagePath, 300, action === "download" ? doc.filename : undefined);
        if (action === "download") window.location.assign(signedUrl);
        else setPreview({ doc, url: signedUrl });
      } else if (action === "retry") {
        await queueDocumentExtraction(doc.id, true);
        await load();
      } else {
        await deleteApplicationDocument({ id: doc.id, storagePath: doc.storagePath });
        await load();
      }
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "The document action could not be completed.");
    } finally {
      setDocumentBusy("");
    }
  };

  useEffect(() => {
    if (!application || !isDraftStatus(application.status) || carriedFor.current === application.id) return;
    carriedFor.current = application.id;
    void carryPreviousDocuments(application.id).then((copied) => {
      if (copied === 0) return;
      setCarryKey((key) => key + 1);
      setWorkspaceKey((key) => key + 1);
      void load();
    }, () => undefined);
  }, [application, load]);

  const handleWizardFinish = async () => {
    closeWizard();
    if (closeDrawer) { closeDrawer(); return; }
    // Once submitted, it goes to the review queue: staff and agents see it in the applications list, a student in theirs.
    if (application && isDraftStatus(application.status)) { navigate(paths.list, { replace: true }); return; }
    setTab("form");
    setWorkspaceKey((key) => key + 1);
    await load();
  };

  // STUDENT-FIRST-WIZARD (owner 2026-11-26): a student's FIRST application is finished in the document wizard; once the student has
  // an application past draft (submitted before), a new one opens as the one page where only course and intake need changing.
  // AGENT-FILLED-ONE-PAGE (owner 2026-11-26, replaces FIRST-APPLICATION-WIZARD): an application the agent filled and sent to the
  // student (any handoff state) opens as the one page of cards, where the student checks, edits and signs; the wizard is only for
  // an application the student started themselves.
  // Only while blank (no details read from the passport yet): once the details are on it, the student gets the card view.
  // BULK-DOCUMENTS (owner 2026-11-28): after "Upload all at once" the application goes on as the one page of cards, for every role.
  const bulkDone = (application?.data?.wizard as { bulkDone?: boolean } | undefined)?.bulkDone === true;
  const toCards = () => { closeWizard(); setWorkspaceKey((key) => key + 1); void load(); };
  // STUDENT-SIGN-CARDS (owner 2026-12-06, replaces STUDENT-INVITE-DOCUMENTS: "for student sign page should only give cards view"): a
  // student opening an application their agent sent never gets the wizard, not even with a document missing; the cards show it and
  // take the upload there.
  // DRAFT-WIZARD-ONLY (owner, 2026-12-08, replaces "only while blank" and the cards after BULK-DOCUMENTS: "without finishing the full
  // application don't open this screen; when the agent or student comes again the same wizard is shown"): until it is submitted, an
  // application the student or agent is filling in opens in the wizard, at the step they left; the agent's hand-off to the student
  // (STUDENT-SIGN-CARDS) still opens as the cards.
  // rule-policy: technical draft-wizard-only 2026-12-08 owner (DRAFT-WIZARD-ONLY): an application not submitted yet opens in the document wizard for every role; layout only, no configurable value.
  const draftWizard = !!application && needsInitialWizard(application) && handoffLoaded && !handoff?.state;
  const studentBlank = role === "student" && draftWizard;
  const autoOpened = useRef(false);
  useEffect(() => {
    if (!draftWizard || role === "student" || autoOpened.current) return;
    autoOpened.current = true;
    openWizard();
  }, [draftWizard, role, openWizard]);

  // PREVIOUS-DATA-REVIEW (owner 2026-11-27): a student applying again opens their new application in a popup "We have your details from
  // your previous application" with the one-page cards (Edit on each); the signature comes after they confirm the details. Once per
  // application on this browser (the popup also closes for good when they continue).
  const reviewKey = `slit-previous-data-review:${portalScopeCacheKey()}:${id}`;
  // undefined while the student's other applications are being read; null when this is their first.
  const [previousRef, setPreviousRef] = useState<string | null | undefined>(undefined);
  const [reviewDone, setReviewDone] = useState(() => { try { return window.localStorage.getItem(reviewKey) === "1"; } catch { return false; } });
  const [signAfterReview, setSignAfterReview] = useState(false);
  const draftForStudent = role === "student" && !!application && isDraftStatus(application.status);
  useEffect(() => {
    if (!draftForStudent || reviewDone) return;
    let live = true;
    listApplications()
      .then((rows) => {
        const earlier = rows.filter((row) => row.id !== id && (!!row.submittedAt || !isDraftStatus(row.status ?? "draft")))
          .sort((a, b) => (b.submittedAt ?? b.updatedAt).localeCompare(a.submittedAt ?? a.updatedAt));
        if (live) setPreviousRef(earlier[0] ? earlier[0].reference || "your previous application" : null);
      })
      .catch(() => { if (live) setPreviousRef(null); });
    return () => { live = false; };
  }, [draftForStudent, reviewDone, id]);
  const finishReview = () => {
    try { window.localStorage.setItem(reviewKey, "1"); } catch { /* per-browser convenience only */ }
    setReviewDone(true);
    setSignAfterReview(true);
    setWorkspaceKey((key) => key + 1);
  };

  // Do not unmount an open wizard during a background detail refresh. Its
  // document and form state are independently persisted by the wizard/RPCs.
  // Administrators of the main site manage applications inside the CMS (this also covers links from emails).
  if (paths.area === "portal" && isSlit) return <Navigate to={cmsPaths.detail(id) + (wizardOpen ? "?wizard=1" : "")} replace />;

  if (loading && !application) {
    return <PortalLoading label="Loading application\u2026" />;
  }

  if (error || !application) {
    return (
      <div className="space-y-4">
        <PortalError message={error || "Application not found."} onRetry={() => void load()} />
        <Link
          to={isSlit && paths.area === "portal" ? "/agency/all-applications" : paths.list}
          className="inline-flex items-center gap-2 rounded-md border border-background-300 px-4 py-2.5 text-sm font-semibold text-foreground-800 hover:bg-background-100"
        >
          <i className="ri-arrow-left-line" aria-hidden="true" />
          Back to applications
        </Link>
      </div>
    );
  }

  // ONE-PAGE (owner 2026-11-26): once the agent has prepared the application and sent it to the student, it opens as one page with
  // every answer (the student checks, edits and signs there); the document wizard is only for a blank application.
  if (needsInitialWizard(application) && !handoffLoaded) return <PortalLoading label="Loading application…" />;
  // An application the student started themselves (first or returning) is filled in the document wizard, the same one the agent
  // uses, ending with the student's declarations and drawn signature (owner 2026-11-27).
  if (studentBlank) {
    return (
      <ApplicationWizard key={`${application.id}:${carryKey}`} applicationId={application.id}
        agencyName={application.agencyName || agency?.name || ""}
        onFinish={() => void handleWizardFinish()} onCancel={() => { closeWizard(); navigate(paths.list, { replace: true }); }} />
    );
  }
  const returningStudent = role === "student";
  if (needsInitialWizard(application) && !handoff?.state && !returningStudent) {
    // ONE-DRAWER (owner 2026-12-18: "dont show two time email address … remove top part with delete application"): while the wizard is
    // open it is the only thing shown (its own Email field; Delete stays on the list); the panel shows only when the wizard is closed.
    if (wizardOpen) return (
      <div>
        <ApplicationWizard key={`${application.id}:${carryKey}`} applicationId={application.id}
          agencyName={application.agencyName || agency?.name || ""}
          onFinish={() => void handleWizardFinish()} onCancel={() => { closeWizard(); if (closeDrawer) closeDrawer(); else void load(); }} />
        <Toast message={toast.message} onDismiss={toast.dismiss} />
      </div>
    );
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link to={paths.list} className="text-sm font-medium text-primary-700">All applications</Link>
          {application.studentId ? <StudentPortalInvite studentId={application.studentId} studentName={application.studentName} onMessage={(m) => toast.show(m)} /> : null}
        </div>
        {isSlit ? <ApplicationFormPanel application={application} onChanged={() => { void load(); setCarryKey((key) => key + 1); }} /> : null}
        <FinishApplicationPanel key={application.id} id={application.id} email={application.studentEmail}
          canInvite={role === "slit_admin" || role === "agency_admin" || role === "agent"} onContinue={openWizard}
          onDeleted={(message) => { closeWizard(); toast.show(message); navigate(paths.list, { replace: true }); }} />
        {wizardOpen ? <ApplicationWizard key={`${application.id}:${carryKey}`} applicationId={application.id}
          agencyName={application.agencyName || agency?.name || ""}
          onFinish={() => void handleWizardFinish()} onCancel={() => { closeWizard(); if (closeDrawer) closeDrawer(); else void load(); }} /> : null}
        <Toast message={toast.message} onDismiss={toast.dismiss} />
      </div>
    );
  }

  if (!workflow.ready) return <PortalLoading label="Loading application…" />;
  // SLIT administrators are not inherently read-only. Status alone controls
  // whether a record is editable; RLS separately determines who may edit it.
  // The agent and staff edit while the student has it too (migration 20261127020517).
  // SIGNED-APPLICATION (owner 2026-11-27, replaces ADMIN-EDIT-SUBMITTED): once the student has signed, nobody edits the application
  // (SLIT admins included; the database refuses it too, migration 20261128015517). It is corrected by Action required and signed again.
  // SIGN-BUTTON-AWAITING (owner 2026-12-22): Draft – Awaiting Student Signature is unsigned too (it was taken for signed, so the
  // student who got the email saw no Sign button). One rule, in src/lib/studentSigning.ts, tested offline.
  // rule-policy: technical sign-button-awaiting 2026-12-22 owner (SIGN-BUTTON-AWAITING): Draft – Awaiting Student Signature is unsigned (rule AWAITING-STUDENT-SIGNATURE-STATUS); no configurable value.
  const { signed, readOnly } = applicationLock({ student: role === "student", status: application.status, handoffState: handoff?.state,
    editable: isEditableStatus(workflow, application.status) });
  const workspaceAgentEmail = application.agentEmail || (role === "agent" ? profile?.email ?? "" : "");
  const workspaceAgentPhone = application.agentPhone || (role === "agent" ? profile?.phone ?? "" : "");
  const reviewOpen = draftForStudent && !readOnly && !reviewDone && typeof previousRef === "string";
  const reviewPending = draftForStudent && !readOnly && !reviewDone && previousRef === undefined;
  const nextHint = statusInfo(workflow, application.status).hint;
  const agentName = application.agentName || profile?.fullName || "";
  const agencyName = application.agencyName || agency?.name || "";
  const outstanding =
    ((application.data?.wizard as { outstanding?: string[] } | undefined)?.outstanding ?? []).filter(Boolean);

  return (
    <div>
      {/* Owner 2026-11-25 (clean view): one header line with the name, one status badge and the actions (Take action for SLIT staff);
          one details line underneath with what is needed next. */}
      <header>
        <Link
          to={isSlit && paths.area === "portal" ? "/agency/all-applications" : paths.list}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground-500 hover:text-primary-600"
        >
          <i className="ri-arrow-left-line" aria-hidden="true" />
          All applications
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="min-w-0 font-heading text-xl font-bold text-foreground-950 md:text-2xl">
            {application.studentName || "New application"}
          </h1>
          {/* APPLICATION-STATUS-SELECT (owner 2026-12-15): staff change the status here (the next step, Withdrawn, Inactive); others see the badge. */}
          {/* ONE-STATUS-CONTROL (owner 2026-12-18): the shared status dropdown for every role (each sees only what it may do). */}
          {/* // rule-policy: technical status-column-layout 2026-12-18 owner (STATUS-COLUMN-LAYOUT): layout and wording only, no configurable value. */}
          {/* STATUS-COLUMN-LAYOUT (owner 2026-12-18): the initial payment icon sits inside the status control, beside the badge (from Offer accepted). */}
          {/* STUDENT-TO-SIGN-PILL (owner 2026-12-21): the student reads their own wording, Waiting for your signature (no choices for them) */}
          {role === "student" && STUDENT_STATUS_LABEL[application.status] ? <StatusPill info={statusInfo(workflow, application.status)} status={application.status} label={STUDENT_STATUS_LABEL[application.status]} size="md" />
          : <StatusSelect initialPayment={initialPaymentGate(payLine ?? undefined)} paymentLine={payLine ?? null} onStatus={() => undefined} onDone={() => void load()} reviewIssues={reviewIssues}
            onResult={(message, _ok, action) => toast.show(message, action, action ? 5000 : undefined)}
            application={{ id: application.id, status: application.status, reference: application.reference, studentName: application.studentName, studentId: application.studentId,
              course: application.courses[0] ? { title: application.courses[0].title, code: application.courses[0].code } : null, intake: application.intake }} />}
          {/* // rule-policy: technical awaiting-student-signature 2026-12-19 owner (AWAITING-STUDENT-SIGNATURE): a label from the handoff state; no configurable value. */}
          {((handoff?.state === "with_student" || handoff?.state === "waiting_guardian") && ["draft", "action_required"].includes(application.status))
            || (handoff?.state === "waiting_guardian" && application.status === "awaiting_student_signature") ? (
            <span data-testid="awaiting-signature"><StatusPill info={statusInfo(workflow, "awaiting_student_signature")} label={role === "student" && handoff.state === "with_student" ? STUDENT_STATUS_LABEL.awaiting_student_signature : HANDOFF_STATE_LABEL[handoff.state]} size="md" /></span>
          ) : null}
          {application.isTest ? (
            <span className="rounded-full bg-accent-100 px-2.5 py-1 text-2xs font-semibold uppercase text-accent-900">Test data</span>
          ) : null}
          {/* INDUCTION-SESSIONS (owner 2026-12-09): Awaiting induction / Signed, awaiting staff confirmation / Inducted <date> by <staff> (<campus>) */}
          {paths.area === "cms" && ["awaiting_induction", "active", "enrolled"].includes(application.status) ? <InductionStatusLine applicationId={application.id} /> : null}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {/* // rule-policy: technical agent-edit-resign 2026-12-19 owner (AGENT-EDIT-RESIGN): the agent may reopen a signed application until the offer letter; no configurable value. */}
            {application.status === "submitted" && (role === "agent" || role === "agency_admin" || isSlit)
              ? <EditAndResignButton applicationId={application.id} onDone={(m) => { toast.show(m); setTab("form"); void load(); void reloadHandoff(); setWorkspaceKey((key) => key + 1); }} /> : null}
            {role === "student" && !(isDraftStatus(application.status) && !application.submittedAt)
              ? <StudentWithdraw applicationId={application.id} status={application.status} onDone={(m) => { toast.show(m); void load(); }} /> : null}
            {/* APPLICATION-DELETE-ANY (owner 2026-11-27): every application except an Active one can be deleted by whoever can open it. */}
            {application.status !== "active"
              ? <DeleteDraftButton applicationId={application.id} submitted={!(isDraftStatus(application.status) && !application.submittedAt)}
                  onDeleted={(m) => { closeWizard(); toast.show(m); navigate(paths.list, { replace: true }); }} /> : null}
            {application.studentId && role !== "student" ? <StudentPortalInvite studentId={application.studentId} studentName={application.studentName} onMessage={(m) => toast.show(m)} /> : null}
            {isSlit && paths.area !== "portal" ? <MessagePersonButton kind="student" refId={application.studentId} name={application.studentName || "the student"} label="Student" size="sm" variant="ghost" /> : null}
            {isSlit && paths.area !== "portal" ? <MessagePersonButton kind="agent" refId={application.agentId} name={application.agentName || "the consultant"} label="Consultant" size="sm" variant="ghost" /> : null}
            {isSlit ? (
              <button
                type="button"
                title="Download the application as a PDF"
                onClick={() => { setActionError(""); void logAdminAccess(application.id, "pdf_exported").then(() => downloadApplicationPdf(application)).catch((e) => setActionError(e instanceof Error ? e.message : "The PDF could not be created.")); }}
                className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold text-foreground-700 hover:bg-background-100 hover:text-primary-700"
              >
                <i className="ri-file-pdf-2-line text-sm" aria-hidden="true" />
                PDF
              </button>
            ) : null}
            {!readOnly && !(role === "student" && handoff?.state) ? (
              <button
                type="button"
                onClick={openWizard}
                className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-background-300 bg-background-50 px-3 py-1.5 text-xs font-semibold text-foreground-800 hover:border-primary-300 hover:text-primary-700"
              >
                <i className="ri-magic-line" aria-hidden="true" />
                Document upload wizard
              </button>
            ) : null}
            {isSlit ? (
              <TakeActionMenu align="right" size="md" onStatus={() => undefined} onDone={() => void load()} reviewIssues={reviewIssues}
                onResult={(message, _ok, action) => toast.show(message, action, action ? 5000 : undefined)}
                application={{ id: application.id, status: application.status, reference: application.reference, studentName: application.studentName, studentId: application.studentId,
                  course: application.courses[0] ? { title: application.courses[0].title, code: application.courses[0].code } : null, intake: application.intake }} />
            ) : null}
          </div>
        </div>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-foreground-500" data-testid="application-meta">
          <span className="inline-flex items-center gap-1 font-mono font-semibold text-foreground-800">
            <i className="ri-hashtag" aria-hidden="true" />
            {application.reference || "Draft"}
          </span>
          {agencyName ? <span>Agency: <span className="font-medium text-foreground-800">{agencyName}</span></span> : null}
          {role !== "student" ? <ApplicationBranchName applicationId={application.id} /> : null}
          {canManageAssignment ? (
            <AgentMetaEditor agentId={application.agentId} agentName={application.agentName} agents={agents} busy={busy} onAssign={(profileId) => void handleReassign(profileId)} />
          ) : application.agentName ? <span>Consultant: <span className="font-medium text-foreground-800">{application.agentName}</span></span> : null}
          {application.submittedAt ? <span>Submitted {formatDate(application.submittedAt)}</span> : <span>Created {formatDate(application.createdAt)}</span>}
          {/* APPLICATION-STATUS-DECLUTTER (owner 2026-12-15): completion only while the application is a Draft. */}
          {isSlit && nextHint ? <span className="font-medium text-foreground-800">Next: {nextHint}</span> : null}
        </p>
      </header>

      {/* The student review and signature (timeline, what the student changed, Take back / Resend / Request a change) is its own tab. */}
      {handoff?.state ? (
        // rule-policy: technical sign-button-awaiting 2026-12-22 owner (SIGN-BUTTON-AWAITING): Draft – Awaiting Student Signature is unsigned (rule AWAITING-STUDENT-SIGNATURE-STATUS); no configurable value.
        <HandoffStrip applicationId={application.id} handoff={handoff} viewer={role === "student" ? "student" : "staff"} status={application.status}
          onOpen={() => setTab(agentView ? "documents" : "signing")} onChanged={() => { void reloadHandoff(); void load(); setWorkspaceKey((key) => key + 1); }} />
      ) : null}
      {/* // rule-policy: technical multi-tenant 2027-01-01 owner (MULTI-TENANT): tells the banner that the parent or guardian signs next. */}
      {!isSlit ? <ApplicantStatusBanner forGuardian={handoff?.state === "waiting_guardian"} application={application} history={history} onChanged={() => { void load(); setWorkspaceKey((key) => key + 1); }} /> : null}
      {/* OFFER-DEPOSIT: acceptance and deposit at a glance; staff and the agent remind, staff set the automatic reminders. */}
      <OfferDepositCard applicationId={application.id} canRemind={isSlit || role === "agent" || role === "agency_admin"} canConfigure={isSlit} refreshKey={application.status} />
      {/* INITIAL-FEES (owner 2026-12-11): the initial fees invoiced at acceptance, pay link, split, payments, log (staff act, Admin / RTO Manager). */}
      <InitialFeesCard applicationId={application.id} refreshKey={application.status} />
      {/* QUALIFICATION: once the application is Enrolled, its Qualification (status, dates, documents; staff open the full record). */}
      <QualificationCard applicationId={application.id} staffLink={paths.area === "cms"} refreshKey={application.status} />
      {/* APPLICATION-DATES (owner 2026-12-16): the application's dates, collapsed; an Admin / RTO Manager corrects one with a reason. */}
      {paths.area === "cms" && application.submittedAt ? <ApplicationDatesSection application={application} onChanged={() => void load()}
        onOpenInduction={["awaiting_induction", "active", "enrolled"].includes(application.status) ? () => { setInductionDatesOpen(true); setTab("induction"); } : undefined} /> : null}

      <nav className="mt-6 flex flex-wrap gap-1.5 border-b border-background-200 pb-px">
        {[...TABS.slice(0, 1), ...(handoff?.state || signed ? [{ id: "signing" as Tab, label: "Review & signature", icon: "ri-quill-pen-line" }] : []), ...TABS.slice(1),
          // INDUCTION-ONLINE (owner 2026-12-08): staff see the induction (status, link, answers, PDF, office use) from Awaiting induction on.
          // rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): the Induction tab shows for staff from Awaiting induction on; status keys only.
          ...(paths.area === "cms" && ["awaiting_induction", "active", "enrolled"].includes(application.status) ? [{ id: "induction" as Tab, label: "Induction", icon: "ri-user-follow-line" }] : []),
          ...(paths.area === "cms" ? [{ id: "notifications" as Tab, label: "Notifications", icon: "ri-mail-line" }] : [])]
          // AGENT-TABS (owner 2026-12-19, chose "Extra tabs"): an agent sees only the Application form, Documents and Messages.
          // rule-policy: technical agent-tabs 2026-12-19 owner (AGENT-TABS): layout only, no configurable value.
          .filter((item) => !agentView || AGENT_TABS.includes(item.id)).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`inline-flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-t-md px-4 py-2.5 text-sm font-medium transition-colors ${
              tab === item.id
                ? "border-b-2 border-primary-500 text-primary-700"
                : "text-foreground-600 hover:text-foreground-900"
            }`}
          >
            <i className={item.icon} aria-hidden="true" />
            {item.label}
            {item.id === "documents" && documents.length ? (
              <span className="rounded-full bg-background-200 px-1.5 text-2xs font-semibold text-foreground-800">{documents.length}</span>
            ) : null}
          </button>
        ))}
      </nav>

      {actionError ? (
        <div className="mt-4">
          <PortalError message={actionError} />
        </div>
      ) : null}

      {outstanding.length > 0 ? (
        <div className="mt-4 rounded-card border border-accent-200 bg-accent-50 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-accent-900">
            <i className="ri-flag-line" aria-hidden="true" />
            Outstanding requirements from the document wizard
          </p>
          <ul className="mt-2 space-y-1">
            {outstanding.map((item) => (
              <li key={item} className="flex items-start gap-2 text-xs text-accent-900">
                <i className="ri-arrow-right-s-line mt-px" aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-5">
        {tab === "form" && isSlit ? <ApplicationFormPanel application={application} onChanged={() => { void load(); setWorkspaceKey((key) => key + 1); }} /> : null}
        {tab === "form" && reviewOpen ? (
          <Modal open keepOpen width="max-w-6xl" title="We have your details from your previous application"
            onClose={finishReview}>
            <div className="space-y-4" data-testid="previous-data-review">
              <p className="rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-foreground-800">
                We filled this application in with your details and documents from <b>{previousRef}</b>. Check each section below and
                press <b>Edit</b> to change anything. When everything is correct, continue to sign.
              </p>
            <ApplicationWorkspace
              key={`${workspaceKey}:${reviewOpen ? "review" : "page"}`}
              application={application}
              agentName={agentName}
              agentEmail={workspaceAgentEmail}
              agentPhone={workspaceAgentPhone}
              agencyName={agencyName}
              readOnly={readOnly}
              onePage
              onReviewDone={reviewOpen ? finishReview : undefined}
              startOnSign={!reviewOpen && signAfterReview}
              initialEdit={initialEdit}
              sentToStudent={handoff?.state === "with_student"}
              agentAnswersFixed={role === "student" && Boolean(handoff?.state)}
              auditAccess={isSlit}
              reviewBar={isSlit ? (issues: number) => <ReviewIssuesReporter count={issues} onCount={setReviewIssues} /> : undefined}
              onSaved={refreshAfterSave}
              onSentToStudent={() => { void reloadHandoff(); void load(); setWorkspaceKey((key) => key + 1);
                toast.show(role === "student" ? "Signed. Your parent or guardian signs next." : "Sent to the student to review and sign."); }}
              onSubmitted={(reference, studentName) =>
                navigate(isSlit && paths.area === "portal" ? "/agency/all-applications" : paths.list, { state: { submittedReference: reference, submittedName: studentName, submittedPath: paths.detail(application.id) } })}
            />
            </div>
          </Modal>
        ) : tab === "form" && reviewPending ? (
          <PortalLoading label="Loading application…" />
        ) : tab === "form" ? (
          <ApplicationWorkspace
            key={`${workspaceKey}:${reviewOpen ? "review" : "page"}`}
            application={application}
            agentName={agentName}
            agentEmail={workspaceAgentEmail}
            agentPhone={workspaceAgentPhone}
            agencyName={agencyName}
            readOnly={readOnly}
            onePage
            onReviewDone={reviewOpen ? finishReview : undefined}
            startOnSign={!reviewOpen && signAfterReview}
            initialEdit={initialEdit}
            sentToStudent={handoff?.state === "with_student"}
            agentAnswersFixed={role === "student" && Boolean(handoff?.state)}
            auditAccess={isSlit}
            reviewBar={isSlit ? (issues: number) => <ReviewIssuesReporter count={issues} onCount={setReviewIssues} /> : undefined}
            onSaved={refreshAfterSave}
            onSentToStudent={() => { void reloadHandoff(); void load(); setWorkspaceKey((key) => key + 1);
              toast.show(role === "student" ? "Signed. Your parent or guardian signs next." : "Sent to the student to review and sign."); }}
            onSubmitted={(reference, studentName) =>
              navigate(isSlit && paths.area === "portal" ? "/agency/all-applications" : paths.list, { state: { submittedReference: reference, submittedName: studentName, submittedPath: paths.detail(application.id) } })}
          />
        ) : null}

        {tab === "documents" ? <SignedApplicationCard application={application} compact /> : null}
        {tab === "documents" ? <OfferLettersList applicationId={application.id} refreshKey={application.status} /> : null}
        {tab === "documents" ? (
          documents.length === 0 ? (
            <PortalEmpty
              icon="ri-folder-3-line"
              title="No documents yet"
              message="Upload passport, visa, English, licence and academic documents with the Document upload wizard. They will appear here as soon as they are persisted."
            />
          ) : (
            <div className="rounded-card border border-background-200 bg-background-50">
              <ResponsiveTable>
                <thead className="bg-background-100 text-xs uppercase tracking-wide text-foreground-700">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Category</th>
                    <th className="px-4 py-3 font-semibold">File</th>
                    <th className="px-4 py-3 font-semibold">Review</th>
                    <th className="px-4 py-3 font-semibold">Extraction</th>
                    <th className="px-4 py-3 font-semibold">Added</th>
                    <th className="px-4 py-3 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {documents.map((doc) => (
                    <tr key={doc.id} className="border-t border-background-200">
                      <td className="px-4 py-3 text-xs font-semibold text-foreground-800">{doc.category}</td>
                      <td className="px-4 py-3 text-xs text-foreground-700">{doc.filename}</td>
                      <td className="px-4 py-3 text-xs text-foreground-700">{doc.reviewState}</td>
                      <td className="px-4 py-3 text-xs text-foreground-700">
                        {extractionLabel((doc.metadata.extraction as { status?: string } | undefined)?.status)}
                      </td>
                      <td className="px-4 py-3 text-xs text-foreground-600">{formatDate(doc.createdAt)}</td>
                      <td className="px-4 py-3 text-xs">
                        <div className="flex flex-wrap gap-1.5">
                          <button type="button" onClick={() => void handleDocumentAction(doc, "preview")} disabled={Boolean(documentBusy)} className="rounded border border-background-300 px-2 py-1 font-semibold text-foreground-700 disabled:opacity-50">Preview</button>
                          <button type="button" onClick={() => void handleDocumentAction(doc, "download")} disabled={Boolean(documentBusy)} className="rounded border border-background-300 px-2 py-1 font-semibold text-foreground-700 disabled:opacity-50">Download</button>
                          {!readOnly ? <button type="button" onClick={() => void handleDocumentAction(doc, "retry")} disabled={Boolean(documentBusy)} className="rounded border border-primary-300 px-2 py-1 font-semibold text-primary-800 disabled:opacity-50">{documentBusy === `retry:${doc.id}` ? "Queueing…" : "Extract / retry"}</button> : null}
                          {!readOnly ? <button type="button" onClick={() => void handleDocumentAction(doc, "delete")} disabled={Boolean(documentBusy)} className="rounded border border-primary-300 px-2 py-1 font-semibold text-primary-800 disabled:opacity-50">{documentBusy === `delete:${doc.id}` ? "Deleting…" : "Delete"}</button> : null}
                          {!readOnly ? <button type="button" onClick={openWizard} className="rounded border border-secondary-300 px-2 py-1 font-semibold text-secondary-900">Review</button> : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </ResponsiveTable>
              {preview ? <DocumentPreviewModal url={preview.url} filename={preview.doc.filename} onClose={() => setPreview(null)}
                onDownload={() => { const d = preview.doc; setPreview(null); void handleDocumentAction(d, "download"); }} /> : null}
            </div>
          )
        ) : null}

        {tab === "signing" && signed ? <SignedApplicationCard application={application} /> : null}
        {tab === "signing" && handoff?.state ? (
          <AgentHandoffPanel applicationId={application.id} handoff={handoff} viewer={role === "student" ? "student" : "staff"}
            onChanged={() => { void reloadHandoff(); void load(); setWorkspaceKey((key) => key + 1); }} />
        ) : null}

        {tab === "history" ? (
          history.length === 0 ? (
            <PortalEmpty
              icon="ri-history-line"
              title="No status changes yet"
              message="Every status transition is recorded here with the actor and timestamp."
            />
          ) : (
            <ol className="space-y-3">
              {history.map((entry) => (
                <li key={entry.id} className="flex gap-3 rounded-card border border-background-200 bg-background-50 p-4">
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${entry.actionKey === "deposit_paid" ? "bg-emerald-100 text-emerald-800" : entry.actionKey === "induction_reminder" ? "bg-primary-100 text-primary-800" : "bg-secondary-100 text-secondary-900"}`}>
                    <i className={entry.actionKey === "deposit_paid" ? "ri-bank-card-line" : entry.actionKey === "induction_reminder" ? "ri-mail-send-line" : "ri-arrow-right-circle-line"} aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground-950" data-testid={entry.actionKey === "deposit_paid" ? "history-deposit-paid" : undefined}>
                      {/* OFFER-DEPOSIT: the deposit row keeps the status; its note is the headline. */}
                      {/* INDUCTION-REMINDER (owner 2026-12-21): the reminder keeps the status; its note (sent to whom) is the headline. */}
                      {entry.actionKey === "deposit_paid" ? entry.note || "Initial deposit paid" : entry.actionKey === "induction_reminder" ? entry.note || "Induction reminder sent" : <>{entry.previousStatus ? `${entry.previousStatus} \u2192 ` : ""}{entry.newStatus}</>}
                    </p>
                    <p className="mt-0.5 text-xs text-foreground-500">
                      {entry.actorName || "System"} ({entry.actorRole || "system"}) &middot; {formatDate(entry.createdAt)}
                    </p>
                    {entry.note && entry.actionKey !== "deposit_paid" && entry.actionKey !== "induction_reminder" ? <p className="mt-1 text-xs text-foreground-600">{entry.note}</p> : null}
                  </div>
                </li>
              ))}
            </ol>
          )
        ) : null}

        {/* STUDENT-PROFILE-EDIT: the application's visa, language, study and work answers, read-only; the agent also edits the student's own
            details here (staff on the student page, the student under My profile). */}
        {tab === "student" && application.studentId ? <div className="space-y-6" data-testid="application-student-tab">
          {role === "agent" || role === "agency_admin" ? <section><h3 className="mb-2 font-heading text-sm font-semibold text-foreground-900">Student&rsquo;s details</h3>
            <StudentProfilePanel studentId={application.studentId} mode="agent" /></section> : null}
          <section><h3 className="mb-2 font-heading text-sm font-semibold text-foreground-900">From the application</h3>
            <StudentProfilePanel studentId={application.studentId} mode={role === "student" ? "student" : isSlit ? "staff" : "agent"} part="application" /></section>
          {isSlit && paths.area === "cms" ? <p className="text-xs text-foreground-500">Edit the student&rsquo;s own details on the <Link className="font-semibold text-primary-700 underline" to={`/admin/students/${application.studentId}`}>student page</Link>.</p> : null}
        </div> : tab === "student" ? <PortalEmpty icon="ri-user-3-line" title="No student yet" message="This application is not linked to a student yet." /> : null}

        {tab === "messages" ? <ApplicationMessages applicationId={id} /> : null}

        {tab === "induction" && paths.area === "cms" ? <InductionPanel applicationId={application.id} onChanged={() => void load()} datesOpen={inductionDatesOpen} /> : null}

        {tab === "notifications" && paths.area === "cms" ? (
          <div>
            <NotificationGateBanner />
            <NotificationLogTable applicationId={id} />
          </div>
        ) : null}
      </div>

      {wizardOpen && !(role === "student" && handoff?.state) ? (
        <ApplicationWizard
          applicationId={application.id}
          agencyName={agencyName}
          onFinish={() => void handleWizardFinish()} onCards={toCards}
          onCancel={closeWizard}
        />
      ) : null}
      <Toast message={toast.message} onDismiss={toast.dismiss} />
    </div>
  );
}

