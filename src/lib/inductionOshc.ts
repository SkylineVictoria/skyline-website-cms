// INDUCTION-OSHC (owner 2026-12-09: "Health insurance (OSHC) with AI scanning, exactly like the passport"): the checks the induction
// dialog makes on the OSHC values read from the certificate and corrected by the student. Errors stop Continue; warnings are shown.
// The database checks the required values, the cover type, the dates and the certificate again (public.induction_submit).
// rule-policy: technical induction-oshc 2026-12-09 owner (INDUCTION-OSHC): required OSHC values, member = the student, not expired, covers the course; no configurable value.
import { oshcCoverType } from "../../supabase/functions/_shared/document-extraction/contract.ts";
import { sameName } from "./nameMatch.ts";

export interface OshcValues { provider: string; policyNumber: string; memberName: string; coverType: string; start: string; expiry: string }
export const OSHC_COVER_TYPES = ["Single", "Couple", "Family", "Single Parent Family"] as const;
export const OSHC_FIELD_LABELS: Record<keyof OshcValues, string> = {
  provider: "Provider", policyNumber: "Policy / membership number", memberName: "Member name", coverType: "Cover type", start: "Start date", expiry: "End / expiry date",
};
/** The extraction's field name for each value (the keys the document reader returns). */
export const OSHC_READ_KEYS: Record<keyof OshcValues, string> = {
  provider: "oshc_provider", policyNumber: "oshc_policy_number", memberName: "oshc_member_name", coverType: "oshc_cover_type", start: "oshc_cover_start", expiry: "oshc_expiry",
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (value: string) => ISO.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
const au = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** The cover type as the form offers it ("Single cover" -> "Single"), or "" when it is none of them. */
export function normaliseCoverType(raw: string): string {
  return raw.trim() ? oshcCoverType(raw) ?? "" : "";
}

export function oshcProblems(values: OshcValues, context: { today: string; courseEnd?: string | null; studentName: string }): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const v = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value ?? "").trim()])) as unknown as OshcValues;
  if (!v.provider) errors.push("Enter your health insurance (OSHC) provider.");
  if (!v.policyNumber) errors.push("Enter your OSHC policy or membership number.");
  else if (v.policyNumber.length > 60) errors.push("The OSHC policy or membership number is up to 60 characters.");
  if (!v.memberName) errors.push("Enter the member name on your OSHC certificate.");
  if (v.coverType && !normaliseCoverType(v.coverType)) errors.push("Choose your OSHC cover type: Single, Couple, Family or Single Parent Family.");
  if (!v.expiry) errors.push("Enter your OSHC end / expiry date.");
  else if (!validDate(v.expiry)) errors.push("Enter the OSHC end date as a date.");
  else if (v.expiry < context.today) errors.push("Your OSHC has expired: upload the policy that covers you now.");
  if (v.start && !validDate(v.start)) errors.push("Enter the OSHC start date as a date.");
  else if (v.start && validDate(v.expiry) && v.start > v.expiry) errors.push("Your OSHC start date is after its end date.");
  if (validDate(v.expiry) && context.courseEnd && validDate(context.courseEnd) && v.expiry < context.courseEnd) {
    warnings.push(`Your OSHC must cover your whole visa period: it ends ${au(v.expiry)}, before your course ends ${au(context.courseEnd)}. Extend your cover with your provider.`);
  }
  if (v.memberName && context.studentName && !sameName(v.memberName, context.studentName, { allowMissingMiddle: true })) {
    const cover = normaliseCoverType(v.coverType);
    // A couple or family policy may name the partner or parent as the main member: then it is a warning, not a stop.
    if (cover && cover !== "Single") warnings.push(`The member named on the certificate (${v.memberName}) is not you (${context.studentName}). Check that you are covered under this ${cover.toLowerCase()} policy.`);
    else errors.push(`The member named on the certificate (${v.memberName}) does not match your name (${context.studentName}). Upload your own OSHC certificate.`);
  }
  return { errors, warnings };
}
