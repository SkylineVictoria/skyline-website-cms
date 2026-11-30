import { needsInitialWizard } from "@/pages/agency/lib/portalApplications";
import { useEffect, useState } from "react";
import MessagePersonButton from "@/pages/admin/components/MessagePersonButton";
import { Link, useNavigate, useParams } from "react-router-dom";
import PersonMessageIcon from "@/pages/admin/components/PersonMessageIcon";
import SubjectSigningPanel from "./components/signing/SubjectSigningPanel";
import { Button, Card, PageHeader, SectionTabs } from "@/pages/admin/components/ui";
import StudentQualifications from "@/pages/admin/components/StudentQualifications";
import { useToast } from "@/pages/admin/components/toastContext";
import StudentLoginCell from "@/pages/admin/components/StudentLoginCell";
import StudentTimelinePanel from "@/pages/admin/components/StudentTimelinePanel";
import StudentStudyPanel from "@/pages/admin/components/StudentStudyPanel";
import AttendanceSummary from "@/pages/admin/lms/AttendanceSummary";
import StudentOffice365Panel from "@/pages/admin/components/StudentOffice365Panel";
import StudentProgressPanel from "@/pages/admin/assessments/panels/StudentProgressPanel";
import { AgencyStatusBadge, ApplicationStatusPills } from "@/pages/admin/components/AgencyStatus";
import ApplicationsList from "@/pages/admin/components/ApplicationsList";
import ReAddToIntake from "@/pages/admin/components/ReAddToIntake";
import DeleteForTesting from "@/pages/admin/components/DeleteForTesting";
import { ListMessage } from "@/pages/admin/components/ListControls";
import { getStudent, sendStudentInvitation, studentLoginLabel, type StudentDetail } from "@/pages/admin/lib/businessData";
import { formatDate } from "@/pages/agency/lib/portalData";
import StudentAvetmissPanel from "@/pages/admin/components/avetmiss/StudentAvetmissPanel";
import { supabase } from "@/pages/admin/lib/supabase";
import AxcelerateRefreshStudent from "@/components/axcelerate/AxcelerateRefreshStudent";
import StudentFeesPanel from "@/components/finance/StudentFeesPanel";
import StudentImportedDocuments from "@/components/axcelerate/StudentImportedDocuments";
import StudentAxcelerateRecord from "@/components/axcelerate/StudentAxcelerateRecord";
import StudentPhoto from "@/components/axcelerate/StudentPhoto";
import StudentProfilePanel from "@/components/students/StudentProfilePanel";
import { formatPhone } from "../../../supabase/functions/_shared/validation/phone";

