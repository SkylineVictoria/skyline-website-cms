import { needsInitialWizard } from "@/pages/agency/lib/portalApplications";
import LoadingState from "@/components/ui/LoadingState";
import { useEffect, useState } from "react";
import { useDataVersion } from "@/lib/liveData";
import MessagePersonButton from "@/pages/admin/components/MessagePersonButton";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import PersonMessageIcon from "@/pages/admin/components/PersonMessageIcon";
import SubjectSigningPanel from "./components/signing/SubjectSigningPanel";
import { Button, Card, PageHeader, SectionTabs } from "@/pages/admin/components/ui";
import { EnrolmentDetail, type Row as EnrolmentRow } from "@/pages/admin/lms/EnrolmentsWorkspacePage";
import InductionStatusLine from "@/components/shared/induction/InductionStatusLine";
import StudentCertificateTab from "@/pages/admin/components/StudentCertificateTab";
import { formatQualificationDate, listQualifications, qualificationLabel, qualificationTone, type QualificationRow } from "@/lib/qualification";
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

// rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): the student page's tabs; fixed layout, no configurable value.
const STUDENT_TABS = [
  { id: "qualification", label: "Qualification", icon: "ri-graduation-cap-line" }, { id: "profile", label: "Profile", icon: "ri-user-line" },
  // rule-policy: technical profile-applications-one-tab 2026-12-03 owner (PROFILE-APPLICATIONS-ONE-TAB): Profile and Applications in one tab; fixed layout, no configurable value.
  { id: "fees", label: "Payments", icon: "ri-bill-line" },
  // ACM (client 2026-12-10, Q10): the Qualification's agency attribution, previous-study facts, Standard 4 / 7 records and commission
  { id: "commission", label: "Commission", icon: "ri-hand-coin-line" },
  // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value.
  { id: "documents", label: "Documents", icon: "ri-folder-line" }, { id: "progress", label: "Progress & attendance", icon: "ri-line-chart-line" },
  { id: "signing", label: "Signing", icon: "ri-quill-pen-line" }, { id: "axcelerate", label: "aXcelerate", icon: "ri-database-2-line" },
  // CERT-STUDENT-PREVIEW (owner 2026-12-22): the student's certificate: preview before issue, the official copy after
  { id: "certificate", label: "Certificate", icon: "ri-award-line" },
];

