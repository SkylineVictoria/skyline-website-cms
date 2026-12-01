// Pure helpers shared by the portal (src/), the submission PDF and tests: Unique Student Identifier (USI) and how stored values are shown.
// No runtime APIs, so the same file works in the browser, Deno and Node (phone numbers come from ./phone.ts).
import { formatPhone } from "./phone.ts";

export { formatPhone };

/* ---------------------------------------------------------------------- USI */

/** Characters a USI can contain: A-Z without I and O, and 2-9 (no 0 or 1). */
export type UsiStatus = "provided" | "pending" | "none";

/**
 * Where a student's USI stands: "provided" once a number is entered, "pending" when the agent chose to add it later (and none is entered yet),
 * otherwise "none". A pending USI never blocks a finish or a submission: the form still records "No" for "Do you already have a USI?".
 * (From the live notification-delivery function of 2026-11-02; the submission PDF prints "Pending" for it.)
 */
export function usiStatus(values: Record<string, unknown>, pending: boolean): UsiStatus {
  const has = String(values.has_usi ?? "").trim() === "Yes";
  const number = normalizeUsi(String(values.usi_number ?? ""));
  if (has && number) return "provided";
  return pending ? "pending" : "none";
}

export const USI_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const USI_LENGTH = 10;
export const USI_FORMAT_MESSAGE = "USI must be 10 characters using letters and numbers (no 0, 1, I or O).";

/** Uppercases, drops spaces and dashes, and caps the length. */
export function normalizeUsi(raw: string): string {
  return String(raw ?? "").toUpperCase().replace(/[\s-]/g, "").slice(0, USI_LENGTH);
}

/** True once the text contains a character a USI can never have. */
export function hasForbiddenUsiCharacter(raw: string): boolean {
  return [...normalizeUsi(raw)].some((char) => !USI_ALPHABET.includes(char));
}

/** The check-character alphabet in the Registry's own order (USI Developers Kit V5, "USI CHECK CHARACTER ALGORITHM"). */
const USI_CHECK_CHARS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const USI_CHECK_MESSAGE = "This USI is not valid: one of its characters is wrong (the last character is a check character). Check it against the student's USI.";

/** The 10th character for the first nine (Luhn mod N, n = 32), or "" when a character is outside the alphabet. */
export function usiCheckCharacter(first9: string): string {
  const text = String(first9 ?? "").toUpperCase();
  const n = USI_CHECK_CHARS.length;
  let factor = 2, sum = 0;
  for (let i = text.length - 1; i >= 0; i--) {
    const codePoint = USI_CHECK_CHARS.indexOf(text[i]);
    if (codePoint < 0) return "";
    let addend = factor * codePoint;
    factor = factor === 2 ? 1 : 2;
    addend = Math.floor(addend / n) + (addend % n);
    sum += addend;
  }
  return USI_CHECK_CHARS[(n - (sum % n)) % n];
}

/** Format only: 10 characters from the USI alphabet. Blank is valid (optional for offshore students). The check character is
 *  not enforced (owner, 2026-11-23: "remove validation rule"); the USI Registry still confirms a USI when it is verified.
 *  usiCheckCharacter stays for anyone who wants to warn about it. */
export function validateUsi(raw: string): string {
  const text = String(raw ?? "").toUpperCase().replace(/[\s-]/g, "");
  if (!text) return "";
  if (text.length !== USI_LENGTH || ![...text].every((char) => USI_ALPHABET.includes(char))) return USI_FORMAT_MESSAGE;
  return "";
}

/* ------------------------------------------------------------------- Phones */

// Phone numbers live in ./phone.ts (libphonenumber-js): normalizePhone, formatPhone, isValidPhone, phoneProblem.

/* --------------------------------------------------------------- Display */

/** Form fields that hold a phone number. */
export const PHONE_FIELDS = new Set(["mobile", "ec_phone", "agent_phone"]);

/** How a stored value is shown on the review screen and in the PDF. */
export function formatStoredValue(field: string, value: string): string {
  if (PHONE_FIELDS.has(field)) return formatPhone(value);
  if (field === "usi_number") return String(value ?? "").trim() ? normalizeUsi(value) : "";
  return value;
}
