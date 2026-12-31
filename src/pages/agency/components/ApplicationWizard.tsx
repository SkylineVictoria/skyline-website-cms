import { brandText } from "@/lib/brandText";
import LoadingState from "@/components/ui/LoadingState";
import { useShownStart } from "@/pages/agency/lib/shownStart";
import BulkDocumentUpload from "./BulkDocumentUpload";
import BulkContactFields from "./BulkContactFields";
import { institutionToday } from "@/lib/timeZone";
import { classifyDocument } from "@/pages/agency/lib/bulkDocuments";
import { ADDRESS_LINE_MAX } from "../../../../supabase/functions/_shared/validation/person";
import { ruleBool, ruleNumber } from "@/lib/businessRules";
import { RejectedDocumentError } from "@/lib/validatedDocumentUpload";
import { hasValidatedDocumentPath } from "../../../../supabase/functions/_shared/document-category";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { DrawerContext } from "@/router/recordDrawerCore";
import {
  deleteApplicationDocument,
  flushApplicationEdits,
  getApplication,
  getDocumentSignedUrl,
  listApplicationDocuments,
  listInstitutionCourses,
  queueDocumentExtraction,
  saveWizardDraft,
  submitApplication,
  sendApplicationInvitation,
  avetmissCheckAnswers,
  checkApplicationPackage,
  isCheckViolation,
  uploadApplicationDocument,
  type ApplicationCourseRow,
  type DocumentRow,
} from "@/pages/agency/lib/portalApplications";
import { detailRequired, portalSections, staffCourseLabel } from "@/pages/agency/lib/portalSections";
import WizardQuestionStep from "@/pages/agency/components/WizardQuestionStep";
import { BORN_IN_PASSPORT_COUNTRY, PASSPORT_COUNTRY_LABEL } from "@/pages/agency/lib/birthCountry";
import FormPolicies from "./FormPolicies";
import WizardFinishSteps from "@/pages/agency/components/WizardFinishSteps";
import AddedFields from "@/components/shared/wizard/AddedFieldInput";
import { CAN_REQUIRE, answerProblem, conditionHolds, pinnedForm, type AddedField, type FormDelta } from "../../../../supabase/functions/_shared/document-form";
import { ResidencyQuestions } from "@/pages/agency/components/WizardResidency";
import { PR_ANSWER, isDomesticPassport, isPermanentSubclass, notPermanentSubclass, residencyAnswered, studentKind, studyLoadFor, visaNeed, type VisaNeed } from "@/pages/agency/lib/residency";
import { carriedFromLabel } from "@/pages/agency/lib/documentAttachments";
import { PROGRESS_FIELDS, defaultAnswers, fieldTally, progressMessage, timeLeftLabel, wizardProgress } from "@/pages/agency/lib/wizardProgress";
import WizardFilledForYou from "@/components/shared/wizard/WizardFilledForYou";
import WizardScanFeed from "@/components/shared/wizard/WizardScanFeed";
import WizardScanProgress from "@/components/shared/wizard/WizardScanProgress";
import WizardTally from "@/components/shared/wizard/WizardTally";
import { AVETMISS_EXTRA_FIELDS, AVETMISS_FIELD_SCREEN, CHECKLIST_OPTIONS, FINISH_SCREEN_FIELDS, HOME_ADDRESS_FIELDS, OSHC_SELF_CONFIRM, oshcTickNeeded, avetmissMissingField, avetmissMissingScreen, avetmissYear, optionsOf, titleFromGender, type FinishSummary } from "@/pages/agency/lib/wizardFinish";
import { parseCodeList, parsePriorEducation, priorEducationProblem } from "@/pages/admin/components/avetmiss/avetmissValues";
import { syncApplicationAvetmiss } from "@/pages/admin/components/avetmiss/avetmissSync";
import { academicPrefill } from "@/pages/agency/lib/educationLevels";
import { addressProblems, emailProblem } from "../../../../supabase/functions/_shared/validation/person";
import type { AddressPick } from "@/components/shared/wizard/AddressSearch";
import { NO_INTAKES_MESSAGE } from "@/pages/agency/components/IntakeSelect";
import WizardPackageCourses, { type PackageItem } from "@/pages/agency/components/WizardPackageCourses";
import { WIZARD_INPUT } from "@/components/shared/wizard/fields";
import { forgetAllIntakes, intakeKey, type OpenIntake } from "@/pages/agency/lib/intakes";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";
import { ENGLISH_LANGUAGE_CODE, OTHER_LANGUAGE, WIZARD_QUESTIONS, type WizardQuestion } from "@/pages/agency/lib/wizardConfig";
import { normalizeUsi, validateUsi } from "../../../../supabase/functions/_shared/validation/identifiers";
import { emergencyContactProblems } from "../../../../supabase/functions/_shared/validation/person";
import {
  WIZARD_STEPS,
  wizardExtractionState,
  type PendingUpload,
  type WizardDoc,
  type WizardStep,
} from "@/pages/agency/lib/wizardConfig";
import { formatExtractionCandidates } from "@/pages/agency/lib/documentExtraction";
import { formatExpiryDate, getDocumentExpiryStatus } from "@/pages/agency/lib/documentExpiry";
import WizardDocumentStep from "@/components/shared/wizard/WizardDocumentStep";
import { nameTokens } from "@/lib/nameMatch";
import { identityLockState } from "@/lib/studentProfileLock";
import WizardShell, { WIZARD_PRIMARY_CLASS, WizardBackButton, WizardLock, WizardNotice } from "@/components/shared/wizard/WizardShell";
import { ConfirmDialog } from "@/components/shared/application-status/ActionDrawer";
import WizardStages, { type WizardStage } from "@/components/shared/wizard/WizardStages";
import { englishAlternatives, usiRequired } from "@/pages/agency/lib/admissionsRules";
import EnglishAlternative, { ENGLISH_PATHWAY, EnglishNotMetDialog, type AusStudyAnswer, type CambridgeAnswer } from "@/pages/agency/components/EnglishAlternative";
import { PortalError } from "@/pages/agency/components/PortalUI";
import { usePortalAuth } from "@/pages/agency/lib/portalAuthContext";
import { GuardianRequestForm, RequestChangeButton, SignPasswordFields, StudentHandoffNotice, type SignPassword } from "@/pages/agency/components/ApplicationHandoff";
import { useHandoff } from "@/pages/agency/lib/handoff";
import { declarationConsent, saveSignPassword, type DeclarationTick } from "@/pages/agency/lib/handoff";
import DrawSignature from "@/pages/agency/components/DrawSignature";
import SwitchViewSignStatus from "@/components/assessment/SwitchViewSignStatus";
import { inSwitchView } from "@/lib/viewAs";
import { logAdminAccess } from "@/pages/agency/lib/applicationPdf";

import { portalScopeCacheKey } from "@/lib/portalScope";
import { switchIfNewRelease } from "@/lib/autoUpdate";
import { normalizePhone, phoneProblem } from "../../../../supabase/functions/_shared/validation/phone";

interface Props {
  applicationId: string;
  agencyName: string;
  /** Called after the wizard has finished and the draft holds the extracted values. */
  onFinish: () => void;
  /** Called when the agent leaves the wizard (the draft is kept). */
  onCancel: () => void;
  /** BULK-DOCUMENTS: after "Upload all at once", the application continues on the one page of cards (all roles). */
  onCards?: () => void;
}

const WIZARD_CATEGORIES = new Set(WIZARD_STEPS.map((step) => step.category));
// The form's label for each value a document can fill, to list what was read under the file.
const FIELD_LABELS = new Map(portalSections.flatMap((section) => section.fields).filter((field) => field.label).map((field) => [field.name, field.label]));
const fieldLabel = (key: string) => FIELD_LABELS.get(key);
/** WIZARD-FIELD-TALLY: names of the details the document reader captures that are not boxes of the form. */
const DOCUMENT_DETAIL_LABELS: Record<string, string> = {
  academic_institution: "Institution", academic_program: "Program", academic_qualification: "Qualification", academic_result: "Result", academic_year: "Year completed",
  english_date: "English test date", english_reference: "English test reference", english_score: "English score", english_type: "English test",
  visa_grant_date: "Visa grant date", visa_grant_number: "Visa grant number", visa_stay_until: "Visa stay until", visa_subclass: "Visa subclass", holds_visa: "Holds a visa",
  "issuing_country": "Passport issuing country", place_of_birth: "Place of birth", citizenship: "Citizenship", address_type: "Address type",
  ov_street: "Overseas street", ov_suburb: "Overseas suburb", ov_state: "Overseas state", ov_zip: "Overseas postcode", ov_country: "Overseas country",
};
// Document screens first, then the answer screens (language, USI, emergency contact, course).
const DOC_STEPS = WIZARD_STEPS.length;
const ACADEMIC_WIZARD_STEP = WIZARD_STEPS.find((item) => item.id === "academic");
/** Proof of 2+ years of study in Australia, offered on the English step instead of a test result; stored as an academic record. */
const AUS_STUDY_STEP: WizardStep | null = ACADEMIC_WIZARD_STEP
  ? { ...ACADEMIC_WIZARD_STEP, title: "Proof of study in Australia", subtitle: "Completion letter, certificate or transcripts showing at least 2 years of study in Australia.", noun: "study record", required: false }
  : null;
const LAST_STEP = DOC_STEPS + WIZARD_QUESTIONS.length - 1;
const PASSPORT_STEP = WIZARD_STEPS.findIndex((step) => step.id === "passport");
/** The wizard's steps in order (documents, then questions) and their grouping into four stages; the last one submits the application. */
const ALL_STEPS = [...WIZARD_STEPS, ...WIZARD_QUESTIONS];
const STAGE_OF: Record<string, string> = {
  personal: "about", address: "about", language: "about", identifier: "about", usi: "about", emergency: "about", course: "course", study: "course", declare: "submit",
};
const STAGE_TITLES: Record<string, string> = { documents: "Documents", about: "About the student", course: "Course", submit: "Submit" };
const stageRanges = ["documents", "about", "course", "submit"].flatMap((id) => {
  const idx = ALL_STEPS.map((item, i) => ((STAGE_OF[item.id] ?? "documents") === id ? i : -1)).filter((i) => i >= 0);
  return idx.length ? [{ id, title: STAGE_TITLES[id], from: idx[0], to: idx[idx.length - 1] }] : [];
});

// PAUSED-NOT-LISTED: per course, whether it is offered now and on which calendar side (portal_course_options).
// rule-policy: technical paused-not-listed 2026-12-08 owner (PAUSED-NOT-LISTED): the sides as portal_course_options reports them; no configurable value.
const sidesOf = (rows: ApplicationCourseRow[]) => new Map(rows.map((row) => [row.courseId, { available: row.available !== false, coe: row.enrolment?.coe, voe: row.enrolment?.voe }]));

/** WIZARD-FIELD-TALLY: the fields the document reader filled (application data fieldProvenance, kind ai_unverified) and from which document. */
function readProvenance(data: unknown): Record<string, string> {
  const provenance = ((data ?? {}) as { fieldProvenance?: Record<string, { kind?: string; documentId?: string }> }).fieldProvenance ?? {};
  return Object.fromEntries(Object.entries(provenance).filter(([, entry]) => entry?.kind === "ai_unverified").map(([key, entry]) => [key, entry.documentId ?? ""]));
}

function wizardStepKey(applicationId: string): string {
  return `slit-portal-wizard-step:${portalScopeCacheKey()}:${applicationId}`;
}

function savedWizardStep(applicationId: string): number {
  try {
    const value = Number(window.localStorage.getItem(wizardStepKey(applicationId)));
    return Number.isInteger(value) && value >= 0 && value <= LAST_STEP ? value : 0;
  } catch {
    return 0;
  }
}

function toWizardDoc(row: DocumentRow): WizardDoc {
  const { state, error } = wizardExtractionState(row.metadata);
  const extraction = row.metadata.extraction as { extracted?: Record<string, string>; source?: { categoryMismatch?: boolean } } | undefined;
  return {
    id: row.id, category: row.category, filename: row.filename, fileSize: row.fileSize, storagePath: row.storagePath, extraction: state, error,
    extracted: formatExtractionCandidates(extraction?.extracted), mismatch: Boolean(extraction?.source?.categoryMismatch),
    carriedFrom: carriedFromLabel(row.metadata),
  };
}

function wizardDocs(rows: DocumentRow[]): WizardDoc[] {
  return rows.filter((row) => row.isCurrent && WIZARD_CATEGORIES.has(row.category)).map(toWizardDoc);
}

const isReading = (doc: WizardDoc) => doc.extraction === "queued" || doc.extraction === "processing";
const isExpiredPassport = (doc: WizardDoc) =>
  ruleBool("admissions.passport_reject_expired", true) &&
  doc.category === WIZARD_STEPS[PASSPORT_STEP]?.category && doc.extraction === "done" && !!doc.extracted &&
  getDocumentExpiryStatus("passport", doc.extracted).status === "expired";

/**
 * Visa, English test and academic files must be that kind of document. Once read, a file classified as something else,
 * or with none of the step's key details, is the wrong document: it is removed and the agent asked for the proper one.
 */
const STEP_CHECKS: Record<string, { what: string; keys: readonly string[] }> = {
  Visa: { what: "an Australian visa grant notice or VEVO record", keys: ["visa_subclass", "visa_grant_number"] },
  "English Test": { what: "an English test result (IELTS, PTE, TOEFL or Cambridge)", keys: ["english_type", "english_score"] },
  Academic: { what: "an academic transcript, certificate or degree", keys: [] },
};
const isWrongDocument = (doc: WizardDoc) => {
  if (hasValidatedDocumentPath(doc.storagePath)) return false;
  const check = STEP_CHECKS[doc.category];
  if (!check) return false;
  // An academic file with nothing to read (a marksheet page, say) is kept; only one read as another kind is wrong.
  if (doc.extraction === "empty") return (doc.category !== "Academic" || ruleBool("admissions.academic_reject_mismatched", true)) && (check.keys.length > 0 || Boolean(doc.mismatch));
  if (doc.extraction === "failed") return (doc.category !== "Academic" || ruleBool("admissions.academic_reject_mismatched", true)) && Boolean(doc.mismatch);
  if (doc.extraction !== "done") return false;
  return (doc.category === "Academic" ? ruleBool("admissions.academic_reject_mismatched", true) : true) && (Boolean(doc.mismatch) || (check.keys.length > 0 && !check.keys.some((key) => String(doc.extracted?.[key] ?? "").trim())));
};
// A file still being read after this long no longer locks the wizard; the step says so and Next waits for the result.
const SLOW_READ_MS = 90_000;

// Only an Australian licence is kept: its single purpose is the student's Australian address.
const isOverseasLicence = (doc: WizardDoc) =>
  doc.category === "Driving Licence" && doc.extraction === "done" && !!doc.extracted &&
  (doc.extracted.address_type === "Overseas Address" || (!doc.extracted.au_street && Boolean(doc.extracted.ov_street)));

