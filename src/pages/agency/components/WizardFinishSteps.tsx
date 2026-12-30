import { brandText } from "@/lib/brandText";
import type { FormDelta } from "../../../../supabase/functions/_shared/document-form";
import { TITLE_CHOICES } from "@/pages/agency/lib/wizardFinish";
import { useEffect, useState, type ReactNode } from "react";
import { PhoneInput } from "@/components/feature/applicationInputs";
import { institutionToday } from "@/lib/timeZone";
import AddressFields from "@/components/shared/wizard/AddressFields";
import type { AddressPick } from "@/components/shared/wizard/AddressSearch";
import { searchAddressIn } from "@/lib/addressSearch";
import { FieldError, WIZARD_INPUT as INPUT, WIZARD_LABEL as LABEL, WizardLabel as Label, WizardTextField } from "@/components/shared/wizard/fields";
import { HOME_ADDRESS_FIELDS, OSHC_SELF_CONFIRM, oshcTickNeeded, optionsOf, type FinishSummary } from "@/pages/agency/lib/wizardFinish";
import type { WizardQuestion } from "@/pages/agency/lib/wizardConfig";
import SearchableSelect from "@/components/ui/SearchableSelect";
import BirthCountryField from "@/pages/agency/components/BirthCountryField";
import { avetmissOptions, useAvetmissCodes } from "@/lib/avetmissCodes";
import { OTHER_LANGUAGE } from "@/pages/agency/lib/wizardConfig";
import { PriorEducationInput } from "@/pages/admin/components/avetmiss/AvetmissInputs";
import { parseCodeList, parsePriorEducation, serializeCodeList, serializePriorEducation } from "@/pages/admin/components/avetmiss/avetmissValues";
import { DeclarationTicks } from "@/pages/agency/components/ApplicationHandoff";
import type { DeclarationTick } from "@/pages/agency/lib/handoff";
import { formatPhone } from "../../../../supabase/functions/_shared/validation/phone";
import { emailProblem } from "../../../../supabase/functions/_shared/validation/person";
import { Link } from "react-router-dom";
import { STUDENT_LOCKED_FIELDS } from "@/lib/studentProfileLock";

const PERSONAL_LABELS: Record<string, string> = {
  title: "Title", gender: "Gender", first_name: "Given name", middle_name: "Middle name", last_name: "Surname", dob: "Date of birth",
  email: "Email", mobile: "Mobile (or phone)", nationality: "Nationality", citizenship: "Citizenship", birth_country: "Country of birth",
  place_of_birth: "Town / city of birth", passport_number: "Passport number", passport_expiry: "Passport expiry",
};
const PERSONAL_FIELDS = Object.keys(PERSONAL_LABELS);
// rule-policy: technical acm-std4-facts 2026-12-10 client (Q10): the answers stored for the Standard 4 facts; no configurable value.
const PRIOR_ANSWERS: [string, string][] = [["yes", "Yes"], ["no", "No"], ["unknown", "Not sure"]];
export const FIRST_NAME_SPACE_HINT = "Put middle names in the Middle name field; the USI checks only your first given name.";

/**
 * WIZARD-FULL (owner, 2026-11-23): the answer screens that finish the whole application inside the wizard: Personal details, Address,
 * About the student (AVETMISS), Study details and Declaration and submit. Options come from the application form's own fields
 * (portalSections), so the wizard and the form always offer the same answers and the database's submission check accepts them.
 */
