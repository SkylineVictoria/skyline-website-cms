import { Navigate, useLocation, useParams } from "react-router-dom";
import { QUALIFICATION_WORKSPACE_ROUTE } from "@/lib/qualification";

export default function QualificationsRedirect() {
  const { id } = useParams<{ id?: string }>();
  const { search, hash } = useLocation();
  const params = new URLSearchParams(search);
  if (id) {
    // rule-policy: technical multi-tenant 2026-12-31 owner (MULTI-TENANT): where an old link opens; no configurable value.
    params.set("enrolment", id); // the student's record opens at this qualification (STUDENT-FOUR-FOLDERS); an old ?tab= still goes to its folder
  }
  const query = params.toString();
  return <Navigate to={{ pathname: QUALIFICATION_WORKSPACE_ROUTE, search: query ? `?${query}` : "", hash }} replace />;
}
