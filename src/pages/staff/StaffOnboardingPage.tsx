import { brandText, rtoZone } from "@/lib/brandText";
import AddedFields from "@/components/shared/wizard/AddedFieldInput";
import { staffFormAsked, staffFormStep, staffFormValues } from "@/lib/staffForm";
import { answerProblem, answerText } from "../../../supabase/functions/_shared/document-form";
import { sizeAwareQueue } from "@/lib/uploadQueue";
import ContractSigner, { type ContractSignState } from "@/components/signing/ContractSigner";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { Button } from "@/pages/admin/components/ui";
import { PhoneInput } from "@/components/feature/applicationInputs";
import AddressFields from "@/components/shared/wizard/AddressFields";
import AddressSearch, { type AddressPick } from "@/components/shared/wizard/AddressSearch";
import { DocumentChecklist, DocumentWizard, type DocumentAdapter, type WizardDocument } from "@/components/shared/wizard/DocumentWizard";
import EmergencyContactFields from "@/components/shared/wizard/EmergencyContactFields";
import { FieldError, WIZARD_INPUT, WizardLabel, WizardTextField } from "@/components/shared/wizard/fields";
import { EditSectionButton, ReviewCard, ReviewMissing } from "@/components/shared/wizard/ReviewParts";
import FinalButton from "@/components/hr/FinalButton";
import WizardShell, { WIZARD_PRIMARY_CLASS, WizardBackButton, WizardNotice } from "@/components/shared/wizard/WizardShell";
import WizardStepper from "@/components/shared/wizard/WizardStepper";
import { STAFF_WIZARD_STEPS, type WizardExtractionState } from "@/pages/agency/lib/wizardConfig";
import type { StaffDocument } from "@/lib/staffApi";
import EmailCodeGate from "./components/EmailCodeGate";
import BulkDocumentUpload from "@/pages/agency/components/BulkDocumentUpload";
import { guessDocumentType } from "@/pages/agency/lib/bulkDocuments";
import type { PendingUpload } from "@/pages/agency/lib/wizardConfig";
import { FieldError as SaveError, LinkInvalidError, accountLink, myOfferApi, newPasswordProblem, offerApiForLink, onboarding, pendingAccountLink, takeLinkToken, type OnboardingView } from "@/lib/staffOnboardingApi";
import { supabase } from "@/pages/admin/lib/supabase";
import { PREFILL_SOURCE, STAFF_WIZARD, detailsOf, staffWizardSteps, isBeingRead, licenceGaveAddress, prefillNote, prefillValue, stepComplete, stepFields, wizardProblems, type PrefillField, type StaffWizardStepId } from "@/lib/staffOnboardingWizard";
import { STAFF_DOC_LABEL, staffDocKinds, todayIso, type StaffDocCategory } from "@/lib/staffStatus";
import { formatPhone } from "../../../supabase/functions/_shared/validation/identifiers";
import { JOB_TYPE_LABEL, PAY_TYPE_LABEL } from "../../../supabase/functions/_shared/hr-template";
import { bankIsBlank, bankProblems, bsbBank, formatBsb, type Address, type BankDetails, type BankProblems } from "../../../supabase/functions/_shared/validation/person";
import {
  TAX_RESIDENCY, TAX_RESIDENCY_LABEL, normalizeStaffField, staffDateOfBirthRange, staffFieldProblem, staffProblems,
  type StaffDetails, type StaffField, type StaffTextField,
} from "../../../supabase/functions/_shared/validation/staff-onboarding";
import DatePicker from "@/components/ui/DatePicker";
import SignatureInput from "@/components/signing/SignatureInput";

/** UPLOAD-ONE-BIG: every document upload from this page goes through one queue (a big file alone). */
const staffUploads = sizeAwareQueue(2);

/**
 * /staff/onboard#t=<token>: a new staff member's onboarding wizard, opened from the emailed link. No login; the link is the
 * credential and the staff-onboarding function re-checks it on every call. A "documents" link runs the wizard until Submit; a
 * "reupload" link only replaces the documents an administrator rejected; a used link is read-only.
 * The page sends no Referer (meta tag here; the host also sends Referrer-Policy: no-referrer).
 *
 * The wizard is built from the SAME components as the student "Add New Form" wizard (src/components/shared/wizard: the shell, the
 * step pills, the upload screen, the phone field, the emergency contact, the review cards) and checks what is typed with the
 * SAME rules (supabase/functions/_shared/validation), which the function and the database repeat:
 *   1 Documents: upload first (drag and drop, phone camera); which ones are required follows the citizenship answer.
 *   2 Check details: what the documents told us, each with where it came from; anything unread or not matching is marked.
 *   3 Personal details: mobile, address (unless the licence gave it) and an emergency contact.
 *   4 Bank details: saved encrypted; shown back masked. Never kept in the browser.
 *   5 Tax (XERO-BANK-TAX, 2026-12-28): resident for tax, tax-free threshold and study loan. The tax file number is never asked for
 *     here: HR gives it to the payroll system. Super stays with HR.
 *   6 Review and submit: everything on one page with an Edit button per section; Submit only when nothing is missing.
 * Details save by themselves a moment after typing; only valid values are sent.
 */

const EXTRACTION: Record<StaffDocument["extractionStatus"], WizardExtractionState> = { pending: "queued", processing: "processing", done: "done", no_fields: "empty", failed: "failed", unavailable: "empty" };
const ALERT = "rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-900";
type SaveState = "idle" | "saving" | "saved" | "error";
const DEBOUNCE_MS = 1000;
const STEP_KEY = "skyline.staff-wizard-step";

function useNoReferrer() {
  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "referrer";
    meta.content = "no-referrer";
    document.head.appendChild(meta);
    return () => { meta.remove(); };
  }, []);
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background-100 px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-4xl">{children}</div>
    </div>
  );
}

export default function StaffOnboardingPage() {
  useNoReferrer();
  const [token] = useState(() => takeLinkToken("onboard"));
  const [view, setView] = useState<OnboardingView | null>(null);
  const [invalid, setInvalid] = useState(!token);
  const [error, setError] = useState("");

  const handle = useCallback((e: unknown) => {
    if (e instanceof LinkInvalidError) { setInvalid(true); return; }
    setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }, []);

  useEffect(() => { if (token) void onboarding.open(token).then(setView, handle); }, [token, handle]);

  // While a document is being read, look again every few seconds (at most two minutes).
  const polls = useRef(0);
  const reading = view?.documents.some(isBeingRead) ?? false;
  useEffect(() => {
    if (!reading || !token) { polls.current = 0; return; }
    if (polls.current >= 40) return;
    const timer = window.setTimeout(() => { polls.current += 1; void onboarding.open(token).then(setView, () => undefined); }, 3000);
    return () => window.clearTimeout(timer);
  }, [reading, view, token]);

  if (invalid) {
    return (
      <Shell>
        <section className="rounded-card border border-background-200 bg-background-50 p-6" data-testid="staff-link-invalid">
          <h1 className="font-heading text-xl font-bold text-foreground-950">This link cannot be used</h1>
          <p className="mt-2 text-sm text-foreground-700">The link has expired, was replaced by a newer one, or is not valid. Please contact us and we will send you a new link.</p>
        </section>
      </Shell>
    );
  }
  if (!view) return <Shell>{error ? <p role="alert" className={ALERT}>{error}</p> : <LoadingState variant="panel" label="Opening your application" />}</Shell>;

  if (!view.readOnly && view.mode !== "reupload") {
    return (
      <Shell>
        {error ? <p role="alert" className={`mb-3 ${ALERT}`}>{error}</p> : null}
        <EmailCodeGate token={token} />
        <Wizard view={view} token={token!} onChange={setView} onError={handle} />
      </Shell>
    );
  }
  const name = [view.profile.first_name, view.profile.last_name].filter(Boolean).join(" ");
  return (
    <Shell>
      <h1 className="font-heading text-2xl font-bold text-foreground-950">{name ? `Welcome, ${view.profile.first_name}` : "Your staff application"}</h1>
      <p className="mt-1 text-sm text-foreground-600">{view.readOnly ? "Thank you. This is what you sent us." : `This private link works until ${new Date(view.expiresAt).toLocaleDateString("en-AU", { timeZone: rtoZone() })}.`}</p>
      {error ? <p role="alert" className={`mt-3 ${ALERT}`}>{error}</p> : null}
      <div className="mt-4"><EmailCodeGate token={token} /></div>
      <div className="mt-6">
        {view.readOnly ? <Submitted view={view} token={token!} onChange={setView} onError={handle} /> : <Reupload view={view} token={token!} onChange={setView} onError={handle} />}
      </div>
    </Shell>
  );
}

/* ----------------------------------------------------------------- documents through the link */

const toWizardDocument = (d: StaffDocument): WizardDocument => ({
  id: d.id, category: d.category, filename: d.filename, fileSize: d.fileSize, storagePath: d.storagePath,
  extraction: EXTRACTION[d.extractionStatus], error: d.extractionError ?? undefined, extracted: d.extracted,
  expiryDate: d.expiryDate, status: d.status, reviewNote: d.reviewNote,
});

