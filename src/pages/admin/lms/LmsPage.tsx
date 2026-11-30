import { Link, Navigate, useParams } from "react-router-dom";
import { LMS_MENU, type LmsArea } from "./lmsConfig";
import LmsAttendancePage from "./LmsAttendancePage";
import LmsCompletionPage from "./LmsCompletionPage";
import LmsResultsPage from "./LmsResultsPage";
import LmsUnitBatchesPage from "./LmsUnitBatchesPage";
import EnrolmentsWorkspacePage from "./EnrolmentsWorkspacePage";
import LmsAssessmentsPage from "./LmsAssessmentsPage";
import LmsCoursesPage from "./LmsCoursesPage";
import LmsUnitsPage from "./LmsUnitsPage";
import LmsCourseCalendarsPage from "./LmsCourseCalendarsPage";
import LmsTimetableHub from "./timetable/LmsTimetableHub";
import LmsTermBreaksPage from "./LmsTermBreaksPage";
import SetupCourseMasterPage from "./SetupCourseMasterPage";
import CohortsPage from "./CohortsPage";
import SetupSlotsPage from "./SetupSlotsPage";
import SetupCompliancePage from "./SetupCompliancePage";
import LmsLocationsPage from "./LmsLocationsPage";
import CreateTimetablePage from "./timetable/CreateTimetablePage";
import TimetableSettingsPage from "./timetable/TimetableSettingsPage";

/** /admin/batches/:id (old links): intakes are retired (CONTINUOUS-ENROLMENT 6 F1), so old batch links open Unit batches. */
export function OldBatchRedirect() {
  return <Navigate to="/admin/lms/unit-batches" replace />;
}

/** LMS entrypoints reuse the authoritative CRM/RTO screens. Never copy master records. */
export default function LmsPage() {
  // Retired areas stay in the URL space so old links redirect instead of 404ing.
  const { area } = useParams<{ area?: LmsArea | "dashboard" | "batches" | "batch-allocation" | "assessment-allocation" | "submissions" | "unit-delivery" | "room-grid" }>();
  const selected = LMS_MENU.find(x => x.id === area);
  if (!area || area === "dashboard") return <Navigate to="/admin/lms/courses" replace />;
  if (area === "courses") return <LmsCoursesPage />;
  if (area === "units") return <LmsUnitsPage />;
  if (area === "master-calendar") return <LmsCourseCalendarsPage key="master" kind="master" />;
  // SIMPLE-MENU (owner 2026-11-29): the Weekly calendar (the old intake week) opens the Timetable; the Master calendar opens the Course calendar.
  if (area === "weekly-calendar") return <Navigate to="/admin/lms/timetable" replace />;
  // The intake list is the same screen as Courses › Intakes; old ?intake= links open that intake in its sheet.
  // CONTINUOUS-ENROLMENT 6 F1: the old Intakes and intake Batches screens open Unit batches.
  // rule-policy: technical continuous-enrolment-6-f1 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F1): the old Intakes and Batches screens are hidden; their addresses open Unit batches; fixed, no configurable value.
  if (area === "intakes" || area === "batches" || area === "batch-allocation" || area === "unit-delivery") return <Navigate to="/admin/lms/unit-batches" replace />;
  if (area === "assessments") return <LmsAssessmentsPage />;
  if (area === "assessment-allocation") return <Navigate to="/admin/lms/courses" replace />;
  if (area === "submissions") return <Navigate to="/admin/lms/courses" replace />;
  // An intake is the class group; the old batch screens redirect to Intakes.
  if (area === "master-timetable") return <Navigate to="/admin/lms/master-calendar" replace />;
  if (area === "unit-batches") return <LmsUnitBatchesPage />;
  if (area === "enrolments") return <EnrolmentsWorkspacePage />;
  if (area === "timetable") return <LmsTimetableHub />;
  if (area === "timetable-create") return <CreateTimetablePage />;
  if (area === "timetable-settings") return <TimetableSettingsPage />;
  if (area === "term-breaks") return <LmsTermBreaksPage />;
  if (area === "cohorts") return <CohortsPage />;
  if (area === "setup-course-master") return <SetupCourseMasterPage />;
  if (area === "setup-slots") return <SetupSlotsPage />;
  if (area === "setup-compliance") return <SetupCompliancePage />;
  if (area === "locations") return <LmsLocationsPage />;
  // Course timetable templates are gone (owner, 2026-11-19): a timetable is made in Create timetable.
  if (area === "timetable-templates") return <Navigate to="/admin/lms/timetable-create" replace />;
  if (area === "room-grid") return <Navigate to="/admin/lms/timetable" replace />;
  if (area === "attendance") return <LmsAttendancePage />;
  if (area === "completion") return <LmsCompletionPage />;
  if (area === "results") return <LmsResultsPage />;
  const actions: Record<string, { label: string; to: string; note: string }[]> = {
    attendance: [{ label: "Open an intake and its students", to: "/admin/intakes", note: "Student attendance requires a dedicated dated-session register before marking can be enabled." }],
  };
  return <div className="mx-auto max-w-5xl space-y-6 pb-10">
    <div><p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Learning Management</p>
      <h1 className="mt-1 font-heading text-3xl font-bold text-foreground-950">{selected?.label ?? "Learning Management"}</h1>
      <p className="mt-2 text-sm text-foreground-600">{selected ? "Work with the existing academic records without duplicating CRM or HRMS." : "Choose an academic workflow."}</p>
    </div>
    {selected ? <div className="rounded-xl border border-background-200 bg-background-50 p-5">
      {(actions[selected.id] ?? []).map(a => <div key={a.to} className="space-y-2">
        <p className="text-sm text-foreground-600">{a.note}</p>
        <Link to={a.to} className="inline-flex items-center gap-2 rounded-md bg-primary-500 px-4 py-2 font-semibold text-background-50">{a.label}<i className="ri-arrow-right-line" aria-hidden="true" /></Link>
      </div>)}
    </div> : null}
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {(selected ? LMS_MENU.filter(x => x.id !== selected.id) : LMS_MENU).map(item =>
        <Link key={item.id} to={item.route} className="flex items-center gap-3 rounded-xl border border-background-200 bg-background-50 p-4 hover:border-primary-500 hover:bg-background-100">
          <i className={item.icon + " text-xl text-primary-600"} aria-hidden="true" />
          <span className="flex-1 font-semibold text-foreground-900">{item.label}</span><i className="ri-arrow-right-s-line text-foreground-500" aria-hidden="true" />
        </Link>)}
    </div>
  </div>;
}
