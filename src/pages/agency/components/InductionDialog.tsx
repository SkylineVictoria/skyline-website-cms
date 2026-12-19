// INDUCTION-ONLINE (owner 2026-12-08): the student's online induction. 1 Your details (read-only, "Something's wrong?" asks staff for a
// change), 2 Health insurance (OSHC, international only), 3 Photo for the student ID card (optional), 4 Checklist (one tick), 5 CCTV and
// the media consent (owner change 2026-12-08: both boxes pre-ticked, "Optional: untick if you don't agree..."), 6 Sign once. The database
// checks everything again (public.induction_submit) and records the induction; the signed PDF is built here from its values.
// INDUCTION-OSHC (owner 2026-12-09: "same look and AI scanning as the application document upload"): the dialog is the application
// wizard's frame (WizardShell, WizardStepper, its buttons and notices) and the OSHC certificate and the photo use its upload card
// (WizardDocumentStep: drop / pick / camera, the reading animation, the values read for review). The certificate is read by the document
// reader (readOshcCertificate); the values are checked by oshcProblems (name = the student, not expired, covers the course end).
// INDUCTION-SESSIONS (owner 2026-12-09): the student signs only with the pass of an open induction session (scanned on campus), and then
// waits for staff to confirm attendance; or the student signs on a staff screen ("Start induction on this device") with that staff
// member ticking that they witnessed it in person (recorded at once).
// rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): the induction dialog's steps and checks; the database checks again; no configurable value.
import { useEffect, useMemo, useRef, useState } from "react";
import DrawSignature from "@/pages/agency/components/DrawSignature";
import WizardShell, { WIZARD_PRIMARY_CLASS, WizardBackButton, WizardLock, WizardNotice } from "@/components/shared/wizard/WizardShell";
import WizardStepper from "@/components/shared/wizard/WizardStepper";
import WizardDocumentStep from "@/components/shared/wizard/WizardDocumentStep";
import type { PendingUpload, WizardDoc, WizardExtractionState, WizardStep } from "@/pages/agency/lib/wizardConfig";
import { openQualificationDocument } from "@/lib/qualification";
import { getDocumentSignedUrl, listApplicationDocuments } from "@/pages/agency/lib/portalApplications";
import {
  auDate, buildInductionPdf, fileToInductionFile, inductionForm, readOshcCertificate, requestInductionChange, submitInduction,
  type InductionFile, type InductionForm, type InductionMedia,
} from "@/lib/induction";
import { CAMPUS_MESSAGE, DONE_MESSAGE, WAITING_MESSAGE, type SessionPass } from "@/lib/inductionSession";
import { OSHC_COVER_TYPES, OSHC_FIELD_LABELS, OSHC_READ_KEYS, normaliseCoverType, oshcProblems, type OshcValues } from "@/lib/inductionOshc";
import SearchableSelect from "@/components/ui/SearchableSelect";
import DatePicker from "@/components/ui/DatePicker";

const INPUT = "mt-0.5 w-full rounded-md border border-background-300 bg-background-50 px-2 py-1.5 text-sm text-foreground-900 outline-none focus:border-primary-400 focus:ring-2 focus:ring-primary-100";
// rule-policy: technical induction-oshc 2026-12-09 owner (INDUCTION-OSHC): the certificate and photo limits (the application document limit; the database refuses larger files too).
const MAX_FILE = 10 * 1024 * 1024;

const OSHC_STEP: WizardStep = {
  id: "health", title: "Health insurance (OSHC)", short: "OSHC", icon: "ri-heart-pulse-line", category: "Health Insurance", noun: "OSHC certificate", skipLabel: "", required: true,
  subtitle: "Required. Overseas Student Health Cover is a condition of your student visa (8501). Upload your OSHC certificate or card; we read the details for you to check.",
};
const PHOTO_STEP: WizardStep = {
  id: "photo", title: "Photo for your student ID card", short: "Photo", icon: "ri-user-3-line", category: "Photo", noun: "photo", skipLabel: "", unread: true,
  subtitle: "Optional. A recent passport-size photo of your face on a plain background (JPG or PNG).",
};