function linkAdapter(token: string, onChange: (v: OnboardingView) => void): DocumentAdapter {
  return {
    // UPLOAD-ONE-BIG: two small files at a time, a big one (3 MB or more) alone.
    upload: async (kind, file, expiryDate, replaces, onProgress) => { onChange(await staffUploads(file.size, () => onboarding.upload(token, kind.category as StaffDocCategory, file, expiryDate, replaces, onProgress))); },
    remove: async (doc) => { onChange(await onboarding.remove(token, doc.id)); },
    signedUrl: (doc) => onboarding.viewUrl(token, doc.id),
    setExpiry: async (doc, expiryDate) => { onChange(await onboarding.setExpiry(token, doc.id, expiryDate)); },
    extract: async (doc) => { onChange(await onboarding.extract(token, doc.id)); },
  };
}

interface Props { view: OnboardingView; token: string; onChange: (v: OnboardingView) => void; onError: (e: unknown) => void }

function Checklist({ view, token, onChange, canReupload }: Omit<Props, "onError"> & { canReupload: boolean }) {
  return <DocumentChecklist kinds={staffDocKinds(view.profile.is_australian_citizen, view.documents)} documents={view.documents.map(toWizardDocument)}
    adapter={linkAdapter(token, onChange)} canReupload={canReupload} testIdPrefix="staff" />;
}

function Submitted({ view, token, onChange }: Props) {
  return (
    <section className="rounded-card border border-background-200 bg-background-50 p-5" data-testid="staff-onboard-submitted">
      <h2 className="font-heading text-base font-bold text-foreground-950">Thank you</h2>
      <p className="mt-1 text-sm text-foreground-700">We have your details and documents. An administrator will review them and contact you by email.</p>
      <h3 className="mb-2 mt-5 font-heading text-sm font-bold text-foreground-950">Your documents</h3>
      <Checklist view={view} token={token} onChange={onChange} canReupload={false} />
    </section>
  );
}

function Reupload({ view, token, onChange, onError }: Props) {
  const [busy, setBusy] = useState(false);
  const rejected = view.documents.filter((d) => d.status === "rejected").length;
  const submit = async () => { setBusy(true); try { onChange(await onboarding.submit(token)); } catch (e) { onError(e); } finally { setBusy(false); } };
  return (
    <section className="rounded-card border border-background-200 bg-background-50 p-5">
      <p className={ALERT} role="status">{rejected ? `Please upload ${rejected === 1 ? "a new file for the document" : `new files for the ${rejected} documents`} marked below. The administrator's note says what to fix.` : "Thank you. Send the new files to us when you are ready."}</p>
      <div className="mt-4"><Checklist view={view} token={token} onChange={onChange} canReupload /></div>
      <Button type="button" className="mt-5" onClick={() => void submit()} disabled={busy || rejected > 0} data-testid="staff-reupload-submit">{busy ? "Sending…" : "Send the new files"}</Button>
    </section>
  );
}

/* ----------------------------------------------------------------- the wizard */

function Choice({ selected, onClick, title, text, testId }: { selected: boolean; onClick: () => void; title: string; text?: string; testId: string }) {
  return (
    <button type="button" role="radio" aria-checked={selected} data-testid={testId} onClick={onClick}
      className={`flex w-full cursor-pointer items-start gap-3 rounded-lg border p-3.5 text-left ${selected ? "border-primary-500 bg-primary-50 ring-1 ring-primary-500" : "border-background-300 bg-background-50 hover:border-primary-300"}`}>
      <span><span className="block font-heading text-sm font-bold text-foreground-950">{title}</span>{text ? <span className="block text-xs text-foreground-600">{text}</span> : null}</span>
    </button>
  );
}

function StepHeading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div>
      <h3 className="font-heading text-base font-semibold text-foreground-950">{title}</h3>
      <p className="mt-1 text-sm text-foreground-600">{subtitle}</p>
    </div>
  );
}

/** The note under a pre-filled field: where the value came from, or what to check. */
function SourceNote({ field, value, documents, onUse }: { field: PrefillField; value: string; documents: StaffDocument[]; onUse?: (suggestion: string) => void }) {
  const note = prefillNote(field, value, documents);
  if (!note) return null;
  if (note.kind === "reading") return <p className="mt-1 flex items-center gap-1.5 text-xs text-foreground-500" data-source={note.kind}><i className="ri-loader-4-line animate-spin" aria-hidden="true" />{note.text}</p>;
  // PASSPORT-FILL (owner 2026-12-09: "don't show these error messages"): blank fields are filled from the document; a value the
  // person typed differently, or something not read, shows no warning (the admin checks the documents).
  if (note.kind === "differs" || note.kind === "unread") return null;
  if (note.kind === "match") return <p className="mt-1 flex items-center gap-1.5 text-xs font-medium text-accent-800" data-source={note.kind} data-testid={`staff-source-${field}`}><i className="ri-file-shield-2-line" aria-hidden="true" />{note.text}</p>;
  return (
    <div className={`mt-1.5 rounded-md border px-2.5 py-1.5 text-xs ${note.kind === "expired" ? "border-red-200 bg-red-50 text-red-800" : "border-amber-200 bg-amber-50 text-amber-900"}`} role="status" data-source={note.kind} data-testid={`staff-source-${field}`}>
      <p className="flex items-start gap-1.5"><i className="ri-error-warning-line mt-px" aria-hidden="true" />{note.text}</p>
      {note.suggestion && onUse ? (
        <button type="button" onClick={() => onUse(note.suggestion!)} className="mt-1 cursor-pointer font-semibold underline" data-testid={`staff-use-${field}`}>Use what the document shows</button>
      ) : null}
    </div>
  );
}

/** STAFF-BULK-SAME: which staff document a file name suggests (the student's guess, plus the void cheque). */
const staffGuess = (name: string): string => /cheque|check|bank ?letter/i.test(name) ? "cheque" : guessDocumentType(name);

const readStep = (): number => { try { const n = Number(window.sessionStorage.getItem(STEP_KEY)); return Number.isInteger(n) && n >= 0 && n <= STAFF_WIZARD.length ? n : 0; } catch { return 0; } };
const row = (label: string, value: ReactNode) => (
  <div key={label} className="flex justify-between gap-3 text-sm"><dt className="shrink-0 text-foreground-500">{label}</dt><dd className="min-w-0 break-words text-right font-medium text-foreground-900">{value || "—"}</dd></div>
);
const showDate = (iso: string | null | undefined) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString() : "");
const EMPTY_BANK: BankDetails = { accountName: "", bsb: "", accountNumber: "" };

