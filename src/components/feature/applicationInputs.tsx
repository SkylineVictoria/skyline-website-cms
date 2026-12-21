import { useEffect, useMemo, useRef, useState } from "react";
import { hasForbiddenUsiCharacter, normalizeUsi, validateUsi } from "../../../supabase/functions/_shared/validation/identifiers";
import { COUNTRY_CODE_MESSAGE, DEFAULT_PHONE_COUNTRY, PHONE_PLACEHOLDER, formatPhone, normalizePhone, phoneCountries, phoneCountry, phoneProblem, type CountryCode, type PhoneKind } from "../../../supabase/functions/_shared/validation/phone";
import { baseFieldClass } from "./applicationFieldHelpers";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { getCountryCallingCode, validatePhoneNumberLength } from "libphonenumber-js/max";

const OLDEST_YEAR = 1960;
const lockedClass = " bg-background-100 text-foreground-600";

/** Current year down to 1960, newest first, plus a saved value that falls outside that list (or is not a year). */
export function YearSelect({ id, name, value, locked, required }: { id: string; name: string; value?: string; locked?: boolean; required?: boolean }) {
  const years = useMemo(() => {
    const latest = new Date().getFullYear();
    return Array.from({ length: latest - OLDEST_YEAR + 1 }, (_, index) => String(latest - index));
  }, []);
  // YEAR-ONLY (owner, 2026-12-07: "you can't pick month and year, only year should be allowed"): a date or range read from a document
  // (2022-10-12, 2005–2009) shows and saves as its year (the last one); anything without a year is left blank.
  const saved = ((value ?? "").match(/\b(?:19|20)\d{2}\b/g) ?? []).pop() ?? "";
  return (
    <SearchableSelect id={id} name={name} required={required && !locked} disabled={locked} defaultValue={saved} className={`${baseFieldClass}${locked ? lockedClass : ""}`}>
      <option value="">Select year</option>
      {saved && !years.includes(saved) ? <option value={saved}>{saved}</option> : null}
      {years.map((year) => (
        <option key={year} value={year}>{year}</option>
      ))}
    </SearchableSelect>
  );
}

function FieldError({ id, message }: { id: string; message: string }) {
  return message ? (
    <p id={id} role="alert" className="mt-1.5 flex items-start gap-1 text-xs text-red-700">
      <i className="ri-error-warning-line mt-px" aria-hidden="true" />
      {message}
    </p>
  ) : null;
}

/**
 * USI: uppercases as you type, drops spaces and dashes, caps at 10 characters. The inline error never blocks saving a draft;
 * it is also set as the control's custom validity, which is what stops final submission.
 */
