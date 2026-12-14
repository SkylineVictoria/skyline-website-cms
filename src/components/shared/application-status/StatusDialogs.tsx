import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useRecordDrawerClosed } from "@/router/recordDrawerCore";
import { copyApplicationDocumentsToQualifications } from "@/lib/qualification";
import { createPortal } from "react-dom";
import ActionDrawer from "./ActionDrawer";
import OfferLetterDrawer, { type OfferApplication } from "./OfferLetterDrawer";
import SegmentedControl from "@/components/shared/application-form/SegmentedControl";
import { DocumentRow, Dropzone, RowAction } from "@/components/shared/application-form/DocumentUpload";
import { FORM_LABEL } from "@/components/shared/application-form/Field";
import { reasonsFor, statusInfo, useApplicationStatuses, type StatusAction } from "@/lib/applicationStatuses";
import { letterValues, toBase64 } from "@/lib/offerLetters";
import { changeApplicationStatus, issueCoeVoe, issueCoeVoeCheck, offerLetterRecipient, recordInduction, type CoeIssueCheck, type OfferRecipient } from "@/pages/agency/lib/portalApplications";
import { CcAgent } from "./CcAgent";
import { sendCc, useCcDefault } from "@/lib/ccAgent";
import { ruleNumber } from "@/lib/businessRules";
import SearchableSelect from "@/components/ui/SearchableSelect";
import EnrolAnyway from "@/pages/admin/components/EnrolAnyway";
import { pausedRefusal } from "@/pages/admin/lib/enrolmentPause";
import { useOverlayRoot } from "@/router/recordDrawerCore";

/** Business Rules admissions.registration_coe_voe_pdf_mib (3 MB today), never above the 3 MB the database stores. */
const coeMaxMib = () => Math.min(3, ruleNumber("admissions.registration_coe_voe_pdf_mib", 3));

const INPUT = "w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-400/40";
export interface DialogApplication { id: string; reference: string; studentName: string }
export interface StatusResult { status: string; label: string; from?: string; undoable?: boolean }

/** A centred in-app dialog: fade and scale (150 ms); Esc or the backdrop cancel unless a request is running. */
function Modal({ title, busy, onClose, children, footer, testId }: { title: string; busy: boolean; onClose: () => void; children: ReactNode; footer: ReactNode; testId?: string }) {
  const overlayRoot = useOverlayRoot();
  const panel = useRef<HTMLDivElement>(null);
  const busyRef = useRef(busy); busyRef.current = busy;
  const closeRef = useRef(onClose); closeRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !busyRef.current) closeRef.current(); };
    document.addEventListener("keydown", onKey);
    panel.current?.querySelector<HTMLElement>("select, textarea, input")?.focus();
    return () => { document.removeEventListener("keydown", onKey); opener?.focus?.(); };
  }, []);
  return createPortal(
    <div className="popup-drawer modal-backdrop-in fixed inset-0 z-[90] flex items-center justify-center bg-foreground-950/40 p-4" role="presentation" onClick={() => { if (!busy) onClose(); }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={title} data-testid={testId} onClick={(e) => e.stopPropagation()}
        className="modal-in w-full max-w-md rounded-xl border border-background-200 bg-background-50 shadow-xl">
        <div className="border-b border-background-200 px-5 py-3.5"><h2 className="font-heading text-base font-semibold text-foreground-950">{title}</h2></div>
        <div className="space-y-3 px-5 py-4">{children}</div>
        <div className="flex items-center justify-end gap-2 border-t border-background-200 px-5 py-3">{footer}</div>
      </div>
    </div>,
    overlayRoot,
  );
}
const Who = ({ application }: { application: DialogApplication }) => (
  <p className="text-sm text-foreground-700" data-testid="dialog-application">
    <span className="font-medium text-foreground-950">{application.studentName || "Application"}</span>
    <span className="text-foreground-500"> &middot; {application.reference || application.id.slice(0, 8)}</span>
  </p>
);
const cancelButton = (busy: boolean, onClose: () => void) => (
  <button type="button" onClick={onClose} disabled={busy} className="h-9 cursor-pointer rounded-lg border border-background-300 px-3 text-sm font-medium text-foreground-700 hover:bg-background-100 disabled:opacity-50">Cancel</button>
);
const notifyBox = (notify: boolean, setNotify: (v: boolean) => void) => (
  <label className="flex items-center gap-2 text-sm text-foreground-800">
    <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} data-testid="dialog-notify" className="h-4 w-4 accent-primary-600" />
    Notify student / agent
  </label>
);

