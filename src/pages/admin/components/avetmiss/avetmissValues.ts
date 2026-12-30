/**
 * AVETMISS-UI (2026-11-25): the disability types and prior education inputs shared by the application wizard and the student's
 * AVETMISS panel. In an application the answers are kept as strings in data.values (the wizard's answers are strings):
 *   disability_types  comma-separated disability_type codes, e.g. "11,13"
 *   prior_education   JSON array of { code, recognition, name }
 *   english_proficiency_code  one english_proficiency code
 */
import { rtoZone } from "../../../../lib/brandText";
export interface PriorEducationRow { code: string; recognition: string; name: string }

export const parseCodeList = (value: unknown): string[] =>
  (Array.isArray(value) ? value.map(String) : String(value ?? "").split(",")).map((c) => c.trim()).filter(Boolean);
export const serializeCodeList = (codes: string[]): string => [...new Set(codes)].join(",");

export function parsePriorEducation(value: unknown): PriorEducationRow[] {
  let list: unknown = value;
  if (typeof value === "string") { try { list = value.trim() ? JSON.parse(value) : []; } catch { list = []; } }
  if (!Array.isArray(list)) return [];
  return list.map((r) => {
    const row = (r ?? {}) as Record<string, unknown>;
    return { code: String(row.code ?? row.prior_education_code ?? ""), recognition: String(row.recognition ?? row.recognition_code ?? ""), name: String(row.name ?? row.qualification_name ?? "") };
  });
}
export const serializePriorEducation = (rows: PriorEducationRow[]): string => JSON.stringify(rows);

/** The first problem with prior education rows, or "" (each row needs a level and a recognition; no duplicate pairs). */
export function priorEducationProblem(rows: PriorEducationRow[]): string {
  if (!rows.length) return "Add at least one qualification.";
  if (rows.some((r) => !r.code || !r.recognition)) return "Choose the level and where it was completed for each qualification.";
  const keys = rows.map((r) => `${r.code}|${r.recognition}`);
  if (new Set(keys).size !== keys.length) return "The same level and recognition is listed twice.";
  if (rows.some((r) => r.name.length > 200)) return "Keep each qualification name under 200 characters.";
  return "";
}


/** STUDENT-AVETMISS-SAVE (owner 2026-12-05): "Not stated" for the year school level completed, saved as AVETMISS's '@@@@'. */
export const SCHOOL_YEAR_NOT_STATED = "@@@@";

/**
 * The problem with a year school level completed, or "" when it can be saved: '@@@@' (not stated) or a 4-digit year, not in the future
 * (Melbourne) and not before the student's year of birth. The database refuses the same (enrollment_students_school_year_guard, 23514).
 */
// rule-policy: regulatory avetmiss-school-year 2026-12-05 owner (STUDENT-AVETMISS-SAVE): the browser twin of enrollment_students_school_year_guard, https://www.ncver.edu.au/rto-hub/avetmiss-for-vet-providers
export function schoolYearProblem(value: string, dateOfBirth: string | null | undefined, today: Date = new Date()): string {
  const v = value.trim();
  if (!v || v === SCHOOL_YEAR_NOT_STATED) return "";
  if (!/^\d{4}$/.test(v)) return "Enter the year as 4 digits, e.g. 2018, or choose Not stated.";
  const thisYear = Number(new Intl.DateTimeFormat("en-AU", { timeZone: rtoZone(), year: "numeric" }).format(today));
  if (Number(v) > thisYear) return "Year school level completed cannot be in the future.";
  const born = /^(\d{4})-\d{2}-\d{2}/.exec(dateOfBirth ?? "")?.[1];
  if (born && Number(v) < Number(born)) return "Year school level completed cannot be before the student's year of birth.";
  return "";
}
