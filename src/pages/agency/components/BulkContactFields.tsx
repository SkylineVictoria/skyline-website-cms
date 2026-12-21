import { PhoneInput } from "@/components/feature/applicationInputs";
import { useState } from "react";
import { FieldError, WizardLabel as Label, WizardTextField } from "@/components/shared/wizard/fields";
import { emailProblem } from "../../../../supabase/functions/_shared/validation/person";
import BirthCountryField from "@/pages/agency/components/BirthCountryField";

/**
 * BULK-CONTACT (owner 2026-12-18: "dont show personal detail page"): the answers a passport cannot give (email, mobile and the
 * country of birth) asked on Upload all documents, under the residency question, so Personal details is passed over when the
 * passport filled the rest. Checked on Next as Personal details checks them.
 */
export default function BulkContactFields({ passportCountry, answers, errors, onChange }: {
  passportCountry: string;
  answers: Record<string, string>;
  errors: Record<string, string>;
  onChange: (name: string, value: string) => void;
}) {
  // EMAIL-MESSAGE (owner 2026-12-21): what is wrong with the email shows when the field is left, not only on Next.
  const [left, setLeft] = useState(false);
  const email = answers.email ?? "";
  return (
    <div className="mt-4 grid gap-4 sm:grid-cols-2" data-testid="bulk-contact">
      {/* // rule-policy: technical email-message 2026-12-21 owner (EMAIL-MESSAGE): the email check shown on leaving the field; no configurable value. */}
      <WizardTextField id="bulk-email" name="email" label="Student's email" type="email" value={email} error={errors.email || (left && email.trim() ? emailProblem(email) : "")} maxLength={200}
        onChange={(value) => onChange("email", value)} onBlur={() => setLeft(true)} />
      <div>
        {/* rule-policy: technical application-phone-required APPLICATION-PHONE-REQUIRED (owner 2026-12-10): the student's mobile, asked with the documents (BULK-CONTACT); no configurable value. */}
        <Label htmlFor="bulk-mobile" required>Mobile (or phone)</Label>
        <PhoneInput kind="any" id="bulk-mobile" name="mobile" value={answers.mobile ?? ""} required onValueChange={(value) => onChange("mobile", value)} />
        <FieldError text={errors.mobile} />
      </div>
      <div className="sm:col-span-2">
        <BirthCountryField passportCountry={passportCountry} answers={answers} errors={errors} onChange={onChange} />
      </div>
    </div>
  );
}
