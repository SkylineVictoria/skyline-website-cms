// The cms-admin-users Edge Function: logins of Admins and Editors are made and removed through the official Supabase Auth Admin API there.
// rule-policy: technical staff-users 2026-12-24 owner (STAFF-USERS): moved from UsersPage unchanged; no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";

export interface AdminUsersAnswer { ok: boolean; error?: string; data?: Record<string, unknown> | null; body?: unknown }
export async function callAdminUsers(body: Record<string, unknown>): Promise<AdminUsersAnswer> {
  const { data, error } = await supabase.functions.invoke("cms-admin-users", { body });
  if (error) {
    let message = error.message || "Request failed.", answer: unknown = null;
    try {
      const context = (error as { context?: Response }).context;
      if (context && typeof context.json === "function") { answer = await context.json(); const said = (answer as { error?: string } | null)?.error; if (said) message = said; }
    } catch { /* keep the general message */ }
    return { ok: false, error: message, data: null, body: answer };
  }
  const payload = (data ?? null) as Record<string, unknown> | null;
  return payload && typeof payload.error === "string" ? { ok: false, error: payload.error, data: null } : { ok: true, data: payload };
}
