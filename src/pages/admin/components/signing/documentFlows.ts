import { isStudentLetterCategory } from "@/lib/offerLetters";
import type { SigningTemplate } from "@/lib/signingApi";
import { isTemplateType } from "../../../../../supabase/functions/_shared/hr-template";

// DOC-FLOWS-COLUMN (owner 2026-12-24: "Show column also with link which flow is dependent on this doc so show how many flow count and it
// must take u to that flow so user knows where is that flow before change"): the flows that make documents from a template, each with the
// screen it lives on. The database lists the connections (signing_template_flows: default document, payment plans, units); the kinds of
// document that a flow picks by category are added here. rules-register: DOC-FLOWS-COLUMN (fixedRules.ts)
// DOC-VERSION-MINOR-MAJOR (owner 2026-12-24): versions read major.minor (same details = minor, changed details = major; set in the database).
// rule-policy: technical doc-flows-column 2026-12-24 owner (DOC-FLOWS-COLUMN): display of the flows a document feeds, with links; no configurable value.
export interface FlowLink { kind: string; label: string; link: string | null }

// rule-policy: technical doc-flows-column 2026-12-24 owner (DOC-FLOWS-COLUMN): the flows a document feeds; read-only display, no configurable value.
export function documentFlowLinks(t: Pick<SigningTemplate, "category" | "status" | "system_key">, connections: FlowLink[] | undefined): FlowLink[] {
  const flows = [...(connections ?? [])];
  // rule-policy: technical doc-flows-column 2026-12-24 owner (DOC-FLOWS-COLUMN): display of the flows a document feeds, with links; no configurable value.
  if (t.status === "active" && isStudentLetterCategory(t.category)) flows.push({ kind: "student_letters", label: "Student offer letters are made from it", link: "/admin/applications" });
  // rule-policy: technical doc-flows-column 2026-12-24 owner (DOC-FLOWS-COLUMN): display of the flows a document feeds, with links; no configurable value.
  if (t.status === "active" && isTemplateType(t.category)) flows.push({ kind: "staff_letters", label: "Staff letters and emails are made from it", link: "/admin/staff/candidates" });
  if (t.system_key) flows.push({ kind: "agent_onboarding", label: "Agent onboarding sends it to every new agent", link: "/admin/agencies" });
  const seen = new Set<string>();
  return flows.filter((f) => (seen.has(f.label) ? false : (seen.add(f.label), true)));
}

type Versioned = { version: number; version_major?: number | null; version_minor?: number | null };
/** "v2.1": the major and minor version of a document (an old version without them reads <version>.0). */
// rule-policy: technical doc-flows-column 2026-12-24 owner (DOC-FLOWS-COLUMN): the flows a document feeds; read-only display, no configurable value.
export const versionLabel = (t: Versioned) => `v${t.version_major ?? t.version}.${t.version_minor ?? 0}`;
/** The label the next version gets: a minor step when it fills the same details, a major step when they change. */
// rule-policy: technical doc-version-minor-major 2026-12-24 owner (DOC-VERSION-MINOR-MAJOR): same details = minor version, changed details = major version; no configurable value.
export const nextVersionLabel = (t: Versioned, sameDetails: boolean) =>
  sameDetails ? `v${t.version_major ?? t.version}.${(t.version_minor ?? 0) + 1}` : `v${(t.version_major ?? t.version) + 1}.0`;

// rules-register: PRINTED-VERSION (fixedRules.ts)
/** The number the next version prints (PRINTED-VERSION): "6.1". */
export const nextNumber = (t: Versioned, sameDetails: boolean) => nextVersionLabel(t, sameDetails).slice(1);

/** "agreement.end_date" -> "Agreement · End date": the label of a variable the list does not name. */
export const prettyKey = (key: string) => key.split(".").map((part) => part.replace(/_/g, " ")).map((part, i, all) => (i === 0 && all.length > 1 ? part.charAt(0).toUpperCase() + part.slice(1) : part.charAt(0).toUpperCase() + part.slice(1))).join(" · ");
