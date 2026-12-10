import ClassTimetable from "@/components/timetable/ClassTimetable";
import { StaffPageTitle } from "./StaffPortal";

/** Staff Portal > My classes: the week's classes of the intakes and units this trainer teaches. */
export default function StaffTimetablePage() {
  return (
    <div className="mx-auto max-w-5xl">
      <StaffPageTitle title="My classes" />
      <ClassTimetable who="trainer" />
    </div>
  );
}
