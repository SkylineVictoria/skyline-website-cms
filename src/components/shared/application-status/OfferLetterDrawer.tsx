import { Link, useNavigate } from "react-router-dom";
import EnrolAnyway from "@/pages/admin/components/EnrolAnyway";
import { pausedRefusal } from "@/pages/admin/lib/enrolmentPause";
import { useEffect, useMemo, useState } from "react";
import ActionDrawer from "./ActionDrawer";
import SegmentedControl from "@/components/shared/application-form/SegmentedControl";
import { DocumentRow, Dropzone, RowAction } from "@/components/shared/application-form/DocumentUpload";
import { FORM_LABEL } from "@/components/shared/application-form/Field";
import LetterPreview, { VariableCheck, type BuiltLetter } from "@/components/shared/offer-letter/LetterPreview";
import RichTextEditor from "@/pages/admin/components/RichTextEditor";
import {
  applicationCourses, coursePlanOptions, courseMeta, expandFor, setCoursePlan, issueTemplateLetter, letterValues, loadLetterRegistry, loadLetterTemplates, loadOfferConditions, saveOfferConditions, setCourseDiscount, toBase64,
  type ApplicationCourse, type CoursePlanChoice, type LetterTemplate, type LetterValues, type OfferDepositInput,
} from "@/lib/offerLetters";
import {
  baseKey, conditionsText, courseIndexOf, formatTyped, isOrientationKey, letterKeys, missingDetails, offerDetailBlocks, orientationError, withChargeValues, withCourseValues,
  type LetterValue, type LetterVariable, type ManualFill, type MissingDetail,
} from "../../../../supabase/functions/_shared/letter-variables";
import { formatMoney } from "@/lib/signingApi";
import { institutionToday } from "@/lib/timeZone";
import { useRecordDrawerClosed } from "@/router/recordDrawerCore";
import { offerDiscountRange, offerLetterMaxMib } from "@/pages/agency/lib/admissionsRules";
import { CcAgent } from "./CcAgent";
import { sendCc, useCcDefault } from "@/lib/ccAgent";
import { saveOfferSigningLayout } from "@/lib/offerSigningLayout";
import { issueOfferLetter, offerLetterRecipient, type OfferRecipient } from "@/pages/agency/lib/portalApplications";
import SearchableSelect from "@/components/ui/SearchableSelect";

/** The fee variables of the Fees section, in the letter's order (all from the course's fees in LMS; the total is LMS's too). */
const FEE_ORDER = ["fees.application", "fees.enrolment", "fees.registration", "fees.material", "fees.oshc", "fees.tuition", "fees.deposit"] as const;
const INPUT = "w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-400/40";
/** Variables that are not values of the application (page numbers, the initials line, offer conditions): not listed. */
const NOT_LISTED = new Set(["page.number", "page.total", "student.initial_line"]);
/** Cents of a money letter value ("1250.00"); null when it is not an amount. */
const centsOf = (rec: Record<string, LetterValue> | undefined, key: string): number | null => {
  const raw = rec?.[key]?.raw ?? ""; return /^-?[0-9]+(\.[0-9]+)?$/.test(raw) ? Math.round(Number(raw) * 100) : null;
};
/** The day before a yyyy-mm-dd date (the latest orientation date the picker offers); undefined without a date. */
const dayBefore = (iso: string): string | undefined => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return undefined;
  const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

export interface OfferApplication {
  id: string;
  reference: string;
  studentName: string;
  studentId: string | null;
  course?: { title: string; code: string } | null;
  intake?: string;
}

/** Where a missing detail is fixed: the course (course / intake / fee values), the application (the student's answers), or a settings screen. */
type FixAt = { kind: "course"; courseId: string } | { kind: "application" } | { kind: "text"; where: string };

/**
 * Issue offer letter (OFFER-AUTOFILL, owner 2026-12-07: "Template variables fill themselves; staff are asked only for the orientation
 * date"). From a template, every {{variable}} is filled from its source: the LMS course, the application's intake and the course's fees,
 * the application (student), the agent / agency, Website settings and Business Rules (application_letter_values). The values are shown
 * read-only here and in the preview. A course / intake / fee value (or a required one) the source does not have is listed with a link that
 * opens the course (or the application) in a drawer to fix it; Send stays disabled until it is there. The orientation date is the one
 * input: not in the past and before the course start date (Melbourne), checked here and again by the database. The student pays the
 * initial fees (Application / Enrolment fee + Material fee of every course on the offer) through Stripe after signing; the database
 * computes the amount from the course fees and refuses any other. Or upload a ready-made PDF.
 */
