import { Link } from "react-router-dom";
import TrainerWorkspace from "@/pages/admin/lms/TrainerWorkspace";

/** Staff > My workspace (TRAINER-WORKSPACE, owner 2026-12-01): the trainer's own classes, attendance and marking to do, and students' units. */
export default function StaffWorkspacePage() {
  return (
    <div className="min-h-screen bg-background-100 px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-6xl">
        <div className="mb-4 flex justify-end">
          <Link to="/staff" className="inline-flex items-center gap-1.5 rounded-md border border-background-300 px-4 py-2 text-sm font-medium text-foreground-800 hover:bg-background-100"><i className="ri-arrow-left-line" aria-hidden="true" />Staff home</Link>
        </div>
        <TrainerWorkspace markTo="/staff/assessments" attendanceTo="/staff/timetable" />
      </div>
    </div>
  );
}