type Step = "details" | "oshc" | "photo" | "checklist" | "consent" | "sign";
const STEP_META: Record<Step, { short: string; icon: string; title: string }> = {
  details: { short: "Details", icon: "ri-user-line", title: "Your details" },
  oshc: { short: "OSHC", icon: "ri-heart-pulse-line", title: "Health insurance (OSHC)" },
  photo: { short: "Photo", icon: "ri-camera-line", title: "Photo for your student ID card" },
  checklist: { short: "Checklist", icon: "ri-list-check-2", title: "Checklist" },
  consent: { short: "Consent", icon: "ri-shield-check-line", title: "CCTV and photo consent" },
  sign: { short: "Sign", icon: "ri-quill-pen-line", title: "Sign" },
};
const OSHC_KEYS = Object.keys(OSHC_READ_KEYS) as (keyof OshcValues)[];
const FIELD_OF_READ_KEY = Object.fromEntries(OSHC_KEYS.map((key) => [OSHC_READ_KEYS[key], key])) as Record<string, keyof OshcValues>;

/** One picked file on a step: shown through the shared upload card as a document that is (being) read here, not stored yet. */
interface LocalFile { file: File; extraction: WizardExtractionState; error?: string; read?: Record<string, string> }

const okType = (file: File, types: string[]) => types.includes(file.type) && /\.(pdf|png|jpe?g)$/i.test(file.name);

/** INDUCTION-SESSIONS: the student signs on a staff screen; the staff member witnesses it in person (INDUCTION-NO-PLACE 2026-12-15: no campus / room). */
export interface InductionDevice { witnessName: string }

