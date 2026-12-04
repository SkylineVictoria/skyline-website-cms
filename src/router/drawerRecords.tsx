// STAY-ON-SCREEN (owner, 2026-12-04): the records that have a panel form of their own (student, assessment), as shown in the record drawer.
// rule-policy: technical stay-on-screen 2026-12-04 owner (STAY-ON-SCREEN): records open in a drawer over the screen; fixed layout, no configurable value.
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { StudentRecord } from "@/pages/admin/StudentDetailPage";
import { AssessmentRecord } from "@/pages/admin/assessments/AssessmentDetailPage";
import StudentAssessmentPage from "@/pages/agency/assessments/detail/page";
import { useCloseRecordDrawer } from "@/router/recordDrawerCore";

export function StudentInDrawer() {
  const { id = "" } = useParams();
  const close = useCloseRecordDrawer();
  return <StudentRecord key={id} id={id} onClose={close ?? undefined} />;
}

export function AssessmentInDrawer() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  return <AssessmentRecord key={id} id={id} tab={params.get("atab") ?? params.get("tab") ?? "pdf"}
    onTab={(t) => setParams({ atab: t }, { replace: true })} onOpenOther={(other) => navigate(`/admin/assessments/${other}`)} />;
}

export function AgencyAssessmentInDrawer() {
  const { id = "" } = useParams();
  const close = useCloseRecordDrawer();
  const navigate = useNavigate();
  return <StudentAssessmentPage key={id} id={id} onClose={close ?? undefined} onSwitch={(other: string) => navigate(`/agency/assessments/${other}`, { replace: true })} />;
}