export default function OfferLetterDrawer({ application, onClose, onSent, reviewIssues = 0, initialTemplateId }: { application: OfferApplication; onClose: () => void; onSent: () => void; reviewIssues?: number;
  /** Document signing › New signing request (2026-11-21): the offer letter template chosen there is preselected. Applications omit it. */
  initialTemplateId?: string }) {
  const [mode, setMode] = useState<"template" | "upload">("template");
  const navigate = useNavigate();
  const [recipient, setRecipient] = useState<OfferRecipient | null>(null);
  const [registry, setRegistry] = useState<LetterVariable[] | null>(null);
  const [templates, setTemplates] = useState<LetterTemplate[] | null>(null);
  const [templateId, setTemplateId] = useState(initialTemplateId ?? "");
  const [values, setValues] = useState<LetterValues | null>(null);
  const [orientation, setOrientation] = useState<string | null>(null);
  const [orientationServerError, setOrientationServerError] = useState("");
  const [bodyEdit, setBodyEdit] = useState<string | null>(null);
  const [letter, setLetter] = useState<BuiltLetter | null>(null);
  const [showCheck, setShowCheck] = useState(false);
  const [showValues, setShowValues] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState("");
  const [override, setOverride] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [paused, setPaused] = useState("");
  // CC: the agent (or the agency's main email) gets a copy, on by default; recorded in the status history.
  const cc = useCcDefault(application.id);
  const [ccOn, setCcOn] = useState(true);
  // The application's course rows, for the discount each one carries into the letter (saved on the application with application_course_discount_set).
  const [appCourses, setAppCourses] = useState<ApplicationCourse[] | null>(null);
  const [planChoices, setPlanChoices] = useState<CoursePlanChoice[]>([]);
  const [discountOpen, setDiscountOpen] = useState(false);
  const [discountDraft, setDiscountDraft] = useState<Record<string, string>>({});
  // Offer conditions: kept on the application (portal_offer_conditions_set), changed here behind "Change conditions"; empty prints "Nil".
  const [conditions, setConditions] = useState("");
  const [conditionsDraft, setConditionsDraft] = useState<string | null>(null);

  const reloadValues = () => {
    void letterValues(application.id).then((next) => { setValues(next); setLetter(null); }, (e: Error) => setError(e.message));
    void applicationCourses(application.id).then(setAppCourses, () => setAppCourses([]));
    void coursePlanOptions(application.id).then(setPlanChoices, () => setPlanChoices([]));
    void loadOfferConditions(application.id).then((text) => setConditions(text ?? ""), () => setConditions(""));
  };
  // PLAN-SIDE (owner 2026-12-10): when more than one active plan matches the student's side, staff choose the plan the letter prints.
  const choosePlan = async (applicationCourseId: string, templateId: string) => {
    setBusy(`plan-${applicationCourseId}`); setError("");
    try { setPlanChoices(await setCoursePlan(applicationCourseId, templateId || null)); const next = await letterValues(application.id); setValues(next); setLetter(null); }
    catch (e) { setError(e instanceof Error ? e.message : "The payment plan could not be chosen."); }
    finally { setBusy(""); }
  };
  const saveConditions = async () => {
    if (conditionsDraft === null) return;
    setBusy("conditions"); setError("");
    try { setConditions(await saveOfferConditions(application.id, conditionsDraft)); setConditionsDraft(null); setLetter(null); }
    catch (e) { setError(e instanceof Error ? e.message : "The offer conditions could not be saved."); }
    finally { setBusy(""); }
  };
  useEffect(() => {
    void offerLetterRecipient(application.id).then(setRecipient, (e: Error) => setError(e.message));
    void loadLetterRegistry().then(setRegistry, (e: Error) => setError(e.message));
    reloadValues();
    reloadTemplates();
  }, [application.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // A course or the application fixed in its drawer: the letter is filled again from the sources.
  useRecordDrawerClosed(reloadValues);

  /** The application course row behind the n-th course of the letter values (by its id, else by order). */
  const courseRowFor = (course: Record<string, LetterValue>, n: number): ApplicationCourse | undefined => {
    const id = String(courseMeta(course)._courseId ?? "");
    return appCourses?.find((r) => r.id === id || r.courseId === id) ?? appCourses?.[n];
  };
  const saveDiscount = async (row: ApplicationCourse) => {
    const typed = discountDraft[row.id];
    if (typed === undefined) return;
    const percent = Number(typed);
    const range = offerDiscountRange(); // Business Rules finance.offer_discount_range (0 to 100 % today); the database checks it too.
    if (!typed.trim() || !Number.isFinite(percent) || percent < range.min || percent > range.max) { setError(`Enter a discount between ${range.min} and ${range.max} percent.`); return; }
    if (Math.abs(percent - row.discountPercent) < 0.001) { setDiscountDraft((d) => { const next = { ...d }; delete next[row.id]; return next; }); return; }
    setBusy(`discount-${row.id}`); setError("");
    try {
      await setCourseDiscount(row.id, percent);
      const [rows, next] = await Promise.all([applicationCourses(application.id), letterValues(application.id)]);
      setAppCourses(rows); setValues(next); setLetter(null);
      setDiscountDraft((d) => { const draft = { ...d }; delete draft[row.id]; return draft; });
    } catch (e) { setError(e instanceof Error ? e.message : "The discount could not be saved."); }
    finally { setBusy(""); }
  };
  /** Keep the selected template if it is still available. */
  function reloadTemplates() {
    setTemplates(null);
    void loadLetterTemplates().then((list) => {
      const usable = list.filter((t) => t.active).sort((a, b) => a.name.localeCompare(b.name));
      setTemplates(usable);
      setTemplateId((prev) => (prev && usable.some((t) => t.id === prev) ? prev : ""));
    }, (e: Error) => { setTemplates([]); setError(e.message); });
  }

  const template = templates?.find((t) => t.id === templateId) ?? null;
  const used = template ? { title: template.title, headerHtml: template.headerHtml, bodyHtml: bodyEdit ?? template.bodyHtml, footerHtml: template.footerHtml } : null;
  // Packaged offers: the course and fee variables of every course (key#n for the 2nd, 3rd... course).
  const flat = useMemo(() => (values ? withChargeValues(withCourseValues(values.values, values.courses), values.charges) : {}), [values]);
  const usedHtml = used ? expandFor(`${used.title}\n${used.headerHtml ?? ""}\n${used.bodyHtml ?? ""}\n${used.footerHtml ?? ""}`, values?.courses, values?.charges, Boolean(values?.context.gst)) : "";
  const dateFormat = values?.context.dateFormat ?? "DD/MM/YYYY";
  const usedKeys = useMemo(() => letterKeys(usedHtml), [usedHtml]);
  const byKey = useMemo(() => new Map((registry ?? []).map((v) => [v.key, v])), [registry]);

  // Missing in their source: course / intake / fee values and required ones block Send; an optional one prints blank.
  const missing = useMemo(() => (registry && values ? missingDetails(usedHtml, registry, flat).filter((m) => !isOrientationKey(m.key)) : []), [registry, values, usedHtml, flat]);
  const blocking = missing.filter(offerDetailBlocks);
  const blankOptional = missing.filter((m) => !offerDetailBlocks(m));

  // The orientation date: the one input (prefilled from the course's fee setup when it has one).
  const orientationKeys = usedKeys.filter(isOrientationKey);
  const sourceOrientation = flat["course.orientation"] && !flat["course.orientation"].missing ? String(flat["course.orientation"].raw ?? "").slice(0, 10) : "";
  const orientationIso = orientation ?? sourceOrientation;
  const firstStart = String(flat["offer.first_start_date"]?.raw || flat["course.start_date"]?.raw || "").slice(0, 10);
  const orientationProblem = orientationKeys.length ? orientationError(orientationIso, institutionToday(), firstStart, dateFormat) : "";
  const orientationShownError = orientationServerError || (orientation !== null || sourceOrientation ? orientationProblem : "");
  const orientationFills: ManualFill[] = orientationKeys.length && orientationIso && !orientationProblem
    ? orientationKeys.map((key) => ({ key, value: formatTyped({ format: "date" }, orientationIso, dateFormat), raw: orientationIso, mode: "letter" })) : [];
  // The preview prints an optional detail the source does not have as blank (the database does the same).
  const previewManual: ManualFill[] = useMemo(() => [...orientationFills, ...blankOptional.map((m): ManualFill => ({ key: m.key, value: "", mode: "blank" }))],
    [JSON.stringify(orientationFills), JSON.stringify(blankOptional.map((m) => m.key))]); // eslint-disable-line react-hooks/exhaustive-deps

  const inCms = typeof window !== "undefined" && window.location.pathname.startsWith("/admin");
  const courseIdFor = (key: string): string => {
    const n = courseIndexOf(key);
    const course = values?.courses?.[n];
    return String((course ? courseMeta(course)._courseId : "") || (n === 0 ? values?.context.courseId ?? "" : ""));
  };
  const fixAt = (detail: MissingDetail): FixAt => {
    const { key, variable } = detail;
    if (["course", "intake", "fee"].includes(variable.sourceKind) || /^(course|fees)\./.test(baseKey(key))) {
      const courseId = courseIdFor(key);
      return courseId ? { kind: "course", courseId } : { kind: "text", where: variable.source };
    }
    if (variable.group === "Student" || variable.group === "Application" || variable.sourceKind === "application") return { kind: "application" };
    return { kind: "text", where: flat[key]?.source ?? variable.source };
  };

  // Fees: read-only, as LMS has them (the course's fees for the application's intake).
  const feeKeys = FEE_ORDER.filter((k) => usedKeys.includes(k));
  const rawCents = (key: string): number | null => { const raw = flat[key]?.raw ?? ""; return /^-?[0-9]+(\.[0-9]+)?$/.test(raw) ? Math.round(Number(raw) * 100) : null; };
  const discountPct = Number(String(values?.courses?.[0]?.["fees.discount_percent"]?.raw ?? values?.values["fees.discount_percent"]?.raw ?? "0").replace("%", "")) || 0;
  // PAYMENT-CHARTS (client clarification 1, 2026-12-09): the initial fees paid through Stripe after signing = the Application / Enrolment fee
  // plus the Material fee of each qualification (fees.deposit, computed by the database from Course setup › Fees; never typed). A packaged
  // offer pays the sum over its courses; the database computes the same sum and refuses a different amount.
  const feeCourses = useMemo(() => {
    const list = values?.courses?.length ? values.courses : values ? [flat] : [];
    return list.map((course, n) => ({
      n, title: String(courseMeta(course)._title ?? course["course.name"]?.value ?? `Course ${n + 1}`),
      enrolment: centsOf(course, "fees.enrolment") ?? centsOf(course, "fees.application"), material: centsOf(course, "fees.material"),
      deposit: centsOf(course, "fees.deposit"), plan: course["fees.payment_plan"] && !course["fees.payment_plan"].missing ? course["fees.payment_plan"].value : "",
    }));
  }, [values, flat]);
  const depositCents = feeCourses.some((c) => c.deposit != null) ? feeCourses.reduce((s, c) => s + (c.deposit ?? 0), 0) : rawCents("fees.deposit");
  const depositOk = depositCents != null && depositCents >= 50;
  const depositInput = (): OfferDepositInput | null => (depositOk ? { amount: depositCents! / 100, currency: "AUD", description: "Initial fees (enrolment and material)" } : null);

  // Every value the letter prints, read-only (what the template uses, in its order).
  const filledRows = useMemo(() => usedKeys.filter((key) => !NOT_LISTED.has(key) && !isOrientationKey(key) && byKey.get(baseKey(key)) && byKey.get(baseKey(key))!.sourceKind !== "render")
    .map((key) => { const variable = byKey.get(baseKey(key))!; return { key, variable, label: courseIndexOf(key) ? `${variable.label} (course ${courseIndexOf(key) + 1})` : variable.label, value: flat[key] }; }),
  [usedKeys, byKey, flat]);

  const focusOrientation = () => {
    const el = document.getElementById("offer-orientation");
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    window.setTimeout(() => el?.focus(), 150);
  };
  const onMark = (key: string) => {
    if (isOrientationKey(key)) { focusOrientation(); return; }
    document.querySelector('[data-testid="offer-missing"]')?.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  const pickFile = (files: FileList | null) => {
    const picked = files?.[0];
    setError("");
    if (!picked) return;
    if (!/\.pdf$/i.test(picked.name) && picked.type !== "application/pdf") { setError("Upload the letter as a PDF."); return; }
    if (picked.size > offerLetterMaxMib() * 1024 * 1024) { setError(`The letter must be ${offerLetterMaxMib()} MB or smaller.`); return; }
    setFile(picked);
  };

  const mismatch = Boolean(recipient?.declarationMismatch);
  // Open review problems (validation errors) block the letter unless an admin overrides them with a note.
  const needsOverride = mismatch || reviewIssues > 0;
  const fileName = `Offer letter ${application.reference || application.studentName}.pdf`.replace(/[\\/:*?"<>|]+/g, " ");
  const templateReady = Boolean(template && letter && values && registry) && blocking.length === 0 && !orientationProblem && depositOk && conditionsDraft === null;
  const ready = Boolean(recipient?.email) && (!needsOverride || override.trim().length > 0) && !busy && (mode === "template" ? templateReady : Boolean(file));

  const send = async (overrideReason?: string) => {
    if (!ready) return;
    setBusy("send"); setError(""); setOrientationServerError(""); setPaused("");
    try {
      let issued: { id: string; bytes: Uint8Array; placed?: BuiltLetter["placed"] } | null = null;
      if (mode === "upload" && file) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        issued = { id: (await issueOfferLetter({ applicationId: application.id, source: "upload", fileName: file.name, contentBase64: toBase64(bytes), templateId: null, message: message.trim(), overrideNote: needsOverride ? override.trim() : "", overrideReason })).id, bytes };
      } else if (template && letter) {
        issued = { id: (await issueTemplateLetter({ applicationId: application.id, templateId: template.id, templateVersion: template.version, fileName, contentBase64: toBase64(letter.bytes),
          manual: orientationFills, conditions, message: message.trim(), overrideNote: needsOverride ? override.trim() : "", payment: depositInput(), overrideReason })).id, bytes: letter.bytes, placed: letter.placed };
      }
      if (ccOn) await sendCc(application.id, "offer_letter_issued", cc);
      // The student signs online: where (initials, signature, date) is read from the letter and stored before the email goes
      // (the notification worker waits for it, up to 3 minutes).
      if (issued) await saveOfferSigningLayout(issued.id, issued.bytes, issued.placed);
      onSent();
    } catch (e) {
      const text = e instanceof Error ? e.message : "The offer letter could not be sent.";
      // COURSE-ENROLMENT-PAUSE: a paused course shows its message; an Admin may send anyway with a reason.
      const pausedText = pausedRefusal(e as { hint?: string; message?: string });
      if (pausedText) setPaused(pausedText);
      else if (/orientation date/i.test(text)) { setOrientationServerError(text); focusOrientation(); } else setError(text);
      setBusy("");
    }
  };
  const waiting = blocking.length + (orientationProblem ? 1 : 0) + (depositOk || blocking.some((b) => b.key === "fees.deposit") ? 0 : 1);
  const sendLabel = mode === "template" && waiting ? `Send (${waiting} ${waiting === 1 ? "detail" : "details"} missing)` : "Send offer letter";

  return (
    <ActionDrawer title="Issue offer letter" testId="offer-letter-drawer" wide={mode === "template"}
      subtitle={<>{application.studentName || "Application"}{application.reference ? <> &middot; {application.reference}</> : null}</>}
      busy={busy === "send"} onClose={onClose}
      footer={<>
        <button type="button" onClick={onClose} disabled={busy === "send"} className="h-9 cursor-pointer rounded-lg border border-background-300 px-3 text-sm font-medium text-foreground-700 hover:bg-background-100 disabled:opacity-50">Cancel</button>
        <button type="button" onClick={() => void send()} disabled={!ready} data-testid="send-offer-letter"
          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-primary-500 px-3 text-sm font-medium text-background-50 hover:bg-primary-600 disabled:cursor-not-allowed disabled:opacity-60">
          {busy === "send" ? <i className="ri-loader-4-line animate-spin" aria-hidden="true" /> : <i className="ri-send-plane-line" aria-hidden="true" />}
          {sendLabel}
        </button>
      </>}>
      <div className={mode === "template" ? "grid gap-5 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]" : ""}>
        {mode === "template" && template && bodyEdit !== null ? (
          // The wording editor takes the whole drawer: the toolbar and the Insert variable panel beside a tall text area that scrolls on its own.
          <section className="min-w-0 lg:col-span-2" data-testid="offer-wording-section">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-foreground-950">Wording of this letter <span className="font-normal text-foreground-500">· changes apply to this letter only; the template stays as it is</span></p>
              <button type="button" onClick={() => setBodyEdit(null)} data-testid="offer-edit-wording" className="text-xs font-medium text-foreground-700 underline underline-offset-2 hover:text-primary-700">Discard my wording changes</button>
            </div>
            <RichTextEditor mode="document" value={bodyEdit} onChange={setBodyEdit} letterVariables={registry ?? []} minHeight={Math.max(360, Math.round(window.innerHeight * 0.6))} maxHeight="62vh" label="Wording of this letter" testId="offer-wording-editor" />
          </section>
        ) : null}
        <div className="space-y-4">
          <div className="rounded-lg border border-background-200 bg-background-100/60 px-3 py-2.5" data-testid="offer-recipient">
            <p className={FORM_LABEL}>Sends to</p>
            {recipient ? (
              <>
                <p className="mt-1 text-sm text-foreground-900">
                  <span className="mr-1.5 rounded-full bg-background-50 px-2 py-0.5 text-2xs font-semibold uppercase tracking-wide text-foreground-700 ring-1 ring-background-200">{recipient.kind === "agent" ? "Agent" : "Student"}</span>
                  {recipient.name || "Unnamed"} <span className="text-foreground-500">&lt;{recipient.email || "no email"}&gt;</span>
                </p>
                <p className="mt-0.5 text-xs text-foreground-500">{recipient.reason}.</p>
              </>
            ) : <p className="mt-1 text-sm text-foreground-500">Working out the recipient&hellip;</p>}
            <CcAgent cc={cc} on={ccOn} onChange={setCcOn} recipientEmail={recipient?.email} />
          </div>

          {needsOverride ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5" data-testid="offer-mismatch">
              {mismatch ? <p className="flex items-start gap-1.5 text-sm text-amber-900"><i className="ri-error-warning-line text-base leading-none" aria-hidden="true" />The declarant name and digital signature on the declaration do not match.</p> : null}
              {reviewIssues > 0 ? <p className="flex items-start gap-1.5 text-sm text-amber-900" data-testid="offer-review-issues"><i className="ri-error-warning-line text-base leading-none" aria-hidden="true" />{reviewIssues === 1 ? "1 review item is still open" : `${reviewIssues} review items are still open`} (see Review). An admin can issue the letter anyway with a note.</p> : null}
              <label htmlFor="offer-override" className={`${FORM_LABEL} mt-2 block`}>Note to issue anyway <span className="text-red-600" aria-hidden="true">*</span></label>
              <textarea id="offer-override" rows={2} maxLength={500} value={override} onChange={(e) => setOverride(e.target.value)} placeholder="e.g. Confirmed with the student by phone" className={`mt-1 ${INPUT}`} />
            </div>
          ) : null}

          <SegmentedControl<"template" | "upload"> label="How to make the letter" value={mode} onChange={setMode} testId="offer-mode"
            options={[{ value: "template", label: "Use template", icon: "ri-file-text-line" }, { value: "upload", label: "Upload letter", icon: "ri-upload-2-line" }]} />

          {mode === "template" ? (
            <>
              {templates?.length === 0 ? (
                <div className="rounded-lg border border-dashed border-background-300 bg-background-100/50 px-4 py-5 text-center" data-testid="offer-no-template">
                  <i className="ri-file-text-line text-2xl text-foreground-400" aria-hidden="true" />
                  <p className="mt-1 text-sm font-semibold text-foreground-900">No offer letter template yet</p>
                  <p className="mt-0.5 text-xs text-foreground-600">Student letters live in Sign &rsaquo; Templates (For: Students / Applications).</p>
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                    <button type="button" data-testid="offer-create-template"
                      onClick={() => navigate("/admin/signing/templates?new=student_offer_letter")}
                      className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-primary-500 px-3 text-sm font-medium text-background-50 hover:bg-primary-600">
                      <i className="ri-add-line" aria-hidden="true" />Create template
                    </button>
                    <button type="button" onClick={reloadTemplates} className="h-9 cursor-pointer rounded-lg border border-background-300 px-3 text-sm font-medium text-foreground-700 hover:bg-background-100">Refresh</button>
                  </div>
                  <button type="button" onClick={() => setMode("upload")} data-testid="offer-upload-instead" className="mt-2 text-xs font-medium text-foreground-700 underline underline-offset-2 hover:text-primary-700">Upload letter instead</button>
                </div>
              ) : (
                <div>
                  <label htmlFor="offer-template" className={`${FORM_LABEL} mb-1 block`}>Template</label>
                  <SearchableSelect id="offer-template" value={templateId} disabled={!templates?.length} onChange={(e) => { setTemplateId(e.target.value); setBodyEdit(null); setLetter(null); }}
                    className="h-10 w-full rounded-lg border border-background-300 bg-background-50 px-3 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-400/40">
                    <option value="">{templates === null ? "Loading templates…" : "Choose a template"}</option>
                    {templates?.map((t) => <option key={t.id} value={t.id}>{t.name} · v{t.version}</option>)}
                  </SearchableSelect>
                </div>
              )}

              {template && registry && values && orientationKeys.length ? (
                <div data-testid="offer-orientation-field">
                  <label htmlFor="offer-orientation" className={`${FORM_LABEL} mb-1 block`}>Orientation date <span className="text-red-600" aria-hidden="true">*</span></label>
                  <input id="offer-orientation" type="date" value={orientationIso} min={institutionToday()} max={dayBefore(firstStart)} data-testid="offer-orientation"
                    aria-invalid={Boolean(orientationShownError)} aria-describedby="offer-orientation-help"
                    onChange={(e) => { setOrientation(e.target.value); setOrientationServerError(""); }}
                    className={`${INPUT} ${orientationShownError ? "border-red-400 focus:border-red-500 focus:ring-red-300/40" : ""}`} />
                  {orientationShownError
                    ? <p id="offer-orientation-help" className="mt-1 text-xs text-red-700" role="alert" data-testid="offer-orientation-error">{orientationShownError}</p>
                    : <p id="offer-orientation-help" className="mt-1 text-xs text-foreground-500">Before the course start date{firstStart ? ` (${formatTyped({ format: "date" }, firstStart, dateFormat)})` : ""}, not in the past. The only detail you enter: everything else comes from the course, the application and Settings.</p>}
                </div>
              ) : null}

              {template && registry && values && blocking.length ? (
                <section className="rounded-lg border border-amber-300 bg-amber-50/60 p-3" data-testid="offer-missing" aria-label="Missing in the system">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-foreground-950">Missing in the system <span className="ml-1 rounded-full bg-amber-200 px-2 py-0.5 text-xs text-amber-950" data-testid="offer-missing-count">{blocking.length}</span></p>
                    <button type="button" onClick={reloadValues} className="text-xs font-medium text-foreground-700 underline underline-offset-2" data-testid="offer-missing-refresh">Refresh</button>
                  </div>
                  <p className="mb-2 mt-0.5 text-xs text-foreground-700">Fill these where they come from; they cannot be typed in here. Send stays disabled until they are there.</p>
                  <ul className="space-y-1.5">
                    {blocking.map((detail) => {
                      const at = fixAt(detail);
                      return (
                        <li key={detail.key} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 rounded-md border border-amber-200 bg-background-50 px-2.5 py-1.5 text-sm" data-testid="offer-missing-item" data-key={detail.key}>
                          <span><span className="font-medium text-foreground-900">{detail.label}</span> <span className="text-2xs text-foreground-500">· {flat[detail.key]?.source ?? detail.variable.source}</span></span>
                          {at.kind === "course" && inCms ? <Link to={`/admin/lms/courses?course=${encodeURIComponent(at.courseId)}`} className="text-xs font-medium text-primary-700 underline underline-offset-2" data-testid="offer-missing-fix">Open course setup</Link>
                            : at.kind === "application" && inCms ? <Link to={`/admin/applications/${encodeURIComponent(application.id)}`} className="text-xs font-medium text-primary-700 underline underline-offset-2" data-testid="offer-missing-fix">Open application</Link>
                            : <span className="text-xs text-foreground-600">Set it in {at.kind === "text" ? at.where : at.kind === "course" ? "Course setup" : "the application"}</span>}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ) : null}

              {template && values?.courses?.length ? (
                <section className="rounded-lg border border-background-200 bg-background-100/60 p-3" data-testid="offer-courses" aria-label="Courses and fees">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-foreground-950">Courses and fees</p>
                    {appCourses?.length ? <button type="button" onClick={() => setDiscountOpen((v) => !v)} className="text-xs font-medium text-foreground-700 underline underline-offset-2" data-testid="offer-discount-toggle">{discountOpen ? "Done" : "Change discount"}</button> : null}
                  </div>
                  <p className="mb-2 mt-0.5 text-xs text-foreground-600">From the course's fees for the application's intake{inCms && values.context.courseId ? <> · <Link className="font-medium underline underline-offset-2" to={`/admin/lms/courses?course=${encodeURIComponent(values.context.courseId)}`} data-testid="offer-fees-link">Open course setup</Link></> : null}. A discount is taken off the tuition and printed only when there is one.</p>
                  <ul className="space-y-2">
                    {values.courses.map((course, n) => {
                      const meta = courseMeta(course);
                      const row = courseRowFor(course, n);
                      const title = String(meta._title ?? course["course.name"]?.value ?? `Course ${n + 1}`);
                      const percent = course["fees.discount_percent"]?.value;
                      return (
                        <li key={row?.id ?? n} className="flex flex-wrap items-center gap-2 rounded-md border border-background-200 bg-background-50 px-2.5 py-2" data-testid="offer-course" data-discount={row?.discountPercent ?? 0}>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-foreground-900">{title}</p>
                            <p className="text-xs text-foreground-600">Total {course["fees.total"]?.value || "not set"}{meta._discount === true ? <span className="ml-1 rounded-full bg-emerald-100 px-1.5 py-0.5 text-2xs font-semibold text-emerald-800" data-testid="offer-course-discount">{percent || `${row?.discountPercent ?? 0}%`} discount</span> : null}</p>
                          </div>
                          {(() => {
                            const pc = row ? planChoices.find((p) => p.applicationCourseId === row.id) : undefined;
                            if (!pc || pc.options.length < 2) return null;
                            const sideText = pc.side === "coe" ? "CoE" : pc.side === "voe" ? "VoE" : "this";
                            return <label className="flex w-full flex-wrap items-center gap-2 text-xs text-foreground-700" data-testid="offer-plan-choice">Payment plan ({pc.options.length} match {sideText} students)
                              <select value={pc.chosenId ?? ""} disabled={busy === `plan-${pc.applicationCourseId}`} onChange={(e) => void choosePlan(pc.applicationCourseId, e.target.value)} data-testid={`offer-plan-select-${n}`}
                                className={`rounded-lg border bg-background-50 px-2 py-1 text-sm ${pc.planId ? "border-background-300" : "border-amber-400"}`}>
                                <option value="">Choose the plan…</option>
                                {pc.options.map((o) => <option key={o.id} value={o.id}>{o.name} v{o.version} ({o.studyLoad === "both" ? "CoE and VoE" : o.studyLoad === "coe" ? "CoE" : "VoE"}{o.instalments ? `, ${o.instalments} instalments` : ""})</option>)}
                              </select></label>;
                          })()}
                          {discountOpen && row ? (
                            <label className="flex items-center gap-1.5 text-xs text-foreground-700">Discount %
                              <input type="number" min={offerDiscountRange().min} max={offerDiscountRange().max} step={0.5} inputMode="decimal" disabled={busy.startsWith("discount")} data-testid={`course-discount-${n}`}
                                value={discountDraft[row.id] ?? String(row.discountPercent)}
                                onChange={(e) => setDiscountDraft((d) => ({ ...d, [row.id]: e.target.value }))}
                                onBlur={() => void saveDiscount(row)}
                                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                                className="w-20 rounded-lg border border-background-300 bg-background-50 px-2 py-1 text-sm focus:border-primary-500 focus:outline-none" />
                            </label>
                          ) : null}
                          {busy === `discount-${row?.id}` ? <i className="ri-loader-4-line animate-spin text-foreground-500" aria-label="Saving" /> : null}
                        </li>
                      );
                    })}
                  </ul>
                  {feeKeys.length ? (
                    <dl className="mt-2 divide-y divide-background-200 rounded-md border border-background-200 bg-background-50 text-sm" data-testid="offer-fees">
                      {feeKeys.map((key) => {
                        const variable = byKey.get(key); const v = flat[key];
                        return (
                          <div key={key} className="flex items-center justify-between gap-3 px-2.5 py-1.5" data-testid="offer-fee" data-key={key}>
                            <dt className="text-foreground-700">{variable?.label ?? key}</dt>
                            <dd className={v && !v.missing ? "font-medium text-foreground-950" : "text-amber-900"}>{v && !v.missing ? v.value : "not set"}</dd>
                          </div>
                        );
                      })}
                      {discountPct > 0 ? <div className="flex items-center justify-between px-2.5 py-1.5" data-testid="offer-fee-discount"><dt className="text-foreground-700">Discount {discountPct}% of tuition</dt><dd className="font-medium text-emerald-800">− {flat["fees.discount_amount"]?.value ?? ""}</dd></div> : null}
                      {usedKeys.includes("fees.total") ? <div className="flex items-center justify-between bg-background-100 px-2.5 py-1.5" data-testid="offer-fee-total"><dt className="font-semibold text-foreground-950">Total fees</dt><dd className="font-semibold text-foreground-950">{flat["fees.total"] && !flat["fees.total"].missing ? flat["fees.total"].value : "not set"}</dd></div> : null}
                    </dl>
                  ) : null}
                </section>
              ) : null}

              {template && values && usedKeys.includes("offer.conditions") ? (
                <section className="rounded-lg border border-background-200 bg-background-100/60 p-3" data-testid="offer-conditions-section" aria-label="Offer conditions">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-foreground-950">Offer conditions</p>
                    {conditionsDraft === null
                      ? <button type="button" onClick={() => setConditionsDraft(conditions)} className="text-xs font-medium text-foreground-700 underline underline-offset-2" data-testid="offer-conditions-change">Change conditions</button>
                      : <span className="flex items-center gap-3">
                          <button type="button" onClick={() => setConditionsDraft(null)} disabled={busy === "conditions"} className="text-xs font-medium text-foreground-700 underline underline-offset-2">Cancel</button>
                          <button type="button" onClick={() => void saveConditions()} disabled={busy === "conditions"} className="text-xs font-semibold text-primary-700 underline underline-offset-2" data-testid="offer-conditions-save">{busy === "conditions" ? "Saving…" : "Save"}</button>
                        </span>}
                  </div>
                  {conditionsDraft === null
                    ? <p className="mt-0.5 whitespace-pre-line text-xs text-foreground-800" data-testid="offer-conditions-text">{conditionsText(conditions)}</p>
                    : <>
                        <textarea rows={3} maxLength={2000} value={conditionsDraft} onChange={(e) => setConditionsDraft(e.target.value)} placeholder="One per line. Leave empty for Nil." aria-label="Offer conditions" className={`mt-1 ${INPUT}`} data-testid="offer-conditions" />
                        <p className="mt-0.5 text-2xs text-foreground-500">Saved on the application (recorded); the letter prints them, or "Nil" when empty.</p>
                      </>}
                </section>
              ) : null}

              {template && values ? (
                <section className="rounded-lg border border-background-200 bg-background-100/60 p-3" data-testid="offer-deposit" aria-label="Initial fees">
                  <p className="text-sm font-semibold text-foreground-950">Initial fees</p>
                  {/* // rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): initial fees = Application / Enrolment fee + Material fee per qualification, computed by the database from the course fees; fixed, no configurable value. */}
                  <p className="mt-0.5 text-xs text-foreground-600">Initial fees (enrolment and material): the Application / Enrolment fee and the Material fee from each course's fees. They are non-tuition fees, never taken off the tuition.</p>
                  <dl className="mt-2 divide-y divide-background-200 rounded-md border border-background-200 bg-background-50 text-sm" data-testid="offer-initial-fees">
                    {feeCourses.map((c) => (
                      <div key={c.n} className="px-2.5 py-1.5">
                        {feeCourses.length > 1 ? <p className="text-xs font-semibold text-foreground-800">{c.title}</p> : null}
                        <div className="flex items-center justify-between gap-3"><dt className="text-foreground-700">Application / Enrolment fee</dt><dd className="font-medium">{c.enrolment != null ? formatMoney(c.enrolment, "AUD") : "not set"}</dd></div>
                        <div className="flex items-center justify-between gap-3"><dt className="text-foreground-700">Material fee</dt><dd className="font-medium">{c.material != null ? formatMoney(c.material, "AUD") : "not set"}</dd></div>
                        {c.plan ? <p className="mt-1 text-xs text-foreground-600" data-testid="offer-plan-summary">Payment plan: {c.plan}</p> : null}
                      </div>
                    ))}
                    {depositOk ? <div className="flex items-center justify-between bg-background-100 px-2.5 py-1.5"><dt className="font-semibold text-foreground-950">Initial fees{feeCourses.length > 1 ? " (all courses)" : ""}</dt><dd className="font-semibold text-foreground-950">{formatMoney(depositCents!, "AUD")}</dd></div> : null}
                  </dl>
                  {depositOk
                    ? <p className="mt-1 text-xs text-foreground-800" data-testid="offer-deposit-line">Student pays <strong>{formatMoney(depositCents!, "AUD")}</strong> (initial fees{feeCourses.length > 1 ? " of every course on the offer" : ""}). Signing takes no payment: when the offer is accepted an invoice per qualification is made on the application and emailed with the pay link (Initial fees on the application: split, payments, reminders).</p>
                    : <p className="mt-1 text-xs text-amber-900" data-testid="offer-deposit-missing">No initial fees for this intake. Set the Application / Enrolment fee and the Material fee in the course's fees{inCms && values.context.courseId ? <> (<Link className="font-medium underline underline-offset-2" to={`/admin/lms/courses?course=${encodeURIComponent(values.context.courseId)}`}>Open course setup</Link>)</> : null}.</p>}
                </section>
              ) : null}

              {template && registry && values ? (
                <section className="rounded-lg border border-background-200 bg-background-100/60 p-3" data-testid="offer-filled" aria-label="Filled from the system">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-foreground-950"><i className="ri-lock-line mr-1 text-foreground-500" aria-hidden="true" />Filled from the system <span className="font-normal text-foreground-500">· {filledRows.length} values</span></p>
                    <button type="button" onClick={() => setShowValues((v) => !v)} className="text-xs font-medium text-foreground-700 underline underline-offset-2" data-testid="offer-filled-toggle">{showValues ? "Hide values" : "Show values"}</button>
                  </div>
                  {blankOptional.length ? <p className="mt-0.5 text-xs text-foreground-600" data-testid="offer-blank-optional">Not in the application, printed blank: {blankOptional.map((m) => m.label).join(", ")}.</p> : null}
                  {showValues ? (
                    <dl className="mt-2 max-h-80 divide-y divide-background-200 overflow-y-auto rounded-md border border-background-200 bg-background-50 text-xs" data-testid="offer-filled-list">
                      {filledRows.map(({ key, label, value, variable }) => (
                        /* // rule-policy: technical offer-autofill 2026-12-07 owner (OFFER-AUTOFILL): values read-only from their sources, the Stripe amount is the stored deposit; fixed, no configurable value. */
                        <div key={key} className="grid grid-cols-[minmax(0,40%)_minmax(0,1fr)] gap-2 px-2.5 py-1.5" data-key={key}>
                          <dt className="text-foreground-600" title={value?.source ?? variable.source}>{label}</dt>
                          <dd className={value && !value.missing ? "break-words text-foreground-950" : "text-amber-900"}>{variable.sourceKind === "entered" ? conditionsText(conditions) : value && !value.missing ? value.value : offerDetailBlocks({ key, variable }) ? "missing" : "blank"}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </section>
              ) : null}

              {template && bodyEdit === null ? (
                <div>
                  <button type="button" onClick={() => setBodyEdit(template.bodyHtml ?? "")} data-testid="offer-edit-wording"
                    className="text-xs font-medium text-foreground-700 underline underline-offset-2 hover:text-primary-700">
                    Edit the wording for this letter
                  </button>
                </div>
              ) : null}
            </>
          ) : (
            <div className="space-y-3">
              {file ? (
                <DocumentRow filename={file.name} pill={{ text: "Ready to send", tone: "ready" }}
                  actions={<RowAction title="Remove" icon="ri-delete-bin-line" label={`Remove ${file.name}`} onClick={() => setFile(null)} />} />
              ) : <Dropzone id="offer-upload" label="Choose the signed letter or drop it here" hint={`PDF · max ${offerLetterMaxMib()} MB`} accept=".pdf,application/pdf" onFiles={pickFile} testId="offer-dropzone" />}
            </div>
          )}

          <div>
            <label htmlFor="offer-message" className={`${FORM_LABEL} mb-1 block`}>Message (optional)</label>
            <textarea id="offer-message" rows={3} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Added to the email with the letter" className={INPUT} />
          </div>
          {error ? <p className="text-sm text-red-700" role="alert">{error}</p> : null}
          {/* // rule-policy: technical course-enrolment-pause 2026-12-08 owner (COURSE-ENROLMENT-PAUSE): paused course sides shown / refused with an Admin override; no configurable value. */}
          {paused ? <EnrolAnyway message={paused} busy={busy === "send"} onOverride={(reason) => send(reason)} /> : null}
        </div>

        {mode === "template" ? (
          <div className="min-w-0 space-y-3">
            {used && registry && values ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-foreground-950">Preview {letter ? <span className="font-normal text-foreground-500">· {letter.pages} {letter.pages === 1 ? "page" : "pages"} · A4</span> : null}</p>
                  <button type="button" onClick={() => setShowCheck((v) => !v)} className="text-xs font-medium text-foreground-700 underline underline-offset-2" data-testid="toggle-variable-check">
                    {showCheck ? "Hide variable check" : "Variable check"}
                  </button>
                </div>
                {showCheck ? <VariableCheck html={usedHtml} registry={registry} values={flat} manual={previewManual} courses={values.courses} /> : null}
                <LetterPreview input={{ template: used, registry, values: values.values, courses: values.courses, charges: values.charges, gst: Boolean(values.context.gst), manual: previewManual, conditions }} onBuilt={(made) => setLetter(made)} onMark={onMark} testId="offer-letter-preview" />
              </>
            ) : (
              // A clean A4-shaped placeholder until a template is selected and the letter is made.
              <div className="flex aspect-[1/1.414] max-h-[70vh] w-full flex-col items-center justify-center rounded-lg border border-dashed border-background-300 bg-background-100/50 px-6 text-center" data-testid="offer-preview-placeholder">
                <i className={`${templates === null ? "ri-loader-4-line animate-spin" : "ri-file-paper-2-line"} text-3xl text-foreground-400`} aria-hidden="true" />
                <p className="mt-2 text-sm font-medium text-foreground-700">{templates === null ? "Loading the letter…" : templates.length === 0 ? "The preview appears here once there is a template." : "Preparing the preview…"}</p>
                <p className="mt-0.5 text-xs text-foreground-500">A4, with the header and footer on every page.</p>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </ActionDrawer>
  );
}
