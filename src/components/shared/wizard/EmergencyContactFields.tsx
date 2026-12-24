import { PhoneInput } from "@/components/feature/applicationInputs";
import { useState } from "react";
import { FieldError, WIZARD_INPUT, WizardLabel, WizardTextField } from "@/components/shared/wizard/fields";

// RELATIONSHIP-LIST (owner, 2026-12-08: "make it a drop-down with Other; only when Other is picked the user types"): the usual answers;
// Other opens a box for anything else. A saved answer not in the list shows as Other with its text.
// rule-policy: technical relationship-list 2026-12-08 owner (RELATIONSHIP-LIST): the emergency contact's relationship is picked from a list, Other typed; wording only, no configurable value.
const RELATIONSHIPS = ["Father", "Mother", "Parent", "Guardian", "Spouse / partner", "Brother", "Sister", "Relative", "Friend"];
import { EMERGENCY_NAME_MAX, EMERGENCY_RELATIONSHIP_MAX, type EmergencyContactProblems } from "../../../../supabase/functions/_shared/validation/person";
import SearchableSelect from "@/components/ui/SearchableSelect";

/**
 * Emergency contact: full name, phone (the shared country-code field, +61 first) and relationship. The phone keeps its value
 * (E.164) in a hidden input named `names.phone`; the screen reads it from the surrounding form or from its input event.
 * The rules are emergencyContactProblems() in the shared validation module.
 */
export default function EmergencyContactFields({ idPrefix, names, values, errors, who, onChange, testIdPrefix, hideRelationship = false }: {
  idPrefix: string;
  names: { name: string; phone: string; relationship: string };
  values: { name: string; phone: string; relationship: string };
  errors: EmergencyContactProblems;
  /** Who the contact is for, as the label says it: "the student" or "you". */
  who: string;
  onChange: (field: "name" | "relationship", value: string) => void;
  testIdPrefix?: string;
  /** The form version does not ask for the relationship (DYNAMIC-DOCUMENTS). */
  hideRelationship?: boolean;
}) {
  const known = RELATIONSHIPS.includes(values.relationship);
  const [other, setOther] = useState(() => Boolean(values.relationship.trim()) && !known);
  const showOther = other || (Boolean(values.relationship.trim()) && !known);
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <WizardTextField id={`${idPrefix}${names.name}`} name={names.name} label="Full name" value={values.name} error={errors.name} maxLength={EMERGENCY_NAME_MAX}
          testId={testIdPrefix ? `${testIdPrefix}${names.name}` : undefined} onChange={(value) => onChange("name", value)} />
      </div>
      <div>
        <WizardLabel htmlFor={`${idPrefix}${names.phone}`}>Phone number</WizardLabel>
        {/* // rule-policy: technical phone-field PHONE-AU shared phone field: libphonenumber format and check only; whether the number is required is unchanged. */}
        <PhoneInput id={`${idPrefix}${names.phone}`} name={names.phone} value={values.phone} required placeholder="0412 345 678" />
        {/* The phone field shows its own message for a wrong number; the screen's message only for an empty one (PHONE-AU-START, no double message). */}
        <FieldError text={values.phone?.trim() ? undefined : errors.phone} />
      </div>
      {hideRelationship ? null : <div>
        {/* // rule-policy: technical relationship-list 2026-12-08 owner (RELATIONSHIP-LIST): the emergency contact's relationship is picked from a list, Other typed; wording only, no configurable value. */}
        <WizardLabel htmlFor={`${idPrefix}${names.relationship}-pick`}>{`Relationship to ${who}`}</WizardLabel>
        <SearchableSelect id={`${idPrefix}${names.relationship}-pick`} name={showOther ? undefined : names.relationship} value={showOther ? "__other" : values.relationship}
          aria-invalid={Boolean(errors.relationship) && !showOther} className={WIZARD_INPUT} data-testid={testIdPrefix ? `${testIdPrefix}${names.relationship}` : undefined}
          onChange={(e) => {
            if (e.target.value === "__other") { setOther(true); if (known) onChange("relationship", ""); return; }
            setOther(false); onChange("relationship", e.target.value);
          }}>
          <option value="">Select</option>
          {RELATIONSHIPS.map((r) => <option key={r} value={r}>{r}</option>)}
          <option value="__other">Other</option>
        </SearchableSelect>
        {/* // rule-policy: technical relationship-list 2026-12-08 owner (RELATIONSHIP-LIST): the box for Other; wording only, no configurable value. */}
        {showOther ? <div className="mt-2"><WizardTextField id={`${idPrefix}${names.relationship}`} name={names.relationship} label="Other relationship" value={values.relationship}
          error={errors.relationship} placeholder="e.g. Uncle" maxLength={EMERGENCY_RELATIONSHIP_MAX} onChange={(value) => onChange("relationship", value)} /></div>
          : <FieldError text={errors.relationship} />}
      </div>}
    </div>
  );
}
