import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button, PageHeader } from "@/pages/admin/components/ui";
import StudentsTable from "@/pages/admin/components/StudentsTable";
import AddStudentDialog from "@/pages/admin/components/AddStudentDialog";
import AxcelerateStudentsImport from "@/components/axcelerate/AxcelerateStudentsImport";
import EnrolmentsWorkspacePage from "@/pages/admin/lms/EnrolmentsWorkspacePage";

// STUDENTS-ONE-SCREEN (owner, 2026-12-02: "make Students and Qualification one screen, same thing, no lost functionality, no clutter"; chose
// "one menu item, two tabs"): Students holds the student list and the Qualification / Enrolment workspace as two tabs. The old address
// /admin/lms/enrolments (and every ?enrolment= link) opens the second tab. "view" picks the tab; the workspace keeps its own "tab" parameter.
const VIEWS = [
  { id: "students", label: "Students", icon: "ri-user-3-line" },
  // rule-policy: technical students-one-screen 2026-12-02 owner (STUDENTS-ONE-SCREEN): Students and Qualification / Enrolment as two tabs of one menu item; fixed layout, no configurable value.
  { id: "enrolments", label: "Qualification / Enrolment", icon: "ri-user-follow-line" },
] as const;

/** Students: every student (Students tab) and every Qualification / Enrolment (second tab), under one menu item. */
export default function StudentsPage() {
  const [params, setParams] = useSearchParams();
  // rule-policy: technical students-one-screen 2026-12-02 owner (STUDENTS-ONE-SCREEN): Students and Qualification / Enrolment as two tabs of one menu item; fixed layout, no configurable value.
  const view = params.get("view") === "enrolments" ? "enrolments" : "students";
  const [adding, setAdding] = useState(false);
  const [refresh, setRefresh] = useState(0);
  // rule-policy: technical students-one-screen 2026-12-02 owner (STUDENTS-ONE-SCREEN): Students and Qualification / Enrolment as two tabs of one menu item; fixed layout, no configurable value.
  const pick = (id: string) => setParams(id === "enrolments" ? { view: "enrolments" } : {}, { replace: false });
  return (
    <div>
      <PageHeader title="Students" description={view === "students" ? "Every student, with their business, agent and sign-in. Add a student here; start their applications from Applications."
        /* // rule-policy: technical students-one-screen 2026-12-02 owner (STUDENTS-ONE-SCREEN): Students and Qualification / Enrolment as two tabs of one menu item; fixed layout, no configurable value. */
        : undefined}
        actions={<div className="flex flex-wrap gap-2"><AxcelerateStudentsImport onDone={() => setRefresh((n) => n + 1)} /><Button icon="ri-user-add-line" onClick={() => setAdding(true)}>Add student</Button></div>} />
      <div className="mb-4 flex gap-1 border-b border-background-200" role="tablist" aria-label="Students view">
        {VIEWS.map((v) => <button key={v.id} type="button" role="tab" aria-selected={view === v.id} data-testid={`students-view-${v.id}`} onClick={() => pick(v.id)}
          className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-semibold ${view === v.id ? "border-primary-500 text-primary-700" : "border-transparent text-foreground-600 hover:text-foreground-900"}`}>
          <i className={v.icon} aria-hidden="true" />{v.label}</button>)}
      </div>
      {/* // rule-policy: technical students-one-screen 2026-12-02 owner (STUDENTS-ONE-SCREEN): Students and Qualification / Enrolment as two tabs of one menu item; fixed layout, no configurable value. */}
      {view === "students" ? <StudentsTable refreshKey={refresh} /> : <EnrolmentsWorkspacePage key={refresh} embedded />}
      <AddStudentDialog open={adding} onClose={() => setAdding(false)} onAdded={() => setRefresh((n) => n + 1)} />
    </div>
  );
}