// STUDENT-LEAN-VIEW: four tabs; Commission, Signing and the aXcelerate record from the More menu.
const MAIN_TABS = ["profile", "fees", "documents", "progress", "certificate"];
const MORE_TABS = STUDENT_TABS.filter((t) => ["commission", "signing", "axcelerate"].includes(t.id));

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
  // STUDENTS-ONE-LIST: Qualification first when the student is enrolled (or a link names an enrolment), else Profile & AVETMISS.
  const [params, setParams] = useSearchParams();
  // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value.
  // STUDENT-RECORD-PROFILE-FIRST (owner, 2026-12-07: "open Profile & applications, remove the crossed tabs (Qualification, aXcelerate) and land
  // directly on Profile & applications"): the record opens on Profile & applications; a link that names ?tab=qualification / axcelerate still opens it.
  // rule-policy: technical student-record-profile-first 2026-12-07 owner (STUDENT-RECORD-PROFILE-FIRST): the student record opens on Profile & applications; the Qualification and aXcelerate tabs are not shown; fixed layout, no configurable value.
  // APPROVAL-DEEP-LINK (owner 2026-12-21): ?tab=payments is the Payments tab (its id is "fees"; approval links and emails use "payments"), and
  // ?approval=<id> opens that approval over it
  const askedTab = params.get("approval") || params.get("tab") === "payments" ? "fees" : params.get("tab");
  const [tab, setTabState] = useState<string | null>(STUDENT_TABS.some((t) => t.id === askedTab) ? askedTab : "profile");
  const approvalId = params.get("approval");
  useEffect(() => { if (approvalId) setTabState("fees"); }, [approvalId]);
  // INDUCTION-SETUP-COMPLETE: a link to ?tab=<tab> on the student already open (the setup checklist's Confirm payment plan) switches the tab
  useEffect(() => { if (askedTab && STUDENT_TABS.some((t) => t.id === askedTab)) setTabState(askedTab); }, [askedTab]);
  const closeApproval = () => setParams((p) => { const n = new URLSearchParams(p); n.delete("approval"); return n; }, { replace: true });
  const [quals, setQuals] = useState<QualificationRow[] | null>(null);
  // STUDENT-PLACE screens (2026-12-16): Add to batch stays open on the new timeline while the page behind loads again (it is not inside the card that goes away)
  const [placing, setPlacing] = useState(false);
  const [enrolmentRows, setEnrolmentRows] = useState<EnrolmentRow[]>([]);
  const dataVersion = useDataVersion();
  useEffect(() => {
    let live = true;
    // ENROL-IN-BATCH (owner, 2026-12-03: "a student with no batch lands on Qualification"): the page always opens on Qualification, where
    // a student with no batch gets Enrol in batch.
    void listQualifications({ studentId: id }).then((rows) => { if (live) { setQuals(rows); setTabState((t) => t ?? "profile"); } },
      () => { if (live) { setQuals([]); setTabState((t) => t ?? "profile"); } });
    // the list row (intake, agent, USI, expected end) the Qualification card shows
    // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value.
    void supabase.rpc("enrolments_workspace").then(({ data }) => { if (live) setEnrolmentRows(((data ?? []) as EnrolmentRow[]).filter((r) => r.studentId === id)); });
    return () => { live = false; };
  }, [id, reload, studyKey, dataVersion]);
  // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value.
  const enrolmentId = params.get("enrolment") && quals?.some((q) => q.id === params.get("enrolment")) ? params.get("enrolment")!
    : quals?.find((q) => q.status === "active")?.id ?? quals?.[0]?.id ?? "";
  const enrolmentRow = enrolmentRows.find((r) => r.id === enrolmentId);
  // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value.
  const pickEnrolment = (eid: string) => { const next = new URLSearchParams(params); next.set("enrolment", eid); next.delete("tab"); setParams(next, { replace: true }); };
  const setTab = (value: string) => setTabState(value);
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
  return (
    <div>
      {/* STUDENT-LEAN-VIEW (owner 2026-12-11: "show only what the admin needs here, it's a lot of garbage"): the name once (no breadcrumb in the
          drawer), no agency sentence, one Study box (course, batches with Change batch, next class), one line for unfinished applications,
          four tabs and a More menu (Commission, Signing, aXcelerate). */}
      {/* // rule-policy: technical student-lean-view 2026-12-11 owner (STUDENT-LEAN-VIEW): layout only, no configurable value. */}
      {onClose ? null : <nav aria-label="Breadcrumb" className="mb-3 flex flex-wrap gap-1.5 text-sm text-foreground-600">
        <Link to="/admin/students" className="hover:text-foreground-900">Students</Link><span aria-hidden="true">/</span>
        <span className="text-foreground-900">{student.name || "Student"}</span>
      </nav>}
      <div className="flex items-start"><StudentPhoto key={`photo-${reload}`} studentId={student.id} name={student.name} /><div className="min-w-0 flex-1"><PageHeader title={student.name || "Unnamed student"} titleSuffix={<>{studentNumber ? <span className="ml-2 inline-block rounded border border-background-300 bg-background-100 px-2 py-0.5 align-middle font-mono text-xs font-medium text-foreground-700" title="Student number (permanent)" data-testid="student-number">{studentNumber}</span> : null}<span className="ml-2 inline-block align-middle"><MessagePersonButton kind="student" refId={student.id} name={student.name} size="sm" /></span><span className="relative ml-2 inline-block align-middle">
          <button type="button" onClick={() => setMore((v) => !v)} aria-expanded={more} title="More" data-testid="student-more"
            className="rounded-md border border-background-300 bg-background-50 px-2 py-1 text-sm font-semibold text-foreground-700 hover:bg-background-100"><i className="ri-more-line" aria-hidden="true" /></button>
          {more ? <span className="absolute left-0 top-full z-20 mt-1 flex w-56 flex-col gap-1 rounded-lg border border-background-200 bg-white p-2 text-sm font-normal shadow-lg" data-testid="student-more-menu">
            {MORE_TABS.map((t) => <button key={t.id} type="button" onClick={() => { setTab(t.id); setMore(false); }} className="flex items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-background-100">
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

      {/* STUDENT-ONLY-ADD (owner 2026-11-27): an unfinished application is finished in Applications, not on the student page. */}
      {/* MOVE-CLOSES-DRAWERS: a batch change in the drawer closes it with the message */}
      <EditStudentDialog student={editing} onClose={() => setEditing(null)} onSaved={() => setReload((n) => n + 1)} />
      <StudyBox onMoved={(m) => { if (onClose) { push(m); onClose(); } }} quals={quals} studentId={id} studentName={student.name} agency={student.business.name} agent={student.agent?.name ?? null}
        onOpen={(q) => { pickEnrolment(q); setTab("qualification"); }} onChanged={() => { setStudyKey((k) => k + 1); setReload((n) => n + 1); }} onProfile={() => setTab("profile")} />
      {drafts.length ? <p className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card border border-amber-200 bg-amber-50 px-4 py-2 text-sm" data-testid="student-draft-applications">
        <b className="text-foreground-800">{drafts.length} unfinished application{drafts.length === 1 ? "" : "s"}:</b>
        {drafts.map((draft, i) => <Link key={draft.id} to={`/admin/applications/${draft.id}`} title="Open in Applications" className="font-semibold text-primary-700 hover:underline">{draft.reference || `Draft ${i + 1}`}</Link>)}
        <span className="text-foreground-600">finish in Applications.</span></p> : null}

      {/* // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value. */}
      {/* STUDENTS-ONE-LIST (owner, 2026-12-02): the student page holds the Qualification / Enrolment workspace; the rest moved into tabs. */}
      {quals && quals.length > 1 ? <div className="mb-3 flex flex-wrap items-center gap-2" role="tablist" aria-label="Qualifications" data-testid="student-qualification-switcher">
        <span className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Qualifications</span>
        {/* // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value. */}
        {quals.map((q) => <button key={q.id} type="button" role="tab" aria-selected={q.id === enrolmentId} onClick={() => pickEnrolment(q.id)}
          className={`rounded-full border px-3 py-1 text-xs font-semibold ${q.id === enrolmentId ? "border-primary-500 bg-primary-50 text-primary-800" : "border-background-300 text-foreground-700 hover:bg-background-100"}`}>
          {q.courseCode ?? "Course"} · {q.label}</button>)}
      </div> : null}
      {/* // rule-policy: technical student-record-profile-first 2026-12-07 owner (STUDENT-RECORD-PROFILE-FIRST): the student record opens on Profile & applications; the Qualification and aXcelerate tabs are not shown; fixed layout, no configurable value. */}
      {approvalId ? <ApprovalDrawer key={approvalId} id={approvalId} onClose={closeApproval} /> : null}
      {placing ? <EnrolInBatch studentId={id} open onClose={() => setPlacing(false)} onProfile={() => { setPlacing(false); setTab("profile"); }} onDone={() => { setStudyKey((k) => k + 1); setReload((n) => n + 1); }} /> : null}
      <SectionTabs tabs={STUDENT_TABS.filter((t) => MAIN_TABS.includes(t.id) || t.id === tab)} active={tab ?? ""} onChange={setTab} />
      {/* // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value. */}
      {tab === "qualification" ? (enrolmentId ? <><StudentBatches key={`b-${enrolmentId}-${reload}`} enrolmentId={enrolmentId} studentName={student.name} onChanged={() => { setStudyKey((k) => k + 1); setReload((n) => n + 1); }} /><EnrolmentDetail key={`${enrolmentId}-${reload}`} id={enrolmentId} row={enrolmentRow} compact onChanged={async () => { setStudyKey((k) => k + 1); }} /></>
        : <Card className="p-5" data-testid="student-qualifications">
          {quals === null ? <LoadingState variant="panel" rows={2} label="Loading qualifications" /> : <>
          {/* // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value. */}
          <div className="flex flex-wrap items-center gap-4">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary-50 text-xl text-primary-700"><i className="ri-team-line" aria-hidden="true" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-foreground-900">Not in a batch yet</p>
              {/* // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value. */}
              <p className="mt-0.5 text-sm text-foreground-600">Enrol the student in their course's batch: the PreReq run first when the course has one, then a Regular start.</p>
            </div>
            {/* // rule-policy: technical enrol-in-batch 2026-12-03 owner (ENROL-IN-BATCH): enrol in a Regular / PreReq batch from the student page; wording and layout only, no configurable value. */}
            <Button icon="ri-user-add-line" onClick={() => setPlacing(true)}>Enrol in batch</Button>
          </div></>}
        </Card>)
      : tab === "axcelerate" ? <StudentAxcelerateRecord key={reload} studentId={id} /> : tab === "documents" ? <div key={reload} className="space-y-6">
        {/* STUDENT-DOCUMENTS-TAB (owner, 2026-12-07): the documents the student submitted with their applications, then those from aXcelerate */}
        {/* INDUCTION-COMPLETES (owner 2026-12-16): the submitted Enrollment Form and the signed induction form first */}
        <StudentFormsSection studentId={id} />
        <PortalDocumentsPage embedded studentId={id} /><StudentImportedDocuments studentId={id} /></div> : tab === "fees" ? /* STUDENT-PAYMENTS (owner 2026-12-09): the plan, its invoices and payments; then every other invoice (aXcelerate, manual). */ <div className="space-y-6"><StudentPaymentsTab key={`p-${reload}`} studentId={id} /><StudentFeesPanel key={reload} studentId={id} /></div>
      : tab === "progress" ? <>
        <div className="mb-4"><StudentStudyPanel key={studyKey} studentId={id} /></div>
        <StudentProgressPanel studentId={id} />
        {/* // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value. */}
        <div className="mt-4"><Card className="p-5"><h2 className="mb-2 font-heading text-base font-semibold text-foreground-900">Attendance</h2><AttendanceSummary studentId={id} /></Card></div>
        <div className="mt-4"><CoeExceptionsCard studentId={id} /></div>
        {/* // rule-policy: technical student-place-screens 2026-12-16 owner (STUDENT-PLACE): STUDENT-PLACE screens (owner 2026-12-16): one simple timeline (student_timeline) for the picked Qualification. */}
        {enrolmentId ? <div className="mt-4"><Card className="p-5" data-testid="student-timeline-card"><h2 className="mb-2 font-heading text-base font-semibold text-foreground-900">{readLayout(true) === "simple" ? "Study timeline" : "Timeline"}</h2>
          {/* COHORTS-SIMPLE (owner 2026-12-17): the Simple view's study timeline (PreReq then Regular, with Move); the other views keep this timeline. */}
          {readLayout(true) === "simple" ? <StudyTimeline enrolmentId={enrolmentId} studentName={student.name} onMoved={() => setReload((n) => n + 1)} /> : <StudentTimelineList staff enrolmentId={enrolmentId} />}</Card></div> : null}</>
      : tab === "commission" ? (enrolmentId ? <EnrolmentCommission key={enrolmentId} enrolmentId={enrolmentId} /> : <Card className="p-5"><p className="text-sm text-foreground-600">No Qualification yet: commission starts with an enrolment.</p></Card>)
      // rule-policy: technical cert-student-preview 2026-12-22 owner (CERT-STUDENT-PREVIEW): display only, recorded in fixedRules.ts; no configurable value.
      : tab === "certificate" ? (enrolmentId && quals?.find((q) => q.id === enrolmentId) ? (() => { const q = quals.find((x) => x.id === enrolmentId)!; return <StudentCertificateTab key={enrolmentId} enrolmentId={enrolmentId} courseId={q.courseId} courseCode={q.courseCode ?? ""} courseName={q.courseName ?? ""} studentName={student.name} />; })() : <Card className="p-5"><p className="text-sm text-foreground-600">No Qualification yet: the certificate comes with an enrolment.</p></Card>)
      : tab === "signing" ? <SubjectSigningPanel type="student" id={id} name={student.name} />
      : tab === null ? <LoadingState variant="panel" rows={5} label="Loading student" />
      : <>
      <div className="mb-4"><StudentProfilePanel key={`profile-${reload}`} studentId={id} /></div>
      {/* APPLICATION-IDENTITY-LOCK (owner 2026-12-22): every change to the student's details, with who, role, when and the application. */}
      <StudentChangeLog studentId={id} />
      {/* PROFILE-APPLICATIONS-ONE-TAB (owner 2026-12-03): the student's applications under their details. An unfinished application
          is finished in Applications, not on the student page (STUDENT-ONLY-ADD). */}
      <div className="mt-4 scroll-mt-20" id="student-applications" data-testid="student-applications"><Card className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-background-200 px-4 py-3">
            <h2 className="font-heading text-base font-semibold text-foreground-900">Applications <span className="font-normal text-foreground-500">{student.applications.length}</span></h2>
            <ApplicationStatusPills counts={counts} />
          </div>
          {student.applications.length ? <ApplicationsList rows={student.applications} showAgent />
            : <ListMessage icon="ri-file-list-3-line" title="No applications" text="This student has no applications yet." />}
        </Card></div>
      {/* Re-add to intake (20261123191517): after a course was deleted and created again, or to join another intake. */}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2"><CorrectStudentName studentId={id} onCorrected={() => setReload((value) => value + 1)} /><ReAddToIntake studentId={id} onDone={() => setStudyKey((k) => k + 1)} /><DeleteForTesting kind="student" id={id} label={student.name} onDeleted={() => onClose ? onClose() : navigate("/admin/students")} /></div>
      <div className="mt-4 scroll-mt-20" id="student-avetmiss"><StudentAvetmissPanel studentId={id} /></div>
      <div className="mt-4"><StudentOffice365Panel studentId={id} personalEmail={student.email} /></div>
      </>}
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
    const today = new Date().toISOString().slice(0, 10);
    const to = new Date(Date.now() + 120 * 864e5).toISOString().slice(0, 10);
    void supabase.rpc("admin_student_schedule", { p_student: studentId, p_from: today, p_to: to }).then(({ data }) => {
      if (live) setNext(((data ?? []) as { date: string; start: string; end: string; status: string; unitCode: string | null; room: string | null }[]).find((c) => c.status !== "cancelled") ?? null);
    });
    return () => { live = false; };
  }, [studentId, quals]);
  const shown = (quals ?? []).filter((q) => !["withdrawn", "cancelled"].includes(q.status));
  const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return <section className="mb-4 rounded-card border border-background-200 bg-white p-4" data-testid="student-study-box">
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
