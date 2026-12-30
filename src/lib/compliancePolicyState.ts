/**
 * COMPLIANCE-MODULE section 2 (owner 2026-12-23): Compliance › Policies. The register's state per policy (pure, tested offline in
 * scripts/test-staff-registration.ts); the database calls are in compliancePolicies.ts. No network here.
 */

import { rtoZone } from "./brandText";
export type VersionState = "draft" | "awaiting" | "current" | "superseded";
export interface PolicyVersion {
  id: string; policy_id: string; version_no: number; state: VersionState; file_path: string | null; file_name: string | null; file_mime: string | null;
  file_size: number | null; change_summary: string | null; sent_at: string | null; returned_note: string | null; approver_name: string | null;
  approved_at: string | null; approved_on: string | null; created_at: string;
}
export interface Policy {
  id: string; slug: string; title: string; area: string | null; owner_user: string | null; owner_name: string | null; review_months: number;
  website_url: string | null; source_document_id: string | null; standards: string[]; retired_at: string | null; retired_reason: string | null;
  replaced_by: string | null; created_at: string;
}
export interface PolicyEvent { id: number; policy_id: string; version_id: string | null; action: string; note: string | null; by_name: string | null; at: string }

// rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): the states a policy shows; due soon = 30 days before the review date; no configurable value.
export type PolicyState = "current" | "due" | "overdue" | "draft" | "awaiting" | "retired";
export const POLICY_STATE: Record<PolicyState, { label: string; chip: string }> = {
  current: { label: "Current", chip: "bg-emerald-100 text-emerald-800" },
  due: { label: "Due soon", chip: "bg-amber-100 text-amber-800" },
  overdue: { label: "Overdue", chip: "bg-red-100 text-red-800" },
  draft: { label: "Draft", chip: "bg-background-100 text-foreground-700" },
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
  awaiting: { label: "Awaiting approval", chip: "bg-sky-100 text-sky-800" },
  retired: { label: "Retired", chip: "bg-background-200 text-foreground-600" },
};

// rule-policy: regulatory compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): source standards a policy can name (Outcome Standards 2025 quality areas, National Code 2018 Standards 1-11, laws); source https://www.legislation.gov.au/F2017L01182/latest/text; no configurable value.
export const STANDARDS: [string, string][] = [
  ["qa1", "Outcome Standards QA1 Training and assessment"], ["qa2", "Outcome Standards QA2 Student support"], ["qa3", "Outcome Standards QA3 Workforce"],
  ["qa4", "Outcome Standards QA4 Governance"],
  ...Array.from({ length: 11 }, (_, i) => [`nc${i + 1}`, `National Code 2018 Standard ${i + 1}`] as [string, string]),
  ["cr2025", "Compliance Requirements 2025"], ["esos", "ESOS Act 2000"], ["privacy", "Privacy Act 1988"],
];
// rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): the areas a policy can sit under; no configurable value.
export const POLICY_AREAS: [string, string][] = [["qa1", "QA1 Training and assessment"], ["qa2", "QA2 Student support"], ["qa3", "QA3 Workforce"], ["qa4", "QA4 Governance"], ["cricos", "CRICOS"], ["req", "Registration, reporting and law"]];

const addMonths = (iso: string, months: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
};
// rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

/** Today in Melbourne, yyyy-mm-dd. */
export const melToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: rtoZone(), year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

export interface PolicyRow extends Policy { state: PolicyState; current: PolicyVersion | null; open: PolicyVersion | null; nextReview: string | null; versions: PolicyVersion[] }

/** A policy's state: retired; else from its current version's review date (overdue / due soon within the due-soon days, 30 by default / current); else its open version. */
export function policyRow(p: Policy, versions: PolicyVersion[], today: string, soonDays = 30): PolicyRow {
  const mine = versions.filter((v) => v.policy_id === p.id).sort((a, b) => b.version_no - a.version_no);
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
  const current = mine.find((v) => v.state === "current") ?? null;
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
  const open = mine.find((v) => v.state === "draft" || v.state === "awaiting") ?? null;
  const nextReview = current?.approved_on ? addMonths(current.approved_on, p.review_months) : null;
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
  const state: PolicyState = p.retired_at ? "retired"
    // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
    : nextReview ? (nextReview < today ? "overdue" : nextReview <= addDays(today, soonDays) ? "due" : "current")
    : open?.state === "awaiting" ? "awaiting" : "draft";
  return { ...p, state, current, open, nextReview, versions: mine };
}

// rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): a policy file is a PDF or Word file of at most 10 MB; no configurable value.
export const POLICY_FILE_TYPES = ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"];
export const POLICY_FILE_MAX = 10 * 1024 * 1024;
export function policyFileProblem(f: { type: string; size: number }): string | null {
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
  if (!POLICY_FILE_TYPES.includes(f.type)) return "Choose a PDF or Word (.docx) file.";
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
  if (f.size > POLICY_FILE_MAX) return "The file is larger than 10 MB.";
  return null;
}
