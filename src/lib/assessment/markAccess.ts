/**
 * MARK-FROM-ADMIN (owner 2026-12-02): who may open an attempt in marking (/staff/assessments/attempts/:id). The server rule is kept:
 * asm_trainer needs an active HR staff profile ("Only active staff can assess"), the profile must be a trainer or named assessor on the
 * assignment, and marking, assessor sign-off and the unit result are recorded against that signed-in staff member (marked_by = their
 * login, the unit outcome's signed_staff_id = their staff profile). Switch view refuses all of it (admin_view_block), so the student is
 * never recorded as the marker. This only decides what the screens offer: a link, or the reason there is none.
 */
import { supabase } from "@/pages/admin/lib/supabase";
import { requestWebsiteDomain } from "@/lib/tenantHost";
import { readMarkAccess, type MarkAccess } from "@/lib/assessment/markAccessRules";

export { NO_STAFF_PROFILE, markingPath, readMarkAccess, type MarkAccess } from "@/lib/assessment/markAccessRules";

/** Whether the signed-in person can mark this attempt. */
export async function markAccess(attemptId: string): Promise<MarkAccess> {
  const { data, error } = await supabase.rpc("asm_trainer", { p_action: "attempt_get", p_data: { id: attemptId } });
  return readMarkAccess(error, data);
}

/**
 * The same check made with the admin's own kept session while Switch view is signed in as the student (the banner asks for the
 * admin, not for the person on screen). An expired kept token answers "unknown": the marking page checks again after Back to admin.
 */
export async function markAccessAs(attemptId: string, accessToken: string): Promise<MarkAccess> {
  const url = import.meta.env.VITE_PUBLIC_SUPABASE_URL as string;
  const anon = import.meta.env.VITE_PUBLIC_SUPABASE_ANON_KEY as string;
  try {
    const headers: Record<string, string> = { apikey: anon, Authorization: `Bearer ${accessToken}`, "content-type": "application/json" };
    const domain = requestWebsiteDomain();
    if (domain) headers["x-tenant-domain"] = domain;
    const res = await fetch(`${url}/rest/v1/rpc/asm_trainer`, { method: "POST", headers, body: JSON.stringify({ p_action: "attempt_get", p_data: { id: attemptId } }) });
    const body = await res.json().catch(() => null);
    if (res.status === 401) return { kind: "unknown" };
    return res.ok ? readMarkAccess(null, body) : readMarkAccess({ message: body?.message ?? "" }, null);
  } catch { return { kind: "unknown" }; }
}
