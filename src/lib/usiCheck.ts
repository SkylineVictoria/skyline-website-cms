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

/* USI-REGISTRY-NAME (owner 2026-12-08): the name as on the USI account (typed, or the Registry's from Find). */
export interface UsiNameDraft { first: string; family: string; single: string; only: boolean }
type NameLike = { firstName?: string; familyName?: string; singleName?: string } | null | undefined;
const t = (x: unknown) => String(x ?? "").replace(/\s+/g, " ").trim();

/** "Reiel Draz", or the single name. */
export const usiNameText = (n: NameLike) => n ? (n.singleName ? t(n.singleName) : [n.firstName, n.familyName].map(t).filter(Boolean).join(" ")) : "";

/** The fields' starting values: the saved USI name, else the application's first name and surname (the middle name is not checked). */
export function usiNameDraft(saved: NameLike, legal: { first_name?: string; last_name?: string }): UsiNameDraft {
  if (saved?.singleName) return { first: "", family: "", single: t(saved.singleName), only: true };
  if (saved?.firstName || saved?.familyName) return { first: t(saved.firstName), family: t(saved.familyName), single: "", only: false };
  const first = t(legal.first_name), last = t(legal.last_name);
  return first && last ? { first, family: last, single: "", only: false } : { first: "", family: "", single: last || first, only: true };
}

/** The draft as the name to save (empty fields left out). */
export const usiDraftName = (d: UsiNameDraft): { firstName?: string; familyName?: string; singleName?: string } =>
  d.only ? (t(d.single) ? { singleName: t(d.single) } : {}) : { ...(t(d.first) ? { firstName: t(d.first) } : {}), ...(t(d.family) ? { familyName: t(d.family) } : {}) };

/** Same name (case and spacing as typed matter to the Registry, so only surrounding / repeated spaces are ignored). */
export const sameUsiName = (a: NameLike, b: NameLike) => usiNameText(a) === usiNameText(b) && !!a?.singleName === !!b?.singleName;

/** What is missing before the draft can be saved ("" when it can). */
export function usiDraftProblem(d: UsiNameDraft): string {
  if (d.only) return t(d.single) ? "" : "Enter the name as on the USI account.";
  return t(d.first) && t(d.family) ? "" : "Enter both the first name and the family name, or tick \"Only one name\".";
}

/* USI-NAME-RETRY (owner 2026-12-08): Verify matched after changing the name with the student's own words (first word of the first name,
 * first and family name swapped, the family name's hyphen / space variant, or the Registry's name from Find). */
export interface UsiOwnName { firstName: string; middleName: string; familyName: string }
export interface UsiNameMatch {
  // USI-NAME-AUTO (owner 2026-12-08): usi_name = matched through "Name as on the USI account" (typed or Find's), the other given names to Middle name.
  pattern: "registry" | "first_word" | "swapped" | "family_variant" | "usi_name"; from: UsiOwnName; to: UsiOwnName;
  applied?: boolean; appliedAt?: string; appliedByName?: string; undoneAt?: string; undoneByName?: string; via?: string;
}
const words = (x: unknown) => t(x).split(" ").filter(Boolean);
const fullName = (n: UsiOwnName) => [n.firstName, n.middleName, n.familyName].map(t).filter(Boolean).join(" ");
const movedToMiddle = (m: UsiNameMatch) => { const before = words(m.from.middleName); return words(m.to.middleName).filter((w) => !before.includes(w)).join(" "); };

/** "Verified. First name updated to HIMANI; GIRISHKUMAR moved to Middle name." (the name was updated). */
export function usiNameMatchNote(m: UsiNameMatch): string {
  const out: string[] = [];
  if (t(m.to.firstName) !== t(m.from.firstName)) out.push(`First name updated to ${t(m.to.firstName)}`);
  const moved = movedToMiddle(m);
  if (moved) out.push(`${moved} moved to Middle name`);
  if (t(m.to.familyName) !== t(m.from.familyName)) out.push(`Family name updated to ${t(m.to.familyName)}`);
  return `Verified. ${out.join("; ")}.`;
}
/** "Verified with first name HIMANI. GIRISHKUMAR is treated as a middle name." (the name is not updated, e.g. after Undo). */
export function usiNameMatchPendingNote(m: UsiNameMatch): string {
  const used: string[] = [];
  if (t(m.to.firstName) !== t(m.from.firstName)) used.push(`first name ${t(m.to.firstName)}`);
  if (t(m.to.familyName) !== t(m.from.familyName)) used.push(`family name ${t(m.to.familyName)}`);
  const moved = movedToMiddle(m);
  return `Verified with ${used.join(" and ") || "the name on the USI account"}.${moved ? ` ${moved} ${words(moved).length > 1 ? "are treated as middle names" : "is treated as a middle name"}.` : ""}`;
}
/** "Undone: the name is HIMANI GIRISHKUMAR PATEL again." */
export const usiNameMatchUndoneNote = (m: UsiNameMatch) => `Undone: the name is ${fullName(m.from)} again.`;
