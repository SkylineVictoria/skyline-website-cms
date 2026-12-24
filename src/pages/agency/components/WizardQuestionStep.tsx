import type { ReactNode } from "react";
import EmergencyContactFields from "@/components/shared/wizard/EmergencyContactFields";
import { FieldError, WIZARD_INPUT as INPUT, WIZARD_LABEL as LABEL, WizardLabel as Label, WizardTextField } from "@/components/shared/wizard/fields";
import IntakeSelect from "@/pages/agency/components/IntakeSelect";
import WizardUsiStep from "@/pages/agency/components/WizardUsiStep";
import { intakeKey, type OpenIntake } from "@/pages/agency/lib/intakes";
import { ENGLISH_LANGUAGE_CODE, ENGLISH_ONLY, OTHER_LANGUAGE, type WizardQuestion } from "@/pages/agency/lib/wizardConfig";
import SearchableSelect from "@/components/ui/SearchableSelect";
import type { FormDelta } from "../../../../supabase/functions/_shared/document-form";
import { avetmissOptions, useAvetmissCodes } from "@/lib/avetmissCodes";

/**
 * One answer screen. Inputs are plain form controls named after the application fields; the wizard reads them from the
 * surrounding form when Next is pressed, so the phone control keeps its own formatting and validation. The label, input,
 * error line and the emergency contact fields are the shared wizard components (also used by staff onboarding).
 */
