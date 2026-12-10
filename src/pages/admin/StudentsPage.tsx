import { useState } from "react";
import { useDataVersion } from "@/lib/liveData";
import { useParams } from "react-router-dom";
import { Button, PageHeader } from "@/pages/admin/components/ui";
import AddStudentDialog from "@/pages/admin/components/AddStudentDialog";
import AxcelerateStudentsImport from "@/components/axcelerate/AxcelerateStudentsImport";
import StudentsWorkspace from "@/pages/admin/students/StudentsWorkspace";

/**
 * Students (STUDENTS-ONE-LIST, owner 2026-12-02): the one list of students with their application, Qualification / Enrolment, units and
 * sign-in. The old Qualification / Enrolment screen (/admin/lms/enrolments) opens here, or on the student's page for one enrolment.
 */
export default function StudentsPage() {
  const [adding, setAdding] = useState(false);
  // STUDENT-PANEL (owner, 2026-12-04): /admin/students/<id> is the list with that student's panel open.
  const { id = "" } = useParams();
  const [refresh, setRefresh] = useState(0);
  const dataVersion = useDataVersion();
  return (
    <div>
      {/* // rule-policy: technical students-one-list 2026-12-02 owner (STUDENTS-ONE-LIST): Students and Qualification / Enrolment in one list and one student page; fixed layout, no configurable value. */}
      <PageHeader title="Students" description="Every student: application, Qualification / Enrolment, units and sign-in in one list."
        actions={<div className="flex flex-wrap gap-2"><AxcelerateStudentsImport onDone={() => setRefresh((n) => n + 1)} /><Button icon="ri-user-add-line" onClick={() => setAdding(true)}>Add student</Button></div>} />
      <StudentsWorkspace refreshKey={refresh + dataVersion} routeStudentId={id} />
      <AddStudentDialog open={adding} onClose={() => setAdding(false)} onAdded={() => setRefresh((n) => n + 1)} />
    </div>
  );
}
