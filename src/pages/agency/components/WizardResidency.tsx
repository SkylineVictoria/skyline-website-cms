import { brandText } from "@/lib/brandText";
import { FieldError, WIZARD_LABEL as LABEL } from "@/components/shared/wizard/fields";
import { PR_ANSWER, isDomesticPassport } from "@/pages/agency/lib/residency";

function YesNo({ name, label, value, error, onChange }: { name: string; label: string; value: string; error?: string; onChange: (value: string) => void }) {
  return (
    <fieldset data-testid={`wizard-${name}`}>
      <legend className={LABEL}>{label} <span className="text-primary-600">*</span></legend>
      <div className="flex gap-5 text-sm">
        {(["Yes", "No"] as const).map((option) => (
          <label key={option} className="flex items-start gap-2">
            <input type="radio" name={name} value={option} checked={value === option} onChange={() => onChange(option)} className="mt-0.5" /> {option}
          </label>
        ))}
      </div>
      <FieldError text={error} />
    </fieldset>
  );
}

/**
 * Shown under the passport once it is uploaded (owner, 2026-11-25): an Australian / New Zealand passport needs no residency
 * question (Domestic); any other passport is asked about permanent residency (Yes: PR evidence next; No: the visa next).
 */
export function ResidencyQuestions({ issuingCountry, answers, errors, onChange, prSubclass, tempSubclass }: {
  /** TEMP-VISA-NOT-PR: a temporary visa subclass read from the uploaded visa: not a permanent resident, the question is not asked. */
  tempSubclass?: string;
  issuingCountry: string;
  /** PR-FROM-VISA: the permanent visa subclass read from the uploaded visa: the question is not asked. */
  prSubclass?: string;
  answers: Record<string, string>;
  errors: Record<string, string>;
  onChange: (name: string, value: string) => void;
}) {
  if (isDomesticPassport(issuingCountry)) {
    return (
      <p className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50/60 px-4 py-3 text-sm text-emerald-900" data-testid="wizard-domestic">
        <i className="ri-checkbox-circle-line" aria-hidden="true" /> {issuingCountry.trim()} passport: a domestic student. No visa is needed.
      </p>
    );
  }
  // PR-FROM-VISA (owner, 2026-12-08: "if a PR copy was uploaded as the visa don't ask whether they are a permanent resident; for any other
  // visa it's fine to ask"): the uploaded PR visa answers it.
  // rule-policy: technical pr-from-visa 2026-12-08 owner (PR-FROM-VISA): a permanent visa subclass read from the uploaded visa answers the permanent-resident question; the subclass list is Home Affairs', no configurable value.
  if (prSubclass) {
    return (
      <p className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50/60 px-4 py-3 text-sm text-emerald-900" data-testid="wizard-residency-pr-visa">
        {/* // rule-policy: technical pr-from-visa 2026-12-08 owner (PR-FROM-VISA): the note shown instead of the question; wording only, no configurable value. */}
        <i className="ri-checkbox-circle-line" aria-hidden="true" /> Permanent visa (subclass {prSubclass}) uploaded: an Australian permanent resident, a <strong>domestic</strong> {brandText("student. SLIT verifies it before approval.")}
      </p>
    );
  }
  // TEMP-VISA-NOT-PR (owner 2026-12-21): a temporary visa read from the upload answers No.
  // rule-policy: technical temp-visa-not-pr 2026-12-21 owner (TEMP-VISA-NOT-PR): the note shown instead of the question; wording only, no configurable value.
  if (tempSubclass) {
    return (
      <p className="mt-5 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900" data-testid="wizard-residency-temp-visa">
        <i className="ri-earth-line" aria-hidden="true" /> Visa subclass {tempSubclass} uploaded: not a permanent visa, so an <strong>international</strong> student.
        The course is offered as <strong>CoE</strong>{brandText(". SLIT checks the visa before approval.")}
      </p>
    );
  }
  const pr = answers[PR_ANSWER] ?? "";
  return (
    <div className="mt-5 space-y-4 rounded-lg border border-background-200 bg-background-100/60 px-4 py-4" data-testid="wizard-residency">
      <YesNo name={PR_ANSWER} label="Are you an Australian permanent resident?" value={pr} error={errors[PR_ANSWER]} onChange={(value) => onChange(PR_ANSWER, value)} />
      {pr === "Yes" ? (
        <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-900" data-testid="wizard-residency-domestic">
          <i className="ri-checkbox-circle-line" aria-hidden="true" /> Permanent resident: a <strong>domestic</strong> {brandText("student. Next, upload the PR visa grant notice; it is read and checked, and SLIT verifies it before approval.")}
        </p>
      ) : null}
      {pr === "No" ? (
        <p className="rounded-md bg-sky-50 px-3 py-2 text-sm text-sky-900" data-testid="wizard-residency-international">
          <i className="ri-earth-line" aria-hidden="true" /> An <strong>international</strong> {brandText("student. Next, upload the current Australian visa grant notice or VEVO record so SLIT can see the visa status. The course is offered as")} <strong>CoE</strong>.
        </p>
      ) : null}
    </div>
  );
}
