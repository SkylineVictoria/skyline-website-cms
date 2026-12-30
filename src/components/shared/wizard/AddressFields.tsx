import { WIZARD_INPUT, FieldError, WizardLabel, WizardTextField } from "@/components/shared/wizard/fields";
import { ADDRESS_LINE_MAX, AU_STATES, isAustralia, type Address, type AddressProblems } from "../../../../supabase/functions/_shared/validation/person";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { useState } from "react";
import AddressAutocomplete, { type AddressPick, type AddressSearchFn } from "@/components/shared/application-form/AddressAutocomplete";

/**
 * An address: street, line 2, suburb, state, postcode and country. For Australia the state is a list (ACT, NSW, …) and the
 * postcode is four digits; the rules are addressProblems() in the shared validation module.
 */
export default function AddressFields({ idPrefix, value, errors, onChange, testIdPrefix, onPick, searchOnly, search, searchLabel, placeholder, australiaOnly }: {
  idPrefix: string;
  /** ADDRESS-SEARCH-ONLY (owner, 2026-12-08: "show only the search so there is no confusion; the user can only search"): with onPick, an
   *  Australian address is only searched and picked; the picked address shows as one line with Change. The typed fields come back only
   *  when the search service is unavailable. */
  searchOnly?: boolean;
  /** HOME-ADDRESS-SEARCH-ONLY (owner 2026-12-21: "search address shouldnt be allowing manually enter address"): an address abroad is
   *  searched with this function (the home country's search) and picked the same way; label and example of its search box. */
  search?: AddressSearchFn;
  searchLabel?: string;
  placeholder?: string;
  /** PAYROLL-ADDRESS-TFN: only an Australian address is possible, so the typed fields do not ask the country. */
  australiaOnly?: boolean;
  /** STREET-SEARCH: given, the Street address box searches Australian addresses and a picked result fills the fields. */
  onPick?: (pick: AddressPick) => void;
  value: Address;
  errors: AddressProblems;
  onChange: (field: keyof Address, value: string) => void;
  testIdPrefix?: string;
}) {
  const australian = isAustralia(value.country);
  const testId = (field: string) => (testIdPrefix ? `${testIdPrefix}${field}` : undefined);
  const [searching, setSearching] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  // rule-policy: technical address-search-only 2026-12-08 owner (ADDRESS-SEARCH-ONLY): the address is picked from the search; display only, no configurable value.
  // rule-policy: technical home-address-search-only 2026-12-21 owner (HOME-ADDRESS-SEARCH-ONLY): an address abroad is picked from its country's search; no configurable value.
  if (searchOnly && onPick && (australian || search) && !unavailable) {
    const picked = australian ? Boolean(value.street && value.suburb && value.state && value.postcode) : Boolean(value.street && value.suburb);
    const problem = errors.street || errors.suburb || errors.state || errors.postcode || errors.line2 || errors.country;
    if (picked && !searching) {
      return <div data-testid={testId("address_picked")}>
        <WizardLabel htmlFor={`${idPrefix}street`}>{australiaOnly && searchLabel ? searchLabel : "Address"}</WizardLabel>
        <div className="flex items-start gap-3 rounded-md border border-background-300 bg-background-50 px-3 py-2.5">
          <i className="ri-map-pin-line mt-0.5 text-base leading-none text-primary-600" aria-hidden="true" />
          <span className="min-w-0 flex-1 text-sm text-foreground-950">{(australian ? [value.line2, value.street, `${value.suburb} ${value.state.toUpperCase()} ${value.postcode}`]
            : [value.line2, value.street, [value.suburb, value.state, value.postcode].filter(Boolean).join(" "), value.country]).filter(Boolean).join(", ")}</span>
          <button type="button" id={`${idPrefix}street`} onClick={() => setSearching(true)} className="shrink-0 text-sm font-semibold text-primary-700 underline underline-offset-2 hover:text-primary-800">Change</button>
        </div>
        <FieldError text={problem} />
      </div>;
    }
    return <div>
      {/* // rule-policy: technical address-search-only 2026-12-08 owner (ADDRESS-SEARCH-ONLY): the address is picked from the search; display only, no configurable value. */}
      <AddressAutocomplete inputId={`${idPrefix}street`} label={searchLabel ?? "Search the address"} required testId={testId("address_search")} search={search} placeholder={placeholder}
        error={problem && !picked ? "Search for the address and pick it from the list." : problem} onUnavailable={() => setUnavailable(true)}
        onPick={(pick) => { onPick(pick); setSearching(false); }} />
      {picked ? <button type="button" onClick={() => setSearching(false)} className="text-sm font-semibold text-foreground-700 underline underline-offset-2">Keep the current address</button> : null}
    </div>;
  }
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        {/* // rule-policy: technical street-search 2026-12-08 owner (STREET-SEARCH): the Street address box is the address search; layout only, no configurable value. */}
        {onPick && australian ? <AddressAutocomplete inputId={`${idPrefix}street`} label="Street address" name="address_street" value={value.street} error={errors.street}
          maxLength={ADDRESS_LINE_MAX} testId={testId("address_street")} onType={(v) => onChange("street", v)} onPick={onPick} /> :
        <WizardTextField id={`${idPrefix}street`} name="address_street" label="Street address" value={value.street} error={errors.street} maxLength={ADDRESS_LINE_MAX}
          autoComplete="address-line1" testId={testId("address_street")} onChange={(v) => onChange("street", v)} />}
      </div>
      <div className="sm:col-span-2">
        <WizardTextField id={`${idPrefix}line2`} name="address_line2" label="Address line 2" required={false} value={value.line2} error={errors.line2} maxLength={ADDRESS_LINE_MAX}
          autoComplete="address-line2" testId={testId("address_line2")} onChange={(v) => onChange("line2", v)} />
      </div>
      <WizardTextField id={`${idPrefix}suburb`} name="address_suburb" label="Suburb or city" value={value.suburb} error={errors.suburb} maxLength={ADDRESS_LINE_MAX}
        autoComplete="address-level2" testId={testId("address_suburb")} onChange={(v) => onChange("suburb", v)} />
      {australian ? (
        <div>
          <WizardLabel htmlFor={`${idPrefix}state`}>State or territory</WizardLabel>
          <SearchableSelect id={`${idPrefix}state`} name="address_state" value={value.state.toUpperCase()} aria-invalid={Boolean(errors.state)} className={WIZARD_INPUT}
            data-testid={testId("address_state")} onChange={(e) => onChange("state", e.target.value)}>
            <option value="">Select</option>
            {AU_STATES.map((state) => <option key={state} value={state}>{state}</option>)}
          </SearchableSelect>
          <FieldError text={errors.state} />
        </div>
      ) : (
        <WizardTextField id={`${idPrefix}state`} name="address_state" label="State or region" required={false} value={value.state} error={errors.state} maxLength={ADDRESS_LINE_MAX}
          autoComplete="address-level1" testId={testId("address_state")} onChange={(v) => onChange("state", v)} />
      )}
      <WizardTextField id={`${idPrefix}postcode`} name="address_postcode" label="Postcode" required={australian} value={value.postcode} error={errors.postcode}
        maxLength={australian ? 4 : 20} inputMode={australian ? "numeric" : undefined} autoComplete="postal-code" testId={testId("address_postcode")} onChange={(v) => onChange("postcode", v)} />
      {australiaOnly ? null : <WizardTextField id={`${idPrefix}country`} name="address_country" label="Country" value={value.country} error={errors.country} maxLength={ADDRESS_LINE_MAX}
        autoComplete="country-name" testId={testId("address_country")} onChange={(v) => onChange("country", v)} />}
    </div>
  );
}
