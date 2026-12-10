import ScheduleBoxes from "@/components/timetable/ScheduleBoxes";
import { StaffPageTitle } from "./StaffPortal";

/** Staff Portal > My schedule (MY-SCHEDULE-BOXES, owner 2026-12-10): the trainer's own classes as week / month boxes, registers from each class. */
export default function StaffTimetablePage() {
  return (
    <div className="mx-auto max-w-7xl">
      {/* // rule-policy: technical my-schedule-boxes 2026-12-10 owner (MY-SCHEDULE-BOXES): own schedule page and menu names; no configurable value. */}
      <StaffPageTitle title="My schedule" intro="Your classes by day and time of day. Click a class for its details and register." />
      <ScheduleBoxes who="trainer" />
    </div>
  );
}
