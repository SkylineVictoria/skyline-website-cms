import TrainerWorkspace from "@/pages/admin/lms/TrainerWorkspace";

/** Staff Portal > My workspace (TRAINER-WORKSPACE, owner 2026-12-01): the trainer's own classes, attendance and marking to do, and students' units. */
export default function StaffWorkspacePage() {
  return (
    <div className="mx-auto max-w-6xl">
      {/* // rule-policy: technical staff-portal 2026-12-02 owner (STAFF-PORTAL): the trainer workspace inside the Staff Portal menu; fixed links, no configurable value. */}
      <TrainerWorkspace markTo="/staff/assessments" attendanceTo="/staff/timetable" />
    </div>
  );
}
