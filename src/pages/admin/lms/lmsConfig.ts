/** LMS-owned navigation and dependency metadata.
 * This file deliberately does not modify Master Data, CRM or HRMS.
 * All references resolve through existing authoritative APIs.
 */
// rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): the office-use unit activity screen; no value of its own.
export type LmsArea = "certificates-issued" | "certificate-shares" | "certificate-check" | "resource-calendar" | "slot-availability" | "resources" | "rooms" | "trainers" | "holidays" | "courses" | "units" | "master-calendar" | "weekly-calendar" | "intakes" | "batches" | "unit-batches" | "enrolments" | "master-timetable" | "cohorts" | "setup-course-master" | "setup-slots" | "setup-holidays" | "setup-rooms" | "setup-compliance" | "attendance" | "completion" | "assessments" | "timetable" | "timetable-create" | "timetable-settings" | "room-availability" | "trainer-availability" | "timetable-templates" | "term-breaks" | "locations" | "results" | "avetmiss-units" | "avetmiss-reports" | "annual-reporting" | "compliance-check" | "compliance-registers" | "hours-delivered" | "reschedule" | "approvals"
  // Timetable views (LMS > Timetable tabs, ?view=), listed under Timetable in the sidebar.
  | "tt-calendar" | "tt-trainers" | "tt-rooms" | "tt-students" | "tt-intakes" | "tt-setup";
