// COMPLIANCE-VALUES (owner 2026-12-31: "create rules which admin can change and insert default values given by ASQA ... under Compliance, Rules
// tab"): the times and limits the compliance checks use, each with the regulator's default, the law it comes from and (where the law sets one)
// the limit. An Admin can make a value stricter, never looser than the law; the database refuses the rest. Pure helpers; the three calls are in complianceValuesApi.ts.
// rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display and steps; the database checks who may change a value and the law's limit (fixed rules COMPLIANCE-VALUES); no configurable value.

export interface ComplianceValue {
  // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value.
  key: string; label: string; area: string; value_type: "integer" | "number" | "boolean" | "text"; value: unknown; default_value: unknown;
  unit: string | null; help: string | null; needs_verification: boolean; verified_at: string | null; updated_at: string | null;
  // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value.
  limit_kind: "max" | "min" | null; limit_value: number | null; source: string | null; source_url: string | null;
  // COMPLIANCE-VALUES-TABLE: the policies that depend on it, why it cannot be removed (null = it can), and when it was removed
  policies: ValuePolicy[]; remove_block: string | null; removed_at: string | null; gate_rule: string | null;
  // COMPLIANCE-VALUES-WIRED: what reads the value, in plain words (null = no check reads it yet)
  used_by: string | null;
}
export interface ValuePolicy { id: string; title: string; retired?: boolean; /** POLICY-RULE-VARIABLES: a Document Studio policy that uses the value (its id is the Studio item) */ studio?: boolean }
export interface ValuesList { admin: boolean; values: ComplianceValue[]; policies: ValuePolicy[] }

/** A value as people read it: "10 working days", "80%", "permanent". */
export function valueText(v: Pick<ComplianceValue, "value_type" | "unit">, value: unknown): string {
  if (value === null || value === undefined || value === "") return "Not set";
  if (v.value_type === "boolean") return value ? "Yes" : "No";
  const unit = String(v.unit ?? "").split(" after")[0].split(" of ")[0].trim();
  if (v.value_type === "text") return String(value);
  return unit.startsWith("%") ? `${String(value)}%` : unit ? `${String(value)} ${unit}` : String(value);
}
/** What the law allows, in words; empty when the value is the college's own. */
export function limitText(v: ComplianceValue): string {
  if (!v.limit_kind || v.limit_value == null) return "";
  // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value.
  return v.limit_kind === "max" ? `At most ${valueText(v, v.limit_value)} by law: you can make it shorter` : `At least ${valueText(v, v.limit_value)} by law: you can make it longer`;
}
export const isDefault = (v: ComplianceValue) => JSON.stringify(v.value) === JSON.stringify(v.default_value);
/** Why a typed value cannot be saved, or "" when it can (the database checks again). */
export function valueProblem(v: ComplianceValue, typed: string): string {
  if (v.value_type === "text") return typed.trim() ? "" : "Enter a value.";
  if (v.value_type === "boolean") return "";
  const n = Number(typed);
  if (typed.trim() === "" || !Number.isFinite(n) || n < 0) return "Enter a number.";
  if (v.value_type === "integer" && !Number.isInteger(n)) return "Enter a whole number.";
  // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): the limit is the row's own, from the database; shown before saving; no configurable value.
  if (v.limit_kind === "max" && v.limit_value != null && (n > v.limit_value || n < 1)) return `The law allows at most ${valueText(v, v.limit_value)}. You can make it shorter, not longer.`;
  // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): the limit is the row's own, from the database; shown before saving; no configurable value.
  if (v.limit_kind === "min" && v.limit_value != null && n < v.limit_value) return `The law needs at least ${valueText(v, v.limit_value)}. You can make it longer, not shorter.`;
  return "";
}
