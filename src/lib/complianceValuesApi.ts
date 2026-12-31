// COMPLIANCE-VALUES (owner 2026-12-31): reading and changing the compliance values (Compliance › Rules). The database decides who may
// change one and refuses a value looser than the law.
// rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps; the database checks who may change a value and the law's limit (fixed rules COMPLIANCE-VALUES); no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";
import type { ComplianceValue } from "@/lib/complianceValues";

export async function complianceValues(): Promise<ComplianceValue[]> {
  const r = await supabase.from("compliance_settings")
    .select("key,label,area,value_type,value,default_value,unit,help,needs_verification,verified_at,updated_at,limit_kind,limit_value,source,source_url").order("area").order("label");
  // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value.
  if (r.error) throw new Error(/default_value|limit_kind/.test(r.error.message) ? "These values need a database update that is not applied yet." : r.error.message);
  return (r.data ?? []) as ComplianceValue[];
}
const fail = (e: { message: string } | null) => { if (e) throw new Error(e.message); };
export async function setComplianceValue(key: string, value: unknown, verified: boolean | null): Promise<void> {
  fail((await supabase.rpc("compliance_setting_set", { p_key: key, p_value: value, p_verified: verified })).error);
}
export async function resetComplianceValue(key: string): Promise<void> { fail((await supabase.rpc("compliance_setting_reset", { p_key: key })).error); }