/** WIZARD-FULL: the answers the new screens hold, and the ones the wizard fills itself on Submit (as the full form did). */
const FINISH_FIELDS = Object.values(FINISH_SCREEN_FIELDS).flat();
const SCREEN_OF_FIELD = new Map(Object.entries(FINISH_SCREEN_FIELDS).flatMap(([screen, names]) => names.map((name) => [name, screen] as const)));
const OTHER_SCREENS: Record<string, string> = {
  language_home: "language", language_other: "language", language_code: "language", has_usi: "usi", usi_number: "usi", ec_name: "emergency", ec_phone: "emergency", ec_in_au: "emergency",
  courses_of_interest: "course", preferred_intake: "course",
};
const USI_CONSENT_TEXT = brandText("I consent to SLIT using/providing my USI for enrolment, reporting and verification purposes where required.");
const todayIso = () => institutionToday(); // MELBOURNE-DATES: the institution's date, not the browser's
const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00`).getTime());

export default function ApplicationWizard({ applicationId, agencyName, onFinish, onCancel, onCards }: Props) {
  const { profile, role } = usePortalAuth();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [autoSave, setAutoSave] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [autoSaveError, setAutoSaveError] = useState("");
  const [inputVersion, setInputVersion] = useState(0);
  const pendingValues = useRef<Record<string, string>>({});
  const pendingWizard = useRef<Record<string, unknown>>({});
  // MULTI-COURSE MC-7: the second and third course of a package application (the first is answers.course), each with its own intake.
  const [packageExtras, setPackageExtras] = useState<PackageItem[]>([]);
  const completedSteps = useRef(new Set<string>());
  const persistence = useRef<Promise<boolean> | null>(null);
  const lastSaveError = useRef("");
  const markDirty = () => {
    setAutoSave("saving");
    setInputVersion((version) => version + 1);
  };
  const persist = useCallback(async (): Promise<boolean> => {
    if (persistence.current && !(await persistence.current)) return false;
    const values = pendingValues.current;
    const wizard = pendingWizard.current;
    if (!Object.keys(values).length && !Object.keys(wizard).length) return true;
    pendingValues.current = {};
    pendingWizard.current = {};
    setAutoSave("saving");
    setAutoSaveError("");
    const task = (async () => {
      try {
        await saveWizardDraft(applicationId, { values, wizard });
        const queued = Object.keys(pendingValues.current).length || Object.keys(pendingWizard.current).length;
        setAutoSave(queued ? "saving" : "saved");
        setAnswerSaveError("");
        return true;
      } catch (error) {
        pendingValues.current = { ...values, ...pendingValues.current };
        pendingWizard.current = { ...wizard, ...pendingWizard.current };
        setAutoSave("failed");
        setAutoSaveError(error instanceof Error ? error.message : "Changes could not be saved.");
        lastSaveError.current = error instanceof Error ? error.message : "Changes could not be saved.";
        // SAVE-ERROR-SHOWN: a refused email (already another student's) is shown under the email field, not only behind Retry.
        if (Object.prototype.hasOwnProperty.call(values, "email") && /email/i.test(lastSaveError.current)) {
          const message = lastSaveError.current;
          setAnswerErrors((prev) => ({ ...prev, email: message }));
        }
        return false;
      }
    })();
    persistence.current = task;
    try { return await task; }
    finally { if (persistence.current === task) persistence.current = null; }
  }, [applicationId]);
  const [step, setStep] = useState(() => savedWizardStep(applicationId));
  // DRAFT-RESUME (owner 2026-12-18): a reopened draft lands on the step it was left on (data.wizard.activeStep, saved on every move, or
  // the furthest step reached), pulled back to the first earlier step still incomplete by the same check as Next. Until it has landed
  // the wizard shows its skeleton, never step 1 with empty boxes.
  // rule-policy: technical draft-resume 2026-12-18 owner (DRAFT-RESUME): where a reopened draft opens; no configurable value.
  const landing = useRef<number | null>(null);
  const furthest = useRef(-1);
  const [landed, setLanded] = useState(false);
  const [documents, setDocuments] = useState<WizardDoc[]>([]);
  const [pending, setPending] = useState<PendingUpload[]>([]);
  const [uploadRejections, setUploadRejections] = useState<Record<string, string>>({});
  // A rejected upload is shown on its own step only until the step changes (owner 2026-11-27: no stale "does not match" message).
  useEffect(() => { setUploadRejections({}); }, [step]);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState("");
  // Set when an uploaded passport was read as expired and removed; cleared by the next passport upload.
  const [expiredPassport, setExpiredPassport] = useState<{ filename: string; date: string; error?: string } | null>(null);
  const [rejectedLicence, setRejectedLicence] = useState<{ filename: string; error?: string } | null>(null);
  // The wrong document last removed from each step (by category); cleared by the next upload on that step.
  const [rejectedDocs, setRejectedDocs] = useState<Record<string, { filename: string; error?: string }>>({});
  // When each file was first seen being read here, and the ones that have taken longer than SLOW_READ_MS.
  const readingSinceRef = useRef(new Map<string, number>());
  const [slowDocs, setSlowDocs] = useState<Set<string>>(new Set());
  const discardingRef = useRef(new Set<string>());

  const documentsRef = useRef<WizardDoc[]>([]);
  const refreshSequenceRef = useRef(0);
  const completingRef = useRef(false);
  // Answer screens: the current answers, their messages, the courses on offer, and the form holding the phone control.
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [answerErrors, setAnswerErrors] = useState<Record<string, string>>({});
  const [draftIssuingCountry, setDraftIssuingCountry] = useState("");
  const [savingAnswers, setSavingAnswers] = useState(false);
  const [answerSaveError, setAnswerSaveError] = useState("");
  // AVETMISS-CHECK: fields the AVETMISS check refused on this screen (Next stays disabled until each is changed), and what other
  // screens still need (a summary with links: values refused elsewhere, and on Submit what the student record lacks).
  const [avetmissKeys, setAvetmissKeys] = useState<string[]>([]);
  const [checkSummary, setCheckSummary] = useState<{ label: string; screen: string }[]>([]);
  const [institutionCourses, setInstitutionCourses] = useState<ApplicationCourseRow[] | null>(null);
  // PAUSED-NOT-LISTED: which courses are offered now, per calendar side (portal_course_options), read when the wizard and the course step open.
  // rule-policy: technical paused-not-listed 2026-12-08 owner (PAUSED-NOT-LISTED): the sides as portal_course_options reports them; no configurable value.
  // FRESH-STARTS: the start dates are asked again each time the wizard opens (before the start picker mounts).
  useState(() => { forgetAllIntakes(); return 0; });
  const [offerSides, setOfferSides] = useState<Map<string, { available: boolean; coe?: boolean; voe?: boolean }> | null>(null);
  // Staff: the courses of Learning Management (rto_admin course_list, every status) by their CMS id; RTO Managers may add an intake from here.
  const [staffCourses, setStaffCourses] = useState<RtoCourse[] | null>(null);
  const [rtoManager, setRtoManager] = useState(false);
  const [intakeReload, setIntakeReload] = useState(0);
  /** The intake just created from the wizard: chosen as soon as the re-read list holds it. */
  const pendingIntake = useRef<string | null>(null);
  const questionFormRef = useRef<HTMLFormElement>(null);
  // English step without an IELTS / PTE / TOEFL result: 2+ years of Australian study, or a Cambridge English course with Skyline.
  const [englishAlt, setEnglishAlt] = useState(false);
  const [ausStudy, setAusStudy] = useState<AusStudyAnswer>("");
  const [cambridge, setCambridge] = useState<CambridgeAnswer>("");
  const [englishNotMet, setEnglishNotMet] = useState(false);
  const [englishSaveError, setEnglishSaveError] = useState("");
  const [savingEnglish, setSavingEnglish] = useState(false);
  // WIZARD-FULL: answers typed on the new screens are never replaced by values read later from the draft.
  const touchedRef = useRef(new Set<string>());
  // WIZARD-FIELD-TALLY: boxes typed by hand on this application (kept with the draft) and the reader's record of what it filled.
  const typedEver = useRef(new Set<string>());
  const [readFrom, setReadFrom] = useState<Record<string, string>>({});
  /** AVETMISS-UI: the application's student, for copying the AVETMISS answers to the student's tables. */
  const studentIdRef = useRef<string | null>(null);
  const [submittedRef, setSubmittedRef] = useState("");
  // APPLICATION-STUDENT-SIGNS (owner, 2026-11-25): agents send the application to the student; only the student signs, each
  // declaration ticked on its own (a parent / guardian too when the student is under 18).
  const { handoff, reload: reloadHandoff } = useHandoff(applicationId);
  const signsHere = role === "student";
  // DYNAMIC-DOCUMENTS: the fields of the form version this application was started with (null = Skyline's own form as it is).
  const [docForm, setDocForm] = useState<FormDelta | null>(null);
  const docFormRef = useRef<FormDelta | null>(null);
  docFormRef.current = docForm;
  const addedOn = (screen: string): AddedField[] => (docForm?.added ?? []).filter((f) => f.by !== "staff" && (WIZARD_QUESTIONS.some((q) => q.id === f.step && q.id !== "declare") ? f.step : "study") === screen);
  // SWITCH-VIEW-READ-ONLY (owner 2026-12-02): an admin in Switch view as the student sees no signature pad and no Sign button.
  const switchView = signsHere && inSwitchView();
  const studentLocked = signsHere && Boolean(handoff?.state);
  // APPLICATION-IDENTITY-LOCK (owner 2026-12-22): after a signed application or with a Qualification the identity details come from the
  // student record (only SLIT staff change them; a sent-back application stays open). The database decides and enforces it.
  const [identityLocked, setIdentityLocked] = useState(false);
  useEffect(() => {
    let live = true;
    if (applicationId) void identityLockState(null, applicationId).then((locked) => { if (live) setIdentityLocked(locked); });
    return () => { live = false; };
  }, [applicationId]);
  const declarationsRef = useRef<{ ticked: Record<string, string>; complete: boolean; ticks?: Record<string, DeclarationTick> }>({ ticked: {}, complete: false });
  // A student who opened the application from the link alone creates the password at the signature (owner, 2026-11-26).
  const signPasswordRef = useRef<SignPassword>({ needed: false, password: "", valid: true });
  // APPLICATION-DRAWN-SIGNATURE: the student draws their signature on the last screen.
  const signatureRef = useRef<string | null>(null);
  const [sentToStudent, setSentToStudent] = useState(false);
  const [waitingGuardian, setWaitingGuardian] = useState(false);
  // Bumped when the new screens were filled from the draft (the phone box takes its starting value only when it mounts).
  const [hydrated, setHydrated] = useState(0);

  useEffect(() => {
    documentsRef.current = documents;
  }, [documents]);

  // STUDENT-CONFIRMS-ALL (owner, 2026-11-26): a student opening what their agent filled starts at the passport and confirms every
  // screen with Next, start to end, before signing; the stepper never jumps past the furthest screen they have confirmed. Their
  // progress is kept on this device per sending (a new sending after a change request starts again from the passport).
  const confirmMode = signsHere && handoff?.state === "with_student";
  const confirmKey = `slit-portal-wizard-confirmed:${portalScopeCacheKey()}:${applicationId}:${handoff?.sentAt ?? ""}`;
  const confirmedUpTo = useRef(0);
  const confirmOpened = useRef(false);
  useEffect(() => {
    if (confirmOpened.current || !confirmMode || loading) return;
    confirmOpened.current = true;
    let saved = 0;
    try { saved = Math.max(0, Math.min(LAST_STEP, Number(window.localStorage.getItem(confirmKey)) || 0)); } catch { /* storage unavailable */ }
    confirmedUpTo.current = saved;
    setStep(saved);
  }, [confirmMode, loading, confirmKey]);
  useEffect(() => {
    if (!confirmMode || !confirmOpened.current || step <= confirmedUpTo.current) return;
    confirmedUpTo.current = step;
    try { window.localStorage.setItem(confirmKey, String(step)); } catch { /* storage unavailable */ }
  }, [confirmMode, step, confirmKey]);

  useEffect(() => {
    if (!inputVersion) return;
    const timer = window.setTimeout(() => void persist(), 450);
    return () => window.clearTimeout(timer);
  }, [inputVersion, persist]);

  useEffect(() => {
    const dirty = () => persistence.current || Object.keys(pendingValues.current).length || Object.keys(pendingWizard.current).length;
    const unload = (event: BeforeUnloadEvent) => { if (dirty()) event.preventDefault(); };
    const hide = () => { if (document.visibilityState === "hidden" && dirty()) void persist(); };
    const flush = (event: Event) => (event as CustomEvent<{ waits: Promise<unknown>[] }>).detail.waits.push(
      persist().then((saved) => { if (!saved) throw new Error("Save the application before leaving."); }),
    );
    window.addEventListener("beforeunload", unload);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("portal-before-scope-switch", flush);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("portal-before-scope-switch", flush);
    };
  }, [persist]);

  const leaveDraft = async () => {
    // Save as draft keeps blank answers; only a filled-in invalid AVETMISS value stops it (shown under its field or in the summary).
    if (!loadError && Object.keys(answers).length) {
      const screen = step >= DOC_STEPS ? WIZARD_QUESTIONS[step - DOC_STEPS]?.id ?? "" : "";
      if (!(await avetmissGate(screen, {}, "draft"))) return;
    }
    if (await persist()) onCancel();
  };

  // On an answer screen the document logic below keeps working on the last document step and stays out of the way.
  const question: WizardQuestion | null = step >= DOC_STEPS ? WIZARD_QUESTIONS[step - DOC_STEPS] ?? null : null;
  const current = WIZARD_STEPS[Math.min(step, DOC_STEPS - 1)];
  useEffect(() => {
    // localStorage, not sessionStorage: on a phone the browser can be closed to free memory while the camera or file picker is open,
    // and the wizard must reopen on the same step when the page comes back.
    try { window.localStorage.setItem(wizardStepKey(applicationId), String(step)); } catch { /* storage unavailable */ }
  }, [applicationId, step]);

  // Lock background scrolling while the wizard is open.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  /* --------------------------------------------------------------- load */

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setLoadError("");
      try {
        const application = await getApplication(applicationId);
        if (!application) {
          if (active) setLoadError("This draft could not be found, or you do not have access to it.");
          return;
        }
        const stored = await listApplicationDocuments(applicationId);
        if (active) setDocuments(wizardDocs(stored));
        // What the answer screens start from: answers already given (on this application or the student's record).
        const values = (application.data.values ?? {}) as Record<string, unknown>;
        const pick = (name: string) => (typeof values[name] === "string" ? String(values[name]) : "");
        if (active) setDraftIssuingCountry(pick("issuing_country").trim() || pick("passport_issuing_country").trim());
        const courses = Array.isArray(values.courses_of_interest) ? (values.courses_of_interest as unknown[]).map(String) : [];
        if (active) {
          // DOCUMENT-FINDER: the student's name as the agent / admin entered it or the student gave it at sign-up.
          const recordName = [pick("first_name").trim(), pick("last_name").trim()].filter(Boolean).join(" ");
          setStudentFullName((pick("first_name").trim() && pick("last_name").trim() ? recordName : String(application.studentName ?? "")).trim().replace(/\s+/g, " "));
          const savedMode = (application.data.wizard as { docMode?: string } | undefined)?.docMode;
          if (savedMode === "bulk" || savedMode === "steps") setDocMode(savedMode);
          const saved = (application.data.wizard ?? {}) as { activeStep?: string; furthestStep?: string; completedSteps?: string[]; courseChoice?: string; intakeChoice?: string; intakeLabel?: string; intakeJoin?: string; englishChoice?: string; studyChoice?: AusStudyAnswer; cambridgeChoice?: AusStudyAnswer; packageCourses?: PackageItem[] };
          const typedSaved = (application.data.wizard as { typedFields?: unknown } | undefined)?.typedFields;
          typedEver.current = new Set(Array.isArray(typedSaved) ? typedSaved.map(String) : []);
          setReadFrom(readProvenance(application.data));
          const form = pinnedForm(application.data);
          setDocForm(form);
          const last = ALL_STEPS.findIndex((item) => item.id === saved.activeStep);
          completedSteps.current = new Set(Array.isArray(saved.completedSteps) ? saved.completedSteps : []);
          const far = ALL_STEPS.findIndex((item) => item.id === saved.furthestStep);
          furthest.current = Math.max(far, last);
          // The landing step is checked once everything below is loaded (the landing effect, with the live document check).
          landing.current = last >= 0 ? last : far >= 0 ? far : null;
          const pathway = saved.englishChoice || pick("english_pathway");
          if (pathway === ENGLISH_PATHWAY.ausStudy) { setEnglishAlt(true); setAusStudy("Yes"); }
          else if (pathway === ENGLISH_PATHWAY.cambridge) { setEnglishAlt(true); setAusStudy("No"); setCambridge("Yes"); }
          if (saved.studyChoice) { setEnglishAlt(true); setAusStudy(saved.studyChoice); }
          if (saved.cambridgeChoice) setCambridge(saved.cambridgeChoice);
          setAnswers({
            // "Yes, another language" is selected unless an answer was already given.
            language_home: pick("language_home") || OTHER_LANGUAGE, language_other: pick("language_other"), language_code: pick("language_code"), usi_number: pick("usi_number"),
            ec_name: pick("ec_name"), ec_phone: pick("ec_phone"), ec_relationship: pick("ec_relationship"),
            // asked with the documents (BulkContactFields): what the record already has is not typed twice
            email: pick("email") || String(application.studentEmail ?? "").trim(), mobile: pick("mobile"), birth_country: pick("birth_country"),
            // Residency after the passport (owner, 2026-11-25).
            [PR_ANSWER]: pick(PR_ANSWER),
            course: saved.courseChoice ?? courses[0] ?? "", preferred_intake: saved.intakeLabel ?? pick("preferred_intake"),
            // INT-01: the intake chosen on the course row (an intake typed before the dropdown is not kept: it is chosen again).
            intake_id: saved.intakeChoice ?? application.courses?.[0]?.intakeId ?? "", intake_join_date: saved.intakeJoin ?? pick("intake_join_date"),
            // DRAFT-RESUME: the PreReq join date and the batch picked on the course screen come back too
            prereq_join_date: pick("prereq_join_date"), preferred_batch_id: pick("preferred_batch_id"),
            ...Object.fromEntries((form?.added ?? []).flatMap((f) => [[f.key, pick(f.key)], [`${f.key}__doc`, pick(`${f.key}__doc`)]])),
          });
          // MC-7: the later courses of a package, in study order (their intakes from the wizard, else from the saved course rows).
          setPackageExtras(Array.isArray(saved.packageCourses) ? saved.packageCourses
            : courses.slice(1).map((label, index) => ({ course: label, intakeId: application.courses?.[index + 1]?.intakeId ?? "", intakeLabel: "", joinDate: application.courses?.[index + 1]?.joinDate ?? "" })));
        }
        // A CMS user (staff) gets the Learning Management course list and, as an RTO Manager, may add an intake; anyone else is refused by rto_admin.
        const me = await rto<{ rtoManager: boolean; admin: boolean }>("me").catch(() => null);
        if (me) {
          // Only courses with an active intake on offer (the same list agents and students get).
          // PAUSED-NOT-LISTED: every course is kept here; what is offered is read again each time the course step opens (offerSides).
          const offered = await listInstitutionCourses().catch(() => []);
          if (active) setOfferSides(sidesOf(offered));
          const list = (await rto<RtoCourse[]>("course_list").catch(() => null)) ?? null;
          if (active) {
            setRtoManager(Boolean(me.rtoManager));
            if (list) setStaffCourses(list.filter((c) => c.code?.trim() && c.name?.trim()));
          }
        }
        // Agents and students: the courses open for applications (portal_course_options: Published, or with an open intake). No static list.
        if (!me) {
          // COURSE-ENROLMENT-PAUSE: a fully paused course is not offered.
          const all = await listInstitutionCourses().catch(() => []);
          if (active) { setInstitutionCourses(all); setOfferSides(sidesOf(all)); }
        }
      } catch (error) {
        if (active) setLoadError(error instanceof Error ? error.message : "We could not load this draft.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [applicationId, loadAttempt]);

  // Extraction is durable and asynchronous: poll only while a document is being
  // read. A sequence guard keeps an older response from replacing newer state.
  const hasLiveExtraction = documents.some(isReading);
  useEffect(() => {
    if (!hasLiveExtraction) return;
    let active = true;
    const interval = window.setInterval(() => {
      const sequence = ++refreshSequenceRef.current;
      void listApplicationDocuments(applicationId)
        .then((stored) => {
          if (active && sequence === refreshSequenceRef.current) setDocuments(wizardDocs(stored));
        })
        .catch(() => undefined);
    }, 2500);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [applicationId, hasLiveExtraction]);

  /** Re-reads the draft's documents (sequence-guarded like the extraction poll: a newer local change always wins). */
  const [checkingAgain, setCheckingAgain] = useState(false);
  const refreshDocuments = useCallback(async (byHand = false) => {
    const sequence = ++refreshSequenceRef.current;
    if (byHand) setCheckingAgain(true);
    try {
      const stored = await listApplicationDocuments(applicationId);
      if (sequence === refreshSequenceRef.current) setDocuments(wizardDocs(stored));
    } catch { /* keep what is shown; the next focus / tick tries again */ }
    finally { if (byHand) setCheckingAgain(false); }
  }, [applicationId]);

  /* ------------------------------------------------------------ uploads */

  const startUpload = useCallback(
    async (item: PendingUpload) => {
      const target = WIZARD_STEPS.find((candidate) => candidate.category === item.category);
      if (!target) return;
      setPending((prev) => prev.map((entry) => (entry.key === item.key ? { ...entry, error: undefined } : entry)));
      const addStored = (stored: { id: string; path: string }) => {
        // The file is stored: from here the chip is driven by the extraction state.
        refreshSequenceRef.current += 1;
        setDocuments((prev) => [
          { id: stored.id, category: item.category, filename: item.file.name, fileSize: item.file.size, storagePath: stored.path, extraction: "queued" },
          ...prev.filter((doc) => doc.id !== stored.id),
        ]);
        setPending((prev) => prev.filter((entry) => entry.key !== item.key));
      };
      try {
        const stored = await uploadApplicationDocument({
          applicationId,
          category: item.category,
          file: item.file,
          uploadedBy: profile?.id ?? null,
          metadata: {
            kind: target.id,
            extraction: { extracted: {}, confirmed: {}, status: "queued", source: { engine: "openai-responses", parser: "document-extraction-v1", queuedAt: new Date().toISOString() } },
          },
          onStored: addStored,
        });
        addStored({ id: stored.id, path: stored.path });
        if (!target.multiple) {
          // A replacement supersedes the earlier file of this single-document step.
          const earlier = documentsRef.current.filter((doc) => doc.category === item.category && doc.id !== stored.id);
          await Promise.all(earlier.map((doc) => deleteApplicationDocument({ id: doc.id, storagePath: doc.storagePath }).then(
            () => setDocuments((prev) => prev.filter((entry) => entry.id !== doc.id)),
            () => undefined,
          )));
        }
      } catch (error) {
        if (error instanceof RejectedDocumentError) {
          setPending((prev) => prev.filter((entry) => entry.key !== item.key));
          setUploadRejections((prev) => ({ ...prev, [item.category]: `${item.file.name}: ${error.message}` }));
        } else {
          setPending((prev) => prev.map((entry) => (entry.key === item.key ? { ...entry, error: error instanceof Error ? error.message : "Upload failed." } : entry)));
        }
      }
    },
    [applicationId, profile?.id],
  );

  // A single-document step that already has a file: a new upload replaces it and is read again, so it is asked first (2026-11-23).
  const [replaceAsk, setReplaceAsk] = useState<{ target: WizardStep; files: File[]; current: string } | null>(null);
  const handlePickFiles = (target: WizardStep, list: FileList | null) => {
    if (!list || list.length === 0) return;
    const existing = target.multiple ? undefined
      : documentsRef.current.find((doc) => doc.category === target.category && !dismissed.has(doc.id) && !isExpiredPassport(doc) && !isWrongDocument(doc));
    if (existing) { setReplaceAsk({ target, files: Array.from(list), current: existing.filename }); return; }
    uploadPicked(target, Array.from(list));
  };

  // The loader starts here, synchronously, before any hashing or network call.
  const uploadPicked = (target: WizardStep, list: File[]) => {
    if (list.length === 0) return;
    setUploadRejections((prev) => ({ ...prev, [target.category]: "" }));
    if (target.id === "passport") setExpiredPassport(null);
    if (target.id === "licence") setRejectedLicence(null);
    setRejectedDocs((prev) => { if (!prev[target.category]) return prev; const next = { ...prev }; delete next[target.category]; return next; });
    const items = list.map((file) => ({ key: crypto.randomUUID(), category: target.category, file }));
    setPending((prev) => [...prev, ...items]);
    items.forEach((item) => void startUpload(item));
  };

  const handleRetryDoc = useCallback(async (doc: WizardDoc) => {
    setDismissed((prev) => {
      const next = new Set(prev);
      next.delete(doc.id);
      return next;
    });
    setDocuments((prev) => prev.map((item) => (item.id === doc.id ? { ...item, extraction: "processing", error: undefined } : item)));
    try {
      await queueDocumentExtraction(doc.id, true);
    } catch (error) {
      setDocuments((prev) => prev.map((item) => (item.id === doc.id ? { ...item, extraction: "failed", error: error instanceof Error ? error.message : "We could not read this document." } : item)));
    }
  }, []);

  const handleRemoveDoc = useCallback(async (doc: WizardDoc) => {
    await deleteApplicationDocument({ id: doc.id, storagePath: doc.storagePath });
    setDocuments((prev) => prev.filter((item) => item.id !== doc.id));
  }, []);

  // An expired passport is not kept: once it is read as expired the file is deleted straight away, no confirmation.
  useEffect(() => {
    documents.filter((doc) => ruleBool("admissions.passport_auto_delete_expired", true) && isExpiredPassport(doc) && !discardingRef.current.has(doc.id)).forEach((doc) => {
      discardingRef.current.add(doc.id);
      const date = getDocumentExpiryStatus("passport", doc.extracted ?? {}).date ?? "";
      setExpiredPassport({ filename: doc.filename, date });
      void deleteApplicationDocument({ id: doc.id, storagePath: doc.storagePath }).then(
        () => setDocuments((prev) => prev.filter((item) => item.id !== doc.id)),
        (error) => setExpiredPassport({ filename: doc.filename, date, error: error instanceof Error ? error.message : "The expired passport could not be removed." }),
      );
    });
  }, [documents]);

  // A wrong visa, English test or academic file is removed as soon as it is read, like an overseas licence.
  useEffect(() => {
    documents.filter((doc) => isWrongDocument(doc) && !discardingRef.current.has(doc.id)).forEach((doc) => {
      discardingRef.current.add(doc.id);
      setRejectedDocs((prev) => ({ ...prev, [doc.category]: { filename: doc.filename } }));
      void deleteApplicationDocument({ id: doc.id, storagePath: doc.storagePath }).then(
        () => setDocuments((prev) => prev.filter((item) => item.id !== doc.id)),
        (error) => setRejectedDocs((prev) => ({ ...prev, [doc.category]: { filename: doc.filename, error: error instanceof Error ? error.message : "The file could not be removed." } })),
      );
    });
  }, [documents]);

  // Notice files that stay in reading too long, so the wizard does not spin without end.
  const readingIds = documents.filter(isReading).map((doc) => doc.id).join(",");
  useEffect(() => {
    if (!readingIds) return undefined;
    const ids = readingIds.split(",");
    const now = Date.now();
    for (const id of ids) if (!readingSinceRef.current.has(id)) readingSinceRef.current.set(id, now);
    const check = () => {
      const late = ids.filter((id) => Date.now() - (readingSinceRef.current.get(id) ?? Date.now()) >= SLOW_READ_MS);
      if (late.length) setSlowDocs((prev) => (late.every((id) => prev.has(id)) ? prev : new Set([...prev, ...late])));
    };
    check();
    const timer = window.setInterval(check, 5000);
    return () => window.clearInterval(timer);
  }, [readingIds]);

  // WIZARD-OPTIONAL-DOCS (owner 2026-12-19): an overseas licence is kept (it was removed before); its address fills the home country address.

  /* ------------------------------------------------------------- finish */

  // Extraction fills empty fields of the draft on the server and never replaces
  // an entered value, so finishing only waits for in-flight work, records the
  // outstanding items and the student name, then submits the application
  // (WIZARD-FULL: the declaration and both confirmations were given on the last screen).
  // After Submit the success screen closes itself, or Continue closes it sooner: onFinish runs only once.
  const finishedRef = useRef(false);
  const leaveOnce = useRef(() => { if (!finishedRef.current) { finishedRef.current = true; onFinish(); } });
  useEffect(() => { leaveOnce.current = () => { if (!finishedRef.current) { finishedRef.current = true; onFinish(); } }; }, [onFinish]);
  const complete = useCallback(async () => {
    if (completingRef.current) return;
    completingRef.current = true;
    setFinishError("");
    try {
      await flushApplicationEdits(applicationId);
      const application = await getApplication(applicationId, false);
      if (!signsHere) {
        // Agents and staff never sign: the application goes to the student to review and sign.
        await sendApplicationInvitation(applicationId);
        try { window.localStorage.removeItem(wizardStepKey(applicationId)); } catch { /* storage unavailable */ }
        setSentToStudent(true);
        window.setTimeout(() => leaveOnce.current(), 2600);
        return;
      }
      await saveSignPassword(signPasswordRef.current);
      const receipt = await submitApplication(applicationId, declarationConsent(declarationsRef.current.ticked, signatureRef.current, declarationsRef.current.ticks));
      try { window.localStorage.removeItem(wizardStepKey(applicationId)); } catch { /* storage unavailable */ }
      if (receipt.waitingGuardian) { setWaitingGuardian(true); void reloadHandoff(); return; }
      setSubmittedRef(receipt.reference || application?.reference || "Submitted");
      // A student reads the thank-you message and closes it; agents and staff move on by themselves.
      if (role !== "student") window.setTimeout(() => leaveOnce.current(), 2200);
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not submit the application.";
      if (isCheckViolation(error)) { setFinishError(message); setFinishing(false); completingRef.current = false; return; }
      // "Required field missing: title" and the like: say which screen holds it, so the agent can go straight there.
      const field = message.match(/:\s*([a-z_]+)\s*$/)?.[1] ?? "";
      const added = field.startsWith("x_") ? docFormRef.current?.added.find((f) => f.key === field) : undefined;
      const screen = added ? (WIZARD_QUESTIONS.some((q) => q.id === added.step) ? added.step : "study") : SCREEN_OF_FIELD.get(field) ?? OTHER_SCREENS[field] ?? "";
      const at = screen ? WIZARD_QUESTIONS.findIndex((item) => item.id === screen) : -1;
      const said = added ? message.replace(/:\s*x_[a-z_]+\s*$/, "") : message;
      setFinishError(at >= 0 ? `${said}. Fix it on "${WIZARD_QUESTIONS[at].title}", then submit again.` : said);
      if (at >= 0) setStep(DOC_STEPS + at);
      setFinishing(false);
      completingRef.current = false;
    }
  }, [applicationId, role, signsHere, reloadHandoff]);

  const busy = pending.some((item) => !item.error) || documents.some((doc) => isReading(doc) && !dismissed.has(doc.id) && !slowDocs.has(doc.id));
  useEffect(() => {
    if (finishing && !busy) void complete();
  }, [finishing, busy, complete]);

  /* ------------------------------------------------------------ navigate */

  // Passport requirement is controlled by the published admissions.application_required_documents rule.
  const passportExpired = expiredPassport !== null || documents.some(isExpiredPassport);
  const hasPassport = documents.some((doc) => doc.category === WIZARD_STEPS[PASSPORT_STEP]?.category && !isExpiredPassport(doc));
  const passportRequired = PASSPORT_STEP >= 0 && Boolean(WIZARD_STEPS[PASSPORT_STEP].required) && (passportExpired || !hasPassport);
  // Every required document must be uploaded before the agent can move past its step.
  const ausStudyDocs = AUS_STUDY_STEP ? documents.filter((doc) => doc.category === AUS_STUDY_STEP.category && !isWrongDocument(doc)) : [];
  /** The English requirement met without a test result: Australian study proof uploaded, or Yes to the Cambridge English course. */
  // Business Rules admissions.english_test_alternatives: only the ways SLIT accepts count.
  const alternatives = englishAlternatives();
  const englishAltMet = englishAlt && ((alternatives.ausStudy && ausStudy === "Yes" && ausStudyDocs.length > 0) || (alternatives.cambridge && ausStudy === "No" && cambridge === "Yes"));
  // Compare names extracted from the academic evidence and passport; preserve originals for review.
  // Missing OCR names are unknown, not mismatches. Never delete academic evidence for a name difference.
  const extractedName = (values?: Record<string, string>) => {
    if (!values) return "";
    const combined = ["full_name", "student_name", "name", "candidate_name", "holder_name"].map(key => values[key]).find(Boolean);
    return combined || [values.first_name || values.given_names || values.given_name, values.middle_name, values.last_name || values.surname || values.family_name].filter(Boolean).join(" ");
  };
  const passportName = documents.filter(doc => doc.category === "Passport" && doc.extraction === "done").map(doc => extractedName(doc.extracted)).find(Boolean) || "";
  const academicNameReviews = ruleBool("admissions.academic_passport_name_review", true) && passportName
    ? documents.filter(doc => doc.category === "Academic" && doc.extraction === "done").flatMap(doc => {
        const name = extractedName(doc.extracted);
        if (!name) return [];
        const a = nameTokens(name), p = nameTokens(passportName);
        if (!a.length || !p.length || (a.length === p.length && a.every(token => p.includes(token)))) return [];
        return [{ filename: doc.filename, name }];
      }) : [];
  const visaDocuments = documents.filter(doc => doc.category === "Visa" && !isWrongDocument(doc));
  const visaExpiry = (doc: WizardDoc) => {
    const v = doc.extracted ?? {};
    const raw = v.visa_expiry_date || v.visa_expiry || v.expiry_date || v.expiration_date || v.date_of_expiry || "";
    if (!raw) return { known: false, expired: false };
    const parsed = /^\\d{4}-\\d{2}-\\d{2}$/.test(raw) ? new Date(raw + "T23:59:59") : new Date(raw);
    return { known: !Number.isNaN(parsed.getTime()), expired: !Number.isNaN(parsed.getTime()) && parsed.getTime() < Date.now() };
  };
  const acceptableVisa = visaDocuments.filter(doc =>
    !(ruleBool("admissions.visa_reject_expired", true) && doc.extraction === "done" && visaExpiry(doc).expired) &&
    !(ruleBool("admissions.visa_require_expiry_date", false) && doc.extraction === "done" && !visaExpiry(doc).known) &&
    !(ruleBool("admissions.visa_require_subclass", false) && doc.extraction === "done" && !String(doc.extracted?.visa_subclass ?? "").trim())
  );
  const visaNamesForReview = ruleBool("admissions.visa_passport_name_review", true) && passportName
    ? visaDocuments.filter(doc => doc.extraction === "done").flatMap(doc => {
        const name = extractedName(doc.extracted);
        if (!name) return [];
        const a = nameTokens(name), p = nameTokens(passportName);
        return a.length && p.length && !(a.length === p.length && a.every(token => p.includes(token))) ? [{ filename: doc.filename, name }] : [];
      }) : [];
  const stepHasDoc = (item: WizardStep) => (item.id === "english" && englishAltMet)
    // PR evidence counts only when its subclass is not a known temporary visa (unreadable: SLIT verifies it).
    || (item.id === "visa" ? acceptableVisa.some((doc) => need !== "pr" || doc.extraction !== "done" || !notPermanentSubclass(String(doc.extracted?.visa_subclass ?? ""))) : documents.filter((doc) => doc.category === item.category && !isExpiredPassport(doc) && !isWrongDocument(doc)).length >= (item.id === "academic" ? Math.max(1, Math.floor(ruleNumber("admissions.academic_minimum_documents", 1))) : 1));
  // The passport's issuing country: the draft's value, else the scanned passport's (owner, 2026-11-25).
  const passportCountry = draftIssuingCountry || documents
    .filter((doc) => doc.category === WIZARD_STEPS[PASSPORT_STEP]?.category && doc.extraction === "done")
    .map((doc) => String(doc.extracted?.issuing_country || doc.extracted?.passport_issuing_country || "").trim())
    .find(Boolean) || "";
  // BULK-BIRTH-PLACE (owner 2026-12-19: "it's not getting country from api which we created from passport birth place"): on Upload all
  // documents the passport's read place of birth is not in the answers yet, so the country of birth box gets it from the passport itself.
  const passportRead = (key: string) => documents
    .filter((doc) => doc.category === WIZARD_STEPS[PASSPORT_STEP]?.category && doc.extraction === "done")
    .map((doc) => String(doc.extracted?.[key] ?? "").trim()).find(Boolean) || "";
  const bulkAnswers = { ...answers, place_of_birth: answers.place_of_birth?.trim() || passportRead("place_of_birth") || passportRead("birth_country") };
  // Residency (owner, 2026-11-25): the visa step asks for PR evidence (permanent resident) or the student's visa (not PR; required as
  // the Business Rule says), and is skipped for an Australian / New Zealand passport.
  const need: VisaNeed = visaNeed(passportCountry, answers[PR_ANSWER] ?? "");
  const residencyDone = residencyAnswered(passportCountry, answers[PR_ANSWER] ?? "");
  const kind = studentKind(passportCountry, answers[PR_ANSWER] ?? "");
  // The start-date calendar follows the passport, PR answer and visa read from the documents: the student never chooses it.
  const studyLoad = studyLoadFor(kind, acceptableVisa.filter((doc) => doc.extraction === "done").map((doc) => String(doc.extracted?.visa_subclass ?? "")));
  // PR evidence checked: a subclass read from the upload that is not a permanent visa is flagged.
  // PR-FROM-VISA (owner, 2026-12-08): a visa read as a permanent subclass answers "Are you an Australian permanent resident?" with Yes.
  // rule-policy: technical pr-from-visa 2026-12-08 owner (PR-FROM-VISA): a permanent visa subclass read from the uploaded visa answers the permanent-resident question; the subclass list is Home Affairs', no configurable value.
  const prVisaSubclass = isDomesticPassport(passportCountry) ? "" : visaDocuments.filter((doc) => doc.extraction === "done")
    .map((doc) => String(doc.extracted?.visa_subclass ?? "").replace(/\D/g, "")).find(isPermanentSubclass) ?? "";
  useEffect(() => {
    if (prVisaSubclass && (answers[PR_ANSWER] ?? "") !== "Yes") setAnswer(PR_ANSWER, "Yes", false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when a permanent visa is read
  }, [prVisaSubclass]);
  // TEMP-VISA-NOT-PR (owner 2026-12-21: "visa is already showing she is not permement visa holder so why are we asking are you pr"): a visa
  // read with a temporary subclass (500 Student, 485 Graduate, ...) answers the permanent-resident question with No; it is not asked.
  // rule-policy: technical temp-visa-not-pr 2026-12-21 owner (TEMP-VISA-NOT-PR): a temporary subclass read from the uploaded visa answers No; the subclass list is Home Affairs', no configurable value.
  const tempVisaSubclass = isDomesticPassport(passportCountry) || prVisaSubclass ? "" : visaDocuments.filter((doc) => doc.extraction === "done")
    .map((doc) => String(doc.extracted?.visa_subclass ?? "").replace(/\D/g, "")).find(notPermanentSubclass) ?? "";
  useEffect(() => {
    if (tempVisaSubclass && (answers[PR_ANSWER] ?? "") !== "No") setAnswer(PR_ANSWER, "No", false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when a temporary visa is read
  }, [tempVisaSubclass]);
  const temporaryPrVisa = need === "pr" ? acceptableVisa.find((doc) => doc.extraction === "done" && notPermanentSubclass(String(doc.extracted?.visa_subclass ?? ""))) : undefined;
  // WIZARD-OPTIONAL-DOCS: the health insurance (OSHC) step is for an international student only. OSHC-BEFORE-RESIDENCY: while the
  // residency question is unanswered it stays open, so an OSHC certificate dropped with the other files is kept (hidden only for domestic).
  // rule-policy: technical wizard-optional-docs 2026-12-20 owner (OSHC-BEFORE-RESIDENCY): health insurance and overseas licence are optional documents; no configurable value.
  const skipStep = (item: WizardStep | WizardQuestion | undefined) => (item?.id === "visa" && need === "none") || (item?.id === "health" && kind === "domestic");
  // PERSONAL-SKIP (owner 2026-12-21: "no need" to a Personal details screen showing only the title): moving forward, Personal details is
  // passed over when everything it asks is already answered (title from the passport's gender included) and its contact answers check out.
  // rule-policy: technical personal-skip 2026-12-21 owner (PERSONAL-SKIP): the same checks as the Personal details screen; no configurable value.
  const personalComplete = () => {
    const get = (name: string) => String(answers[name] ?? "").trim();
    const dob = get("dob");
    return optionsOf("title").includes(get("title")) && optionsOf("gender").includes(get("gender")) && !!get("first_name") && !!get("last_name")
      && validDate(dob) && dob < todayIso() && optionsOf("nationality").includes(get("nationality")) && optionsOf("citizenship").includes(get("citizenship"))
      && !!get("place_of_birth") && !!get("passport_number") && validDate(get("passport_expiry")) && Object.keys(contactProblems()).length === 0;
  };
  // ADDRESS-FROM-LICENCES (owner 2026-12-25: "if aus and overseas both license are uploaded we must not ask for address at all; if u need
  // something show screen if u have dont"): the address screen is passed over when the documents already gave the Australian address
  // (and, for an international student, the home country address); it shows only when something is missing.
  // rule-policy: technical address-from-licences 2026-12-25 owner (ADDRESS-FROM-LICENCES): the address screen is asked only when an address is missing; no configurable value.
  const addressFromDocuments = () => {
    const get = (name: string) => String(answers[name] ?? "").trim();
    const au = addressProblems({ street: get("au_street"), line2: get("au_line2"), suburb: get("au_suburb"), state: get("au_state"), postcode: get("au_zip"), country: "Australia" });
    if (Object.values(au).some(Boolean) || !get("au_suburb") || !get("au_state") || !get("au_zip")) return false;
    return kind !== "international" || (!!get("home_street") && !!get("home_country"));
  };
  const passPersonal = (next: number, from: number) => (next > from && ALL_STEPS[next]?.id === "personal" && personalComplete() ? Math.min(next + 1, LAST_STEP) : next);
  const stepRequired = (item: WizardStep) => (item.id !== "visa" ? Boolean(item.required) : need === "pr" || (need === "visa" && Boolean(item.required)));
  /** The step as shown: the visa step reads as PR evidence for a permanent resident. */
  const shownStep = (item: WizardStep): WizardStep => (item.id !== "visa" || need !== "pr" ? item
    : { ...item, title: "Permanent residency evidence", short: "PR evidence", noun: "PR evidence", subtitle: "Required. Upload the permanent residency visa grant notice." });
  const firstMissingBefore = (target: number) => WIZARD_STEPS.findIndex((item, index) => index < target && stepRequired(item) && !skipStep(item) && (!stepHasDoc(item) || (item.id === "passport" && ruleBool("admissions.passport_require_expiry_date", false) && documents.some((doc) => doc.category === item.category && doc.extraction === "done" && !getDocumentExpiryStatus("passport", doc.extracted ?? {}).date))));
  // Forward navigation cannot bypass documents marked required by the published admissions rule.
  const goTo = async (index: number, completed = false) => {
    if (loading || loadError || finishing) return;
    // A student confirming the agent's work moves forward one screen at a time (Next), never past what they have confirmed.
    const bounded = Math.max(0, Math.min(index, LAST_STEP, confirmMode ? Math.max(confirmedUpTo.current, step + 1) : LAST_STEP));
    if (completed && ALL_STEPS[step]) completedSteps.current.add(ALL_STEPS[step].id);
    const missing = bounded > step ? firstMissingBefore(bounded) : -1;
    let next = missing >= 0 ? missing : bounded;
    // A step not needed (the visa step for a domestic or offshore student) is passed over in the direction of travel.
    if (skipStep(ALL_STEPS[next]) && next !== step) next = Math.max(0, Math.min(next + (next > step ? 1 : -1), LAST_STEP));
    if (missing < 0) next = passPersonal(next, step);
    // ADDRESS-FROM-LICENCES: the address read from the licences is saved as the screen would, and the screen is passed over.
    if (missing < 0 && next > step && ALL_STEPS[next]?.id === "address" && addressFromDocuments()) {
      const addressScreen = WIZARD_QUESTIONS.find((item) => item.id === "address");
      if (addressScreen && await saveAnswers(addressScreen)) { completedSteps.current.add("address"); next = Math.min(next + 1, LAST_STEP); }
    }
    furthest.current = Math.max(furthest.current, next);
    pendingWizard.current = { ...pendingWizard.current, activeStep: ALL_STEPS[next]?.id, furthestStep: ALL_STEPS[furthest.current]?.id, completedSteps: [...completedSteps.current] };
    if (!(await persist())) { setAnswerSaveError(lastSaveError.current || "This step could not be saved. Try again."); return; }
    // NEXT-SWITCH: the draft is saved; a tab on an older release loads the latest one on the next screen (address and step kept).
    try { window.localStorage.setItem(wizardStepKey(applicationId), String(next)); } catch { /* storage unavailable */ }
    if (await switchIfNewRelease()) return;
    setStep(next);
  };
  useEffect(() => {
    if (loading || landed) return;
    // a draft that did not load shows its error at once (no skeleton left waiting)
    if (loadError) { setLanded(true); return; }
    const target = landing.current;
    if (target !== null && !confirmMode) {
      const missing = firstMissingBefore(target);
      let next = missing >= 0 ? missing : target;
      if (skipStep(ALL_STEPS[next])) next = Math.min(next + 1, LAST_STEP);
      setStep(next);
    }
    landing.current = null;
    setLanded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the draft and its documents have loaded
  }, [loading, loadError, landed]);

  /**
   * Next on a document step. After the passport: saves the residency answer (au_permanent_resident; blank for an Australian /
   * New Zealand passport) and holds_visa No when no visa is needed. After the visa screen: holds_visa Yes (PR evidence or a visa
   * uploaded) or No (skipped where the Business Rule allows it).
   */
  const [savingResidency, setSavingResidency] = useState(false);
  /* BULK-DOCUMENTS (owner 2026-11-28): all documents at once, or one at a time (the guided steps). The same wizard for every role. */
  // WIZARD-UPLOAD-CHOICE (owner 2026-12-19: "open page which show one doc at time or all together so in case user want one at time"):
  // a new application opens on the choice (all at once or one at a time); a draft reopens in the way it was saved. Replaces BULK-ONLY (2026-12-18).
  // rule-policy: technical wizard-upload-choice 2026-12-19 owner (WIZARD-UPLOAD-CHOICE): the documents step opens on the choice screen; layout only, no configurable value.
  const [docMode, setDocMode] = useState<"" | "bulk" | "steps">("");
  // OSHC-TICK-NO-CERTIFICATE: a current health insurance certificate is uploaded on this application.
  const healthUploaded = documents.some((doc) => doc.category === "Health Insurance" && !dismissed.has(doc.id) && !isWrongDocument(doc));
  const inRecordDrawer = useContext(DrawerContext) !== null;
  const [studentFullName, setStudentFullName] = useState("");
  const chooseMode = (mode: "bulk" | "steps", at?: string) => {
    setDocMode(mode);
    pendingWizard.current = { ...pendingWizard.current, docMode: mode };
    markDirty();
    void persist();
    if (mode === "steps" && at) { const index = WIZARD_STEPS.findIndex((item) => item.id === at); if (index >= 0) void goTo(index); }
  };
  // The other documents are checked against the stored passport: while the passport is still uploading they wait here.
  const bulkQueue = useRef<Array<{ stepId: string; files: File[] }>>([]);
  // SCAN-WAIT-SHOWN: the same queue, for the cards to show what waits.
  const [bulkWaiting, setBulkWaiting] = useState<Array<{ stepId: string; files: File[] }>>([]);
  const passportStored = documents.some((doc) => doc.category === WIZARD_STEPS[PASSPORT_STEP]?.category && !isExpiredPassport(doc));
  const passportUploading = pending.some((item) => item.category === WIZARD_STEPS[PASSPORT_STEP]?.category && !item.error);
  // SCAN-WAIT-SHOWN (owner 2026-12-25: "whole thing is getting stuck because of passport"): the waiting files also go when the passport
  // could not be uploaded (refused, limit, error), so one passport problem never holds the others.
  // rule-policy: technical scan-wait-shown 2026-12-25 owner (SCAN-WAIT-SHOWN): the other documents wait for the passport only while it uploads; no configurable value.
  const passportFailed = !passportStored && !passportUploading && pending.some((item) => item.category === WIZARD_STEPS[PASSPORT_STEP]?.category && !!item.error);
  useEffect(() => {
    if (!(passportStored || passportFailed) || !bulkQueue.current.length) return;
    const queued = bulkQueue.current;
    bulkQueue.current = [];
    setBulkWaiting([]);
    queued.forEach((entry) => bulkPick(entry.stepId, entry.files));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- flushed once the passport is stored (or could not be)
  }, [passportStored, passportFailed]);
  // BULK-UPLOAD-SIMPLE (owner 2026-12-06): once something was uploaded on the bulk screen and nothing required is missing any more,
  // the application goes on to the card view by itself (once), where the rest is checked and fixed on one page.
  const bulkUploadedHere = useRef(false);
  const bulkPick = (stepId: string, files: File[], passportComing = false) => {
    const target = WIZARD_STEPS.find((item) => item.id === stepId);
    if (!target || !files.length) return;
    bulkUploadedHere.current = true;
    // rule-policy: technical scan-wait-shown 2026-12-25 owner (SCAN-WAIT-SHOWN): other documents wait for the passport only while it uploads; no configurable value.
    if (stepId !== "passport" && !passportStored && !passportFailed && (passportUploading || passportComing)) { bulkQueue.current.push({ stepId, files }); setBulkWaiting([...bulkQueue.current]); return; }
    const existing = target.multiple ? undefined
      : documentsRef.current.find((doc) => doc.category === target.category && !dismissed.has(doc.id) && !isExpiredPassport(doc) && !isWrongDocument(doc));
    if (existing) { setReplaceAsk({ target, files, current: existing.filename }); return; }
    uploadPicked(target, files);
  };
  // The visa stays on the list (optional) until the passport is read: then the residency answers decide whether it is needed.
  // VISA-MULTIPLE (owner 2026-12-25): the visa card stays on the documents page (Optional until the residency answers need it), so a visa file
  // picked with the others is always kept, never refused as "not needed".
  // rule-policy: technical visa-multiple 2026-12-25 owner (VISA-MULTIPLE): whether a visa is required still comes from the residency answers; no configurable value.
  const bulkSteps = WIZARD_STEPS.filter((item) => !skipStep(item) || item.id === "visa").map((item) => {
    const docs = documents.filter((doc) => doc.category === item.category && !dismissed.has(doc.id) && !isExpiredPassport(doc) && !isWrongDocument(doc));
    const rejected = rejectedDocs[item.category];
    const problem = uploadRejections[item.category]
      || (item.id === "passport" && expiredPassport ? `${expiredPassport.filename} has expired${expiredPassport.date ? ` (${formatExpiryDate(expiredPassport.date)})` : ""} and was not kept. Upload the current passport.` : "")
      || (item.id === "licence" && rejectedLicence ? `${rejectedLicence.filename} is not an Australian driving licence, so it was not kept.` : "")
      || (rejected ? `${rejected.filename} is not ${STEP_CHECKS[item.category]?.what ?? `the ${item.noun}`}, so it was not kept.` : "");
    return { step: shownStep(item), required: stepRequired(item) && !skipStep(item), docs, pending: pending.filter((entry) => entry.category === item.category), problem: problem || undefined,
      metOtherwise: item.id === "english" && englishAltMet ? "Met without a test result" : undefined,
      waiting: bulkWaiting.filter((entry) => entry.stepId === item.id).flatMap((entry) => entry.files) };
  });
  const bulkBlockedNow = () => pending.some((item) => !item.error) || documents.some((doc) => isReading(doc) && !dismissed.has(doc.id) && !slowDocs.has(doc.id))
    || bulkSteps.some((entry) => entry.required && !stepHasDoc(WIZARD_STEPS.find((item) => item.id === entry.step.id)!)) || !hasPassport || !residencyDone;
  /** BULK-CONTACT: what is wrong with the email, mobile and country of birth asked on the documents page. */
  const contactProblems = (): Record<string, string> => {
    const errors: Record<string, string> = {};
    const filled = (name: string) => String(answers[name] ?? "").trim();
    const emailIssue = filled("email") ? emailProblem(filled("email")) : "Enter the student's email.";
    if (emailIssue) errors.email = emailIssue;
    const phoneIssue = filled("mobile") ? phoneProblem(filled("mobile"), "any") : "Enter the student's mobile (or phone) number.";
    if (phoneIssue) errors.mobile = phoneIssue;
    const passportLabel = filled(PASSPORT_COUNTRY_LABEL);
    const born = filled(BORN_IN_PASSPORT_COUNTRY);
    if (passportLabel && born !== "Yes" && born !== "No") errors[BORN_IN_PASSPORT_COUNTRY] = "Choose Yes or No.";
    else if (!filled("birth_country")) errors.birth_country = "Choose the country of birth.";
    else if (passportLabel && born === "No" && filled("birth_country") === passportLabel) errors.birth_country = `You answered No, so choose a country other than ${passportLabel} (or answer Yes).`;
    return errors;
  };
  /** BULK-CONTACT: true when the passport and this page answered everything Personal details asks; the answers it would add
   *  (title from the gender, citizenship from the nationality) go into `values`. */
  const personalFromPassport = async (values: Record<string, unknown>): Promise<boolean> => {
    const application = await getApplication(applicationId, false).catch(() => null);
    if (!application) return false;
    const stored = (application.data.values ?? {}) as Record<string, unknown>;
    const get = (name: string) => String(values[name] ?? answers[name] ?? stored[name] ?? "").trim() || String(stored[name] ?? "").trim();
    const gender = get("gender");
    const title = get("title") || (gender === "Male" ? "Mr" : gender === "Female" ? "Miss" : "");
    const citizenship = get("citizenship") || get("nationality");
    const dob = get("dob");
    const complete = optionsOf("title").includes(title) && optionsOf("gender").includes(gender) && !!get("first_name") && !!get("last_name")
      && validDate(dob) && dob < todayIso() && optionsOf("nationality").includes(get("nationality")) && optionsOf("citizenship").includes(citizenship)
      && !!get("place_of_birth") && !!get("passport_number") && validDate(get("passport_expiry"));
    if (complete) Object.assign(values, { title, citizenship });
    return complete;
  };
  /** Saves what the document steps would have saved (residency, visa held, English by test result), then the card view. */
  const continueFromBulk = async () => {
    if (bulkBlockedNow()) return;
    const values: Record<string, unknown> = {};
    // BULK-CONTACT (owner 2026-12-18: "dont show personal detail page"): email, mobile and country of birth are asked on this page,
    // checked as the Personal details screen checks them; that screen is then passed over when the passport filled the rest.
    // rule-policy: technical bulk-contact 2026-12-18 owner (BULK-CONTACT): the same checks as Personal details, asked earlier; no configurable value.
    const filled = (name: string) => String(answers[name] ?? "").trim();
    const contactErrors = contactProblems();
    if (Object.keys(contactErrors).length) { setAnswerErrors((prev) => ({ ...prev, ...contactErrors })); return; }
    Object.assign(values, { email: filled("email"), confirm_email: filled("email"), mobile: filled("mobile"), birth_country: filled("birth_country") });
    const domestic = isDomesticPassport(passportCountry);
    if (!domestic) values[PR_ANSWER] = answers[PR_ANSWER] ?? "";
    values.holds_visa = need === "none" ? "No" : need === "pr" ? "Yes" : visaDocuments.length > 0 ? "Yes" : "No";
    if (!englishAlt && documents.some((doc) => doc.category === WIZARD_STEPS.find((item) => item.id === "english")?.category)) {
      Object.assign(values, { english_pathway: ENGLISH_PATHWAY.test, aus_study_2yrs: "", cambridge_course: "" });
    }
    setSavingResidency(true);
    setReadSaveError("");
    try {
      WIZARD_STEPS.forEach((item) => completedSteps.current.add(item.id));
      const personalDone = await personalFromPassport(values) && !addedOn("personal").length;
      if (personalDone) completedSteps.current.add("personal");
      const nextQuestion = WIZARD_QUESTIONS[personalDone && WIZARD_QUESTIONS[0]?.id === "personal" ? 1 : 0]?.id;
      pendingWizard.current = { ...pendingWizard.current, docMode: "bulk", bulkDone: true, completedSteps: [...completedSteps.current], activeStep: nextQuestion };
      if (!(await persist())) return;
      await saveWizardDraft(applicationId, { values });
      if (onCards) onCards(); else setStep(DOC_STEPS);
    } catch (error) {
      setReadSaveError(error instanceof Error ? error.message : "We could not save these answers. Try again.");
    } finally {
      setSavingResidency(false);
    }
  };
  const nextFromDocument = async () => {
    const values: Record<string, unknown> = {};
    if (current.id === "passport" && hasPassport) {
      const domestic = isDomesticPassport(passportCountry);
      const pr = domestic ? "" : answers[PR_ANSWER] ?? "";
      values[PR_ANSWER] = pr;
      if (need === "none") values.holds_visa = "No";
    } else if (current.id === "visa" && need === "pr") {
      values.holds_visa = "Yes";
    } else if (current.id === "visa" && need === "visa") {
      values.holds_visa = visaDocuments.length > 0 ? "Yes" : "No";
    }
    if (!Object.keys(values).length) { await goTo(step + 1, true); return; }
    setSavingResidency(true);
    setReadSaveError("");
    try {
      if (!(await persist())) return;
      await saveWizardDraft(applicationId, { values });
      await goTo(step + 1, true);
    } catch (error) {
      setReadSaveError(error instanceof Error ? error.message : "We could not save these answers. Try again.");
    } finally {
      setSavingResidency(false);
    }
  };

  /** Saves how the English requirement is met, then moves on from the English step. */
  const nextFromEnglish = async () => {
    setEnglishSaveError("");
    const pathway = englishAlt ? (ausStudy === "Yes" ? ENGLISH_PATHWAY.ausStudy : ENGLISH_PATHWAY.cambridge) : ENGLISH_PATHWAY.test;
    const values: Record<string, unknown> = {
      english_pathway: pathway,
      aus_study_2yrs: englishAlt ? ausStudy : "",
      cambridge_course: englishAlt && ausStudy === "No" ? cambridge : "",
    };
    if (englishAlt && pathway === ENGLISH_PATHWAY.cambridge) values.english_type = "Cambridge English";
    setSavingEnglish(true);
    try {
      if (!(await persist())) return;
      await saveWizardDraft(applicationId, { values });
      await goTo(step + 1, true);
    } catch (error) {
      setEnglishSaveError(error instanceof Error ? error.message : "We could not save your English details. Try again.");
    } finally {
      setSavingEnglish(false);
    }
  };
  const chooseCambridge = (value: "Yes" | "No") => {
    setCambridge(value);
    pendingWizard.current.cambridgeChoice = value;
    markDirty();
    if (value === "No") setEnglishNotMet(true);
  };
  /** From the "requirement not met" dialog back to the start of the English step. */
  const backToEnglishOptions = () => {
    setEnglishNotMet(false);
    setCambridge("");
    setAusStudy("");
    setEnglishAlt(false);
  };

  /* ------------------------------------------------------- answer screens */

  // null until the list has loaded; an empty list means no course is open for applications.
  // PAUSED-NOT-LISTED (owner, 2026-12-08: "a paused course shouldn't be displayed in the drop-down at all"): the offer is read again each
  // time the course step opens, and a course paused for the student's calendar (CoE / VoE), or on both, is left out.
  // rule-policy: technical paused-not-listed 2026-12-08 owner (PAUSED-NOT-LISTED): a course paused for the student's calendar (or both) is not in the wizard's course list, read again when the course step opens; the pauses themselves stay with COURSE-ENROLMENT-PAUSE, no configurable value.
  const onCourseStep = question?.id === "course";
  useEffect(() => {
    if (!onCourseStep) return undefined;
    let live = true;
    void listInstitutionCourses().then((rows) => {
      if (!live) return;
      if (!staffCourses) setInstitutionCourses(rows);
      setOfferSides(sidesOf(rows));
    }).catch(() => undefined);
    // FRESH-STARTS: the start dates are asked again next time (the start picker reads them as it mounts, before this effect).
    return () => { live = false; forgetAllIntakes(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read again each time the course step opens
  }, [onCourseStep]);
  const listedNow = (courseId: string) => {
    const side = offerSides?.get(courseId);
    if (!offerSides) return false;
    if (!side || !side.available) return false;
    // VOE-MAY-TAKE-COE (owner 2026-12-20: "We can give coe option to voe student too right just open it"): a VoE student may also take a CoE intake;
    // a student visa holder stays on a CoE.
    // rule-policy: technical voe-may-take-coe 2026-12-20 owner (VOE-MAY-TAKE-COE): a VoE student sees courses open on either side; no configurable value.
    return studyLoad !== "coe" || side.coe !== false;
  };
  const courseLabels: string[] | null = staffCourses ? staffCourses.filter((c) => listedNow(c.id)).map(staffCourseLabel)
    : institutionCourses ? institutionCourses.filter((c) => listedNow(c.courseId)).map((course) => `${course.code} - ${course.title}`) : null;
  // A course saved on the draft that is no longer on offer (or is listed under another label) is not kept silently: the same course is
  // matched by its code, otherwise the choice is cleared so the student picks again (instead of an error on Next).
  useEffect(() => {
    if (!courseLabels || !answers.course || courseLabels.includes(answers.course)) return;
    const code = answers.course.split(" - ")[0].trim().toUpperCase();
    const same = courseLabels.find((label) => label.split(" - ")[0].trim().toUpperCase() === code);
    setAnswers((prev) => ({ ...prev, course: same ?? "", ...(same ? {} : { preferred_intake: "", intake_id: "", intake_join_date: "" }) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the offered list or the chosen course changes
  }, [courseLabels?.join("|"), answers.course]);
  const institutionCourseOf = (label: string) => institutionCourses?.find((item) => `${item.code} - ${item.title}` === label) ?? null;
  const staffCourseOf = (label: string) => staffCourses?.find((c) => staffCourseLabel(c) === label) ?? null;
  const setAnswer = (name: string, value: string, typed = true) => {
    touchedRef.current.add(name);
    if (typed && !typedEver.current.has(name)) { typedEver.current.add(name); pendingWizard.current = { ...pendingWizard.current, typedFields: [...typedEver.current] }; }
    // A new course clears the intake: intakes belong to one course.
    setAnswers((prev) => ({ ...prev, [name]: value, ...(name === "course" && value !== prev.course ? { intake_id: "", preferred_intake: "", intake_join_date: "", prereq_join_date: "", preferred_batch_id: "" } : {}) }));
    if (name === "course") {
      setIntakeList(null);
      Object.assign(pendingWizard.current, { courseChoice: value, intakeChoice: "", intakeLabel: "", intakeJoin: "" });
      markDirty();
    } else if (name !== "mobile" && name !== "ec_phone" || !value || !phoneProblem(value, "any")) {
      const declaration = ["declaration_read", "consent_confirmed", "consent_authorised"];
      if (!declaration.includes(name) && (name !== "email" || (!emailProblem(value) && role !== "student"))) {
        pendingValues.current[name] = value;
        if (name === "email") pendingValues.current.confirm_email = value;
        markDirty();
      }
    }
    setAnswerErrors((prev) => (prev[name] ? { ...prev, [name]: "" } : prev));
  };
  /** A value read from a document, corrected on the document step: saved to the draft at once and used by the later screens. */
  const [readSaveError, setReadSaveError] = useState("");
  const correctReadValue = async (key: string, value: string) => {
    setAnswer(key, value);
    setReadSaveError("");
    try {
      await flushApplicationEdits(applicationId);
      if (!(await persist())) throw new Error("This correction could not be saved.");
    } catch (error) {
      setReadSaveError(error instanceof Error ? error.message : "We could not save that correction. Try again.");
    }
  };
  // The course's intakes as listed (real intakes, or the fallback months): the choice must be one of them.
  const [intakeList, setIntakeList] = useState<OpenIntake[] | null>(null);
  const courseIdOf = (label: string): string | null => {
    if (staffCourses) return staffCourseOf(label)?.id || null;
    return institutionCourseOf(label)?.courseId || null;
  };
  const setIntake = (intake: OpenIntake | null) => {
    Object.assign(pendingWizard.current, { intakeChoice: intake?.id ?? "", intakeLabel: intake?.display ?? "", intakeJoin: intake?.joinDate ?? "" });
    markDirty();
    setAnswers((prev) => ({ ...prev, intake_id: intake?.id ?? "", preferred_intake: intake?.display ?? "", intake_join_date: intake?.joinDate ?? "" }));
    setAnswerErrors((prev) => (prev.preferred_intake ? { ...prev, preferred_intake: "" } : prev));
  };
  // MC-7: a new package list (index 0 is the first course: moving a course up to first makes it the course chosen above, with its intake).
  const packageItems: PackageItem[] = [{ course: answers.course ?? "", intakeId: answers.intake_id ?? "", intakeLabel: answers.preferred_intake ?? "", joinDate: answers.intake_join_date ?? "" }, ...packageExtras];
  const packageSide = studyLoad || (kind === "international" ? "coe" as const : null);
  const setPackageItems = (next: PackageItem[]) => {
    const [first, ...rest] = next;
    if (first && first.course !== (answers.course ?? "")) {
      setIntakeList(null);
      setAnswers((prev) => ({ ...prev, course: first.course, intake_id: first.intakeId, preferred_intake: first.intakeLabel, intake_join_date: first.joinDate ?? "", prereq_join_date: "", preferred_batch_id: "" }));
      Object.assign(pendingWizard.current, { courseChoice: first.course, intakeChoice: first.intakeId, intakeLabel: first.intakeLabel, intakeJoin: first.joinDate ?? "" });
    }
    setPackageExtras(rest);
    pendingWizard.current = { ...pendingWizard.current, packageCourses: rest };
    markDirty();
    setAnswerErrors((prev) => (prev.course_package ? { ...prev, course_package: "" } : prev));
  };
  const intakesLoaded = (list: OpenIntake[]) => {
    setIntakeList(list);
    const wanted = pendingIntake.current;
    if (!wanted) return;
    const created = list.find((i) => i.id === wanted);
    if (created) { setIntake(created); pendingIntake.current = null; }
  };
  const currentCourseId = answers.course ? courseIdOf(answers.course) : null;
  // PREREQ-START-SHOWN (owner 2026-12-14): the Start date shown is the PreReq start when no Regular batch runs from the Regular start yet.
  const shownStart = useShownStart(currentCourseId, answers.preferred_intake ?? "", answers.intake_join_date ?? "", answers.prereq_join_date ?? "");

  /**
   * WIZARD-FULL: the new screens start from the draft as it is now (the passport, licence and academic files were read into it
   * while the documents were uploaded), with the same starting answers the full form used; anything typed here is kept.
   */
  const hydrateFinish = useCallback(async () => {
    const application = await getApplication(applicationId, false).catch(() => null);
    if (!application) return;
    setReadFrom(readProvenance(application.data));
    const values = (application.data.values ?? {}) as Record<string, unknown>;
    const stored = (name: string) => (typeof values[name] === "string" ? String(values[name]).trim() : Array.isArray(values[name]) && (values[name] as unknown[]).length ? "Yes" : "");
    setDraftIssuingCountry(stored("issuing_country") || stored("passport_issuing_country"));
    const hasAcademic = documentsRef.current.some((doc) => doc.category === "Academic");
    // WIZARD-TITLE: the title from the passport / USI gender is saved with the draft at once, so reopening shows the same title
    const derivedTitle = !stored("title") && !touchedRef.current.has("title") ? titleFromGender(stored("gender")) : "";
    if (derivedTitle) { pendingValues.current.title = derivedTitle; markDirty(); }
    setAnswers((prev) => {
      const next = { ...prev };
      const fill = (name: string, value: string) => { if (!touchedRef.current.has(name)) next[name] = value; };
      for (const name of FINISH_FIELDS) fill(name, stored(name));
      // WIZARD-STATE (owner 2026-12-18: "didnt get stored year nor usi plz manage state of whole wizard"): every answer the draft holds
      // comes back when the wizard opens again (the year the school level was completed, the USI and any other answer saved on a
      // screen), not only the fixed lists above; what was typed in this session is kept.
      for (const [name, value] of Object.entries(values)) if (typeof value === "string" && value.trim() && !String(next[name] ?? "").trim()) fill(name, value);
      // AVETMISS-UI: the extra AVETMISS answers are strings (codes, a comma list, JSON rows).
      for (const name of AVETMISS_EXTRA_FIELDS) fill(name, typeof values[name] === "string" ? String(values[name]) : "");
      if (!next.language_home && typeof values.language_home === "string") next.language_home = String(values.language_home);
      studentIdRef.current = application.studentId;
      // Nothing typed twice: what the student record already has (the name and email given when the student was added)
      // fills the boxes the passport did not.
      const fullName = application.studentName.trim().replace(/\s+/g, " ");
      if (fullName && !next.first_name && !next.last_name) {
        const parts = fullName.split(" ");
        fill("first_name", parts[0] ?? "");
        if (parts.length > 1) fill("last_name", parts[parts.length - 1]);
        if (parts.length > 2 && !next.middle_name) fill("middle_name", parts.slice(1, -1).join(" "));
      }
      if (!next.email && application.studentEmail) fill("email", application.studentEmail.trim());
      if (!next.confirm_email && next.email) fill("confirm_email", next.email);
      if (!next.title && derivedTitle) next.title = derivedTitle;
      if (!next.citizenship) fill("citizenship", next.nationality ?? "");
      // HOME-ADDRESS-SEARCH (owner 2026-12-21): the home country from the passport (citizenship), unless Australian or already given.
      const homeFromPassport = String(next.citizenship ?? "").replace(/\s+-\s+\d+$/, "").trim();
      if (!String(next.home_country ?? "").trim() && homeFromPassport && !/^australia$/i.test(homeFromPassport)) fill("home_country", homeFromPassport);
      // Owner 2026-11-25: the country of birth is no longer copied from the citizenship; the Personal details screen asks
      // "Were you born in {passport country}?" (BirthCountryField) or offers the country search.
      if (!next.au_country) fill("au_country", "Australia");
      // Owner 2026-11-25: the usual answers are chosen for the agent again (they can change them).
      if (!next.atsi) fill("atsi", "No");
      if (!next.disability) fill("disability", "No");
      if (!next.employment) fill("employment", "Unemployed - Seeking Part-Time Work - 07");
      if (!next.secondary_enrolled) fill("secondary_enrolled", "No");
      // Owner 2026-11-25: school level and prior qualifications from the academic files already uploaded; English Well by default.
      const academic = academicPrefill(documentsRef.current);
      if (!next.school_level && academic.schoolLevel) fill("school_level", academic.schoolLevel);
      // SCHOOL-YEAR-FROM-MARKSHEET (owner 2026-12-21): the year completed from the same marksheet, when the school level is the one it read.
      if (!String(next.year_completed ?? "").trim() && academic.schoolYear && next.school_level === academic.schoolLevel) fill("year_completed", academic.schoolYear);
      if (!next.prior_ed && academic.priorRows.length) fill("prior_ed", "Yes");
      else if (!next.prior_ed && academic.readable > 0) fill("prior_ed", "No");
      else if (!next.prior_ed && hasAcademic) fill("prior_ed", "Yes");
      if (!parsePriorEducation(next.prior_education ?? "").length && academic.priorRows.length) fill("prior_education", JSON.stringify(academic.priorRows));
      if (!next.english_proficiency_code) fill("english_proficiency_code", "2");
      if (!next.study_reason) fill("study_reason", "For personal interest or self-development - 09");
      if (!next.rpl) fill("rpl", "No");
      if (!next.oshc_require) fill("oshc_require", "No");
      // rule-policy: technical oshc-student-ticks OSHC-STUDENT-TICKS (owner 2026-12-10): the "I understand I must arrange my own cover" statement is the
      // student's own; it is never ticked for anyone (replaces the 2026-11-25 pre-tick); no configurable value.
      if (!next.hear_about) fill("hear_about", role === "student" ? "" : "Agent");
      if (!next.declaration_name) fill("declaration_name", [next.first_name, next.middle_name, next.last_name].filter(Boolean).join(" "));
      fill("declaration_date", todayIso());
      // WIZARD-OPTIONAL-DOCS: the home country address from an overseas licence (when none is saved yet), and "Already have" health
      // cover when the health insurance certificate was uploaded (its provider, policy number and expiry come from the reader).
      const overseas = documentsRef.current.find(isOverseasLicence)?.extracted ?? null;
      // (the home country alone, filled from the passport, does not stop the licence filling the address)
      if (overseas && !HOME_ADDRESS_FIELDS.some((name) => name !== "home_country" && String(next[name] ?? "").trim())) {
        const read: Record<string, string> = { home_street: overseas.ov_street, home_line2: overseas.ov_line2, home_suburb: overseas.ov_suburb, home_state: overseas.ov_state, home_zip: overseas.ov_zip, home_country: overseas.ov_country };
        for (const [name, value] of Object.entries(read)) if (String(value ?? "").trim()) fill(name, String(value).trim());
      }
      if (!next.oshc_require && documentsRef.current.some((doc) => doc.category === "Health Insurance")) fill("oshc_require", "Already Have");
      return next;
    });
    setHydrated((n) => n + 1);
  }, [applicationId, role]);
  const finishScreen = question && FINISH_SCREEN_FIELDS[question.id] ? question.id : "";
  const loaded = !loading && !loadError;
  // USI-WIZARD-LOCATE: the USI screen also needs the saved name and date of birth ("We found a USI for <name>, born <DOB>").
  const usiScreen = question?.id === "usi";
  useEffect(() => { if (loaded && (finishScreen || usiScreen)) void hydrateFinish(); }, [loaded, finishScreen, usiScreen, hydrateFinish]);
  const pickAddress = (pick: AddressPick) => {
    for (const [name, value] of [["au_street", pick.line], ["au_line2", pick.line2], ["au_suburb", pick.suburb], ["au_state", pick.state.toUpperCase()], ["au_zip", pick.postcode], ["au_country", "Australia"]] as const) setAnswer(name, value);
    touchedRef.current.add("address_source:search");
  };

  /** Checks the screen's answers and saves them to the draft; false when something is missing or the save failed. */
  /** Scrolls to and focuses a field by its form key. */
  const focusField = (key: string) => window.requestAnimationFrame(() => {
    // ADDRESS-SEARCH-ONLY: any address answer points to the address search (or its Change button).
    const el = (document.getElementById(`wizard-${key}`) ?? document.querySelector(`[name="${key}"]`)
      ?? (key.startsWith("au_") ? document.getElementById("wizard-address-street") : null)) as HTMLElement | null;
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.focus({ preventScroll: true });
  });
  /** USI-MISMATCH-DETAIL (owner 2026-12-08): the USI screen's Verify again. A name / date of birth corrected there is checked for AVETMISS
   *  like any answer, then saved; "" when saved, else the message (a refused value as the database words it). */
  const saveForUsi = async (): Promise<string> => {
    try {
      const check = await avetmissCheckAnswers(answers, studentIdRef.current);
      const problem = check ? ["first_name", "middle_name", "last_name", "dob"].map((key) => check.fieldErrors[key]).find(Boolean) : "";
      if (problem) return problem;
    } catch { /* the save itself still refuses a bad value (check_violation, shown as it is) */ }
    lastSaveError.current = "";
    return (await persist()) ? "" : lastSaveError.current || "Changes could not be saved.";
  };
  /** AVETMISS-CHECK: the answers on screen (with this screen's cleaned values) checked by the database. Errors on this screen go under
   * their fields; errors on other screens, and on Submit what the student record still lacks, go to the summary. True = may go on. */
  const avetmissGate = async (screen: string, values: Record<string, unknown>, mode: "next" | "draft" | "submit"): Promise<boolean> => {
    let check: Awaited<ReturnType<typeof avetmissCheckAnswers>> = null;
    try { check = await avetmissCheckAnswers({ ...answers, ...values }, studentIdRef.current); }
    catch { return true; } // the save itself still refuses a bad value (check_violation, shown as it is)
    if (!check) return true;
    const here: Record<string, string> = {};
    const elsewhere: { label: string; screen: string }[] = [];
    for (const [key, message] of Object.entries(check.fieldErrors)) {
      const at = AVETMISS_FIELD_SCREEN[key] ?? SCREEN_OF_FIELD.get(key) ?? OTHER_SCREENS[key] ?? "";
      if (at === screen) here[key] = message;
      else elsewhere.push({ label: message, screen: at });
    }
    if (mode === "submit") for (const item of check.missingForSubmit) elsewhere.push({ label: `Missing: ${item}`, screen: avetmissMissingScreen(item) });
    // APPLICATION-PHONE-REQUIRED: Submit / Send to student lists a missing number with a link to Personal details.
    if (mode === "submit" && !String({ ...answers, ...values }.mobile ?? "").trim()) elsewhere.push({ label: "Missing: mobile (or phone) number", screen: "personal" });
    // OSHC-TICK-NO-CERTIFICATE: the student cannot submit without the own-cover tick while no health insurance certificate is uploaded.
    { const all = { ...answers, ...values } as Record<string, unknown>;
      if (mode === "submit" && role === "student" && oshcTickNeeded(String(all.oshc_require ?? ""), healthUploaded) && String(all.oshc_self_confirm ?? "") !== "Yes")
        elsewhere.push({ label: "Missing: tick that you will arrange your own health cover (no health insurance certificate is uploaded)", screen: "study" }); }
    // AVETMISS-PAGE-CHECK (owner 2026-11-26): every page's Next also stops while an answer this page holds is still missing for AVETMISS
    // (the same list Submit checks), shown under its field, or in the summary when the field is not on this page.
    const missingHere: { label: string; screen: string }[] = [];
    if (mode === "next") for (const item of check.missingInAnswers) {
      if (avetmissMissingScreen(item) !== screen) continue;
      const key = avetmissMissingField(item);
      const message = `Required for AVETMISS reporting: ${item}.`;
      const shown = key && (document.getElementById(`wizard-${key}`) ?? document.querySelector(`[name="${key}"]`));
      if (shown && !here[key]) here[key] = message; else if (!shown) missingHere.push({ label: `Missing: ${item}`, screen });
    }
    const keys = Object.keys(here);
    setAvetmissKeys(keys);
    if (keys.length) {
      setAnswerErrors((prev) => ({ ...prev, ...here }));
      focusField(keys[0]);
    }
    // Other screens block only the final Submit and Save as draft (Next moves on; that screen's own Next checks it again).
    const blockingElsewhere = mode === "next" ? missingHere : elsewhere;
    setCheckSummary(blockingElsewhere);
    return !keys.length && !blockingElsewhere.length;
  };
  const avetmissPending = avetmissKeys.some((key) => answerErrors[key]);

  const saveAnswers = async (target: WizardQuestion): Promise<boolean> => {
    const errors: Record<string, string> = {};
    const values: Record<string, unknown> = {};
    const patch: Record<string, unknown> = {};
    const filled = (name: string) => String(answers[name] ?? "").trim();
    if (target.id === "language") {
      if (!filled("language_home")) errors.language_home = "Choose Yes or No.";
      else if (answers.language_home === OTHER_LANGUAGE && !filled("language_other")) errors.language_other = "Enter the language the student speaks.";
      values.language_home = answers.language_home;
      values.language_other = answers.language_home === OTHER_LANGUAGE ? filled("language_other") : "";
      // AVETMISS language identifier (ASCL): the chosen code, 1201 for English only; blank when typed as text (no list yet).
      values.language_code = answers.language_home === OTHER_LANGUAGE ? filled("language_code") : ENGLISH_LANGUAGE_CODE;
    } else if (target.id === "usi") {
      const usi = normalizeUsi(answers.usi_number ?? "");
      // Business Rules admissions.usi_required: Required (today) needs a USI here; Optional lets it stay blank ("No USI yet").
      const problem = usi ? validateUsi(usi) : usiRequired() ? "Enter the student's USI." : "";
      if (problem) errors.usi_number = problem;
      values.has_usi = usi || usiRequired() ? "Yes" : "No";
      values.usi_number = usi;
    } else if (target.id === "emergency") {
      // EC-PHONE-AU (owner 2026-12-01: "an Australian phone number should be entered easily"): the number as typed or as saved
      // ("0412 345 678", "+61 412 345 678", "(03) 9123 4567") is checked in its international form, so a saved national number passes too.
      const typedPhone = String(new FormData(questionFormRef.current ?? undefined).get("ec_phone") ?? "").trim();
      const phone = typedPhone ? normalizePhone(typedPhone) ?? typedPhone : "";
      // The shared rule (also the staff onboarding wizard's): name, phone with its country code, relationship.
      const problems = emergencyContactProblems({ name: answers.ec_name ?? "", phone, relationship: answers.ec_relationship ?? "" }, "the student");
      // Business Rules (admissions.emergency_contact_required_details): a detail SLIT made optional may stay blank, but what is typed is checked.
      if (problems.name && (detailRequired("ec_name") || filled("ec_name"))) errors.ec_name = problems.name;
      // rule-policy: technical phone-field EC-PHONE-AU: a typed number that is not valid shows the phone field's own reason; whether it is required is unchanged.
      if (problems.phone && (detailRequired("ec_phone") || phone)) errors.ec_phone = (typedPhone && phoneProblem(typedPhone)) || problems.phone;
      if (problems.relationship) errors.ec_relationship = problems.relationship;
      values.ec_name = filled("ec_name");
      values.ec_phone = phone;
      values.ec_relationship = filled("ec_relationship");
      // An Australian number means the contact is in Australia (the form no longer asks).
      values.ec_in_au = phone.startsWith("+61") ? "Yes" : "No";
      setAnswers((prev) => ({ ...prev, ec_phone: phone }));
    } else if (target.id === "personal") {
      const oneOf = (name: string, message: string) => { if (!optionsOf(name).includes(filled(name))) errors[name] = message; };
      oneOf("title", "Choose the title.");
      oneOf("gender", "Choose the gender.");
      if (!filled("first_name")) errors.first_name = "Enter the given name as on the passport.";
      if (!filled("last_name")) errors.last_name = "Enter the surname as on the passport.";
      if (!validDate(filled("dob")) || filled("dob") >= todayIso()) errors.dob = "Enter the date of birth.";
      const emailIssue = filled("email") ? emailProblem(filled("email")) : "Enter the student's email.";
      if (emailIssue) errors.email = emailIssue;
      // APPLICATION-PHONE-REQUIRED (owner 2026-12-10): a mobile or phone number for the student (mobile preferred), whoever fills it.
      // rule-policy: technical application-phone-required APPLICATION-PHONE-REQUIRED (owner 2026-12-10): required here and by the database at Submit / Send to student; no configurable value.
      const phoneIssue = filled("mobile") ? phoneProblem(filled("mobile"), "any") : "Enter the student's mobile (or phone) number.";
      if (phoneIssue) errors.mobile = phoneIssue;
      oneOf("nationality", "Choose the nationality.");
      oneOf("citizenship", "Choose the country of citizenship.");
      // Owner 2026-11-25: country of birth = the passport country (Yes) or a country picked from the AVETMISS list (No / no passport country).
      const passportLabel = filled(PASSPORT_COUNTRY_LABEL);
      const born = filled(BORN_IN_PASSPORT_COUNTRY);
      if (passportLabel && born !== "Yes" && born !== "No") errors[BORN_IN_PASSPORT_COUNTRY] = "Choose Yes or No.";
      else if (!filled("birth_country")) errors.birth_country = "Choose the country of birth.";
      else if (passportLabel && born === "No" && filled("birth_country") === passportLabel) errors.birth_country = `You answered No, so choose a country other than ${passportLabel} (or answer Yes).`;
      // USI-WIZARD-LOCATE (owner 2026-12-08): the USI screen searches the USI Registry with the town / city of birth, so it is asked here first.
      if (!filled("place_of_birth")) errors.place_of_birth = "Enter the town or city of birth, as on the passport.";
      if (!filled("passport_number")) errors.passport_number = "Enter the passport number.";
      if (!validDate(filled("passport_expiry"))) errors.passport_expiry = "Enter the passport expiry date.";
      for (const name of FINISH_SCREEN_FIELDS.personal) values[name] = filled(name);
      values.confirm_email = filled("email");
    } else if (target.id === "address") {
      const problems = addressProblems({ street: filled("au_street"), line2: filled("au_line2"), suburb: filled("au_suburb"), state: filled("au_state"), postcode: filled("au_zip"), country: "Australia" });
      if (problems.street) errors.au_street = problems.street;
      if (problems.line2) errors.au_line2 = problems.line2;
      if (problems.suburb && detailRequired("au_suburb")) errors.au_suburb = problems.suburb;
      if (problems.state && (detailRequired("au_state") || filled("au_state"))) errors.au_state = problems.state;
      if (problems.postcode && (detailRequired("au_zip") || filled("au_zip"))) errors.au_zip = problems.postcode;
      // The portal's address is always an Australian one (as the full form fixes it).
      Object.assign(values, { address_type: "Australian Address", au_street: filled("au_street"), au_line2: filled("au_line2"), au_suburb: filled("au_suburb"),
        au_state: filled("au_state").toUpperCase(), au_zip: filled("au_zip"), au_country: "Australia",
        address_source: touchedRef.current.has("address_source:search") ? "search" : "manual" });
      // WIZARD-OPTIONAL-DOCS: the home country address is optional for now; each line is checked for length only
      for (const name of HOME_ADDRESS_FIELDS) {
        if (filled(name).length > ADDRESS_LINE_MAX) errors[name] = `Use at most ${ADDRESS_LINE_MAX} characters.`;
        values[name] = filled(name);
      }
    } else if (target.id === "identifier") {
      const labels: Record<string, string> = { atsi: "Choose an answer.", employment: "Choose the employment status.", disability: "Choose an answer.",
        secondary_enrolled: "Choose Yes or No.", school_level: "Choose the highest completed school level.", prior_ed: "Choose an answer." };
      for (const name of FINISH_SCREEN_FIELDS.identifier) {
        if (!optionsOf(name).includes(filled(name))) errors[name] = labels[name];
        values[name] = filled(name);
      }
      // AVETMISS-UI: English proficiency when another language is spoken at home, disability types, prior qualifications.
      const otherLanguage = String(answers.language_home ?? "") === OTHER_LANGUAGE;
      // Owner 2026-11-25: NCVER no longer receives English proficiency (AVETMISS 8.0), so it is optional: Well unless changed.
      if (filled("disability") === "Yes" && !parseCodeList(filled("disability_types")).length) errors.disability_types = "Choose at least one disability type.";

      const priorRows = parsePriorEducation(filled("prior_education")).filter((r) => r.code || r.recognition || r.name.trim());
      if (filled("prior_ed") === "Yes" && priorEducationProblem(priorRows)) errors.prior_education = priorEducationProblem(priorRows);
      values.english_proficiency_code = otherLanguage ? (filled("english_proficiency_code") || "2") : "";
      // AVETMISS-SUBMIT-FIX: the year the highest school level was completed (4 digits, after age 5, not in the future).
      const schoolLevel = filled("school_level");
      if (schoolLevel && !/ - 02$/.test(schoolLevel)) {
        const year = avetmissYear(filled("year_completed")) || filled("year_completed"); const born = Number(String(answers.dob ?? "").slice(0, 4)); const now = new Date().getFullYear();
        if (!/^\d{4}$/.test(year)) errors.year_completed = "Enter the year (4 digits).";
        else if (Number(year) > now || (born && Number(year) < born + 5)) errors.year_completed = `Enter a year between ${born ? born + 5 : 1900} and ${now}.`;
        values.year_completed = year;
      } else values.year_completed = "";
      values.disability_types = filled("disability") === "Yes" ? filled("disability_types") : "";
      values.prior_education = filled("prior_ed") === "Yes" ? JSON.stringify(priorRows) : "";
    } else if (target.id === "study") {
      for (const [name, message] of [["study_reason", "Choose the main reason."], ["rpl", "Choose Yes or No."], ["oshc_require", "Choose an answer."], ["hear_about", brandText("Choose how the student heard about SLIT.")]] as const) {
        if (!optionsOf(name).includes(filled(name))) errors[name] = message;
      }
      // OSHC-STUDENT-TICKS: only the student ticks it (required of them); staff and agents see it and keep the student's answer.
      if (role === "student" && oshcTickNeeded(filled("oshc_require"), healthUploaded) && filled("oshc_self_confirm") !== "Yes") errors.oshc_self_confirm = "Tick to confirm you will arrange your own health cover.";
      for (const name of ["oshc_start_date", "oshc_expiry"]) if (filled(name) && !validDate(filled(name))) errors[name] = "Enter a valid date.";
      // ACM Q10 (client 2026-12-10): Standard 4 previous-study facts, asked of overseas students only (staff confirm them with evidence).
      if (kind === "international") {
        const prior = filled("prior_au_study"); const done = filled("prior_principal_completed");
        if (!["yes", "no", "unknown"].includes(prior)) errors.prior_au_study = "Choose Yes, No or Not sure.";
        if (prior === "yes") {
          if (!filled("prior_au_provider")) errors.prior_au_provider = "Enter the provider.";
          if (!filled("prior_au_course")) errors.prior_au_course = "Enter the course.";
          if (!["yes", "no", "unknown"].includes(done)) errors.prior_principal_completed = "Choose Yes, No or Not sure.";
          for (const name of ["prior_principal_commenced", "prior_principal_completed_on"]) if (filled(name) && !validDate(filled(name))) errors[name] = "Enter a valid date.";
        }
        const yes = prior === "yes";
        Object.assign(values, {
          prior_au_study: prior, prior_au_provider: yes ? filled("prior_au_provider") : "", prior_au_course: yes ? filled("prior_au_course") : "",
          prior_principal_commenced: yes ? filled("prior_principal_commenced") : "", prior_principal_completed: yes ? done : "",
          prior_principal_completed_on: yes && done === "yes" ? filled("prior_principal_completed_on") : "", prior_original_coes: yes ? filled("prior_original_coes") : "",
          prior_exception_claimed: yes ? filled("prior_exception_claimed") : "",
        });
      }
      Object.assign(values, {
        study_reason: filled("study_reason"), rpl: filled("rpl"), oshc_require: filled("oshc_require"), hear_about: filled("hear_about"),
        oshc_start_date: filled("oshc_require") === "Yes" ? filled("oshc_start_date") : "",
        oshc_self_confirm: oshcTickNeeded(filled("oshc_require"), healthUploaded) && filled("oshc_self_confirm") === "Yes" && OSHC_SELF_CONFIRM ? [OSHC_SELF_CONFIRM] : [],
        oshc_provider: filled("oshc_require") === "Already Have" ? filled("oshc_provider") : "",
        oshc_policy_number: filled("oshc_require") === "Already Have" ? filled("oshc_policy_number") : "",
        oshc_expiry: filled("oshc_require") === "Already Have" ? filled("oshc_expiry") : "",
      });
    } else if (target.id === "declare") {
      // One tick agrees and signs: the name is the student's own (from Personal details), never typed again.
      const signer = filled("declaration_name") || [filled("first_name"), filled("middle_name"), filled("last_name")].filter(Boolean).join(" ");
      if (signsHere && !declarationsRef.current.complete) errors.declaration_read = "Read and tick each declaration to sign.";
      else if (signsHere && !signatureRef.current) errors.declaration_read = "Draw your signature in the box to sign.";
      else if (signsHere && !signPasswordRef.current.valid) errors.declaration_read = "Create your password (at least the length shown, both the same) to sign.";
      else if (!signer) errors.declaration_read = "Add the student's name on Personal details first.";
      // What the full form used to fill itself: the checklist, USI consent, the agent block and the visa answer.
      const application = await getApplication(applicationId, false).catch(() => null);
      const stored = (application?.data.values ?? {}) as Record<string, unknown>;
      const empty = (name: string) => !String(stored[name] ?? "").trim();
      Object.assign(values, {
        declaration_name: signer, ...(signsHere ? { digital_signature: signer, declaration_date: todayIso(), usi_consent: [USI_CONSENT_TEXT] } : {}),
        checklist: CHECKLIST_OPTIONS, address_type: "Australian Address", au_country: "Australia",
        // The agency / agent block is the agent's: a student on an application their agent sent never writes it (view-only).
        ...(!studentLocked && empty("via_agent") ? { via_agent: "Yes" } : {}),
        ...(!studentLocked && empty("agent_agency") && (application?.agencyName || agencyName) ? { agent_agency: application?.agencyName || agencyName } : {}),
        // The agent's own details come from the application's assigned agent, else the signed-in agent: never typed.
        ...(() => {
          if (studentLocked) return {};
          const self = role === "agent" || role === "agency_admin";
          const agentName = application?.agentName || (self ? profile?.fullName ?? "" : "");
          const agentEmail = application?.agentEmail || (self ? profile?.email ?? "" : "");
          const agentPhone = application?.agentPhone || (self ? profile?.phone ?? "" : "");
          return {
            ...(empty("agent_contact_name") && agentName ? { agent_contact_name: agentName } : {}),
            ...(empty("agent_email") && agentEmail ? { agent_email: agentEmail } : {}),
            ...(empty("agent_phone") && agentPhone ? { agent_phone: agentPhone } : {}),
          };
        })(),
        ...(empty("holds_visa") ? { holds_visa: documentsRef.current.some((doc) => doc.category === "Visa") ? "Yes" : "No" } : {}),
      });
    } else if (!studentLocked) {
      // WIZARD-INTAKE-FIELD (owner 2026-12-21, replaces STUDENT-CHANGES-COURSE's dropdowns for the student): the intake is read-only for a
      // student on an application their consultant sent (shown, never re-saved; Request a change asks for another). The consultant, staff and
      // a student on their own application pick it from the LMS intakes.
      // rule-policy: technical wizard-intake-field 2026-12-21 owner (WIZARD-INTAKE-FIELD): who may pick the intake; no configurable value.
      if (!filled("course")) errors.course = "Choose the course.";
      const chosen = intakeKey(filled("intake_id"), filled("preferred_intake"), filled("intake_join_date"));
      if (filled("course") && intakeList?.length === 0) errors.preferred_intake = NO_INTAKES_MESSAGE;
      else if (!chosen || (intakeList && !intakeList.some((i) => intakeKey(i.id, i.display, i.joinDate) === chosen))) errors.preferred_intake = "Choose the intake.";
      // Australian / NZ citizens and permanent residents study on a VoE; everyone else may start on a CoE or a VoE, by their visa
      // (owner, 2026-11-26).
      // VOE-MAY-TAKE-COE (owner 2026-12-20): a VoE student may also take a CoE start date; a student visa holder only a CoE one.
      // rule-policy: technical voe-may-take-coe 2026-12-20 owner (VOE-MAY-TAKE-COE): only a student visa holder is held to one side; no configurable value.
      else if (studyLoad === "coe" && intakeList?.some((i) => intakeKey(i.id, i.display, i.joinDate) === chosen && i.studyLoad && i.studyLoad !== studyLoad))
        errors.preferred_intake = "Student visa holders study on a CoE: choose a CoE intake.";
      if (filled("course")) {
        const staff = staffCourses ? staffCourseOf(answers.course) : null;
        const course: ApplicationCourseRow | null = staffCourses
          ? (staff ? { courseId: staff.id, code: staff.code, title: staff.name, variant: staff.variantLabel ?? staff.duration ?? "" } : null)
          : institutionCourseOf(answers.course);
        if (!course) errors.course = "This course is no longer offered. Choose another.";
        else patch.courses = [{ ...course, intakeId: filled("intake_id") || undefined }];
      }
      // MC-7: the later courses of a package (each needs its course and intake; the package check must pass before saving).
      // rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
      const extras = packageExtras.filter((item) => item.course || item.intakeId || item.joinDate);
      if (extras.length && patch.courses && !errors.course && !errors.preferred_intake) {
        const rows = extras.map((item) => {
          const staff = staffCourses ? staffCourseOf(item.course) : null;
          const row: ApplicationCourseRow | null = staffCourses ? (staff ? { courseId: staff.id, code: staff.code, title: staff.name, variant: staff.variantLabel ?? staff.duration ?? "" } : null) : institutionCourseOf(item.course);
          return row && (item.intakeId || item.joinDate) ? { ...row, intakeId: item.intakeId || undefined, joinDate: item.joinDate || undefined } : null;
        });
        if (rows.some((row) => !row)) errors.course_package = "Choose the course and start of every course, or remove it.";
        else {
          const all = [...(patch.courses as ApplicationCourseRow[]), ...(rows as ApplicationCourseRow[])];
          const result = await checkApplicationPackage(all.map((row, index) => ({ courseId: row.courseId, intakeId: row.intakeId ?? null, joinDate: (index === 0 ? filled("intake_join_date") : row.joinDate) || null, firstDay: index === 0 ? filled("prereq_join_date") || null : null, side: packageSide, domestic: kind === "domestic", applicationId }))).catch((e: unknown) => e instanceof Error ? e : new Error("The courses could not be checked."));
          if (result instanceof Error) errors.course_package = result.message;
          else if (!result.canSave) errors.course_package = result.blocks[0] ?? "Check the courses.";
          else patch.courses = all;
        }
      }
      values.courses_of_interest = filled("course") ? [answers.course, ...(errors.course_package ? [] : extras.map((item) => item.course))] : [];
      values.preferred_intake = filled("preferred_intake");
      // The start date picked (a unit start of the running class, or day one): placement starts the student there.
      values.intake_join_date = filled("intake_join_date");
      // JOIN-FROM-BATCHES: the PreReq batch start chosen first (the database checks it and that the start date comes after it).
      values.prereq_join_date = filled("prereq_join_date");
      // BATCH-FULL-PREREQ-HOLD 3: the Regular batch picked when more than one runs from the start (staff take the seat at Enrol in batch).
      values.preferred_batch_id = filled("preferred_batch_id");
    }
    // DYNAMIC-DOCUMENTS: this version's own changes to the questions of the screen
    if (docForm) {
      const asked = { ...answers, ...values } as Record<string, unknown>;
      for (const name of docForm.removed) { delete errors[name]; delete values[name]; }
      for (const [name, change] of Object.entries(docForm.changed)) {
        if (change.required === false && !filled(name)) { delete errors[name]; }
        else if (change.required === true && !filled(name) && (name in values || SCREEN_OF_FIELD.get(name) === target.id) && conditionHolds(CAN_REQUIRE[name] ?? undefined, asked) && !errors[name]) errors[name] = "Answer this question.";
      }
      for (const f of addedOn(target.id)) {
        const shown = conditionHolds(f.showIf, asked), fixed = f.by === "agent" && studentLocked;
        if (fixed) continue;
        // the student's own question holds only the student back; an agent or staff may fill it in for them
        const problem = shown ? answerProblem(f, answers[f.key], f.required && !(f.by === "student" && role !== "student")) : "";
        if (problem) errors[f.key] = problem;
        values[f.key] = shown ? filled(f.key) : "";
        if (f.type === "file") values[`${f.key}__doc`] = shown ? filled(`${f.key}__doc`) : "";
      }
    }
    setAnswerErrors(errors);
    // POINT-TO-MISSING (owner, 2026-12-08: "point to the empty one"): Next goes to the first required answer still empty, marked red.
    // rule-policy: technical point-to-missing 2026-12-08 owner (POINT-TO-MISSING): Next scrolls to the first empty required answer and says how many are needed; layout only, no configurable value.
    if (Object.values(errors).some(Boolean)) { const first = Object.keys(errors).find((key) => errors[key]); if (first) focusField(first); return false; }
    setSavingAnswers(true);
    const allowed = await avetmissGate(target.id, values, "next").finally(() => setSavingAnswers(false));
    if (!allowed) return false;
    setSavingAnswers(true);
    setAnswerSaveError("");
    try {
      await flushApplicationEdits(applicationId);
      // A draft save that was refused is said, never a silent stop (WIZARD-NEXT-ONCE).
      if (!(await persist())) { setAnswerSaveError(lastSaveError.current || "These answers could not be saved. Try again."); return false; }
      await saveWizardDraft(applicationId, { values, ...patch });
      // AVETMISS-UI: copied to the student's AVETMISS tables when this user may write them (best effort; an agent's stays pending).
      if ((target.id === "identifier" || target.id === "language" || target.id === "personal") && studentIdRef.current) await syncApplicationAvetmiss(studentIdRef.current, values);
      return true;
    } catch (error) {
      // A check_violation (23514) carries the database's own message for the user.
      setAnswerSaveError(isCheckViolation(error) ? error.message : error instanceof Error ? error.message : "We could not save these answers. Try again.");
      return false;
    } finally {
      setSavingAnswers(false);
    }
  };

  // WIZARD-NEXT-ONCE (owner 2026-12-17: "one click on Next must always move on"): one click is kept until the step changes. The button
  // stays in its loading state through the answers' save, the draft save and the release check; a click while the start's PreReq / class
  // groups are still being read waits for them and then goes on by itself; a second click meanwhile changes nothing.
  // rules-register: none UI only, no rule changed
  const [intakeBusy, setIntakeBusy] = useState(false);
  const [nextQueued, setNextQueued] = useState(false);
  const [advancing, setAdvancing] = useState(false);
  const advancingRef = useRef(false);
  const runNext = async () => {
    if (advancingRef.current) return;
    advancingRef.current = true;
    setAdvancing(true);
    try { await nextFromQuestion(); } finally { advancingRef.current = false; setAdvancing(false); }
  };
  const clickNext = () => {
    if (advancingRef.current || nextQueued) return;
    if (question?.id === "course" && intakeBusy) { setNextQueued(true); return; }
    void runNext();
  };
  useEffect(() => {
    if (!nextQueued || intakeBusy) return;
    setNextQueued(false);
    void runNext();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once the start's data has settled (fresh answers in this render)
  }, [nextQueued, intakeBusy]);
  useEffect(() => { setNextQueued(false); setIntakeBusy(false); }, [step]);
  const nextBusy = savingAnswers || advancing || nextQueued;
  const nextFromQuestion = async () => {
    if (!question || !(await saveAnswers(question))) return;
    // Submit: every AVETMISS value valid and nothing missing from the student record (summary with links otherwise).
    if (step === LAST_STEP && !(await avetmissGate(question.id, {}, "submit"))) return;
    if (step === LAST_STEP) setFinishing(true);
    else await goTo(step + 1, true);
  };

  const stepDocs = documents.filter((doc) => doc.category === current.category);
  const stepPending = pending.filter((item) => item.category === current.category);
  const hasFile = stepDocs.length > 0 || stepPending.length > 0;
  const isLast = step === LAST_STEP;
  const ready = !loading && !loadError;

  const stepBusy = (target: WizardStep) =>
    pending.some((item) => item.category === target.category && !item.error) ||
    documents.some((doc) => doc.category === target.category && isReading(doc) && !dismissed.has(doc.id) && !slowDocs.has(doc.id));
  const allSteps = ALL_STEPS;
  const bulkBusy = WIZARD_STEPS.some((item) => stepBusy(item));
  const bulkMissing = bulkSteps.filter((entry) => entry.required && !stepHasDoc(WIZARD_STEPS.find((item) => item.id === entry.step.id)!));
  const bulkBlocked = bulkBusy || bulkMissing.length > 0 || !hasPassport || !residencyDone;
  const bulkStarted = documents.length > 0 || pending.length > 0;
  // A student confirming what the agent sent gets the same choice when documents are still missing (STUDENT-INVITE-DOCUMENTS).
  // BULK-SCAN-NO-CONTINUE (owner 2026-12-21): Next waits while the upload screen scans, uploads or reads files.
  const [bulkHolding, setBulkHolding] = useState(false);
  // DOCS-ONE-PAGE (owner 2026-12-25: "user can upload by clicking those individual or all together by clicking upload all documents ...
  // delete this screen"): the documents open on the all-at-once page (each document's card uploads that one); no choice screen. A draft
  // switched to one at a time (e.g. the English options without a test result) keeps it.
  // rule-policy: technical docs-one-page 2026-12-25 owner (DOCS-ONE-PAGE): layout only; which documents are required stays with the wizard steps; no configurable value.
  const bulkView = ready && docMode !== "steps" && !submittedRef && !sentToStudent && step < DOC_STEPS;
  // BULK-NEXT-BY-HAND (owner 2026-12-18: "let user click on next"): the documents page no longer moves on by itself once the list is
  // complete; Next does.
  // WIZARD-PROGRESS (owner 2026-12-20): how much is done (required documents and the main answers; documents' answers count) and the
  // minutes left, instead of "Step N of 15"; each stage says Done or how many are left.
  const progress = wizardProgress(stageRanges.map((range) => ({
    id: range.id,
    screens: ALL_STEPS.slice(range.from, range.to + 1).filter((item) => !skipStep(item) && item.id in PROGRESS_FIELDS).map((item) => item.id),
    documents: WIZARD_STEPS.filter((item, i) => i >= range.from && i <= range.to && !skipStep(item) && stepRequired(item)).map((item) => stepHasDoc(item)),
  })), { ...answers, ...defaultAnswers(answers, role) }, touchedRef.current, docForm?.removed);
  const wizardStages: WizardStage[] = stageRanges.map((range, i) => ({ ...range, busy: WIZARD_STEPS.some((item, j) => j >= range.from && j <= range.to && stepBusy(item)), total: progress.stages[i]?.total, left: progress.stages[i]?.left }));
  // WIZARD-FIELD-TALLY (owner 2026-12-20): every box of the form and how many were read from the documents, set automatically or typed;
  // the answers filled without typing are listed beside the questions (a strip on a phone). Values just read count before the draft reloads.
  const docCategory = new Map(documents.map((doc) => [doc.id, doc.category]));
  const scannedFrom = new Map<string, string>();
  const readNow: Record<string, string> = {};
  for (const doc of documents) if (doc.extraction === "done" && !dismissed.has(doc.id)) for (const [key, value] of Object.entries(doc.extracted ?? {})) {
    if (!String(value ?? "").trim()) continue;
    if (!scannedFrom.has(key)) scannedFrom.set(key, doc.category);
    if (!readNow[key]) readNow[key] = String(value);
  }
  for (const [key, documentId] of Object.entries(readFrom)) scannedFrom.set(key, docCategory.get(documentId) ?? scannedFrom.get(key) ?? "Your documents");
  // BIRTH-COUNTRY-FILL: a country of birth filled from the read place of birth (not typed) shows the place's document (Passport) as its source.
  if (!scannedFrom.has("birth_country") && scannedFrom.has("place_of_birth") && answers.birth_country?.trim() && !typedEver.current.has("birth_country")) scannedFrom.set("birth_country", scannedFrom.get("place_of_birth")!);
  // WIZARD-DEFAULTS-COUNTED (owner 2026-12-21): the answers chosen by default count as filled (and in the progress) before their screen opens.
  const givenNow = { ...readNow, ...Object.fromEntries(Object.entries(answers).filter(([, value]) => String(value ?? "").trim())) };
  const byDefault = defaultAnswers(givenNow, role);
  const tally = fieldTally({ ...givenNow, ...byDefault }, { without: docForm?.removed,
    formFields: [...[...FIELD_LABELS.keys()].filter((key) => !docForm?.removed.includes(key)), ...(docForm?.added ?? []).filter((f) => f.by !== "staff" && conditionHolds(f.showIf, answers)).map((f) => f.key), ...Object.keys(readNow)], typed: typedEver.current, scannedFrom, defaulted: new Set(Object.keys(byDefault)), label: (key) => docForm?.added.find((f) => f.key === key)?.label ?? docForm?.changed[key]?.label ?? fieldLabel(key) ?? DOCUMENT_DETAIL_LABELS[key], currentScreen: question?.id,
    screenOf: (key) => docForm?.added.find((f) => f.key === key)?.step ?? SCREEN_OF_FIELD.get(key) ?? OTHER_SCREENS[key] ?? "" });
  const filledItems = question ? tally.items : [];
  // rule-policy: technical wizard-progress 2026-12-20 owner (WIZARD-PROGRESS): progress display (done / left per section); display only, no configurable value.
  // WIZARD-SCAN-FEED: on the document screens, what is uploading and being read (and what was read) beside the upload.
  const scanDocs = documents.filter((doc) => !dismissed.has(doc.id));
  // rule-policy: technical wizard-scan-feed 2026-12-20 owner (WIZARD-SCAN-FEED): the scan panel shows on the document screens once a file is added; display only, no configurable value.
  // DOCS-ONE-PAGE: on the documents page each card shows its own reading, so no reading panel opens beside it.
  const showScan = ready && !question && !submittedRef && !bulkView && (scanDocs.length > 0 || pending.length > 0);
  const progressNote = progressMessage({ percent: progress.percent, minutesLeft: progress.minutesLeft, screen: question?.id ?? "documents",
    firstQuestion: question?.id === WIZARD_QUESTIONS[0]?.id, filledForYou: tally.filled, lastStep: step === LAST_STEP });
  // While this step's file uploads or is read, the wizard is locked so nothing else can be clicked.
  const removingExpired = !expiredPassport?.error && stepDocs.some(isExpiredPassport);
  const removingWrong = !rejectedDocs[current.category]?.error && stepDocs.some(isWrongDocument);
  const locked = ready && !question && !bulkView && (stepBusy(current) || removingExpired || removingWrong);
  // A file read too slowly unlocks the wizard but still holds Next until its result is in (or it is deleted).
  const slowHere = stepDocs.filter((doc) => isReading(doc) && slowDocs.has(doc.id));
  const rejectedHere = rejectedDocs[current.category];
  const stepCheck = STEP_CHECKS[current.category];
  const blockedByPassport = passportRequired && step === PASSPORT_STEP;
  const passportMissingExpiry = current.id === "passport" && ruleBool("admissions.passport_require_expiry_date", false) && current.required && documents.some((doc) => doc.category === current.category && doc.extraction === "done" && !getDocumentExpiryStatus("passport", doc.extracted ?? {}).date);
  const blockedByRequiredDocument = !question && ((stepRequired(current) && !stepHasDoc(current)) || passportMissingExpiry);
  // The passport step also waits for the residency answers once the passport is in.
  const blockedByResidency = !question && current.id === "passport" && hasPassport && !residencyDone;
  // The document notices below belong to document screens only.
  const onDocStep = !question && !bulkView;

  // A document added somewhere else while the wizard is open (the full form, another tab or device, another person) must show here,
  // or the step keeps saying it is required and invites a second upload. Re-read the list when the window comes back into focus,
  // when the step changes, and every 12 seconds while a required document is holding Next (2026-11-23).
  const waitingForDocument = ready && onDocStep && (blockedByPassport || blockedByRequiredDocument) && !locked && stepPending.length === 0;
  useEffect(() => {
    if (!ready) return undefined;
    const refresh = () => { if (document.visibilityState === "visible") void refreshDocuments(); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [ready, refreshDocuments]);
  useEffect(() => { if (ready) void refreshDocuments(); }, [ready, step, refreshDocuments]);
  useEffect(() => {
    if (!waitingForDocument) return undefined;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refreshDocuments(); }, 12_000);
    return () => window.clearInterval(timer);
  }, [waitingForDocument, refreshDocuments]);
  const checkAgain = waitingForDocument ? (
    <button type="button" onClick={() => void refreshDocuments(true)} disabled={checkingAgain} data-testid="wizard-check-again"
      className="ml-1 cursor-pointer font-semibold text-primary-700 underline-offset-2 hover:underline disabled:cursor-wait disabled:opacity-60">
      {checkingAgain ? "Checking…" : "Uploaded it somewhere else? Check again"}
    </button>
  ) : null;

  const primaryClass = WIZARD_PRIMARY_CLASS;

  /* --------------------------------------------------------------- render */

  const body = () => {
    if (loading || !landed) return <LoadingState variant="panel" rows={6} label="Loading this draft" />;
    if (loadError) {
      return (
        <div className="space-y-4">
          <PortalError message={loadError} onRetry={() => setLoadAttempt((attempt) => attempt + 1)} />
          <button
            type="button"
            onClick={() => void leaveDraft()}
            className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-md border border-background-300 px-4 py-2.5 text-sm font-semibold text-foreground-800 hover:bg-background-100"
          >
            Close
          </button>
        </div>
      );
    }
    if (sentToStudent) {
      return (
        <div className="py-8 text-center" role="status" data-testid="wizard-sent-to-student">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-sky-600 text-background-50"><i className="ri-mail-send-line text-3xl" aria-hidden="true" /></span>
          <h3 className="mt-4 font-heading text-lg font-semibold text-foreground-950">Sent to the student to review and sign</h3>
          <p className="mt-1 text-sm text-foreground-600">They get an email link, sign in with a password or Google, check the application and sign it. It is view-only for you until they sign or you take it back.</p>
          <button type="button" onClick={() => leaveOnce.current()} className={`${primaryClass} mt-5`}>Continue</button>
        </div>
      );
    }
    if (waitingGuardian || (signsHere && handoff?.state === "waiting_guardian")) {
      return <div className="py-4"><GuardianRequestForm applicationId={applicationId} handoff={handoff} onSent={() => void reloadHandoff()} /></div>;
    }
    if (signsHere && handoff?.state && handoff.state !== "with_student" && handoff.state !== "submitted") {
      return <div className="py-4"><StudentHandoffNotice applicationId={applicationId} handoff={handoff} onChanged={() => void reloadHandoff()} /></div>;
    }
    if (submittedRef) {
      return (
        <div className="py-8 text-center" role="status" data-testid="wizard-submitted">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-600 text-background-50"><i className="ri-check-line text-3xl" aria-hidden="true" /></span>
          {role === "student" ? <>
            <h3 className="mt-4 font-heading text-lg font-semibold text-foreground-950">Thank you for submitting your application</h3>
            <p className="mt-1 text-sm text-foreground-600">{brandText("Skyline will review it and update you. Your reference is")} {submittedRef}.</p>
          </> : <>
            <h3 className="mt-4 font-heading text-lg font-semibold text-foreground-950">Application submitted</h3>
            <p className="mt-1 text-sm text-foreground-600">Reference {submittedRef}{brandText(". It is now with SLIT admissions for review.")}</p>
          </>}
          <button type="button" onClick={() => leaveOnce.current()} className={`${primaryClass} mt-5`}>{role === "student" ? "OK" : "Continue"}</button>
        </div>
      );
    }
    if (bulkView) {
      return (
        <>
          {readSaveError ? <WizardNotice tone="error">{readSaveError}</WizardNotice> : null}
          {answerSaveError ? <WizardNotice tone="error">{answerSaveError}</WizardNotice> : null}
          <BulkDocumentUpload steps={bulkSteps} onHolding={setBulkHolding} onUpload={bulkPick} onRemove={handleRemoveDoc} locked={savingResidency} slow={slowDocs} fieldLabel={fieldLabel}
            classify={(file, person) => classifyDocument(applicationId, file, person).then((found) => (
              // WIZARD-OPTIONAL-DOCS: the scanner names a health insurance certificate but has no step for it; it goes to the Health insurance step
              !found.step && found.type === "Health Insurance" && bulkSteps.some((entry) => entry.step.id === "health") ? { ...found, step: "health" } : found))}
            person={answers.first_name?.trim() && answers.last_name?.trim() ? { firstName: answers.first_name, lastName: answers.last_name }
              : { firstName: studentFullName.split(" ")[0] ?? "", lastName: studentFullName.split(" ").length > 1 ? studentFullName.split(" ").slice(-1)[0] : "" }}
            onOneByOne={(at) => chooseMode("steps", at)}
            residency={hasPassport ? <>
              <ResidencyQuestions prSubclass={prVisaSubclass} tempSubclass={tempVisaSubclass} issuingCountry={passportCountry} answers={answers} errors={answerErrors} onChange={(name, value) => { setAnswer(name, value); setAnswerErrors((prev) => ({ ...prev, [name]: "" })); }} />
              <BulkContactFields passportCountry={passportCountry} answers={bulkAnswers} errors={answerErrors} onChange={(name, value, typed?: boolean) => { setAnswer(name, value, typed); setAnswerErrors((prev) => ({ ...prev, [name]: "" })); }} />
            </> : null} />
        </>
      );
    }
    if (question) {
      const summary: FinishSummary = {
        name: [answers.first_name, answers.middle_name, answers.last_name].filter(Boolean).join(" "),
        course: answers.course ?? "",
        intake: shownStart.text || answers.preferred_intake || "",
        documents: [...new Set(documents.filter((doc) => !dismissed.has(doc.id)).map((doc) => doc.category))],
      };
      const neededHere = Object.values(answerErrors).filter(Boolean).length;
      return (
        <>
          {/* // rule-policy: technical point-to-missing 2026-12-08 owner (POINT-TO-MISSING): Next scrolls to the first empty required answer and says how many are needed; layout only, no configurable value. */}
          {neededHere ? <div className="mb-3" data-testid="wizard-needed"><WizardNotice tone="error">{neededHere === 1 ? "1 answer needed" : `${neededHere} answers needed`}: it is marked in red below.</WizardNotice></div> : null}
          <div className="lg:flex lg:items-start lg:gap-5">
          <div className="min-w-0 flex-1">
          <WizardFilledForYou as="strip" tally={tally} currentScreen={question.id} />
          <form ref={questionFormRef} noValidate onSubmit={(event) => { event.preventDefault(); clickNext(); }}>
            {finishScreen ? (
              <WizardFinishSteps policies={applicationId ? <FormPolicies applicationId={applicationId} /> : null} form={docForm} question={question} answers={answers} errors={answerErrors} onChange={setAnswer} onAddress={pickAddress} summary={summary} version={hydrated} passportCountry={passportCountry} international={kind === "international"} healthUploaded={healthUploaded}
                studentRole={role === "student"} identityLocked={identityLocked} onEdit={(id) => { const at = WIZARD_QUESTIONS.findIndex((item) => item.id === id); if (at >= 0) void goTo(DOC_STEPS + at); }}
                onDeclarations={(ticked, complete, ticks) => { declarationsRef.current = { ticked, complete, ticks }; if (complete) setAnswerErrors((prev) => ({ ...prev, declaration_read: "" })); }}
                signExtras={switchView ? <SwitchViewSignStatus /> : signsHere ? <>
                  <DrawSignature onChange={(png) => { signatureRef.current = png; if (png) setAnswerErrors((prev) => ({ ...prev, declaration_read: "" })); }} />
                  <SignPasswordFields applicationId={applicationId} onChange={(value) => { signPasswordRef.current = value; }} />
                </> : null}
                extraActions={studentLocked ? <RequestChangeButton applicationId={applicationId} onDone={() => void reloadHandoff()} label="Something your consultant set is wrong? Request a change" /> : null} />
            ) : (
              <WizardQuestionStep form={docForm} packageSlot={question.id === "course" ? (
                <WizardPackageCourses items={packageItems} courseOptions={courseLabels} courseIdOf={courseIdOf} onItems={setPackageItems} readOnly={studentLocked}
                  // rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
                  error={answerErrors.course_package} className={WIZARD_INPUT} firstDay={answers.prereq_join_date ?? ""} applicationId={applicationId} domestic={kind === "domestic"} defaultLoad={studyLoad || (kind === "international" ? "coe" : undefined)} onlyLoad={studyLoad === "coe" ? "coe" : undefined} />
              ) : undefined} shownStart={shownStart} question={question} answers={answers} errors={answerErrors} courseOptions={courseLabels} courseIdOf={courseIdOf} onChange={setAnswer}
                onIntake={setIntake} onIntakesLoaded={intakesLoaded} onIntakeBusy={setIntakeBusy} intakeReload={intakeReload} applicationId={applicationId} onSave={saveForUsi}
                onGoTo={(id) => { const at = WIZARD_QUESTIONS.findIndex((item) => item.id === id); if (at >= 0) void goTo(DOC_STEPS + at); }}
                defaultLoad={studyLoad || (kind === "international" ? "coe" : undefined)}
                onlyLoad={studyLoad === "coe" ? "coe" : undefined}
                lockedNote={studentLocked ? <RequestChangeButton applicationId={applicationId} onDone={() => void reloadHandoff()} label="Something your consultant set is wrong? Request a change" /> : undefined} />
            )}
            <AddedFields fields={addedOn(question.id)} answers={answers} errors={answerErrors} onChange={setAnswer}
              readOnly={(f) => (f.by === "agent" && studentLocked ? "Your consultant answered this. Use Request a change if it is wrong." : "")}
              note={(f) => (f.by === "student" && role !== "student" && f.required ? "The student must answer this before signing. You can fill it in for them." : "")}
              onUpload={async (f, file) => uploadApplicationDocument({ applicationId, category: "Other", file, metadata: { formField: f.key, formLabel: f.label } })} />
            {answerSaveError ? <div className="mt-4"><PortalError message={answerSaveError} /></div> : null}
          </form>
          </div>
          <WizardFilledForYou as="panel" tally={tally} currentScreen={question.id} />
          </div>
        </>
      );
    }
    const documentStepProps = {
      dismissed,
      onRetryUpload: (item: PendingUpload) => void startUpload(item),
      onDropUpload: (item: PendingUpload) => setPending((prev) => prev.filter((entry) => entry.key !== item.key)),
      onRetryDoc: (doc: WizardDoc) => void handleRetryDoc(doc),
      onDismissDoc: (doc: WizardDoc) => setDismissed((prev) => new Set(prev).add(doc.id)),
      onRemoveDoc: handleRemoveDoc,
      signedUrl: (doc: WizardDoc) => getDocumentSignedUrl(doc.storagePath, 300),
      logView: role === "slit_admin"
        ? (doc: WizardDoc) => logAdminAccess(applicationId, "document_viewed", { documentId: doc.id, filename: doc.filename, category: doc.category })
        : undefined,
    };
    if (current.id === "english" && englishAlt && AUS_STUDY_STEP) {
      return (
        <EnglishAlternative
          ausStudy={ausStudy}
          cambridge={cambridge}
          allowAusStudy={alternatives.ausStudy} allowCambridge={alternatives.cambridge}
          onAusStudy={(value) => {
            setAusStudy(value);
            pendingWizard.current.studyChoice = value;
            if (value === "Yes") { setCambridge(""); pendingWizard.current.cambridgeChoice = ""; }
            markDirty();
            if (value === "No" && !alternatives.cambridge) setEnglishNotMet(true);
          }}
          onCambridge={chooseCambridge}
          onBack={() => {
            setEnglishAlt(false); setAusStudy(""); setCambridge(""); setEnglishSaveError("");
            Object.assign(pendingWizard.current, { englishChoice: "", studyChoice: "", cambridgeChoice: "" });
            markDirty();
          }}
          error={englishSaveError || uploadRejections[AUS_STUDY_STEP.category] || ""}
          upload={
            <WizardDocumentStep
              {...documentStepProps}
              step={AUS_STUDY_STEP}
              docs={documents.filter((doc) => doc.category === AUS_STUDY_STEP.category)}
              pending={pending.filter((item) => item.category === AUS_STUDY_STEP.category)}
              onPickFiles={(files) => handlePickFiles(AUS_STUDY_STEP, files)}
            />
          }
        />
      );
    }
    return (
      <>
        {uploadRejections[current.category] ? <WizardNotice tone="error">{uploadRejections[current.category]}</WizardNotice> : null}
        {readSaveError ? <WizardNotice tone="error">{readSaveError}</WizardNotice> : null}
        {current.id === "english" && englishSaveError ? <WizardNotice tone="error">{englishSaveError}</WizardNotice> : null}
        {current.id === "visa" && temporaryPrVisa ? <WizardNotice tone="error">Subclass {String(temporaryPrVisa.extracted?.visa_subclass ?? "")} on {temporaryPrVisa.filename} is not a permanent visa. Upload the PR visa grant notice, or go back and answer No to permanent resident.</WizardNotice> : null}
        {current.id === "visa" && visaNamesForReview.length > 0 ? <WizardNotice tone="error">Visa name review needed: {visaNamesForReview.map(item => `${item.filename}: ${item.name}`).join("; ")} differs from passport name {passportName}{brandText(". Ask SLIT to verify before approval.")}</WizardNotice> : null}
        {current.id === "visa" && visaDocuments.some(doc => doc.extraction === "done" && visaExpiry(doc).expired) && ruleBool("admissions.visa_reject_expired", true) ? <WizardNotice tone="error">{brandText("Expired visa evidence cannot satisfy the visa requirement. Upload valid evidence or request SLIT review.")}</WizardNotice> : null}
        {current.id === "visa" && ruleBool("admissions.visa_vevo_review", false) ? <WizardNotice tone="info">{brandText("SLIT staff must verify visa status through VEVO. This upload has not been verified with VEVO automatically.")}</WizardNotice> : null}
        {current.id === "academic" && academicNameReviews.length > 0 ? <WizardNotice tone="error">Name review needed: the academic document name differs from the passport ({academicNameReviews.map(item => `${item.filename}: ${item.name}`).join("; ")}). Passport name: {passportName}{brandText(". Please have SLIT verify the documents before approval.")}</WizardNotice> : null}
        <WizardDocumentStep
          step={shownStep(current)}
          docs={stepDocs}
          pending={stepPending}
          dismissed={dismissed}
          onPickFiles={(files) => handlePickFiles(current, files)}
          onRetryUpload={(item) => void startUpload(item)}
          onDropUpload={(item) => setPending((prev) => prev.filter((entry) => entry.key !== item.key))}
          onRetryDoc={(doc) => void handleRetryDoc(doc)}
          onDismissDoc={(doc) => setDismissed((prev) => new Set(prev).add(doc.id))}
          onRemoveDoc={handleRemoveDoc}
          signedUrl={(doc) => getDocumentSignedUrl(doc.storagePath, 300)}
          fieldLabel={fieldLabel}
          onEditValue={(key, value) => void correctReadValue(key, value)}
          editedValue={(key) => (touchedRef.current.has(key) ? answers[key] : undefined)}
          logView={
            role === "slit_admin"
              ? (doc) => logAdminAccess(applicationId, "document_viewed", { documentId: doc.id, filename: doc.filename, category: doc.category })
              : undefined
          }
        />
        {current.id === "passport" && hasPassport ? (
          <ResidencyQuestions prSubclass={prVisaSubclass} tempSubclass={tempVisaSubclass} issuingCountry={passportCountry} answers={answers} errors={answerErrors} onChange={(name, value) => { setAnswer(name, value); setAnswerErrors((prev) => ({ ...prev, [name]: "" })); }} />
        ) : null}
        {current.id === "english" && AUS_STUDY_STEP && !hasFile && (alternatives.ausStudy || alternatives.cambridge) ? (
          <div className="mt-5 rounded-lg border border-dashed border-background-300 bg-background-100/60 px-4 py-3 text-sm text-foreground-700">
            No IELTS, PTE or TOEFL result?{" "}
            <button type="button" onClick={() => { setEnglishAlt(true); setEnglishSaveError(""); if (!alternatives.ausStudy) setAusStudy("No"); }} data-testid="english-no-test"
              className="cursor-pointer font-semibold text-primary-700 underline-offset-2 hover:underline">
              See other ways to meet the English requirement
            </button>
          </div>
        ) : null}
      </>
    );
  };

  return (
    <WizardShell
      // ONE-DRAWER (owner 2026-12-18: "dont show two drawer"): inside the record drawer the wizard fills it instead of opening a second one.
      variant={inRecordDrawer ? "page" : "modal"}
      flush={inRecordDrawer}
      // rule-policy: technical wizard-filled-for-you 2026-12-20 owner (WIZARD-FILLED-FOR-YOU, WIZARD-SCAN-FEED): a wider drawer when a side panel shows; layout only, no configurable value.
      wide={(Boolean(question) && filledItems.length > 0) || showScan}
      // rule-policy: technical wizard-stays 2026-12-14 owner (WIZARD-STAYS): clear wording (whose enrollment form, which agent, saved where left); no configurable value.
      title={studentFullName ? `Enrollment form: ${studentFullName}` : "Enrollment form"}
      subtitle={`${confirmMode ? "Your consultant has filled this in. Check every screen from the passport to the end and press Next to confirm it, then sign." : "Upload the documents, answer a few questions and submit. Everything is saved as you go and opens where you left off."}${agencyName ? ` Consultant: ${agencyName}` : ""}`}
      onClose={() => void leaveDraft()}
      closeLabel="Save and close the wizard"
      stepper={
        // rule-policy: technical wizard-progress 2026-12-20 owner (WIZARD-PROGRESS): progress display (done / left per section); display only, no configurable value.
        !landed ? <div className="skel-shimmer h-9 w-full rounded-lg" aria-hidden="true" /> : <WizardStages stages={wizardStages} current={step} total={WIZARD_STEPS.length + WIZARD_QUESTIONS.length} stepTitle={allSteps[step]?.title ?? ""} onSelect={(index) => { void goTo(index); }}
          percent={progress.percent} timeLeft={timeLeftLabel(progress.minutesLeft)} message={progressNote}
          extra={<WizardTally tally={tally} />} />
      }
      footerStart={
        <>
          <span role="status" className="text-xs text-foreground-600">
            {autoSave === "saving" ? "Saving…" : autoSave === "saved" ? "Saved" : ""}
          </span>
          {autoSave === "failed" ? <span className="text-xs text-red-800" data-testid="wizard-save-error">
            Not saved{autoSaveError ? `: ${autoSaveError}` : ""}{" "}
            <button type="button" onClick={() => void persist()} className="font-semibold underline">Retry</button>
          </span> : null}
          <button
            type="button"
            onClick={() => void leaveDraft()}
            className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-sm font-medium text-foreground-500 transition-colors hover:text-foreground-800"
          >
            <i className="ri-close-line" aria-hidden="true" />
            Save and close
          </button>
          {/* // rule-policy: technical wizard-back 2026-12-25 owner (WIZARD-BACK: "fix to go back plz on all screens"): Back on every screen; on the first it saves and goes back to where the wizard was opened from; navigation only, no configurable value. */}
          {step > 0 && ready && !submittedRef ? <WizardBackButton onClick={() => void goTo(step - 1)} disabled={finishing} />
            : ready && !submittedRef ? <WizardBackButton onClick={() => void leaveDraft()} disabled={finishing} /> : null}
        </>
      }
      footerEnd={
        // DRAFT-WIZARD-ONLY (owner, 2026-12-08: "once all docs are uploaded allow Next"): the Next button is always there on the
        // documents screen, greyed with what is still needed until every required document is in.
        // rule-policy: technical draft-wizard-only 2026-12-08 owner (DRAFT-WIZARD-ONLY): an application not submitted yet opens in the document wizard for every role; layout only, no configurable value.
        bulkView ? (
          <button type="button" onClick={() => void continueFromBulk()} disabled={savingResidency || bulkBusy || bulkHolding || bulkMissing.length > 0 || !hasPassport || !residencyDone}
            title={bulkHolding ? "Wait until the files are scanned and read" : bulkMissing.length ? `Still needed: ${bulkMissing.map((entry) => entry.step.short).join(", ")}` : !residencyDone && hasPassport ? "Answer the residency question first" : bulkBusy ? "Wait until the documents are read" : undefined}
            className={primaryClass} data-testid="bulk-continue">
            {savingResidency ? <><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Saving&hellip;</> : <>Next <i className="ri-arrow-right-line" aria-hidden="true" /></>}
          </button>
        ) : ready && !submittedRef ? (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
            {/* // WIZARD-UPLOAD-CHOICE: one document at a time can switch back to all at once. */}
            {onDocStep && docMode === "steps" && step < DOC_STEPS && !sentToStudent ? (
              <button type="button" onClick={() => chooseMode("bulk")} data-testid="doc-mode-switch-bulk"
                className="inline-flex cursor-pointer items-center justify-center whitespace-nowrap px-2 py-2.5 text-sm font-semibold text-primary-700 hover:underline">
                <i className="ri-stack-line mr-1" aria-hidden="true" /> Upload all at once instead
              </button>
            ) : null}
            {onDocStep && !hasFile && !blockedByPassport && !stepRequired(current) ? (
              <button
                type="button"
                onClick={() => void nextFromDocument()}
                className="inline-flex cursor-pointer items-center justify-center whitespace-nowrap rounded-md border border-background-300 bg-background-50 px-4 py-2.5 text-sm font-semibold text-foreground-700 transition-colors hover:border-primary-300 hover:text-primary-700"
              >
                {current.skipLabel}
              </button>
            ) : null}
            {question && !isLast ? (
              <button type="button" onClick={clickNext} disabled={nextBusy || avetmissPending} aria-busy={nextBusy} data-testid="wizard-next" title={avetmissPending ? "Fix the answers marked in red first" : undefined} className={primaryClass}>
                {nextBusy ? <><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> {nextQueued ? "Checking" : "Saving"}&hellip;</> : <>Next <i className="ri-arrow-right-line" aria-hidden="true" /></>}
              </button>
            ) : isLast && switchView ? (
              <p className="text-sm font-semibold text-foreground-700" data-testid="switch-view-submit">Waiting for the student to sign and submit</p>
            ) : isLast ? (
              <>
                {finishing ? (
                  <button type="button" onClick={() => void complete()} className="cursor-pointer text-xs font-semibold text-primary-700 underline">
                    {signsHere ? "Submit now" : "Send now"}
                  </button>
                ) : null}
                <button type="button" onClick={() => void nextFromQuestion()} disabled={finishing || savingAnswers || avetmissPending} title={avetmissPending ? "Fix the answers marked in red first" : undefined} className={primaryClass}>
                  {finishing ? (
                    <>
                      <i className="ri-loader-4-line animate-spin" aria-hidden="true" />
                      {signsHere ? "Signing" : "Sending"}&hellip;
                    </>
                  ) : (
                    <>
                      {signsHere ? "Sign and submit" : "Send to student to review & sign"}
                      <i className={signsHere ? "ri-quill-pen-line" : "ri-send-plane-line"} aria-hidden="true" />
                    </>
                  )}
                </button>
              </>
            ) : (
              current.id === "english" ? (
                <button type="button" onClick={() => void nextFromEnglish()}
                  disabled={locked || blockedByRequiredDocument || savingEnglish || pending.some((item) => !item.error)} className={primaryClass}>
                  {savingEnglish ? <><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Saving&hellip;</> : <>Next <i className="ri-arrow-right-line" aria-hidden="true" /></>}
                </button>
              ) : (
                <button type="button" onClick={() => void nextFromDocument()} disabled={locked || blockedByRequiredDocument || blockedByResidency || savingResidency || pending.some((item) => !item.error)} className={primaryClass}>
                  Next
                  <i className="ri-arrow-right-line" aria-hidden="true" />
                </button>
              )
            )}
          </div>
        ) : null
      }
      notices={
        <>
          {onDocStep && blockedByPassport && !passportExpired && !locked ? (
            <WizardNotice tone="info">A current passport is required. Upload it to continue.{checkAgain}</WizardNotice>
          ) : null}

          {onDocStep && stepRequired(current) && step !== PASSPORT_STEP && !hasFile && !locked && !(current.id === "english" && englishAlt) ? (
            <WizardNotice tone="info">{shownStep(current).title} is required. Upload it to continue.{checkAgain}</WizardNotice>
          ) : null}

          {onDocStep && blockedByResidency && !locked ? (
            <WizardNotice tone="info">Answer the residency question{isDomesticPassport(passportCountry) ? "" : "s"} below the passport to continue.</WizardNotice>
          ) : null}

          {onDocStep && rejectedHere && stepCheck ? (
            <WizardNotice tone="error">
              {rejectedHere.error
                ? `${rejectedHere.filename} is not ${stepCheck.what} but could not be removed (${rejectedHere.error}). Delete it, then upload the proper document.`
                : `${rejectedHere.filename} is not ${stepCheck.what}, so it was not kept. Please upload the proper document.`}
            </WizardNotice>
          ) : null}

          {onDocStep && slowHere.length > 0 && !locked ? (
            <WizardNotice tone="warn">
              {`${slowHere[0].filename} is taking longer than usual to read. If it is not ${stepCheck?.what ?? `your ${current.noun}`}, delete it and upload the proper document; otherwise wait, and Next unlocks once it is read.`}
            </WizardNotice>
          ) : null}

          {onDocStep && current.id === "licence" && rejectedLicence ? (
            <WizardNotice tone="error">
              {rejectedLicence.error
                ? `${rejectedLicence.filename} is not an Australian licence but could not be removed (${rejectedLicence.error}). Delete it.`
                : `${rejectedLicence.filename} is not an Australian driving licence, so it was not kept. Only an Australian licence is accepted; or finish without one and search the address on the form.`}
            </WizardNotice>
          ) : null}

          {onDocStep && blockedByPassport && passportExpired && !locked ? (
            <WizardNotice tone="error">
              {expiredPassport?.error
                ? `${expiredPassport.filename} has expired but could not be removed (${expiredPassport.error}). Delete it, then upload the student\u2019s current passport.`
                : `${expiredPassport?.filename ?? "This passport"} expired${expiredPassport?.date ? ` on ${formatExpiryDate(expiredPassport.date)}` : ""} and was not saved. Upload the student\u2019s current passport to continue.`}
            </WizardNotice>
          ) : null}

          {checkSummary.length ? (
            <div role="alert" className="mx-5 my-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 md:mx-6">
              <p className="font-semibold">Fix these before you go on:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {checkSummary.map((item, i) => {
                  const at = WIZARD_QUESTIONS.findIndex((q) => q.id === item.screen);
                  return <li key={i}>{item.label}{at >= 0 ? <> · <button type="button" className="font-semibold underline" onClick={() => { setCheckSummary([]); void goTo(DOC_STEPS + at); }}>{WIZARD_QUESTIONS[at].title}</button></> : null}</li>;
                })}
              </ul>
            </div>
          ) : null}

          {finishError ? (
            <div className="border-t border-background-200 px-5 py-3 md:px-6">
              <PortalError message={finishError} onRetry={() => setFinishing(true)} />
            </div>
          ) : null}

          {ready ? (
            // PHONE-APP (owner 2026-12-19): hidden on a phone, where it took the room of the questions (the header already says it is saved as you go).
            <div className="hidden border-t border-background-200 px-5 py-3 text-center sm:block md:px-6">
              <p className="text-2xs text-foreground-400">
                Everything is saved to this draft as you go. The application is submitted only when you press Submit
                application on the last screen.
              </p>
            </div>
          ) : null}
        </>
      }
      overlay={
        locked ? (
          <WizardLock quiet={!removingExpired && !removingWrong}>
            {stepPending.some((item) => !item.error) ? `Uploading your ${current.noun}\u2026` : removingExpired ? "Passport expired, removing it\u2026" : removingWrong ? `This is not ${stepCheck?.what ?? `your ${current.noun}`}, removing it\u2026` : `Reading your ${current.noun}\u2026`}
          </WizardLock>
        ) : null
      }
    >
      {/* SCAN-PROGRESS (owner 2026-12-21): several documents read at once show their progress at the top of every screen of the form. */}
      {/* SCAN-LOOK-BACK: on the documents page each card shows its own reading; the list comes back there only for a file that could not be read. */}
      {ready && !submittedRef && !(bulkView && !scanDocs.some((doc) => doc.extraction === "failed")) ? (
        <WizardScanProgress docs={scanDocs} pending={pending} slow={slowDocs}
          typeOf={(doc) => WIZARD_STEPS.find((item) => item.category === doc.category)?.title ?? doc.category}
          onRetry={(doc) => void handleRetryDoc(doc)}
          onManual={(doc) => setDismissed((prev) => new Set(prev).add(doc.id))}
          onReplace={(doc, files) => {
            const target = WIZARD_STEPS.find((item) => item.category === doc.category);
            if (!target) return;
            uploadPicked(target, files);
            // A single-document step drops the earlier file once the new one is stored; on a several-files step the unread one goes now.
            if (target.multiple) void handleRemoveDoc(doc).catch(() => undefined);
          }} />
      ) : null}
      {showScan ? (
        <div className="lg:flex lg:items-start lg:gap-5">
          <div className="min-w-0 flex-1">
            <WizardScanFeed as="strip" docs={scanDocs} pending={pending} label={fieldLabel} filled={tally.filled} total={tally.total} />
            {body()}
          </div>
          <WizardScanFeed as="panel" docs={scanDocs} pending={pending} label={fieldLabel} filled={tally.filled} total={tally.total} />
        </div>
      ) : body()}
      <EnglishNotMetDialog open={englishNotMet} onBack={backToEnglishOptions} />
      {replaceAsk ? (
        <ConfirmDialog title={`A ${replaceAsk.target.noun} is already uploaded. Replace it?`} confirmLabel={`Replace ${replaceAsk.target.noun}`}
          body={`${replaceAsk.current} is already on this application. The new file is read again and replaces it.`}
          onClose={() => setReplaceAsk(null)}
          onConfirm={() => { const ask = replaceAsk; setReplaceAsk(null); uploadPicked(ask.target, ask.files); }} />
      ) : null}
    </WizardShell>
  );
}
