// MY-SCHEDULE-BOXES (owner 2026-12-10: "student view in their schedule"): the student's own classes as week / month boxes, attendance
// and units. Replaces MY-UNITS-WITH-CLASSES' "timetable is not needed" (2026-12-04): the old /agency/timetable address opens this page.
// rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule shown as boxes; fixed layout, no configurable value.
import ScheduleBoxes from "@/components/timetable/ScheduleBoxes";
import { PageHeading } from "@/pages/agency/components/PortalUI";

/** Student portal › My schedule. */
export default function MySchedulePage() {
  // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule page and menu names; no configurable value.
  return (
    <div data-testid="my-schedule">
      {/* // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule page and menu names; no configurable value. */}
      <PageHeading eyebrow="Study" title="My schedule" description="Your classes by day and time of day, your attendance and your units." />
      <div className="mt-5"><ScheduleBoxes who="student" /></div>
    </div>
  );
}
