// LOGI-NEW-APPLICATION (owner 2026-12-11): the basic answers Logi asks an agent for a new application when the documents did not give
// them, and the country matching of a typed answer. Pure; used by src/components/assistant/newApplicationFlow.tsx.
// rule-policy: technical logi-new-application 2026-12-11 owner (LOGI-NEW-APPLICATION): the basic answers asked; required answers stay with the database.

export type Values = Record<string, unknown>;
export type Ask = { name: string; label: string; kind: "text" | "date" | "phone" | "choice" | "country"; options?: string[]; when?: (v: Values) => boolean; hint?: string; question?: string };

const STATES = ["VIC", "NSW", "QLD", "WA", "SA", "TAS", "ACT", "NT"];
export const isAu = (v: Values) => v.address_type === "Australian Address";
const isOverseas = (v: Values) => v.address_type === "Overseas Address";

/** The basic answers Logi asks when the documents did not give them, in this order. */
export const BASIC_ASKS: Ask[] = [
  { name: "first_name", label: "the student's first (given) name", kind: "text" },
  { name: "last_name", label: "the student's last (family) name", kind: "text" },
  { name: "dob", label: "the date of birth", kind: "date", hint: "e.g. 14/03/1998" },
  { name: "gender", label: "the gender", kind: "choice", options: ["Male", "Female", "Other", "Prefer not to say"] },
  { name: "mobile", label: "the student's mobile", kind: "phone", hint: "e.g. 0412 345 678 or +91 98765 43210" },
  { name: "nationality", label: "the nationality", kind: "country" },
  { name: "birth_country", label: "the country of birth", kind: "country" },
  { name: "passport_number", label: "the passport number", kind: "text" },
  { name: "passport_expiry", label: "the passport expiry date", kind: "date" },
  { name: "address_type", label: "where the student lives now", kind: "choice", question: "Where does the student live now?", options: ["Australian Address", "Overseas Address"] },
  { name: "au_street", label: "the street address", kind: "text", when: isAu, hint: "e.g. 12 Smith St" },
  { name: "au_suburb", label: "the suburb", kind: "text", when: isAu },
  { name: "au_state", label: "the state", kind: "choice", options: STATES, when: isAu },
  { name: "au_zip", label: "the postcode", kind: "text", when: isAu },
  { name: "ov_street", label: "the street address", kind: "text", when: isOverseas },
  { name: "ov_suburb", label: "the city or town", kind: "text", when: isOverseas },
  { name: "ov_state", label: "the state or province", kind: "text", when: isOverseas },
  { name: "ov_zip", label: "the postcode", kind: "text", when: isOverseas },
  { name: "ov_country", label: "the country", kind: "country", when: isOverseas },
  { name: "ec_name", label: "the emergency contact's full name", kind: "text" },
  { name: "ec_phone", label: "the emergency contact's phone", kind: "phone" },
];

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

