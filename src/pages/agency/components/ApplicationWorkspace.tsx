import { brandText, rtoZone } from "@/lib/brandText";
import { titleFromGender } from "@/pages/agency/lib/wizardFinish";
import { useLiveLocation } from "@/router/recordDrawerCore";
import { inSwitchView } from "@/lib/viewAs";
import { institutionToday } from "@/lib/timeZone";
import { hasValidatedDocumentPath } from "../../../../supabase/functions/_shared/document-category";
import { FormCountrySearch } from "@/components/shared/CountrySearch";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, useLayoutEffect } from "react";
import LoadingState from "@/components/ui/LoadingState";
import UsiPanel from "@/components/shared/application-form/UsiPanel";
import AddressSearch from "@/components/shared/wizard/AddressSearch";
import { useLocation, useNavigate } from "react-router-dom";
import { openDeclarationKey } from "@/pages/agency/lib/wizardConfig";
import { avetmissYear } from "@/pages/agency/lib/wizardFinish";
import { useAvetmissCodes } from "@/lib/avetmissCodes";
import { PriorEducationInput } from "@/pages/admin/components/avetmiss/AvetmissInputs";
import { parsePriorEducation, serializePriorEducation } from "@/pages/admin/components/avetmiss/avetmissValues";
import CourseSearchField from "@/pages/agency/components/CourseSearchField";
import { forgetAllIntakes } from "@/pages/agency/lib/intakes";
import { formatStoredValue } from "../../../../supabase/functions/_shared/validation/identifiers";
import type { AppField, AppSection } from "@/data/applicationForms";
import { ApplicationFieldControl } from "@/components/feature/applicationFieldKit";
import { isConditionMet, isFieldFilled, sectionHeading } from "@/components/feature/applicationFieldHelpers";
import TermsDeclaration from "@/components/feature/TermsDeclaration";
import { applyFormValues, collectFormValues, type DraftValues } from "@/lib/applicationDraft";
import {
  COURSE_FIELD,
  LOCKED_AGENT_FIELDS,
  portalSections,
  staffCourseLabel,
} from "@/pages/agency/lib/portalSections";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";
import {
  listInstitutionCourses,
  pickableCourses,
  flushApplicationEdits,
  getApplication,
  type ApplicationCourseRow,
  saveApplicationDraft,
  submitApplication,
  resubmitApplication,
  deleteApplicationDocument,
  getDocumentSignedUrl,
  listApplicationDocuments,
  queueDocumentExtraction,
  uploadApplicationDocument,
  sendApplicationInvitation,
  type ApplicationDetail,
  type DocumentRow,
} from "@/pages/agency/lib/portalApplications";
import { usePortalAuth } from "@/pages/agency/lib/portalAuthContext";
import { declarationConsent, saveSignPassword } from "@/pages/agency/lib/handoff";
import { answerProblem, applyForm, pinnedForm } from "../../../../supabase/functions/_shared/document-form";
import WorkspaceAddedField from "@/pages/agency/components/WorkspaceAddedField";
import { documentCategoryForField, extractionStatus } from "@/pages/agency/lib/documentAttachments";
import { EXPIRY_FIELDS, expiryLabel, expiryTone, expiryTooltip, getDocumentExpiryStatus, type ExpiryDocument } from "@/pages/agency/lib/documentExpiry";
import { logAdminAccess } from "@/pages/agency/lib/applicationPdf";
import { qualificationDetail, qualificationTitle, readQualifications } from "@/pages/agency/lib/qualifications";
import { actionsFor, canSubmitFrom, isUnsignedStatus, useApplicationStatuses } from "@/lib/applicationStatuses";
import ApplicationReview, { type ConsentState } from "@/pages/agency/components/ApplicationReview";
import ApplicationAttachmentField from "@/pages/agency/components/ApplicationAttachmentField";
import SchoolLevelField from "@/pages/agency/components/SchoolLevelField";
import WorkspaceIntakeField from "@/pages/agency/components/WorkspaceIntakeField";
import { baseFieldClass } from "@/components/feature/applicationFieldHelpers";
import { DEGREE_LEVELS, schoolLevelFor } from "@/pages/agency/lib/educationLevels";
import { PortalError } from "@/pages/agency/components/PortalUI";
import StepShell, { FooterMessage } from "@/components/shared/application-form/StepShell";
import type { NavStage, StepState } from "@/components/shared/application-form/StepDrawer";
import { SECTION_SUMMARY, groupSections, sectionKey } from "@/pages/agency/lib/applicationStages";
import SectionCard from "@/components/shared/application-form/SectionCard";
import Field, { FieldMessage, FORM_LABEL } from "@/components/shared/application-form/Field";
import InfoTip from "@/components/shared/application-form/InfoTip";
import SegmentedControl from "@/components/shared/application-form/SegmentedControl";
import Toast from "@/components/shared/application-form/Toast";
import { useToast } from "@/components/shared/application-form/useToast";
import { stepTitle } from "@/components/shared/application-form/stepTitle";
import { usiRequired } from "@/pages/agency/lib/admissionsRules";

/** "AUR40226 - Certificate IV ... (36 weeks)" -> "AUR40226". */
const courseCodeOf = (label: string) => label.split(" - ")[0].trim().toUpperCase();

const FORM_ID = "portal-application-form";
const STUDENT_CONTACT_FIELDS = new Set(["mobile", "email", "confirm_email", "email_note"]);
const AUSTRALIAN_ADDRESS: Record<string, string> = { address_type: "Australian Address", au_country: "Australia" };
// Answers the portal fixes (greyed out, not editable): an Australian address, and a USI while Business Rules
// admissions.usi_required says Required (today); when SLIT makes the USI optional the "Do you already have a USI?" answer is asked.
const fixedValues = (): Record<string, string> => (usiRequired() ? { ...AUSTRALIAN_ADDRESS, has_usi: "Yes" } : { ...AUSTRALIAN_ADDRESS });
const USI_CONSENT_TEXT = brandText("I consent to SLIT using/providing my USI for enrolment, reporting and verification purposes where required.");
const AU_ADDRESS_FIELDS = ["au_street", "au_line2", "au_suburb", "au_state", "au_zip"] as const;
const LICENCE_CATEGORY = "Driving Licence";
const ADDRESS_SOURCES = ["search", "licence", "manual"];
const VISA_CATEGORY = "Visa";
const VISA_DETAIL_FIELDS = ["visa_subclass", "visa_grant_date", "visa_stay_until", "visa_grant_number"] as const;
const VISA_UPLOAD_FIELD: AppField = { name: "visa_upload", label: "Visa grant notice or VEVO record", type: "file" };
const ENGLISH_CATEGORY = "English Test";
// Student identifier answers that start with a default when empty (shown pre-filled, green, with Edit).
const IDENTIFIER_DEFAULTS: Record<string, string> = {
  atsi: "No",
  disability: "No",
  employment: "Unemployed - Seeking Part-Time Work - 07",
  language_home: "Yes, language other than English",
};
// Later-page answers that start with a default when empty (plain, editable).
const FORM_DEFAULTS: Record<string, string | string[]> = {
  study_reason: "For personal interest or self-development - 09",
  rpl: "No",
  oshc_require: "No",
  hear_about: "Agent",
};
const PREFILL_LOCK_FIELDS = ["atsi", "employment", "language_home", "disability", "usi_consent"];
const EDUCATION_FIELDS = ["secondary_enrolled", "highest_education", "school_level", "prior_ed"] as const;

/**
 * A hidden answer the page sets itself (visa answer, address source). Its saved value is written once: given as
 * defaultValue, React puts it back on every re-render (a hidden input's value is its default value), undoing what the
 * page set and leaving required answers blank.
 */
function KeptValue({ name, value }: { name: string; value: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const saved = useRef(value);
  useLayoutEffect(() => { if (ref.current) ref.current.value = saved.current; }, []);
  return <input ref={ref} type="hidden" name={name} />;
}

/** Highest university level a qualification shows (PhD, Master's, Bachelor's); "" when it shows none. */
function degreeOf(text: string): string {
  const t = ` ${text.toLowerCase()} `;
  if (/(\bph\.?\s?d\b|doctor)/.test(t)) return "Doctorate (PhD)";
  if (/(master|\bmba\b|\bm\.\s?(e|tech|sc|com|a|phil)\b|\bm(tech|sc|com|phil)\b)/.test(t)) return "Master's degree";
  if (/(bachelor|degree|engineering|university|\bb\.\s?(e|tech|sc|com|a|ba|ca|pharm|arch)\b|\bb(tech|sc|com|ba|ca|pharm|arch)\b)/.test(t)) return "Bachelor's degree";
  return "";
}

/** Best reading of the highest school level a qualification shows; "" when it says nothing about school. */
function schoolLevelOf(text: string): string {
  const t = ` ${text.toLowerCase()} `;
  // Any university degree (bachelor's, master's, doctorate) means school was completed to Year 12.
  if (/(bachelor|degree|diploma|master|graduate|university|engineering|\bb\.?\s?(e|tech|sc|com|a|ba|ca|pharm|arch)\b|\bm\.?\s?(e|tech|sc|com|a|ba|ca|phil)\b|\bph\.?\s?d\b|doctor|year\s*12|\bxii\b|\b12th\b|higher secondary|senior secondary|\bhsc\b|intermediate|a[ -]level|class 12|grade 12)/.test(t)) return "Year 12 or equivalent - 12";
  if (/(year\s*11|\bxi\b|\b11th\b|class 11|grade 11)/.test(t)) return "Year 11 or equivalent - 11";
  if (/(year\s*10|\bx\b|\b10th\b|\bssc\b|secondary school certificate|matric|o[ -]level|class 10|grade 10)/.test(t)) return "Year 10 or equivalent - 10";
  return "";
}
const SCHOOL_RANK = ["Year 10 or equivalent - 10", "Year 11 or equivalent - 11", "Year 12 or equivalent - 12"];
const ACADEMIC_CATEGORY = "Academic";
const ACADEMIC_RECORD_FIELDS = ["academic_institution", "academic_qualification", "academic_year"] as const;
const ACADEMIC_FIELDS: readonly string[] = [...EDUCATION_FIELDS, ...ACADEMIC_RECORD_FIELDS];
const ENGLISH_DETAIL_FIELDS = ["english_type", "english_score", "english_date"] as const;
/**
 * The document each page reads, found by a field only that page has. A finished read that failed, was classified as a
 * different kind of document, or found none of the key answers means the wrong file was uploaded; the page cannot be
 * left forward (or the application submitted) until it is deleted, and not while a file is still being read.
 */
const PAGE_DOCUMENTS: ReadonlyArray<{ marker: string; category: string; noun: string; keys: readonly string[] }> = [
  { marker: "visa_subclass", category: VISA_CATEGORY, noun: "an Australian visa grant notice or VEVO record", keys: ["visa_subclass", "visa_grant_number"] },
  { marker: "english_type", category: ENGLISH_CATEGORY, noun: "an English test result (IELTS, PTE, TOEFL or Cambridge)", keys: ["english_type", "english_score"] },
  { marker: "academic_upload", category: ACADEMIC_CATEGORY, noun: "an academic transcript, certificate or degree", keys: [] },
];
const ENGLISH_UPLOAD_FIELD: AppField = { name: "english_results", label: "English test result", type: "file" };
const LICENCE_FIELD: AppField = { name: "licence_copy", label: "Driving licence", type: "file" };

/** What the toast calls a document of each category ("We filled 9 fields from your passport"). */
const DOCUMENT_NOUN: Record<string, string> = { Passport: "passport", Visa: "visa document", "English Test": "English test result", "Driving Licence": "driving licence", Academic: "academic documents" };
/**
 * Shows the fields a document (or an address pick) just filled one after another (40ms apart). Presentation only: the values
 * are already in the form; this adds a short animation to their wrappers. Nothing moves with reduced motion (CSS).
 */
function revealFields(form: HTMLFormElement | null, names: readonly string[]) {
  if (!form) return;
  let order = 0;
  for (const name of names) {
    const wrapper = form.querySelector<HTMLElement>(`[data-field="${CSS.escape(name)}"]`);
    if (!wrapper || wrapper.hidden) continue;
    wrapper.classList.remove("field-filled");
    void wrapper.offsetWidth; // restart the animation
    wrapper.style.animationDelay = `${order * 40}ms`;
    wrapper.classList.add("field-filled");
    order += 1;
  }
}
/** A control that can take the cursor (not hidden, not a stored copy, not disabled, on screen). */
const FOCUSABLE = 'input:not([type=hidden]):not([type=file]):not([tabindex="-1"]), select, textarea';
function focusableIn(root: Element | null | undefined): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLInputElement>(FOCUSABLE)).filter((control) => !control.disabled && !control.readOnly && control.closest("[hidden]") === null && control.closest("[inert]") === null
    && (control.type !== "radio" || control.checked || !root.querySelector(`input[type=radio][name="${CSS.escape(control.name)}"]:checked`)));
}
/** "2001-04-12" as "12-04-2001" for a summary line; other values as they are shown elsewhere. */
function summaryValue(name: string, value: string): string {
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return date ? `${date[3]}-${date[2]}-${date[1]}` : formatStoredValue(name, value);
}
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
// A step description up to this length is shown as its one subtitle line; a longer one goes into the title's (i).
const SUBTITLE_MAX = 90;
/** "PLEASE NOTIFY SKYLINE OF ANY CHANGES." as a sentence ("Please notify Skyline of any changes."); other text unchanged. */
function sentenceCase(text: string): string {
  if (text !== text.toUpperCase()) return text;
  const lower = text.toLowerCase().replace(/\b(slit|usi|oshc|rpl|skyline institute of technology)\b/g, (word) => (word.startsWith("skyline") ? brandText("Skyline Institute of Technology") : word.toUpperCase()));
  return lower.replace(/(^|[.!?]\s+)([a-z])/g, (_, start: string, letter: string) => start + letter.toUpperCase());
}
const DEBOUNCE_MS = 1200;

interface WorkspaceProps {
  application: ApplicationDetail;
  agentName: string;
  agentEmail: string;
  agentPhone: string;
  agencyName: string;
  readOnly: boolean;
  /** Administrators: opening a document is written to the audit log. */
  auditAccess?: boolean;
  onSaved?: () => void;
  /** Called once the application is submitted (e.g. to go back to the list). */
  onSubmitted?: (reference: string, studentName: string) => void;
  /** APPLICATION-STUDENT-SIGNS: sent to the student to review and sign (agent), or signed and waiting for the parent / guardian. */
  onSentToStudent?: () => void;
  /** Staff: the status, what is needed next and Take action, at the bottom of Review. */
  reviewBar?: ReactNode | ((reviewIssues: number) => ReactNode);
  /** ONE-PAGE (owner 2026-11-26): every step on one page (open where something is missing, else a one-line summary), the check and
   *  signature at the bottom; no stages to walk through. A read-only application keeps the one-page review. */
  onePage?: boolean;
  /** The student has it already: the agent / staff edit, but there is nothing to send (Resend is on the handoff panel). */
  sentToStudent?: boolean;
  /** The agent sent it: the questions the agent answers are view-only for the student. */
  agentAnswersFixed?: boolean;
  /** Opens the step holding this field once the form is ready (a returning student's new application starts on the course). */
  initialEdit?: string;
  /** PREVIOUS-DATA-REVIEW (owner 2026-11-27): the cards are shown in the "We have your details" popup: no sign step there; the
   *  grid's button finishes the check (onReviewDone) and the page then opens on the signature. */
  onReviewDone?: () => void;
  /** Open on the declarations and signature once the form is ready (after the popup check). */
  startOnSign?: boolean;
}

type SaveState = "idle" | "saving" | "saved" | "error";


