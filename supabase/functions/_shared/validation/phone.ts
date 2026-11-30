// PHONE-AU: the one place phone numbers are read, checked and shown, in the browser and in the Edge Functions.
// Built on libphonenumber-js (full metadata, so number types are known). Stored values are E.164 ("+61451957542").
// Australian numbers are shown nationally ("0451 957 542", "02 9876 5432", "1300 123 456", "13 14 50"); every other
// country internationally ("+91 98765 43210"). A leading 0 and +61 never appear together: "+61 0451 ..." loses the 0.
import { parsePhoneNumberFromString, type CountryCode, type PhoneNumber } from "libphonenumber-js/max";

export type { CountryCode };

/** "mobile": only numbers that can receive a text (student mobiles, SMS, sign-in codes); "any": also landlines, 1300 / 1800 / 13. */
export type PhoneKind = "any" | "mobile";

export const DEFAULT_PHONE_COUNTRY: CountryCode = "AU";
export const PHONE_PLACEHOLDER = "0412 345 678";
export const PHONE_MESSAGE = "Enter a valid phone number, e.g. 0412 345 678, or include the country code, e.g. +91 98765 43210.";
export const MOBILE_MESSAGE = "Enter a valid mobile number, e.g. 0412 345 678, or include the country code, e.g. +91 98765 43210.";

const MAX_INPUT = 40;

function valid(text: string, country?: CountryCode): PhoneNumber | null {
  try {
    const parsed = parsePhoneNumberFromString(text, country);
    return parsed && parsed.isValid() ? parsed : null;
  } catch {
    return null;
  }
}

/** The parsed number behind any accepted way of writing it, or null. */
function parse(input: unknown, defaultCountry: CountryCode): PhoneNumber | null {
  const raw = String(input ?? "").trim();
  if (!raw || raw.length > MAX_INPUT || /[^\d\s+().\-/]/.test(raw)) return null;
  // "(0)" in "+61 (0) 451 ..." is the trunk prefix written out; drop it with the punctuation.
  let compact = raw.replace(/\(0\)/g, "").replace(/[\s().\-/]/g, "");
  if (compact.lastIndexOf("+") > 0) return null;
  if (compact.startsWith("00")) compact = `+${compact.slice(2)}`;
  if (compact.startsWith("+")) {
    const direct = valid(compact);
    if (direct) return direct;
    // "+61 0451 957 542": a stray trunk 0 after the country code.
    for (let size = 1; size <= 3; size += 1) {
      const code = compact.slice(1, 1 + size);
      if (compact.charAt(1 + size) !== "0") continue;
      const fixed = valid(`+${code}${compact.slice(2 + size)}`);
      if (fixed && fixed.countryCallingCode === code) return fixed;
    }
    return null;
  }
  return valid(compact, defaultCountry)
    // "61451957542": a country code typed without its +.
    ?? valid(`+${compact}`);
}

/** E.164 ("+61451957542"), or null when the input is not a valid number. Without a country code it is read as `defaultCountry`. */
export function normalizePhone(input: unknown, defaultCountry: CountryCode = DEFAULT_PHONE_COUNTRY): string | null {
  return parse(input, defaultCountry)?.number ?? null;
}

/** True when the input is a valid number (any type). */
export function isValidPhone(input: unknown, defaultCountry: CountryCode = DEFAULT_PHONE_COUNTRY): boolean {
  return parse(input, defaultCountry) !== null;
}

/** True when the input is a valid number that can be a mobile (fixed-or-mobile counts where a country does not tell them apart). */
export function isMobilePhone(input: unknown, defaultCountry: CountryCode = DEFAULT_PHONE_COUNTRY): boolean {
  const type = parse(input, defaultCountry)?.getType();
  return type === "MOBILE" || type === "FIXED_LINE_OR_MOBILE";
}

/** E.164 of a mobile number, or null (landlines, 1300 / 1800 / 13 and invalid input). */
export function normalizeMobile(input: unknown, defaultCountry: CountryCode = DEFAULT_PHONE_COUNTRY): string | null {
  return isMobilePhone(input, defaultCountry) ? normalizePhone(input, defaultCountry) : null;
}

/** "" when blank or acceptable, otherwise the message to show under the field. */
export function phoneProblem(input: unknown, kind: PhoneKind = "any", defaultCountry: CountryCode = DEFAULT_PHONE_COUNTRY): string {
  if (!String(input ?? "").trim()) return "";
  if (kind === "mobile") return isMobilePhone(input, defaultCountry) ? "" : MOBILE_MESSAGE;
  return isValidPhone(input, defaultCountry) ? "" : PHONE_MESSAGE;
}

/** Australian numbers nationally ("0451 957 542"), others internationally ("+91 98765 43210"); anything unparseable is returned unchanged. */
export function formatPhone(value: unknown): string {
  const text = String(value ?? "");
  const parsed = parse(text, DEFAULT_PHONE_COUNTRY);
  if (!parsed) return text;
  if (parsed.country !== "AU") return parsed.formatInternational();
  const national = String(parsed.nationalNumber);
  // 13 XX XX; the library writes these unspaced and area codes in brackets ("(02) 9876 5432"), Australian style has neither.
  if (/^13\d{4}$/.test(national)) return `13 ${national.slice(2, 4)} ${national.slice(4)}`;
  return parsed.formatNational().replace(/^\((\d+)\)/, "$1");
}

/** A tel: link target (E.164), or "" when the value is not a valid number. */
export function phoneHref(value: unknown): string {
  const e164 = normalizePhone(value);
  return e164 ? `tel:${e164}` : "";
}

/** National digits of an Australian mobile ("0451957542"), or null; for services that only take that form (USI Locate). */
export function auMobileNational(input: unknown): string | null {
  const parsed = parse(input, DEFAULT_PHONE_COUNTRY);
  if (!parsed || parsed.country !== "AU" || parsed.getType() !== "MOBILE") return null;
  return `0${parsed.nationalNumber}`;
}
