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
import { formatQualificationDate, listQualifications, qualificationLabel, qualificationTone, type QualificationRow } from "@/lib/qualification";
import { useToast } from "@/pages/admin/components/toastContext";
import StudentStatusPick from "@/pages/admin/components/StudentStatusPick";
import StudentLoginCell from "@/pages/admin/components/StudentLoginCell";
import StudentTimelinePanel from "@/pages/admin/components/StudentTimelinePanel";
import StudentStudyPanel from "@/pages/admin/components/StudentStudyPanel";
import AttendanceSummary from "@/pages/admin/lms/AttendanceSummary";
import StudentOffice365Panel from "@/pages/admin/components/StudentOffice365Panel";
import StudentProgressPanel from "@/pages/admin/assessments/panels/StudentProgressPanel";
import { AgencyStatusBadge, ApplicationStatusPills } from "@/pages/admin/components/AgencyStatus";
import ApplicationsList from "@/pages/admin/components/ApplicationsList";
import ReAddToIntake from "@/pages/admin/components/ReAddToIntake";
import CorrectStudentName from "@/components/students/CorrectStudentName";
import EnrolInBatch from "@/pages/admin/components/EnrolInBatch";
import { StudentBatches } from "@/pages/admin/lms/ChangeBatch";
import DeleteForTesting from "@/pages/admin/components/DeleteForTesting";
import { ListMessage } from "@/pages/admin/components/ListControls";
import { getStudent, sendStudentInvitation, studentLoginLabel, type StudentDetail } from "@/pages/admin/lib/businessData";
import { formatDate } from "@/pages/agency/lib/portalData";
import StudentAvetmissPanel from "@/pages/admin/components/avetmiss/StudentAvetmissPanel";
import { supabase } from "@/pages/admin/lib/supabase";
import AxcelerateRefreshStudent from "@/components/axcelerate/AxcelerateRefreshStudent";
import StudentFeesPanel from "@/components/finance/StudentFeesPanel";
import StudentPaymentsTab from "@/components/finance/StudentPaymentsTab";
import StudentImportedDocuments from "@/components/axcelerate/StudentImportedDocuments";
import PortalDocumentsPage from "@/pages/agency/documents/page";
import StudentAxcelerateRecord from "@/components/axcelerate/StudentAxcelerateRecord";
import StudentPhoto from "@/components/axcelerate/StudentPhoto";
import StudentProfilePanel from "@/components/students/StudentProfilePanel";
import CoeExceptionsCard from "@/pages/admin/students/CoeExceptionsCard";
import EnrolmentCommission from "@/pages/admin/finance/commissions/EnrolmentCommission";
import { formatPhone } from "../../../supabase/functions/_shared/validation/phone";

// rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): the student page's tabs; fixed layout, no configurable value.
const STUDENT_TABS = [
  { id: "qualification", label: "Qualification", icon: "ri-graduation-cap-line" }, { id: "profile", label: "Profile & applications", icon: "ri-user-line" },
  // rule-policy: technical profile-applications-one-tab 2026-12-03 owner (PROFILE-APPLICATIONS-ONE-TAB): Profile and Applications in one tab; fixed layout, no configurable value.
  { id: "fees", label: "Payments", icon: "ri-bill-line" },
  // ACM (client 2026-12-10, Q10): the Qualification's agency attribution, previous-study facts, Standard 4 / 7 records and commission
  { id: "commission", label: "Commission", icon: "ri-hand-coin-line" },
  // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value.
  { id: "documents", label: "Documents", icon: "ri-folder-line" }, { id: "progress", label: "Progress & attendance", icon: "ri-line-chart-line" },
  { id: "signing", label: "Signing", icon: "ri-quill-pen-line" }, { id: "axcelerate", label: "aXcelerate", icon: "ri-database-2-line" },
];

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
  // AVETMISS-UI: the permanent student number (assigned once by the database, never editable) next to the name.
  const [studentNumber, setStudentNumber] = useState("");
  // STUDENTS-ONE-LIST: Qualification first when the student is enrolled (or a link names an enrolment), else Profile & AVETMISS.
  const [params, setParams] = useSearchParams();
  // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value.
  // STUDENT-RECORD-PROFILE-FIRST (owner, 2026-12-07: "open Profile & applications, remove the crossed tabs (Qualification, aXcelerate) and land
  // directly on Profile & applications"): the record opens on Profile & applications; a link that names ?tab=qualification / axcelerate still opens it.
  // rule-policy: technical student-record-profile-first 2026-12-07 owner (STUDENT-RECORD-PROFILE-FIRST): the student record opens on Profile & applications; the Qualification and aXcelerate tabs are not shown; fixed layout, no configurable value.
  const [tab, setTabState] = useState<string | null>(STUDENT_TABS.some((t) => t.id === params.get("tab")) ? params.get("tab") : "profile");
  const [quals, setQuals] = useState<QualificationRow[] | null>(null);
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
      <nav aria-label="Breadcrumb" className="mb-3 flex flex-wrap gap-1.5 text-sm text-foreground-600">
        {onClose ? null : <><Link to="/admin/students" className="hover:text-foreground-900">Students</Link><span aria-hidden="true">/</span></>}
        <span className="text-foreground-900">{student.name || "Student"}</span>
        <span className="text-foreground-400">· <Link to={`/admin/businesses/${student.business.id}`} className="hover:text-foreground-900">{student.business.name}</Link></span>
      </nav>
      <div className="flex items-start"><StudentPhoto key={`photo-${reload}`} studentId={student.id} name={student.name} /><div className="min-w-0 flex-1"><PageHeader title={student.name || "Unnamed student"} titleSuffix={<>{studentNumber ? <span className="ml-2 inline-block rounded border border-background-300 bg-background-100 px-2 py-0.5 align-middle font-mono text-xs font-medium text-foreground-700" title="Student number (permanent)" data-testid="student-number">{studentNumber}</span> : null}<span className="ml-2 inline-block align-middle"><MessagePersonButton kind="student" refId={student.id} name={student.name} size="sm" /></span><span className="ml-2 inline-block align-middle"><AxcelerateRefreshStudent studentId={student.id} onDone={() => setReload((value) => value + 1)} /></span></>}
        description={`Student of ${student.business.name}${student.agent ? `, looked after by ${student.agent.name}` : ""}${student.selfEnrolled ? ", enrolled themselves from the website" : ""}. Sign-in: ${studentLoginLabel(student.login)}.`}
        actions={<>
          {/* STUDENT-STATUS-PICK (owner 2026-12-09): the student's Active / Inactive drop-down. */}
          <StudentStatusPick key={`status-${reload}`} studentId={student.id} name={student.name || "This student"}
            onDone={(m) => { push(m); setReload((n) => n + 1); }} onError={(m) => push(m, "error")} />
          {onlyDrafts || student.login?.status === "active" ? null : (
          <Button icon="ri-mail-send-line" disabled={inviting || !student.email} onClick={() => void invite()}>
            {inviting ? "Sending…" : student.login?.invitationId ? "Resend invite" : "Invite to sign in"}
          </Button>
        )}</>} /></div></div>

      {/* STUDENT-ONLY-ADD (owner 2026-11-27): an unfinished application is finished in Applications, not on the student page. */}
      {drafts.length ? <div className="mb-4 space-y-2" data-testid="student-draft-applications">{drafts.map((draft) => (
        <div key={draft.id} className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-amber-200 bg-amber-50 px-4 py-3 text-sm">
          <span className="text-foreground-800"><b>{draft.reference || "Draft application"}</b> is not finished yet. Finish it in Applications.</span>
          <Link to={`/admin/applications/${draft.id}`} className="font-semibold text-primary-700 hover:underline">Open in Applications</Link>
        </div>
      ))}</div> : null}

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
      <SectionTabs tabs={STUDENT_TABS.filter((t) => !["qualification", "axcelerate"].includes(t.id) || t.id === tab)} active={tab ?? ""} onChange={setTab} />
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
            <EnrolInBatch studentId={id} onProfile={() => setTab("profile")} onDone={() => { setStudyKey((k) => k + 1); setReload((n) => n + 1); }} />
          </div></>}
        </Card>)
      : tab === "axcelerate" ? <StudentAxcelerateRecord key={reload} studentId={id} /> : tab === "documents" ? <div key={reload} className="space-y-6">
        {/* STUDENT-DOCUMENTS-TAB (owner, 2026-12-07): the documents the student submitted with their applications, then those from aXcelerate */}
        <PortalDocumentsPage embedded studentId={id} /><StudentImportedDocuments studentId={id} /></div> : tab === "fees" ? /* STUDENT-PAYMENTS (owner 2026-12-09): the plan, its invoices and payments; then every other invoice (aXcelerate, manual). */ <div className="space-y-6"><StudentPaymentsTab key={`p-${reload}`} studentId={id} /><StudentFeesPanel key={reload} studentId={id} /></div>
      : tab === "progress" ? <>
        <StudentProgressPanel studentId={id} />
        {/* // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value. */}
        <div className="mt-4"><Card className="p-5"><h2 className="mb-2 font-heading text-base font-semibold text-foreground-900">Attendance</h2><AttendanceSummary studentId={id} /></Card></div>
        <div className="mt-4"><CoeExceptionsCard studentId={id} /></div>
        <div className="mt-4"><StudentTimelinePanel studentId={id} /></div></>
      : tab === "commission" ? (enrolmentId ? <EnrolmentCommission key={enrolmentId} enrolmentId={enrolmentId} /> : <Card className="p-5"><p className="text-sm text-foreground-600">No Qualification yet: commission starts with an enrolment.</p></Card>)
      : tab === "signing" ? <SubjectSigningPanel type="student" id={id} name={student.name} />
      : tab === null ? <LoadingState variant="panel" rows={5} label="Loading student" />
      : <>
      <div className="mb-4"><StudentProfilePanel key={`profile-${reload}`} studentId={id} /></div>
      <Card className="p-5">
          <h2 className="mb-3 font-heading text-[15px] font-semibold text-foreground-900">Student details</h2>
          <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <Row label="Email" value={student.email} />
            {!onlyDrafts ? <>
            <Row label="Phone" value={formatPhone(student.phone)} />
            <Row label="Date of birth" value={student.dateOfBirth ? formatDate(student.dateOfBirth) : ""} />
            <Row label="Passport number" value={student.passportNumber} />
            <Row label="Nationality" value={student.nationality} />
            {student.courseOfInterest ? <Row label="Course of interest" value={student.courseOfInterest} /> : null}
            <div><dt className="text-xs text-foreground-500">Portal access</dt><dd><StudentLoginCell login={student.login} email={student.email} busy={inviting} onInvite={() => void invite()} /></dd></div>
            </> : null}
            <div><dt className="text-xs text-foreground-500">Business</dt><dd className="flex flex-wrap items-center gap-2"><Link to={`/admin/businesses/${student.business.id}`} className="text-foreground-900 hover:text-primary-700">{student.business.name}</Link><AgencyStatusBadge status={student.business.status} /></dd></div>
            <div><dt className="text-xs text-foreground-500">Agent</dt><dd>{student.agent ? <Link to={`/admin/agents/${student.agent.id}`} className="text-foreground-900 hover:text-primary-700">{student.agent.name}</Link> : <span className="text-foreground-500">Not assigned</span>}</dd></div>
            <Row label="First recorded" value={formatDate(student.createdAt)} />
          </dl>
      </Card>
      {/* QUALIFICATION-CARD (owner, 2026-12-07: "make the qualification a card view, like the applications"): the student's Qualifications on
          Profile & applications; Open shows its units, calendar and office use; with none, Enrol in batch. */}
      {/* // rule-policy: technical qualification-card 2026-12-07 owner (QUALIFICATION-CARD): the student's Qualifications as a card on Profile & applications, like the Applications card; layout only, no configurable value. */}
      <div className="mt-4" data-testid="student-qualification-card"><Card className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-background-200 px-4 py-3">
          <h2 className="font-heading text-base font-semibold text-foreground-900">Qualifications <span className="font-normal text-foreground-500">{quals?.length ?? 0}</span></h2>
          {/* INDUCTION-SESSIONS (owner 2026-12-09): the induction status line */}
          <InductionStatusLine studentId={id} />
          {/* // rule-policy: technical qualification-card 2026-12-07 owner (QUALIFICATION-CARD): the student's Qualifications as a card on Profile & applications, like the Applications card; layout only, no configurable value. */}
          {quals && !quals.some((q) => ["tentative", "active", "deferred", "suspended"].includes(q.status))
            ? /* // rule-policy: technical qualification-card 2026-12-07 owner (QUALIFICATION-CARD): the student's Qualifications as a card on Profile & applications, like the Applications card; layout only, no configurable value. */ <EnrolInBatch studentId={id} onProfile={() => setTab("profile")} onDone={() => { setStudyKey((k) => k + 1); setReload((n) => n + 1); }} /> : null}
        </div>
        {quals === null ? <div className="p-4"><LoadingState variant="list" rows={2} label="Loading qualifications" /></div>
          : /* // rule-policy: technical qualification-card 2026-12-07 owner (QUALIFICATION-CARD): the student's Qualifications as a card on Profile & applications, like the Applications card; layout only, no configurable value. */ !quals.length ? <ListMessage icon="ri-graduation-cap-line" title="No qualification yet" text="Enrol the student in their course's batch to start their Qualification." />
          : <ul className="divide-y divide-background-200">{quals.map((q) => <li key={q.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm"><b className="text-foreground-900">{q.courseCode ?? "Course"}</b> <span className="text-foreground-700">{q.courseName ?? ""}</span></p>
              <p className="mt-0.5 text-xs text-foreground-600">{[q.intakeName, q.startDate ? `${formatQualificationDate(q.startDate)} – ${formatQualificationDate(q.endDate)}` : null,
                q.coeNumber ? `CoE ${q.coeNumber}` : null, q.voeNumber ? `VoE ${q.voeNumber}` : null, q.applicationReference].filter(Boolean).join(" · ")}</p>
            </div>
            {/* // rule-policy: technical qualification-card 2026-12-07 owner (QUALIFICATION-CARD): the student's Qualifications as a card on Profile & applications, like the Applications card; layout only, no configurable value. */}
            <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${qualificationTone(q.status)}`}>{qualificationLabel(q.status)}</span>
            {q.openTasks ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">{q.openTasks} to do</span> : null}
            {/* // rule-policy: technical qualification-card 2026-12-07 owner (QUALIFICATION-CARD): the student's Qualifications as a card on Profile & applications, like the Applications card; layout only, no configurable value. */}
            <button type="button" onClick={() => { pickEnrolment(q.id); setTab("qualification"); }} data-testid="student-qualification-open"
              className="rounded-md border border-background-300 bg-background-50 px-2.5 py-1 text-xs font-semibold text-foreground-800 hover:bg-background-100">Open <i className="ri-arrow-right-line" aria-hidden="true" /></button>
          </li>)}</ul>}
      </Card></div>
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
      <div className="mt-2"><StudentStudyPanel key={studyKey} studentId={id} /></div>
      <div className="mt-4 scroll-mt-20" id="student-avetmiss"><StudentAvetmissPanel studentId={id} /></div>
      <div className="mt-4"><StudentOffice365Panel studentId={id} personalEmail={student.email} /></div>
      </>}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return <div><dt className="text-xs text-foreground-500">{label}</dt><dd className={value ? "text-foreground-900" : "text-foreground-500"}>{value || "Not recorded"}</dd></div>;
}
