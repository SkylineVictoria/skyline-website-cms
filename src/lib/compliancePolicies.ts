/**
 * COMPLIANCE-MODULE section 2 (owner 2026-12-23): Compliance › Policies, the calls to the database (migration 20261223190000_compliance_policies).
 * States, standards and file limits: compliancePolicyState.ts.
 */
import { supabase } from "@/pages/admin/lib/supabase";
import { melToday, policyFileProblem, policyRow, type Policy, type PolicyEvent, type PolicyRow, type PolicyVersion } from "@/lib/compliancePolicyState";
export * from "@/lib/compliancePolicyState";

export async function loadPolicies(soonDays?: number): Promise<{ rows: PolicyRow[]; events: PolicyEvent[] }> {
  const [p, v, e] = await Promise.all([
    supabase.from("compliance_policies").select("*").order("title"),
    supabase.from("compliance_policy_versions").select("id,policy_id,version_no,state,file_path,file_name,file_mime,file_size,change_summary,sent_at,returned_note,approver_name,approved_at,approved_on,created_at"),
    // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
    supabase.from("compliance_policy_events").select("id,policy_id,version_id,action,note,by_name,at").order("at", { ascending: false }).limit(2000),
  ]);
  const err = p.error ?? v.error ?? e.error;
  if (err) throw new Error(err.message || "The policies could not be loaded.");
  const today = melToday();
  return { rows: (p.data as Policy[]).map((x) => policyRow(x, v.data as PolicyVersion[], today, soonDays)), events: e.data as PolicyEvent[] };
}

const call = async <T,>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message || "That could not be saved.");
  return data as T;
};
export interface PolicyInput { id?: string; title: string; area: string; ownerUser: string | null; ownerName: string; reviewMonths: number; websiteUrl: string; standards: string[]; changeSummary?: string }
// rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
export const savePolicy = (p: PolicyInput) => call<string>("compliance_policy_save", { p });
// rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
export const setDraft = (version: string, filePath: string | null, summary: string) => call<void>("compliance_policy_draft_set", { p_version: version, p_file_path: filePath, p_change_summary: summary });
// rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
export const sendForApproval = (version: string) => call<void>("compliance_policy_send", { p_version: version });
// rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
export const returnPolicy = (version: string, note: string) => call<void>("compliance_policy_return", { p_version: version, p_note: note });
// rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
export const approvePolicy = (version: string, signature: string | null) => call<unknown>("compliance_policy_approve", { p_version: version, p_signature: signature });
/** The website copy of a current version (public bucket, same path). Already there = fine. */
export async function publishPolicyFile(path: string): Promise<void> {
  const blob = await policyFileBlob(path);
  const { error } = await supabase.storage.from("compliance-policies-public").upload(path, blob, { contentType: blob.type || undefined, upsert: false });
  if (error && !/exist|duplicate/i.test(error.message)) throw new Error("Approved, but the website copy could not be made. Use Put on the website.");
}
/** Policies whose current version has no website copy yet. */
export async function unpublishedPolicies(): Promise<string[]> {
  const { data } = await supabase.rpc("compliance_policy_unpublished");
  return (data as string[] | null) ?? [];
}
// rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
export const startReview = (policy: string) => call<string>("compliance_policy_start_review", { p_policy: policy });
// rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
export const retirePolicy = (policy: string, reason: string, replacedBy: string | null) => call<void>("compliance_policy_retire", { p_policy: policy, p_reason: reason, p_replaced_by: replacedBy });

/** Uploads into the draft's folder; the name is made safe and unique. Returns the stored path. */
export async function uploadPolicyFile(policyId: string, versionId: string, file: File): Promise<string> {
  const problem = policyFileProblem(file);
  if (problem) throw new Error(problem);
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
  const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+/, "").slice(-120) || "policy.pdf";
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
  const path = `${policyId}/${versionId}/${Date.now()}-${safe}`;
  const { error } = await supabase.storage.from("compliance-policies").upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw new Error(error.message || "The file could not be uploaded.");
  return path;
}
export async function policyFileBlob(path: string): Promise<Blob> {
  const { data, error } = await supabase.storage.from("compliance-policies").download(path);
  if (error || !data) throw new Error("The file could not be opened.");
  return data;
}

export interface StaffOption { userId: string; name: string }
export async function staffOptions(): Promise<StaffOption[]> {
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
  const { data } = await supabase.from("cms_users").select("auth_user_id,name,email,status").eq("status", "Active").order("name");
  return ((data ?? []) as { auth_user_id: string | null; name: string | null; email: string }[])
    .filter((u) => u.auth_user_id).map((u) => ({ userId: u.auth_user_id as string, name: u.name?.trim() || u.email }));
}
export async function mySavedSignature(): Promise<string | null> {
  const { data } = await supabase.rpc("asm_my_signature");
  return ((data as { signaturePng?: string | null } | null)?.signaturePng) ?? null;
}
