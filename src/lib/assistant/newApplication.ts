// LOGI-NEW-APPLICATION (owner 2026-12-11): the basic answers Logi asks an agent for a new application when the documents did not give
// them, and the country matching of a typed answer. Pure; used by src/components/assistant/newApplicationFlow.tsx.
// rule-policy: technical logi-new-application 2026-12-11 owner (LOGI-NEW-APPLICATION): the basic answers asked; required answers stay with the database.

export type Values = Record<string, unknown>;
export type Ask = { name: string; label: string; kind: "text" | "date" | "phone" | "choice" | "country"; options?: string[]; when?: (v: Values) => boolean; hint?: string; question?: string;
  /** The question as Logi asks it, with the student's first name. */
  q?: (n: string) => string;
  /** Chip labels for the options (value -> shown). */
  labels?: Record<string, string> };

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
  { name: "au_street", label: "the street address", kind: "text", when: isAu, hint: "e.g. 12 Smith St", q: (n) => `What is ${n}’s street address (number and street)?` },
  { name: "au_suburb", label: "the suburb", kind: "text", when: isAu, q: () => "Which suburb?" },
  { name: "au_state", label: "the state", kind: "choice", options: STATES, when: isAu, q: () => "Which state?" },
  { name: "au_zip", label: "the postcode", kind: "text", when: isAu, q: () => "What is the postcode?" },
  { name: "ov_street", label: "the street address", kind: "text", when: isOverseas, q: (n) => `What is ${n}’s street address?` },
  { name: "ov_suburb", label: "the city or town", kind: "text", when: isOverseas, q: () => "Which city or town?" },
  { name: "ov_state", label: "the state or province", kind: "text", when: isOverseas, q: () => "Which state or province?" },
  { name: "ov_zip", label: "the postcode", kind: "text", when: isOverseas, q: () => "What is the postcode (PIN / ZIP)?" },
  { name: "ov_country", label: "the country", kind: "country", when: isOverseas, q: (n) => `Which country does ${n} live in?` },
  { name: "ec_name", label: "the emergency contact's full name", kind: "text", q: () => "What is the emergency contact’s full name?" },
  { name: "ec_phone", label: "the emergency contact's phone", kind: "phone", hint: "e.g. +91 98765 43210", q: () => "What is the emergency contact’s phone number?" },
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


/** Which group an answer is asked in: a whole address or the emergency contact is one question (its parts only when needed). */
export const groupOf = (name: string): "au" | "ov" | "ec" | null =>
  name.startsWith("au_") ? "au" : name.startsWith("ov_") && name !== "ov_country" ? "ov" : name.startsWith("ec_") ? "ec" : null;
/** How many questions are left, a group counting once. */
export function questionsLeft(values: Values): number {
  const seen = new Set<string>();
  for (const a of missingBasics(values)) seen.add(groupOf(a.name) ?? a.name);
  return seen.size;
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