function Wizard({ view, token, onChange, onError }: Props) {
  const [step, setStep] = useState(readStep);
  // UPLOAD-ALL (owner 2026-12-09): every document type on one screen; true while a file is still uploading.
  const [uploadingDocs, setUploadingDocs] = useState(false);
  // STAFF-BULK-SAME (owner 2026-12-09: "pick the same UI as the student"): the student's bulk upload screen (BulkDocumentUpload) with
  // the staff documents; each file is sorted by its name (document-classify serves students only) or the person says what it is, as on
  // the student's screen when scanning is unavailable; the upload checks the file is that document and reads it.
  // rule-policy: technical staff-bulk-same 2026-12-09 owner (STAFF-BULK-SAME): the student's bulk upload screen on the staff link; the checks are unchanged. No configurable value.
  const [pending, setPending] = useState<PendingUpload[]>([]);
  const passportUpload = useRef<Promise<void>>(Promise.resolve());
  const [bulkProblem, setBulkProblem] = useState<Record<string, string>>({});
  const uploadingAll = pending.some((p) => !p.error);
  // BULK-SCAN-NO-CONTINUE (owner 2026-12-21: "don't allow continue while scanning is going on"): Continue waits for every reading;
  // only a document whose reading calls all failed (three tries) lets the person go on and type the details.
  const [gaveUp, setGaveUp] = useState<ReadonlySet<string>>(() => new Set());
  const beingRead = view.documents.filter((d) => isBeingRead(d));
  const readingStalled = beingRead.length > 0 && beingRead.every((d) => gaveUp.has(d.id));
  const [details, setDetails] = useState<StaffDetails>(() => detailsOf(view.profile as unknown as Record<string, unknown>));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [save, setSave] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState("");
  const [submitError, setSubmitError] = useState("");
  // STUDIO-FORMS-REST: the questions SLIT added in Document Studio, saved apart from the person's details
  const [extra, setExtra] = useState<Record<string, string>>(() => ({ ...(view.form?.answers ?? {}) }));
  const [extraErrors, setExtraErrors] = useState<Record<string, string>>({});
  const extraLatest = useRef(extra);
  const extraDirty = useRef(new Set<string>());
  const extraTimer = useRef<number | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);
  const [bank, setBank] = useState<BankDetails>(EMPTY_BANK);
  const [bankErrors, setBankErrors] = useState<BankProblems>({});
  const [changingBank, setChangingBank] = useState(false);
  const [savingBank, setSavingBank] = useState(false);
  const [expiryError, setExpiryError] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  const [changingAddress, setChangingAddress] = useState(false);
  // BULK-SCAN-NO-CONTINUE (owner 2026-12-21): Continue waits while the upload screen scans, uploads or reads files.
  const [bulkHolding, setBulkHolding] = useState(false);
  // OFFER-SIGN-LAST: with an offer waiting (Offer sent), the last screen signs the offer and submits the documents together.
  const signsOffer = view.status === "offer_sent";
  const [signName, setSignName] = useState(() => [view.profile.first_name, view.profile.last_name].filter(Boolean).join(" "));
  const [signAgreed, setSignAgreed] = useState(false);
  const [signImage, setSignImage] = useState<string | null>(null);
  const [consentText, setConsentText] = useState("");
  // STAFF-PASSWORD-AFTER-WIZARD (owner 2026-12-21): opened from the sign-in link, the person has no password yet; it is chosen
  // here, on the last screen, then they are signed in and the offer is signed with that login.
  const [links] = useState(pendingAccountLink);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => { void supabase.auth.getSession().then(({ data }) => setSignedIn(Boolean(data.session))); }, []);
  const needsPassword = Boolean(links.account) && signedIn === false;
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const offerApi = links.offer && !signedIn ? offerApiForLink(links.offer) : myOfferApi;
  useEffect(() => {
    if (!signsOffer || signedIn === null) return;
    void offerApi.open().then((r) => setConsentText(r.consent), () => setConsentText(""));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signsOffer, signedIn]);
  // OFFER-SHOWN-TO-SIGN (owner 2026-12-21: "without seeing the offer letter no one can sign"): the letter shows on the sign step.
  const [offerPdf, setOfferPdf] = useState("");
  const [offerPdfError, setOfferPdfError] = useState("");
  const loadOfferPdf = () => { setOfferPdfError(""); void offerApi.viewUrl("offer").then(setOfferPdf, (e: unknown) => setOfferPdfError(e instanceof Error ? e.message : "The offer letter could not be opened.")); };
  useEffect(() => {
    if (signsOffer && signedIn !== null) loadOfferPdf();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once the sign-in state is known
  }, [signsOffer, signedIn]);
  const openOffer = async () => {
    try { window.open(await offerApi.viewUrl("offer"), "_blank", "noopener"); }
    catch (e) { setSubmitError(e instanceof Error ? e.message : "The offer letter could not be opened."); }
  };
  const latest = useRef(details);
  const dirty = useRef(new Set<StaffField>());
  /** Answers on their way to the server: the reply to an earlier save still holds the old answer, which must not come back into the form. */
  const sending = useRef(new Map<StaffField, number>());
  const timer = useRef<number | undefined>(undefined);
  const top = useRef<HTMLDivElement>(null);

  // STAFF-SIGN-FIRST (owner 2026-12-21): with an offer waiting, signing it is the first step.
  const steps = staffWizardSteps(signsOffer);
  const current = steps[Math.min(step, steps.length - 1)];
  // SIGN-INSIDE-CONTRACT: a contract with initials boxes also needs the initials on every page.
  // SIGN-LIKE-DOCUSIGN: the person initials and signs on the contract itself; the adopted name and signature are the ones recorded.
  const [initialsState, setInitialsState] = useState<ContractSignState>({ needed: false, initials: "", complete: true, name: "", signature: null });
  const onContract = (s: ContractSignState) => { setInitialsState(s); if (s.needed) { if (s.name) setSignName(s.name); setSignImage(s.signature); } };
  const signReady = Boolean(signName.trim() && signImage && signAgreed && initialsState.complete);
  const citizen = details.is_australian_citizen;
  const documents = view.documents;
  const askedNow = useMemo(() => staffFormAsked(view.form, details, extra), [view.form, details, extra]);
  const problems = useMemo(() => [...wizardProblems(details, documents, Boolean(view.bank)),
    ...askedNow.filter((x) => x.problem).map((x) => ({ step: staffFormStep(x.field) as StaffWizardStepId, text: `${x.field.label}: ${x.problem}` }))], [details, documents, view.bank, askedNow]);
  // The address sits with the other pre-filled details when an Australian licence gave it; otherwise it is typed on Personal details.
  const addressFromLicence = licenceGaveAddress(documents);

  // STAFF-CODES-OWN-REQUEST (owner 2026-12-21: "we need to store his course and units which he can teach"): each academic record is read
  // for its training codes in its own call (three at a time), which waits for the result; one left "processing" by an earlier page is
  // asked again once. The codes then link the courses and are kept for courses added later.
  // rule-policy: technical staff-codes-own-request 2026-12-21 owner: which documents the page asks to read, and how many at once; no configurable value.
  const asked = useRef<Map<string, number>>(new Map());
  const inFlight = useRef<Set<string>>(new Set());
  const reading = useRef(0);
  const [readTick, setReadTick] = useState(0);
  useEffect(() => {
    // STAFF-READ-IN-REQUEST (owner 2026-12-21): every document waiting to be read, not only academic records; a call that fails
    // (network, timeout) is asked again, at most three times in all.
    // rule-policy: technical staff-read-in-request 2026-12-21 owner: documents waiting or stuck are asked, at most three tries; no configurable value.
    const waiting = documents.filter((d) => (d.extractionStatus === "pending" || d.extractionStatus === "processing") && (asked.current.get(d.id) ?? 0) < 3 && !inFlight.current.has(d.id));
    for (const d of waiting) {
      if (reading.current >= 3) break;
      asked.current.set(d.id, (asked.current.get(d.id) ?? 0) + 1);
      inFlight.current.add(d.id);
      reading.current += 1;
      void onboarding.extract(token, d.id).then((v) => { asked.current.set(d.id, 3); onChange(v); },
        () => { if ((asked.current.get(d.id) ?? 0) >= 3) setGaveUp((prev) => new Set(prev).add(d.id)); })
        .finally(() => { reading.current -= 1; inFlight.current.delete(d.id); setReadTick((n) => n + 1); });
    }
  }, [documents, token, onChange, readTick]);

  useEffect(() => { try { window.sessionStorage.setItem(STEP_KEY, String(step)); } catch { /* storage unavailable */ } }, [step]);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    top.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [step]);

  // Reading a document fills EMPTY details on the server: take those in without overwriting what the person is typing.
  const served = useMemo(() => detailsOf(view.profile as unknown as Record<string, unknown>), [view.profile]);
  useEffect(() => {
    setDetails((prev) => {
      let next = prev;
      for (const key of Object.keys(served) as StaffField[]) {
        if (key === "is_australian_citizen" || dirty.current.has(key) || sending.current.has(key)) continue;
        if (!prev[key] && served[key]) next = { ...next, [key]: served[key] };
      }
      latest.current = next;
      return next;
    });
  }, [served]);

  // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the questions SLIT added to the staff registration form (fixed rules STUDIO-FORMS-REST); no configurable value.
  const flushExtra = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(extraTimer.current);
    const keys = [...extraDirty.current];
    if (!keys.length) return true;
    extraDirty.current = new Set();
    setSave("saving"); setSaveError("");
    try { onChange(await onboarding.saveAnswers(token, Object.fromEntries(keys.map((k) => [k, extraLatest.current[k] ?? ""])))); setSave("saved"); return true; }
    catch (e) {
      if (e instanceof LinkInvalidError) { onError(e); return false; }
      for (const k of keys) extraDirty.current.add(k);
      setSaveError(e instanceof Error ? e.message : "Your answers could not be saved."); setSave("error");
      return false;
    }
  }, [onChange, onError, token]);
  const answer = useCallback((key: string, value: string) => {
    extraLatest.current = { ...extraLatest.current, [key]: value };
    setExtra(extraLatest.current); setSave("idle");
    const field = view.form?.added.find((f) => f.key === key);
    // an empty answer may be saved as a draft; it is asked for when the step is left
    const why = field && value.trim() ? answerProblem(field, value) : "";
    setExtraErrors((prev) => ({ ...prev, [key]: why }));
    window.clearTimeout(extraTimer.current);
    if (why) { extraDirty.current.delete(key); return; }
    extraDirty.current.add(key);
    extraTimer.current = window.setTimeout(() => { void flushExtra(); }, DEBOUNCE_MS);
  }, [flushExtra, view.form]);
  useEffect(() => () => window.clearTimeout(extraTimer.current), []);
  const flush = useCallback(async (): Promise<boolean> => {
    if (!(await flushExtra())) return false;
    window.clearTimeout(timer.current);
    const fields = [...dirty.current];
    if (!fields.length) return true;
    dirty.current = new Set();
    const now = latest.current;
    const patch: Record<string, string | boolean | null> = {};
    for (const field of fields) patch[field] = field === "is_australian_citizen" ? now.is_australian_citizen : normalizeStaffField(field as StaffTextField, now);
    for (const field of fields) sending.current.set(field, (sending.current.get(field) ?? 0) + 1);
    setSave("saving"); setSaveError("");
    try { onChange(await onboarding.save(token, patch)); setSave("saved"); return true; }
    catch (e) {
      if (e instanceof LinkInvalidError) { onError(e); return false; }
      const field = e instanceof SaveError ? e.field : undefined;
      const message = e instanceof Error ? e.message : "Your changes could not be saved.";
      // A refused field is shown on that field and not sent again until it is changed; the rest is kept for the next save.
      for (const other of fields) if (other !== field) dirty.current.add(other);
      if (field) setErrors((prev) => ({ ...prev, [field]: message })); else setSaveError(message);
      setSave("error");
      return false;
    }
    finally { for (const field of fields) { const left = (sending.current.get(field) ?? 1) - 1; if (left > 0) sending.current.set(field, left); else sending.current.delete(field); } }
  }, [flushExtra, onChange, onError, token]);

  /** A change to one field: checked at once (as a draft), and saved a moment later when it is valid. */
  const edit = useCallback((field: StaffField, value: string | boolean | null, now = false) => {
    const next = { ...latest.current, [field]: value } as StaffDetails;
    latest.current = next;
    setDetails(next);
    const problem = staffFieldProblem(field, next, false);
    setErrors((prev) => ({ ...prev, [field]: problem }));
    setSave("idle");
    window.clearTimeout(timer.current);
    if (problem) { dirty.current.delete(field); return; }
    dirty.current.add(field);
    if (now) void flush(); else timer.current = window.setTimeout(() => { void flush(); }, DEBOUNCE_MS);
  }, [flush]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  // Australia is assumed until the person says otherwise (staff work in Australia); it is saved like any other answer.
  useEffect(() => { if ((current.id === "personal" || current.id === "prefill") && !latest.current.address_country) edit("address_country", "Australia"); }, [current.id, edit]);

  const indexOf = (id: StaffWizardStepId) => steps.findIndex((s) => s.id === id);

  /** Everything this step needs, shown on its fields. True when the step may be left forwards. */
  const checkStep = (id: StaffWizardStepId): boolean => {
    if (id === "documents" || id === "prefill" || id === "personal" || id === "tax") {
      const fields = stepFields(id, addressFromLicence);
      const found = staffProblems(latest.current, fields, true);
      setErrors((prev) => { const next = { ...prev }; for (const field of fields) next[field] = ""; for (const p of found) next[p.field] = p.message; return next; });
      const others = wizardProblems(latest.current, documents, Boolean(view.bank)).filter((p) => p.step === id && !p.field);
      setNotice(others[0]?.text ?? "");
      // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the questions SLIT added to the staff registration form (fixed rules STUDIO-FORMS-REST); no configurable value.
      const wrong = staffFormAsked(view.form, latest.current, extraLatest.current).filter((x) => staffFormStep(x.field) === id && x.problem);
      setExtraErrors((prev) => ({ ...prev, ...Object.fromEntries(wrong.map((x) => [x.field.key, x.problem])) }));
      return found.length === 0 && others.length === 0 && wrong.length === 0;
    }
    return true;
  };

  const saveBank = async (): Promise<boolean> => {
    if (view.bank && !changingBank) return true;
    const found = bankProblems(bank);
    setBankErrors(found);
    if (Object.keys(found).length) return false;
    setSavingBank(true); setSaveError("");
    try {
      onChange(await onboarding.saveBank(token, { ...bank, bankName: bsbBank(bank.bsb) }));
      // The numbers are not kept in the page once they are saved; they come back masked.
      setBank(EMPTY_BANK); setChangingBank(false);
      return true;
    } catch (e) {
      if (e instanceof LinkInvalidError) { onError(e); return false; }
      const field = e instanceof SaveError ? e.field : undefined;
      const message = e instanceof Error ? e.message : "Your bank details could not be saved.";
      if (field === "accountName" || field === "bsb" || field === "accountNumber") setBankErrors({ [field]: message }); else setSaveError(message);
      return false;
    } finally { setSavingBank(false); }
  };

  const goTo = async (index: number) => {
    const target = Math.max(0, Math.min(index, steps.length - 1));
    setNotice("");
    if (!(await flush())) return;
    if (target <= step) { setStep(target); return; }
    // Forwards: every step on the way must be complete (its problems are shown where the person is stopped).
    for (let i = step; i < target; i += 1) {
      const id = steps[i].id;
      if (id === "sign") { if (!signReady) { setNotice((initialsState.complete ? "Type your full name, type or draw your signature and tick the box to sign the offer." : "Click each yellow tag on the contract to initial every page and sign it, then tick the box.")); setStep(i); return; } continue; }
      if (id === "bank" ? !(await saveBank()) : !checkStep(id) || (id === "prefill" && (changingBank || (!view.bank && !bankIsBlank(bank))) && !(await saveBank()))) { setStep(i); return; }
    }
    setStep(target);
  };

  const submit = async () => {
    setSubmitError("");
    if (signsOffer && !signReady) { setNotice((initialsState.complete ? "Type your full name, type or draw your signature and tick the box to sign the offer." : "Click each yellow tag on the contract to initial every page and sign it, then tick the box.")); setStep(indexOf("sign")); return; }
    if (needsPassword) { const problem = newPasswordProblem(password, confirmPassword); if (problem) { setSubmitError(problem); return; } }
    if (!(await flush())) return;
    setSubmitting(true);
    try {
      if (needsPassword && links.account) {
        // The password first (the sign-in link is used up), then the login signs the offer below.
        const email = await accountLink.setup(links.account, password);
        accountLink.forget();
        const { error } = await supabase.auth.signInWithPassword({ email: email || String(view.profile.email ?? ""), password });
        if (error) throw new Error("Your password was saved, but signing in failed. Sign in with it to finish.");
        setSignedIn(true);
      }
      const sent = await onboarding.submit(token);
      try { window.sessionStorage.removeItem(STEP_KEY); } catch { /* storage unavailable */ }
      if (signsOffer) {
        // The documents are in; now the offer is signed (the server refuses a signature before the documents).
        try { await myOfferApi.sign(signName.trim(), signImage, initialsState.needed ? initialsState.initials : null); }
        catch (e) {
          setSubmitError(`Your details and documents were sent, but the offer could not be signed: ${e instanceof Error ? e.message : "please try again"}. Sign it from My HR.`);
          window.setTimeout(() => window.location.assign("/staff"), 4000);
          return;
        }
        window.location.assign("/staff");
        return;
      }
      onChange(sent);
    }
    catch (e) { if (e instanceof LinkInvalidError) onError(e); else setSubmitError(e instanceof Error ? e.message : "Your details could not be sent."); }
    finally { setSubmitting(false); }
  };

  // PASSPORT-FILL (owner 2026-12-09): every blank field a read document can give is filled with what it shows (names in normal case);
  // document expiry dates too. Typed values are never replaced.
  // rule-policy: technical passport-fill 2026-12-09 owner (PASSPORT-FILL): blank fields filled from the read documents; the checks are unchanged. No configurable value.
  useEffect(() => {
    const nameCase = (v: string) => v.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase());
    for (const key of Object.keys(PREFILL_SOURCE) as PrefillField[]) {
      if (key.startsWith("expiry:")) continue;
      const field = key as StaffTextField;
      if (String(latest.current[field] ?? "").trim()) continue;
      const read = prefillValue(key, documents);
      if (!read) continue;
      edit(field, /_name$/.test(field) ? nameCase(read) : read);
    }
    for (const doc of documents) {
      if (doc.expiryDate || isBeingRead(doc) || (doc.category !== "Passport" && doc.category !== "Visa" && doc.category !== "Driving Licence")) continue;
      const read = prefillValue(`expiry:${doc.category}` as PrefillField, documents);
      if (read && read >= todayIso()) void setDocumentExpiry(doc, read);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documents]);

  const setDocumentExpiry = async (doc: StaffDocument, value: string) => {
    const key = doc.category;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number(value.slice(0, 4)) < 1990) return; // still being typed
    if (value < todayIso()) { setExpiryError((prev) => ({ ...prev, [key]: `This ${STAFF_DOC_LABEL[doc.category as StaffDocCategory]?.toLowerCase() ?? "document"} has expired. Upload a current one.` })); return; }
    try { onChange(await onboarding.setExpiry(token, doc.id, value)); setExpiryError((prev) => ({ ...prev, [key]: "" })); setNotice(""); }
    catch (e) { if (e instanceof LinkInvalidError) onError(e); else setExpiryError((prev) => ({ ...prev, [key]: e instanceof Error ? e.message : "The date could not be saved." })); }
  };

  /* ------------------------------------------------------------- pieces */

  const kinds = staffDocKinds(citizen, documents);
  const docSteps = kinds.flatMap((kind) => {
    const found = STAFF_WIZARD_STEPS.find((s) => s.category === kind.category);
    return found ? [{ kind, step: { ...found, subtitle: kind.required ? `Required. ${found.subtitle}` : found.subtitle } }] : [];
  });
  const requiredKinds = kinds.filter((k) => k.required);
  // STAFF-BULK-SAME: the student's bulk screen fed with the staff documents.
  const bulkSteps = docSteps.map(({ kind, step: s }) => ({
    step: s, required: kind.required,
    docs: documents.filter((d) => d.category === kind.category).map(toWizardDocument),
    pending: pending.filter((p) => p.category === kind.category),
    problem: bulkProblem[s.id],
  }));
  const BULK_WHAT: Record<string, string> = { passport: "the photo page", visa: "your visa grant notice or VEVO record", licence: "front and back; an Australian licence fills in your address",
    // rule-policy: technical trainer-docs-ask 2026-12-21 owner (TRAINER-DOCS-ASK): screen wording only; no configurable value.
    cheque: "a bank statement or a bank details letter showing your account name, BSB and account number", academic: view.isTrainer === false ? "transcripts, certificates or diplomas" : "transcripts, certificates or diplomas. Trainers: your USI transcript, every qualification certificate with its record of results, and your TAE", english: "IELTS, PTE, TOEFL or another English test",
    // rule-policy: technical staff-role-wording 2026-12-22 owner (STAFF-ROLE-WORDING): trainer-only asks shown to trainers only; screen wording only.
    other: view.isTrainer === false ? "anything else: resume, certificates, forms" : "anything else: resume, PD or attendance certificates, trainer matrix, forms" };
  const bulkNeeded = bulkSteps.map((s) => ({ id: s.step.id, title: s.step.title, what: BULK_WHAT[s.step.id] ?? s.step.subtitle, icon: s.step.icon, optional: !s.required }));
  // PASSPORT-GOES-FIRST: the server checks every other document against the passport, so files chosen together wait until it is uploaded.
  // rule-policy: technical passport-goes-first 2026-12-28 owner (PASSPORT-GOES-FIRST): the order of uploads only, as on the student form; no configurable value.
  const bulkUpload = (stepId: string, files: File[], passportComing = false) => {
    const found = docSteps.find((d) => d.step.id === stepId);
    if (!found) return;
    const adapter = linkAdapter(token, onChange);
    setBulkProblem((prev) => ({ ...prev, [stepId]: "" }));
    for (const file of found.kind.multiple ? files : files.slice(0, 1)) {
      const key = crypto.randomUUID();
      setPending((prev) => [...prev, { key, category: found.kind.category, file }]);
      const replaces = found.kind.multiple ? undefined : documents.find((d) => d.category === found.kind.category)?.id;
      // rule-policy: technical passport-goes-first 2026-12-28 owner (PASSPORT-GOES-FIRST): the order of uploads only, as on the student form; no configurable value.
      const turn = stepId !== "passport" && passportComing ? passportUpload.current : Promise.resolve();
      const sent = turn.then(() => adapter.upload(found.kind, file, null, replaces, (fraction) => setPending((prev) => prev.map((p) => (p.key === key ? { ...p, progress: fraction } : p)))));
      if (stepId === "passport") passportUpload.current = sent.then(() => undefined, () => undefined);
      void sent.then(() => setPending((prev) => prev.filter((p) => p.key !== key)),
          (e: unknown) => { setPending((prev) => prev.filter((p) => p.key !== key)); setBulkProblem((prev) => ({ ...prev, [stepId]: e instanceof Error ? e.message : "The upload failed." })); });
    }
  };
  const uploadedRequired = requiredKinds.filter((k) => documents.some((d) => d.category === k.category)).length;
  const onDocs = current.id === "documents";
  const hasDoc = (category: string) => documents.some((d) => d.category === category);
  // UPLOAD-ALL (owner 2026-12-09: "allow the employee to upload all with a clear message, AI scanning for all; till then Next is disabled"):
  // every document on one screen; Continue waits while a file uploads or is being read, then needs the citizen answer and the required files.
  // rule-policy: technical upload-all 2026-12-09 owner (UPLOAD-ALL): Continue waits for uploads and readings; the required list mirrors hr.staff_required_categories. No configurable value.
  const readingNow = documents.some((d) => isBeingRead(d));
  const docsBusy = onDocs && (uploadingDocs || uploadingAll || bulkHolding || (readingNow && !readingStalled));
  // UPLOAD-ALL-ONLY (owner 2026-12-09: "no need [for the citizen question or the one-by-one slots], only Upload all"): whether they are
  // an Australian citizen comes from the passport (nationality, citizenship or issuing country), or "no" once a visa is uploaded; the
  // question shows only when the passport was read and says neither.
  // rule-policy: technical upload-all-only 2026-12-09 owner (UPLOAD-ALL-ONLY): citizenship from the read passport; the document rules are unchanged. No configurable value.
  const passportDoc = documents.find((d) => d.category === "Passport");
  const citizenRead: boolean | null = (() => {
    if (documents.some((d) => d.category === "Visa")) return false;
    if (!passportDoc || isBeingRead(passportDoc)) return null;
    const said = ["nationality", "citizenship", "issuing_country"].map((k) => String(passportDoc.extracted?.[k] ?? "").trim()).filter(Boolean).join(" ");
    return said ? /austral|\bAUS\b/i.test(said) : null;
  })();
  useEffect(() => { if (citizen === null && citizenRead !== null) edit("is_australian_citizen", citizenRead, true); }, [citizen, citizenRead, edit]);
  const askCitizen = citizen === null && Boolean(passportDoc) && !isBeingRead(passportDoc!) && citizenRead === null;

  const next = () => {
    if (onDocs) {
      if (docsBusy) return;
      const missing = requiredKinds.filter((k) => !hasDoc(k.category)).map((k) => k.label.toLowerCase());
      if (missing.length) { setNotice(`Upload your ${missing.join(", ")} to continue.`); return; }
      if (citizen === null) { setErrors((prev) => ({ ...prev, is_australian_citizen: "Tell us whether you are an Australian citizen." })); return; }
      setNotice("");
    }
    void goTo(step + 1);
  };
  const back = () => { void goTo(step - 1); };
  const nextLabel = docsBusy ? "Reading your documents…" : "Continue";

  const field = (name: StaffTextField, label: string, props: { required?: boolean; maxLength?: number; upper?: boolean; type?: string; min?: string; max?: string; placeholder?: string; source?: boolean } = {}) => (
    <WizardTextField id={`staff-${name}`} name={name} label={label} value={details[name]} error={errors[name]} required={props.required ?? true} maxLength={props.maxLength ?? 100}
      upper={props.upper} type={props.type} min={props.min} max={props.max} placeholder={props.placeholder} testId={`staff-${name}`} onChange={(value) => edit(name, value)}>
      {props.source ? <SourceNote field={name as PrefillField} value={details[name]} documents={documents} onUse={(suggestion) => edit(name, suggestion)} /> : null}
    </WizardTextField>
  );

  const expiryField = (doc: StaffDocument, required: boolean) => {
    const category = doc.category as StaffDocCategory;
    const sourced = category === "Passport" || category === "Visa" || category === "Driving Licence";
    return (
      <div key={doc.id}>
        <WizardLabel htmlFor={`staff-expiry-${doc.id}`} required={required}>{`${STAFF_DOC_LABEL[category]} expiry date`}</WizardLabel>
        <DatePicker id={`staff-expiry-${doc.id}`} type="date" min={todayIso()} defaultValue={doc.expiryDate ?? ""} key={doc.expiryDate ?? "none"} aria-invalid={Boolean(expiryError[category])}
          className={WIZARD_INPUT} data-testid={`staff-expiry-${category.toLowerCase().replace(/\s+/g, "-")}`} onChange={(e) => void setDocumentExpiry(doc, e.target.value)} />
        {sourced ? <SourceNote field={`expiry:${category}` as PrefillField} value={doc.expiryDate ?? ""} documents={documents} onUse={(suggestion) => void setDocumentExpiry(doc, suggestion)} />
          : !doc.expiryDate && required ? <p className="mt-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900" role="status" data-source="unread">We do not read this date automatically. Type the date shown on the document.</p> : null}
        <FieldError text={expiryError[category]} />
      </div>
    );
  };

  const address: Address = { street: details.address_street, line2: details.address_line2, suburb: details.address_suburb, state: details.address_state, postcode: details.address_postcode, country: details.address_country };
  // Picking a search result fills the whole address (the same lookup as the student form); the fields below stay editable,
  // and are simply typed when the search is unavailable.
  const pickAddress = (pick: AddressPick) => {
    edit("address_street", pick.line); edit("address_line2", pick.line2); edit("address_suburb", pick.suburb);
    edit("address_country", "Australia"); edit("address_state", pick.state); edit("address_postcode", pick.postcode);
  };
  // LICENCE-ADDRESS-DONE (owner 2026-12-21: "he uploaded his driving licence, so don't ask the address again"): an address the
  // licence gave is shown as one line with Change; the search and the fields only when changing it or when something is missing.
  const addressErrors = [errors.address_street, errors.address_line2, errors.address_suburb, errors.address_state, errors.address_postcode, errors.address_country].some(Boolean);
  const licenceAddressComplete = addressFromLicence && Boolean(details.address_street?.trim() && details.address_suburb?.trim() && details.address_state?.trim() && details.address_postcode?.trim());
  // STAFF-BANK-FROM-DOCUMENT (owner 2026-12-22): the bank details (saved, or the form) are shown on the bank step and, once a bank document
  // was read, on Check details: "From your bank document". inCheck adds the Save button there.
  const bankFields = (inCheck: boolean) => {
    const bankName = bsbBank(bank.bsb);
    const check = (key: keyof BankDetails) => setBankErrors((prev) => ({ ...prev, [key]: bankProblems(bank)[key] }));
    return (<>
      {view.bank && !changingBank ? (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3" data-testid="staff-bank-saved">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-900"><i className="ri-checkbox-circle-fill text-emerald-600" aria-hidden="true" />{inCheck ? "Bank details from your bank document" : "Bank details saved"}</p>
          <dl className="mt-2 space-y-1">
            {row("Account name", view.bank.accountName)}
            {row("BSB", view.bank.bsb)}
            {row("Account number", view.bank.accountNumber)}
            {view.bank.bankName ? row("Bank", view.bank.bankName) : null}
          </dl>
          <button type="button" onClick={() => { setChangingBank(true); setBank(EMPTY_BANK); setBankErrors({}); }} className="mt-2 cursor-pointer text-sm font-semibold text-primary-700 underline" data-testid="staff-bank-change">Change bank details</button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            {/* // rule-policy: technical staff-bank-from-document 2026-12-22 owner (STAFF-BANK-FROM-DOCUMENT): display / design data; no configurable value. */}
            <WizardTextField id="staff-bank-accountName" name="bank-account-name" label="Account name" value={bank.accountName} error={bankErrors.accountName} maxLength={100}
              placeholder="As shown on the bank account" testId="staff-bank-accountName" onChange={(value) => setBank((b) => ({ ...b, accountName: value }))} onBlur={() => check("accountName")} />
          </div>
          {/* // rule-policy: technical staff-bank-from-document 2026-12-22 owner (STAFF-BANK-FROM-DOCUMENT): display / design data; no configurable value. */}
          <WizardTextField id="staff-bank-bsb" name="bank-bsb" label="BSB" value={bank.bsb} error={bankErrors.bsb} maxLength={7} inputMode="numeric" placeholder="062-000" testId="staff-bank-bsb"
            onChange={(value) => setBank((b) => ({ ...b, bsb: value.replace(/[^\d\s-]/g, "") }))} onBlur={() => { setBank((b) => ({ ...b, bsb: formatBsb(b.bsb) })); check("bsb"); }}>
            {bankName ? <p className="mt-1 flex items-center gap-1.5 text-xs font-medium text-accent-800" data-testid="staff-bank-name"><i className="ri-bank-line" aria-hidden="true" />{bankName}</p> : null}
          </WizardTextField>
          {/* // rule-policy: technical staff-bank-from-document 2026-12-22 owner (STAFF-BANK-FROM-DOCUMENT): display / design data; no configurable value. */}
          <WizardTextField id="staff-bank-accountNumber" name="bank-account-number" label="Account number" value={bank.accountNumber} error={bankErrors.accountNumber} maxLength={12} inputMode="numeric"
            placeholder="12345678" testId="staff-bank-accountNumber" onChange={(value) => setBank((b) => ({ ...b, accountNumber: value.replace(/[^\d\s-]/g, "") }))} onBlur={() => check("accountNumber")} />
          {view.bank ? <button type="button" onClick={() => { setChangingBank(false); setBank(EMPTY_BANK); setBankErrors({}); }} className="cursor-pointer justify-self-start text-sm font-semibold text-primary-700 underline sm:col-span-2">Keep the saved bank details</button> : null}
              {inCheck ? <button type="button" disabled={savingBank} onClick={() => void saveBank()} className="cursor-pointer justify-self-start rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50 sm:col-span-2" data-testid="staff-bank-save">{savingBank ? "Saving…" : "Save bank details"}</button> : null}
        </div>
      )}
    </>);
  };
  const addressBlock = licenceAddressComplete && !changingAddress && !addressErrors ? (
    <div data-testid="staff-address-from-licence">
      <p className="mb-1 font-heading text-sm font-semibold text-foreground-950">Home address</p>
      <p className="text-sm text-foreground-800">
        {[details.address_line2, details.address_street, details.address_suburb, details.address_state, details.address_postcode].filter(Boolean).join(", ")}
        <span className="ml-2 text-xs text-foreground-500">From your driving licence</span>
        <button type="button" className="ml-3 text-xs font-medium text-primary-700 underline" onClick={() => setChangingAddress(true)} data-testid="staff-address-change">Change</button>
      </p>
    </div>
  ) : (
    <div>
      <p className="mb-2 font-heading text-sm font-semibold text-foreground-950">Home address</p>
      <div className="mb-4" data-testid="staff-address-search">
        <AddressSearch search={(q, signal) => onboarding.addressSearch(token, q, signal)} onPick={pickAddress} />
      </div>
      <AddressFields idPrefix="staff-address-" testIdPrefix="staff-" value={address}
        errors={{ street: errors.address_street, line2: errors.address_line2, suburb: errors.address_suburb, state: errors.address_state, postcode: errors.address_postcode, country: errors.address_country }}
        onChange={(key, value) => edit(`address_${key}` as StaffField, value)} />
      {addressFromLicence ? <div className="mt-2"><SourceNote field="address_street" value={details.address_street} documents={documents} onUse={(suggestion) => edit("address_street", suggestion)} /></div> : null}
    </div>
  );

  // STAFF-SIGN-FIRST (owner 2026-12-21): the offer is read and signed on the first step; the signature is recorded with the submit.
  const signSection = (
    // OFFER-SHOWN-TO-SIGN (owner 2026-12-21: "show the offer letter in full and then the sign page; make it proper, not clutter").
    <div className="space-y-5" data-testid="staff-sign-offer">
      <section>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm text-foreground-700">Read your offer letter in full, then sign it below.</p>
          <button type="button" className="text-xs font-medium text-primary-700 underline" onClick={() => void openOffer()} data-testid="staff-read-offer">Open in a new tab</button>
        </div>
        {/* // rule-policy: technical offer-shown-to-sign 2026-12-21 owner (OFFER-SHOWN-TO-SIGN): the letter shows before signing; layout only, no configurable value. */}
        {offerPdf ? (
          <div className="mt-2" data-testid="staff-offer-pdf"><ContractSigner pdfUrl={offerPdf} name={signName} onChange={onContract} testId="staff-contract" /></div>
        ) : offerPdfError ? (
          <p role="alert" className={`mt-2 ${ALERT}`}>{offerPdfError} <button type="button" className="underline" onClick={loadOfferPdf}>Try again</button></p>
        ) : <div className="mt-2 flex h-40 items-center justify-center rounded-md border border-background-200 text-sm text-foreground-600">Opening your offer letter…</div>}
      </section>
      <section className="rounded-card border border-background-200 bg-background-50 p-5">
        <h3 className="font-heading text-base font-bold text-foreground-950">{initialsState.needed ? "Confirm and sign" : "Sign your offer"}</h3>
        {initialsState.needed ? (
          // rule-policy: technical sign-like-docusign 2026-12-22 owner (SIGN-LIKE-DOCUSIGN): display / design data; no configurable value.
          <p className="mt-2 text-sm text-foreground-700" data-testid="staff-contract-status">{initialsState.complete ? <><i className="ri-checkbox-circle-line text-emerald-600" aria-hidden="true" /> Signed as <strong>{signName.trim()}</strong> on every page.</> : "Click each yellow tag on the contract above to initial every page and sign it."}</p>
        ) : <>
        <label className="mt-3 block max-w-md text-sm">
          <span className="font-medium text-foreground-800">Your full name</span>
          {/* // rule-policy: technical staff-sign-first 2026-12-21 owner (STAFF-SIGN-FIRST): the signature form on the first step; layout only, no configurable value. rules-register: none (layout only) */}
          <input value={signName} onChange={(e) => setSignName(e.target.value)} autoComplete="name" maxLength={200} className={WIZARD_INPUT} data-testid="staff-sign-name" />
        </label>
        <div className="mt-4 max-w-md text-sm" data-testid="staff-sign-pad">
          <span className="mb-1 block font-medium text-foreground-800">Your signature</span>
          <SignatureInput name={signName} testId="staff-signature" onChange={(v) => setSignImage(v?.png ?? null)} />
        </div>
        </>}
        <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-sm text-foreground-800">
          <input type="checkbox" checked={signAgreed} onChange={(e) => setSignAgreed(e.target.checked)} className="mt-0.5 h-4 w-4" data-testid="staff-sign-agree" />
          <span>{consentText || "I have read the offer letter and I accept it."}</span>
        </label>
      </section>
    </div>
  );
  const body = () => {
    if (current.id === "sign") return signSection;
    if (current.id === "documents") {
      return (
        <div className="space-y-6">
          {/* // rule-policy: technical staff-bulk-same 2026-12-09 owner (STAFF-BULK-SAME): a note when reading takes long; no configurable value. */}
          {readingNow && readingStalled ? <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" role="status">We could not finish reading your documents. You can continue and type your details yourself.</p> : null}
          <BulkDocumentUpload steps={bulkSteps} needed={bulkNeeded} onHolding={setBulkHolding} tip={view.isTrainer === false ? <><strong>Upload everything together.</strong> Your passport or licence, bank details and any certificates; we sort and read them for you.</> : <><strong>Trainers: upload everything together.</strong> Your USI transcript (usi.gov.au › Transcript › download PDF), the certificate and record of results of every qualification you hold (anything before 2015 or from overseas is not on the transcript), and your TAE. Your courses are linked automatically from them.</>} onUpload={bulkUpload} onRemove={(doc) => linkAdapter(token, onChange).remove(doc as WizardDocument)}
            classify={async (file) => {
              // STAFF-BULK-SCAN (owner 2026-12-09: "let it get scanned like the student's"): the same scanner as the student's bulk upload;
              // a void cheque (not a type the scanner knows) by its file name.
              const found = await onboarding.classify(token, file);
              if (!found.step && staffGuess(file.name) === "cheque") return { step: "cheque", type: "Bank statement or bank details" };
              // STAFF-OTHER-DOCS (owner 2026-12-21: "dont allow cancelling this document plz store them even if we didnt ask for"): a file
              // that is none of the asked documents is kept under Other documents instead of being left out.
              // rule-policy: technical staff-other-docs 2026-12-21 owner (STAFF-OTHER-DOCS): unplaced staff files are stored as Other; no configurable value.
              if (!["passport", "visa", "licence", "cheque", "academic"].includes(found.step)) return { step: "other", type: found.type === "Unclear" || !found.type ? "Other document" : found.type };
              return found;
            }}
            onOneByOne={() => undefined}
            residency={askCitizen || errors.is_australian_citizen ? (
          <div data-testid="staff-citizen-ask">
            <p className="mb-2 text-label font-medium text-foreground-800">Are you an Australian citizen? <span className="text-primary-600">*</span></p>
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Australian citizen">
              <Choice selected={citizen === true} onClick={() => edit("is_australian_citizen", true, true)} title="Yes" text="No visa needed." testId="staff-citizen-yes" />
              <Choice selected={citizen === false} onClick={() => edit("is_australian_citizen", false, true)} title="No" text="You will also upload your visa." testId="staff-citizen-no" />
            </div>
            <FieldError text={errors.is_australian_citizen} />
          </div>
            ) : null} />
        </div>
      );
    }
    if (current.id === "prefill") {
      const range = staffDateOfBirthRange();
      const visaShown = citizen !== true || documents.some((d) => d.category === "Visa");
      const dated = documents.filter((d) => kinds.some((k) => k.category === d.category && k.expiry !== "none"));
      const stillReading = documents.filter(isBeingRead);
      return (
        <div className="space-y-6">
          <StepHeading title={current.title} subtitle={current.subtitle} />
          {stillReading.length ? <p className="flex items-center gap-2 rounded-md border border-background-200 bg-background-100 px-3 py-2 text-label text-foreground-800" role="status"><i className="ri-loader-4-line animate-spin text-primary-600" aria-hidden="true" />Reading {stillReading.length === 1 ? "a document" : `${stillReading.length} documents`}. Details appear here as they are read; you can also type them.</p> : null}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {field("first_name", "First name", { source: true })}
            {field("middle_name", "Middle name", { required: false, source: true })}
            {field("last_name", "Last name", { source: true })}
            {field("date_of_birth", "Date of birth", { type: "date", min: range.min, max: range.max, source: true })}
            {field("nationality", "Nationality", { source: true })}
            {field("passport_number", "Passport number", { upper: true, maxLength: 12, source: true })}
            {dated.filter((d) => d.category === "Passport").map((d) => expiryField(d, true))}
          </div>
          {visaShown ? (
            <div>
              <p className="mb-2 font-heading text-sm font-semibold text-foreground-950">Visa</p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {field("visa_subclass", "Visa type or subclass", { required: citizen === false, placeholder: "e.g. 485", source: true })}
                {dated.filter((d) => d.category === "Visa").map((d) => expiryField(d, true))}
                <div className="sm:col-span-2">
                  <WizardLabel htmlFor="staff-visa_conditions" required={false}>Work conditions</WizardLabel>
                  <textarea id="staff-visa_conditions" name="visa_conditions" rows={2} maxLength={500} value={details.visa_conditions} aria-invalid={Boolean(errors.visa_conditions)} className={WIZARD_INPUT}
                    placeholder="e.g. 8105 (work limitation), or No work limitation" data-testid="staff-visa_conditions" onChange={(e) => edit("visa_conditions", e.target.value)} />
                  {!details.visa_conditions.trim() && documents.some((d) => d.category === "Visa") ? <p className="mt-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900" role="status" data-source="unread">We do not read work conditions automatically. Copy them from your visa grant notice or VEVO record.</p> : null}
                  <FieldError text={errors.visa_conditions} />
                </div>
              </div>
            </div>
          ) : null}
          {dated.some((d) => d.category !== "Passport" && d.category !== "Visa") ? (
            <div>
              <p className="mb-2 font-heading text-sm font-semibold text-foreground-950">Other document dates</p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {dated.filter((d) => d.category !== "Passport" && d.category !== "Visa").map((d) => expiryField(d, kinds.find((k) => k.category === d.category)?.expiry === "required"))}
              </div>
            </div>
          ) : null}
          {addressFromLicence ? addressBlock : null}
          {/* // rule-policy: technical staff-bank-from-document 2026-12-22 owner (STAFF-BANK-FROM-DOCUMENT): display / design data; no configurable value. */}
          {view.bank || documents.some((d) => d.category === "Void Cheque" && d.extractionStatus !== "unavailable") ? (
            <div data-testid="staff-check-bank">
              <p className="mb-2 font-heading text-sm font-semibold text-foreground-950">Bank details</p>
              {!view.bank && documents.some((d) => d.category === "Void Cheque" && isBeingRead(d)) ? <p className="text-sm text-foreground-600">Reading your bank document…</p>
                : <>
                  {/* // rule-policy: technical staff-bank-from-document 2026-12-22 owner (STAFF-BANK-FROM-DOCUMENT): display / design data; no configurable value. */}
                  {!view.bank && !changingBank ? <p className="mb-2 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900" role="status">We could not find a BSB and account number on your bank document. Type them here.</p> : null}
                  <div className="space-y-3">{bankFields(true)}</div>
                </>}
            </div>
          ) : null}
          <AddedFields idPrefix="staff-extra-" fields={(view.form?.added ?? []).filter((f) => staffFormStep(f) === "prefill")} answers={staffFormValues(details, extra)} errors={extraErrors} onChange={answer} />
        </div>
      );
    }
    if (current.id === "personal") {
      const phoneInput = (event: FormEvent<HTMLFormElement>) => {
        const target = event.target as HTMLInputElement;
        // The shared phone field keeps its value (E.164) in its own named input and announces each change with an input event.
        if (target.name === "phone" || target.name === "emergency_phone") edit(target.name, target.value);
      };
      return (
        <form className="space-y-6" noValidate onSubmit={(event) => event.preventDefault()} onInput={phoneInput}>
          <StepHeading title={current.title} subtitle={current.subtitle} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <WizardLabel htmlFor="staff-phone">Mobile</WizardLabel>
              {/* // rule-policy: technical phone-field PHONE-AU shared phone field: libphonenumber format and check only; whether the number is required is unchanged. */}
              <PhoneInput kind="mobile" id="staff-phone" name="phone" value={details.phone} required placeholder="0412 345 678" />
              <FieldError text={errors.phone} />
            </div>
            <div>
              <p className="mb-1.5 block text-label font-medium text-foreground-800">Email</p>
              <p className="rounded-md border border-background-200 bg-background-100 px-3.5 py-2.5 text-sm text-foreground-700" data-testid="staff-email">{view.profile.email}</p>
              <p className="mt-1 text-xs text-foreground-500">To change your email, contact us.</p>
            </div>
          </div>
          {addressFromLicence ? null : addressBlock}
          <div>
            <p className="mb-2 font-heading text-sm font-semibold text-foreground-950">Emergency contact</p>
            <EmergencyContactFields idPrefix="staff-" testIdPrefix="staff-" who="you" names={{ name: "emergency_name", phone: "emergency_phone", relationship: "emergency_relationship" }}
              values={{ name: details.emergency_name, phone: details.emergency_phone, relationship: details.emergency_relationship }}
              errors={{ name: errors.emergency_name, phone: errors.emergency_phone, relationship: errors.emergency_relationship }}
              onChange={(key, value) => edit(key === "name" ? "emergency_name" : "emergency_relationship", value)} />
          </div>
          <AddedFields idPrefix="staff-extra-" fields={(view.form?.added ?? []).filter((f) => staffFormStep(f) === "personal")} answers={staffFormValues(details, extra)} errors={extraErrors} onChange={answer} />
        </form>
      );
    }
    if (current.id === "bank") {
      return (
        <div className="space-y-5">
          <StepHeading title={current.title} subtitle={current.subtitle} />
          <p className="flex items-start gap-2 rounded-md border border-background-200 bg-background-100 px-3 py-2 text-label text-foreground-800">
            <i className="ri-lock-2-line mt-0.5 text-primary-600" aria-hidden="true" />
            {brandText("Your bank details are stored encrypted. Only you (through this private link) and Skyline administrators can see them, and every time an administrator opens them it is recorded.")}
          </p>
          {bankFields(false)}
        </div>
      );
    }
    if (current.id === "tax") {
      const pick = (name: StaffTextField, value: string) => edit(name, value, true);
      // A foreign resident has no answer about the threshold, so it is cleared in the same save.
      const pickResidency = (value: string) => {
        const next = { ...latest.current, tax_residency: value, ...(value === "foreign" ? { tax_free_threshold: "" } : {}) } as StaffDetails;
        latest.current = next;
        setDetails(next);
        setErrors((prev) => ({ ...prev, tax_residency: "", tax_free_threshold: "" }));
        for (const name of ["tax_residency", "tax_free_threshold"] as const) dirty.current.add(name);
        void flush();
      };
      const yesNo = (name: "tax_free_threshold" | "study_loan", label: string, hint: string) => (
        <div>
          <p className="mb-1 text-label font-medium text-foreground-800">{label} <span className="text-primary-600">*</span></p>
          <p className="mb-2 text-xs text-foreground-600">{hint}</p>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={label}>
            <Choice selected={details[name] === "yes"} onClick={() => pick(name, "yes")} title="Yes" testId={`staff-${name}-yes`} />
            <Choice selected={details[name] === "no"} onClick={() => pick(name, "no")} title="No" testId={`staff-${name}-no`} />
          </div>
          <FieldError text={errors[name]} />
        </div>
      );
      const RESIDENCY_HINT: Record<string, string> = { resident: "Most people who live in Australia.", foreign: "You live outside Australia for tax purposes." };
      return (
        <div className="space-y-6">
          <StepHeading title={current.title} subtitle={current.subtitle} />
          <p className="flex items-start gap-2 rounded-md border border-background-200 bg-background-100 px-3 py-2 text-label text-foreground-800" data-testid="staff-tax-note">
            <i className="ri-shield-check-line mt-0.5 text-primary-600" aria-hidden="true" />
            We do not ask for your tax file number (TFN) here, so please do not type it anywhere in this form. HR asks you for it when they set up your pay. On a working holiday visa (417 or 462), choose what fits best: payroll sets your tax.
          </p>
          <div className="space-y-5">
            <div>
              <p className="mb-2 text-label font-medium text-foreground-800">Are you a resident for tax purposes? <span className="text-primary-600">*</span></p>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Resident for tax purposes">
                {TAX_RESIDENCY.filter((value) => value !== "whm").map((value) => <Choice key={value} selected={details.tax_residency === value} onClick={() => pickResidency(value)} title={TAX_RESIDENCY_LABEL[value]} text={RESIDENCY_HINT[value]} testId={`staff-tax_residency-${value}`} />)}
              </div>
              <FieldError text={errors.tax_residency} />
            </div>
            {details.tax_residency === "resident" ? yesNo("tax_free_threshold", brandText("Do you want to claim the tax-free threshold from Skyline?"), "Claim it from one employer only, usually the one that pays you the most.")
              : details.tax_residency === "foreign" ? <p className="text-sm text-foreground-700" data-testid="staff-tax-foreign">A foreign resident cannot claim the tax-free threshold.</p> : null}
            {yesNo("study_loan", "Do you have a study or training support loan?", "For example HELP, VSL, SSL, AASL or TSL. Answer yes if any is still owing.")}
          </div>
          <AddedFields idPrefix="staff-extra-" fields={(view.form?.added ?? []).filter((f) => staffFormStep(f) === "tax")} answers={staffFormValues(details, extra)} errors={extraErrors} onChange={answer} />
        </div>
      );
    }
    // Review and submit
    const edits = (id: StaffWizardStepId, label: string) => <EditSectionButton label={label} onClick={() => void goTo(indexOf(id))} />;
    const passport = documents.find((d) => d.category === "Passport");
    const visa = documents.find((d) => d.category === "Visa");
    return (
      <div className="space-y-5">
        <StepHeading title={current.title} subtitle={current.subtitle} />
        <div data-testid="staff-problems"><ReviewMissing items={problems.map((p) => ({ text: p.text, onOpen: () => void goTo(indexOf(p.step)) }))} /></div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <ReviewCard icon="ri-user-line" title="Your details" edit={edits("prefill", "Your details")}>
            <dl className="mt-3 space-y-2">
              {row("Name", [details.first_name, details.middle_name, details.last_name].filter(Boolean).join(" "))}
              {row("Date of birth", showDate(details.date_of_birth))}
              {row("Nationality", details.nationality)}
              {row("Australian citizen", citizen === null ? "" : citizen ? "Yes" : "No")}
              {row("Passport number", details.passport_number)}
              {row("Passport expiry", showDate(passport?.expiryDate))}
              {citizen === false || visa ? row("Visa", [details.visa_subclass, visa?.expiryDate ? `until ${showDate(visa.expiryDate)}` : ""].filter(Boolean).join(", ")) : null}
              {details.visa_conditions.trim() ? row("Work conditions", details.visa_conditions) : null}
            </dl>
          </ReviewCard>
          <ReviewCard icon="ri-home-4-line" title="Contact and address" edit={edits(addressFromLicence ? "prefill" : "personal", "Contact and address")}>
            <dl className="mt-3 space-y-2">
              {row("Mobile", formatPhone(details.phone))}
              {row("Email", view.profile.email)}
              {row("Address", [details.address_line2, details.address_street, details.address_suburb, details.address_state, details.address_postcode, details.address_country].filter(Boolean).join(", "))}
            </dl>
          </ReviewCard>
          <ReviewCard icon="ri-phone-line" title="Emergency contact" edit={edits("personal", "Emergency contact")}>
            <dl className="mt-3 space-y-2">
              {row("Name", details.emergency_name)}
              {row("Relationship", details.emergency_relationship)}
              {row("Phone", formatPhone(details.emergency_phone))}
            </dl>
          </ReviewCard>
          <ReviewCard icon="ri-percent-line" title="Tax" edit={edits("tax", "Tax")}>
            <dl className="mt-3 space-y-2" data-testid="staff-review-tax">
              {row("Resident for tax", details.tax_residency ? TAX_RESIDENCY_LABEL[details.tax_residency as keyof typeof TAX_RESIDENCY_LABEL] : "")}
              {details.tax_residency === "resident" ? row("Claims the tax-free threshold", details.tax_free_threshold === "yes" ? "Yes" : details.tax_free_threshold === "no" ? "No" : "") : null}
              {row("Study or training loan", details.study_loan === "yes" ? "Yes" : details.study_loan === "no" ? "No" : "")}
            </dl>
          </ReviewCard>
          {view.employment ? (
            <ReviewCard icon="ri-briefcase-line" title="Your role (as recorded by HR)">
              <dl className="mt-3 space-y-2" data-testid="staff-review-role">
                {row("Job title", view.employment.jobTitle)}
                {row("Work location", view.employment.workLocation)}
                {row("Job type", view.employment.employmentType ? JOB_TYPE_LABEL[view.employment.employmentType] ?? "" : "")}
                {row("Pay type", view.employment.payType ? PAY_TYPE_LABEL[view.employment.payType] : "")}
                {row("Start date", showDate(view.employment.joiningDate))}
              </dl>
            </ReviewCard>
          ) : null}
        </div>
        {askedNow.length ? (
          <ReviewCard icon="ri-question-line" title="More questions" edit={edits(staffFormStep(askedNow[0].field) as StaffWizardStepId, "More questions")}>
            <dl className="mt-3 space-y-2" data-testid="staff-review-extra">{askedNow.map((x) => <Fragment key={x.field.key}>{row(x.field.label, answerText(x.field, extra[x.field.key] ?? ""))}</Fragment>)}</dl>
          </ReviewCard>
        ) : null}
        <ReviewCard icon="ri-file-list-3-line" title="Documents" edit={edits("documents", "Documents")}>
          <div className="mt-3"><Checklist view={view} token={token} onChange={onChange} canReupload={false} /></div>
        </ReviewCard>
        {signsOffer ? (
          <ReviewCard icon="ri-quill-pen-line" title="Your offer" edit={edits("sign", "Your offer")}>
            <p className="mt-2 text-sm text-foreground-700" data-testid="staff-sign-summary">{signReady ? <>Signed by <strong>{signName.trim()}</strong>. Your signature is recorded when you submit.</> : "Not signed yet."}</p>
          </ReviewCard>
        ) : null}
        {needsPassword ? (
          <section className="rounded-card border border-background-200 bg-background-50 p-4" data-testid="staff-choose-password">
            <h3 className="font-heading text-base font-bold text-foreground-950">Choose your password</h3>
            <p className="mt-1 text-sm text-foreground-700">You sign in to your staff account with your email{view.profile.email ? <> (<strong className="break-all">{String(view.profile.email)}</strong>)</> : null} and this password.</p>
            <div className="mt-3 grid max-w-md gap-3">
              <label className="block text-sm"><span className="font-medium text-foreground-800">Password</span>
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" className={WIZARD_INPUT} data-testid="staff-password-new" /></label>
              <label className="block text-sm"><span className="font-medium text-foreground-800">Confirm password</span>
                <input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" className={WIZARD_INPUT} data-testid="staff-password-confirm" /></label>
            </div>
          </section>
        ) : null}
        {submitError ? <p role="alert" className={ALERT}>{submitError}</p> : null}
        <p className="text-xs text-foreground-500">After you send them you cannot change them. If an administrator needs a document again, we email you a new link.</p>
      </div>
    );
  };

  const isLast = step === steps.length - 1;
  const name = view.profile.first_name;
  return (
    <div ref={top}>
      <WizardShell variant="page" icon="ri-shield-user-line"
        title={name ? `Welcome, ${name}` : "Your staff onboarding"}
        subtitle={`This private link works until ${new Date(view.expiresAt).toLocaleDateString("en-AU", { timeZone: rtoZone() })}. Your changes save as you go.`}
        stepper={<div data-testid="staff-stepper"><WizardStepper items={steps.map((s) => ({ id: s.id, short: s.short, icon: s.icon, done: s.id === "sign" ? signReady : stepComplete(s.id, problems) }))} current={step} onSelect={(index) => void goTo(index)} /></div>}
        footerStart={
          <>
            {step > 0 ? <WizardBackButton onClick={back} disabled={submitting} /> : null}
            <span className="text-xs text-foreground-500" role="status" aria-live="polite" data-testid="staff-save-state">
              {save === "saving" ? "Saving…" : save === "saved" ? "Saved" : save === "error" ? "Not saved" : ""}
            </span>
          </>
        }
        footerEnd={
          isLast ? (
            // Submit is apart on the left; the place of Continue on the right stays empty (FinalButton.tsx)
            <div className="flex min-w-0 items-center justify-between gap-3 sm:flex-1"><FinalButton plain onPress={() => void submit()} disabled={submitting || problems.length > 0} className={`${WIZARD_PRIMARY_CLASS} min-w-0 text-left max-sm:whitespace-normal`} data-testid="staff-submit">
              {submitting ? <><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Sending&hellip;</> : <>{signsOffer ? "Sign the offer and submit" : "Send my details and documents"} <i className="ri-send-plane-line" aria-hidden="true" /></>}
            </FinalButton>
              <span aria-hidden="true" className={`${WIZARD_PRIMARY_CLASS} invisible shrink-0`} data-testid="next-place">Continue <i className="ri-arrow-right-line" /></span></div>
          ) : (
            <button type="button" onClick={next} disabled={savingBank || docsBusy} className={`${WIZARD_PRIMARY_CLASS} max-sm:self-end`} data-testid="staff-next">
              {savingBank ? <><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Saving&hellip;</> : docsBusy ? <><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> {nextLabel}</> : <>{nextLabel} <i className="ri-arrow-right-line" aria-hidden="true" /></>}
            </button>
          )
        }
        notices={
          <>
            {notice ? <div data-testid="staff-step-notice"><WizardNotice tone="info">{notice}</WizardNotice></div> : null}
            {saveError ? <div data-testid="staff-save-error"><WizardNotice tone="error">{saveError}</WizardNotice></div> : null}
          </>
        }
      >
        <div data-testid={`staff-step-${current.id}`}>{body()}</div>
      </WizardShell>
    </div>
  );
}