export type LmsDependency = "course" | "intake" | "unit" | "unitDelivery" | "session";
export interface LmsMenuEntry {
  id: LmsArea;
  label: string;
  route: string;
  icon: string;
  dependencies: readonly LmsDependency[];
  primaryAction?: string;
  /** Shown nested under this entry in the sidebar. */
  parent?: LmsArea;
}
export const LMS_MENU: readonly LmsMenuEntry[] = [
  { id: "courses", label: "Courses", route: "/admin/lms/courses", icon: "ri-book-open-line", dependencies: [], primaryAction: "Add Course" },
  { id: "units", label: "Units", route: "/admin/lms/units", icon: "ri-stack-line", dependencies: ["course"] },
  // Owner 2026-11-28: each course's master calendar (cycles and unit dates) and weekly calendar (its intakes' week) as their own screens.
  { id: "master-calendar", label: "Master calendars (CoE / VoE)", route: "/admin/lms/master-calendar", icon: "ri-calendar-schedule-line", dependencies: ["course"] },
  // CONTINUOUS-ENROLMENT 6 F1 (owner 2026-11-29: "hide completely now"): the Intakes and intake Batches screens are gone from the menu;
  // their addresses open Unit batches (LmsPage).
  // Continuous enrolment (phase 4): batches of one unit each (prerequisite, regular, catch-up) and each student's units, batches and scheduling exceptions.
  { id: "master-timetable", label: "Master calendar", route: "/admin/lms/master-timetable", icon: "ri-calendar-schedule-line", dependencies: ["course"] },
  // LMS-RESTRUCTURE phase 1: Setup (below the workspaces). Holidays and Rooms reuse the term-breaks and locations screens.
  { id: "setup-course-master", label: "Course master", route: "/admin/lms/setup-course-master", icon: "ri-list-ordered", dependencies: ["course"] },
  // RESOURCES-GROUP (owner, 2026-12-04): Holidays and Rooms are Resources screens.
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
  { id: "setup-holidays", label: "Holidays", route: "/admin/lms/holidays", icon: "ri-sun-line", dependencies: [] },
  { id: "setup-rooms", label: "Rooms", route: "/admin/lms/rooms", icon: "ri-door-open-line", dependencies: [] },
  { id: "setup-compliance", label: "Compliance settings", route: "/admin/lms/setup-compliance", icon: "ri-shield-check-line", dependencies: [] },
  // LMS-RESTRUCTURE phase 2: cohorts (home cohort per student; regular cohorts follow the CoE / VoE master calendar).
  { id: "cohorts", label: "Intake / Batches", route: "/admin/lms/cohorts", icon: "ri-group-line", dependencies: ["course"] },
  { id: "unit-batches", label: "Unit batches", route: "/admin/lms/unit-batches", icon: "ri-stack-line", dependencies: ["course"] },
  { id: "enrolments", label: "Qualification / Enrolment", route: "/admin/lms/enrolments", icon: "ri-user-follow-line", dependencies: ["course"] },
  // Timetable: three links (TIMETABLE-TIDY, owner 2026-11-28: "remove all garbage calendars"): one calendar of every class, Create
  // timetable (Settings removed 2026-11-30: the same as Setup › Holidays and Rooms). Trainers', rooms' and students' availability live in Bookings.
  { id: "tt-calendar", label: "Calendar", route: "/admin/lms/timetable", icon: "ri-calendar-2-line", dependencies: [], parent: "timetable" },
  { id: "timetable-create", label: "Create timetable", route: "/admin/lms/timetable-create", icon: "ri-add-circle-line", dependencies: ["course", "intake"], parent: "timetable" },
  { id: "attendance", label: "Attendance", route: "/admin/lms/attendance", icon: "ri-checkbox-circle-line", dependencies: ["course", "intake", "session"], primaryAction: "Mark Attendance" },
  // AVETMISS-UI (2026-11-25): each student's AVETMISS outcome per unit (outcome, actual dates, delivery, location, RPL evidence).
  { id: "results", label: "Results", route: "/admin/lms/results", icon: "ri-medal-line", dependencies: ["course", "intake", "unit"] },
  { id: "completion", label: "Completion", route: "/admin/lms/completion", icon: "ri-award-line", dependencies: ["course", "intake"] },
  // rule-policy: technical cert-share 2026-12-22 owner (CERT-SHARE): the certificate screens; fixed, no configurable value.
  { id: "certificates-issued", label: "Issued certificates", route: "/admin/lms/certificates-issued", icon: "ri-award-line", dependencies: [] },
  { id: "certificate-shares", label: "Shared links", route: "/admin/lms/certificate-shares", icon: "ri-share-forward-line", dependencies: [] },
  { id: "certificate-check", label: "Check a certificate", route: "/admin/lms/certificate-check", icon: "ri-shield-check-line", dependencies: [] },
  // UNIT-COMPLETION-EXCEPTIONS (owner 2026-12-02): every unit's AVETMISS status and NAT problems.
  { id: "avetmiss-units", label: "AVETMISS units", route: "/admin/lms/avetmiss-units", icon: "ri-file-shield-2-line", dependencies: [] },
  // AVETMISS-REPORTS (owner 2026-12-06): the NAT files for a collection year, their checks and downloads.
  // rule-policy: technical avetmiss-reports 2026-12-06 owner (AVETMISS-REPORTS): the AVETMISS reports page; fixed, no configurable value.
  { id: "avetmiss-reports", label: "AVETMISS reports", route: "/admin/lms/avetmiss-reports", icon: "ri-government-line", dependencies: [] },
  // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): the Annual reporting page; fixed, no configurable value.
  { id: "annual-reporting", label: "Annual reporting", route: "/admin/lms/annual-reporting", icon: "ri-file-zip-line", dependencies: [] },
  // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): the Compliance check page; fixed, no configurable value.
  { id: "compliance-check", label: "Compliance check", route: "/admin/lms/compliance-check", icon: "ri-shield-check-line", dependencies: [] },
  // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): the complaints / appeals / notices register page; fixed, no configurable value.
  { id: "compliance-registers", label: "Complaints and notices", route: "/admin/lms/compliance-registers", icon: "ri-scales-3-line", dependencies: [] },
  // CLASS-DELIVERY (owner 2026-12-02): hours SLIT delivered per batch and unit against the units' RTO hours (automatic; classes only rescheduled).
  // rule-policy: technical class-delivery 2026-12-02 owner (CLASS-DELIVERY): the Hours delivered page; fixed, no configurable value.
  { id: "hours-delivered", label: "Hours delivered", route: "/admin/lms/hours-delivered", icon: "ri-timer-line", dependencies: [] },
  { id: "reschedule", label: "Reschedule classes", route: "/admin/lms/reschedule", icon: "ri-calendar-event-line", dependencies: [] },
  // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): the Schedule approvals page; fixed, no configurable value.
  { id: "approvals", label: "Schedule approvals", route: "/admin/lms/approvals", icon: "ri-checkbox-multiple-line", dependencies: [] },
  // RESOURCE-CALENDAR (owner 2026-12-03): every class by room, trainer or batch, with what needs fixing.
  // rule-policy: technical resource-calendar 2026-12-03 owner (RESOURCE-CALENDAR): the Resource calendar page; fixed, no configurable value.
  { id: "resource-calendar", label: "Resource calendar", route: "/admin/lms/resource-calendar", icon: "ri-calendar-schedule-line", dependencies: [] },
  // SLOT-STATES (owner, 2026-12-07): Resources › Availability, one room's or trainer's Booked / Shared / Free time.
  // rule-policy: technical slot-states 2026-12-07 owner (SLOT-STATES): the Availability page; fixed, no configurable value.
  { id: "slot-availability", label: "Availability", route: "/admin/lms/slot-availability", icon: "ri-layout-row-line", dependencies: [] },
  // RESOURCES-GROUP (owner, 2026-12-04): Resources › Trainers.
  { id: "trainers", label: "Trainers", route: "/admin/lms/trainers", icon: "ri-user-star-line", dependencies: [] },
  { id: "assessments", label: "Assessments", route: "/admin/lms/assessments", icon: "ri-file-list-3-line", dependencies: ["course", "intake", "unit"], primaryAction: "Add Assessment" },
] as const;
/** A selected child must resolve all ancestor IDs without additional user selections.
 * Quick-create is allowed only through the authoritative entity's existing API.
 * Never create shadow course, unit, student or employee records in LMS.
 */