export function UsiInput({ id, name, value, locked, required, placeholder }: { id: string; name: string; value?: string; locked?: boolean; required?: boolean; placeholder?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState(() => validateUsi(value ?? ""));
  const [current, setCurrent] = useState(value ?? "");
  const [touched, setTouched] = useState(false);
  useEffect(() => ref.current?.setCustomValidity(message), [message]);
  // Wrong characters are reported straight away; "too short" waits until the field is left.
  const shown = touched || hasForbiddenUsiCharacter(current) ? message : "";
  return (
    <>
      <input
        ref={ref}
        id={id}
        name={name}
        type="text"
        inputMode="text"
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        maxLength={12}
        required={required && !locked}
        readOnly={locked}
        placeholder={placeholder}
        defaultValue={value}
        aria-invalid={shown ? true : undefined}
        aria-describedby={shown ? `${id}-error` : undefined}
        onChange={(event) => {
          const next = normalizeUsi(event.target.value);
          if (next !== event.target.value) event.target.value = next;
          setCurrent(next);
          setMessage(validateUsi(next));
        }}
        onBlur={() => setTouched(true)}
        className={`${baseFieldClass} font-mono uppercase tracking-[0.2em]${locked ? lockedClass : ""}`}
      />
      <FieldError id={`${id}-error`} message={shown} />
    </>
  );
}

/**
 * Phone: one free-text box. Typed numbers without a country code are read as Australian ("0451 957 542"), others need theirs
 * ("+91 98765 43210"). On leaving the field the number is checked and shown formatted; the form reads the E.164 value from a
 * visually hidden input carrying the field's name (the visible box has no name). A saved value is shown formatted and is not
 * re-checked or rewritten until it is edited.
 */
// rule-policy: technical phone-field PHONE-AU shared phone field: libphonenumber format and check only; whether the number is required is unchanged.
// PHONE-COUNTRY (owner, 2026-12-06: "put proper country-wise phone number"): the picker's countries, Australia first, then by name.
let COUNTRY_LIST: { code: CountryCode; dial: string; name: string; flag: string }[] | null = null;
function countryList() {
  if (COUNTRY_LIST) return COUNTRY_LIST;
  let names: Intl.DisplayNames | null = null;
  try { names = new Intl.DisplayNames(["en"], { type: "region" }); } catch { names = null; }
  const flag = (code: string) => code.toUpperCase().replace(/./g, (c) => String.fromCodePoint(127397 + c.charCodeAt(0)));
  COUNTRY_LIST = phoneCountries().map((c) => ({ ...c, name: names?.of(c.code) ?? c.code, flag: flag(c.code) }))
    // rule-policy: technical phone-country 2026-12-06 owner (PHONE-COUNTRY): Australia first, then by name; no configurable value.
    .sort((a, b) => (a.code === DEFAULT_PHONE_COUNTRY ? -1 : b.code === DEFAULT_PHONE_COUNTRY ? 1 : a.name.localeCompare(b.name)));
  return COUNTRY_LIST;
}

// PHONE-AU-NO-ZERO (owner, 2026-12-06: "for Australia don't add 0 at the beginning"): the picker already shows +61, so an Australian number
// is shown without its trunk 0 ("412 345 678", "2 9876 5432"); typing the 0 is still accepted. Other countries stay international.
// rule-policy: technical phone-au-no-zero 2026-12-06 owner (PHONE-AU-NO-ZERO): display only; the number is stored in E.164 as before. No configurable value.
const shownPhone = (value: string) => formatPhone(value).replace(/^0(?=\d)/, "");


// PHONE-AU-9 (owner, 2026-12-06: "aus has 9 digits ... allow validation for 9 only"): an Australian number is 9 digits after +61
// (a typed leading 0 is the trunk 0, not counted); other countries stop at their own longest length (libphonenumber).
// rule-policy: technical phone-au-9 2026-12-06 owner (PHONE-AU-9): Australia's 9-digit numbers and each country's own longest length; no configurable value.
const AU_DIGITS = 9;
const longest = new Map<CountryCode, number>();
function maxDigits(c: CountryCode): number {
  if (c === DEFAULT_PHONE_COUNTRY) return AU_DIGITS;
  let n = longest.get(c);
  if (n === undefined) {
    n = 17 - getCountryCallingCode(c).length;
    while (n > 4 && validatePhoneNumberLength("9".repeat(n), c) === "TOO_LONG") n -= 1;
    longest.set(c, n);
  }
  return n;
}
/** Digits of the number after its country code (a leading trunk 0 left out). */
function nationalDigits(typed: string, c: CountryCode): string {
  const t = typed.trim();
  const all = t.replace(/\D/g, "");
  if (/^(\+|00)/.test(t)) return all.replace(/^00/, "").slice(getCountryCallingCode(c).length);
  return all.replace(/^0/, "");
}
const AU_LENGTH_MESSAGE = "Australian numbers have 9 digits after +61, e.g. 412 345 678.";
// rule-policy: technical phone-au-start 2026-12-06 owner (PHONE-AU-START): libphonenumber decides validity; this only says how Australian numbers start.
const AU_START_MESSAGE = "This is not an Australian number: mobiles start with 4 (412 345 678), landlines with 2, 3, 7 or 8. For another country, choose it in the list first.";

export function PhoneInput({ id, name, value, locked, required, placeholder = PHONE_PLACEHOLDER, onValueChange, invalid, kind = "any", onChange, testId }: { id: string; name: string; value?: string; locked?: boolean; required?: boolean; placeholder?: string;
  /** Controlled forms (the F04 wizard): the E.164 value after every edit ("" when blank or invalid). */ onValueChange?: (e164: string) => void; /** An error the form shows itself. */ invalid?: boolean;
  /** "mobile" refuses landlines and 1300 / 1800 / 13 numbers (anything that has to receive a text). */ kind?: PhoneKind;
  /** Controlled forms that keep the value in state: E.164 when valid, otherwise what was typed (check it with phoneProblem before saving). */ onChange?: (value: string) => void;
  testId?: string }) {
  const storedRef = useRef<HTMLInputElement>(null);
  const ownChange = useRef(false);
  const [text, setText] = useState(() => shownPhone(value ?? ""));
  // rule-policy: technical phone-country 2026-12-06 owner (PHONE-COUNTRY): the picked country starts from the saved number, else Australia; no configurable value.
  const [country, setCountry] = useState<CountryCode>(() => phoneCountry(normalizePhone(value ?? "") ?? value ?? "") ?? DEFAULT_PHONE_COUNTRY);
  const countries = useMemo(() => countryList(), []);
  /** The message for a number as read for the picked country. */
  const problemFor = (typed: string, c: CountryCode) => {
    if (c === DEFAULT_PHONE_COUNTRY && typed.trim() && nationalDigits(typed, c).length !== AU_DIGITS) return AU_LENGTH_MESSAGE;
    const p = phoneProblem(typed, kind, c);
    // PHONE-AU-START (owner 2026-12-06: "963556663" said "include the country code"): 9 digits that are not an Australian number say why.
    if (c === DEFAULT_PHONE_COUNTRY && p === COUNTRY_CODE_MESSAGE) return AU_START_MESSAGE;
    const picked = countries.find((x) => x.code === c);
    // rule-policy: technical phone-country 2026-12-06 owner (PHONE-COUNTRY): the picked country's number checked by libphonenumber; message only, no configurable value.
    return p === COUNTRY_CODE_MESSAGE && c !== DEFAULT_PHONE_COUNTRY && picked ? `Enter a valid ${kind === "mobile" ? "mobile" : "phone"} number for ${picked.name} (+${picked.dial}).` : p;
  };
  const [message, setMessage] = useState("");
  const [touched, setTouched] = useState(false);

  useEffect(() => storedRef.current?.setCustomValidity(message), [message]);

  // Follow values written into the hidden input from outside (restored drafts).
  useEffect(() => {
    const stored = storedRef.current;
    if (!stored) return;
    const follow = () => {
      if (ownChange.current) return;
      setText(shownPhone(stored.value));
      setMessage("");
    };
    stored.addEventListener("input", follow);
    return () => stored.removeEventListener("input", follow);
  }, []);

  // Controlled (onChange): a value the parent sets itself (loaded later, cleared, another record) replaces what is shown.
  useEffect(() => {
    const stored = storedRef.current;
    if (!onChange || !stored || value === undefined || stored.value === value) return;
    stored.value = value;
    setText(shownPhone(value));
    setMessage("");
  }, [value, onChange]);

  const commit = (typed: string, picked: CountryCode = country) => {
    setText(typed);
    // a number typed with + / 00 sets the country itself
    const found = phoneCountry(typed);
    const dialOf = (x: CountryCode) => countries.find((k) => k.code === x)?.dial;
    // the picked country stays when the typed code is its own (+44: GB and GG; +61: AU, CX, CC)
    const own = found && dialOf(found) === dialOf(picked) ? picked : found;
    const c = own ?? picked;
    if (own && own !== country) setCountry(own);
    const e164 = normalizePhone(typed, c);
    const problem = problemFor(typed, c);
    setMessage(problem);
    const next = typed.trim() ? (e164 ?? typed.trim()) : "";
    onValueChange?.(problem || !e164 ? "" : e164);
    onChange?.(next);
    const stored = storedRef.current;
    if (!stored || stored.value === next) return;
    // Native setter + input event, so the form's autosave and React's change tracking both see the edit.
    ownChange.current = true;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(stored, next);
    stored.dispatchEvent(new Event("input", { bubbles: true }));
    ownChange.current = false;
  };

  // PHONE-LIVE-CHECK (owner, 2026-12-06: a 17-digit emergency number showed no error while typing): no number has more than 15 digits
  // (E.164), so more are refused as typed; the message shows while typing once the number is long enough to judge, not only on leaving.
  // rule-policy: technical phone-live-check 2026-12-06 owner (PHONE-LIVE-CHECK): E.164's 15-digit limit and when the message shows; no configurable value.
  const digits = text.replace(/\D/g, "").length;
  const shown = touched || digits >= Math.min(9, maxDigits(country)) ? message : "";
  const pickedCountry = countries.find((x) => x.code === country);
  return (
    <>
      <div className="flex gap-1.5">
      {/* // rule-policy: technical phone-country 2026-12-06 owner (PHONE-COUNTRY): the number's country; libphonenumber checks it. No configurable value. */}
      <SearchableSelect aria-label="Country code" value={country} disabled={locked} data-testid={testId ? `${testId}-country` : undefined}
        title={pickedCountry ? `${pickedCountry.name} (+${pickedCountry.dial})` : undefined}
        onChange={(e) => { const c = e.target.value as CountryCode; setCountry(c); if (text.trim() && !/^(\+|00)/.test(text.trim())) { setTouched(true); commit(text, c); } }}
        className={`${baseFieldClass.replace(/\bw-full\b/, "")} w-[6.5rem] shrink-0 px-2${locked ? lockedClass : ""}`}>
        {countries.map((c) => <option key={c.code} value={c.code}>{c.code === country ? `${c.flag} +${c.dial}` : `${c.flag} ${c.name} +${c.dial}`}</option>)}
      </SearchableSelect>
      <input
        id={id}
        data-testid={testId}
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        // rule-policy: technical phone-field PHONE-AU shared phone field: libphonenumber format and check only; whether the number is required is unchanged.
        maxLength={40}
        value={text}
        readOnly={locked}
        // rule-policy: technical phone-au-no-zero 2026-12-06 owner (PHONE-AU-NO-ZERO): the Australian example without its 0; display only, no configurable value.
        placeholder={country === DEFAULT_PHONE_COUNTRY ? placeholder.replace(/^0(?=\d)/, "") : "Phone number"}
        aria-invalid={shown || invalid ? true : undefined}
        aria-describedby={shown ? `${id}-error` : undefined}
        onChange={(event) => {
          const typed = event.target.value;
          // PHONE-DIGITS-ONLY (owner 2026-12-21: "validation shouldnt allow alpha numeric"): a letter or other character is not taken; the field says why.
          // rule-policy: technical phone-digits-only 2026-12-21 owner (PHONE-DIGITS-ONLY): digits, spaces, + ( ) - . only; no configurable value.
          if (/[^\d\s+()\-.]/.test(typed)) { setTouched(true); setMessage("Use numbers only: a phone number has no letters."); return; }
          if (typed.replace(/\D/g, "").length > 15) return;
          const found = phoneCountry(typed);
          const c = found && getCountryCallingCode(found) === getCountryCallingCode(country) ? country : found ?? country;
          if (nationalDigits(typed, c).length > maxDigits(c)) return;
          commit(typed);
        }}
        onBlur={() => {
          setTouched(true);
          if (text.trim() && !problemFor(text, phoneCountry(text) ?? country)) setText(shownPhone(normalizePhone(text, phoneCountry(text) ?? country) ?? text));
        }}
        className={`${baseFieldClass} min-w-0 flex-1${locked ? lockedClass : ""}`}
      />
      </div>
      {/* // rule-policy: technical phone-field PHONE-AU shared phone field: libphonenumber format and check only; whether the number is required is unchanged. */}
      {/* EC-PHONE-AU: a saved national number ("0412 345 678") is kept in its international form, as the form checks it. */}
      <input ref={storedRef} name={name} type="text" tabIndex={-1} aria-hidden="true" required={required && !locked} defaultValue={value ? normalizePhone(value) ?? value : value} className="sr-only" />
      <FieldError id={`${id}-error`} message={shown} />
    </>
  );
}
