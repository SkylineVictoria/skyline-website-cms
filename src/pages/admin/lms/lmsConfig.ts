/** LMS-owned navigation and dependency metadata.
 * This file deliberately does not modify Master Data, CRM or HRMS.
 * All references resolve through existing authoritative APIs.
 */
export type LmsArea = "courses" | "units" | "master-calendar" | "weekly-calendar" | "intakes" | "batches" | "unit-batches" | "enrolments" | "master-timetable" | "cohorts" | "setup-course-master" | "setup-slots" | "setup-holidays" | "setup-rooms" | "setup-compliance" | "attendance" | "completion" | "assessments" | "timetable" | "timetable-create" | "timetable-settings" | "room-availability" | "trainer-availability" | "timetable-templates" | "term-breaks" | "locations" | "results"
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
  { id: "weekly-calendar", label: "Weekly calendar", route: "/admin/lms/weekly-calendar", icon: "ri-calendar-line", dependencies: ["course"] },
  // CONTINUOUS-ENROLMENT 6 F1 (owner 2026-11-29: "hide completely now"): the Intakes and intake Batches screens are gone from the menu;
  // their addresses open Unit batches (LmsPage).
  // Continuous enrolment (phase 4): batches of one unit each (prerequisite, regular, catch-up) and each student's units, batches and scheduling exceptions.
  { id: "master-timetable", label: "Master calendar", route: "/admin/lms/master-timetable", icon: "ri-calendar-schedule-line", dependencies: ["course"] },
  // LMS-RESTRUCTURE phase 1: Setup (below the workspaces). Holidays and Rooms reuse the term-breaks and locations screens.
  { id: "setup-course-master", label: "Course master", route: "/admin/lms/setup-course-master", icon: "ri-list-ordered", dependencies: ["course"] },
  { id: "setup-slots", label: "Weekly class times", route: "/admin/lms/setup-slots", icon: "ri-time-line", dependencies: [] },
  { id: "setup-holidays", label: "Holidays", route: "/admin/lms/term-breaks", icon: "ri-sun-line", dependencies: [] },
  { id: "setup-rooms", label: "Rooms", route: "/admin/lms/locations", icon: "ri-door-open-line", dependencies: [] },
  { id: "setup-compliance", label: "Compliance settings", route: "/admin/lms/setup-compliance", icon: "ri-shield-check-line", dependencies: [] },
  // LMS-RESTRUCTURE phase 2: cohorts (home cohort per student; regular cohorts follow the CoE / VoE master calendar).
  { id: "cohorts", label: "Cohorts", route: "/admin/lms/cohorts", icon: "ri-group-line", dependencies: ["course"] },
  { id: "unit-batches", label: "Unit batches", route: "/admin/lms/unit-batches", icon: "ri-stack-line", dependencies: ["course"] },
  { id: "enrolments", label: "Enrolments", route: "/admin/lms/enrolments", icon: "ri-user-follow-line", dependencies: ["course"] },
  // Timetable: three links (TIMETABLE-TIDY, owner 2026-11-28: "remove all garbage calendars"): one calendar of every class, Create
  // timetable, Settings (term breaks, locations and rooms). Trainers', rooms' and students' availability live in Bookings.
  { id: "tt-calendar", label: "Calendar", route: "/admin/lms/timetable", icon: "ri-calendar-2-line", dependencies: [], parent: "timetable" },
  { id: "timetable-create", label: "Create timetable", route: "/admin/lms/timetable-create", icon: "ri-add-circle-line", dependencies: ["course", "intake"], parent: "timetable" },
  { id: "timetable-settings", label: "Settings", route: "/admin/lms/timetable-settings", icon: "ri-settings-3-line", dependencies: [], parent: "timetable" },
  { id: "attendance", label: "Attendance", route: "/admin/lms/attendance", icon: "ri-checkbox-circle-line", dependencies: ["course", "intake", "session"], primaryAction: "Mark Attendance" },
  // AVETMISS-UI (2026-11-25): each student's AVETMISS outcome per unit (outcome, actual dates, delivery, location, RPL evidence).
  { id: "results", label: "Results", route: "/admin/lms/results", icon: "ri-medal-line", dependencies: ["course", "intake", "unit"] },
  { id: "completion", label: "Completion", route: "/admin/lms/completion", icon: "ri-award-line", dependencies: ["course", "intake"] },
  { id: "assessments", label: "Assessments", route: "/admin/lms/assessments", icon: "ri-file-list-3-line", dependencies: ["course", "intake", "unit"], primaryAction: "Add Assessment" },
] as const;
/** A selected child must resolve all ancestor IDs without additional user selections.
 * Quick-create is allowed only through the authoritative entity's existing API.
 * Never create shadow course, unit, student or employee records in LMS.
 */
export function dependencyChain(area: LmsArea): readonly LmsDependency[] {
  return LMS_MENU.find(item => item.id === area)?.dependencies ?? [];
}
