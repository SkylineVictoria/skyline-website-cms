import { useEffect, useState } from "react";
import CountrySearch from "@/components/shared/CountrySearch";
import { searchCountries } from "@/lib/countrySearch";
import { BORN_IN_PASSPORT_COUNTRY, PASSPORT_COUNTRY_LABEL, countryFromPlaceOfBirth, pickPassportCountry } from "@/pages/agency/lib/birthCountry";
import { FieldError, WIZARD_LABEL as LABEL } from "@/components/shared/wizard/fields";

async function resolvePassportCountry(scanned: string): Promise<string> {
  return scanned.trim() ? pickPassportCountry(scanned, await searchCountries(scanned.trim(), 5)) : "";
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
  onChange: (name: string, value: string) => void;
}) {
  const label = answers[PASSPORT_COUNTRY_LABEL] ?? "";
  const born = answers[BORN_IN_PASSPORT_COUNTRY] ?? "";
  const value = answers.birth_country ?? "";
  const [resolving, setResolving] = useState(Boolean(passportCountry.trim()));

  useEffect(() => {
    let active = true;
    if (!passportCountry.trim()) { setResolving(false); if (label) onChange(PASSPORT_COUNTRY_LABEL, ""); return; }
    setResolving(true);
    resolvePassportCountry(passportCountry)
      .then((resolved) => { if (active && resolved !== label) onChange(PASSPORT_COUNTRY_LABEL, resolved); })
      .catch(() => { if (active && label) onChange(PASSPORT_COUNTRY_LABEL, ""); })
      .finally(() => { if (active) setResolving(false); });
    return () => { active = false; };
    // Resolved once per passport country.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passportCountry]);

  // A saved country of birth answers the question again when the screen is reopened.
  useEffect(() => {
    if (!label || born || !value) return;
    onChange(BORN_IN_PASSPORT_COUNTRY, value === label ? "Yes" : "No");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [label, value]);

  // BIRTH-COUNTRY-AUTO (owner, 2026-12-08: "now we have the country of birth, why does the wizard still ask it?"): the country the passport's
  // place of birth names (BIRTH-COUNTRY-FROM-PLACE) is filled in; the question is not asked. Change reopens it.
  // rule-policy: technical birth-country-auto 2026-12-08 owner (BIRTH-COUNTRY-AUTO): the country of birth found from the place of birth is filled in and shown with Change instead of the question; no configurable value.
  const place = answers.place_of_birth ?? "";
  const [fromPlace, setFromPlace] = useState("");
  const [editing, setEditing] = useState(false);
  const [placeMissed, setPlaceMissed] = useState("");
  useEffect(() => {
    if (value || editing || !place.trim()) return;
    const guess = countryFromPlaceOfBirth(place, [passportCountry, answers.citizenship ?? ""].filter(Boolean));
    if (!guess) return;
    let active = true;
    void resolvePassportCountry(guess).then((resolved) => {
      if (!active) return;
      if (!resolved) { setPlaceMissed(place.trim()); return; }
      onChange("birth_country", resolved);
      if (label) onChange(BORN_IN_PASSPORT_COUNTRY, resolved === label ? "Yes" : "No");
      setFromPlace(place.trim());
    }).catch(() => { if (active) setPlaceMissed(place.trim()); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per place of birth while no country is chosen
  }, [place, value, editing, label]);

  // BULK-BIRTH-PLACE (owner 2026-12-19): while a place of birth that names a country is being matched, the question is not shown.
  const placeGuess = !value && !editing && place.trim() && placeMissed !== place.trim() ? countryFromPlaceOfBirth(place, [passportCountry, answers.citizenship ?? ""].filter(Boolean)) : "";
  if (resolving || placeGuess) return <p className="text-sm text-foreground-600 sm:col-span-2">{resolving ? "Checking the passport country…" : "Finding the country of birth from the place of birth…"}</p>;
  if (value && !editing && (fromPlace || born || !label)) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-background-200 bg-background-100/60 px-3 py-2 text-sm sm:col-span-2" data-testid="wizard-birth-country-known">
        <span><span className="text-foreground-600">Country of birth:</span> <b className="text-foreground-950">{value}</b>{fromPlace ? <span className="text-foreground-500"> · from the place of birth ({fromPlace})</span> : null}</span>
        <button type="button" onClick={() => setEditing(true)} className="text-xs font-semibold text-primary-700 hover:underline">Change</button>
      </div>
    );
  }

  const pick = (answer: "Yes" | "No") => {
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
        <CountrySearch id="wizard-birth_country" name="birth_country" label="Country of birth" value={value} error={errors.birth_country} onChange={(next) => onChange("birth_country", next)} />
      ) : null}
    </div>
  );
}