export default function InductionDialog({ applicationId, onClose, onDone, session = null, device = null }: {
  applicationId: string; onClose: () => void; onDone: () => void; session?: SessionPass | null; device?: InductionDevice | null;
}) {
  const [form, setForm] = useState<InductionForm | null>(null);
  const [error, setError] = useState("");
  const [step, setStep] = useState<Step | "done">("details");
  const [oshc, setOshc] = useState<OshcValues>({ provider: "", policyNumber: "", memberName: "", coverType: "", start: "", expiry: "" });
  const [card, setCard] = useState<LocalFile | null>(null);
  const [cardPending, setCardPending] = useState<PendingUpload[]>([]);
  const [photo, setPhoto] = useState<LocalFile | null>(null);
  const [photoPending, setPhotoPending] = useState<PendingUpload[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [confirmed, setConfirmed] = useState(false);
  // Owner 2026-12-08: the two media consent boxes start ticked; the student may untick either one.
  const [media, setMedia] = useState<InductionMedia>({ publications: true, events: true });
  const [signature, setSignature] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ open: boolean; note: string; sent: boolean }>({ open: false, note: "", sent: false });
  const [fieldError, setFieldError] = useState("");
  const [witnessed, setWitnessed] = useState(false);
  const urls = useRef<string[]>([]);
  const readSeq = useRef(0);

  useEffect(() => {
    let live = true;
    inductionForm(applicationId).then((f) => {
      if (!live) return;
      setForm(f);
      setOshc({ provider: f.oshc.provider ?? "", policyNumber: f.oshc.policyNumber ?? "", memberName: f.oshc.memberName ?? "", coverType: f.oshc.coverType ?? "", start: f.oshc.start ?? "", expiry: f.oshc.expiry ?? "" });
      if (f.submission || f.inducted) setStep("done");
    }, (e) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [applicationId]);
  useEffect(() => () => urls.current.forEach((url) => URL.revokeObjectURL(url)), []);
  // WIZARD-OPTIONAL-DOCS (owner 2026-12-19: "at time of induction we don't need to ask again if he has already given"): the health insurance
  // certificate uploaded with the enrolment form is taken and read here, so the student only checks it (or replaces it).
  // rule-policy: technical wizard-optional-docs 2026-12-19 owner (WIZARD-OPTIONAL-DOCS): the application's health insurance file is reused at induction; no configurable value.
  const [fromApplication, setFromApplication] = useState("");
  const triedApplicationCard = useRef(false);
  useEffect(() => {
    if (!form || form.domestic || form.submission || form.inducted || card || triedApplicationCard.current) return;
    triedApplicationCard.current = true;
    void (async () => {
      try {
        const doc = (await listApplicationDocuments(applicationId)).filter((row) => row.isCurrent && row.category === OSHC_STEP.category && row.storagePath)
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
        if (!doc) return;
        const blob = await (await fetch(await getDocumentSignedUrl(doc.storagePath))).blob();
        const file = new File([blob], doc.filename || "health-insurance.pdf", { type: doc.mimeType || blob.type });
        setFromApplication(doc.filename);
        setCard((current) => current ?? { file, extraction: "processing" });
        void readCard(file);
      } catch { /* the student uploads the certificate as before */ }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the form has loaded
  }, [form]);
  // signed in a session: wait for staff to confirm attendance (the form is read again every 5 seconds)
  const waitingForStaff = !!form && form.viewer === "student" && !!form.pending && !form.inducted;
  useEffect(() => {
    if (!waitingForStaff) return;
    const timer = window.setInterval(() => { inductionForm(applicationId).then((f) => { setForm(f); if (f.inducted) onDone(); }, () => undefined); }, 5000);
    return () => window.clearInterval(timer);
  }, [waitingForStaff, applicationId, onDone]);

  const steps = useMemo<Step[]>(() => (form?.domestic ? ["details", "photo", "checklist", "consent", "sign"] : ["details", "oshc", "photo", "checklist", "consent", "sign"]), [form?.domestic]);
  const index = step === "done" ? steps.length : steps.indexOf(step);
  const c = form?.template.content;
  const studentName = form?.details.fullName ?? "";
  const checks = form ? oshcProblems(oshc, { today: form.today, courseEnd: form.courseEnd, studentName }) : { errors: [], warnings: [] };
  const reading = card?.extraction === "processing" || cardPending.length > 0 || photoPending.length > 0;
  // rule-policy: technical induction-sessions 2026-12-09 owner (INDUCTION-SESSIONS): the dialog goes on only with a session pass (student) or as a witnessing staff member (device); no configurable value.
  const canGo = !!form && (device ? !!form.canDevice : form.canSign && !!session);
  // The OSHC details are shown once the certificate has been read (or its reading failed and the student chose to type them).
  const cardSettled = !!card && (card.extraction === "done" || card.extraction === "empty" || (card.extraction === "failed" && dismissed.has("oshc")));

  const asDoc = (id: string, local: LocalFile | null, category: string): WizardDoc[] => local ? [{
    id, category, filename: local.file.name, fileSize: local.file.size, storagePath: "local", extraction: local.extraction, error: local.error, extracted: local.read,
  }] : [];
  const objectUrl = (local: LocalFile | null) => {
    if (!local) return Promise.reject(new Error("The file could not be opened."));
    const url = URL.createObjectURL(local.file);
    urls.current.push(url);
    return Promise.resolve(url);
  };

  const readCard = async (file: File) => {
    const seq = ++readSeq.current;
    setCard({ file, extraction: "processing" });
    try {
      const result = await readOshcCertificate(applicationId, file);
      if (seq !== readSeq.current) return;
      if (result.mismatch || result.type !== "Health Insurance") {
        setCard({ file, extraction: "failed", error: "This doesn't look like an OSHC certificate or card. Upload your health insurance certificate, or enter the details yourself." });
        return;
      }
      const read = Object.fromEntries(OSHC_KEYS.map((key) => [OSHC_READ_KEYS[key], key === "coverType" ? normaliseCoverType(result.fields[key] ?? "") : String(result.fields[key] ?? "").trim()]).filter(([, value]) => value));
      setOshc((current) => ({ ...current, ...Object.fromEntries(Object.entries(read).map(([key, value]) => [FIELD_OF_READ_KEY[key], value])) }));
      setCard({ file, extraction: Object.keys(read).length ? "done" : "empty", read });
    } catch (e) {
      if (seq === readSeq.current) setCard({ file, extraction: "failed", error: e instanceof Error ? e.message : String(e) });
    }
  };

  const pickFile = (files: FileList | null, which: "oshc" | "photo") => {
    const file = files?.[0];
    if (!file) return;
    setFieldError("");
    const types = which === "photo" ? ["image/jpeg", "image/png"] : ["application/pdf", "image/jpeg", "image/png"];
    if (!okType(file, types)) { setFieldError(which === "photo" ? "The photo must be a JPG or PNG image." : "Upload the certificate as a PDF, JPG or PNG."); return; }
    if (file.size > MAX_FILE) { setFieldError(`${file.name} is larger than 10 MB.`); return; }
    const pending: PendingUpload = { key: `${which}-${Date.now()}`, category: which === "photo" ? PHOTO_STEP.category : OSHC_STEP.category, file };
    setDismissed((s) => { const next = new Set(s); next.delete(which); return next; });
    // The same stages as the application upload: the file is taken (uploading), then read; the photo is only kept.
    if (which === "photo") {
      setPhotoPending([pending]);
      window.setTimeout(() => { setPhotoPending([]); setPhoto({ file, extraction: "empty" }); }, 350);
    } else {
      setCardPending([pending]);
      window.setTimeout(() => { setCardPending([]); void readCard(file); }, 350);
    }
  };

  const next = () => {
    setFieldError("");
    if (!form || step === "done") return;
    if (step === "oshc") {
      if (!card) return setFieldError("Upload your OSHC certificate or card.");
      if (!cardSettled) return setFieldError(card.extraction === "failed" ? "Try reading the certificate again, or choose Fill manually and enter the details." : "Wait until your certificate has been read.");
      if (checks.errors.length) return setFieldError(checks.errors[0]);
    }
    if (step === "checklist" && !confirmed) return setFieldError("Tick the box to confirm you received and understood each topic.");
    setStep(steps[index + 1]);
  };

  const sendProblem = async () => {
    setBusy(true); setFieldError("");
    try { await requestInductionChange(applicationId, problem.note.trim()); setProblem({ open: false, note: "", sent: true }); }
    catch (e) { setFieldError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const submit = async () => {
    if (!form || !signature) { setFieldError("Draw your signature."); return; }
    if (device && !witnessed) { setFieldError("Tick that you witnessed the student complete this induction in person."); return; }
    setBusy(true); setFieldError("");
    try {
      const values = { provider: oshc.provider.trim(), policyNumber: oshc.policyNumber.trim(), expiry: oshc.expiry || null, memberName: oshc.memberName.trim(), coverType: normaliseCoverType(oshc.coverType) || null, start: oshc.start || null };
      const answers = { oshc: form.domestic ? { provider: null, policyNumber: null, expiry: null } : values, topicsConfirmed: confirmed, cctvAcknowledged: true, media };
      const office = device ? { smsBy: null, smsOn: null, prismsBy: null, prismsOn: null, inPerson: { witness: device.witnessName, date: form.today } } : null;
      const pdf = await buildInductionPdf({ form, signedOn: form.today, signature, oshc: answers.oshc, media, office });
      const files: [InductionFile | null, InductionFile | null] = [card && !form.domestic ? await fileToInductionFile(card.file) : null, photo ? await fileToInductionFile(photo.file) : null];
      await submitInduction({ form, answers, signature, pdf, oshcCard: files[0], photo: files[1],
        session: session ? { sessionId: session.sessionId, pass: session.pass } : null,
        device: device ? { witness: true } : null });
      setForm(await inductionForm(applicationId));
      setStep("done");
      onDone();
    } catch (e) {
      // INDUCTION-SIGN-NOT-JOINED (owner 2026-12-17): the real reason, never the generic error: the database's own words, or, when it was
      // busy (a lock or time limit), that nothing was saved and Sign can be pressed again.
      const code = String((e as { code?: unknown })?.code ?? "");
      setFieldError(["55P03", "57014", "40001", "40P01"].includes(code)
        ? "The college system was busy for a moment and your induction was not saved. Press Sign again."
        : e instanceof Error ? e.message : String(e));
    }
    finally { setBusy(false); }
  };

  const d = form?.details;
  const detailRows: [string, string][] = d ? [
    ["Name", d.fullName], ["Student ID", d.studentId], ["Email", d.email], ["Mobile", d.mobile], ["Course", d.course], ["Date of birth", auDate(d.dob)],
    ["Gender", d.gender], ...(form?.domestic ? [] : [["Passport number", d.passportNumber], ["Visa number", d.visaNumber], ["Visa expiry", auDate(d.visaExpiry)]] as [string, string][]),
    ["Address", d.address], ["USI", d.usi], ["Emergency contact", [d.emergencyName, d.emergencyRelationship, d.emergencyPhone].filter(Boolean).join(" · ")],
  ] : [];

  const done = step === "done";
  const unreadFields = OSHC_KEYS.filter((key) => !card?.read?.[OSHC_READ_KEYS[key]]);
  const footerEnd = !form || done
    ? <button type="button" className={WIZARD_PRIMARY_CLASS} onClick={onClose} data-testid="induction-close">Close</button>
    : step === "sign"
      ? <button type="button" className={WIZARD_PRIMARY_CLASS} disabled={busy || !signature || !canGo || (!!device && !witnessed)} onClick={() => void submit()} data-testid="induction-submit">
          {busy ? <i className="ri-loader-4-line animate-spin" aria-hidden="true" /> : <i className="ri-quill-pen-line" aria-hidden="true" />}Sign and submit</button>
      : <button type="button" className={WIZARD_PRIMARY_CLASS} disabled={busy || reading || !canGo} onClick={next} data-testid="induction-next">
          Next <i className="ri-arrow-right-line" aria-hidden="true" /></button>;

  return (
    <WizardShell
      title={done ? (waitingForStaff ? "Induction signed" : "Induction complete") : device ? "Induction on this device" : "Complete your induction"}
      subtitle={form && !done ? `Step ${index + 1} of ${steps.length}: ${STEP_META[step as Step].title}` : "Your online induction with Skyline Institute of Technology."}
      icon="ri-graduation-cap-line"
      onClose={busy ? undefined : onClose}
      stepper={form && !done ? <WizardStepper items={steps.map((s) => ({ id: s, short: STEP_META[s].short, icon: STEP_META[s].icon, busy: s === "oshc" && reading }))} current={index}
        onSelect={(i) => { if (i < index && !busy && !reading) { setFieldError(""); setStep(steps[i]); } }} /> : null}
      footerStart={form && !done && index > 0 ? <WizardBackButton disabled={busy || reading} onClick={() => { setFieldError(""); setStep(steps[index - 1]); }} /> : null}
      footerEnd={footerEnd}
      notices={<>
        {fieldError ? <WizardNotice tone="error"><span data-testid="induction-error">{fieldError}</span></WizardNotice> : null}
        {step === "oshc" && cardSettled ? checks.warnings.map((w) => <WizardNotice key={w} tone="warn"><span data-testid="induction-oshc-warning">{w}</span></WizardNotice>) : null}
      </>}
      overlay={busy ? <WizardLock>Signing your induction…</WizardLock> : reading ? <WizardLock quiet>Reading your document…</WizardLock> : null}
    >
      <div data-testid="induction-dialog" className="space-y-4 text-sm text-foreground-800">
        {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
        {!form && !error ? <p className="text-foreground-600"><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Loading your induction…</p> : null}
        {form && !done && !canGo ? <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-amber-900" data-testid="induction-not-open">
          {form.canSign && !session && !device ? CAMPUS_MESSAGE : form.qualificationReady ? `Your induction is not open (your application is ${form.statusLabel}).` : "Your enrolment is still being set up, so the induction cannot be signed yet. Please contact student support."}</p> : null}

        {form && step === "details" && d ? <>
          <p>Check your details. They come from your application and student record.</p>
          <dl className="divide-y divide-background-200 rounded-md border border-background-200" data-testid="induction-details">
            {detailRows.map(([label, value]) => <div key={label} className="grid grid-cols-3 gap-2 px-3 py-1.5"><dt className="text-xs text-foreground-500">{label}</dt><dd className="col-span-2 break-words">{value || "—"}</dd></div>)}
          </dl>
          {problem.sent ? <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-green-800">Sent to student support. You can still complete your induction; staff will correct your record.</p> : null}
          {problem.open ? <div className="space-y-2 rounded-md border border-background-300 p-3">
            <label htmlFor="induction-problem" className="block text-xs font-semibold text-foreground-700">What is wrong?</label>
            <textarea id="induction-problem" rows={3} maxLength={1000} className={INPUT} value={problem.note} onChange={(e) => setProblem({ ...problem, note: e.target.value })} />
            <div className="flex gap-2">
              <button type="button" className={WIZARD_PRIMARY_CLASS} disabled={busy || problem.note.trim().length < 5} onClick={() => void sendProblem()}>Send to staff</button>
              <button type="button" className="rounded-md border border-background-300 px-3.5 py-2 text-sm font-semibold" onClick={() => setProblem({ ...problem, open: false })}>Cancel</button>
            </div>
          </div> : <button type="button" className="text-sm font-semibold text-primary-700 underline" onClick={() => setProblem({ ...problem, open: true })} data-testid="induction-something-wrong">Something&apos;s wrong?</button>}
        </> : null}

        {form && step === "oshc" ? <div data-testid="induction-oshc">
          {fromApplication && card?.file.name === fromApplication ? <WizardNotice tone="info"><span data-testid="induction-oshc-from-application">We took {fromApplication} from your enrolment form. Check the details below, or remove it and upload another.</span></WizardNotice> : null}
          <WizardDocumentStep step={OSHC_STEP} docs={asDoc("oshc", card, OSHC_STEP.category)} pending={cardPending} dismissed={dismissed} dropzone camera
            onPickFiles={(files) => pickFile(files, "oshc")}
            onRetryUpload={(item) => { setCardPending([]); void readCard(item.file); }}
            onDropUpload={() => setCardPending([])}
            onRetryDoc={() => { if (card) void readCard(card.file); }}
            onDismissDoc={() => setDismissed((s) => new Set(s).add("oshc"))}
            onRemoveDoc={async () => { readSeq.current++; setCard(null); }}
            signedUrl={() => objectUrl(card)}
            deleteText={(name) => `Remove ${name}? It has not been sent yet; you can upload another file.`}
            fieldLabel={(key) => FIELD_OF_READ_KEY[key] ? OSHC_FIELD_LABELS[FIELD_OF_READ_KEY[key]] : undefined}
            onEditValue={(key, value) => { const field = FIELD_OF_READ_KEY[key]; if (field) setOshc((o) => ({ ...o, [field]: field === "coverType" ? normaliseCoverType(value) || value : value })); }}
            editedValue={(key) => { const field = FIELD_OF_READ_KEY[key]; return field ? oshc[field] : undefined; }} />
          {cardSettled && unreadFields.length ? <div className="mt-3 rounded-lg border border-background-200 p-3" data-testid="induction-oshc-manual">
            <p className="text-xs text-foreground-600">{card?.extraction === "done" ? "We couldn't read these. Enter them from your certificate:" : "Enter the details from your certificate:"}</p>
            <div className="mt-2 grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
              {unreadFields.map((key) => <label key={key} className="block text-xs">
                <span className="text-foreground-500">{OSHC_FIELD_LABELS[key]}{key === "start" || key === "coverType" ? "" : " *"}</span>
                {key === "coverType"
                  ? <SearchableSelect className={INPUT} value={oshc.coverType} onChange={(e) => setOshc({ ...oshc, coverType: e.target.value })} data-testid="oshc-coverType">
                      <option value="">Choose</option>{OSHC_COVER_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</SearchableSelect>
                  : key === "start" || key === "expiry" ? <DatePicker className={`${INPUT} text-left`} type="date" value={oshc[key]} clearable={key === "start"}
                      onChange={(e) => setOshc({ ...oshc, [key]: e.target.value })} data-testid={`oshc-${key}`} />
                  : <input className={INPUT} type="text" maxLength={key === "policyNumber" ? 60 : 120} value={oshc[key]}
                      onChange={(e) => setOshc({ ...oshc, [key]: e.target.value })} data-testid={`oshc-${key}`} />}
              </label>)}
            </div>
          </div> : null}
        </div> : null}

        {form && step === "photo" ? <div data-testid="induction-photo">
          <WizardDocumentStep step={PHOTO_STEP} docs={asDoc("photo", photo, PHOTO_STEP.category)} pending={photoPending} dismissed={dismissed} dropzone camera
            onPickFiles={(files) => pickFile(files, "photo")}
            onRetryUpload={() => setPhotoPending([])}
            onDropUpload={() => setPhotoPending([])}
            onRetryDoc={() => undefined}
            onDismissDoc={() => undefined}
            onRemoveDoc={async () => setPhoto(null)}
            signedUrl={() => objectUrl(photo)}
            deleteText={(name) => `Remove ${name}? It has not been sent yet; you can upload another photo.`} />
        </div> : null}

        {form && step === "checklist" && c ? <>
          <p>Read each topic. Open the policy or handbook where there is a link.</p>
          <ul className="max-h-72 divide-y divide-background-200 overflow-y-auto rounded-md border border-background-200" data-testid="induction-topics">
            {c.topics.map((t) => <li key={t.key} className="px-3 py-1.5">
              {t.link ? <a href={t.link} target="_blank" rel="noopener noreferrer" className="font-semibold text-primary-700 underline">{t.label}<i className="ri-external-link-line ml-1" aria-hidden="true" /></a> : <span className="font-semibold">{t.label}</span>}
              {t.details?.length ? <ul className="mt-0.5 text-xs text-foreground-600">{t.details.map((x) => <li key={x}>→ {x}</li>)}</ul> : null}
            </li>)}
          </ul>
          <label className="flex items-start gap-2 rounded-md bg-background-100 p-3 font-semibold">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} data-testid="induction-confirm-topics" />
            <span>{c.checklistConfirm}</span>
          </label>
        </> : null}

        {form && step === "consent" && c ? <>
          <section className="rounded-lg border border-background-200 p-3">
            <h3 className="font-heading font-semibold text-foreground-950">CCTV / video surveillance</h3>
            <p className="mt-1">{c.cctvIntro}</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-xs">{c.cctvPoints.map((x) => <li key={x}>{x}</li>)}</ul>
            <p className="mt-2 text-xs">{c.cctvStatement}</p>
            <p className="mt-2 text-xs font-semibold text-foreground-700">This is a condition of being on campus. Your signature at the end acknowledges it.</p>
          </section>
          <section className="rounded-lg border border-background-200 p-3" data-testid="induction-media">
            <h3 className="font-heading font-semibold text-foreground-950">Photo and media consent</h3>
            <p className="mt-1 rounded bg-sky-50 px-2 py-1 text-xs font-semibold text-sky-900">{c.consentNote}</p>
            {c.consentChoices.map((x) => <label key={x.key} className="mt-2 flex items-start gap-2">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={media[x.key]} onChange={(e) => setMedia({ ...media, [x.key]: e.target.checked })} data-testid={`induction-media-${x.key}`} />
              <span className="text-xs">{x.label}</span>
            </label>)}
            <p className="mt-2 text-xs text-foreground-600">{c.consentWithdrawal}</p>
          </section>
        </> : null}

        {form && step === "sign" && c ? <>
          <p>Sign once. Your signature and today&apos;s date (<b>{auDate(form.today)}</b>) go on:</p>
          <ul className="list-disc pl-5 text-xs">
            <li>the Student Induction Checklist declaration</li><li>the Student Enrolment Form declaration</li><li>the CCTV acknowledgement</li>
            <li>{media.publications || media.events ? "the photo / media consent (you are consenting to " + [media.publications && "publications", media.events && "future events"].filter(Boolean).join(" and ") + ")" : "not the photo / media consent: you left both boxes unticked"}</li>
          </ul>
          <DrawSignature onChange={setSignature} />
          {device ? <label className="flex items-start gap-2 rounded-md border border-primary-200 bg-primary-50 p-3">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={witnessed} onChange={(e) => setWitnessed(e.target.checked)} data-testid="induction-witness" />
            <span><b>Staff:</b> I witnessed {studentName || "the student"} complete this induction in person today.</span>
          </label> : null}
        </> : null}

        {form && done ? <>
          {waitingForStaff ? <p className="rounded-md bg-sky-50 px-3 py-2 text-sky-900" role="status" data-testid="induction-waiting"><i className="ri-time-line" aria-hidden="true" /> {WAITING_MESSAGE}</p>
          : <p className="rounded-md bg-green-50 px-3 py-2 text-green-900" role="status" data-testid="induction-complete"><i className="ri-checkbox-circle-line" aria-hidden="true" /> {DONE_MESSAGE} {form.inducted ? `(${form.inducted.witness ? "witnessed" : "recorded"} ${auDate(form.inducted.on)}${form.inducted.campus ? `, ${form.inducted.campus}` : ""}) ` : ""}{form.placementPending ? "We'll confirm your class timetable shortly." : "Your enrolment is now active."}</p>}
          {form.viewer === "staff" && form.placementProblem ? <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900" role="alert"><b>Induction done: placement needs attention.</b> {form.placementProblem}</p> : null}
          {form.submission?.documents.filter((x) => x.kind === "induction").slice(0, 1).map((x) => <button key={x.id} type="button" className="text-sm font-semibold text-primary-700 underline" onClick={() => void openQualificationDocument(x.id)}>Download your signed induction form</button>)}
          {c?.afterSteps.length ? <div><h3 className="font-heading font-semibold text-foreground-950">Next steps</h3>
            <ol className="mt-1 list-decimal space-y-1 pl-5 text-xs">{c.afterSteps.map((s) => <li key={s.title}><b>{s.title}</b>{s.text ? `: ${s.text}` : ""}{s.link ? <> <a className="text-primary-700 underline" href={s.link} target="_blank" rel="noopener noreferrer">Open</a></> : null}</li>)}</ol></div> : null}
        </> : null}
      </div>
    </WizardShell>
  );
}
