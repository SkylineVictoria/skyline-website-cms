// POLICY-LINK (owner 2026-12-29): what the Compliance register and Document Studio know about each other's policies (public.compliance_policy_studio).
// rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); display only, the server decides.
import { supabase } from "@/pages/admin/lib/supabase";

// rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
export interface StudioLink { item: string; name: string; status: string; number: string | null; published_at: string | null; authority: "studio" | "file" | null; conflict: boolean }
export interface PolicyStudioState { by_policy: Record<string, StudioLink>; by_item: Record<string, { policy: string; title: string; slug: string; owner: string | null; review_months: number; next_review: string | null; on_website: boolean; retired: boolean; approved_on: string | null; approver: string | null }>; free: Array<{ item: string; name: string }> }
export async function loadPolicyStudio(): Promise<PolicyStudioState> {
  // rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
  const { data, error } = await supabase.rpc("compliance_policy_studio", { p_action: "state", p: {} });
  if (error) throw new Error(error.message);
  return data as PolicyStudioState;
}
