// LOGI-NEW-APPLICATION (owner 2026-12-11): the basic answers Logi asks an agent for a new application when the documents did not give
// them, and the country matching of a typed answer. Pure; used by src/components/assistant/newApplicationFlow.tsx.
// rule-policy: technical logi-new-application 2026-12-11 owner (LOGI-NEW-APPLICATION): the basic answers asked; required answers stay with the database.
import { brandText } from "../brandText";

export type Values = Record<string, unknown>;
export type Ask = { name: string; label: string; kind: "text" | "date" | "phone" | "choice" | "country" | "language" | "code" | "codes" | "prior" | "year";
  options?: string[]; when?: (v: Values) => boolean; hint?: string; question?: string;
  /** "code" / "codes": the AVETMISS code list the answer is picked from. */
  codeSet?: string;
  /** Still to be asked (default: the answer is blank). */
  missing?: (v: Values) => boolean;
  /** The question as Logi asks it, with the student's first name. */
  q?: (n: string) => string;
  /** Chip labels for the options (value -> shown). */
  labels?: Record<string, string>;
  /** "" when the typed answer is acceptable, otherwise what to say (LOGI-CHECKS). */
  check?: (text: string, v: Values) => string };

const STATES = ["VIC", "NSW", "QLD", "WA", "SA", "TAS", "ACT", "NT"];
export const isAu = (v: Values) => v.address_type === "Australian Address";
const isOverseas = (v: Values) => v.address_type === "Overseas Address";

