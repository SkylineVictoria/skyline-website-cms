// AGENCY-BRANCHES (owner 2026-12-18): an agency's branches (one Head Office made from its business address, more added by its Global
// Admin or a SLIT admin) and the branch each consultant belongs to. Reads go through RLS (the agency's own branches; SLIT staff all);
// changes go through agency_branch_save / agent_branch_set, which check who may make them.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataVersion } from "@/lib/liveData";

export interface AgencyBranch {
  id: string; agencyId: string; name: string; street: string; suburb: string; state: string; postcode: string; country: string;
  address: string; phone: string; email: string; isHeadOffice: boolean; isActive: boolean;
}

const s = (v: unknown) => (typeof v === "string" ? v : "");
const fromRow = (r: Record<string, unknown>): AgencyBranch => ({
  id: s(r.id), agencyId: s(r.agency_id), name: s(r.name), street: s(r.street), suburb: s(r.suburb), state: s(r.state), postcode: s(r.postcode),
  country: s(r.country), address: s(r.address), phone: s(r.phone), email: s(r.email), isHeadOffice: r.is_head_office === true, isActive: r.is_active !== false,
});

/** The address of a branch on one line. */
export const branchAddress = (b: AgencyBranch) =>
  [b.street, [b.suburb, b.state, b.postcode].filter(Boolean).join(" ")].filter(Boolean).join(", ") || b.address;

/** The branches of one agency (or, with no agency, every branch the signed-in user may read), Head Office first. */
export function useAgencyBranches(agencyId?: string | null): { branches: AgencyBranch[] | null; error: string; reload: () => void } {
  const [branches, setBranches] = useState<AgencyBranch[] | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const version = useDataVersion();
  useEffect(() => {
    let live = true;
    let q = supabase.from("agency_branches").select("*").order("is_head_office", { ascending: false }).order("name");
    if (agencyId) q = q.eq("agency_id", agencyId);
    void q.then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError("We could not load the branches."); return; }
      setError(""); setBranches(((data ?? []) as Record<string, unknown>[]).map(fromRow));
    });
    return () => { live = false; };
  }, [agencyId, version, tick]);
  return { branches, error, reload: useCallback(() => setTick((t) => t + 1), []) };
}

/** Which branch each consultant (agents row) is in. */
export async function consultantBranches(agentIds: string[]): Promise<Record<string, string>> {
  if (!agentIds.length) return {};
  const { data } = await supabase.from("agents").select("id, branch_id").in("id", agentIds);
  return Object.fromEntries(((data ?? []) as { id: string; branch_id: string | null }[]).map((r) => [r.id, r.branch_id ?? ""]));
}

/** BRANCH-ADMIN: which consultants (agents rows) are Branch Admin of their branch. */
export async function consultantBranchAdmins(agentIds: string[]): Promise<Set<string>> {
  if (!agentIds.length) return new Set();
  const { data } = await supabase.from("agents").select("id, branch_admin").in("id", agentIds).eq("branch_admin", true);
  return new Set(((data ?? []) as { id: string }[]).map((r) => r.id));
}

export async function saveBranch(branchId: string | null, agencyId: string | null, data: Record<string, unknown>): Promise<string> {
  const { data: id, error } = await supabase.rpc("agency_branch_save", { p_branch: branchId, p_agency: agencyId, p_data: data });
  if (error) throw new Error(error.message || "The branch could not be saved.");
  return String(id);
}

export async function setConsultantBranch(agentId: string, branchId: string): Promise<void> {
  const { error } = await supabase.rpc("agent_branch_set", { p_agent: agentId, p_branch: branchId });
  if (error) throw new Error(error.message || "The consultant could not be moved.");
}

/** The branch an application was made in (its consultant's branch), for the Agency › Branch › Consultant line. */
/** BRANCH-ADMIN (owner 2026-12-21): the Global Admin or a SLIT admin makes a consultant Branch Admin of their branch, or ends it. */
export async function setBranchAdmin(agentId: string, on: boolean): Promise<void> {
  // rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): Branch Admin screens and checks; no configurable value.
  const { error } = await supabase.rpc("agent_branch_admin_set", { p_agent: agentId, p_on: on });
  if (error) throw new Error(error.message || "The Branch Admin could not be changed.");
}

export function useApplicationBranch(applicationId: string | null | undefined): string {
  const [name, setName] = useState("");
  const version = useDataVersion();
  useEffect(() => {
    let live = true;
    if (!applicationId) { setName(""); return; }
    void supabase.from("enrollment_applications").select("branch_id, agency_branches(name)").eq("id", applicationId).maybeSingle()
      .then(({ data }) => {
        const b = (data as { agency_branches?: { name?: string } | { name?: string }[] | null } | null)?.agency_branches;
        if (live) setName(String((Array.isArray(b) ? b[0]?.name : b?.name) ?? ""));
      });
    return () => { live = false; };
  }, [applicationId, version]);
  return name;
}
