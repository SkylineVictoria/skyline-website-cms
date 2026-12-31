import { needsInitialWizard } from "@/pages/agency/lib/portalApplications";
import LoadingState from "@/components/ui/LoadingState";
import { useEffect, useState, type ReactNode } from "react";
import { useDataVersion } from "@/lib/liveData";
import MessagePersonButton from "@/pages/admin/components/MessagePersonButton";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import PersonMessageIcon from "@/pages/admin/components/PersonMessageIcon";
import SubjectSigningPanel from "./components/signing/SubjectSigningPanel";
import { Button, PageHeader } from "@/pages/admin/components/ui";
import { EnrolmentDetail, type Row as EnrolmentRow } from "@/pages/admin/lms/EnrolmentsWorkspacePage";
import InductionStatusLine from "@/components/shared/induction/InductionStatusLine";
import StudentCertificateTab from "@/pages/admin/components/StudentCertificateTab";
import { canChangeQualifications, formatQualificationDate, listQualifications, qualificationLabel, qualificationTone, type QualificationRow } from "@/lib/qualification";
import { FolderCards, FolderSection } from "@/pages/admin/students/StudentFolders";
import CourseWaitingLine from "@/pages/admin/students/CourseWaitingLine";
import AddCourseDrawer from "@/pages/admin/students/AddCourseDrawer";
import { FOLDERS, lastEmailLine, paymentsLine, placeFromParams, useOpenSections, type FolderId } from "@/pages/admin/students/studentFoldersCore";
import StudentCommunications from "@/pages/admin/students/StudentCommunications";
import { studentCommunications } from "@/pages/admin/students/studentCommsApi";
import { QualificationCourseEnd } from "@/components/finance/staff/CourseEndPanel";
import { staffFeeSummary } from "@/lib/feeSummary";
import { moduleOn } from "@/lib/modules";
import { useToast } from "@/pages/admin/components/toastContext";
import StudentStatusPick from "@/pages/admin/components/StudentStatusPick";
import EditStudentDialog from "@/pages/admin/components/EditStudentDialog";
import { StudentTimelineList } from "@/components/qualification/StudentTimeline";
import StudyTimeline from "@/pages/admin/components/cohorts-simple/StudyTimeline";
import { readLayout } from "@/pages/admin/lib/cohortsLayout";
import StudentStudyPanel from "@/pages/admin/components/StudentStudyPanel";
import AttendanceSummary from "@/pages/admin/lms/AttendanceSummary";
import StudentOffice365Panel from "@/pages/admin/components/StudentOffice365Panel";
import StudentProgressPanel from "@/pages/admin/assessments/panels/StudentProgressPanel";
import { ApplicationStatusPills } from "@/pages/admin/components/AgencyStatus";
import ApplicationsList from "@/pages/admin/components/ApplicationsList";
import ReAddToIntake from "@/pages/admin/components/ReAddToIntake";
import CorrectStudentName from "@/components/students/CorrectStudentName";
import EnrolInBatch from "@/pages/admin/components/EnrolInBatch";
import { StudentBatches } from "@/pages/admin/lms/ChangeBatch";
import DeleteForTesting from "@/pages/admin/components/DeleteForTesting";
import { ListMessage } from "@/pages/admin/components/ListControls";
import { getStudent, sendStudentInvitation, studentLoginLabel, type StudentDetail, type StudentRow } from "@/pages/admin/lib/businessData";
import StudentAvetmissPanel from "@/pages/admin/components/avetmiss/StudentAvetmissPanel";
import { supabase } from "@/pages/admin/lib/supabase";
import AxcelerateRefreshStudent from "@/components/axcelerate/AxcelerateRefreshStudent";
import StudentFeesPanel from "@/components/finance/StudentFeesPanel";
import StudentPaymentsTab from "@/components/finance/StudentPaymentsTab";
import ApprovalDrawer from "@/components/finance/staff/ApprovalDrawer";
import StudentImportedDocuments from "@/components/axcelerate/StudentImportedDocuments";
import PortalDocumentsPage from "@/pages/agency/documents/page";
import StudentFormsSection from "@/pages/admin/students/StudentFormsSection";
import StudentAxcelerateRecord from "@/components/axcelerate/StudentAxcelerateRecord";
import StudentPhoto from "@/components/axcelerate/StudentPhoto";
import StudentProfilePanel from "@/components/students/StudentProfilePanel";
import StudentChangeLog from "@/components/students/StudentChangeLog";
import CoeExceptionsCard from "@/pages/admin/students/CoeExceptionsCard";
import EnrolmentCommission from "@/pages/admin/finance/commissions/EnrolmentCommission";
import { institutionToday } from "@/lib/timeZone";

