import { Navigate, useLocation, useParams } from "react-router-dom";

/** AGENCY-RENAME (owner 2026-12-18): old addresses keep working. /admin/businesses(/:id) open /admin/agencies(/:id) and
 *  /admin/agents(/:id) open /admin/consultants(/:id), with the same tab and filters. */
export default function AgencyRedirect({ base = "/admin/agencies" }: { base?: string }) {
  const { id = "" } = useParams();
  const { search, hash } = useLocation();
  return <Navigate to={`${id ? `${base}/${id}` : base}${search}${hash}`} replace />;
}
