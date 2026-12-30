// INDUCTION-INTERACTIVE (owner 2026-12-22): the student's address, mobile, email and emergency contact on the induction form: read, and changed
// here with Edit. Everything else on the form is read-only. A save goes straight to the student profile and its change log.
// rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): fixed rule in fixedRules.ts; the database checks again; no configurable value.
import { brandText } from "@/lib/brandText";
import { useRef, useState } from "react";
import AddressFields from "@/components/shared/wizard/AddressFields";
import EmergencyContactFields from "@/components/shared/wizard/EmergencyContactFields";
import { FieldError, WizardLabel, WizardTextField } from "@/components/shared/wizard/fields";
import { PhoneInput } from "@/components/feature/applicationInputs";
import { contactAddress, contactChanges, contactProblems, type ContactProblems, type InductionContact } from "@/lib/inductionInteractive";

// rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): layout, wording or size only; no configurable value.
const BTN = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";

export default function InductionContactCard({ value, canEdit, editing, onEditing, onSave }: {
  value: InductionContact; canEdit: boolean; editing: boolean; onEditing: (on: boolean) => void;
  onSave: (changes: Partial<InductionContact>) => Promise<void>;
}) {
  const [draft, setDraft] = useState<InductionContact>(value);
  const [errors, setErrors] = useState<ContactProblems>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const set = (patch: Partial<InductionContact>) => setDraft((d) => ({ ...d, ...patch }));

  const save = async () => {
    // the emergency contact's phone field keeps its number in its own input
    const phone = box.current?.querySelector<HTMLInputElement>('input[name="induction_ec_phone"]')?.value ?? draft.emergencyPhone;
    const next = { ...draft, emergencyPhone: phone };
    setDraft(next);
    const problems = contactProblems(value, next), changes = contactChanges(value, next);
    setErrors(problems); setError("");
    if (Object.keys(problems).length) { setError("Check the details marked in red."); return; }
    if (!Object.keys(changes).length) { onEditing(false); return; }
    setSaving(true);
    try { await onSave(changes); setNotice("Saved. Your student profile is updated."); onEditing(false); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setSaving(false); }
  };

  const rows: [string, string][] = [["Address", contactAddress(value)], ["Mobile", value.mobile], ["Email", value.email],
    ["Emergency contact", [value.emergencyName, value.emergencyRelationship].filter(Boolean).join(" · ")], ["Emergency number", value.emergencyPhone]];
  return <section className="rounded-lg border border-primary-200" data-testid="induction-contact" ref={box}>
    <div className="flex items-center justify-between gap-3 rounded-t-lg bg-primary-50 px-3 py-2.5">
      <div><h3 className="font-heading font-semibold text-foreground-950">Contact details</h3><p className="text-xs text-foreground-600">Check these are current. You can change them here.</p></div>
      {canEdit && !editing ? <button type="button" className={`${BTN} border-primary-600 bg-background-50 text-primary-800`} onClick={() => { setDraft(value); setErrors({}); setError(""); setNotice(""); onEditing(true); }} data-testid="induction-contact-edit">
        <i className="ri-pencil-line" aria-hidden="true" />Edit</button> : null}
    </div>
    {/* // rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): layout, wording or size only; no configurable value. */}
    {notice && !editing ? <p role="status" className="mx-3 mt-3 rounded-md bg-green-50 px-3 py-2 text-green-800">{notice}</p> : null}
    {!editing ? <dl className="divide-y divide-background-200">
      {rows.map(([label, text]) => <div key={label} className="grid grid-cols-3 gap-2 px-3 py-2"><dt className="text-xs text-foreground-500">{label}</dt><dd className="col-span-2 break-words">{text || <span className="text-amber-800">Not given</span>}</dd></div>)}
    </dl> : <div className="space-y-5 p-3">
      <AddressFields idPrefix="induction-address-" testIdPrefix="induction-" searchOnly
        value={{ street: draft.street, line2: draft.line2, suburb: draft.suburb, state: draft.state, postcode: draft.postcode, country: "Australia" }}
        errors={{ street: errors.street, line2: errors.line2, suburb: errors.suburb, state: errors.state, postcode: errors.postcode }}
        onPick={(p) => set({ street: p.line, line2: p.line2, suburb: p.suburb, state: p.state.toUpperCase(), postcode: p.postcode })}
        onChange={(field, v) => { if (field !== "country") set({ [field]: v }); }} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <WizardLabel htmlFor="induction-mobile">Mobile number</WizardLabel>
          {/* // rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): layout, wording or size only; no configurable value. */}
          <PhoneInput id="induction-mobile" name="induction_mobile" kind="mobile" required value={draft.mobile} onChange={(mobile) => set({ mobile })} testId="induction-mobile" />
          <FieldError text={draft.mobile.trim() ? undefined : errors.mobile} />
        </div>
        {/* // rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): layout, wording or size only; no configurable value. */}
        <WizardTextField id="induction-email" name="induction_email" label="Email address" type="email" maxLength={254} autoComplete="email" value={draft.email} error={errors.email} onChange={(email) => set({ email })} testId="induction-email">
          <p className="mt-1 text-xs text-foreground-600">{brandText("SLIT sends your emails here. Your portal sign-in email stays the same.")}</p>
        </WizardTextField>
      </div>
      <div>
        <h4 className="mb-2 font-semibold text-foreground-950">Emergency contact</h4>
        <EmergencyContactFields idPrefix="induction-ec-" who="you" names={{ name: "induction_ec_name", phone: "induction_ec_phone", relationship: "induction_ec_relationship" }}
          values={{ name: draft.emergencyName, phone: draft.emergencyPhone, relationship: draft.emergencyRelationship }}
          errors={{ name: errors.emergencyName, phone: errors.emergencyPhone, relationship: errors.emergencyRelationship }}
          onChange={(field, v) => set(field === "name" ? { emergencyName: v } : { emergencyRelationship: v })} />
      </div>
      {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-red-800" data-testid="induction-contact-error">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${BTN} border-primary-600 bg-primary-600 text-background-50`} disabled={saving} onClick={() => void save()} data-testid="induction-contact-save">
          {saving ? <i className="ri-loader-4-line animate-spin" aria-hidden="true" /> : null}Save changes</button>
        <button type="button" className={`${BTN} border-background-300`} disabled={saving} onClick={() => onEditing(false)}>Cancel</button>
      </div>
    </div>}
  </section>;
}
