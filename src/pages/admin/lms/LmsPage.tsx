import { useEffect, useState } from "react";
import TrainerWorkspace from "./TrainerWorkspace";
import LmsDashboardPage from "./LmsDashboardPage";
import { Link, NavLink, Navigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import EnrolmentRedirect from "@/pages/admin/students/EnrolmentRedirect";
import { PageHeader } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { LMS_MENU, LMS_WORKSPACES, type LmsArea } from "./lmsConfig";
import LmsAttendancePage from "./LmsAttendancePage";
import LmsCompletionPage from "./LmsCompletionPage";
import LmsResultsPage from "./LmsResultsPage";
import AvetmissUnitsReportPage from "./AvetmissUnitsReportPage";
import AvetmissReportsPage from "./AvetmissReportsPage";
import AnnualReportingPage from "./AnnualReportingPage";
import ComplianceRegistersPage from "./ComplianceRegistersPage";
import HoursDeliveredPage from "./HoursDeliveredPage";
import { TrainerHoursReport } from "@/pages/admin/TrainerHoursPage";
import RescheduleClassesPage from "./RescheduleClassesPage";
import ScheduleApprovalsPage from "./ScheduleApprovalsPage";
import ResourceCalendarPage from "./ResourceCalendarPage";
import LmsUnitBatchesPage from "./LmsUnitBatchesPage";
import LmsAssessmentsPage from "./LmsAssessmentsPage";
import LmsCoursesPage from "./LmsCoursesPage";
import LmsUnitsPage from "./LmsUnitsPage";
import LmsCourseCalendarsPage from "./LmsCourseCalendarsPage";
import LmsTimetableHub from "./timetable/LmsTimetableHub";
import SetupCourseMasterPage from "./SetupCourseMasterPage";
import CohortsPage from "./CohortsPage";
import SetupCompliancePage from "./SetupCompliancePage";
import CreateTimetablePage from "./timetable/CreateTimetablePage";
import ResourcesRoomsPage from "./resources/ResourcesRoomsPage";
import ResourcesAvailabilityPage from "./resources/ResourcesAvailabilityPage";
import ResourcesTrainersPage from "./resources/ResourcesTrainersPage";
import ResourcesBatchesPage from "./resources/ResourcesBatchesPage";
import ResourcesHolidaysPage from "./resources/ResourcesHolidaysPage";

/** /admin/batches/:id (old links): intakes are retired (CONTINUOUS-ENROLMENT 6 F1), so old batch links open Unit batches. */
export function OldBatchRedirect() {
  return <Navigate to="/admin/lms/unit-batches" replace />;
}

type Area = LmsArea | "setup" | "dashboard" | "trainer-workspace" | "batches" | "batch-allocation" | "assessment-allocation" | "submissions" | "unit-delivery" | "room-grid";

export default function LmsPage() {
  const { area } = useParams<{ area?: Area }>();
  const pathname = useLocation().pathname.replace(/\/+$/, "");
  const workspace = LMS_WORKSPACES.find((item) => item.route === pathname)
    ?? LMS_WORKSPACES.find((item) => item.links?.some((link) => link.route === pathname));
  return <>
    {workspace?.links?.length ? <WorkspaceNavigation key={workspace.id} workspace={workspace} pathname={pathname} /> : null}
    <LmsAreaPage area={area} />
  </>;
}

function WorkspaceNavigation({ workspace, pathname }: { workspace: (typeof LMS_WORKSPACES)[number]; pathname: string }) {
  const [allowedRoutes, setAllowedRoutes] = useState<string[]>([]);
  const links = workspace.links ?? [];
  useEffect(() => {
    const routes = workspace.links?.filter((link) => link.configured).map((link) => link.route);
    if (!routes?.length) return;
    const controller = new AbortController();
    // rule-policy: security menu-read Only expose shared admin links returned by the existing permission-filtered menu.
    void supabase.from("admin_menu_items").select("route").eq("is_enabled", true).in("route", routes)
      .abortSignal(controller.signal).then(({ data }) => {
        if (!controller.signal.aborted) setAllowedRoutes(data?.map((item) => item.route) ?? []);
      });
    return () => controller.abort();
  }, [workspace]);

  if (workspace.id === "setup") {
    if (pathname !== workspace.route) {
      return <Link to={workspace.route} className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-primary-700 dark:text-primary-300">
        <i className="ri-arrow-left-line" aria-hidden="true" /> LMS Setup
      </Link>;
    }
    return <>
      <PageHeader title="LMS Setup" />
      <nav aria-label="LMS setup tools" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {links.map(({ route, label }) => (
          <Link key={route} to={route} className="flex items-center justify-between gap-3 rounded-xl border border-background-300 bg-background-50 p-4 text-sm font-semibold text-foreground-900 hover:border-primary-500">
            {label}<i className="ri-arrow-right-s-line shrink-0" aria-hidden="true" />
          </Link>
        ))}
      </nav>
    </>;
  }
  // Courses & Units has no tab bar (owner, 2026-11-30): units and fees are shown inside each course (its Units and Fees tabs).
  if (workspace.id === "courses") return null;
  // Calendars has no tab bar (MENU-REARRANGE): its page has its own CoE / VoE / PreReq switch.
  if (workspace.id === "calendars") return null;
  // Cohort / Intake has no tab bar either (BATCHES-FLAT, owner 2026-12-01: "remove batches screen"); its batch pages are in the menu.
  if (workspace.id === "cohorts") return null;
  // RESOURCES-GROUP (owner, 2026-12-04): each Resources screen stands alone (the menu lists them); no tab bar.
  if (workspace.id === "resources") return null;
  const homeLabel = workspace.id === "courses" ? "Courses" : workspace.label;
  return <nav aria-label={`${workspace.label} pages`} className="mb-4 flex flex-wrap gap-1 border-b border-background-300">
    {[{ route: workspace.route, label: homeLabel }, ...links.filter((link) => !link.hidden && (!link.configured || allowedRoutes.includes(link.route)))].map(({ route, label }) => (
      <NavLink key={route} to={route} end className={({ isActive }) =>
        `border-b-2 px-3 py-2 text-sm font-semibold ${isActive ? "border-primary-500 text-primary-700 dark:text-primary-300" : "border-transparent text-foreground-700 hover:bg-background-100"}`}>
        {label}
      </NavLink>
    ))}
  </nav>;
}

/** LMS entrypoints reuse the authoritative CRM/RTO screens. */
function LmsAreaPage({ area }: { area: Area | undefined }) {
  const lmsSearch = useLocation().search;
  // Retired areas stay in the URL space so old links redirect instead of 404ing.
  const selected = LMS_MENU.find(x => x.id === area);
  // LMS-DASHBOARD (owner 2026-12-01): the LMS opens on its dashboard.
  if (!area || area === "dashboard") return <LmsDashboardPage />;
  if (area === "trainer-workspace") return <TrainerWorkspace markTo="/admin/lms/assessments" />;
  // MENU-REARRANGE (owner, 2026-12-01): Setup is gone from the menu; its old address opens Courses.
  if (area === "setup") return <Navigate to="/admin/lms/courses" replace />;
  if (area === "courses") return <LmsCoursesPage />;
  if (area === "units") return <LmsUnitsPage />;
  if (area === "master-calendar") return <LmsCourseCalendarsPage key="master" kind="master" />;
  // SIMPLE-MENU (owner 2026-11-29): the Weekly calendar (the old intake week) opens the Timetable; the Master calendar opens the Course calendar.
  // WEEKLY-CALENDARS (owner, 2026-12-03): Calendars › Weekly CoE / VoE / CoE PreReq / VoE PreReq calendar (?load=); without a calendar it opens the Timetable.
  // MASTER-CALENDARS-ONE-PAGE (owner, 2026-12-04): the weekly calendars are part of Master calendars; old links open it on that calendar.
  if (area === "weekly-calendar") return <Navigate to={`/admin/lms/master-calendar${lmsSearch}`} replace />;
  // The intake list is the same screen as Courses › Intakes; old ?intake= links open that intake in its sheet.
  // CONTINUOUS-ENROLMENT 6 F1: the old Intakes and intake Batches screens open Unit batches.
  // rule-policy: technical continuous-enrolment-6-f1 2026-11-29 owner (CONTINUOUS-ENROLMENT 6 F1): the old Intakes and Batches screens are hidden; their addresses open Unit batches; fixed, no configurable value.
  // RESOURCES-GROUP (owner, 2026-12-04): Resources › Rooms, Trainers, Batches, Holidays; the group itself opens the Resource calendar.
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): the Resources screens; fixed, no configurable value.
  if (area === "resources") return <Navigate to="/admin/lms/resource-calendar" replace />;
  if (area === "rooms") return <ResourcesRoomsPage />;
  if (area === "trainers") return <ResourcesTrainersPage />;
  if (area === "batches") return <ResourcesBatchesPage />;
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  if (area === "holidays") return <ResourcesHolidaysPage />;
  if (area === "intakes" || area === "batch-allocation" || area === "unit-delivery") return <Navigate to="/admin/lms/unit-batches" replace />;
  if (area === "assessments") return <LmsAssessmentsPage />;
  if (area === "assessment-allocation") return <Navigate to="/admin/lms/courses" replace />;
  if (area === "submissions") return <Navigate to="/admin/lms/courses" replace />;
  // An intake is the class group; the old batch screens redirect to Intakes.
  if (area === "master-timetable") return <Navigate to="/admin/lms/master-calendar" replace />;
  if (area === "unit-batches") return <LmsUnitBatchesPage />;
  // STUDENTS-ONE-LIST (owner, 2026-12-02): Qualification / Enrolment is part of Students; an ?enrolment= link opens that student's page.
  // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): old addresses open the merged Students screen; fixed, no configurable value.
  if (area === "enrolments") return <EnrolmentRedirect />;
  if (area === "timetable") return <LmsTimetableHub />;
  if (area === "timetable-create") return <CreateTimetablePage />;
  // Timetable settings removed (owner, 2026-11-30: the same as Holidays and Rooms); old links open those pages.
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  if (area === "timetable-settings") return <Navigate to={new URLSearchParams(lmsSearch).get("tab") === "locations" ? "/admin/lms/rooms" : "/admin/lms/holidays"} replace />;
  // RESOURCES-GROUP: the old Term breaks and Locations & rooms addresses open the Resources screens.
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  if (area === "term-breaks") return <Navigate to="/admin/lms/holidays" replace />;
  if (area === "cohorts") return <CohortsPage />;
  if (area === "setup-course-master") return <SetupCourseMasterPage />;
  // WEEKLY-HOURS-ONLY (owner 2026-12-12): no course weekly class times; each batch keeps its own days and times (Cohorts).
  if (area === "setup-slots") return <Navigate to="/admin/lms/cohorts" replace />;
  if (area === "setup-compliance") return <SetupCompliancePage />;
  if (area === "locations") return <Navigate to="/admin/lms/rooms" replace />;
  // Course timetable templates are gone (owner, 2026-11-19): a timetable is made in Create timetable.
  if (area === "timetable-templates") return <Navigate to="/admin/lms/timetable-create" replace />;
  if (area === "room-grid") return <Navigate to="/admin/lms/timetable" replace />;
  if (area === "attendance") return <LmsAttendancePage />;
  if (area === "completion") return <LmsCompletionPage />;
  // CERT-ONE-SCREEN (owner 2026-12-23): the old certificate addresses land on their tab or drawer of the one Certificates screen.
  // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): old addresses redirect; fixed, no configurable value.
  if (area === "certificates-issued") return <Navigate replace to="/admin/lms/completion?tab=issued" />;
  if (area === "certificate-shares") return <Navigate replace to="/admin/lms/completion?tab=links" />;
  if (area === "certificate-check") return <Navigate replace to="/admin/lms/completion?show=check" />;
  if (area === "results") return <LmsResultsPage />;
  if (area === "avetmiss-units") return <AvetmissUnitsReportPage />;
  if (area === "avetmiss-reports") return <AvetmissReportsPage />;
  if (area === "annual-reporting") return <AnnualReportingPage />;
  // COMPLIANCE-MODULE (owner 2026-12-23): the compliance check lives in Compliance › Overview; the old address goes there.
  if (area === "compliance-check") return <Navigate to="/admin/compliance?tab=overview" replace />;
  if (area === "compliance-registers") return <ComplianceRegistersPage />;
  // rule-policy: technical class-delivery 2026-12-02 owner (CLASS-DELIVERY): the Hours delivered page; fixed, no configurable value.
  // TRAINER-BILLABLE-SPLIT (owner 2026-12-21): Hours delivered has a Units tab (the class delivery screen) and a Trainer hours tab (weekly sign-off).
  if (area === "hours-delivered") return <HoursDeliveredTabs />;
  if (area === "reschedule") return <RescheduleClassesPage />;
  // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): the Schedule approvals page; fixed, no configurable value.
  if (area === "approvals") return <ScheduleApprovalsPage />;
  // rule-policy: technical resource-calendar 2026-12-03 owner (RESOURCE-CALENDAR): the Resource calendar page; fixed, no configurable value.
  if (area === "resource-calendar") return <ResourceCalendarPage />;
  if (area === "slot-availability") return <ResourcesAvailabilityPage />;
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

/** LMS › Hours delivered: Units (class delivery per batch and unit) and Trainer hours (billable / non-billable by week, sign-off). */
function HoursDeliveredTabs() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "trainers" ? "trainers" : "units";
  const set = (t: "units" | "trainers") => { const n = new URLSearchParams(params); if (t === "trainers") n.set("tab", "trainers"); else n.delete("tab"); n.delete("open"); setParams(n, { replace: true }); };
  return <div>
    <div className="mb-3 flex gap-1 border-b border-background-200" role="tablist">
      {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours; no configurable value. */}
      {([["units", "Units"], ["trainers", "Trainer hours"]] as const).map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => set(k)}
        className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === k ? "border-primary-600 text-primary-800" : "border-transparent text-foreground-600 hover:text-foreground-900"}`}>{label}</button>)}
    </div>
    {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours; no configurable value. */}
    {tab === "trainers" ? <div><h1 className="mb-1 text-xl font-semibold text-foreground-950">Trainer hours</h1>
      <p className="mb-3 text-sm text-foreground-600">Hours from delivered classes, split into billable and non-billable by each trainer&rsquo;s hours a week, signed off week by week.</p>
      <TrainerHoursReport /></div> : <HoursDeliveredPage />}
  </div>;
}
