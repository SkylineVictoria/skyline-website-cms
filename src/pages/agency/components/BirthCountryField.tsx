import { useEffect, useState } from "react";
import CountrySearch from "@/components/shared/CountrySearch";
import { searchCountries } from "@/lib/countrySearch";
import { BORN_IN_PASSPORT_COUNTRY, PASSPORT_COUNTRY_LABEL, birthCountryFromPlace, knownCountryLabel, pickPassportCountry } from "@/pages/agency/lib/birthCountry";
import { FieldError, WIZARD_LABEL as LABEL } from "@/components/shared/wizard/fields";

/** The passport country's AVETMISS label: from the shared country names at once, else the country search (given up after 5 s, never stuck). */
async function resolvePassportCountry(scanned: string): Promise<string> {
  if (!scanned.trim()) return "";
  const known = knownCountryLabel(scanned);
  if (known) return known;
  const timeout = new Promise<string>((resolve) => window.setTimeout(() => resolve(""), 5000));
  return Promise.race([searchCountries(scanned.trim(), 5).then((rows) => pickPassportCountry(scanned, rows)), timeout]);
}

/**
 * Country of birth on the wizard's Personal details screen (owner, 2026-11-25). When the passport scan gave the issuing country,
 * a required "Were you born in {country}?" question: Yes stores that country's AVETMISS label as birth_country, No shows the
 * searchable country picker (avetmiss_code_search), starting empty. Without a passport country, only the picker.
 */
export default function BirthCountryField({ passportCountry, answers, errors, onChange }: {
  /** The issuing country read from the passport, as scanned. */
  passportCountry: string;
  answers: Record<string, string>;
  errors: Record<string, string>;
  /** typed = false: filled for the user (from the passport), not typed by hand; the form then shows where it came from. */
  onChange: (name: string, value: string, typed?: boolean) => void;
}) {
  const label = answers[PASSPORT_COUNTRY_LABEL] ?? "";
  const born = answers[BORN_IN_PASSPORT_COUNTRY] ?? "";
  const value = answers.birth_country ?? "";
  const [resolving, setResolving] = useState(Boolean(passportCountry.trim()) && !knownCountryLabel(passportCountry));
  const [byHand, setByHand] = useState(false);

  useEffect(() => {
    let active = true;
    if (!passportCountry.trim()) { setResolving(false); if (label) onChange(PASSPORT_COUNTRY_LABEL, "", false); return; }
    setResolving(true);
    resolvePassportCountry(passportCountry)
      .then((resolved) => { if (active && resolved !== label) onChange(PASSPORT_COUNTRY_LABEL, resolved, false); })
      .catch(() => { if (active && label) onChange(PASSPORT_COUNTRY_LABEL, "", false); })
      .finally(() => { if (active) setResolving(false); });
    return () => { active = false; };
    // Resolved once per passport country.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passportCountry]);

  // A saved country of birth answers the question again when the screen is reopened.
  useEffect(() => {
    if (!label || born || !value) return;
    onChange(BORN_IN_PASSPORT_COUNTRY, value === label ? "Yes" : "No", false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [label, value]);

  // BIRTH-COUNTRY-AUTO (owner, 2026-12-08) and BIRTH-COUNTRY-FILL (owner, 2026-12-21): the country a passport's place of birth clearly belongs to
  // (birthCountryFromPlace: a country written in it, a place in the issuing country, or a place found in one country only) is filled in as read
  // from the passport (not typed), shown with "From passport – please check" and Change. Change reopens the question and the searchable list.
  // rule-policy: technical birth-country-auto 2026-12-08 owner (BIRTH-COUNTRY-AUTO): the country of birth found from the place of birth is filled in and shown with Change instead of the question; no configurable value.
  // rule-policy: technical birth-country-fill 2026-12-21 owner (BIRTH-COUNTRY-FILL): the country of birth from the place of birth is filled only when the place clearly belongs to one country and is marked "please check"; no configurable value.
  const place = answers.place_of_birth ?? "";
  const tie = [passportCountry, answers.citizenship ?? "", answers.nationality ?? ""].filter(Boolean);
  const fromPlaceCountry = place.trim() ? birthCountryFromPlace(place, passportCountry, tie) : null;
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (value || editing || !fromPlaceCountry) return;
    onChange("birth_country", fromPlaceCountry, false);
    if (label) onChange(BORN_IN_PASSPORT_COUNTRY, fromPlaceCountry === label ? "Yes" : "No", false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per place of birth while no country is chosen
  }, [fromPlaceCountry, value, editing, label]);
  const pleaseCheck = Boolean(value) && !byHand && value === fromPlaceCountry;

  if (resolving) return <p className="text-sm text-foreground-600 sm:col-span-2">Checking the passport country…</p>;
  if (value && !editing && (pleaseCheck || born || !label)) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-background-200 bg-background-100/60 px-3 py-2 text-sm sm:col-span-2" data-testid="wizard-birth-country-known">
        <span>
          <span className="text-foreground-600">Country of birth:</span> <b className="text-foreground-950">{value}</b>
          {pleaseCheck ? <span className="block text-xs text-foreground-500" data-testid="wizard-birth-country-check">From passport – please check (place of birth: {place.trim()})</span> : null}
        </span>
        <button type="button" onClick={() => setEditing(true)} className="text-xs font-semibold text-primary-700 hover:underline">Change</button>
      </div>
    );
  }

  const pick = (answer: "Yes" | "No") => {
    setByHand(true);
    onChange(BORN_IN_PASSPORT_COUNTRY, answer);
    // Yes: the passport country exactly as AVETMISS names it. No: start empty (never the passport country by default).
    if (answer === "Yes") onChange("birth_country", label);
    else if (value === label) onChange("birth_country", "");
  };

  return (
    <div className="space-y-4 sm:col-span-2">
      {label ? (
        <fieldset data-testid="wizard-born-in-passport-country">
          <legend className={LABEL}>Were you born in {label}? <span className="text-primary-600">*</span></legend>
          <div className="flex gap-5 text-sm">
            {(["Yes", "No"] as const).map((option) => (
              <label key={option} className="flex items-start gap-2">
                <input type="radio" name={BORN_IN_PASSPORT_COUNTRY} value={option} checked={born === option} onChange={() => pick(option)} className="mt-0.5" /> {option}
              </label>
            ))}
          </div>
          <FieldError text={errors[BORN_IN_PASSPORT_COUNTRY]} />
        </fieldset>
      ) : null}
      {!label || born === "No" ? (
        <CountrySearch id="wizard-birth_country" name="birth_country" label="Country of birth" value={value} error={errors.birth_country} onChange={(next) => { setByHand(true); onChange("birth_country", next); }} />
      ) : null}
    </div>
  );
}