// STUDENT-FOUR-FOLDERS (owner 2026-12-23): the More menu jumps to a folder's section (Commission, Signing, aXcelerate record) as before.
const MORE_LINKS = ([
  // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
  { folder: "payments", section: "commission", label: "Commission", icon: "ri-hand-coin-line" },
  { folder: "profile", section: "signing", label: "Signing", icon: "ri-quill-pen-line" },
  { folder: "profile", section: "axcelerate", label: "aXcelerate", icon: "ri-database-2-line" },
] as { folder: FolderId; section: string; label: string; icon: string }[]).filter((l) => FOLDERS.some((f) => f.id === l.folder && f.sections.some((s) => s.id === l.section)));

/** Students > {name} (STUDENTS-ONE-LIST): the student's Qualification / Enrolment (units, calendar, status, office use), profile, applications and the rest. */
export default function StudentDetailPage() {
  const { id = "" } = useParams();
  return <StudentRecord key={id} id={id} />;
}

/** STUDENT-PANEL (owner, 2026-12-04: "make it one page application so student don't move from one screen when click on student name menu should
 *  be coming from right to left with all same sub thing"): the whole student record, on its own page or in the panel over the Students list
 *  (`onClose` set: no breadcrumb, and deleting a test student closes the panel). */
export function StudentRecord({ id, onClose }: { id: string; onClose?: () => void }) {
  const { push } = useToast();
  const navigate = useNavigate();
  const [student, setStudent] = useState<StudentDetail | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "error">("loading");
  const [error, setError] = useState("");
  const [studyKey, setStudyKey] = useState(0);
  const [inviting, setInviting] = useState(false);
  const [reload, setReload] = useState(0);
  const [more, setMore] = useState(false);
  // STUDENT-EDIT-ANY (owner 2026-12-19: "allow me to edit email or student"): Edit details on the student page (name, email, mobile, date of birth, passport, nationality, agent)
  const [editing, setEditing] = useState<StudentRow | null>(null);
  // AVETMISS-UI: the permanent student number (assigned once by the database, never editable) next to the name.
  const [studentNumber, setStudentNumber] = useState("");
  const [params, setParams] = useSearchParams();
  // STUDENT-FOUR-FOLDERS (owner 2026-12-23): the folder and the open section live in the address (?folder=&section=); the old ?tab= links
  // (emails, approvals, other screens) land on the right folder and section, and ?approval=<id> opens that approval over Payments
  // (APPROVAL-DEEP-LINK). The record opens on Profile (STUDENT-RECORD-PROFILE-FIRST).
  // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): the student record's layout; recorded in fixedRules.ts; no configurable value.
  const place = placeFromParams(params);
  const { folder, section } = place;
  const approvalId = params.get("approval");
  // an old ?tab= link is rewritten once to ?folder=&section= (same history entry), keeping ?enrolment= and ?approval=
  useEffect(() => {
    if (!place.legacy) return;
    setParams((p) => { const n = new URLSearchParams(p); n.delete("tab"); n.set("folder", place.folder); n.set("section", place.section); return n; }, { replace: true });
  }, [place.legacy, place.folder, place.section, setParams]);
  const goFolder = (f: FolderId, s?: string) => setParams((p) => { const n = new URLSearchParams(p); n.delete("tab"); n.set("folder", f);
    if (s) n.set("section", s); else n.delete("section"); return n; });
  const setSection = (s: string | null) => setParams((p) => { const n = new URLSearchParams(p); n.delete("tab"); n.set("folder", folder);
    if (s) n.set("section", s); else n.delete("section"); return n; }, { replace: true });
  const sections = useOpenSections(folder, section, setSection);
  const closeApproval = () => setParams((p) => { const n = new URLSearchParams(p); n.delete("approval"); return n; }, { replace: true });
  const [quals, setQuals] = useState<QualificationRow[] | null>(null);
  // STUDENT-PLACE screens (2026-12-16): Add to batch stays open on the new timeline while the page behind loads again (it is not inside the card that goes away)
  const [placing, setPlacing] = useState(false);
  // MC-6: Add another course (Admin / RTO Manager only)
  const [adding, setAdding] = useState(false);
  const [canAddCourse, setCanAddCourse] = useState(false);
  useEffect(() => { void canChangeQualifications().then(setCanAddCourse, () => setCanAddCourse(false)); }, []);
  const [enrolmentRows, setEnrolmentRows] = useState<EnrolmentRow[]>([]);
  const [lines, setLines] = useState<{ payments?: string; communications?: string }>({});
  const dataVersion = useDataVersion();
  useEffect(() => {
    let live = true;
    void listQualifications({ studentId: id }).then((rows) => { if (live) setQuals(rows); }, () => { if (live) setQuals([]); });
    // the list row (intake, agent, USI, expected end) the Qualification card shows
    // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value.
    void supabase.rpc("enrolments_workspace").then(({ data }) => { if (live) setEnrolmentRows(((data ?? []) as EnrolmentRow[]).filter((r) => r.studentId === id)); });
    return () => { live = false; };
  }, [id, reload, studyKey, dataVersion]);
  // the folder cards' live lines: what is due next, and when the last email went
  useEffect(() => {
    let live = true;
    if (moduleOn("finance")) void staffFeeSummary(id).then((s) => { if (live) setLines((l) => ({ ...l, payments: paymentsLine(s) })); }, () => { if (live) setLines((l) => ({ ...l, payments: paymentsLine(null) })); });
    if (moduleOn("communication")) void studentCommunications(id, 1).then((c) => { if (live) setLines((l) => ({ ...l, communications: lastEmailLine(c.lastEmailAt) })); },
      () => { if (live) setLines((l) => ({ ...l, communications: "Emails, messages and notes" })); });
    return () => { live = false; };
  }, [id, dataVersion]);
  // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value.
  const enrolmentId = params.get("enrolment") && quals?.some((q) => q.id === params.get("enrolment")) ? params.get("enrolment")!
    : quals?.find((q) => q.status === "active")?.id ?? quals?.[0]?.id ?? "";
  const enrolmentRow = enrolmentRows.find((r) => r.id === enrolmentId);
  // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
  const pickEnrolment = (eid: string) => setParams((p) => { const n = new URLSearchParams(p); n.set("enrolment", eid); n.delete("tab"); return n; }, { replace: true });
  useEffect(() => {
    let active = true;
    void supabase.from("enrollment_students").select("student_number").eq("id", id).maybeSingle()
      .then(({ data }) => { if (active) setStudentNumber(String((data as { student_number?: string | null } | null)?.student_number ?? "")); });
    return () => { active = false; };
  }, [id]);

  useEffect(() => {
    let active = true;
    if (reload === 0 && dataVersion === 0) setState("loading");
    getStudent(id).then((s) => { if (active) { setStudent(s); setState(s ? "ready" : "missing"); } })
      .catch((e) => { if (active) { setError(e instanceof Error ? e.message : "We could not load this student."); setState("error"); } });
    return () => { active = false; };
  }, [id, reload, dataVersion]);

  const invite = async () => {
    if (!student) return;
    setInviting(true);
    try {
      push(await sendStudentInvitation({ id: student.id, email: student.email, name: student.name, agencyId: student.agencyId, login: student.login }));
      setReload((n) => n + 1);
    } catch (e) {
      push(e instanceof Error ? e.message : "We could not send the invitation.", "error");
    } finally {
      setInviting(false);
    }
  };

  if (state === "loading") return <LoadingState variant="page" label="Loading student" className="p-6" />;
  if (!student) {
    return (
      <div>
        <PageHeader title="Student not found" />
        {state === "error" ? <Button variant="outline" onClick={() => { setState("loading"); setReload((value) => value + 1); }}>Retry</Button> : null}
        <p role="alert" className="text-sm text-red-700">{state === "error" ? error : "This student could not be found."}</p>
        {onClose ? <button type="button" onClick={onClose} className="mt-3 inline-block text-sm font-semibold text-primary-700 underline">Back to Students</button>
          : <Link to="/admin/students" className="mt-3 inline-block text-sm font-semibold text-primary-700 underline">Back to Students</Link>}
      </div>
    );
  }

  const counts: Record<string, number> = {};
  for (const a of student.applications) counts[a.status] = (counts[a.status] ?? 0) + 1;

  const drafts = student.applications.filter(needsInitialWizard);
  const onlyDrafts = drafts.length > 0 && drafts.length === student.applications.length;
  const qual = quals?.find((q) => q.id === enrolmentId);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const folderLines: Partial<Record<FolderId, string>> = {
    profile: [student.applications.length ? plural(student.applications.length, "application") : "No applications yet", drafts.length ? `${drafts.length} unfinished` : null].filter(Boolean).join(" · "),
    // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
    qualifications: quals === null ? "Loading…" : quals.length ? [plural(quals.length, "qualification"), qual ? qualificationLabel(qual.status) : null].filter(Boolean).join(" · ") : "Not enrolled yet",
    payments: lines.payments ?? "Loading…", communications: lines.communications ?? "Loading…",
  };
  const def = FOLDERS.find((f) => f.id === folder)!;
  const noQual = (what: string) => <p className="text-sm text-foreground-600">No Qualification yet: {what}</p>;
  const reloadAll = () => { setStudyKey((k) => k + 1); setReload((n) => n + 1); };
  // what each section shows: the same components the old tabs showed, made only when the section is open
  const body: Record<string, () => ReactNode> = {
    // Profile
    details: () => <StudentProfilePanel key={`profile-${reload}`} studentId={id} />,
    // APPLICATION-IDENTITY-LOCK (owner 2026-12-22): every change to the student's details, with who, role, when and the application.
    history: () => <StudentChangeLog studentId={id} />,
    // PROFILE-APPLICATIONS-ONE-TAB (owner 2026-12-03) and STUDENT-ONLY-ADD: an unfinished application is finished in Applications.
    applications: () => <div className="space-y-3" data-testid="student-applications">
      {drafts.length ? <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card border border-amber-200 bg-amber-50 px-4 py-2 text-sm" data-testid="student-draft-applications">
        <b className="text-foreground-800">{plural(drafts.length, "unfinished application")}:</b>
        {drafts.map((draft, i) => <Link key={draft.id} to={`/admin/applications/${draft.id}`} title="Open in Applications" className="font-semibold text-primary-700 hover:underline">{draft.reference || `Draft ${i + 1}`}</Link>)}
        <span className="text-foreground-600">finish in Applications.</span></p> : null}
      {/* // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value. */}
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-foreground-600">{plural(student.applications.length, "application")}</p><ApplicationStatusPills counts={counts} /></div>
      {student.applications.length ? <ApplicationsList rows={student.applications} showAgent />
        : <ListMessage icon="ri-file-list-3-line" title="No applications" text="This student has no applications yet." />}
    </div>,
    // STUDENT-DOCUMENTS-TAB / INDUCTION-COMPLETES: the Enrollment Form and the signed induction form first, then submitted documents, then aXcelerate's
    files: () => <div key={reload} className="space-y-6"><StudentFormsSection studentId={id} /><PortalDocumentsPage embedded studentId={id} /><StudentImportedDocuments studentId={id} /></div>,
    signing: () => <SubjectSigningPanel type="student" id={id} name={student.name} />,
    avetmiss: () => <div id="student-avetmiss"><StudentAvetmissPanel studentId={id} /></div>,
    office365: () => <StudentOffice365Panel studentId={id} personalEmail={student.email} />,
    axcelerate: () => <div className="space-y-3"><AxcelerateRefreshStudent studentId={student.id} onDone={() => setReload((value) => value + 1)} /><StudentAxcelerateRecord key={reload} studentId={id} /></div>,
    // Qualifications (for the Qualification picked at the top)
    // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
    units: () => enrolmentId ? <><StudentBatches key={`b-${enrolmentId}-${reload}`} enrolmentId={enrolmentId} studentName={student.name} onChanged={reloadAll} />
      <EnrolmentDetail key={`${enrolmentId}-${reload}`} id={enrolmentId} row={enrolmentRow} compact onChanged={async () => { setStudyKey((k) => k + 1); }} /></>
      : <div className="flex flex-wrap items-center gap-4" data-testid="student-qualifications">
        {/* // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value. */}
        <p className="min-w-0 flex-1 text-sm text-foreground-600">Not in a batch yet. Enrol the student in their course's batch: the PreReq run first when the course has one, then a Regular start.</p>
        {/* // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value. */}
        <Button icon="ri-user-add-line" onClick={() => setPlacing(true)}>Enrol in batch</Button></div>,
    assessments: () => <><div className="mb-4"><StudentStudyPanel key={studyKey} studentId={id} /></div><StudentProgressPanel studentId={id} /></>,
    attendance: () => <AttendanceSummary studentId={id} />,
    // STUDENT-PLACE / COHORTS-SIMPLE: one simple timeline for the picked Qualification (the Simple view's study timeline with Move)
    // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
    timeline: () => enrolmentId ? <div data-testid="student-timeline-card">{readLayout(true) === "simple" ? <StudyTimeline enrolmentId={enrolmentId} studentName={student.name} onMoved={() => setReload((n) => n + 1)} />
      : <StudentTimelineList staff enrolmentId={enrolmentId} />}</div> : noQual("the timeline starts with an enrolment."),
    coe: () => <CoeExceptionsCard studentId={id} />,
    // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
    extended: () => enrolmentId ? <QualificationCourseEnd enrolmentId={enrolmentId} onChanged={reloadAll} /> : noQual("the course end comes with an enrolment."),
    // rule-policy: technical cert-student-preview 2026-12-22 owner (CERT-STUDENT-PREVIEW): display only, recorded in fixedRules.ts; no configurable value.
    certificate: () => qual ? <StudentCertificateTab key={enrolmentId} enrolmentId={enrolmentId} courseId={qual.courseId} courseCode={qual.courseCode ?? ""} courseName={qual.courseName ?? ""} studentName={student.name} />
      : noQual("the certificate comes with an enrolment."),
    // Payments: STUDENT-PAYMENTS (owner 2026-12-09): the plan, its invoices and payments; then every other invoice (aXcelerate, manual)
    plan: () => <StudentPaymentsTab key={`p-${reload}`} studentId={id} />,
    other: () => <StudentFeesPanel key={reload} studentId={id} />,
    // ACM (client 2026-12-10, Q10): the Qualification's agency attribution, previous-study facts, Standard 4 / 7 records and commission
    // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
    commission: () => enrolmentId ? <EnrolmentCommission key={enrolmentId} enrolmentId={enrolmentId} /> : noQual("commission starts with an enrolment."),
    all: () => <StudentCommunications studentId={id} name={student.name} />,
  };
  return (
    <div>
      {/* STUDENT-LEAN-VIEW (owner 2026-12-11): the name once (no breadcrumb in the drawer), no agency sentence. */}
      {/* // rule-policy: technical student-lean-view 2026-12-11 owner (STUDENT-LEAN-VIEW): layout only, no configurable value. */}
      {onClose ? null : <nav aria-label="Breadcrumb" className="mb-3 flex flex-wrap gap-1.5 text-sm text-foreground-600">
        <Link to="/admin/students" className="hover:text-foreground-900">Students</Link><span aria-hidden="true">/</span>
        <span className="text-foreground-900">{student.name || "Student"}</span>
      </nav>}
      <div className="flex items-start"><StudentPhoto key={`photo-${reload}`} studentId={student.id} name={student.name} /><div className="min-w-0 flex-1"><PageHeader title={student.name || "Unnamed student"} titleSuffix={<>{studentNumber ? <span className="ml-2 inline-block rounded border border-background-300 bg-background-100 px-2 py-0.5 align-middle font-mono text-xs font-medium text-foreground-700" title="Student number (permanent)" data-testid="student-number">{studentNumber}</span> : null}<span className="ml-2 inline-block align-middle"><MessagePersonButton kind="student" refId={student.id} name={student.name} size="sm" /></span><span className="relative ml-2 inline-block align-middle">
          <button type="button" onClick={() => setMore((v) => !v)} aria-expanded={more} aria-haspopup="menu" title="More" aria-label="More" data-testid="student-more"
            className="rounded-md border border-background-300 bg-background-50 px-2 py-1 text-sm font-semibold text-foreground-700 hover:bg-background-100"><i className="ri-more-line" aria-hidden="true" /></button>
          {more ? <span className="absolute left-0 top-full z-20 mt-1 flex w-56 flex-col gap-1 rounded-lg border border-background-200 bg-background-50 p-2 text-sm font-normal shadow-lg" data-testid="student-more-menu">
            {MORE_LINKS.map((t) => <button key={t.section} type="button" onClick={() => { goFolder(t.folder, t.section); setMore(false); }} className="flex items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-background-100">
              <i className={t.icon} aria-hidden="true" />{t.label}</button>)}
            <span className="border-t border-background-200 pt-1.5"><AxcelerateRefreshStudent studentId={student.id} onDone={() => setReload((value) => value + 1)} /></span>
            <span className="px-2 text-xs text-foreground-500">Sign-in: {studentLoginLabel(student.login)}</span>
          </span> : null}</span></>}
        actions={<>
          {/* STUDENT-STATUS-PICK (owner 2026-12-09): the student's Active / Inactive drop-down. */}
          <StudentStatusPick key={`status-${reload}`} studentId={student.id} name={student.name || "This student"}
            onDone={(m) => { push(m); setReload((n) => n + 1); }} onError={(m) => push(m, "error")} />
          {/* // rule-policy: technical student-edit-any 2026-12-19 owner (STUDENT-EDIT-ANY): Edit details on every student page; no configurable value. */}
          <Button icon="ri-edit-line" data-testid="student-edit" onClick={() => setEditing({ id: student.id, name: student.name, email: student.email, phone: student.phone,
            dateOfBirth: student.dateOfBirth, passportNumber: student.passportNumber, nationality: student.nationality, createdAt: student.createdAt, lastUpdated: null,
            agencyId: student.agencyId, businessId: student.business.id, businessName: student.business.name, businessStatus: student.business.status,
            agentId: student.agent?.id ?? null, agentName: student.agent?.name ?? "", applications: student.applications.length, statusCounts: {}, login: student.login })}>Edit details</Button>
          {onlyDrafts || student.login?.status === "active" ? null : (
          <Button icon="ri-mail-send-line" disabled={inviting || !student.email} onClick={() => void invite()}>
            {inviting ? "Sending…" : student.login?.invitationId ? "Resend invite" : "Invite to sign in"}
          </Button>
        )}</>} /></div></div>

      <EditStudentDialog student={editing} onClose={() => setEditing(null)} onSaved={() => setReload((n) => n + 1)} />
      {approvalId ? <ApprovalDrawer key={approvalId} id={approvalId} onClose={closeApproval} /> : null}
      {/* // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value. */}
      {placing ? <EnrolInBatch studentId={id} open onClose={() => setPlacing(false)} onProfile={() => { setPlacing(false); goFolder("profile"); }} onDone={reloadAll} /> : null}

      <div className="-mx-1 rounded-card bg-background-100 p-1 sm:p-2">
        <FolderCards active={folder} lines={folderLines} onPick={(f) => goFolder(f)} panelId="student-folder-panel" />
        <div id="student-folder-panel" role="tabpanel" aria-labelledby={`folder-tab-${folder}`} className="mt-3 min-w-0 space-y-3 rounded-card border border-primary-300 bg-background-50 p-2 sm:p-3" data-testid={`folder-panel-${folder}`}>
          {folder === "qualifications" ? <>
            {/* STUDENTS-ONE-LIST: with several Qualifications, choose one at the top; the sections below follow it */}
            {quals && quals.length > 1 ? <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Qualifications" data-testid="student-qualification-switcher">
              <span className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Qualification</span>
              {/* // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value. */}
              {quals.map((q) => <button key={q.id} type="button" aria-pressed={q.id === enrolmentId} onClick={() => pickEnrolment(q.id)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold ${q.id === enrolmentId ? "border-primary-500 bg-primary-50 text-primary-800" : "border-background-300 text-foreground-700 hover:bg-background-100"}`}>
                {q.courseCode ?? "Course"} · {q.label}</button>)}
            </div> : null}
            {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value. */}
            {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value. */}
            {canAddCourse && quals && quals.length > 0 ? <div className="flex justify-end"><Button size="sm" variant="outline" icon="ri-add-line" onClick={() => setAdding(true)} data-testid="add-another-course">Add another course</Button></div> : null}
            {adding ? <AddCourseDrawer studentId={id} onClose={() => setAdding(false)} onDone={(eid) => { setAdding(false); push("Course added: Tentative, waiting for the course before it. No email was sent."); pickEnrolment(eid); reloadAll(); }} /> : null}
            {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value. */}
            {qual?.status === "tentative" ? <CourseWaitingLine enrolmentId={qual.id} onChanged={reloadAll} /> : null}
            {/* STUDENT-LEAN-VIEW: one card per Qualification (course, status, dates, CoE, batches with Change batch, next class); with none, Enrol in batch */}
            {/* MOVE-CLOSES-DRAWERS: a batch change in the drawer closes it with the message */}
            <StudyBox onMoved={(m) => { if (onClose) { push(m); onClose(); } }} quals={quals} studentId={id} studentName={student.name} agency={student.business.name} agent={student.agent?.name ?? null}
              // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
              onOpen={(q) => { pickEnrolment(q); goFolder("qualifications", "units"); }} onChanged={reloadAll} onProfile={() => goFolder("profile")} />
          </> : null}
          {def.sections.map((s) => <FolderSection key={`${folder}-${s.id}`} id={s.id} label={s.label} open={sections.isOpen(s.id)} onToggle={sections.toggle}>{body[s.id]}</FolderSection>)}
          {/* Re-add to intake (20261123191517), Correct name and the test-only Delete stay at the bottom of Profile */}
          {folder === "profile" ? <div className="flex flex-wrap items-center justify-end gap-2 pt-1"><CorrectStudentName studentId={id} onCorrected={() => setReload((value) => value + 1)} /><ReAddToIntake studentId={id} onDone={() => setStudyKey((k) => k + 1)} /><DeleteForTesting kind="student" id={id} label={student.name} onDeleted={() => onClose ? onClose() : navigate("/admin/students")} /></div> : null}
        </div>
      </div>
    </div>
  );
}


/** STUDENT-LEAN-VIEW: what the admin needs first: each Qualification (course, status, dates, agency), its batches with Change batch, the next
 *  class, and Open for its units; with none, Enrol in batch. */
function StudyBox({ quals, studentId, studentName, agency, agent, onOpen, onChanged, onProfile, onMoved }: { onMoved?: (message: string) => void; quals: QualificationRow[] | null; studentId: string; studentName: string;
  agency: string; agent: string | null; onOpen: (id: string) => void; onChanged: () => void; onProfile: () => void }) {
  const [next, setNext] = useState<{ date: string; start: string; end: string; unitCode: string | null; room: string | null } | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    // rule-policy: technical student-lean-view 2026-12-11 owner (STUDENT-LEAN-VIEW): the existing admin_student_schedule; display only, no configurable value.
    const today = institutionToday();
    const to = new Date(Date.now() + 120 * 864e5).toISOString().slice(0, 10);
    void supabase.rpc("admin_student_schedule", { p_student: studentId, p_from: today, p_to: to }).then(({ data }) => {
      if (live) setNext(((data ?? []) as { date: string; start: string; end: string; status: string; unitCode: string | null; room: string | null }[]).find((c) => c.status !== "cancelled") ?? null);
    });
    return () => { live = false; };
  }, [studentId, quals]);
  const shown = (quals ?? []).filter((q) => !["withdrawn", "cancelled"].includes(q.status));
  const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return <section className="rounded-card border border-background-200 bg-background-50 p-4" data-testid="student-study-box">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="font-heading text-base font-semibold text-foreground-900">Study</h2>
      <span className="text-xs text-foreground-500">{agency}{agent ? ` · ${agent}` : ""}</span>
      <InductionStatusLine studentId={studentId} />
      {quals && !quals.some((q) => ["tentative", "active", "deferred", "suspended"].includes(q.status))
        ? <span className="ml-auto"><EnrolInBatch studentId={studentId} onProfile={onProfile} onDone={onChanged} /></span> : null}
    </div>
    {quals === null ? <LoadingState variant="list" rows={1} label="Loading study" />
      : !shown.length ? <p className="mt-1 text-sm text-foreground-600">Not in a batch yet.</p>
      : shown.map((q) => <div key={q.id} className="mt-3 border-t border-background-100 pt-3 first-of-type:border-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 text-sm"><b className="text-foreground-900">{q.courseCode ?? "Course"}</b> <span className="text-foreground-700">{q.courseName ?? ""}</span>
            <span className="block text-xs text-foreground-600">{[q.intakeName, q.startDate ? `${formatQualificationDate(q.startDate)} – ${formatQualificationDate(q.endDate)}` : null, q.coeNumber ? `CoE ${q.coeNumber}` : null].filter(Boolean).join(" · ")}</span></p>
          <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${qualificationTone(q.status)}`}>{qualificationLabel(q.status)}</span>
          {q.openTasks ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">{q.openTasks} to do</span> : null}
          <button type="button" onClick={() => onOpen(q.id)} data-testid="student-qualification-open"
            className="rounded-md border border-background-300 bg-background-50 px-2.5 py-1 text-xs font-semibold text-foreground-800 hover:bg-background-100">Units &amp; classes <i className="ri-arrow-right-line" aria-hidden="true" /></button>
        </div>
        <div className="mt-2"><StudentBatches enrolmentId={q.id} studentName={studentName} onChanged={onChanged} onMoved={onMoved} /></div>
      </div>)}
    {next ? <p className="mt-1 text-xs text-foreground-700" data-testid="student-next-class"><i className="ri-calendar-event-line mr-1" aria-hidden="true" />Next class: <b>{day(next.date)} {next.start}–{next.end}</b>{next.unitCode ? ` · ${next.unitCode}` : ""}{next.room ? ` · ${next.room}` : ""}</p> : null}
  </section>;
}