// rule-policy: technical usi-wizard-locate USI-WIZARD-LOCATE (owner 2026-12-08): wizard USI step (permission first, automatic search, Is this yours?, automatic Verify); copied USI checks, wording and states only, limits stay in usi_limits(); no configurable value.
export default function WizardQuestionStep({ form = null, packageSlot, shownStart, question, answers, errors, courseOptions, courseIdOf, onChange, onIntake, onIntakesLoaded, onIntakeBusy, canAddIntake = false, onAddIntake, intakeReload = 0, applicationId, onGoTo, onSave, defaultLoad, onlyLoad, lockedNote }: {
  question: WizardQuestion;
  /** DYNAMIC-DOCUMENTS: what this application's form version changes on Skyline's own questions. */
  form?: FormDelta | null;
  /** MC-7: the courses of a package application ("Add another course to this application"), under the course and intake. */
  packageSlot?: ReactNode;
  answers: Record<string, string>;
  errors: Record<string, string>;
  /** Course labels ("CODE - Title") the student can apply for, from the database; null while loading, empty when none is open. */
  courseOptions: string[] | null;
  /** The course id behind a label (the intakes are listed per course). */
  courseIdOf: (label: string) => string | null;
  /** PREREQ-START-SHOWN (owner 2026-12-14): the Start date to show (the PreReq start when no Regular batch runs yet). */
  shownStart?: { text: string; prereq: boolean; loading?: boolean };
  onChange: (name: string, value: string) => void;
  /** The chosen intake (INT-01); the parent records its id and label. */
  onIntake: (intake: OpenIntake | null) => void;
  onIntakesLoaded: (intakes: OpenIntake[]) => void;
  /** WIZARD-NEXT-ONCE: the start's dependent data is still being read (Next waits). */
  onIntakeBusy?: (busy: boolean) => void;
  /** RTO Managers: "+ Add new intake…" opens the New intake drawer; `intakeReload` re-reads the list once one was added. */
  canAddIntake?: boolean;
  onAddIntake?: () => void;
  intakeReload?: number;
  /** CoE for an international student (picked to start with on the intake). */
  defaultLoad?: "coe" | "voe";
  /** Domestic (AU / NZ citizen, permanent resident) = VoE only, the other greyed out; student visa holders choose CoE or VoE. */
  onlyLoad?: "coe" | "voe";
  /** APPLICATION-STUDENT-SIGNS: the student sees the course and intake their agent set, view-only, with this (Request a change). */
  lockedNote?: ReactNode;
  /** The application (USI screen: Verify / find / create the USI with usi-service). */
  applicationId?: string;
  /** USI-MISMATCH-DETAIL: saves the answers (the USI screen's Verify again saves a corrected name / date of birth first). */
  onSave?: () => Promise<string>;
  /** Opens an earlier screen by its id (the USI screen links to the details the search needs). */
  onGoTo?: (screen: string) => void;
}) {
  // AVETMISS-LANGUAGES (owner 2026-11-25): the home language is chosen from the ASCL list (avetmiss_codes 'language'); the code is
  // saved as language_code and the name as language_other. Until that list is in the database the old text box stays.
  const { codes } = useAvetmissCodes();
  const languages = avetmissOptions(codes, "language", answers.language_code).filter((o) => o.code !== ENGLISH_LANGUAGE_CODE)
    .sort((a, b) => a.label.localeCompare(b.label));
  const text = (name: string, label: string, props: { placeholder?: string; maxLength?: number; upper?: boolean } = {}) => (
    <WizardTextField id={`wizard-${name}`} name={name} label={form?.changed[name]?.label ?? label} value={answers[name] ?? ""} error={errors[name]} maxLength={props.maxLength ?? 200}
      placeholder={props.placeholder} upper={props.upper} onChange={(value) => onChange(name, value)} />
  );

  return (
    <div className="space-y-5">
      <div>
        <h3 className="font-heading text-base font-semibold text-foreground-950">{question.title}</h3>
        <p className="mt-1 text-sm text-foreground-600">{question.subtitle}</p>
      </div>

      {question.id === "language" ? (
        <div className="space-y-4">
          <fieldset>
            <legend className={LABEL}>{form?.changed.language_home?.label ?? "Language spoken at home"} <span className="text-primary-600">*</span></legend>
            <div className="flex flex-wrap gap-4 text-sm">
              {[[OTHER_LANGUAGE, "Yes, another language"], [ENGLISH_ONLY, "No, English only"]].map(([value, label]) => (
                <label key={value} className="flex items-center gap-2">
                  <input type="radio" name="language_home" value={value} checked={answers.language_home === value} onChange={() => onChange("language_home", value)} /> {label}
                </label>
              ))}
            </div>
            <FieldError text={errors.language_home} />
          </fieldset>
          {answers.language_home !== OTHER_LANGUAGE ? null : languages.length ? (
            <div>
              <Label htmlFor="wizard-language_code" required>Which language does the student speak?</Label>
              <SearchableSelect id="wizard-language_code" name="language_code" value={answers.language_code ?? ""} aria-invalid={Boolean(errors.language_other)} className={INPUT}
                onChange={(e) => { const hit = languages.find((o) => o.code === e.target.value); onChange("language_code", e.target.value); onChange("language_other", hit?.label ?? ""); }}>
                <option value="">Search for a language</option>
                {languages.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
              </SearchableSelect>
              <FieldError text={errors.language_other} />
            </div>
          ) : text("language_other", "Which language does the student speak?", { placeholder: "e.g. Hindi", maxLength: 100 })}
        </div>
      ) : null}

      {question.id === "usi" ? (
        // USI-WIZARD-LOCATE (owner 2026-12-08): permission, automatic search, "Is this yours?", automatic Verify of a typed USI.
        <WizardUsiStep applicationId={applicationId} answers={answers} value={answers.usi_number ?? ""} error={errors.usi_number} onUsi={(usi) => onChange("usi_number", usi)} onGoTo={onGoTo} onAnswer={onChange} onSave={onSave} />
      ) : null}

      {question.id === "emergency" ? (
        <EmergencyContactFields idPrefix="wizard-" names={{ name: "ec_name", phone: "ec_phone", relationship: "ec_relationship" }} who="the student" hideRelationship={form?.removed.includes("ec_relationship")}
          values={{ name: answers.ec_name ?? "", phone: answers.ec_phone ?? "", relationship: answers.ec_relationship ?? "" }}
          errors={{ name: errors.ec_name, phone: errors.ec_phone, relationship: errors.ec_relationship }}
          onChange={(field, value) => onChange(field === "name" ? "ec_name" : "ec_relationship", value)} />
      ) : null}

      {question.id === "course" && lockedNote ? (
        <div className="space-y-3" data-testid="wizard-course-locked">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 rounded-lg border border-background-200 bg-background-100/60 p-4 text-sm">
            <dt className="text-foreground-500">Course</dt><dd className="font-medium text-foreground-900">{answers.course || "—"}</dd>
            {/* WIZARD-INTAKE-FIELD (owner 2026-12-21): "Start Date" becomes "Intake"; read-only for the student on an application their consultant sent (Request a change). */}
            <dt className="text-foreground-500">Intake</dt><dd className="font-medium text-foreground-900" data-testid="wizard-start-shown">{shownStart?.loading ? <span className="inline-flex items-center gap-1 text-foreground-500" data-testid="wizard-start-loading"><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Loading the intake&hellip;</span> : (shownStart?.text || answers.preferred_intake) || "—"}</dd>
          </dl>
          {packageSlot}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-foreground-600" data-testid="wizard-intake-readonly"><span><i className="ri-lock-line" aria-hidden="true" /> Your consultant set the agency, course, intake and fees.</span> {lockedNote}</div>
        </div>
      ) : question.id === "course" ? (
        <div className="grid grid-cols-1 gap-4">
          <div>
            <Label htmlFor="wizard-course">{form?.changed.courses_of_interest?.label ?? "Course"}</Label>
            <SearchableSelect id="wizard-course" name="course" value={answers.course ?? ""} aria-invalid={Boolean(errors.course) || courseOptions?.length === 0} disabled={!courseOptions || courseOptions.length === 0}
              className={INPUT} onChange={(e) => onChange("course", e.target.value)} data-testid="wizard-course">
              <option value="">{courseOptions === null ? "Loading courses…" : courseOptions.length === 0 ? "No courses open" : "Select a course"}</option>
              {(answers.course && courseOptions && !courseOptions.includes(answers.course) ? [answers.course, ...courseOptions] : courseOptions ?? []).map((label) => <option key={label} value={label}>{label}</option>)}
            </SearchableSelect>
            {courseOptions?.length === 0 ? <p className="mt-1 text-xs text-primary-700" role="alert" data-testid="wizard-no-courses">No courses are open for applications yet. Contact admissions.</p> : null}
            <FieldError text={errors.course} />
          </div>
          <div>
            <Label htmlFor="wizard-preferred_intake">{form?.changed.preferred_intake?.label ?? "Intake"}</Label>
            <IntakeSelect id="wizard-preferred_intake" courseId={answers.course ? courseIdOf(answers.course) : null} value={intakeKey(answers.intake_id, answers.preferred_intake, answers.intake_join_date)} error={errors.preferred_intake}
              className={INPUT} onChange={onIntake} onLoaded={onIntakesLoaded} onBusy={onIntakeBusy} canAdd={canAddIntake} onAdd={onAddIntake} reloadToken={intakeReload} defaultLoad={defaultLoad} onlyLoad={onlyLoad}
              prereqValue={answers.prereq_join_date ?? ""} onPrereq={(date) => onChange("prereq_join_date", date)}
              batchValue={answers.preferred_batch_id ?? ""} onBatch={(batchId) => onChange("preferred_batch_id", batchId)} />
            {/* // rule-policy: technical prereq-start-shown 2026-12-14 owner (PREREQ-START-SHOWN): display only; no configurable value. */}
            {shownStart?.prereq ? <p className="mt-1.5 rounded-md bg-primary-50 px-2.5 py-1.5 text-xs text-primary-900" data-testid="wizard-start-prereq">Intake: <b>{shownStart.text}</b></p> : null}
            <FieldError text={errors.preferred_intake} />
          </div>
          {packageSlot}
        </div>
      ) : null}
    </div>
  );
}
