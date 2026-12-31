// COMPLIANCE-VALUES / COMPLIANCE-VALUES-TABLE (owner 2026-12-31): reading and changing the compliance values (Compliance › Rules). The
// database decides who may change one, refuses a value looser than the law, and refuses to remove a value that is still needed.
// rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps; the database checks who may change a value and the legal limit (fixed rules COMPLIANCE-VALUES); no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";
import type { ValuesList } from "@/lib/complianceValues";

const fail = (e: { message: string } | null) => { if (e) throw new Error(e.message); };
export async function complianceValuesList(): Promise<ValuesList> {
  const r = await supabase.rpc("compliance_values_list");
  if (r.error) throw new Error(/compliance_values_list/.test(r.error.message) ? "These values need a database update that is not applied yet." : r.error.message);
  return r.data as ValuesList;
}
export async function setComplianceValue(key: string, value: unknown, verified: boolean | null): Promise<void> {
  fail((await supabase.rpc("compliance_setting_set", { p_key: key, p_value: value, p_verified: verified })).error);
}
export async function resetComplianceValue(key: string): Promise<void> { fail((await supabase.rpc("compliance_setting_reset", { p_key: key })).error); }
// rule-policy: technical compliance-values-table 2026-12-31 owner (COMPLIANCE-VALUES-TABLE): display and steps of the compliance values table; the database decides what may be removed; no configurable value.
export async function linkValuePolicy(key: string, policy: string, on: boolean): Promise<void> { fail((await supabase.rpc("compliance_setting_policy_set", { p_key: key, p_policy: policy, p_on: on })).error); }
export async function removeComplianceValue(key: string): Promise<void> { fail((await supabase.rpc("compliance_setting_delete", { p_key: key })).error); }
export async function restoreComplianceValue(key: string): Promise<void> { fail((await supabase.rpc("compliance_setting_restore", { p_key: key })).error); }
