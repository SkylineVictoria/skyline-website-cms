// STUDIO-COMPLIANCE (owner 2026-12-26): the Regulatory Register and the compliance matrix of Document Studio (public.studio_compliance,
// migration 20261226350000). Sources and requirements are entered and verified by people; nothing here is written by AI.
// rule-policy: technical studio-compliance 2026-12-26 owner (STUDIO-COMPLIANCE): the register and matrix as the server enforces them (fixed rules STUDIO-COMPLIANCE); no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";
import type { StudioKind } from "@/lib/studioApi";

export type Verification = "verified" | "verification_required" | "failed";
export type MatrixStatus = "verified" | "requires_review" | "missing" | "conflicting" | "not_applicable" | "source_verification_required";
// rule-policy: technical studio-workflows 2026-12-26 owner (STUDIO-WORKFLOWS): Document Studio screens for workflows, the page check and the wizard (fixed rules STUDIO-WORKFLOWS, REGULATORY-WATCH, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value.
export interface RegSource { id: string; title: string; identifier: string; kind: string; jurisdiction: string; source_url: string; status: "active" | "retired"; last_checked_at?: string | null; page_changed_at?: string | null; last_read_ok?: boolean | null }
export interface RegVersion { id: string; source_id: string; version_label: string; version_url: string; effective_from: string | null; superseded_on: string | null; verification: Verification; verified_at: string | null; verify_note: string; created_at: string }
export interface Applicability { doc_types?: string[]; student_type?: "international" | "domestic"; cricos?: boolean; under_18?: boolean; department?: string }
export interface RegRequirement { id: string; source_id: string; source_version_id: string; clause_ref: string; title: string; summary: string; obligation: "mandatory" | "guidance"; applicability: Applicability; status: "active" | "retired" }
export interface RegLink { requirement_id: string; item_id: string; note: string }
export interface MatrixRow {
  requirement: string; title: string; clause_ref: string; summary: string; obligation: "mandatory" | "guidance";
  source_title: string; source_url: string; source_version: string; source_version_label: string; source_verification: Verification; effective_from: string | null;
  reason: string; status: MatrixStatus; stale: boolean;
  policies: Array<{ item: string; name: string; kind: StudioKind; version: string | null; number: string | null }>;
  row: { status: MatrixStatus; section: string; decision: string; outstanding: string; decided_by: string; decided_at: string; policy_item: string | null } | null;
}
export interface Matrix { rows: MatrixRow[]; context: Record<string, unknown>; doc_type: string; required: boolean }

// rule-policy: technical studio-compliance 2026-12-26 owner (STUDIO-COMPLIANCE): the names of the compliance statuses; display only.
export const STATUS_LABEL: Record<MatrixStatus, { label: string; tone: string }> = {
  verified: { label: "Verified", tone: "bg-green-100 text-green-900" },
  requires_review: { label: "Requires review", tone: "bg-amber-100 text-amber-900" },
  missing: { label: "Missing", tone: "bg-red-100 text-red-900" },
  conflicting: { label: "Conflicting", tone: "bg-red-100 text-red-900" },
  not_applicable: { label: "Not applicable", tone: "bg-background-200 text-foreground-700" },
  source_verification_required: { label: "Source verification required", tone: "bg-amber-100 text-amber-900" },
};
export const VERIFY_LABEL: Record<Verification, string> = { verified: "Verified", verification_required: "Verification required", failed: "Verification failed" };
export const SOURCE_KINDS: Record<string, string> = { act: "Act", legislative_instrument: "Legislative instrument", standard: "Standard", guidance: "Guidance", other: "Other" };
/** A row still stops publication: a mandatory requirement without a current Verified / Not applicable decision. */
export const blocks = (r: MatrixRow) => r.obligation === "mandatory" && r.status !== "verified" && r.status !== "not_applicable";

export async function compliance<T = Record<string, unknown>>(action: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc("studio_compliance", { p_action: action, p_args: args });
  if (error) throw new Error(error.message || "That did not work. Please try again.");
  return data as T;
}
export async function loadRegister(): Promise<{ sources: RegSource[]; versions: RegVersion[]; requirements: RegRequirement[]; links: RegLink[] }> {
  const [s, v, q, l] = await Promise.all([
    supabase.from("regulatory_sources").select("*").order("title"),
    supabase.from("regulatory_source_versions").select("*").order("created_at", { ascending: false }),
    supabase.from("regulatory_requirements").select("*").order("clause_ref"),
    supabase.from("regulatory_policy_links").select("requirement_id, item_id, note"),
  ]);
  const bad = s.error ?? v.error ?? q.error ?? l.error;
  if (bad) throw new Error(bad.message || "The Regulatory Register could not be loaded.");
  return { sources: (s.data ?? []) as RegSource[], versions: (v.data ?? []) as RegVersion[], requirements: (q.data ?? []) as RegRequirement[], links: (l.data ?? []) as RegLink[] };
}
/** In plain words, when a requirement applies. */
export function applicabilityText(a: Applicability): string {
  const parts = [a.doc_types?.length ? a.doc_types.join(" / ") : "", a.student_type === "international" ? "overseas students" : a.student_type === "domestic" ? "domestic students" : "",
    a.cricos === true ? "CRICOS courses" : "", a.under_18 === true ? "students under 18" : "", a.department ?? ""].filter(Boolean);
  return parts.length ? parts.join(", ") : "Every document";
}