/** The basic answers Logi asks when the documents did not give them, in this order. */
export const BASIC_ASKS: Ask[] = [
  { name: "first_name", label: "the student's first (given) name", kind: "text", q: () => "What is the student’s first (given) name, as on the passport?" },
  { name: "last_name", label: "the student's last (family) name", kind: "text", q: (n) => `What is ${n}’s last (family) name?` },
  { name: "dob", label: "the date of birth", kind: "date", hint: "e.g. 14/03/1998", q: (n) => `What is ${n}’s date of birth?` },
  { name: "gender", label: "the gender", kind: "choice", options: ["Male", "Female", "Other", "Prefer not to say"], q: (n) => `What is ${n}’s gender?` },
  { name: "mobile", label: "the student's mobile", kind: "phone", hint: "e.g. 0412 345 678 or +91 98765 43210", q: (n) => `What is ${n}’s mobile number?` },
  { name: "nationality", label: "the nationality", kind: "country", q: (n) => `Which country is ${n} a citizen of?` },
  { name: "birth_country", label: "the country of birth", kind: "country", q: (n) => `Which country was ${n} born in?` },
  { name: "passport_number", label: "the passport number", kind: "text", q: (n) => `What is ${n}’s passport number?` },
  { name: "passport_expiry", label: "the passport expiry date", kind: "date", hint: "e.g. 21/08/2031", q: (n) => `When does ${n}’s passport expire?` },
  { name: "address_type", label: "where the student lives now", kind: "choice", options: ["Australian Address", "Overseas Address"], labels: { "Australian Address": "In Australia", "Overseas Address": "Overseas" }, q: (n) => `Where does ${n} live right now?` },
  { name: "au_street", label: "the street address", kind: "text", when: isAu, hint: "e.g. 12 Smith St", check: auStreetProblem, q: (n) => `What is ${n}’s street address (number and street)?` },
  { name: "au_suburb", label: "the suburb", kind: "text", when: isAu, hint: "e.g. Melbourne", check: (t) => (/^[\p{L}][\p{L} .'-]{1,59}$/u.test(t.trim()) ? "" : "Type the suburb in letters, e.g. Melbourne."), q: () => "Which suburb?" },
  { name: "au_state", label: "the state", kind: "choice", options: STATES, when: isAu, q: () => "Which state?" },
  { name: "au_zip", label: "the postcode", kind: "text", when: isAu, hint: "4 digits, e.g. 3000", check: (t, v) => auPostcodeProblem(t, String(v.au_state ?? "")), q: () => "What is the postcode?" },
  { name: "ov_street", label: "the street address", kind: "text", when: isOverseas, q: (n) => `What is ${n}’s street address?` },
  { name: "ov_suburb", label: "the city or town", kind: "text", when: isOverseas, q: () => "Which city or town?" },
  { name: "ov_state", label: "the state or province", kind: "text", when: isOverseas, q: () => "Which state or province?" },
  { name: "ov_zip", label: "the postcode", kind: "text", when: isOverseas, q: () => "What is the postcode (PIN / ZIP)?" },
  { name: "ov_country", label: "the country", kind: "country", when: isOverseas, q: (n) => `Which country does ${n} live in?` },
  { name: "ec_name", label: "the emergency contact's full name", kind: "text", q: () => "What is the emergency contact’s full name?" },
  { name: "ec_phone", label: "the emergency contact's phone", kind: "phone", hint: "e.g. +91 98765 43210", q: () => "What is the emergency contact’s phone number?" },
];


// LOGI-AVETMISS (owner 2026-12-11: "aveitmiss mandatory things it didn't ask u can't miss any mandatory stuff"): every answer the
// application needs before the student can submit (the AVETMISS questions as avetmiss_answers_missing checks them, study reason, RPL,
// OSHC), asked after the basics. Options come from the application form (optionsOf) unless listed here; codes from avetmiss_codes.
export const OTHER_LANGUAGE = "Yes, language other than English";
const otherLanguage = (v: Values) => v.language_home === OTHER_LANGUAGE;
const priorRows = (v: unknown): unknown[] => { try { const r = typeof v === "string" ? (v.trim() ? JSON.parse(v) : []) : v; return Array.isArray(r) ? r : []; } catch { return []; } };
// rule-policy: technical logi-avetmiss 2026-12-11 owner (LOGI-AVETMISS): the AVETMISS questions in the NCVER order; the answers and their checks stay in the database.
export const AVETMISS_ASKS: Ask[] = [
  { name: "language_home", label: "the language spoken at home", kind: "choice", labels: { [OTHER_LANGUAGE]: "Another language", "No, English only - 1201": "English only" }, q: (n) => `Does ${n} speak a language other than English at home?` },
  { name: "language_other", label: "the language", kind: "language", when: otherLanguage, q: (n) => `Which language does ${n} speak at home?`, hint: "Type it, e.g. Hindi" },
  { name: "english_proficiency_code", label: "how well they speak English", kind: "code", codeSet: "english_proficiency", when: otherLanguage, q: (n) => `How well does ${n} speak English?` },
  { name: "atsi", label: "Aboriginal or Torres Strait Islander origin", kind: "choice", q: (n) => `Is ${n} of Aboriginal or Torres Strait Islander origin?` },
  { name: "disability", label: "disability", kind: "choice", q: (n) => `Does ${n} have a disability, impairment or long-term condition?` },
  { name: "disability_types", label: "the disability types", kind: "codes", codeSet: "disability_type", when: (v) => v.disability === "Yes", q: () => "Which type? Tap each one that applies, then Done." },
  { name: "school_level", label: "the highest school level", kind: "choice", q: (n) => `What is the highest school level ${n} completed?` },
  // rule-policy: technical logi-avetmiss 2026-12-11 owner (LOGI-AVETMISS): "Never attended school" (02) has no year, as the wizard.
  { name: "year_completed", label: "the year that school level was completed", kind: "year", when: (v) => !blank(v.school_level) && !/ - 02$/.test(String(v.school_level)), hint: "e.g. 2015", q: () => "In which year was it completed?" },
  { name: "secondary_enrolled", label: "still at secondary school", kind: "choice", q: (n) => `Is ${n} still enrolled in secondary (high) school?` },
  { name: "prior_ed", label: "prior qualifications", kind: "choice", q: (n) => `Has ${n} successfully completed any qualification (certificate, diploma, degree…)?` },
  { name: "prior_education", label: "the prior qualifications", kind: "prior", when: (v) => v.prior_ed === "Yes", missing: (v) => !priorRows(v.prior_education).length, q: (n) => `Which qualification has ${n} completed? Pick the level.` },
  // rule-policy: technical logi-avetmiss 2026-12-11 owner (LOGI-AVETMISS): the AVETMISS questions in the NCVER order; no configurable value.
  { name: "employment", label: "the employment status", kind: "choice", q: (n) => `What is ${n}’s employment status?` },
  { name: "study_reason", label: "the main reason for the course", kind: "choice", q: (n) => `What is ${n}’s main reason for doing this course?` },
  { name: "rpl", label: "RPL / credit transfer", kind: "choice", q: (n) => `Does ${n} want to apply for Recognition of Prior Learning (RPL) or Credit Transfer?` },
  { name: "oshc_require", label: "OSHC", kind: "choice", labels: { "Already Have": "Already has cover" }, q: (n) => brandText(`Should Skyline arrange Overseas Student Health Cover (OSHC) for ${n}?`) },
];
/** A shown option without its AVETMISS code ("Year 12 or equivalent - 12" -> "Year 12 or equivalent"). */
export const optionLabel = (o: string) => o.replace(/ - [0-9@]{1,4}$/, "");
/** The AVETMISS / submit answers still to ask, in asking order. */
export function missingAvetmiss(values: Values): Ask[] {
  return AVETMISS_ASKS.filter((a) => (!a.when || a.when(values)) && (a.missing ? a.missing(values) : blank(values[a.name])));
}
/** The year the highest school level was completed: 4 digits, not before the student turned 5, not in the future ("" when fine). */
export function schoolYearProblem(typed: string, dob: unknown, now = new Date()): string {
  if (!/^\d{4}$/.test(typed.trim())) return "Type the year in 4 digits, e.g. 2015.";
  const y = Number(typed.trim()); const born = Number(String(dob ?? "").slice(0, 4));
  if (y > now.getFullYear()) return "That year is in the future.";
  if (born && y < born + 5) return `That is before the student was 5 (born ${born}).`;
  return "";
}
export const blank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && !v.length);
/** The basic answers still empty, in asking order (an answer that does not apply is skipped). */
export function missingBasics(values: Values): Ask[] {
  return BASIC_ASKS.filter((a) => (!a.when || a.when(values)) && blank(values[a.name]));
}
/** Countries matching what was typed: the exact one first, else those containing it. */
export function matchCountry(typed: string, list: string[]): string[] {
  const t = typed.trim().toLowerCase();
  if (!t) return [];
  const exact = list.filter((c) => c.toLowerCase() === t);
  return exact.length ? exact : list.filter((c) => c.toLowerCase().includes(t)).slice(0, 8);
}


/** Which group an answer is asked in: a whole address or the emergency contact is one question (its parts only when needed). */
export const groupOf = (name: string): "au" | "ov" | "ec" | null =>
  name.startsWith("au_") ? "au" : name.startsWith("ov_") && name !== "ov_country" ? "ov" : name.startsWith("ec_") ? "ec" : null;
/** How many questions are left, a group counting once. */
export function questionsLeft(values: Values): number {
  const seen = new Set<string>();
  for (const a of [...missingBasics(values), ...missingAvetmiss(values)]) seen.add(groupOf(a.name) ?? a.name);
  return seen.size;
}
// LOGI-CHECKS (owner 2026-12-14: "insert proper validation to get home address"): an Australian address needs a street number and
// name, a suburb, a state and a 4-digit postcode of that state; what is missing is said and the address asked again.
// rule-policy: technical logi-checks 2026-12-14 owner (LOGI-CHECKS): Australia Post postcode ranges per state; fixed data, no configurable value.
const POSTCODES: Record<string, Array<[number, number]>> = {
  NSW: [[1000, 2599], [2619, 2899], [2921, 2999]], ACT: [[200, 299], [2600, 2618], [2900, 2920]], VIC: [[3000, 3999], [8000, 8999]],
  QLD: [[4000, 4999], [9000, 9999]], SA: [[5000, 5999]], WA: [[6000, 6999]], TAS: [[7000, 7999]], NT: [[800, 999]],
};
/** "" when the postcode is 4 digits and (when the state is known) one of that state's; otherwise what to say. */
export function auPostcodeProblem(zip: string, state = ""): string {
  const z = zip.trim();
  if (!/^\d{4}$/.test(z)) return "An Australian postcode is 4 digits, e.g. 3000.";
  const ranges = POSTCODES[state.toUpperCase()];
  if (ranges && !ranges.some(([lo, hi]) => Number(z) >= lo && Number(z) <= hi)) return `${z} is not a ${state.toUpperCase()} postcode. Check the postcode or the state.`;
  return "";
}
/** "" when the street has a number and a street name ("12 Smith St", "Unit 4/12 Smith St"); otherwise what to say. */
export function auStreetProblem(street: string): string {
  const t = street.trim();
  if (!/\d/.test(t)) return "Add the street number, e.g. 12 Smith St.";
  if (!/\p{L}{2,}/u.test(t.replace(/^(unit|apt|apartment|flat|level|lvl|shop|suite)\b/i, ""))) return "Add the street name, e.g. 12 Smith St.";
  return "";
}
/** What a one-line Australian address still lacks ("" when it reads as a whole address of a matching state and postcode). */
export function auAddressProblem(text: string): string {
  const t = text.trim();
  const parsed = parseAuAddress(t);
  if (parsed) return auStreetProblem(parsed.au_street) || auPostcodeProblem(parsed.au_zip, parsed.au_state);
  const lacks: string[] = [];
  if (!/\d/.test(t.split(/[,]/)[0] ?? t)) lacks.push("the street number");
  // the suburb cannot be told apart from the street without the state and postcode after it, so all three are asked together
  const ends = /\b(VIC|NSW|QLD|WA|SA|TAS|ACT|NT),?\s+\d{4}$/i.test(t.replace(/,?\s*Australia$/i, ""));
  if (!ends || !lacks.length) lacks.push("the suburb", "the state", "the 4-digit postcode");
  const list = lacks.length > 1 ? `${lacks.slice(0, -1).join(", ")} and ${lacks[lacks.length - 1]}` : lacks[0];
  return `That address needs ${list}. Type the whole address, e.g. 12 Smith St, Melbourne VIC 3000.`;
}
/** "12 Smith St, Melbourne VIC 3000" (commas optional) as its parts; null when it does not read as an Australian address. */
export function parseAuAddress(text: string): { au_street: string; au_suburb: string; au_state: string; au_zip: string } | null {
  const t = text.trim().replace(/\s+/g, " ").replace(/,?\s*Australia$/i, "");
  const m = t.match(/^(.*?\d.*?)[,\s]+([A-Za-z][A-Za-z .'-]*?),?\s+(VIC|NSW|QLD|WA|SA|TAS|ACT|NT),?\s+(\d{4})$/i);
  if (!m) return null;
  const street = m[1].replace(/,\s*$/, "").trim();
  const suburb = m[2].trim();
  // the suburb is the last words before the state: split a street written without a comma ("12 Smith St Melbourne VIC 3000")
  if (!/,/.test(t.slice(0, t.length - m[3].length - m[4].length - 2))) {
    const words = `${street} ${suburb}`.split(" ");
    const typeAt = words.findIndex((w, i) => i > 0 && /^(st|street|rd|road|ave|avenue|dr|drive|ct|court|pl|place|cres|crescent|bvd|blvd|boulevard|hwy|highway|pde|parade|tce|terrace|way|lane|ln|cl|close|gr|grove|sq|square)\.?$/i.test(w));
    if (typeAt > 0 && typeAt < words.length - 1) return { au_street: words.slice(0, typeAt + 1).join(" "), au_suburb: words.slice(typeAt + 1).join(" "), au_state: m[3].toUpperCase(), au_zip: m[4] };
  }
  return { au_street: street, au_suburb: suburb, au_state: m[3].toUpperCase(), au_zip: m[4] };
}
/** "street, city, state, postcode" as its parts (whatever could be read; at least street and city). */
export function parseOverseasAddress(text: string): Partial<Record<"ov_street" | "ov_suburb" | "ov_state" | "ov_zip", string>> | null {
  const parts = text.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const out: Partial<Record<"ov_street" | "ov_suburb" | "ov_state" | "ov_zip", string>> = {};
  if (/^[A-Za-z]{0,3}[ -]?\d[\dA-Za-z -]{1,9}$/.test(parts[parts.length - 1])) out.ov_zip = parts.pop()!;
  if (parts.length >= 3) out.ov_state = parts.pop()!;
  out.ov_suburb = parts.pop()!;
  out.ov_street = parts.join(", ");
  return out.ov_street ? out : null;
}
/** "Ravi Sharma, +91 98765 43210": the name and the phone typed together (either may be missing). */
export function splitContact(text: string): { name: string; phone: string } {
  const m = text.trim().match(/^(.*?)[,;\s]*(\+?\d[\d\s()-]{6,})$/);
  return m ? { name: m[1].replace(/[,;\s]+$/, "").trim(), phone: m[2].trim() } : { name: text.trim(), phone: "" };
}
