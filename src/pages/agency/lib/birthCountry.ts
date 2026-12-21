import { normaliseBirthCountry } from "../../../../supabase/functions/_shared/validation/countries";
import { birthCountryFromPlace, countryFromPlaceOfBirth } from "../../../../supabase/functions/_shared/validation/extraction-fields";

/** Answer keys the wizard keeps on screen only (never saved): the passport country's AVETMISS label and the Yes / No answer. */
export const PASSPORT_COUNTRY_LABEL = "passport_country_label";
export const BORN_IN_PASSPORT_COUNTRY = "born_in_passport_country";

export type CountryRow = { code: string; label: string };

/** Names SACC splits into several countries ("Korea" = North or South): never picked without the full name. */
const SPLIT_NAMES = new Set(["korea", "congo", "virgin islands"]);

/**
 * The AVETMISS label for a scanned country: the exact label (any case), else the label without its note ("China" = "China (excludes SARs
 * and Taiwan)"), else the SACC label the shared country names give ("Viet Nam", "United States") when the search found it, else the only
 * hit (an alias); "" when unsure.
 */
export function pickPassportCountry(scanned: string, rows: CountryRow[]): string {
  const query = scanned.trim().toLowerCase();
  if (!query) return "";
  const exact = rows.find((row) => row.label.toLowerCase() === query);
  if (exact) return exact.label;
  const plain = rows.filter((row) => row.label.replace(/\s*\([^)]*\)/g, "").trim().toLowerCase() === query);
  if (plain.length === 1) return plain[0].label;
  if (!SPLIT_NAMES.has(query)) {
    const known = normaliseBirthCountry(scanned);
    if (known && rows.some((row) => row.label === known)) return known;
  }
  return rows.length === 1 ? rows[0].label : "";
}

/** BIRTH-COUNTRY-FILL: the SACC label for a country name without asking the database (null when the shared list does not know it). */
export function knownCountryLabel(scanned: string): string | null {
  return scanned.trim() && !SPLIT_NAMES.has(scanned.trim().toLowerCase()) ? normaliseBirthCountry(scanned) : null;
}

// BIRTH-COUNTRY-FROM-PLACE (owner, 2026-12-08) and BIRTH-COUNTRY-FILL (owner, 2026-12-21): the place list and its rules are shared with the
// document reader (supabase/functions/_shared/validation/extraction-fields.ts), so the browser and the reader agree on the country.
export { birthCountryFromPlace, countryFromPlaceOfBirth };
