// PORTAL-MENU-SPLIT (owner, 2026-12-04: "Attendance should be My attendance"): the student's units finished, attendance and assessment
// results, what was the Progress & attendance tab of My record.
import { useEffect, useState } from "react";
import { useDataVersion } from "@/lib/liveData";
import ProgressList, { type Progress } from "@/components/assessment/ProgressList";
import StudyProgress, { type ProgressCourse } from "@/pages/admin/components/StudyProgress";
import { asmStudent } from "@/lib/assessment/api";
import MyAttendance from "@/pages/agency/learning/MyAttendance";
import { PageHeading, PortalError, PortalLoading } from "@/pages/agency/components/PortalUI";
import { supabase } from "@/pages/admin/lib/supabase";
import Drawer from "@/components/ui/Drawer";
import StudentAssessmentPage from "@/pages/agency/assessments/detail/page";

/** Student portal › My attendance: attendance first, then units finished and assessment results (the student's own). */
export default function MyAttendancePage() {
  const [courses, setCourses] = useState<ProgressCourse[] | null>(null);
  const [results, setResults] = useState<Progress | null>(null);
  const [resultsFailed, setResultsFailed] = useState(false);
  // STAY-ON-SCREEN (owner, 2026-12-04): an assessment result opens in a drawer over this page
  const [openId, setOpenId] = useState<string | null>(null);
  const dataVersion = useDataVersion();
  useEffect(() => { void supabase.rpc("student_my_progress").then(({ data }) => setCourses((data ?? []) as ProgressCourse[])); }, [dataVersion]);
  useEffect(() => { void asmStudent<Progress>("progress").then(setResults).catch(() => setResultsFailed(true)); }, [dataVersion]);
  // rule-policy: technical portal-menu-split 2026-12-04 owner (PORTAL-MENU-SPLIT): portal menu and page names; no configurable value.
  return <div data-testid="my-attendance">
    {/* // rule-policy: technical portal-menu-split 2026-12-04 owner (PORTAL-MENU-SPLIT): portal menu and page names; no configurable value. */}
    <PageHeading eyebrow="Study" title="My attendance" description="Your attendance, the units you have finished and your assessment results." />
    <div className="mt-5 space-y-6">
      {/* // rule-policy: technical portal-menu-split 2026-12-04 owner (PORTAL-MENU-SPLIT): portal menu and page names; no configurable value. */}
      <section><h2 className="mb-2 font-heading text-base font-semibold text-foreground-900">Attendance</h2><MyAttendance /></section>
      <section><h2 className="mb-2 font-heading text-base font-semibold text-foreground-900">Units</h2>
        {courses === null ? <PortalLoading label="Loading your progress…" /> : courses.length ? <StudyProgress courses={courses} /> : <p className="text-sm text-foreground-600">No units yet.</p>}</section>
      <section><h2 className="mb-2 font-heading text-base font-semibold text-foreground-900">Assessment results</h2>
        {results ? <ProgressList progress={results} onOpenAssignment={setOpenId} /> : resultsFailed ? <PortalError /> : <PortalLoading label="Loading your results…" />}</section>
    </div>
    {openId ? <Drawer title="Assessment" onClose={() => setOpenId(null)} testId="asm-drawer"><StudentAssessmentPage key={openId} id={openId} onClose={() => setOpenId(null)} onSwitch={setOpenId} /></Drawer> : null}
  </div>;
}