/**
 * Reject, Withdraw, Action required (and any transition that needs a reason): the reasons of the target status from status_reasons,
 * "Other" with its text; an optional note; "Notify student / agent" (on by default). The button stays disabled until a reason is given.
 * Errors show here and the dialog stays open.
 */
export function ReasonDialog({ application, action, onClose, onDone }: { application: DialogApplication; action: StatusAction; onClose: () => void; onDone: (result: StatusResult) => void }) {
  const workflow = useApplicationStatuses();
  const reasons = reasonsFor(workflow, action.to);
  const [reasonId, setReasonId] = useState("");
  const [other, setOther] = useState("");
  const [note, setNote] = useState("");
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const chosen = reasons.find((r) => r.id === reasonId);
  const ready = Boolean(chosen) && (!chosen?.other || other.trim().length > 0) && !busy;
  const confirm = async () => {
    if (!ready) return;
    setBusy(true); setError("");
    try {
      const result = await changeApplicationStatus(application.id, action.action, { reason_id: reasonId, ...(chosen?.other ? { reason_text: other.trim() } : {}), note: note.trim(), notify });
      onDone(result);
    } catch (e) { setError(e instanceof Error ? e.message : "The change could not be saved."); setBusy(false); }
  };
  const danger = action.tone === "danger" || statusInfo(workflow, action.to ?? "").final;
  return (
    <Modal title={action.label} busy={busy} onClose={onClose} testId="reason-dialog"
      footer={<>{cancelButton(busy, onClose)}
        <button type="button" onClick={() => void confirm()} disabled={!ready} data-testid="reason-confirm"
          className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-background-50 disabled:cursor-not-allowed disabled:opacity-60 ${danger ? "bg-red-600 hover:bg-red-700" : "bg-primary-500 hover:bg-primary-600"}`}>
          {busy ? <i className="ri-loader-4-line animate-spin" aria-hidden="true" /> : null}{action.label}
        </button></>}>
      <Who application={application} />
      <div>
        <label htmlFor="status-reason" className={`${FORM_LABEL} mb-1 block`}>Reason <span className="text-red-600" aria-hidden="true">*</span></label>
        <SearchableSelect id="status-reason" value={reasonId} onChange={(e) => setReasonId(e.target.value)} data-testid="reason-select" className={`${INPUT} h-10 py-0`}>
          <option value="">Choose a reason</option>
          {reasons.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </SearchableSelect>
      </div>
      {chosen?.other ? (
        <div className="fade-in">
          <label htmlFor="status-reason-other" className={`${FORM_LABEL} mb-1 block`}>Describe the reason <span className="text-red-600" aria-hidden="true">*</span></label>
          <input id="status-reason-other" value={other} maxLength={500} onChange={(e) => setOther(e.target.value)} data-testid="reason-other" className={INPUT} />
        </div>
      ) : null}
      <div>
        <label htmlFor="status-note" className={`${FORM_LABEL} mb-1 block`}>Note (optional)</label>
        <textarea id="status-note" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} className={INPUT} />
      </div>
      {notifyBox(notify, setNotify)}
      {error ? <p className="text-sm text-red-700" role="alert" data-testid="dialog-error">{error}</p> : null}
    </Modal>
  );
}

/** Enrol: the enrolment date (the intake's start date by default) and an optional note. */
export function EnrolDialog({ application, action, onClose, onDone }: { application: DialogApplication; action: StatusAction; onClose: () => void; onDone: (result: StatusResult) => void }) {
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void letterValues(application.id).then((v) => { const start = v?.values["course.start_date"]?.raw ?? ""; setDate((prev) => prev || (/^\d{4}-\d{2}-\d{2}/.test(start) ? start.slice(0, 10) : new Date().toISOString().slice(0, 10))); },
      () => setDate((prev) => prev || new Date().toISOString().slice(0, 10)));
  }, [application.id]);
  const confirm = async () => {
    if (!date || busy) return;
    setBusy(true); setError("");
    try {
      const result = await changeApplicationStatus(application.id, action.action, { enrolment_date: date, note: note.trim(), notify });
      // QUALIFICATION: Enrolled created the Qualification; copy the application's files onto it (a copy, never shared).
      await copyApplicationDocumentsToQualifications(application.id).catch(() => undefined);
      onDone(result);
    }
    catch (e) { setError(e instanceof Error ? e.message : "The student could not be enrolled."); setBusy(false); }
  };
  return (
    <Modal title={action.label} busy={busy} onClose={onClose} testId="enrol-dialog"
      footer={<>{cancelButton(busy, onClose)}
        <button type="button" onClick={() => void confirm()} disabled={!date || busy} data-testid="enrol-confirm"
          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-primary-500 px-3 text-sm font-medium text-background-50 hover:bg-primary-600 disabled:cursor-not-allowed disabled:opacity-60">
          {busy ? <i className="ri-loader-4-line animate-spin" aria-hidden="true" /> : <i className="ri-graduation-cap-line" aria-hidden="true" />}{action.label}
        </button></>}>
      <Who application={application} />
      <div>
        <label htmlFor="enrol-date" className={`${FORM_LABEL} mb-1 block`}>Enrolment date</label>
        <input id="enrol-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="enrol-date" className={INPUT} />
        <p className="mt-1 text-xs text-foreground-500">The intake&rsquo;s start date unless you change it. The student&rsquo;s Qualification is created in the application&rsquo;s intake as Tentative and moves to In Progress on the course start date.</p>
      </div>
      <div>
        <label htmlFor="enrol-note" className={`${FORM_LABEL} mb-1 block`}>Note (optional)</label>
        <textarea id="enrol-note" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} className={INPUT} />
      </div>
      {notifyBox(notify, setNotify)}
      {error ? <p className="text-sm text-red-700" role="alert" data-testid="dialog-error">{error}</p> : null}
    </Modal>
  );
}

/**
 * Issue CoE / VoE (right-side drawer): CoE or VoE, its number, the issue date, the PDF, an optional note and who is told; Confirm stores
 * the document and moves the application to CoE / VoE issued and on to Awaiting induction (issue_coe_voe). COE-RECORDS-REGISTRATION
 * (owner 2026-12-07): what is still missing is listed before Issue is pressed (issue_coe_voe_check), each with a link that opens the
 * record in a drawer over this one; with no verified registration the issue records it (the number and the PDF are its evidence).
 */
export function CoeVoeDrawer({ application, action, onClose, onDone }: { application: DialogApplication; action: StatusAction; onClose: () => void; onDone: (result: StatusResult) => void }) {
  const [kind, setKind] = useState<"coe" | "voe">("coe");
  const [number, setNumber] = useState("");
  const [issueDate, setIssueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [notify, setNotify] = useState(true);
  const [recipient, setRecipient] = useState<OfferRecipient | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [paused, setPaused] = useState("");
  const cc = useCcDefault(application.id);
  const [ccOn, setCcOn] = useState(true);
  const [check, setCheck] = useState<CoeIssueCheck | null>(null);
  const [checkError, setCheckError] = useState("");
  const { pathname } = useLocation();
  const recordPath = `${pathname.startsWith("/agency") ? "/agency" : "/admin"}/applications/${application.id}`;
  const loadCheck = useCallback(() => {
    void issueCoeVoeCheck(application.id).then((c) => { setCheck(c); setCheckError(""); },
      (e: Error) => { setCheck(null); setCheckError(e.message || "What the CoE / VoE still needs could not be read."); });
  }, [application.id]);
  useEffect(() => { loadCheck(); }, [loadCheck]);
  // COE-DOMESTIC-GUARD (owner 2026-12-07): a domestic student (citizen / NZ / PR) gets a VoE, never a CoE.
  useEffect(() => { if (check?.domestic) setKind("voe"); }, [check?.domestic]);
  // A record opened from the list below and closed again: read what is still missing again.
  useRecordDrawerClosed(loadCheck);
  useEffect(() => { void offerLetterRecipient(application.id).then(setRecipient, () => setRecipient(null)); }, [application.id]);
  const pick = (files: FileList | null) => {
    const picked = files?.[0];
    setError("");
    if (!picked) return;
    if (!/\.pdf$/i.test(picked.name) && picked.type !== "application/pdf") { setError("Upload the CoE / VoE as a PDF."); return; }
    if (picked.size > coeMaxMib() * 1024 * 1024) { setError(`The PDF must be ${coeMaxMib()} MB or smaller.`); return; }
    setFile(picked);
  };
  const missing = check ? check.items.filter((i) => !i.ok) : [];
  const numberBad = Boolean(check?.numberPattern && number.trim() && !new RegExp(check.numberPattern).test(number.trim().toUpperCase()));
  const coeRefused = Boolean(check?.domestic && kind === "coe");
  const ready = Boolean(number.trim() && issueDate && file && check?.ready) && !numberBad && !coeRefused && !busy;
  const confirm = async (overrideReason?: string) => {
    if (!ready || !file) return;
    setBusy(true); setError(""); setPaused("");
    try {
      const result = await issueCoeVoe({ applicationId: application.id, kind, number: number.trim(), issueDate, fileName: file.name.replace(/[^A-Za-z0-9 ._()-]+/g, " ").trim() || "CoE.pdf",
        contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())), note: note.trim(), notify, overrideReason });
      if (ccOn && notify) await sendCc(application.id, "coe_voe_issued", cc);
      // QUALIFICATION-BRIEF (owner 2026-11-27) / AWAITING-INDUCTION (owner 2026-12-07): recording the CoE / VoE makes the application
      // Awaiting induction and creates its Qualification: the application's files are copied onto it here
      // rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value.
      if (result.status === "awaiting_induction" || result.status === "enrolled") await copyApplicationDocumentsToQualifications(application.id).catch(() => undefined);
      onDone({ status: result.status ?? action.to ?? "", label: result.label ?? action.label });
    } catch (e) {
      // COURSE-ENROLMENT-PAUSE: a paused course side shows its message; an Admin may issue anyway with a reason.
      const pausedText = pausedRefusal(e as { hint?: string; message?: string });
      if (pausedText) setPaused(pausedText); else setError(e instanceof Error ? e.message : "The CoE / VoE could not be issued.");
      setBusy(false);
    }
  };
  return (
    <ActionDrawer title={action.label} testId="coe-drawer" busy={busy} onClose={onClose}
      subtitle={<>{application.studentName || "Application"}{application.reference ? <> &middot; {application.reference}</> : null}</>}
      footer={<>{cancelButton(busy, onClose)}
        <button type="button" onClick={() => void confirm()} disabled={!ready} data-testid="coe-confirm"
          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-primary-500 px-3 text-sm font-medium text-background-50 hover:bg-primary-600 disabled:cursor-not-allowed disabled:opacity-60">
          {busy ? <i className="ri-loader-4-line animate-spin" aria-hidden="true" /> : <i className="ri-award-line" aria-hidden="true" />}Issue {kind === "coe" ? "CoE" : "VoE"}
        </button></>}>
      <div className="space-y-4">
        {/* // rule-policy: technical qualification-brief 2026-11-27 owner (QUALIFICATION-BRIEF): fixed Qualification decisions (reasons from the list, dates, links, documents, one-step CoE); no configurable value. */}
        <p className="rounded-lg bg-background-100 px-3 py-2 text-xs text-foreground-700" data-testid="coe-enrols">Recording the {kind === "coe" ? "CoE" : "VoE"} makes the application Awaiting induction and creates the student&apos;s Qualification, placed in its intake (when that is not possible, a &ldquo;Place student manually&rdquo; task is raised). The Qualification stays Tentative until the induction is recorded; the application then becomes Active.</p>
        {checkError ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert" data-testid="coe-check-error">{checkError}</p> : null}
        {!check && !checkError ? <p className="text-xs text-foreground-500" data-testid="coe-check-loading">Checking what the {kind === "coe" ? "CoE" : "VoE"} needs…</p> : null}
        {missing.length ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5" data-testid="coe-missing">
            <p className="text-sm font-medium text-amber-900">Before the {kind === "coe" ? "CoE" : "VoE"} can be issued:</p>
            <ul className="mt-1 space-y-1 text-sm text-amber-900">{missing.map((i) => (
              <li key={i.key} data-testid={`coe-missing-${i.key}`}><i className="ri-error-warning-line mr-1" aria-hidden="true" />{i.detail}
                {/* USI-BEFORE-PLACEMENT (owner 2026-12-07): a USI item opens the application on its USI panel (?focus=usi), in the record drawer. */}
                {/* INITIAL-FEES (owner 2026-12-11): the initial-fees item opens the application on its Initial fees card (?focus=fees). */}
                {i.key !== "issued" ? <> &middot; <Link to={i.link === "usi" ? `${recordPath}?focus=usi` : i.link === "fees" ? `${recordPath}?focus=fees` : recordPath} data-testid={`coe-missing-${i.key}-link`}
                  className="font-medium text-primary-700 underline">{i.link === "usi" ? "Open the USI panel" : i.link === "fees" ? "Open the initial fees" : "Open the application"}</Link></> : null}</li>))}</ul>
          </div>
        ) : null}
        {check ? <p className="text-xs text-foreground-600" data-testid="coe-registration">{check.registrationNote}</p> : null}
        {check?.domestic ? <p className={`rounded-lg px-3 py-2 text-sm ${coeRefused ? "bg-red-50 text-red-700" : "bg-background-100 text-foreground-700"}`} role={coeRefused ? "alert" : undefined} data-testid="coe-domestic">
          A CoE is only for international students: this student is recorded as {check.residencyNote || "domestic"} (from the passport). Issue a VoE instead.</p> : null}
        <SegmentedControl<"coe" | "voe"> label="Document" value={kind} onChange={setKind} testId="coe-kind"
          options={[{ value: "coe", label: "CoE", icon: "ri-award-line" }, { value: "voe", label: "VoE", icon: "ri-file-shield-2-line" }]} />
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="coe-number" className={`${FORM_LABEL} mb-1 block`}>{kind === "coe" ? "CoE" : "VoE"} number <span className="text-red-600" aria-hidden="true">*</span></label>
            {/* // rule-policy: technical coe-records-registration 2026-12-07 owner (COE-RECORDS-REGISTRATION): the CoE number format the registration stores and the pre-check; no configurable value. */}
            <input id="coe-number" value={number} maxLength={40} onChange={(e) => setNumber(e.target.value)} data-testid="coe-number" className={INPUT}
              aria-invalid={numberBad} aria-describedby={numberBad ? "coe-number-error" : undefined} />
            {numberBad ? <p id="coe-number-error" className="mt-1 text-xs text-red-700" data-testid="coe-number-error">Use 6-20 letters, digits or hyphens (it becomes the registration&apos;s CoE number).</p> : null}
          </div>
          <div>
            <label htmlFor="coe-date" className={`${FORM_LABEL} mb-1 block`}>Issue date <span className="text-red-600" aria-hidden="true">*</span></label>
            <input id="coe-date" type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} data-testid="coe-date" className={INPUT} />
          </div>
        </div>
        {file ? (
          <DocumentRow filename={file.name} pill={{ text: "Ready", tone: "ready" }} actions={<RowAction title="Remove" icon="ri-delete-bin-line" label={`Remove ${file.name}`} onClick={() => setFile(null)} />} />
        ) : <Dropzone id="coe-upload" label="Choose the CoE / VoE PDF or drop it here" hint={`PDF · max ${coeMaxMib()} MB`} accept=".pdf,application/pdf" onFiles={pick} testId="coe-dropzone" />}
        <div>
          <label htmlFor="coe-note" className={`${FORM_LABEL} mb-1 block`}>Note (optional)</label>
          <textarea id="coe-note" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className={INPUT} />
        </div>
        <div className="rounded-lg border border-background-200 bg-background-100/60 px-3 py-2.5" data-testid="coe-recipient">
          <p className={FORM_LABEL}>Sends to</p>
          <p className="mt-1 text-sm text-foreground-900">{recipient ? <>{recipient.name || "Unnamed"} <span className="text-foreground-500">&lt;{recipient.email || "no email"}&gt;</span> ({recipient.kind})</> : "Working out the recipient…"}</p>
          <CcAgent cc={cc} on={ccOn} onChange={setCcOn} recipientEmail={recipient?.email} />
        </div>
        {notifyBox(notify, setNotify)}
        {error ? <p className="text-sm text-red-700" role="alert" data-testid="dialog-error">{error}</p> : null}
        {paused ? <EnrolAnyway message={paused} busy={busy} onOverride={(reason) => confirm(reason)} /> : null}
      </div>
    </ActionDrawer>
  );
}

/** Today's date where the user is (yyyy-mm-dd). */
const localToday = () => { const now = new Date(); return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };

/**
 * Record induction (right-side drawer, AWAITING-INDUCTION owner 2026-12-07): the induction date (today by default, never in the future)
 * and an optional note. Confirm starts the Qualification on the later of the induction date and its start date and makes the application
 * Active (application_record_induction); the database's message shows here as it is and the drawer stays open.
 */
export function RecordInductionDrawer({ application, action, onClose, onDone }: { application: DialogApplication; action: StatusAction; onClose: () => void; onDone: (result: StatusResult) => void }) {
  const [today] = useState(localToday);
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [placement, setPlacement] = useState("");
  const future = Boolean(date) && date > today;
  const ready = Boolean(date) && !future && !busy;
  const confirm = async () => {
    if (!ready) return;
    setBusy(true); setError("");
    try {
      const result = await recordInduction({ applicationId: application.id, inductedOn: date, note: note.trim() });
      // INDUCTION-PLACEMENT (owner 2026-12-09): recorded, but the Qualification could not start: the reason shows here and the drawer stays open
      if (result.placementPending) { setPlacement(result.placementProblem || "The Qualification could not start."); setBusy(false); return; }
      onDone({ status: result.status, label: result.label });
    } catch (e) { setError(e instanceof Error ? e.message : "The induction could not be recorded."); setBusy(false); }
  };
  return (
    <ActionDrawer title={action.label || "Record induction"} testId="induction-drawer" busy={busy} onClose={onClose}
      subtitle={<>{application.studentName || "Application"}{application.reference ? <> &middot; {application.reference}</> : null}</>}
      footer={<>{cancelButton(busy, onClose)}
        {/* // rule-policy: technical awaiting-induction 2026-12-07 owner (AWAITING-INDUCTION): Record induction (date not in the future, optional note up to 500 characters); the database checks again; no configurable value. */}
        <button type="button" onClick={() => void confirm()} disabled={!ready} data-testid="induction-confirm"
          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-primary-500 px-3 text-sm font-medium text-background-50 hover:bg-primary-600 disabled:cursor-not-allowed disabled:opacity-60">
          {busy ? <i className="ri-loader-4-line animate-spin" aria-hidden="true" /> : <i className="ri-user-follow-line" aria-hidden="true" />}Record induction
        </button></>}>
      <div className="space-y-4">
        <p className="rounded-lg bg-background-100 px-3 py-2 text-xs text-foreground-700" data-testid="induction-explain">Recording the induction starts the Qualification on the later of the induction date and its start date; the application then becomes Active.</p>
        <div>
          <label htmlFor="induction-date" className={`${FORM_LABEL} mb-1 block`}>Induction date <span className="text-red-600" aria-hidden="true">*</span></label>
          {/* // rule-policy: technical awaiting-induction 2026-12-07 owner (AWAITING-INDUCTION): Record induction (date not in the future, optional note up to 500 characters); the database checks again; no configurable value. */}
          <input id="induction-date" type="date" required value={date} max={today} onChange={(e) => setDate(e.target.value)} data-testid="induction-date" className={INPUT}
            aria-invalid={future} aria-describedby={future ? "induction-date-error" : undefined} />
          {future ? <p id="induction-date-error" className="mt-1 text-xs text-red-700" data-testid="induction-date-error">The induction date cannot be in the future.</p> : null}
        </div>
        <div>
          <label htmlFor="induction-note" className={`${FORM_LABEL} mb-1 block`}>Note (optional)</label>
          {/* // rule-policy: technical awaiting-induction 2026-12-07 owner (AWAITING-INDUCTION): Record induction (date not in the future, optional note up to 500 characters); the database checks again; no configurable value. */}
          <textarea id="induction-note" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} data-testid="induction-note" className={INPUT} />
        </div>
        {error ? <p className="text-sm text-red-700" role="alert" data-testid="dialog-error">{error}</p> : null}
        {placement ? <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert" data-testid="induction-placement">
          <b>Induction recorded; placement needs attention.</b> {placement} The application stays Awaiting induction; a task "Induction done: placement needs attention" is open.</p> : null}
      </div>
    </ActionDrawer>
  );
}

/**
 * STATUS-DIALOGS (owner 2026-12-07): the dialog of a status that only a dialog sets (applicationStatuses STATUS_DIALOG_KIND), for the
 * pickers outside Take action (the Students lists): Issue offer letter or Issue CoE / VoE, the same drawers Take action opens. The status
 * changes only when the drawer completes; closing it leaves the status as it was.
 */
export function StatusActionDialog({ application, action, onClose, onDone }: { application: OfferApplication; action: StatusAction; onClose: () => void; onDone: (result: StatusResult) => void }) {
  const workflow = useApplicationStatuses();
  if (action.kind === "offer_letter") {
    return <OfferLetterDrawer application={application} onClose={onClose}
      // rule-policy: technical status-dialogs 2026-12-07 owner (STATUS-DIALOGS): statuses with a dialog open it; status keys and wording only, no configurable value.
      onSent={() => onDone({ status: "offer_issued", label: statusInfo(workflow, "offer_issued").label })} />;
  }
  if (action.kind === "coe") return <CoeVoeDrawer application={application} action={action} onClose={onClose} onDone={onDone} />;
  if (action.kind === "induction") return <RecordInductionDrawer application={application} action={action} onClose={onClose} onDone={onDone} />;
  return null;
}
