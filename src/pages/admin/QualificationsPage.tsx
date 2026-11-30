import { Navigate, useLocation, useParams } from "react-router-dom";
import { QUALIFICATION_WORKSPACE_ROUTE } from "@/lib/qualification";

export default function QualificationsRedirect() {
  const { id } = useParams<{ id?: string }>();
  const { search, hash } = useLocation();
  const params = new URLSearchParams(search);
  if (id) {
    params.set("enrolment", id);
    if (!params.has("tab")) params.set("tab", "details");
  }
  const query = params.toString();
  return <Navigate to={{ pathname: QUALIFICATION_WORKSPACE_ROUTE, search: query ? `?${query}` : "", hash }} replace />;
}