// rule-policy: technical oshc-tick-no-certificate 2026-12-19 owner (OSHC-TICK-NO-CERTIFICATE): healthUploaded only decides whether the own-cover tick shows; no configurable value.
export default function WizardFinishSteps({ form = null, question, answers, errors, onChange, onAddress, summary, studentRole, onEdit, version = 0, passportCountry = "", onDeclarations, extraActions, signExtras, international = false, healthUploaded = false, identityLocked = false, policies }: {
  /** STUDIO-FORMS: the policies of this form version, to read before signing. */
  policies?: ReactNode;
  /** APPLICATION-IDENTITY-LOCK (owner 2026-12-22): the student already has a signed application or a Qualification; the identity details
   * come from the student record and only SLIT staff change them (a blank one may still be filled once). The database enforces it. */
  identityLocked?: boolean;
  /** DYNAMIC-DOCUMENTS: what this application's form version changes on Skyline's own questions. */
  form?: FormDelta | null;
  /** OSHC-TICK-NO-CERTIFICATE: a health insurance certificate is uploaded on this application. */
  healthUploaded?: boolean;
  /** ACM Q10: an overseas student (student visa) answers the previous-study questions on Study details. */
  international?: boolean;
  question: WizardQuestion;
  answers: Record<string, string>;
  errors: Record<string, string>;
  onChange: (name: string, value: string) => void;
  /** A picked address search result fills the address fields. */
  onAddress: (pick: AddressPick) => void;
  summary: FinishSummary;
  /** The student files their own application (the consent lines say "I" instead of "the student"). */
  studentRole: boolean;
  /** Goes back to an earlier screen by its id. */
  onEdit: (screen: string) => void;
  /** Changes when the answers were refilled from the draft (the phone box remounts to show the stored number). */
  version?: number;
  /** The issuing country read from the passport scan ("" when the scan gave none). */
  passportCountry?: string;
  /** APPLICATION-STUDENT-SIGNS: the student's ticked declarations ({ key: hash of the text shown }, complete when all ticked). */
  onDeclarations?: (ticked: Record<string, string>, complete: boolean, ticks: Record<string, DeclarationTick>) => void;
  /** Shown under the summary (the student's Request a change). */
  extraActions?: ReactNode;
  /** Shown under the declarations (a guest student's Create your password). */
  signExtras?: ReactNode;
}) {
  const v = (name: string) => answers[name] ?? "";
  // DYNAMIC-DOCUMENTS: a question this form version removed is not asked; a changed label, help or required follows the version.
  const gone = (name: string) => Boolean(form?.removed.includes(name));
  const labelFor = (name: string, label: string) => form?.changed[name]?.label ?? label;
  const helpFor = (name: string) => (form?.changed[name]?.help ? <p className="mt-1 text-xs text-foreground-600">{form.changed[name].help}</p> : null);
  const mustAnswer = (name: string, required: boolean) => form?.changed[name]?.required ?? required;
  // HOME-ADDRESS-SEARCH: the home country typed or picked, else the country on the passport (citizenship / nationality); never Australia.
  const homeCountry = [v("home_country"), v("citizenship"), v("nationality")].map((c) => c.replace(/\s+-\s+\d+$/, "").trim()).find((c) => c && !/^australia$/i.test(c)) ?? "";
  const { codes, error: codesError } = useAvetmissCodes();
  // One page, one time (owner, 2026-11-23): what the passport (or the student record) already filled was shown on the document
  // step, so Personal details asks only for what is still missing and does not show the rest again.
  const [prefilled, setPrefilled] = useState<Set<string>>(new Set());
  // EMAIL-MESSAGE (owner 2026-12-21): what is wrong with the email shows when the field is left, not only on Next.
  const [emailLeft, setEmailLeft] = useState(false);
  useEffect(() => {
    setPrefilled(new Set(PERSONAL_FIELDS.filter((name) => String(answers[name] ?? "").trim())));
    // Captured when the screen opens or the answers are refilled from the draft, not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, question.id]);
  // USI-FIRST-NAME (owner 2026-12-08): a given name with a space (e.g. a passport's "HIMANI GIRISHKUMAR") is shown with Middle name, so
  // middle names can be moved there: the USI Registry checks only the first given name.
  const firstHasSpace = /Ss+S/.test(String(answers.first_name ?? "").trim());
  // rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): locked identity details are not asked again; no configurable value.
  const lockedHere = (name: string) => identityLocked && STUDENT_LOCKED_FIELDS.has(name) && Boolean(String(answers[name] ?? "").trim());
  const ask = (name: string) => !lockedHere(name) && (!prefilled.has(name) || Boolean(errors[name]) || !String(answers[name] ?? "").trim()
    || (firstHasSpace && (name === "first_name" || name === "middle_name")));
  // rule-policy: technical email-message 2026-12-21 owner (EMAIL-MESSAGE): the email check shown on leaving the field; no configurable value.
  const text = (name: string, label: string, props: { required?: boolean; placeholder?: string; maxLength?: number; upper?: boolean; type?: string } = {}) => gone(name) ? null : (
    <WizardTextField id={`wizard-${name}`} name={name} label={labelFor(name, label)} value={v(name)} required={mustAnswer(name, props.required ?? true)} maxLength={props.maxLength ?? 200}
      error={errors[name] || (name === "email" && emailLeft && v(name).trim() ? emailProblem(v(name)) : "")} onBlur={name === "email" ? () => setEmailLeft(true) : undefined}
      placeholder={props.placeholder} upper={props.upper} type={props.type} onChange={(value) => onChange(name, value)}>{helpFor(name)}</WizardTextField>
  );
  // #wizard-title is the wizard's heading: the person's title field gets its own id
  const fieldId = (name: string) => (name === "title" ? "wizard-person-title" : `wizard-${name}`);
  const select = (name: string, label: string, options: string[] = optionsOf(name), required = true) => gone(name) ? null : (
    <div>
      <Label htmlFor={fieldId(name)} required={mustAnswer(name, required)}>{labelFor(name, label)}</Label>
      <SearchableSelect id={fieldId(name)} name={name} value={v(name)} aria-invalid={Boolean(errors[name])} className={INPUT} onChange={(e) => onChange(name, e.target.value)}>
        <option value="">Select</option>
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </SearchableSelect>
      {helpFor(name)}
      <FieldError text={errors[name]} />
    </div>
  );
  const radios = (name: string, label: string, options: string[] = optionsOf(name)) => gone(name) ? null : (
    <fieldset>
      <legend className={LABEL}>{labelFor(name, label)}{mustAnswer(name, true) ? <span className="text-primary-600"> *</span> : null}</legend>
      <div className="flex flex-col gap-2 text-sm sm:flex-row sm:flex-wrap sm:gap-x-5">
        {options.map((option) => (
          <label key={option} className="flex items-start gap-2">
            <input type="radio" name={name} value={option} checked={v(name) === option} onChange={() => onChange(name, option)} className="mt-0.5" /> {option}
          </label>
        ))}
      </div>
      {helpFor(name)}
      <FieldError text={errors[name]} />
    </fieldset>
  );

  const tick = (name: string, label: string) => (
    <label className="flex items-start gap-2 text-sm text-foreground-800">
      <input type="checkbox" name={name} checked={v(name) === "Yes"} onChange={(e) => onChange(name, e.target.checked ? "Yes" : "")} className="mt-0.5 h-4 w-4 accent-primary-500" />
      <span className="leading-snug">{label}</span>
    </label>
  );

  return (
    <div className="space-y-5">
      <div>
        <h3 className="font-heading text-base font-semibold text-foreground-950">{question.title}</h3>
        <p className="mt-1 text-sm text-foreground-600">{question.subtitle}</p>
      </div>

      {question.id === "personal" ? (
        <div className="space-y-4">
          {/* Only what is missing is asked; what the passport and the student record filled is not shown again. */}
          {/* BIRTH-COUNTRY-FILL (owner 2026-12-21): not "Nothing else is needed" while the country of birth is still empty (it is always shown below). */}
          {PERSONAL_FIELDS.every((name) => (name === "birth_country" ? Boolean(v("birth_country").trim()) : !ask(name) || name === "middle_name" || name === "title")) ? (
            <p className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-4 py-3 text-sm text-emerald-900" data-testid="wizard-personal-done">
              <i className="ri-checkbox-circle-line" aria-hidden="true" /> Nothing else is needed here. Press Next.
            </p>
          ) : null}
          {identityLocked ? (
            <p className="flex flex-wrap items-center gap-1.5 rounded-lg border border-background-200 bg-background-50 px-4 py-3 text-sm text-foreground-700" data-testid="wizard-identity-locked">
              <i className="ri-lock-line" aria-hidden="true" />{brandText("Name, title, gender, date and place of birth, nationality and citizenship come from the student record and can only be corrected by SLIT staff.")}
              <Link to="/agency/messages" className="font-semibold text-primary-700 underline">{brandText("Ask SLIT staff to correct this")}</Link>
            </p>
          ) : null}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* WIZARD-TITLE (owner 2026-12-18): the title is always shown (filled from the passport's gender where known) so it can be changed.
                PERSONAL-SKIP (owner 2026-12-21: "no need"): a title already set (from the gender) is not shown again; it stays in the summary. */}
            {/* // rule-policy: technical personal-skip 2026-12-21 owner (PERSONAL-SKIP): the title is asked only when missing; no configurable value. */}
            {ask("title") && select("title", "Title", TITLE_CHOICES.includes(v("title")) || !v("title") ? TITLE_CHOICES : [...TITLE_CHOICES, v("title")])}
            {ask("gender") ? radios("gender", "Gender") : null}
            {ask("first_name") ? (
              <WizardTextField id="wizard-first_name" name="first_name" label="Given name" value={v("first_name")} error={errors.first_name} maxLength={200} onChange={(value) => onChange("first_name", value)}>
                {firstHasSpace ? <p className="mt-1 text-xs text-amber-800" data-testid="first-name-space-hint">{FIRST_NAME_SPACE_HINT}</p> : null}
              </WizardTextField>
            ) : null}
            {ask("middle_name") && (!prefilled.size || firstHasSpace) ? text("middle_name", "Middle name", { required: false }) : null}
            {ask("last_name") ? text("last_name", "Surname") : null}
            {ask("dob") ? text("dob", "Date of birth", { type: "date" }) : null}
            {ask("email") ? text("email", "Email", { type: "email" }) : null}
            {ask("mobile") ? (
              <div>
                {/* // rule-policy: technical application-phone-required APPLICATION-PHONE-REQUIRED (owner 2026-12-10): a mobile or phone number for the student, asked here when missing, with the shared phone field (country picker, AU 9 digits); no configurable value. */}
                <Label htmlFor="wizard-mobile" required>Mobile (or phone)</Label>
                <PhoneInput kind="any" key={`mobile-${version}`} id="wizard-mobile" name="mobile" value={v("mobile")} required onValueChange={(value) => onChange("mobile", value)} />
                <FieldError text={errors.mobile} />
              </div>
            ) : null}
            {ask("nationality") ? select("nationality", "Nationality") : null}
            {ask("citizenship") ? select("citizenship", "Country of citizenship") : null}
            {/* USI-WIZARD-LOCATE (owner 2026-12-08): always asked when empty, before the USI screen (the USI Registry search needs it). */}
            {/* // rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value. */}
            {ask("place_of_birth") ? text("place_of_birth", "Town / city of birth", { placeholder: "As on the passport", maxLength: 80 }) : null}
            {ask("passport_number") ? text("passport_number", "Passport number", { upper: true, maxLength: 20 }) : null}
            {ask("passport_expiry") ? text("passport_expiry", "Passport expiry date", { type: "date" }) : null}
            {/* Owner 2026-11-25: always asked; "Were you born in {passport country}?" when the passport gave its issuing country. */}
            {lockedHere("birth_country") ? null : <BirthCountryField passportCountry={passportCountry} answers={answers} errors={errors} onChange={onChange} />}
          </div>
        </div>
      ) : null}

      {question.id === "address" ? (
        <div className="space-y-4">
          {/* ADDRESS-SEARCH-ONLY (owner, 2026-12-08): only the search; the picked address shows as one line with Change. */}
          <AddressFields onPick={onAddress} searchOnly idPrefix="wizard-address-" value={{ street: v("au_street"), line2: v("au_line2"), suburb: v("au_suburb"), state: v("au_state"), postcode: v("au_zip"), country: v("au_country") || "Australia" }}
            errors={{ street: errors.au_street, line2: errors.au_line2, suburb: errors.au_suburb, state: errors.au_state, postcode: errors.au_zip, country: errors.au_country }}
            onChange={(field, value) => onChange({ street: "au_street", line2: "au_line2", suburb: "au_suburb", state: "au_state", postcode: "au_zip", country: "au_country" }[field], value)} />
          {/* WIZARD-OPTIONAL-DOCS (owner 2026-12-19): the home country address, optional for now; an overseas driving licence fills it, else it is typed. */}
          {/* // rule-policy: technical wizard-optional-docs 2026-12-19 owner (WIZARD-OPTIONAL-DOCS): optional home country address; no configurable value. */}
          {international || HOME_ADDRESS_FIELDS.some((name) => v(name).trim()) ? (
            <div className="space-y-3 border-t border-background-200 pt-4" data-testid="wizard-home-address">
              <div>
                <p className="text-sm font-semibold text-foreground-950">Home country address <span className="font-normal text-foreground-600">(optional)</span></p>
                <p className="text-xs text-foreground-600">{homeCountry ? `Search the student's address in ${homeCountry} and pick it from the list.` : "Type the student's home country address."}</p>
              </div>
              {/* HOME-ADDRESS-SEARCH (owner 2026-12-21: "cant we call google api for address and home country we already have from passport"): the home
                  country comes from the passport (citizenship); the address is searched on Google Maps in that country and fills the lines below. */}
              {/* // rule-policy: technical home-address-search 2026-12-21 owner (HOME-ADDRESS-SEARCH): search in the passport's country; no configurable value. */}
              {/* HOME-ADDRESS-SEARCH-ONLY (owner 2026-12-21: "search address shouldnt be allowing manually enter address"): with the home country
                  known, the address is only searched and picked (one line with Change); the lines are typed only when the search is unavailable. */}
              <AddressFields key={homeCountry} idPrefix="wizard-home-" testIdPrefix="home-" searchOnly={!!homeCountry}
                search={homeCountry ? searchAddressIn(homeCountry) : undefined} searchLabel={`Search the address in ${homeCountry}`} placeholder={`Start typing the street address in ${homeCountry}`}
                onPick={homeCountry ? (pick) => {
                  const lines: Record<string, string> = { home_street: pick.line, home_line2: pick.line2, home_suburb: pick.suburb, home_state: pick.state, home_zip: pick.postcode, home_country: pick.country || homeCountry };
                  for (const [name, value] of Object.entries(lines)) onChange(name, value ?? "");
                } : undefined}
                value={{ street: v("home_street"), line2: v("home_line2"), suburb: v("home_suburb"), state: v("home_state"), postcode: v("home_zip"), country: v("home_country") || homeCountry }}
                errors={{ street: errors.home_street, line2: errors.home_line2, suburb: errors.home_suburb, state: errors.home_state, postcode: errors.home_zip, country: errors.home_country }}
                onChange={(field, value) => onChange({ street: "home_street", line2: "home_line2", suburb: "home_suburb", state: "home_state", postcode: "home_zip", country: "home_country" }[field], value)} />
            </div>
          ) : null}
        </div>
      ) : null}

      {question.id === "identifier" ? (
        <div className="space-y-5">
          {radios("atsi", "Is the student of Aboriginal or Torres Strait Islander origin?")}
          {select("employment", "Employment status")}
          {v("language_home") === OTHER_LANGUAGE ? (
            <div>
              {// rule-policy: technical english-optional 2026-12-18 owner: the English question is optional (blank is saved as the default answer); no configurable value.
              }
              <Label htmlFor="wizard-english_proficiency_code" required={false}>How well does the student speak English? (Optional)</Label>
              <SearchableSelect id="wizard-english_proficiency_code" name="english_proficiency_code" value={v("english_proficiency_code")} aria-invalid={Boolean(errors.english_proficiency_code)} className={INPUT}
                onChange={(e) => onChange("english_proficiency_code", e.target.value)}>
                <option value="">Select</option>
                {avetmissOptions(codes, "english_proficiency", v("english_proficiency_code")).map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
              </SearchableSelect>
              <FieldError text={errors.english_proficiency_code} />
            </div>
          ) : null}
          {radios("disability", "Do you consider yourself to have a disability, impairment or long-term condition?")}
          {v("disability") === "Yes" ? (
            <div>
              {/* Owner 2026-11-25: AVETMISS needs at least one disability type when the answer is Yes; every type from the
                  AVETMISS list (avetmiss_codes disability_type), more than one may be picked. */}
              <Label htmlFor="wizard-disability_types" required>Which types of disability? (choose all that apply)</Label>
              {codesError ? <p className="text-sm text-red-700">The disability list did not load: {codesError}</p> : (
                <SearchableSelect id="wizard-disability_types" name="disability_types" multiple value={parseCodeList(v("disability_types"))}
                  aria-invalid={Boolean(errors.disability_types)} className={INPUT}
                  onChange={(e) => onChange("disability_types", serializeCodeList(Array.from(e.target.selectedOptions, (o) => o.value).filter(Boolean)))}>
                  {avetmissOptions(codes, "disability_type").map((o) => <option key={o.code} value={o.code}>{`${o.label} - ${o.code}`}</option>)}
                </SearchableSelect>
              )}
              <FieldError text={errors.disability_types} />
            </div>
          ) : null}
          {radios("secondary_enrolled", "Is the student still enrolled in secondary (high) school?")}
          {select("school_level", "Highest completed school level")}
          {/* AVETMISS-SUBMIT-FIX (owner 2026-11-26): NCVER needs the year the highest school level was completed (not for "did not go to school"). */}
          {v("school_level") && !/ - 02$/.test(v("school_level")) ? (
            <div>
              <Label htmlFor="wizard-year_completed" required>Year that school level was completed</Label>
              <input id="wizard-year_completed" name="year_completed" inputMode="numeric" maxLength={4} placeholder="e.g. 2015" value={v("year_completed")}
                aria-invalid={Boolean(errors.year_completed)} className={INPUT} onChange={(e) => onChange("year_completed", e.target.value.replace(/\D/g, "").slice(0, 4))} />
              <FieldError text={errors.year_completed} />
            </div>
          ) : null}
          {radios("prior_ed", "Has the student successfully completed any prior education?")}
          {v("prior_ed") === "Yes" ? (
            <fieldset>
              <legend className={LABEL}>Prior qualifications completed <span className="text-primary-600">*</span></legend>
              <PriorEducationInput codes={codes} rows={(() => { const rows = parsePriorEducation(v("prior_education")); return rows.length ? rows : [{ code: "", recognition: "", name: "" }]; })()}
                onChange={(next) => onChange("prior_education", serializePriorEducation(next))} />
              <FieldError text={errors.prior_education} />
            </fieldset>
          ) : null}
        </div>
      ) : null}

      {question.id === "study" ? (
        <div className="space-y-5">
          {select("study_reason", "Main reason for doing this course")}
          {radios("rpl", "Apply for Recognition of Prior Learning (RPL) or Credit Transfer?")}
          {v("rpl") === "Yes" ? <p className="text-xs text-foreground-600">{brandText("SLIT will ask for the supporting documents (prior qualifications, transcripts) after the application is submitted.")}</p> : null}
          {select("oshc_require", brandText("Should SLIT arrange Overseas Student Health Cover (OSHC)?"))}
          {v("oshc_require") === "Yes" ? text("oshc_start_date", "Preferred cover start date", { type: "date", required: false }) : null}
          {v("oshc_require") === "Already Have" && !healthUploaded ? <p className="text-xs text-foreground-600" data-testid="oshc-no-certificate">No health insurance certificate is uploaded, so the student confirms below that they will keep their own cover and show proof when asked.</p> : null}
          {oshcTickNeeded(v("oshc_require"), healthUploaded) ? (studentRole
            ? <div>{tick("oshc_self_confirm", OSHC_SELF_CONFIRM)}<FieldError text={errors.oshc_self_confirm} /></div>
            // OSHC-STUDENT-TICKS: the student's own statement; staff and agents only see it.
            : <div data-testid="oshc-student-ticks"><label className="flex items-start gap-2 text-sm text-foreground-600">
                <input type="checkbox" checked={v("oshc_self_confirm") === "Yes"} disabled readOnly className="mt-0.5 h-4 w-4 accent-primary-500" />
                <span className="leading-snug">{OSHC_SELF_CONFIRM}</span></label>
                <p className="mt-1 text-xs text-foreground-500">The student ticks this themselves when they review and sign the application.</p></div>) : null}
          {v("oshc_require") === "Already Have" ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {text("oshc_provider", "Provider", { required: false })}
              {text("oshc_policy_number", "Policy number", { required: false })}
              {text("oshc_expiry", "Policy expiry", { type: "date", required: false })}
            </div>
          ) : null}
          {select("hear_about", brandText("How did the student hear about SLIT?"))}
          {international ? (
            // ACM Q10 (client 2026-12-10): Standard 4 previous-study facts for overseas students; staff confirm them with evidence on the student record.
            <fieldset className="space-y-3 rounded-lg border border-background-200 p-4" data-testid="wizard-prior-au-study">
              <legend className={LABEL}>Previous study in Australia <span className="text-primary-600">*</span></legend>
              <p className="text-xs text-foreground-600">Has the student studied with another Australian registered provider (school, college or university) on a student visa before?</p>
              <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
                {PRIOR_ANSWERS.map(([value, label]) => (
                  <label key={value} className="flex items-center gap-2"><input type="radio" name="prior_au_study" value={value} checked={v("prior_au_study") === value} onChange={() => onChange("prior_au_study", value)} /> {label}</label>
                ))}
              </div>
              <FieldError text={errors.prior_au_study} />
              {v("prior_au_study") === "yes" ? <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {text("prior_au_provider", "Provider")}
                {text("prior_au_course", "Main (principal) course")}
                {text("prior_principal_commenced", "Date that course started", { type: "date", required: false })}
                <fieldset>
                  <legend className={LABEL}>Was that course completed? <span className="text-primary-600">*</span></legend>
                  <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
                    {PRIOR_ANSWERS.map(([value, label]) => (
                      <label key={value} className="flex items-center gap-2"><input type="radio" name="prior_principal_completed" value={value} checked={v("prior_principal_completed") === value} onChange={() => onChange("prior_principal_completed", value)} /> {label}</label>
                    ))}
                  </div>
                  <FieldError text={errors.prior_principal_completed} />
                </fieldset>
                {v("prior_principal_completed") === "yes" ? text("prior_principal_completed_on", "Date completed", { type: "date", required: false }) : null}
                {text("prior_original_coes", "CoE number(s), if known", { required: false })}
                {text("prior_exception_claimed", "Any special circumstance (e.g. the provider closed)", { required: false })}
              </div> : null}
            </fieldset>
          ) : null}
        </div>
      ) : null}

      {question.id === "declare" ? (
        <div className="space-y-5">
          <div className="rounded-lg border border-background-200 bg-background-100/60 p-4 text-sm">
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
              <dt className="text-foreground-500">Student</dt><dd className="font-medium text-foreground-900">{summary.name || "—"}</dd>
              <dt className="text-foreground-500">Course</dt><dd className="font-medium text-foreground-900">{summary.course || "—"}</dd>
              <dt className="text-foreground-500">Intake</dt><dd className="font-medium text-foreground-900" data-testid="wizard-review-intake">{summary.intake || "—"}</dd>
              {/* APPLICATION-PHONE-REQUIRED: the number from Personal details (Change goes back there). */}
              <dt className="text-foreground-500">Mobile (or phone)</dt><dd className="font-medium text-foreground-900">{v("mobile") ? formatPhone(v("mobile")) : "—"}
                <button type="button" onClick={() => onEdit("personal")} className="ml-2 cursor-pointer text-xs font-semibold text-primary-700 hover:underline" data-testid="wizard-mobile-change">Change</button></dd>
              <dt className="text-foreground-500">Documents</dt><dd className="text-foreground-800">{summary.documents.length ? summary.documents.join(", ") : "—"}</dd>
            </dl>
            <div className="mt-3 flex flex-wrap gap-3 text-xs font-semibold text-primary-700">
              {[["personal", "Personal details"], ["address", "Address"], ["course", "Course"], ["study", "Study details"]].map(([id, label]) => (
                <button key={id} type="button" onClick={() => onEdit(id)} className="cursor-pointer hover:underline"><i className="ri-edit-line" aria-hidden="true" /> {label}</button>
              ))}
            </div>
          </div>
          {extraActions ? <div>{extraActions}</div> : null}
          {/* APPLICATION-STUDENT-SIGNS (owner, 2026-11-25): only the student signs, each declaration ticked on its own; the text
              shown comes from the server and its hash is recorded with the signature. */}
          {studentRole ? (
            <div className="space-y-2">
              <p className={LABEL}>Read and sign</p>
              {policies}
              <DeclarationTicks who="student" onChange={(ticked, complete, ticks) => onDeclarations?.(ticked, complete, ticks)} />
              {signExtras}
              <p className="text-xs text-foreground-600">Signed electronically as <strong className="font-medium text-foreground-900">{v("declaration_name") || summary.name || "you"}</strong> on {v("declaration_date") || institutionToday()}.
                If you are under 18, a parent or guardian signs next.</p>
              <FieldError text={errors.declaration_read || errors.consent} />
            </div>
          ) : (
            <div className="rounded-lg border border-sky-200 bg-sky-50/60 p-4 text-sm text-sky-950" data-testid="wizard-student-signs">
              <i className="ri-quill-pen-line" aria-hidden="true" /> Only the student can sign: next, the application is sent to them to review, change what is theirs
              to change, and read and sign the declarations (with a parent or guardian if they are under 18). It is view-only for you while they have it.
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