export function dependencyChain(area: LmsArea): readonly LmsDependency[] {
  return LMS_MENU.find(item => item.id === area)?.dependencies ?? [];
}

/** hidden: still owns its menu entry (so it is not listed elsewhere) but is not shown in the sidebar. */
/** links: shown nested under this link in the sidebar (Cohort / Intake › Batches › CoE batches). */
type WorkspaceLink = { route: string; label: string; configured?: true; hidden?: true; links?: readonly WorkspaceLink[] };
type Workspace = {
  id: string;
  label: string;
  icon: string;
  route: string;
  // rule-policy: technical simple-menu Badges display the existing workspace counters.
  badge?: "pendingEnrolments" | "classesToday" | "toMark" | "batchesToFix";
  links?: readonly WorkspaceLink[];
};

// rule-policy: technical simple-menu Links to existing LMS screens and their in-page navigation.
export const LMS_WORKSPACES: readonly Workspace[] = [
  // LMS-DASHBOARD (owner 2026-12-01): what needs doing first, most urgent first.
  { id: "dashboard", label: "LMS Dashboard", icon: "ri-dashboard-3-line", route: "/admin/lms/dashboard" },
  // MENU-REARRANGE (owner, 2026-12-01: "remove Setup; Courses › Units; Calendars › Master CoE, Master VoE, Master CoE PreReq, Master VoE PreReq;
  // Intake / Cohort › Batches › CoE batches, VoE batches, Catch-up batches; Qualification separate"). Setup's other pages moved: Holidays to
  // Calendars, Rooms to Timetable, Compliance settings to Reports.
  // Units sit under Courses in the sidebar (owner, 2026-11-30); fees are shown inside each course, so Course fees is not listed.
  { id: "courses", label: "Courses", icon: "ri-book-open-line", route: "/admin/lms/courses", links: [
    { route: "/admin/course-fees", label: "Course fees", configured: true, hidden: true },
  ] },
  // UNITS-MENU (owner, 2026-12-04: "make unit separate link not as sublink for course").
  // rule-policy: technical units-menu 2026-12-04 owner (UNITS-MENU): menu link to the Units screen; fixed, no configurable value.
  { id: "units", label: "Units", icon: "ri-stack-line", route: "/admin/lms/units" },
  // MASTER-CALENDARS-TOP (owner, 2026-12-02: "Master calendars on its own, under Courses and above Cohort / Intake").
  // MASTER-CALENDARS-ONE-PAGE (owner, 2026-12-04): one menu item in place of the 8 Master / Weekly calendar links; the page lists the
  // CoE, VoE, CoE PreReq and VoE PreReq calendars in its first column, each with its week and its master.
  { id: "calendars", label: "Master calendars", icon: "ri-calendar-2-line", route: "/admin/lms/master-calendar" },
  // BATCH-PROBLEM-FLAGS (owner 2026-12-10): Cohorts carries the number of batches that need fixing, like Attendance.
  { id: "cohorts", label: "Intake / Batches", icon: "ri-group-line", route: "/admin/lms/cohorts", badge: "batchesToFix", links: [
    // BATCHES-FLAT (owner, 2026-12-01: "remove batches screen"): the batch pages sit straight under Cohort / Intake.
    // BATCH-CALENDARS (owner, 2026-12-01: "move calendars under batches so users know these batches inherit the calendar; Holidays separate;
    // remove Calendars"): each batch lists the master calendar it inherits under it.
    // MASTER-CALENDARS-MENU (owner, 2026-12-02: "remove the 4 calendars under the batches; one Master calendars drop-down with them under it").
    // RESOURCES-GROUP (owner, 2026-12-04: "move ... Batches" under Resources): the batch pages leave the Cohorts menu (their addresses still open).
    { route: "/admin/lms/unit-batches?type=catchup", label: "Catch-up batches", hidden: true },
    { route: "/admin/lms/unit-batches", label: "Unit batches", hidden: true },
  ] },
  // rule-policy: technical simple-menu Link to the existing holiday calendar (term breaks and public holidays), on its own (BATCH-CALENDARS).
  // STUDENTS-ONE-LIST (owner, 2026-12-02): Qualification / Enrolment is part of Students (Students & Admissions), which carries its badge.
  // rule-policy: technical simple-menu Timetable destinations use the existing scheduling and attendance screens.
  // MENU-LMS (owner 2026-12-01: "remove Timetable fully; move Rooms, Availability and Holidays as separate items, plus a trainer workspace"):
  // the Timetable group is gone (its addresses still open, e.g. from the LMS Dashboard); Attendance, Rooms and Availability are items.
  // rule-policy: technical simple-menu MENU-LMS (owner 2026-12-01): links to existing screens; fixed, no configurable value.
  // NO-TRAINER-WORKSPACE (owner, 2026-12-02: "remove it"): Trainer workspace is out of the admin menu; trainers keep My workspace (/staff/workspace).
  // rule-policy: technical resource-calendar 2026-12-03 owner (RESOURCE-CALENDAR): menu link to the Resource calendar; fixed, no configurable value.
  // RESOURCES-GROUP (owner, 2026-12-04: "one group called Resources under Learning Management; move Resource calendar, Rooms, Trainers,
  // Batches, Holidays under it, a separate screen for each"). The group opens the Resource calendar.
  // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): menu links to the Resources screens; fixed, no configurable value.
  { id: "resources", label: "Resources", icon: "ri-building-2-line", route: "/admin/lms/resources", links: [
    { route: "/admin/lms/resource-calendar", label: "Resource calendar" },
    { route: "/admin/lms/slot-availability", label: "Availability" },
    { route: "/admin/lms/rooms", label: "Rooms" },
    { route: "/admin/lms/trainers", label: "Trainers" },
    { route: "/admin/lms/batches", label: "Batches" },
    // rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
    { route: "/admin/lms/holidays", label: "Holidays" },
    // rule-policy: technical import-centre-menu 2026-12-11 owner (IMPORT-CENTRE-MENU): the aXcelerate Import centre (menu item 'axcelerate_import', its own permission) listed under Resources; fixed, no configurable value.
    { route: "/admin/integrations/axcelerate", label: "Import centre", configured: true },
  ] },
  { id: "attendance", label: "Attendance", icon: "ri-checkbox-circle-line", route: "/admin/lms/attendance", badge: "classesToday" },
  // rule-policy: technical class-delivery 2026-12-02 owner (CLASS-DELIVERY): menu link to Hours delivered; fixed, no configurable value.
  { id: "hours-delivered", label: "Hours delivered", icon: "ri-timer-line", route: "/admin/lms/hours-delivered" },
  // rule-policy: technical reschedule-board 2026-12-06 owner (RESCHEDULE-BOARD): menu link to Reschedule classes; fixed, no configurable value.
  { id: "reschedule", label: "Reschedule classes", icon: "ri-calendar-event-line", route: "/admin/lms/reschedule" },
  // rule-policy: technical schedule-requests 2026-12-10 owner (SCHEDULE-REQUESTS): menu link to Schedule approvals; fixed, no configurable value.
  { id: "approvals", label: "Schedule approvals", icon: "ri-checkbox-multiple-line", route: "/admin/lms/approvals" },
  // rule-policy: technical simple-menu MENU-LMS (owner 2026-12-01): links to existing screens; fixed, no configurable value.
  { id: "availability", label: "Availability", icon: "ri-time-line", route: "/admin/bookings?tab=availability" },
  { id: "assessments", label: "Assessments", icon: "ri-file-list-3-line", route: "/admin/lms/assessments", badge: "toMark", links: [
    { route: "/admin/assessments", label: "Assessment library", configured: true },
    { route: "/admin/lms/results", label: "Results" },
  ] },
  // rule-policy: technical cert-menu 2026-12-22 owner (CERT-MENU): menu link to Completion & certificates (owner: "Where is completion page"); fixed, no configurable value.
  // CERT-SHARE (owner 2026-12-22: "create seprate drop-down for certificates"): one Certificates group; it opens Issue certificates.
  // rule-policy: technical cert-share 2026-12-22 owner (CERT-SHARE): menu links to the certificate screens; fixed, no configurable value.
  { id: "completion", label: "Certificates", icon: "ri-award-line", route: "/admin/lms/completion", links: [
    { route: "/admin/lms/completion", label: "Issue certificates" },
    { route: "/admin/lms/certificates-issued", label: "Issued certificates" },
    { route: "/admin/lms/certificate-shares", label: "Shared links" },
    { route: "/admin/lms/certificate-check", label: "Check a certificate" },
    { route: "/admin/staff/templates?module=certificates", label: "Certificate designs" },
  ] },
  { id: "reports", label: "Reports", icon: "ri-bar-chart-box-line", route: "/admin/lms/compliance-check", links: [
    // rule-policy: technical avetmiss-reports 2026-12-06 owner (AVETMISS-REPORTS): menu link to AVETMISS reports; fixed, no configurable value.
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): menu link to Annual reporting; fixed, no configurable value.
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): menu link to Compliance check; fixed, no configurable value.
    { route: "/admin/lms/compliance-check", label: "Compliance check" },
    // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): menu link to the registers; fixed, no configurable value.
    { route: "/admin/lms/compliance-registers", label: "Complaints and notices" },
    { route: "/admin/lms/annual-reporting", label: "Annual reporting" },
    { route: "/admin/lms/avetmiss-reports", label: "AVETMISS reports" },
    { route: "/admin/lms/avetmiss-units", label: "AVETMISS units" },
    { route: "/admin/lms/setup-compliance", label: "Compliance settings" },
    // BOOKINGS-OWN-ITEM (owner 2026-12-22: "Booking must be seprate not under report"): Bookings is its own LMS item after Reports (AdminMenu).
  ] },
];
