// USI-MISMATCH-DETAIL (owner 2026-12-08): what one USI check compared, in words. Pure (no Supabase client), so the offline tests load it.
import type { Match, UsiSent, UsiState } from "@/lib/usi";

export const USI_CHECK_FIELDS: { key: keyof UsiSent; label: string }[] = [
  { key: "firstName", label: "First name" },
  { key: "familyName", label: "Family name" },
  { key: "singleName", label: "Single name" },
  { key: "dateOfBirth", label: "Date of birth" },
];
const auDate = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); return m ? `${m[3]}/${m[2]}/${m[1]}` : iso; };

export interface UsiCheckedField { key: keyof UsiSent; label: string; value: string; match: Match }

/** The fields the check compared: the ones sent (or, for a check from before the values were kept, the ones the Registry answered). */
export function usiCheckedFields(matches: UsiState["matches"], sent: UsiSent | null | undefined): UsiCheckedField[] {
  return USI_CHECK_FIELDS.filter((f) => (sent ? sent[f.key] != null : matches[f.key] != null))
    .map((f) => ({ ...f, value: sent?.[f.key] ? (f.key === "dateOfBirth" ? auDate(String(sent[f.key])) : String(sent[f.key])) : "", match: matches[f.key] ?? null }));
}

/** "The USI exists, but the family name doesn't match. Check the spelling exactly as on the student's USI account (usi.gov.au), then press Verify again." */
export function usiMismatchText(fields: UsiCheckedField[], isStudent: boolean): string {
  const failed = fields.filter((f) => f.match === "NoMatch").map((f) => f.label.toLowerCase());
  const list = failed.length <= 1 ? failed[0] ?? "details" : `${failed.slice(0, -1).join(", ")} and ${failed[failed.length - 1]}`;
  return `The USI exists, but the ${list} ${failed.length > 1 ? "don't" : "doesn't"} match. Check the spelling exactly as on ${isStudent ? "your" : "the student's"} USI account (usi.gov.au), then press Verify again.`;
}

/** The Registry's name rules, shown under a name that did not match. */
export const USI_NAME_HINTS = [
  "The USI Registry compares names exactly, including hyphens, apostrophes and spaces.",
  "Middle names aren't checked: the given name should be the first given name only (any other given names go in Middle name).",
  "A student with only one name uses Single name on their USI account.",
];