/** Agencies > Students > {name}: every application this student has, across statuses. */
export default function StudentDetailPage() {
  const { id = "" } = useParams();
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
  // QUALIFICATION: the student page has an Overview and a Qualification tab.
  const [tab, setTab] = useState("overview");
  useEffect(() => {
    let active = true;
    void supabase.from("enrollment_students").select("student_number").eq("id", id).maybeSingle()
      .then(({ data }) => { if (active) setStudentNumber(String((data as { student_number?: string | null } | null)?.student_number ?? "")); });
    return () => { active = false; };
  }, [id]);

  useEffect(() => {
    let active = true;
    if (reload === 0) setState("loading");
    getStudent(id).then((s) => { if (active) { setStudent(s); setState(s ? "ready" : "missing"); } })
      .catch((e) => { if (active) { setError(e instanceof Error ? e.message : "We could not load this student."); setState("error"); } });
    return () => { active = false; };
  }, [id, reload]);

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

  if (state === "loading") return <p className="p-6 text-sm text-foreground-600">Loading student&hellip;</p>;
  if (!student) {
    return (
      <div>
        <PageHeader title="Student not found" />
        {state === "error" ? <Button variant="outline" onClick={() => { setState("loading"); setReload((value) => value + 1); }}>Retry</Button> : null}
        <p role="alert" className="text-sm text-red-700">{state === "error" ? error : "This student could not be found."}</p>
        <Link to="/admin/students" className="mt-3 inline-block text-sm font-semibold text-primary-700 underline">Back to Students</Link>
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
        <Link to="/admin/businesses" className="hover:text-foreground-900">Businesses</Link><span aria-hidden="true">/</span>
        <Link to={`/admin/businesses/${student.business.id}`} className="hover:text-foreground-900">{student.business.name}</Link><span aria-hidden="true">/</span>
        <span className="text-foreground-900">Student</span>
      </nav>
      <div className="flex items-start"><StudentPhoto key={`photo-${reload}`} studentId={student.id} name={student.name} /><div className="min-w-0 flex-1"><PageHeader title={student.name || "Unnamed student"} titleSuffix={<>{studentNumber ? <span className="ml-2 inline-block rounded border border-background-300 bg-background-100 px-2 py-0.5 align-middle font-mono text-xs font-medium text-foreground-700" title="Student number (permanent)" data-testid="student-number">{studentNumber}</span> : null}<span className="ml-2 inline-block align-middle"><MessagePersonButton kind="student" refId={student.id} name={student.name} size="sm" /></span><span className="ml-2 inline-block align-middle"><AxcelerateRefreshStudent studentId={student.id} onDone={() => setReload((value) => value + 1)} /></span></>}
        description={`Student of ${student.business.name}${student.agent ? `, looked after by ${student.agent.name}` : ""}${student.selfEnrolled ? ", enrolled themselves from the website" : ""}. Sign-in: ${studentLoginLabel(student.login)}.`}
        actions={onlyDrafts || student.login?.status === "active" ? undefined : (
          <Button icon="ri-mail-send-line" disabled={inviting || !student.email} onClick={() => void invite()}>
            {inviting ? "Sending…" : student.login?.invitationId ? "Resend invite" : "Invite to sign in"}
          </Button>
        )} /></div></div>

      {/* STUDENT-ONLY-ADD (owner 2026-11-27): an unfinished application is finished in Applications, not on the student page. */}
      {drafts.length ? <div className="mb-4 space-y-2" data-testid="student-draft-applications">{drafts.map((draft) => (
        <div key={draft.id} className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-amber-200 bg-amber-50 px-4 py-3 text-sm">
          <span className="text-foreground-800"><b>{draft.reference || "Draft application"}</b> is not finished yet. Finish it in Applications.</span>
          <Link to={`/admin/applications/${draft.id}`} className="font-semibold text-primary-700 hover:underline">Open in Applications</Link>
        </div>
      ))}</div> : null}

      <SectionTabs tabs={[{ id: "overview", label: "Overview", icon: "ri-user-line" }, { id: "qualification", label: "Qualification", icon: "ri-graduation-cap-line" }, { id: "fees", label: "Fees", icon: "ri-bill-line" }, { id: "documents", label: "Documents", icon: "ri-folder-line" }, { id: "axcelerate", label: "aXcelerate record", icon: "ri-database-2-line" }]} active={tab} onChange={setTab} />
      {tab === "axcelerate" ? <StudentAxcelerateRecord key={reload} studentId={id} /> : tab === "documents" ? <StudentImportedDocuments key={reload} studentId={id} /> : tab === "fees" ? <StudentFeesPanel key={reload} studentId={id} /> : tab === "qualification" ? <StudentQualifications studentId={id} /> : <>
      <div className="mb-4"><StudentProfilePanel key={`profile-${reload}`} studentId={id} /></div>
      <div className="flex flex-wrap items-start gap-5">
        <Card className="min-w-0 flex-[999_1_560px]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-background-200 px-4 py-3">
            <h2 className="font-heading text-base font-semibold text-foreground-900">Applications <span className="font-normal text-foreground-500">{student.applications.length}</span></h2>
            <ApplicationStatusPills counts={counts} />
          </div>
          {student.applications.length ? <ApplicationsList rows={student.applications} showAgent />
            : <ListMessage icon="ri-file-list-3-line" title="No applications" text="This student has no applications yet." />}
        </Card>
        <Card className="flex-[1_1_260px] p-5">
          <h2 className="mb-3 font-heading text-[15px] font-semibold text-foreground-900">Student details</h2>
          <dl className="space-y-3 text-sm">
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
      </div>
      {/* Re-add to intake (20261123191517): after a course was deleted and created again, or to join another intake. */}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2"><ReAddToIntake studentId={id} onDone={() => setStudyKey((k) => k + 1)} /><DeleteForTesting kind="student" id={id} label={student.name} onDeleted={() => navigate("/admin/students")} /></div>
      <div className="mt-2"><StudentStudyPanel key={studyKey} studentId={id} /></div>
      <div className="mt-4 scroll-mt-20" id="student-avetmiss"><StudentAvetmissPanel studentId={id} /></div>
      <div className="mt-4"><StudentTimelinePanel studentId={id} /></div>
      <div className="mt-4"><Card className="p-5"><h2 className="mb-2 font-heading text-base font-semibold text-foreground-900">Attendance</h2><AttendanceSummary studentId={id} /></Card></div>
      <div className="mt-4"><StudentProgressPanel studentId={id} /></div>
      <div className="mt-4"><StudentOffice365Panel studentId={id} personalEmail={student.email} /></div>
      <div className="mt-4"><SubjectSigningPanel type="student" id={id} name={student.name} /></div>
      </>}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return <div><dt className="text-xs text-foreground-500">{label}</dt><dd className={value ? "text-foreground-900" : "text-foreground-500"}>{value || "Not recorded"}</dd></div>;
}