/** The applicant's full name from the form (first, middle, last), the declarant of a one-page application. */
function applicantName(value: (field: string) => string): string {
  return [value("first_name"), value("middle_name"), value("last_name")].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

// BIRTH-COUNTRY-ASK (owner, 2026-12-08: "missing thing we need to ask properly so the user knows what to put"): the passport scan does not
// give the country of birth, so an empty box says what to enter; the "Born in {citizenship}?" button fills it only when clicked (never
// copied by itself, owner 2026-11-25).
// rule-policy: technical birth-country-ask 2026-12-08 owner (BIRTH-COUNTRY-ASK): wording and a one-click choice only; no configurable value.
const BIRTH_COUNTRY_HELP = { text: "Most passports do not show the country of birth, so please choose it: the country the student was born in, which can differ from their citizenship.", suggestFrom: ["citizenship", "nationality"], townField: "place_of_birth" };

export default function ApplicationWorkspace({
  application,
  agentName,
  agentEmail,
  agentPhone,
  agencyName,
  readOnly,
  agentAnswersFixed = false,
  auditAccess = false,
  onSaved,
  onSubmitted,
  onSentToStudent,
  reviewBar,
  onePage = false,
  sentToStudent = false,
  initialEdit,
  onReviewDone,
  startOnSign = false,
}: WorkspaceProps) {
  const workflow = useApplicationStatuses();
  // The same cards for staff, agents and students; read-only (submitted, or the other side has it) = the cards without Edit.
  const one = onePage;
  // The courses on offer, by their CMS id: rto_admin course_list for staff (every status), portal_course_options for agents and students
  // (Published, or with an open intake). null while loading. No static catalogue.
  const [courseChoices, setCourseChoices] = useState<{ label: string; row: ApplicationCourseRow }[] | null>(null);
  const [closedCourses, setClosedCourses] = useState<string[]>([]);
  const courseLoadRef = useRef(0);
  const coursesLiveRef = useRef(true);
  // COURSE-LIST-REFRESH (owner 2026-12-08): loaded when the page opens and again each time the course search opens, so a course paused,
  // published or given an intake since then shows as it is now. A failed refresh keeps the list already shown.
  const loadCourses = useCallback(async (first: boolean) => {
    const seq = ++courseLoadRef.current;
    if (!first) forgetAllIntakes();
    try {
      // Staff, agents and students all see the same list: only courses with an active intake on offer.
      const all = await listInstitutionCourses();
      // COURSE-ENROLMENT-PAUSE: a fully paused course is listed as not taking enrolments and cannot be picked.
      const choices = pickableCourses(all).map(row => ({ label: `${row.code} - ${row.title}`, row }));
      if (coursesLiveRef.current && seq === courseLoadRef.current) { setCourseChoices(choices); setClosedCourses(all.filter(row => row.available === false).map(row => `${row.code} - ${row.title}`)); }
    } catch (e) {
      if (first && coursesLiveRef.current && seq === courseLoadRef.current) { setCourseChoices([]); setSaveError(e instanceof Error ? e.message : "The courses could not be loaded."); }
    }
  }, []);
  useEffect(() => {
    coursesLiveRef.current = true;
    void loadCourses(true);
    return () => { coursesLiveRef.current = false; };
  }, [loadCourses]);
  // A course saved on the draft that is not on offer any more still shows as selected (read-only, with a hint), so the draft stays readable.
  const legacyCourses = useMemo(() => {
    const saved = ((application.data as { values?: DraftValues } | null)?.values?.[COURSE_FIELD] as string[] | undefined) ?? [];
    return courseChoices ? saved.filter(label => !courseChoices.some(c => c.label === label || c.row.code.toUpperCase() === courseCodeOf(label))) : [];
  }, [application.data, courseChoices]);
  // The courses the application opened with come first, in their saved order: the first ticked course is the one the intake belongs to,
  // so a package (MC-7) listed by name gave its first intake to the wrong course.
  const [openedWith] = useState(() => { const saved = (application.data as { values?: DraftValues } | null)?.values?.[COURSE_FIELD]; return Array.isArray(saved) ? saved.map(String) : []; });
  const courseLabels = useMemo(() => {
    if (!courseChoices) return [];
    const all = [...courseChoices.map(c => c.label), ...legacyCourses];
    const place = (label: string) => { const exact = openedWith.indexOf(label); const at = exact >= 0 ? exact : openedWith.findIndex(saved => courseCodeOf(saved) === courseCodeOf(label)); return at < 0 ? openedWith.length : at; };
    return all.map((label, index) => ({ label, index, at: place(label) })).sort((a, b) => a.at - b.at || a.index - b.index).map(item => item.label);
  }, [courseChoices, legacyCourses, openedWith]);
  // DYNAMIC-DOCUMENTS: the questions of the form version this application was started with (SLIT's own are on the panel above).
  const docForm = useMemo(() => { const f = pinnedForm(application.data); return f ? { ...f, added: f.added.filter((x) => x.by !== "staff") } : null; }, [application.data]);
  const sections = useMemo(() => applyForm(portalSections, docForm).map(section => ({ ...section, fields: section.fields.map(field => field.name === COURSE_FIELD ? { ...field, options: courseLabels }
    // rule-policy: technical application-phone-required APPLICATION-PHONE-REQUIRED (owner 2026-12-10): the student's number is required and may be a mobile or another phone (the stored form keeps "Mobile"); no configurable value.
    : field.name === "mobile" ? { ...field, label: "Mobile (or phone)", required: true } : field) })), [courseLabels, docForm]);
  const resolveCourse = useCallback((label: string): ApplicationCourseRow => {
    // The staff form saves "CODE - Name (duration)", this page lists "CODE - Name": match on the course code when the text differs.
    const code = courseCodeOf(label);
    const course = courseChoices?.find(item => item.label === label)?.row
      ?? courseChoices?.find(item => item.row.code.toUpperCase() === code)?.row
      // An old draft's course keeps the row (and id) the application already holds.
      ?? application.courses?.find(item => `${item.code} - ${item.title}` === label || item.code.toUpperCase() === code);
    if (!course) throw new Error("This course is no longer offered. Choose a current course.");
    return course;
  }, [courseChoices, application.courses]);
  const reviewIndex = sections.length;

  const storedValues = useMemo<DraftValues>(() => {
    const data = (application.data ?? {}) as { values?: DraftValues };
    return data.values ?? {};
  }, [application.data]);

  // Only agency/agent fields are pre-filled — student details always start blank.
  const seed = useMemo<Record<string, string>>(
    () => ({
      via_agent: "Yes",
      agent_agency: agencyName,
      agent_contact_name: agentName,
      agent_email: agentEmail,
      agent_phone: agentPhone,
    }),
    [agencyName, agentName, agentEmail, agentPhone],
  );

  // Fields the document wizard filled in; the badge goes away once the agent edits one.
  const recordedDocumentFields = useMemo(() => {
    const provenance = ((application.data ?? {}) as { fieldProvenance?: Record<string, { kind?: string; documentId?: string }> }).fieldProvenance ?? {};
    return new Map(Object.entries(provenance).filter(([name, entry]) => entry?.kind === "ai_unverified" && String(storedValues[name] ?? "").trim() !== "").map(([name, entry]) => [name, entry.documentId ?? ""]));
  }, [application.data, storedValues]);
  const [editedFields, setEditedFields] = useState<Set<string>>(() => new Set());
  // Values read from a document start greyed out and read-only, so they are clearly told apart from what still needs
  // filling in; Edit opens one for changes. Empty fields are never locked.
  const [unlockedFields, setUnlockedFields] = useState<Set<string>>(() => new Set());
  const unlockedFieldsRef = useRef(unlockedFields);
  useEffect(() => { unlockedFieldsRef.current = unlockedFields; }, [unlockedFields]);
  // Education answers worked out from the academic documents: shown as "From document", green, with Edit.
  const [derivedFields, setDerivedFields] = useState<Set<string>>(() => new Set());
  // Applications started with the contact step already hold the student's unique email and mobile.
  const [contactFixed] = useState(() => Boolean(String(storedValues.email ?? "").trim() && String(storedValues.mobile ?? "").trim()));
  // Current dates behind the expiry warnings, kept live as the form is edited.
  const [expiryDates, setExpiryDates] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.values(EXPIRY_FIELDS).map((name) => [name, String(storedValues[name] ?? "")])),
  );
  const expiryFieldType = useMemo(() => new Map(Object.entries(EXPIRY_FIELDS).map(([type, name]) => [name, type as ExpiryDocument])), []);

  // A saved value always wins; a seed only fills a field that is empty.
  const mergedInitial = useMemo<DraftValues>(() => {
    const out: DraftValues = { ...storedValues };
    for (const [name, value] of Object.entries(seed)) if (!String(out[name] ?? "").trim()) out[name] = value;
    // The student's address is always an Australian one (fixed and greyed out on the form).
    Object.assign(out, fixedValues());
    if (!Array.isArray(out.usi_consent) || !out.usi_consent.length) out.usi_consent = [USI_CONSENT_TEXT];
    for (const [name, value] of Object.entries(IDENTIFIER_DEFAULTS)) if (!String(out[name] ?? "").trim()) out[name] = value;
    for (const [name, value] of Object.entries(FORM_DEFAULTS)) if (!String(out[name] ?? "").trim()) out[name] = value;
    out.checklist = sections.flatMap((section) => section.fields).find((field) => field.name === "checklist")?.options ?? [];
    return out;
  }, [seed, storedValues, sections]);
  // Student identifier answers already filled (or defaulted) when the form opens: green, with Edit.
  const [prefilledFields] = useState<Set<string>>(() => new Set(PREFILL_LOCK_FIELDS.filter((name) => String(mergedInitial[name] ?? "").trim())));

  // PRIOR-EDUCATION-LIST (owner, 2026-12-07: "Add the prior qualification(s)" could not be done on the application form): "Yes" to prior
  // education opens the list of prior qualifications (level, recognition, name), kept in the form as prior_education like the wizard does.
  // rule-policy: technical prior-education-list 2026-12-07 owner (PRIOR-EDUCATION-LIST): the prior qualifications list on the application form, as in the wizard; the database checks the codes; no configurable value.
  const { codes: avetCodes } = useAvetmissCodes();
  const [priorEdu, setPriorEdu] = useState(() => { const raw = mergedInitial.prior_education; return typeof raw === "string" ? raw : raw ? JSON.stringify(raw) : ""; });
  const [values, setValues] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    Object.entries(mergedInitial).forEach(([key, val]) => {
      if (typeof val === "string") out[key] = val;
    });
    return out;
  });

  // The steps grouped into stages (config: applicationStages.ts); one page per stage, plus the review page after the last one.
  const stages = useMemo(() => groupSections(sections), [sections]);
  const reviewStage = stages.length;
  const keys = useMemo(() => sections.map((section, index) => sectionKey(section, index)), [sections]);
  const stageOf = useCallback((index: number) => Math.max(0, stages.findIndex((stage) => stage.sections.includes(index))), [stages]);
  const location = useLocation();
  // STAY-ON-SCREEN: the address read at call time, the drawer's own when the application is in a record drawer
  const liveLocation = useLiveLocation();
  const navigate = useNavigate();
  /** The stage the URL names (?stage=2, ?stage=review), or null. */
  const stageInUrl = (search: string): number | null => {
    const value = new URLSearchParams(search).get("stage");
    if (value === "review") return reviewStage;
    const number = Number(value);
    return Number.isInteger(number) && number >= 1 && number <= stages.length ? number - 1 : null;
  };
  // Straight after the document wizard the form opens on its Student declaration step; otherwise where the URL says.
  const declarationIndex = sections.findIndex((section) => section.fields.some((field) => field.name === "declaration"));
  const [openedOnDeclaration] = useState(() => {
    try { return !readOnly && declarationIndex >= 0 && Boolean(window.sessionStorage.getItem(openDeclarationKey(application.id))); } catch { return false; }
  });
  const [stage, setStage] = useState(() => {
    if (openedOnDeclaration) return stageOf(declarationIndex);
    // The review page opened from the URL shows the saved answers until the form is read again.
    // Owner 2026-11-25 (clean view): a submitted (read-only) application opens on the one-page review of every section.
    return stageInUrl(location.search) ?? (readOnly ? reviewStage : 0);
  });
  // Steps opened on the page (the rest are one-line summaries), the stages left with Next, the soft notice, and where to put the
  // cursor once a stage has opened.
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set(stages[stage]?.sections ?? []));
  const [touchedStages, setTouchedStages] = useState<Set<number>>(() => new Set());
  const [notice, setNotice] = useState<{ stage: number; count: number } | null>(null);
  const pendingFocusRef = useRef<{ section: number; field?: string } | null>(openedOnDeclaration ? { section: declarationIndex } : null);
  const [hydrated, setHydrated] = useState(false);
  // A document read or an address pick just filled a step: once the page has caught up, close it if complete and move on.
  const [advanceFrom, setAdvanceFrom] = useState<{ name: string; at: number } | null>(null);
  useEffect(() => {
    try { window.sessionStorage.removeItem(openDeclarationKey(application.id)); } catch { /* session storage unavailable */ }
  }, [application.id]);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState("");
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ overall: number; sections: Array<{ done: number; total: number }> }>({
    overall: 0,
    sections: sections.map(() => ({ done: 0, total: 0 })),
  });
  const [showErrors, setShowErrors] = useState(false);
  const [reviewValues, setReviewValues] = useState<DraftValues | null>(null);
  // ONE-PAGE: the cards of every step (grid), one step being edited, or the declarations and signature (sign).
  const [onePageView, setOnePageView] = useState<{ kind: "grid" } | { kind: "edit"; index: number } | { kind: "sign" }>({ kind: "grid" });
  // The sign page also opens every step that still had something missing when it was opened (e.g. Course and Intake on a second
  // application), with its own fields, so the student fixes it there and signs (owner 2026-11-27). Latched on entering the page so
  // a step does not disappear while it is being filled.
  const issuesRef = useRef<Array<Array<unknown>>>([]);
  const [signFix, setSignFix] = useState<Set<number>>(() => new Set());
  useEffect(() => {
    if (onePageView.kind !== "sign") return;
    // Only a step that still misses something (owner 2026-11-27: a course and start date already chosen are not asked again).
    setSignFix(new Set(issuesRef.current.flatMap((list, index) => (list.length && !isDeclarationSection(index) ? [index] : []))));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- computed once each time the sign page opens
  }, [onePageView.kind]);
  /** Back to the cards (or on to the signature), with the answers as they are on the form now. */
  const showOnePage = (kind: "grid" | "sign") => {
    if (formRef.current) setReviewValues(collectFormValues(formRef.current));
    void flushSave().catch(() => undefined);
    setOnePageView({ kind });
    window.requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const [consent, setConsent] = useState<ConsentState>({ declarations: {}, complete: false, password: { needed: false, password: "", valid: true } });
  // APPLICATION-STUDENT-SIGNS: only the student signs; an agent or staff member sends it to the student instead.
  const studentSigns = usePortalAuth().role === "student";
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submittedRef, setSubmittedRef] = useState<string | null>(null);
  const submittedDoneRef = useRef<(() => void) | null>(null);
  const [documentMessage, setDocumentMessage] = useState("");
  const [attachments, setAttachments] = useState<DocumentRow[]>([]);
  const [attachmentsLoaded, setAttachmentsLoaded] = useState(false);
  // A field only counts as "from document" while that document is still attached; once it is deleted the value
  // stays but becomes an ordinary, editable field.
  const documentFields = useMemo(() => {
    if (!attachmentsLoaded) return recordedDocumentFields;
    const attached = new Set(attachments.map((document) => document.id));
    return new Map([...recordedDocumentFields].filter(([, documentId]) => !documentId || attached.has(documentId)));
  }, [recordedDocumentFields, attachments, attachmentsLoaded]);
  const [documentBusy, setDocumentBusy] = useState("");
  const [qualifications, setQualifications] = useState(() => readQualifications(application.data));

  const formRef = useRef<HTMLFormElement>(null);
  // Presentation: which way the step card slides in, the "We filled N fields" toast, and what the last server sync filled in.
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const toast = useToast();
  const showToast = toast.show;
  const serverFillsRef = useRef<string[]>([]);
  const readingStatesRef = useRef(new Map<string, string>());
  const timerRef = useRef<number | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingRef = useRef(false);
  const dirtyRef = useRef(false);
  const hydratingRef = useRef(true);
  const progressRef = useRef(progress);
  const initialCoursesRef = useRef(storedValues[COURSE_FIELD] ?? []);

  // Once, when the course list arrives: a later save refreshes the application (courseLabels changes) and must not put the course
  // the page opened with back over the one just chosen (owner 2026-11-27: the chosen course and start date vanished).
  const coursesRestoredRef = useRef(false);
  useEffect(() => {
    if (!courseLabels.length || !formRef.current || coursesRestoredRef.current) return;
    coursesRestoredRef.current = true;
    // A saved label in another format ("CODE - Name (36 weeks)") shows as the course's current label.
    const saved = initialCoursesRef.current;
    const current = (Array.isArray(saved) ? saved : [saved].filter(Boolean)).map(label => courseChoices?.find(c => c.label === label || c.row.code.toUpperCase() === courseCodeOf(label))?.label ?? label);
    applyFormValues(formRef.current, { [COURSE_FIELD]: current });
  }, [courseLabels, courseChoices]);

  useEffect(() => {
    progressRef.current = progress;
  }, [progress]);

  /**
   * Reading or removing a document changes the application on the server, which raises its draft version; saving with
   * the old version is then refused. This takes the current version and copies in any value the server filled that is
   * still empty here, so the next save neither fails nor blanks it.
   */
  const syncWithServer = useCallback(async () => {
    const detail = await getApplication(application.id, true);
    const form = formRef.current;
    if (!detail || !form) return detail;
    const serverValues = ((detail.data ?? {}) as { values?: DraftValues }).values ?? {};
    const fills: DraftValues = {};
    for (const [name, value] of Object.entries(serverValues)) {
      if (typeof value !== "string" || !value.trim()) continue;
      const controls = Array.from(form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`[name="${CSS.escape(name)}"]`));
      if (!controls.length) continue;
      const filled = controls.some((control) => (control instanceof HTMLInputElement && (control.type === "radio" || control.type === "checkbox") ? control.checked : control.value.trim() !== ""));
      if (!filled) fills[name] = value;
    }
    if (Object.keys(fills).length) applyFormValues(form, fills);
    serverFillsRef.current = Object.keys(fills);
    return detail;
  }, [application.id]);

  const refreshAttachments = useCallback(async () => {
    const [rows, detail] = await Promise.all([listApplicationDocuments(application.id), syncWithServer()]);
    setAttachments(rows.filter((document) => document.isCurrent));
    // A document whose reading just finished, and the empty fields the server filled from it: show them and say so.
    const finished = rows.filter((document) => {
      const before = readingStatesRef.current.get(document.id);
      return (before === "queued" || before === "processing") && !["queued", "processing"].includes(extractionStatus(document.metadata));
    });
    readingStatesRef.current = new Map(rows.map((document) => [document.id, extractionStatus(document.metadata)]));
    const filledNow = serverFillsRef.current;
    serverFillsRef.current = [];
    if (finished.length && filledNow.length) {
      window.requestAnimationFrame(() => revealFields(formRef.current, filledNow));
      showToast(`We filled ${plural(filledNow.length, "field")} from your ${DOCUMENT_NOUN[finished[0].category] ?? "document"}. Please review.`);
      setAdvanceFrom({ name: filledNow[0], at: Date.now() });
    }
    setAttachmentsLoaded(true);
    if (detail) setQualifications(readQualifications(detail.data));
  }, [application.id, syncWithServer, showToast]);

  useEffect(() => {
    void refreshAttachments().catch((error) => setDocumentMessage(error instanceof Error ? error.message : "We could not load saved documents."));
  }, [refreshAttachments]);

  useEffect(() => {
    if (!attachments.some((document) => ["queued", "processing"].includes(extractionStatus(document.metadata)))) return undefined;
    const interval = window.setInterval(() => { void refreshAttachments().catch(() => undefined); }, 5000);
    return () => window.clearInterval(interval);
  }, [attachments, refreshAttachments]);

  /* --------------------------------------------------------- progress */

  /** Filled, in a valid format, and (for the address) actually found by search or licence. */
  const answered = (form: HTMLFormElement, field: AppField): boolean => {
    if (!addressShownRef.current && (AU_ADDRESS_FIELDS as readonly string[]).includes(field.name)) return false;
    if (!isFieldFilled(form, field)) return false;
    const control = form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`[name="${field.name}"]`);
    return !control || control.checkValidity();
  };

  const computeProgress = useCallback(() => {
    const form = formRef.current;
    if (!form) return;
    let doneAll = 0;
    let totalAll = 0;
    const per = sections.map((section) => {
      if (!isConditionMet(section.showIf, values)) return { done: 0, total: 0 };
      let done = 0;
      let total = 0;
      for (const field of section.fields) {
        if (!field.required) continue;
        if (field.type === "static" || field.type === "table" || field.type === "terms") continue;
        if (!isConditionMet(field.showIf, values)) continue;
        total += 1;
        const category = field.type === "file" ? documentCategoryForField(field.name) : null;
        if (category ? attachments.some((document) => document.category === category) : answered(form, field)) done += 1;
      }
      doneAll += done;
      totalAll += total;
      return { done, total };
    });
    setProgress({
      overall: totalAll > 0 ? Math.round((doneAll / totalAll) * 100) : 0,
      sections: per,
    });
  }, [sections, values, attachments]);

  useEffect(() => {
    computeProgress();
  }, [computeProgress]);

  /* ------------------------------------------------------------- save */

  const collectSnapshot = useCallback(() => {
    const form = formRef.current;
    if (!form) return null;
    const collected = collectFormValues(form);
    for (const element of Array.from(form.elements)) {
      if (!(element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement) || !element.name || element instanceof HTMLInputElement && ["file","button","submit"].includes(element.type)) continue;
      const key = element.name.replace(/\[\]$/, "");
      if (!(key in collected)) collected[key] = element instanceof HTMLInputElement && element.type === "checkbox" ? [] : "";
    }
    // The submission still requires "Is the emergency contact in Australia?", which the page no longer asks:
    // it is answered from the contact's phone number (an Australian +61 number means Yes).
    const ecPhone = String(collected.ec_phone ?? "").replace(/\s/g, "");
    if (ecPhone) collected.ec_in_au = ecPhone.startsWith("+61") || /^0[1-9]\d{8}$/.test(ecPhone) ? "Yes" : "No";
    collected.year_completed = avetmissYear(collected.year_completed, collected.academic_year);
    const coursesRaw = (collected[COURSE_FIELD] as string[] | undefined) ?? [];
    return { values: collected, courses: coursesRaw };
  }, []);

  const runSave = useCallback(async () => {
    const snapshot = collectSnapshot();
    if (!snapshot) return;
    dirtyRef.current = false;
    setSaveState("saving");
    setSaveError("");
    try {
      const save = () => saveApplicationDraft(application.id, {
        data: {
          // INT-01: the intake goes with the course row (the server checks it belongs to the course and writes its label).
          // The consultant's details are view-only for a student on an application sent to them, so they are never sent (as in the
          // wizard): with no consultant on it, the name filled in here was taken for a change and nothing the student typed was saved.
          values: Object.fromEntries(Object.entries(snapshot.values).filter(([key]) => key !== "intake_id" && !(studentSigns && agentAnswersFixed && LOCKED_AGENT_FIELDS.has(key)))),
          // Only once the saved course is back on the form (the course list has loaded): before that the course is left as it is.
          // MC-7: a later course of a package keeps its own intake and start (the page edits the first course's intake only).
          ...(coursesRestoredRef.current ? { courses: snapshot.courses.map(resolveCourse).map((course, index) => {
            if (index === 0) return String(snapshot.values.intake_id ?? "") ? { ...course, intakeId: String(snapshot.values.intake_id) } : course;
            const saved = application.courses?.find((row) => row.courseId === course.courseId);
            return { ...course, intakeId: course.intakeId || saved?.intakeId, joinDate: course.joinDate || saved?.joinDate };
          }) } : {}),
          progress: progressRef.current,
          savedAt: new Date().toISOString(),
          preparedBy: agentName,
        },
        studentName: [String(snapshot.values.first_name ?? ""), String(snapshot.values.last_name ?? "")]
          .filter(Boolean)
          .join(" ")
          .trim(),
        studentEmail: String(snapshot.values.email ?? ""),
        intake: String(snapshot.values.preferred_intake ?? ""),
        completion: progressRef.current.overall,
      });
      try {
        await save();
      } catch (error) {
        // The server copy moved on (usually a document was read); catch up once and save again.
        if (!(error instanceof Error) || !/another session changed this application/i.test(error.message)) throw error;
        await syncWithServer();
        await save();
      }

      setSaveState("saved");
      setLastSavedAt(new Date().toISOString());
      onSaved?.();
    } catch (error) {
      dirtyRef.current = true;
      setSaveState("error");
      setSaveError(error instanceof Error ? error.message : "We could not save your draft.");
      throw error;
    }
  }, [application.id, application.courses, collectSnapshot, agentName, onSaved, resolveCourse, syncWithServer, studentSigns, agentAnswersFixed]);

  /** Serialises saves so an older save can never overwrite a newer change. */
  const enqueueSave = useCallback(() => {
    pendingRef.current = true;
    queueRef.current = queueRef.current.catch(() => undefined).then(async () => {
      if (!pendingRef.current) return;
      pendingRef.current = false;
      await runSave();
    });
    return queueRef.current;
  }, [runSave]);

  const scheduleSave = useCallback((userInput = false) => {
    // Restoration dispatches synthetic changes. Suppress those, but preserve a
    // real user's edit made during the short conditional-field hydration window.
    if (readOnly || (hydratingRef.current && !userInput)) return;
    dirtyRef.current = true;
    setSaveState("saving");
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      void enqueueSave().catch(() => undefined);
    }, DEBOUNCE_MS);
  }, [readOnly, enqueueSave]);

  // PRIOR-EDUCATION-LIST: a change to the list is saved like any other answer
  const priorEduSaved = useRef(priorEdu);
  useEffect(() => {
    if (priorEduSaved.current === priorEdu) return;
    priorEduSaved.current = priorEdu;
    scheduleSave(true);
  }, [priorEdu, scheduleSave]);

  const flushSave = useCallback(async () => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (dirtyRef.current) await enqueueSave();
    await queueRef.current;
    await flushApplicationEdits(application.id);
  }, [enqueueSave, application.id]);

  /** A form control's current text (uncontrolled form). */
  const fieldValue = (name: string) => String((formRef.current?.elements.namedItem(name) as HTMLInputElement | null)?.value ?? "");
  /** Puts a USI found or created by the USI Registry into the USI field as if typed (the draft saves it; has_usi becomes Yes). */
  const fillUsi = useCallback((found: string) => {
    const form = formRef.current;
    const yes = form?.querySelector<HTMLInputElement>('input[name="has_usi"][value="Yes"]');
    if (yes && !yes.checked) yes.click();
    const input = form?.elements.namedItem("usi_number") as HTMLInputElement | null;
    if (input) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, found);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    setValues((prev) => ({ ...prev, usi_number: found, has_usi: "Yes" }));
  }, []);
  // USI-NAME-RETRY (owner 2026-12-08): the name the USI check updated (already saved by the server) shows in the form at once; an
  // editable form gets it as if typed, a locked one only in its values.
  const fillName = useCallback((name: { first_name: string; middle_name: string; last_name: string }) => {
    const form = formRef.current;
    if (!readOnly) {
      for (const [key, value] of Object.entries(name)) {
        const input = form?.elements.namedItem(key);
        if (input instanceof HTMLInputElement) {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
    }
    setValues((prev) => ({ ...prev, ...name }));
    setReviewValues((prev) => (prev ? { ...prev, ...name } : prev));
    if (readOnly) onSaved?.();   // a locked form shows the saved application: load it again
  }, [readOnly, onSaved]);

  useEffect(() => {
    const flush = (event: Event) => (event as CustomEvent<{ waits: Promise<unknown>[] }>).detail.waits.push(flushSave());
    window.addEventListener("portal-before-scope-switch", flush);
    return () => window.removeEventListener("portal-before-scope-switch", flush);
  }, [flushSave]);

  /* --------------------------------------------------------- hydrate */

  useEffect(() => {
    hydratingRef.current = true;
    const form = formRef.current;
    if (!form) return undefined;
    // Restore the last successfully saved values (including radios + checkboxes).
    applyFormValues(form, mergedInitial);
    const handle = window.setTimeout(() => {
      hydratingRef.current = false;
      computeProgress();
      setHydrated(true);
    }, 160);
    return () => window.clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [application.id]);

  // Flush any pending save when leaving the workspace.
  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      if (dirtyRef.current) void enqueueSave().catch(() => undefined);
    },
    [enqueueSave],
  );

  /* --------------------------------------------------------- events */

  /** ONE-PAGE: the student signs once, by drawing; the typed "digital signature" is the declarant's name, kept in step out of sight. */
  // STUDENT-SIGN-ONLY (owner, 2026-11-26): the student is not asked to type their name either: the declarant is the applicant's
  // own name from the form and the date is today, both kept in step out of sight; the drawn signature is the only thing to do.
  const syncTypedSignature = () => {
    if (!one || !formRef.current) return;
    const form = formRef.current;
    const value = (field: string) => (form.querySelector<HTMLInputElement>(`[name="${field}"]`)?.value ?? "").trim();
    const name = form.querySelector<HTMLInputElement>('[name="declaration_name"]');
    const typed = form.querySelector<HTMLInputElement>('[name="digital_signature"]');
    const date = form.querySelector<HTMLInputElement>('[name="declaration_date"]');
    const applicant = applicantName(value);
    if (name && name.type === "hidden" && applicant && name.value !== applicant) name.value = applicant;
    if (date && date.type === "hidden" && !date.value) date.value = institutionToday();
    if (name && typed && typed.value !== name.value) typed.value = name.value;
  };

  const handleChange = (event: FormEvent<HTMLFormElement>) => {
    const target = event.target as HTMLInputElement | HTMLSelectElement;
    syncTypedSignature();
    // Persisted portal attachments are managed by ApplicationAttachmentField;
    // never let the native file event create a second upload request.
    if (target?.type === "file") return;
    if (target?.name && expiryFieldType.has(target.name)) setExpiryDates((prev) => ({ ...prev, [target.name]: target.value }));
    if (target?.name && event.nativeEvent.isTrusted && documentFields.has(target.name)) {
      setEditedFields((prev) => (prev.has(target.name) ? prev : new Set(prev).add(target.name)));
    }
    // Fields are edited in place (there is no Edit button any more): a hand edit of a value filled from a document, worked out
    // from one, or pre-filled unlocks it exactly as Edit did, so nothing read later replaces it.
    const editedName = target?.name?.replace(/\[\]$/, "") ?? "";
    if (editedName && event.nativeEvent.isTrusted && !(editedName in fixedValues())
      && (documentFields.has(editedName) || derivedFields.has(editedName) || prefilledFields.has(editedName))) {
      setUnlockedFields((prev) => (prev.has(editedName) ? prev : new Set(prev).add(editedName)));
    }
    if (target?.name && (target.type === "radio" || target.type === "select-one" || target.name === "usi_number")) {
      setValues((prev) => ({ ...prev, [target.name]: target.value }));
    }
    window.requestAnimationFrame(() => computeProgress());
    scheduleSave(event.nativeEvent.isTrusted);
  };

  const uploadAttachment = useCallback(async (field: AppField, files: FileList | null) => {
    const category = documentCategoryForField(field.name);
    if (!category || !files?.length) return;
    setDocumentBusy("upload");
    setDocumentMessage("Uploading document securely…");
    try {
      for (const file of Array.from(files)) {
        await uploadApplicationDocument({ applicationId: application.id, category, file, metadata: { kind: category === "English Test" ? "english" : category.toLowerCase() } });
      }
      await refreshAttachments();
      onSaved?.();
      setDocumentMessage(`Starting AI extraction for ${files.length} document${files.length === 1 ? "" : "s"}… You can continue editing while it reads the document.`);
    } finally { setDocumentBusy(""); }
  }, [application.id, onSaved, refreshAttachments]);

  const previewAttachment = useCallback(async (document: DocumentRow) => {
    setDocumentBusy(document.id);
    const tab = window.open("", "_blank"); // opened first, while the click still counts as a user action
    try {
      if (auditAccess) await logAdminAccess(application.id, "document_viewed", { documentId: document.id, filename: document.filename, category: document.category });
      const url = await getDocumentSignedUrl(document.storagePath);
      if (tab) { tab.opener = null; tab.location.href = url; } else window.location.assign(url);
    } catch (error) {
      tab?.close();
      throw error;
    } finally { setDocumentBusy(""); }
  }, [auditAccess, application.id]);

  const extractAttachment = useCallback(async (document: DocumentRow) => {
    setDocumentBusy(document.id);
    setDocumentMessage("");
    try {
      const status = extractionStatus(document.metadata);
      await queueDocumentExtraction(document.id, status !== "Not requested");
      await refreshAttachments();
      onSaved?.();
      setDocumentMessage(`Extraction ${status === "Not requested" ? "queued" : "requeued"}. Review suggested values before confirming them.`);
    } finally { setDocumentBusy(""); }
  }, [onSaved, refreshAttachments]);

  /* ------------------------------------------------ Australian address */

  const [licenceNote, setLicenceNote] = useState("");
  const [addressMode, setAddressMode] = useState<"search" | "licence" | "manual">(() => (String(storedValues.address_source ?? "") === "manual" ? "manual" : "search"));
  // The address fields stay hidden until a search pick or a licence fills them (or an address is already saved).
  // An address only counts once it came from a search pick or a licence (or the manual fallback); the saved
  // address_source records which, so an address typed in before this step existed has to be found again.
  // A licence read in the document wizard counts too: its address fields carry document provenance and are shown
  // filled (green, with Edit) straight away.
  const addressFromWizardLicence = AU_ADDRESS_FIELDS.some((name) => documentFields.has(name));
  const [addressShown, setAddressShown] = useState(() => ADDRESS_SOURCES.includes(String(storedValues.address_source ?? "")) || addressFromWizardLicence || String(storedValues.au_street ?? "").trim() !== "");
  const addressShownRef = useRef(addressShown);
  useEffect(() => { addressShownRef.current = addressShown; }, [addressShown]);
  const [searchUnavailable, setSearchUnavailable] = useState(false);
  const [licenceUnreadable, setLicenceUnreadable] = useState(false);
  const appliedLicencesRef = useRef<Set<string>>(new Set());
  const watchLicencesRef = useRef(false);

  /**
   * Writes Australian address values into the form. A search pick replaces the address; a licence only fills fields that
   * are still empty. Written fields lose any document lock so they show as ordinary, editable values.
   */
  const fillAustralianAddress = useCallback((picked: Record<string, string>, replace: boolean, source: "search" | "licence"): number => {
    const form = formRef.current;
    if (!form) return 0;
    const updates: Record<string, string> = {};
    // Until an address has been found here, whatever the hidden fields hold (an older typed address) is replaced.
    const overwrite = replace || !addressShownRef.current;
    for (const name of AU_ADDRESS_FIELDS) {
      const value = String(picked[name] ?? "").trim();
      const control = form.querySelector<HTMLInputElement>(`[name="${name}"]`);
      if (!control || (!value && !overwrite) || (!overwrite && control.value.trim())) continue;
      updates[name] = value;
    }
    const names = Object.keys(updates);
    if (!names.length) return 0;
    setAddressShown(true);
    setUnlockedFields((prev) => new Set([...prev, ...names]));
    setEditedFields((prev) => new Set([...prev, ...names]));
    applyFormValues(form, { ...updates, ...AUSTRALIAN_ADDRESS, address_source: source });
    window.requestAnimationFrame(() => revealFields(formRef.current, names));
    setAdvanceFrom({ name: "au_street", at: Date.now() });
    window.requestAnimationFrame(() => computeProgress());
    scheduleSave(true);
    return names.length;
  }, [computeProgress, scheduleSave]);

  const uploadLicence = useCallback(async (files: FileList | null) => {
    if (!files?.length) return;
    setDocumentBusy("upload");
    setLicenceNote("Uploading the licence…");
    try {
      for (const file of Array.from(files)) {
        await uploadApplicationDocument({ applicationId: application.id, category: LICENCE_CATEGORY, file, metadata: { kind: "licence" } });
      }
      watchLicencesRef.current = true;
      await refreshAttachments();
      onSaved?.();
      setLicenceNote("Reading the address from the licence…");
    } catch (error) {
      setLicenceNote(error instanceof Error ? error.message : "The licence could not be uploaded.");
    } finally { setDocumentBusy(""); }
  }, [application.id, onSaved, refreshAttachments]);

  // While a licence uploaded here is being read, check every few seconds; once it is read, copy its Australian address in.
  const licences = useMemo(() => attachments.filter((document) => document.category === LICENCE_CATEGORY), [attachments]);
  // A licence (from the wizard or uploaded here) whose address is overseas cannot fill this Australian-only address.
  const overseasLicence = useMemo(() => licences.find((document) => {
    const extracted = (document.metadata.extraction as { extracted?: Record<string, string> } | undefined)?.extracted ?? {};
    return extracted.address_type === "Overseas Address" || (!extracted.au_street && Boolean(extracted.ov_street));
  }), [licences]);
  const licenceReading = licences.some((document) => ["queued", "processing"].includes(extractionStatus(document.metadata)));
  useEffect(() => {
    if (!watchLicencesRef.current || !licenceReading) return undefined;
    const timer = window.setInterval(() => { void refreshAttachments().catch(() => undefined); }, 3000);
    return () => window.clearInterval(timer);
  }, [licenceReading, refreshAttachments]);
  useEffect(() => {
    if (!watchLicencesRef.current) return;
    for (const document of licences) {
      const status = extractionStatus(document.metadata);
      if (appliedLicencesRef.current.has(document.id) || ["queued", "processing", "Not requested"].includes(status)) continue;
      appliedLicencesRef.current.add(document.id);
      const extracted = ((document.metadata.extraction as { extracted?: Record<string, string> } | undefined)?.extracted) ?? {};
      if (status === "failed") { setLicenceUnreadable(true); setLicenceNote("The licence could not be read. Search for the address instead."); continue; }
      if (extracted.address_type === "Overseas Address" || (!extracted.au_street && extracted.ov_street)) {
        setLicenceUnreadable(true);
        setLicenceNote("The licence shows an overseas address. Only an Australian address can be used here; search for it instead.");
        continue;
      }
      const filled = fillAustralianAddress(extracted, false, "licence");
      if (filled) showToast(`We filled ${plural(filled, "address field")} from your driving licence. Please review.`);
      if (!filled) setLicenceUnreadable(true);
      setLicenceNote(filled ? `Filled ${filled} address field${filled === 1 ? "" : "s"} from ${document.filename}. Check them before continuing.` : `No new address details were found on ${document.filename}; fields already filled were left as they were.`);
    }
  }, [licences, fillAustralianAddress, showToast]);

  /* ------------------------------------------------------------- visa */

  // A visa already read from a document answers the visa question: its fields show filled (green, with Edit).
  const visaFromDocument = VISA_DETAIL_FIELDS.some((name) => documentFields.has(name));
  const [visaMode, setVisaMode] = useState<"" | "upload" | "manual" | "none">(() => {
    const holds = String(storedValues.holds_visa ?? "");
    if (visaFromDocument) return "upload";
    if (holds === "No") return "none";
    return holds === "Yes" && VISA_DETAIL_FIELDS.some((name) => String(storedValues[name] ?? "").trim()) ? "manual" : "";
  });
  const [visaRead, setVisaRead] = useState(visaFromDocument);
  const [visaNote, setVisaNote] = useState("");
  const watchVisasRef = useRef(false);
  const checkedVisasRef = useRef<Set<string>>(new Set());
  const visaShown = visaMode === "manual" || (visaMode === "upload" && visaRead);
  const visas = useMemo(() => attachments.filter((document) => document.category === VISA_CATEGORY), [attachments]);

  /** Sets the (hidden) visa answer; it also decides whether the visa fields exist in the form at all. */
  const setHoldsVisa = useCallback((answer: "" | "Yes" | "No") => {
    setValues((prev) => ({ ...prev, holds_visa: answer }));
    if (formRef.current) applyFormValues(formRef.current, { holds_visa: answer });
    scheduleSave(true);
  }, [scheduleSave]);

  const chooseVisaMode = (mode: "upload" | "manual" | "none") => {
    setVisaMode(mode);
    setVisaNote("");
    setHoldsVisa(mode === "none" ? "No" : mode === "manual" || visaRead ? "Yes" : "");
  };

  const uploadVisa = useCallback(async (files: FileList | null) => {
    if (!files?.length) return;
    setDocumentBusy("upload");
    setVisaNote("Uploading the visa document…");
    try {
      for (const file of Array.from(files)) {
        await uploadApplicationDocument({ applicationId: application.id, category: VISA_CATEGORY, file, metadata: { kind: "visa" } });
      }
      watchVisasRef.current = true;
      await refreshAttachments();
      onSaved?.();
      setVisaNote("Reading the visa details…");
    } catch (error) {
      setVisaNote(error instanceof Error ? error.message : "The visa document could not be uploaded.");
    } finally { setDocumentBusy(""); }
  }, [application.id, onSaved, refreshAttachments]);

  // While a visa uploaded here is being read, check every few seconds; then fill all four fields, or reject the document.
  const visaReading = visas.some((document) => ["queued", "processing"].includes(extractionStatus(document.metadata)));
  useEffect(() => {
    if (!watchVisasRef.current || !visaReading) return undefined;
    const timer = window.setInterval(() => { void refreshAttachments().catch(() => undefined); }, 3000);
    return () => window.clearInterval(timer);
  }, [visaReading, refreshAttachments]);
  useEffect(() => {
    if (!watchVisasRef.current) return;
    for (const document of visas) {
      const status = extractionStatus(document.metadata);
      if (checkedVisasRef.current.has(document.id) || ["queued", "processing", "Not requested"].includes(status)) continue;
      checkedVisasRef.current.add(document.id);
      const extraction = document.metadata.extraction as { extracted?: Record<string, string>; source?: { categoryMismatch?: boolean } } | undefined;
      const extracted = extraction?.extracted ?? {};
      const usable = status !== "failed" && !extraction?.source?.categoryMismatch && Boolean(extracted.visa_subclass || extracted.visa_grant_number);
      if (!usable) {
        if (hasValidatedDocumentPath(document.storagePath)) {
          setVisaMode("manual");
          setVisaNote("The visa document was saved. Enter any visa details that could not be read.");
          continue;
        }
        // Not an Australian visa grant notice or VEVO record that can be read: remove it and offer the choice again.
        void deleteApplicationDocument({ id: document.id, storagePath: document.storagePath })
          .catch(() => undefined)
          .then(() => refreshAttachments().catch(() => undefined));
        // A rejected replacement leaves an earlier, readable visa document and its details in place.
        if (!visas.some((other) => other.id !== document.id)) {
          setVisaRead(false);
          setHoldsVisa("");
        }
        setVisaNote(`${document.filename} was rejected: it could not be read as an Australian visa grant notice or VEVO record. Upload the correct document, or enter the visa details manually.`);
        continue;
      }
      const form = formRef.current;
      const updates = Object.fromEntries(VISA_DETAIL_FIELDS.map((name) => [name, String(extracted[name] ?? "").trim()]));
      setVisaRead(true);
      setHoldsVisa("Yes");
      setUnlockedFields((prev) => new Set([...prev, ...VISA_DETAIL_FIELDS]));
      if (form) applyFormValues(form, updates); // retried shortly if the fields are still being added
      const filled = Object.values(updates).filter(Boolean).length;
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => revealFields(formRef.current, Object.keys(updates).filter((name) => updates[name]))));
      if (filled) showToast(`We filled ${plural(filled, "field")} from your visa document. Please review.`);
      setAdvanceFrom({ name: "visa_subclass", at: Date.now() });
      setVisaNote(`Filled ${filled} visa field${filled === 1 ? "" : "s"} from ${document.filename}. Check them before continuing.`);
    }
  }, [visas, refreshAttachments, setHoldsVisa, showToast]);

  useEffect(() => {
    if (!attachmentsLoaded || visaMode !== "upload" || !visaRead || visas.length > 0) return;
    setVisaMode("manual");
    setVisaRead(false);
    setVisaNote("The visa document these details were read from is no longer attached. Check the details below, or upload the visa document again.");
  }, [attachmentsLoaded, visaMode, visaRead, visas.length]);

  // The visa choice is the page's required answer: a visa read from a document or entered by hand answers "Yes",
  // "No visa" answers "No". A draft whose details came from a document before this answer was kept would otherwise
  // show every visa field filled and still say required fields are missing.
  useEffect(() => {
    if (readOnly) return;
    const answer = visaShown ? "Yes" : visaMode === "none" ? "No" : "";
    if (!answer) return;
    const kept = formRef.current?.querySelector<HTMLInputElement>('input[name="holds_visa"]')?.value ?? "";
    if (values.holds_visa !== answer || kept !== answer) setHoldsVisa(answer);
  }, [readOnly, visaShown, visaMode, values.holds_visa, setHoldsVisa]);

  /* ------------------------------------------------- education answers */

  useEffect(() => {
    const form = formRef.current;
    if (!form || !attachmentsLoaded || readOnly) return;
    const attached = new Set(attachments.map((document) => document.id));
    const fromDocuments = qualifications.filter((item) => item.documentIds.some((id) => attached.has(id)));
    if (!fromDocuments.length) return;
    let level = "";
    let degree = "";
    for (const item of fromDocuments) {
      const text = `${item.qualification} ${item.program}`;
      const found = schoolLevelOf(text);
      if (found && SCHOOL_RANK.indexOf(found) >= SCHOOL_RANK.indexOf(level)) level = found;
      const foundDegree = degreeOf(text);
      // DEGREE_LEVELS runs highest first.
      if (foundDegree && (!degree || DEGREE_LEVELS.indexOf(foundDegree) < DEGREE_LEVELS.indexOf(degree))) degree = foundDegree;
    }
    const answers: Record<string, string> = { prior_ed: "Yes", secondary_enrolled: "No", school_level: level || (degree ? schoolLevelFor(degree) : ""), highest_education: degree || level };
    const updates: Record<string, string> = {};
    for (const name of EDUCATION_FIELDS) {
      const value = answers[name];
      if (!value) continue;
      const controls = Array.from(form.querySelectorAll<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`));
      let current = controls.some((control) => (control instanceof HTMLInputElement && control.type === "radio" ? control.checked : control.value.trim() !== ""));
      // A degree read from the documents replaces a plain school level shown before degrees could be chosen.
      if (name === "highest_education" && degree && !controls.some((control) => DEGREE_LEVELS.includes(control.value)) && !unlockedFieldsRef.current.has("school_level")) current = false;
      if (!current) updates[name] = value;
    }
    const names = Object.keys(updates);
    if (!names.length) return;
    applyFormValues(form, updates);
    // The dropdown shown is the school-level field, so it carries the "From document" mark.
    setDerivedFields((prev) => new Set([...prev, ...names, ...(names.includes("highest_education") ? ["school_level"] : [])]));
    window.requestAnimationFrame(() => computeProgress());
    scheduleSave(true);
  }, [attachments, attachmentsLoaded, qualifications, readOnly, computeProgress, scheduleSave]);

  /* ------------------------------------------ passport-derived answers */

  // Title follows the passport gender (WIZARD-TITLE: Male Mr, Female Ms, X Mx). It is only filled when empty or still holding the value worked out
  // earlier, and is shown green with Edit. Country of birth is no longer copied from citizenship (owner, 2026-11-25): it is chosen
  // in the country search, as in the wizard.
  useEffect(() => {
    const form = formRef.current;
    if (!form || readOnly) return;
    const wanted: Record<string, string> = {
      title: titleFromGender(String(values.gender ?? "")),
    };
    const updates: Record<string, string> = {};
    for (const [name, value] of Object.entries(wanted)) {
      if (!value || unlockedFieldsRef.current.has(name)) continue;
      const control = form.querySelector<HTMLSelectElement>(`[name="${name}"]`);
      if (!control || !Array.from(control.options).some((option) => option.value === value)) continue;
      const current = control.value.trim();
      if (current === value) continue;
      if (current && !derivedFieldsRef.current.has(name)) continue;
      updates[name] = value;
    }
    const names = Object.keys(updates);
    if (!names.length) return;
    applyFormValues(form, updates);
    setDerivedFields((prev) => new Set([...prev, ...names]));
    window.requestAnimationFrame(() => computeProgress());
    scheduleSave(true);
  }, [values.gender, readOnly, computeProgress, scheduleSave]);

  /* -------------------------------------------------- academic choice */

  const academicDocuments = useMemo(() => attachments.filter((document) => document.category === ACADEMIC_CATEGORY), [attachments]);
  const academicReading = academicDocuments.some((document) => ["queued", "processing"].includes(extractionStatus(document.metadata)));
  // Nothing on the Academic page shows until the agent chooses: documents (read into the answers) or manual entry.
  const [academicMode, setAcademicMode] = useState<"" | "upload" | "manual">(() =>
    ACADEMIC_FIELDS.some((name) => String(storedValues[name] ?? "").trim()) ? "manual" : "");
  useEffect(() => {
    if (attachmentsLoaded && academicDocuments.length && academicMode !== "upload") setAcademicMode("upload");
    // Only when documents first appear; choosing "manual" later stays possible.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attachmentsLoaded, academicDocuments.length]);
  const academicShown = academicMode === "manual" || (academicMode === "upload" && academicDocuments.some((document) => !["queued", "processing"].includes(extractionStatus(document.metadata))));

  useEffect(() => {
    if (academicMode !== "upload" || !academicReading) return undefined;
    const timer = window.setInterval(() => { void refreshAttachments().catch(() => undefined); }, 3000);
    return () => window.clearInterval(timer);
  }, [academicMode, academicReading, refreshAttachments]);

  // Institution, qualification and year come from the newest attached document that has them. A value is replaced only
  // when it is empty or was itself read from another document; anything typed by hand (now or earlier) is kept.
  const appliedAcademicRef = useRef("");
  const recordedFieldsRef = useRef(recordedDocumentFields);
  const derivedFieldsRef = useRef(derivedFields);
  const editedFieldsRef = useRef(editedFields);
  useEffect(() => { recordedFieldsRef.current = recordedDocumentFields; derivedFieldsRef.current = derivedFields; editedFieldsRef.current = editedFields; }, [recordedDocumentFields, derivedFields, editedFields]);
  useEffect(() => {
    const form = formRef.current;
    if (!form || readOnly) return;
    const read = academicDocuments
      .filter((document) => !["queued", "processing", "Not requested", "failed"].includes(extractionStatus(document.metadata)))
      .map((document) => ({ id: document.id, at: document.createdAt, extracted: ((document.metadata.extraction as { extracted?: Record<string, string> } | undefined)?.extracted) ?? {} }))
      .filter((entry) => ACADEMIC_RECORD_FIELDS.some((name) => String(entry.extracted[name] ?? "").trim()));
    if (!read.length) return;
    const newest = read.reduce((latest, entry) => (entry.at > latest.at ? entry : latest));
    if (appliedAcademicRef.current === newest.id) return;
    // When the page opens only empty fields are filled; replacing starts with a document read while the page is open,
    // so a value corrected by hand in an earlier session is never overwritten on reload.
    const opening = appliedAcademicRef.current === "";
    appliedAcademicRef.current = newest.id;
    const asSaved = (name: string, value: string) => (name === "academic_year" ? (value.match(/\d{4}/)?.[0] ?? value) : value).trim();
    const updates: Record<string, string> = {};
    for (const name of ACADEMIC_RECORD_FIELDS) {
      const wanted = asSaved(name, String(newest.extracted[name] ?? ""));
      const control = form.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`);
      if (!wanted || !control || unlockedFieldsRef.current.has(name)) continue;
      const current = control.value.trim();
      const fromAnotherDocument = read.some((entry) => entry.id !== newest.id && asSaved(name, String(entry.extracted[name] ?? "")).toLowerCase() === current.toLowerCase());
      // Also replaceable: values the form knows came from a document (even one since deleted) and never edited by hand.
      const documentValue = (recordedFieldsRef.current.has(name) || derivedFieldsRef.current.has(name)) && !editedFieldsRef.current.has(name);
      if (current !== wanted && (!current || (!opening && (fromAnotherDocument || documentValue)))) updates[name] = wanted;
    }
    const names = Object.keys(updates);
    if (!names.length) return;
    applyFormValues(form, updates);
    setDerivedFields((prev) => new Set([...prev, ...names]));
    window.requestAnimationFrame(() => revealFields(formRef.current, names));
    showToast(`We filled ${plural(names.length, "field")} from your academic documents. Please review.`);
    setAdvanceFrom({ name: names[0], at: Date.now() });
    window.requestAnimationFrame(() => computeProgress());
    scheduleSave(true);
  }, [academicDocuments, readOnly, computeProgress, scheduleSave, showToast]);

  /* ---------------------------------------------------------- English */

  const [englishNote, setEnglishNote] = useState("");
  const watchEnglishRef = useRef(false);
  const checkedEnglishRef = useRef<Set<string>>(new Set());
  const englishDocuments = useMemo(() => attachments.filter((document) => document.category === ENGLISH_CATEGORY), [attachments]);
  const englishReading = englishDocuments.some((document) => ["queued", "processing"].includes(extractionStatus(document.metadata)));

  const uploadEnglish = useCallback(async (files: FileList | null) => {
    if (!files?.length) return;
    setDocumentBusy("upload");
    setEnglishNote("Uploading the English test result…");
    try {
      for (const file of Array.from(files)) {
        await uploadApplicationDocument({ applicationId: application.id, category: ENGLISH_CATEGORY, file, metadata: { kind: "english" } });
      }
      watchEnglishRef.current = true;
      await refreshAttachments();
      onSaved?.();
      setEnglishNote("Reading the English test result…");
    } catch (error) {
      setEnglishNote(error instanceof Error ? error.message : "The English test result could not be uploaded.");
    } finally { setDocumentBusy(""); }
  }, [application.id, onSaved, refreshAttachments]);

  useEffect(() => {
    if (!watchEnglishRef.current || !englishReading) return undefined;
    const timer = window.setInterval(() => { void refreshAttachments().catch(() => undefined); }, 3000);
    return () => window.clearInterval(timer);
  }, [englishReading, refreshAttachments]);
  useEffect(() => {
    if (!watchEnglishRef.current) return;
    for (const document of englishDocuments) {
      const status = extractionStatus(document.metadata);
      if (checkedEnglishRef.current.has(document.id) || ["queued", "processing", "Not requested"].includes(status)) continue;
      checkedEnglishRef.current.add(document.id);
      const extraction = document.metadata.extraction as { extracted?: Record<string, string>; source?: { categoryMismatch?: boolean } } | undefined;
      const extracted = extraction?.extracted ?? {};
      const usable = status !== "failed" && !extraction?.source?.categoryMismatch && Boolean(extracted.english_type || extracted.english_score);
      if (!usable) {
        if (hasValidatedDocumentPath(document.storagePath)) {
          setEnglishNote("Your English-language evidence was saved. Enter any applicable details below.");
          continue;
        }
        // Not an English test result that can be read: remove it so the right document can be uploaded.
        void deleteApplicationDocument({ id: document.id, storagePath: document.storagePath })
          .catch(() => undefined)
          .then(() => refreshAttachments().catch(() => undefined));
        setEnglishNote(`${document.filename} was rejected: it could not be read as an English test result (IELTS, PTE, TOEFL or Cambridge). Upload the correct document, or fill in the details below.`);
        continue;
      }
      const updates = Object.fromEntries(ENGLISH_DETAIL_FIELDS.map((name) => [name, String(extracted[name] ?? "").trim()]).filter(([, value]) => value));
      setUnlockedFields((prev) => new Set([...prev, ...Object.keys(updates)]));
      setEditedFields((prev) => new Set([...prev, ...Object.keys(updates)]));
      if (formRef.current) applyFormValues(formRef.current, updates);
      window.requestAnimationFrame(() => computeProgress());
      scheduleSave(true);
      const filled = Object.keys(updates).length;
      window.requestAnimationFrame(() => revealFields(formRef.current, Object.keys(updates)));
      if (filled) showToast(`We filled ${plural(filled, "field")} from your English test result. Please review.`);
      setAdvanceFrom({ name: "english_type", at: Date.now() });
      setEnglishNote(`Filled ${filled} English field${filled === 1 ? "" : "s"} from ${document.filename}. Check them before continuing.`);
    }
  }, [englishDocuments, refreshAttachments, computeProgress, scheduleSave, showToast]);

  const deleteVisaRef = useRef<(document: DocumentRow) => Promise<void>>(async () => undefined);
  const deleteVisa = useCallback((document: DocumentRow) => deleteVisaRef.current(document), []);

  const deleteAttachment = useCallback(async (document: DocumentRow) => {
    setDocumentBusy(document.id);
    setDocumentMessage("");
    try {
      await deleteApplicationDocument({ id: document.id, storagePath: document.storagePath });
      await refreshAttachments();
      onSaved?.();
      setDocumentMessage(`${document.filename} was deleted.`);
    } finally { setDocumentBusy(""); }
  }, [onSaved, refreshAttachments]);

  deleteVisaRef.current = async (document: DocumentRow) => {
    await deleteAttachment(document);
    if (visas.some((other) => other.id !== document.id)) return;
    const form = formRef.current;
    if (form) applyFormValues(form, Object.fromEntries(VISA_DETAIL_FIELDS.map((name) => [name, ""])));
    setVisaRead(false);
    setVisaMode("");
    setHoldsVisa("");
    setVisaNote(`${document.filename} was deleted. Choose how to add the visa.`);
  };

  /** Required answers still missing on one form page. */
  const pageMissing = (index: number): boolean => {
    const section = sections[index];
    if (!section || !isConditionMet(section.showIf, values)) return false;
    return section.fields.some((field) =>
      // The agency/agent answers are set at the start and not shown, so they never hold a page back.
      field.required && !LOCKED_AGENT_FIELDS.has(field.name) && field.type !== "static" && field.type !== "table" && field.type !== "terms" && isConditionMet(field.showIf, values) && fieldMissing(field));
  };
  /** A wrong or still-unread document on one page, as the message to show; "" when its documents are fine. */
  const documentProblem = (index: number): string => {
    const section = sections[index];
    if (!section || !isConditionMet(section.showIf, values)) return "";
    for (const page of PAGE_DOCUMENTS) {
      if (!section.fields.some((field) => field.name === page.marker)) continue;
      for (const document of attachments) {
        if (document.category !== page.category || hasValidatedDocumentPath(document.storagePath)) continue;
        const status = extractionStatus(document.metadata);
        if (status === "Not requested") continue;
        if (["queued", "processing"].includes(status)) return `${document.filename} is still being read. Wait a moment, or delete it to continue.`;
        const extraction = document.metadata.extraction as { extracted?: Record<string, string>; source?: { categoryMismatch?: boolean } } | undefined;
        const extracted = extraction?.extracted ?? {};
        const wrong = status === "failed" || Boolean(extraction?.source?.categoryMismatch)
          || (page.keys.length > 0 && !page.keys.some((key) => String(extracted[key] ?? "").trim()));
        if (wrong) return `${document.filename} is not ${page.noun}. Delete it and upload the correct document.`;
      }
    }
    return "";
  };
  // Keep checking a file on the open stage until it has been read, so its result (or rejection) shows without a reload.
  const stepReading = (stages[stage]?.sections ?? []).some((index) => documentProblem(index).includes("is still being read"));
  useEffect(() => {
    if (!stepReading) return undefined;
    const timer = window.setInterval(() => { void refreshAttachments().catch(() => undefined); }, 3000);
    return () => window.clearInterval(timer);
  }, [stepReading, refreshAttachments]);
  /**
   * Opens a stage (Next never stops on what is missing: only Submit does). Its card slides in from the side it is reached from, the
   * form scrolls to its top, and the URL follows (?stage=2), so refresh and Back return here.
   */
  function showStage(next: number, options: { fromUrl?: boolean } = {}) {
    const target = Math.max(0, Math.min(next, reviewStage));
    if (target === reviewStage && formRef.current) setReviewValues(collectFormValues(formRef.current));
    setDirection(target < stage ? "back" : "forward");
    setStage(target);
    if (notice?.stage === target) setNotice(null);
    void flushSave().catch(() => undefined);
    if (!options.fromUrl) {
      const params = new URLSearchParams(liveLocation().search);
      params.set("stage", target === reviewStage ? "review" : String(target + 1));
      navigate({ search: `?${params.toString()}`, hash: "" });
    }
    window.requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }
  // Back / forward: follow the URL.
  useEffect(() => {
    const fromUrl = stageInUrl(location.search);
    if (fromUrl !== null && fromUrl !== stage) showStageRef.current(fromUrl, { fromUrl: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);
  const showStageRef = useRef(showStage);
  showStageRef.current = showStage;

  /** Next: the stage is marked as seen (its missing answers show), a soft notice says what it still needs, and the next one opens. */
  const nextStage = () => {
    const open = (stages[stage]?.sections ?? []).filter((index) => sectionShown(index) && sectionIssues(index).length > 0).length;
    setTouchedStages((prev) => new Set(prev).add(stage));
    setNotice(open ? { stage, count: open } : null);
    showStage(stage + 1);
  };

  /** Opens one step (and its stage) and puts the cursor in a field: the given one, else the step's first empty answer. */
  const openSection = (index: number, field?: string) => {
    const target = stageOf(index);
    if (one) {
      // The student's declaration is filled on the sign page, open, with the ticks and the signature.
      // On the sign page a step shown there is filled in place (the warning links jump to its field).
      if (studentSigns && onePageView.kind === "sign" && signFix.has(index)) {
        window.setTimeout(() => focusSection(index, field), 60);
        return;
      }
      if (studentSigns && isDeclarationSection(index)) {
        setOnePageView({ kind: "sign" });
        window.setTimeout(() => focusSection(index, field), 120);
        return;
      }
      setOnePageView({ kind: "edit", index });
      setExpanded((prev) => new Set(prev).add(index));
      window.setTimeout(() => focusSection(index, field), 120);
      return;
    }
    if (target !== stage) { pendingFocusRef.current = { section: index, field }; showStage(target); return; }
    setExpanded((prev) => new Set(prev).add(index));
    window.setTimeout(() => focusSection(index, field), 240);
  };

  const openSectionRef = useRef(openSection);
  openSectionRef.current = openSection;

  /** Scrolls to a step (or one of its fields), puts the cursor there and names the step in the URL (#address). */
  const focusSection = (index: number, field?: string) => {
    const card = formRef.current?.querySelector<HTMLElement>(`[data-section="${CSS.escape(keys[index])}"]`);
    if (!card) return;
    // No field asked for: the step's first missing or wrong answer (never an empty optional field such as Middle name, which
    // looked like the reason the step could not be finished); else the first empty required field, else the first field.
    const target = field ?? sectionIssues(index).find((issue) => issue.name)?.name;
    const wrapper = target ? card.querySelector<HTMLElement>(`[data-field="${CSS.escape(target)}"]`) : null;
    const controls = focusableIn(wrapper ?? card);
    const empty = (candidate: HTMLElement) => !(candidate as HTMLInputElement).value?.trim();
    const control = wrapper ? controls[0]
      // rule-policy: technical form-focus-missing 2026-12-08 owner (FORM-FOCUS-MISSING): the cursor and footer name the step's missing required answer, never an optional field; no configurable value.
      : controls.find((candidate) => empty(candidate) && (candidate as HTMLInputElement).required) ?? controls[0];
    (wrapper ?? card).scrollIntoView({ behavior: "smooth", block: wrapper ? "center" : "start" });
    control?.focus({ preventScroll: true });
    // Read at call time: the router may not have rendered the stage change yet.
    if (liveLocation().hash !== `#${keys[index]}`) navigate({ search: liveLocation().search, hash: keys[index] }, { replace: true });
  };

  // A stage has opened (or the page is ready): the first incomplete step opens, the rest are one line, and the cursor goes to the first
  // incomplete step (or the step asked for). Through a ref, so only the stage change runs it.
  const stageOpened = () => {
    if (one) {
      // One page: the steps that still need something are open, the rest are one line (opened on click); nothing scrolls.
      setExpanded(new Set(sections.map((_, index) => index).filter((index) => sectionShown(index) && sectionIssues(index).length > 0)));
      return;
    }
    if (stage >= reviewStage) return;
    const pending = pendingFocusRef.current;
    pendingFocusRef.current = null;
    const fromHash = keys.indexOf(liveLocation().hash.replace(/^#/, ""));
    const asked = pending ?? (fromHash >= 0 && stageOf(fromHash) === stage ? { section: fromHash } : null);
    const list = (stages[stage]?.sections ?? []).filter(sectionShown);
    const incomplete = list.filter((index) => sectionIssues(index).length > 0);
    // One step open at a time (the one asked for, else the first incomplete); the others are one line and open on click.
    setExpanded(new Set(asked ? [asked.section] : incomplete.slice(0, 1)));
    const first = asked?.section ?? incomplete[0];
    if (first !== undefined) window.setTimeout(() => focusSection(first, asked?.field), 260);
  };
  const stageOpenedRef = useRef(stageOpened);
  stageOpenedRef.current = stageOpened;
  const ready = hydrated && (attachmentsLoaded || Boolean(documentMessage));
  const initialEditDone = useRef(false);
  useEffect(() => {
    // ?focus=usi (Issue CoE / VoE › Open the USI panel) only brings the USI panel into view, so it opens on a read-only application too.
    if (!ready || !one || !initialEdit || initialEditDone.current || (readOnly && initialEdit !== "usi_number")) return;
    initialEditDone.current = true;
    const index = sections.findIndex((section) => section.fields.some((field) => field.name === initialEdit));
    if (index >= 0) openSectionRef.current(index, initialEdit);
    if (index >= 0 && initialEdit === "usi_number") {
      // The panel renders after its step opens: look for it for a few seconds, then scroll it to the middle of the view.
      let tries = 0;
      const timer = window.setInterval(() => {
        const panel = formRef.current?.querySelector<HTMLElement>('[data-testid="usi-panel"], [data-testid="usi-panel-error"]');
        if (panel || ++tries > 20) { window.clearInterval(timer); panel?.scrollIntoView({ behavior: "smooth", block: "center" }); }
      }, 300);
    }
  }, [ready, one, initialEdit, readOnly, sections]);
  useEffect(() => { if (ready) stageOpenedRef.current(); }, [stage, ready]);
  const startOnSignDone = useRef(false);
  useEffect(() => {
    if (!ready || !one || !startOnSign || startOnSignDone.current || readOnly) return;
    startOnSignDone.current = true;
    setOnePageView({ kind: "sign" });
  }, [ready, one, startOnSign, readOnly]);

  // After a read or a pick: if its step is now complete, it closes, and the next incomplete step on the stage opens.
  const advance = (name: string) => {
    const index = sections.findIndex((section) => section.fields.some((field) => field.name === name));
    if (index < 0 || stageOf(index) !== stage || sectionIssues(index).length > 0) return;
    setExpanded((prev) => { const next = new Set(prev); next.delete(index); return next; });
    const list = (stages[stage]?.sections ?? []).filter(sectionShown);
    const following = [...list.slice(list.indexOf(index) + 1), ...list.slice(0, list.indexOf(index))].find((candidate) => sectionIssues(candidate).length > 0);
    if (following !== undefined) openSection(following);
  };
  const advanceRef = useRef(advance);
  advanceRef.current = advance;
  useEffect(() => {
    if (!advanceFrom) return undefined;
    // The page needs a moment to show what was filled (the visa or address fields appear, the document row settles).
    const timer = window.setTimeout(() => advanceRef.current(advanceFrom.name), 450);
    return () => window.clearTimeout(timer);
  }, [advanceFrom]);

  /** Enter in a step's last field goes to the next step's first field. */
  const onFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement;
    if (!(target instanceof HTMLInputElement) || ["checkbox", "radio", "file", "submit", "button"].includes(target.type) || target.getAttribute("role") === "combobox") return;
    const card = target.closest<HTMLElement>("[data-section]");
    if (!card) return;
    const controls = focusableIn(card);
    if (controls[controls.length - 1] !== target) return;
    event.preventDefault();
    const list = (stages[stage]?.sections ?? []).filter(sectionShown);
    const here = keys.indexOf(card.dataset.section ?? "");
    const next = list[list.indexOf(here) + 1];
    if (next === undefined) return;
    setExpanded((prev) => new Set(prev).add(next));
    window.setTimeout(() => {
      const nextCard = formRef.current?.querySelector<HTMLElement>(`[data-section="${CSS.escape(keys[next])}"]`);
      nextCard?.scrollIntoView({ behavior: "smooth", block: "start" });
      focusableIn(nextCard)[0]?.focus({ preventScroll: true });
    }, 240);
  };

  const fieldMissing = useCallback((field: AppField): boolean => {
    const form = formRef.current;
    if (!form) return true;
    if (field.added) {
      // the student's own question holds only the student back
      if (field.added.by === "student" && !studentSigns) return false;
      return Boolean(answerProblem(field.added, form.querySelector<HTMLInputElement>(`input[type="hidden"][name="${field.name}"]`)?.value ?? ""));
    }
    // A hidden, never-found address does not count: it must come from a search pick or a licence first.
    if (!addressShown && field.required && (AU_ADDRESS_FIELDS as readonly string[]).includes(field.name)) return true;
    const documentCategory = field.type === "file" ? documentCategoryForField(field.name) : null;
    if (documentCategory) {
      return !attachments.some((document) => document.category === documentCategory);
    }
    if (!isFieldFilled(form, field)) return true;
    const control = form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
      `[name="${field.name}"]`,
    );
    if (control && !control.checkValidity()) return true;
    return false;
  }, [attachments, addressShown, studentSigns]);

  /** A filled optional field whose format is wrong (USI, phone); it never stops a draft being saved, only final submission. */
  const fieldInvalid = useCallback((field: AppField): boolean => {
    const control = formRef.current?.querySelector<HTMLInputElement>(`[name="${field.name}"]`);
    return Boolean(control && control.value.trim() !== "" && !control.checkValidity());
  }, []);

  /** Required field labels still missing, grouped by the section they live in. */
  const collectMissing = useCallback(() => {
    const missing: string[] = [];
    const firstBySection: Array<number | null> = sections.map(() => null);
    sections.forEach((section, index) => {
      if (!isConditionMet(section.showIf, values)) return;
      for (const field of section.fields) {
        if (field.type === "static" || field.type === "table" || field.type === "terms") continue;
        if (!field.required && !field.format) continue;
        if (!isConditionMet(field.showIf, values)) continue;
        if (field.required ? fieldMissing(field) : fieldInvalid(field)) {
          missing.push(`${sectionHeading(section.title, index)}: ${field.label}`);
          if (firstBySection[index] === null) firstBySection[index] = index;
        }
      }
    });
    const firstIndex = firstBySection.findIndex((v) => v !== null);
    return { missing, firstIndex };
  }, [sections, values, fieldMissing, fieldInvalid]);

  /** Checks across fields of a step: the declarant name and the digital signature must match (case and spacing aside). */
  const fieldProblems = (index: number): Array<{ field: string; text: string }> => {
    const section = sections[index];
    if (!section?.fields.some((field) => field.name === "declaration_name") || !section.fields.some((field) => field.name === "digital_signature")) return [];
    const read = (name: string) => (formRef.current?.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
    syncTypedSignature();
    const name = read("declaration_name"), signature = read("digital_signature");
    return (name || signature) && name !== signature ? [{ field: "digital_signature", text: "The declarant name and digital signature do not match" }] : [];
  };

  /** Applies to this student (the step's own condition), so it is shown and counted. */
  const sectionShown = (index: number) => Boolean(sections[index]) && isConditionMet(sections[index].showIf, values);

  /** What a step still needs, by the same rules Submit checks: required answers missing, filled ones in a wrong format, documents. */
  const sectionIssues = (index: number): Array<{ name: string; label: string }> => {
    const section = sections[index];
    if (!section || !isConditionMet(section.showIf, values)) return [];
    const out: Array<{ name: string; label: string }> = [];
    for (const field of section.fields) {
      if (field.type === "static" || field.type === "table" || field.type === "terms") continue;
      if (!field.required && !field.format) continue;
      if (!isConditionMet(field.showIf, values)) continue;
      if (field.required ? fieldMissing(field) : fieldInvalid(field)) out.push({ name: field.name, label: field.label });
    }
    for (const crossField of fieldProblems(index)) out.push({ name: crossField.field, label: crossField.text });
    const problem = documentProblem(index);
    if (problem) out.push({ name: "", label: problem });
    return out;
  };

  const openReview = () => showStage(reviewStage);

  const handleSubmit = async () => {
    if (readOnly || submitting) return;
    setSubmitError("");
    syncTypedSignature();
    const { missing, firstIndex } = collectMissing();
    setShowErrors(true);
    if (missing.length > 0) {
      openSection(firstIndex >= 0 ? firstIndex : 0);
      return;
    }
    const wrongDocumentPage = sections.findIndex((_, index) => documentProblem(index));
    if (wrongDocumentPage >= 0) {
      openSection(wrongDocumentPage);
      return;
    }
    // The declaration is signed again on a resubmission, as on the first submission (by the student only).
    if (studentSigns && !consent.complete) {
      setSubmitError("Read and tick each declaration to sign.");
      return;
    }
    if (studentSigns && !consent.signature) {
      setSubmitError("Draw your signature in the box to sign.");
      return;
    }
    if (studentSigns && !consent.password.valid) {
      setSubmitError("Create your password (both boxes the same) to sign.");
      return;
    }
    setSubmitting(true);
    try {
      // Always save once more: the server checks the saved draft, which must carry the derived answers (e.g. ec_in_au).
      dirtyRef.current = true;
      await flushSave();
      if (!studentSigns) {
        // Agents and staff never sign: the application goes to the student to review and sign.
        await sendApplicationInvitation(application.id);
        setSubmitError("");
        onSaved?.();
        onSentToStudent?.();
        return;
      }
      await saveSignPassword(consent.password);
      if (resubmitHere) {
        // Action required, corrected: the form is saved (above), the student signs again, then back to Submitted through the resubmit
        // command (history, audit, email).
        await resubmitApplication(application.id, "Resubmitted after corrections", declarationConsent(consent.declarations, consent.signature, consent.ticks));
        const snapshot = collectSnapshot();
        setSubmittedRef(application.reference);
        const done = () => onSubmitted?.(application.reference, `${String(snapshot?.values.first_name ?? "")} ${String(snapshot?.values.last_name ?? "")}`.trim());
        submittedDoneRef.current = done;
        window.setTimeout(() => { if (submittedDoneRef.current === done) { submittedDoneRef.current = null; done(); } }, 1800);
        onSaved?.();
        return;
      }
      const snapshot = collectSnapshot();
      const receipt = await submitApplication(application.id, declarationConsent(consent.declarations, consent.signature, consent.ticks));
      if (receipt.waitingGuardian) { onSaved?.(); onSentToStudent?.(); return; }
      const reference = receipt.reference;
      setSubmittedRef(reference || application.reference);
      // The success screen (its check animation) shows for a moment before the caller moves on; Continue skips the wait.
      const done = () => onSubmitted?.(reference || application.reference, `${String(snapshot?.values.first_name ?? "")} ${String(snapshot?.values.last_name ?? "")}`.trim());
      submittedDoneRef.current = done;
      window.setTimeout(() => { if (submittedDoneRef.current === done) { submittedDoneRef.current = null; done(); } }, 1800);
      onSaved?.();
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Submission failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  /* -------------------------------------------------------- render */

  if (submittedRef) {
    return (
      <div className="mx-auto w-full max-w-[960px] rounded-xl border border-background-200 bg-background-50 p-6 text-center sm:p-10" role="status">
        <span className="check-pop mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-600 text-background-50">
          <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path className="check-draw" d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </span>
        <h3 className="mt-4 font-heading text-lg font-semibold text-foreground-950">Application submitted</h3>
        <p className="mx-auto mt-2 max-w-lg text-sm text-foreground-600">
          We received the application for {String(values.first_name ?? "")} {String(values.last_name ?? "")}{brandText(". SLIT admissions will review it and any status change will appear in your notifications.")}
        </p>
        <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-background-100 px-4 py-1.5 font-mono text-sm font-semibold text-foreground-900">
          <i className="ri-file-list-3-line text-base leading-none text-foreground-500" aria-hidden="true" />
          {submittedRef}
        </p>
        {onSubmitted ? (
          <div className="mt-5">
            <button type="button" onClick={() => { const done = submittedDoneRef.current; submittedDoneRef.current = null; done?.(); }}
              className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-lg border border-background-300 px-4 text-sm font-medium text-foreground-700 transition-colors hover:bg-background-100">
              Continue
              <i className="ri-arrow-right-line text-base leading-none" aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  const isReview = one || stage === reviewStage;
  /** The Student Declaration step (terms, declarant, typed signature): the student's, shown open on the sign page. */
  function isDeclarationSection(index: number): boolean {
    return Boolean(sections[index]?.fields.some((field) => field.type === "terms" || field.name === "digital_signature"));
  }
  /** Missing answers on a step are marked once its stage was left with Next, or after a submit attempt. */
  const marksShown = (index: number) => showErrors || touchedStages.has(stageOf(index));

  const saveIndicator = () => {
    if (readOnly) return null;
    if (saveState === "saving") {
      return (
        <span className="inline-flex items-center gap-1" aria-live="polite">
          <i className="ri-loader-4-line animate-spin" aria-hidden="true" />
          Saving&hellip;
        </span>
      );
    }
    if (saveState === "saved" && lastSavedAt) {
      return <span aria-live="polite">Saved {new Date(lastSavedAt).toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit", timeZone: rtoZone() })}</span>;
    }
    if (saveState === "error") {
      return (
        <span className="inline-flex items-center gap-1.5 text-red-700" role="alert">
          Draft not saved
          <button type="button" onClick={() => void enqueueSave()} className="cursor-pointer font-medium underline underline-offset-2">Retry</button>
        </span>
      );
    }
    return <span>Saves automatically</span>;
  };

  const renderExpiryWarning = (name: string) => {
    const type = expiryFieldType.get(name);
    if (!type) return null;
    const expiry = getDocumentExpiryStatus(type, { [name]: expiryDates[name] });
    if ((expiry.status !== "expired" && expiry.status !== "expiring_soon") || !expiry.date) return null;
    const source = documentFields.has(name) && !editedFields.has(name) ? attachments.find((document) => document.id === documentFields.get(name))?.filename : undefined;
    return (
      <span
        className={`text-2xs font-semibold normal-case ${expiryTone(expiry.status)}`}
        title={`${expiryTooltip(expiry)}${type === "english" ? " (valid 2 years from the test date)" : ""}${source ? `. Source: ${source}` : ""}`}
      >
        {expiryLabel(expiry)}
      </span>
    );
  };

  /** A value read from a document (or worked out from one) that has not been edited since: it shows a small dot. */
  const isAutoFilled = (name: string) =>
    (documentFields.has(name) && !editedFields.has(name)) || (derivedFields.has(name) && !documentFields.has(name) && !unlockedFields.has(name));

  /** Out of sight until the page's own choice shows it (an address found, a visa added, academic details chosen). */
  const hiddenField = (name: string) =>
    (!addressShown && (name === "au_country" || (AU_ADDRESS_FIELDS as readonly string[]).includes(name)))
    || (!visaShown && (VISA_DETAIL_FIELDS as readonly string[]).includes(name))
    || (!academicShown && ACADEMIC_FIELDS.includes(name))
    || (name === "academic_upload" && academicMode !== "upload");

  /** Shown as a field on its page (not a value the form keeps out of sight, and not a note or reference table). */
  const visibleField = (field: AppField) =>
    !(contactFixed && STUDENT_CONTACT_FIELDS.has(field.name)) && !LOCKED_AGENT_FIELDS.has(field.name)
    && !["address_type", "holds_visa", "visa_copy", "english_upload", "checklist"].includes(field.name)
    && !["static", "table", "terms"].includes(field.type) && isConditionMet(field.showIf, values) && !hiddenField(field.name);

  const renderField = (field: AppField, marks: boolean) => {
    // The student's email and mobile are set once, uniquely, when the application is started; they are kept with the
    // form (saved, counted as filled) but not shown or editable here.
    if ((contactFixed && STUDENT_CONTACT_FIELDS.has(field.name))) {
      if (field.type === "static") return null;
      const saved = String(mergedInitial[field.name] ?? (field.name === "confirm_email" ? mergedInitial.email ?? "" : ""));
      return <input key={field.name} type="hidden" name={field.name} defaultValue={saved} />;
    }
    if (one && field.name === "digital_signature") {
      return <input key={field.name} type="hidden" name={field.name} defaultValue={String(mergedInitial.declaration_name ?? mergedInitial.digital_signature ?? "")} />;
    }
    if (one && field.name === "declaration_name") {
      const signer = applicantName((key) => String(mergedInitial[key] ?? "").trim()) || String(mergedInitial.declaration_name ?? "");
      return (
        <div key={field.name} className="sm:col-span-2" data-testid="one-page-signer">
          <input type="hidden" name={field.name} defaultValue={signer} />
          <p className="text-sm text-foreground-700">Signing as <strong className="font-medium text-foreground-950">{signer || "the applicant"}</strong> on {new Date().toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: rtoZone() })}. Draw your signature below.</p>
        </div>
      );
    }
    if (one && field.name === "declaration_date") {
      // rule-policy: technical melbourne-dates 2026-12-18 owner (MELBOURNE-DATES): business dates are Melbourne dates; no configurable value.
      return <input key={field.name} type="hidden" name={field.name} defaultValue={String(mergedInitial.declaration_date || institutionToday())} />;
    }
    const fixedAustralia = field.name in fixedValues();
    const locked = readOnly || LOCKED_AGENT_FIELDS.has(field.name) || fixedAustralia;
    // Always "Australian Address": the ways to fill it (search, licence, by hand) are offered above the fields instead.
    if (field.name === "address_type") return <input key={field.name} type="hidden" name={field.name} defaultValue={AUSTRALIAN_ADDRESS.address_type} />;
    // Kept in the form (saved, fillable) but out of sight until the address has been found. Only visibility changes, never
    // the element tree: rebuilding the inputs would reset them to their saved values and undo a search pick.
    // The visa question is answered by the choice on the Visa page; the old file field is replaced by its upload.
    if (field.name === "holds_visa") return <KeptValue key={field.name} name={field.name} value={String(mergedInitial.holds_visa ?? "")} />;
    if (field.name === "visa_copy" || field.name === "english_upload") return null;
    // OSHC-STUDENT-TICKS (owner 2026-12-10): the own-cover statement is the student's; staff and agents see it (not tickable) and the
    // student's answer is kept as it is.
    if (field.name === "oshc_self_confirm" && !studentSigns && !hiddenField(field.name)) {
      const kept = mergedInitial[field.name];
      const ticked = new Set(Array.isArray(kept) ? kept.map(String) : String(kept ?? "") ? [String(kept)] : []);
      return (
        <div key={field.name} className="md:col-span-2" data-field={field.name} data-testid="oshc-student-ticks">
          <p className={`${FORM_LABEL} mb-1`}>{field.label}</p>
          {(field.options ?? []).map((option) => (
            <label key={option} className="flex items-start gap-2 text-sm text-foreground-600">
              <input type="checkbox" checked={ticked.has(option)} disabled readOnly className="mt-0.5 h-4 w-4" />
              <span className="leading-snug">{option}</span>
              {/* // rule-policy: technical oshc-student-ticks OSHC-STUDENT-TICKS (owner 2026-12-10): the student's own tick is kept as it is; no configurable value. */}
              {ticked.has(option) ? <input type="checkbox" name={`${field.name}[]`} value={option} defaultChecked hidden tabIndex={-1} aria-hidden="true" /> : null}
            </label>
          ))}
          <p className="mt-1 text-xs text-foreground-500">The student ticks this themselves when they review and sign the application.</p>
        </div>
      );
    }
    // The Application checklist page is gone; its required answer is always ticked and kept out of sight.
    if (field.name === "checklist") {
      return (
        <span key={field.name} hidden>
          {(field.options ?? []).map((option) => (
            <input key={option} type="checkbox" name={`${field.name}[]`} value={option} defaultChecked tabIndex={-1} aria-hidden="true" />
          ))}
        </span>
      );
    }
    // The agency and agent are chosen when the application is started; their values are kept, the questions are not shown.
    if (LOCKED_AGENT_FIELDS.has(field.name)) {
      const kept = mergedInitial[field.name];
      return <input key={field.name} type="hidden" name={field.name} defaultValue={Array.isArray(kept) ? kept.join(", ") : String(kept ?? "")} />;
    }
    const autoFilled = !readOnly && !fixedAustralia && field.type !== "file" && isAutoFilled(field.name);
    // USI-SERVICE: Verify / find / create the USI right under the field (the server reads the saved name and date of birth).
    if (field.name === "usi_number" && !hiddenField(field.name)) {
      return (
        <Fragment key={field.name}>
          {renderFieldBody(field, locked, autoFilled, fixedAustralia, marks, false)}
          <UsiPanel applicationId={application.id} usi={values.usi_number ?? ""} onUsi={fillUsi} onName={fillName} readOnly={readOnly} beforeCall={readOnly ? undefined : flushSave}
            documentPrefill={() => ({ visa: { PassportNumber: fieldValue("passport_number") } })} />
        </Fragment>
      );
    }
    if (field.name === "prior_ed") {
      const rows = parsePriorEducation(priorEdu);
      // rule-policy: technical prior-education-list 2026-12-07 owner (PRIOR-EDUCATION-LIST): the prior qualifications list on the application form, as in the wizard; the database checks the codes; no configurable value.
      const yes = values.prior_ed === "Yes";
      return (
        <Fragment key={field.name}>
          {renderFieldBody(field, locked, autoFilled, fixedAustralia, marks, hiddenField(field.name))}
          <input type="hidden" name="prior_education" value={yes ? priorEdu : ""} readOnly />
          {yes && !hiddenField(field.name) && !readOnly ? (
            <fieldset className="sm:col-span-2" data-field="prior_education" data-testid="workspace-prior-education">
              <legend className={`${FORM_LABEL} mb-1`}>Prior qualifications completed <span className="text-primary-600">*</span></legend>
              <PriorEducationInput codes={avetCodes} rows={rows.length ? rows : [{ code: "", recognition: "", name: "" }]}
                onChange={(next) => setPriorEdu(serializePriorEducation(next))} />
            </fieldset>
          ) : null}
        </Fragment>
      );
    }
    return renderFieldBody(field, locked, autoFilled, fixedAustralia, marks, hiddenField(field.name));
  };

  const renderFieldBody = (field: AppField, locked: boolean, autoFilled: boolean, fixedAustralia: boolean, marks: boolean, hidden = false) => {
    // Notes from the step config are shown in the step title's (i), not as banners.
    if (field.type === "static") return null;
    if (field.added) {
      const own = field.added;
      if (hidden) return null;
      return <WorkspaceAddedField key={field.name} field={own} applicationId={application.id} initial={String(mergedInitial[field.name] ?? "")} initialDocument={String(mergedInitial[`${field.name}__doc`] ?? "")}
        readOnly={readOnly || (own.by === "agent" && studentSigns && agentAnswersFixed)} error={marks && field.required && fieldMissing(field) ? "This field is required." : undefined}
        note={own.by === "agent" && studentSigns && agentAnswersFixed ? "Your consultant answered this. Use Request a change if it is wrong." : own.by === "student" && !studentSigns && own.required ? "The student must answer this before signing. You can fill it in for them." : undefined}
        onPicked={(name, value) => { setValues((prev) => ({ ...prev, [name]: value })); computeProgress(); scheduleSave(true); }} />;
    }
    if (field.type === "table") {
      return (
        <details key={field.name} hidden={hidden} className="group md:col-span-2">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-foreground-600 transition-colors hover:text-foreground-900">
            <i className="ri-arrow-right-s-line text-base leading-none transition-transform duration-200 group-open:rotate-90" aria-hidden="true" />
            {field.label}
          </summary>
          <div className="open-in mt-2">
            <ApplicationFieldControl field={field} formId={FORM_ID} />
          </div>
        </details>
      );
    }
    if (field.type === "terms") {
      return (
        <div key={field.name} className="md:col-span-2">
          <TermsDeclaration heading={field.label} terms={field.options ?? []} plain defaultOpen={one} />
        </div>
      );
    }
    const spanFull = field.full || field.type === "textarea" || field.type === "checkbox";
    const missing = marks && field.required && fieldMissing(field);
    const fixedNote = fixedAustralia ? (field.name === "has_usi" ? "A USI is always required." : "Only an Australian address is accepted.") : "";
    const help = [field.description, fixedNote].filter(Boolean).join(" ");
    return (
      <Field
        key={field.name}
        id={`${FORM_ID}-${field.name}`}
        name={field.name}
        label={field.label}
        required={field.required}
        help={help || undefined}
        adornment={renderExpiryWarning(field.name)}
        autoFilled={autoFilled}
        dotInset={field.type === "select" || field.type === "date" || field.format === "year"}
        full={spanFull}
        hidden={hidden}
        messages={
          <>
            {missing ? <FieldMessage alert={false} missingMarker>This field is required.</FieldMessage> : null}
          </>
        }
      >
        {field.type === "file" && documentCategoryForField(field.name) ? (
          <ApplicationAttachmentField
            field={field}
            documents={attachments.filter((document) => document.category === documentCategoryForField(field.name))}
            disabled={readOnly || Boolean(documentBusy)}
            busyDocumentId={documentBusy}
            onUpload={(files) => uploadAttachment(field, files)}
            onPreview={previewAttachment}
            onExtract={extractAttachment}
            onDelete={deleteAttachment}
          />
        ) : field.name === COURSE_FIELD ? (
          <CourseSearchField name={field.name} options={field.options ?? []} legacy={legacyCourses} unavailable={closedCourses} onOpen={() => void loadCourses(false)} disabled={locked} single
            emptyMessage={courseChoices === null ? "Loading courses…" : "No courses are open for applications yet. Contact admissions."} />
        ) : field.name === "preferred_intake" ? (
          <WorkspaceIntakeField formId={FORM_ID} courseField={COURSE_FIELD} disabled={locked} className={baseFieldClass}
            courseIdOf={(label) => { try { return resolveCourse(label).courseId || null; } catch { return null; } }}
            initialIntakeId={application.courses?.[0]?.intakeId ?? ""} initialLabel={String(mergedInitial.preferred_intake ?? "")} initialJoinDate={String(mergedInitial.intake_join_date ?? "")} prereqDate={String(mergedInitial.prereq_join_date ?? "")}
            onPicked={() => { window.requestAnimationFrame(() => computeProgress()); scheduleSave(true); }} />
        ) : field.name === "birth_country" ? (
          <FormCountrySearch id={`${FORM_ID}-${field.name}`} name={field.name} defaultValue={String(mergedInitial.birth_country ?? "")} required={field.required} locked={locked}
            className={`${baseFieldClass}${locked ? " bg-background-100 text-foreground-600" : ""}`}
            onPicked={() => setUnlockedFields((prev) => (prev.has("birth_country") ? prev : new Set(prev).add("birth_country")))}
            help={BIRTH_COUNTRY_HELP} />
        ) : field.name === "school_level" ? (
          <SchoolLevelField field={field} id={`${FORM_ID}-${field.name}`} locked={locked}
            choice={String(mergedInitial.highest_education ?? "")} schoolLevel={String(mergedInitial.school_level ?? "")} />
        ) : (
          <ApplicationFieldControl field={field.name === "agent_agency" ? { ...field, options: [seed.agent_agency] } : field} formId={FORM_ID} value={mergedInitial[field.name] as string | undefined} locked={locked} compact />
        )}
      </Field>
    );
  };

  const statusLine = (text: ReactNode, busy = false) => (
    <p className="fade-in mt-1.5 flex items-center gap-1.5 text-xs text-foreground-600" role="status">
      {busy ? <i className="ri-loader-4-line animate-spin text-base leading-none" aria-hidden="true" /> : null}
      {text}
    </p>
  );

  // The existing manual fallback: offered once search is unavailable or the licence cannot be read (or it was chosen before).
  const manualAddressAllowed = searchUnavailable || licenceUnreadable || addressMode === "manual" || String(storedValues.address_source ?? "") === "manual";
  const enterAddressManually = () => {
    setAddressMode("manual");
    setAddressShown(true);
    if (formRef.current) applyFormValues(formRef.current, { address_source: "manual" });
    scheduleSave(true);
    window.requestAnimationFrame(() => {
      revealFields(formRef.current, AU_ADDRESS_FIELDS);
      formRef.current?.querySelector<HTMLInputElement>('[name="au_street"]')?.focus();
    });
  };

  const renderSectionBody = (section: AppSection, index: number) => {
    const errorsShown = marksShown(index);
    const hasVisa = section.fields.some((field) => field.name === "visa_subclass");
    const hasAcademic = section.fields.some((field) => field.name === "academic_upload");
    return (
      <>
        {section.scans?.some((scan) => scan.type === "licence") && !readOnly ? (
          <div className="mb-4">
            <KeptValue name="address_source" value={String(storedValues.address_source ?? "") || (addressFromWizardLicence ? "licence" : "")} />
            <p className={`${FORM_LABEL} mb-1`}>Fill the address by</p>
            <SegmentedControl<"search" | "licence" | "manual">
              label="How to fill the address"
              value={addressMode}
              onChange={(mode) => (mode === "manual" ? enterAddressManually() : setAddressMode(mode))}
              options={[
                { value: "search", label: "Search address", icon: "ri-search-line", hint: "Find the student's address and pick it" },
                { value: "licence", label: "Driving licence", icon: "ri-profile-line", hint: "The address is read from an Australian driving licence" },
                ...(manualAddressAllowed ? [{ value: "manual" as const, label: "Enter manually", icon: "ri-edit-line", hint: "Type the address yourself" }] : []),
              ]}
            />
            <div key={addressMode} className="fade-in mt-3">
              {addressMode === "search" ? (
                <AddressSearch
                  onUnavailable={() => setSearchUnavailable(true)}
                  onManual={manualAddressAllowed ? enterAddressManually : undefined}
                  onPick={(pick) => fillAustralianAddress({ au_street: pick.line, au_line2: pick.line2, au_suburb: pick.suburb, au_state: pick.state, au_zip: pick.postcode }, true, "search")}
                />
              ) : addressMode === "licence" ? (
                <ApplicationAttachmentField
                  field={LICENCE_FIELD}
                  documents={licences}
                  disabled={Boolean(documentBusy)}
                  busyDocumentId={documentBusy}
                  onUpload={uploadLicence}
                  onPreview={previewAttachment}
                  onExtract={extractAttachment}
                  onDelete={deleteAttachment}
                />
              ) : (
                <p className="text-xs text-foreground-600">Type the student&apos;s Australian address in the fields below.</p>
              )}
            </div>
            {addressMode === "licence" && licenceNote ? statusLine(licenceNote) : null}
            {overseasLicence && !(addressMode === "licence" && licenceNote) ? (
              <p className="mt-1.5 flex items-start gap-1.5 text-xs text-amber-800" role="status">
                <i className="ri-error-warning-line text-base leading-none" aria-hidden="true" />
                The driving licence on file ({overseasLicence.filename}) has an overseas address, so it can&apos;t be used here. Search for the student&apos;s Australian address.
              </p>
            ) : null}
            {!addressShown && errorsShown ? <FieldMessage missingMarker>Search for the address or upload a driving licence to fill it.</FieldMessage> : null}
            {addressShown && addressMode === "search" ? (
              <button
                type="button"
                onClick={() => formRef.current?.querySelector<HTMLInputElement>('[name="au_street"]')?.focus()}
                className="mt-1 inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-foreground-600 underline-offset-2 transition-colors hover:text-foreground-900 hover:underline"
              >
                <i className="ri-edit-line text-base leading-none" aria-hidden="true" />
                Edit manually
              </button>
            ) : null}
          </div>
        ) : null}
        {hasAcademic && !readOnly ? (
          <div className="mb-4">
            <p className={`${FORM_LABEL} mb-1`}>Fill in the academic details by</p>
            <SegmentedControl<"upload" | "manual">
              label="How to fill in the academic details"
              value={academicMode}
              onChange={setAcademicMode}
              options={[
                { value: "upload", label: "Upload documents", icon: "ri-upload-2-line", hint: "Certificates or transcripts; the answers are read from them" },
                { value: "manual", label: "Enter manually", icon: "ri-edit-line", hint: "Answer the questions yourself" },
              ]}
            />
            {academicMode === "upload" && academicReading ? statusLine("Reading the academic documents…", true) : null}
            {academicMode === "upload" && !academicDocuments.length ? statusLine("Upload the documents below; the questions appear, filled in, once they are read.") : null}
            {errorsShown && !academicShown ? <FieldMessage missingMarker>Upload academic documents or choose Enter manually.</FieldMessage> : null}
          </div>
        ) : null}
        {section.fields.some((field) => field.name === "english_type") ? (
          <div className="mb-4">
            <div className="mb-1 flex items-center gap-1.5">
              <p className={FORM_LABEL}>English test result</p>
              <InfoTip text="An IELTS, PTE, TOEFL or Cambridge result, or other accepted proof of English proficiency. Details that can be read fill the fields below; fill in any that could not be read." />
            </div>
            <ApplicationAttachmentField
              field={ENGLISH_UPLOAD_FIELD}
              documents={englishDocuments}
              disabled={readOnly || Boolean(documentBusy) || englishReading}
              busyDocumentId={documentBusy}
              onUpload={uploadEnglish}
              onPreview={previewAttachment}
              onExtract={extractAttachment}
              onDelete={deleteAttachment}
            />
            {englishNote ? statusLine(englishNote) : null}
          </div>
        ) : null}
        {hasVisa && !readOnly && !(visaMode === "upload" && visaRead) ? (
          <div className="mb-4">
            <p className={`${FORM_LABEL} mb-1`}>Add the visa by</p>
            <SegmentedControl<"upload" | "manual" | "none">
              label="How to add the visa"
              value={visaMode}
              onChange={chooseVisaMode}
              options={[
                { value: "upload", label: "Upload document", icon: "ri-upload-2-line", hint: "Details are read from the grant notice or VEVO record" },
                { value: "manual", label: "Enter manually", icon: "ri-edit-line", hint: "Type the four visa details" },
                { value: "none", label: "No Australian visa", icon: "ri-close-circle-line", hint: "The student does not hold one" },
              ]}
            />
            {visaMode === "upload" && !visaRead ? (
              <div className="fade-in mt-3">
                <ApplicationAttachmentField
                  field={VISA_UPLOAD_FIELD}
                  documents={visas}
                  disabled={Boolean(documentBusy) || visaReading}
                  busyDocumentId={documentBusy}
                  onUpload={uploadVisa}
                  onPreview={previewAttachment}
                  onExtract={extractAttachment}
                  onDelete={deleteAttachment}
                />
              </div>
            ) : null}
            {visaNote ? statusLine(visaNote) : null}
            {errorsShown && !visaMode ? <FieldMessage missingMarker>Choose how to add the visa, or select No Australian visa.</FieldMessage> : null}
          </div>
        ) : null}
        {hasVisa && visaMode === "upload" && visaRead ? (
          <div className="mb-4">
            <p className={`${FORM_LABEL} mb-1`}>{VISA_UPLOAD_FIELD.label}</p>
            <ApplicationAttachmentField
              field={VISA_UPLOAD_FIELD}
              documents={visas}
              disabled={readOnly || Boolean(documentBusy) || visaReading}
              busyDocumentId={documentBusy}
              onUpload={uploadVisa}
              onPreview={previewAttachment}
              onExtract={extractAttachment}
              onDelete={deleteVisa}
            />
            {visaNote ? statusLine(visaNote) : null}
          </div>
        ) : null}
        <div className="grid grid-cols-1 gap-x-4 gap-y-3 md:grid-cols-2">
          {section.fields
            .filter((field) => isConditionMet(field.showIf, values))
            .map((field) => renderField(field, errorsShown))}
        </div>
        {hasAcademic && qualifications.length > 0 ? (
          <div className="mt-4 border-t border-background-200 pt-3">
            <div className="mb-1 flex items-center gap-1.5">
              <p className={FORM_LABEL}>Qualifications read from documents</p>
              <InfoTip text="Removing an uploaded file removes only the qualifications read from it." />
            </div>
            <ul className="space-y-0.5">
              {qualifications.map((item, index) => (
                <li key={`${qualificationTitle(item)}-${index}`} className="truncate text-label text-foreground-700">
                  <span className="font-medium text-foreground-900">{qualificationTitle(item)}</span>
                  {qualificationDetail(item) ? <span> &middot; {qualificationDetail(item)}</span> : null}
                  {item.documentIds.length > 0 ? (
                    <span className="text-foreground-500"> (from {item.documentIds.map((id) => attachments.find((document) => document.id === id)?.filename ?? "a document").join(", ")})</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </>
    );
  };

  /** The step's longer help: its description when too long for one line, plus the notes the step config holds. */
  const stepHelp = (section: AppSection): { subtitle: string; tip: string } => {
    const description = section.description?.trim() ?? "";
    const notes = section.fields
      .filter((field) => field.type === "static" && field.description && isConditionMet(field.showIf, values) && !(contactFixed && STUDENT_CONTACT_FIELDS.has(field.name)))
      .map((field) => sentenceCase(field.description ?? ""));
    const short = description.length > 0 && description.length <= SUBTITLE_MAX;
    return { subtitle: short ? description : "", tip: [short ? "" : description, ...notes].filter(Boolean).join(" ") };
  };

  // Per step: applies, complete (by the Submit rules), and its one-line summary; per stage: done, needs details, current.
  const issuesBySection = sections.map((_, index) => (sectionShown(index) ? sectionIssues(index) : []));
  issuesRef.current = issuesBySection;
  const courseStepIndex = sections.findIndex((section) => section.fields.some((field) => field.name === COURSE_FIELD));
  const courseStepOpen = courseStepIndex >= 0 && (issuesBySection[courseStepIndex]?.length ?? 0) > 0;
  const snapshot: DraftValues = formRef.current ? collectFormValues(formRef.current) : {};
  const shownValue = (name: string) => {
    const raw = snapshot[name];
    const text = Array.isArray(raw) ? raw.filter(Boolean).join("; ") : String(raw ?? "").trim();
    return text ? summaryValue(name, text) : "";
  };
  const summaryOf = (index: number): string => {
    const groups = SECTION_SUMMARY[keys[index]];
    if (groups) return groups.map((group) => group.map(shownValue).filter(Boolean).join(" ")).filter(Boolean).join(", ");
    const files = sections[index].fields.filter((field) => field.type === "file").flatMap((field) => attachments.filter((document) => document.category === documentCategoryForField(field.name)));
    const answers = sections[index].fields.filter((field) => visibleField(field) && !LOCKED_AGENT_FIELDS.has(field.name)).map((field) => shownValue(field.name)).filter(Boolean).slice(0, 2);
    return [...(files.length ? [plural(files.length, "document")] : []), ...answers].join(", ");
  };
  const stageState = (index: number): StepState => {
    const list = stages[index].sections.filter(sectionShown);
    if (list.every((section) => issuesBySection[section].length === 0)) return "done";
    return touchedStages.has(index) || showErrors ? "issue" : "pending";
  };
  const navStages: NavStage[] = [
    ...stages.map((item, index): NavStage => ({
      key: item.id,
      title: item.title,
      state: index === stage ? "current" : stageState(index),
      sections: item.sections.filter(sectionShown).map((section) => ({
        index: section,
        key: keys[section],
        title: stepTitle(sections[section].title, section),
        state: issuesBySection[section].length === 0 ? "done" : marksShown(section) ? "issue" : "pending",
      })),
    })),
    { key: "review", title: "Review & submit", state: isReview ? "current" : "pending", sections: [], final: true },
  ];
  const stageOpen = isReview ? 0 : (stages[stage]?.sections ?? []).filter((index) => sectionShown(index) && issuesBySection[index].length > 0).length;

  const missingNow = isReview ? collectMissing().missing : [];
  // CARDS-IN-ORDER (owner, 2026-12-08: "you can't allow Next before finishing all warnings; once the user picks one Edit it should open the
  // second and so on till all warnings are finished"): the cards that still need something, in form order (the declaration is the
  // student's, on the sign page); Next waits for none, and Done on a card opens the next one that needs work.
  // rule-policy: technical cards-in-order 2026-12-08 owner (CARDS-IN-ORDER): the same checks Submit uses (sectionIssues); no configurable value.
  const openCards = one && !readOnly ? stages.flatMap((s) => s.sections).filter((index, i, all) => all.indexOf(index) === i && sectionShown(index) && !isDeclarationSection(index) && sectionIssues(index).length > 0) : [];
  const finishCard = (index: number) => {
    if (sectionIssues(index).length > 0) { setShowErrors(true); focusSection(index); return; }
    const next = openCards.find((other) => other !== index);
    if (next === undefined) { showOnePage("grid"); return; }
    if (formRef.current) setReviewValues(collectFormValues(formRef.current));
    void flushSave().catch(() => undefined);
    openSection(next);
  };
  const cardTitle = (index: number) => stepTitle(sections[index]?.title ?? "", index);
  const documentProblems = isReview ? sections.map((_, index) => documentProblem(index)) : [];
  const crossFieldProblems = isReview ? sections.map((_, index) => fieldProblems(index)) : [];
  // A submitted (read-only) application is not being filled in: no "still needs details" line under it.
  // The sign page says what still holds Sign and submit back (owner 2026-11-27: it was greyed out with no reason).
  const signBlocker = one && onePageView.kind === "sign" && studentSigns && !readOnly
    ? missingNow[0] ? `Still to fill in: ${missingNow[0]}${missingNow.length > 1 ? ` (and ${missingNow.length - 1} more)` : ""}`
      : documentProblems.find(Boolean) ? String(documentProblems.find(Boolean))
      : crossFieldProblems.flat()[0] ? crossFieldProblems.flat()[0].text
      : !consent.complete ? "Tick each declaration to agree to it."
      : !consent.signature ? "Draw your signature."
      : !consent.password.valid ? brandText("Create your Skyline password (below your signature) to sign.")
      : ""
    : "";
  // One-page edit of a step: name what it still needs (e.g. "Still needed: Mobile"), so an optional empty field is never taken for the reason.
  const editMissing = one && onePageView.kind === "edit" && !readOnly ? (issuesBySection[onePageView.index] ?? []) : [];
  const editMessage = editMissing.length ? `Still needed: ${editMissing.map((issue) => issue.label).slice(0, 2).join(", ")}${editMissing.length > 2 ? ` (and ${editMissing.length - 2} more)` : ""}` : "";
  // rule-policy: technical form-focus-missing 2026-12-08 owner (FORM-FOCUS-MISSING): the cursor and footer name the step's missing required answer, never an optional field; no configurable value.
  const footerMessage = editMessage || signBlocker || (stageOpen && !readOnly ? `${stageOpen === 1 ? "1 section still needs" : `${stageOpen} sections still need`} details` : "");
  const firstSubmit = canSubmitFrom(workflow, application.status);
  // Action required: whoever the backend allows (the student, the agent, staff) corrects the form and resubmits it from here.
  const resubmitHere = actionsFor(workflow, application.status, "applicant")
    .some((x) => x.kind === "resubmit" && (workflow.roles === null || x.roles === null || x.roles.some((role) => workflow.roles!.includes(role))));
  const canSubmitHere = firstSubmit || resubmitHere;
  const lastStage = stage >= reviewStage - 1;

  return (
    <form
      id={FORM_ID}
      ref={formRef}
      noValidate
      onChange={handleChange}
      onKeyDown={onFormKeyDown}
      className={`form-compact w-full scroll-mt-20 ${one ? "" : "mx-auto max-w-[960px]"}`}
    >
      <StepShell
        stages={navStages}
        current={stage}
        percent={progress.overall}
        status={saveIndicator()}
        notice={notice && notice.stage !== stage && !readOnly ? (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900" role="status" data-testid="stage-notice">
            <i className="ri-information-line text-base leading-none" aria-hidden="true" />
            <span>{stages[notice.stage]?.title}: {notice.count === 1 ? "1 section still needs" : `${notice.count} sections still need`} details. You can come back to it any time.</span>
            <button type="button" onClick={() => showStage(notice.stage)} className="cursor-pointer font-medium underline underline-offset-2 hover:text-amber-950">Go back</button>
            <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" className="ml-auto flex h-5 w-5 cursor-pointer items-center justify-center rounded hover:bg-amber-100"><i className="ri-close-line text-sm leading-none" aria-hidden="true" /></button>
          </p>
        ) : null}
        onSelectStage={(index) => (index === reviewStage ? openReview() : showStage(index))}
        onSelectSection={(index) => openSection(index)}
        hideNav={one}
        onPrevious={one ? (onePageView.kind === "grid" ? undefined : () => showOnePage("grid")) : () => showStage(stage - 1)}
        previousDisabled={one ? false : stage === 0}
        onSaveDraft={readOnly ? undefined : () => void flushSave().catch(() => undefined)}
        message={isReview && reviewBar ? (typeof reviewBar === "function" ? reviewBar(missingNow.length + documentProblems.filter(Boolean).length + crossFieldProblems.reduce((n, list) => n + list.length, 0)) : reviewBar) : footerMessage ? <FooterMessage>{footerMessage}</FooterMessage> : null}
        primary={
          one && onePageView.kind === "edit" ? (() => {
            const index = onePageView.index;
            const more = openCards.filter((other) => other !== index);
            return { label: sectionIssues(index).length ? "Done" : more.length ? `Done: next, ${cardTitle(more[0])}` : "Done", icon: more.length && !sectionIssues(index).length ? "ri-arrow-right-line" : "ri-check-line", testId: "section-done", onClick: () => finishCard(index) };
          })()
          : one && onePageView.kind === "grid" && onReviewDone ? { label: "Everything is correct, continue", icon: "ri-arrow-right-line", testId: "previous-data-continue",
            // Not until the course and start date are chosen (owner 2026-11-27): Edit on Course Information first.
            disabled: courseStepOpen,
            onClick: () => { void flushSave().catch(() => undefined).then(() => onReviewDone()); } }
          : one && onePageView.kind === "grid" ? (canSubmitHere && !readOnly && (studentSigns || !sentToStudent) ? (openCards.length
            ? { label: `Finish ${openCards.length} part${openCards.length === 1 ? "" : "s"} first: ${cardTitle(openCards[0])}`, icon: "ri-edit-line", testId: "one-page-next", onClick: () => { setShowErrors(true); openSection(openCards[0]); } }
            : { label: studentSigns ? "Next: sign" : "Next: send to the student", icon: "ri-arrow-right-line", testId: "one-page-next", onClick: () => showOnePage("sign") }) : null)
          : isReview
            // SWITCH-VIEW-READ-ONLY (owner 2026-12-02): an admin in Switch view as the student gets no Sign and submit button (the
            // signing card says the student signs in their own account).
            ? !readOnly && canSubmitHere && !(studentSigns && inSwitchView())
              ? {
                label: !studentSigns ? "Send to student to review and sign" : resubmitHere ? "Sign and resubmit" : "Sign and submit",
                icon: "ri-send-plane-line",
                onClick: () => void handleSubmit(),
                // The rule the submit always had (nothing missing, both confirmations), plus no wrong or unread document; the same for a resubmission.
                disabled: missingNow.length > 0 || (studentSigns && (!consent.complete || !consent.signature || !consent.password.valid)) || documentProblems.some(Boolean) || crossFieldProblems.some((list) => list.length > 0),
                busy: submitting,
                busyLabel: !studentSigns ? "Sending…" : resubmitHere ? "Resubmitting…" : "Submitting…",
                testId: "submit-application",
              }
              : null
            : {
              label: lastStage ? "Review" : "Next",
              icon: "ri-arrow-right-line",
              testId: "stage-next",
              onClick: nextStage,
            }
        }
      >
        {/* SIGN-BUTTON-AWAITING (owner 2026-12-22): "Submitted" only when it is: an unsigned one held by the consultant or the guardian says why on its strip. */}
        {readOnly && !isUnsignedStatus(application.status) ? (
          <p className="mb-3 flex items-center gap-1.5 text-xs text-foreground-600">
            <i className="ri-lock-line text-base leading-none" aria-hidden="true" />
            {auditAccess
              ? "Submitted, so the answers are locked. To change them, use Take action at the top and send it back for correction."
              : brandText("Submitted and read-only. Contact SLIT admissions if a correction is required.")}
          </p>
        ) : null}
        {documentMessage ? <p className="mb-3 text-xs text-foreground-500" role="status">{documentMessage}</p> : null}
        {saveState === "error" && saveError ? (
          <div className="mb-3">
            <PortalError message={saveError} onRetry={() => void enqueueSave()} />
          </div>
        ) : null}

        {isReview && !one ? (
          <div className={direction === "back" ? "step-in-back" : "step-in-forward"}>
            <ApplicationReview
              values={reviewValues ?? storedValues}
              courses={
                (((reviewValues ?? storedValues)[COURSE_FIELD] as string[] | undefined) ?? [])
              }
              sections={sections}
              application={application}
              qualifications={qualifications}
              agentName={agentName}
              agencyName={agencyName}
              consent={consent}
              onConsentChange={(patch) => setConsent((prev) => ({ ...prev, ...patch }))}
              onEditSection={(index) => openSection(index)}
              onJumpToField={(index, field) => openSection(index, field)}
              stages={stages}
              missing={missingNow}
              documentProblems={documentProblems}
              fieldProblems={crossFieldProblems}
              submitError={submitError}
              readOnly={readOnly}
              canSubmit={canSubmitHere}
              resubmit={resubmitHere}
              studentSigns={studentSigns}
            />
          </div>
        ) : null}
        {/* Keep controls mounted across navigation/review so snapshots and
            validation include every section and never discard earlier input. */}
        {/* Every step stays mounted, in stage order (snapshots and validation include all of them and never lose input); only
            the current stage's steps are shown. */}
        <div className="space-y-3">
          {stages.flatMap((item) => item.sections).map((index) => {
            const section = sections[index];
            const { subtitle, tip } = stepHelp(section);
            const shown = one ? sectionShown(index) && ((onePageView.kind === "edit" && onePageView.index === index) || (onePageView.kind === "sign" && studentSigns && (isDeclarationSection(index) || signFix.has(index)))) : !isReview && stageOf(index) === stage && sectionShown(index);
            const complete = issuesBySection[index].length === 0;
            const open = one || expanded.has(index) || !ready;
            return (
              <SectionCard
                key={index}
                id={`${FORM_ID}-step-${index}`}
                sectionKey={keys[index]}
                title={stepTitle(section.title, index)}
                tip={tip || undefined}
                subtitle={subtitle || undefined}
                shown={shown}
                expanded={open}
                complete={complete}
                summary={open ? undefined : summaryOf(index)}
                direction={direction}
                onToggle={(next) => (next ? openSection(index) : setExpanded((prev) => { const out = new Set(prev); out.delete(index); return out; }))}
                note={!readOnly && section.fields.some((field) => visibleField(field) && field.type !== "file" && !(field.name in fixedValues()) && isAutoFilled(field.name)) ? (
                  <p className="flex items-center gap-1.5 text-xs text-foreground-500">
                    <span className="h-1.5 w-1.5 rounded-full bg-foreground-400" aria-hidden="true" />
                    Auto-filled from your document. Click any field to edit.
                  </p>
                ) : null}
              >
                {renderSectionBody(section, index)}
              </SectionCard>
            );
          })}
        </div>
        {one && onePageView.kind !== "edit" ? (
          <div data-testid={onePageView.kind === "grid" ? "one-page-cards" : "one-page-sign"}>
            <ApplicationReview
              tiles={onePageView.kind === "grid"}
              values={reviewValues ?? storedValues}
              courses={(((reviewValues ?? storedValues)[COURSE_FIELD] as string[] | undefined) ?? [])}
              sections={sections}
              application={application}
              qualifications={qualifications}
              agentName={agentName}
              agencyName={agencyName}
              consent={consent}
              onConsentChange={(patch) => setConsent((prev) => ({ ...prev, ...patch }))}
              onEditSection={(index) => openSection(index)}
              onJumpToField={(index, field) => openSection(index, field)}
              stages={stages}
              missing={missingNow}
              documentProblems={documentProblems}
              fieldProblems={crossFieldProblems}
              submitError={submitError}
              readOnly={readOnly}
              canSubmit={canSubmitHere}
              resubmit={resubmitHere}
              studentSigns={studentSigns}
              openWhenLocked={auditAccess ? ["usi_number"] : []}
              onePage
            />
          </div>
        ) : null}
      </StepShell>

      <Toast message={toast.message} onDismiss={toast.dismiss} />
    </form>
  );
}

export function ApplicationWorkspaceSkeleton() {
  return <div className="rounded-card border border-background-200 bg-background-50 p-6"><LoadingState variant="panel" rows={5} label="Loading the form" /></div>;
}
