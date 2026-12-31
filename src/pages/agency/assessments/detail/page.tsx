/**
 * The student's assessment (ASM-PDF-TEMPLATE phase 4, 2026-11-26): every assessment is its workbook PDF.
 *   Draft attempt     the wizard over the workbook (PdfWizard): instruction pages, one step per question cropped from the PDF, the
 *                     declarations signed one by one, review and submit; autosave with retry (src/lib/assessment/autosave.ts).
 *   Submitted / later the result on the workbook (PdfResults): marks, comments, acknowledgement, the stamped workbook and the
 *                     stored official PDF; earlier attempts open from the list (?results=<attempt>).
 */
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { loginUrl } from "@/lib/loginRouting";
import { supabase } from "@/pages/admin/lib/supabase";
import UnsavedGuard from "@/components/assessment/UnsavedGuard";
import { draftKey, localDraftStore, saveLabel as saveLabelOf, saveTone, useAutosave, type DraftStore } from "@/lib/assessment/autosave";
import { PortalError, PortalLoading } from "@/pages/agency/components/PortalUI";
import { downloadWorkbook, loadPdfAttempt, loadStudentTemplate, pdfSign, pdfSignatures, type PdfSignature } from "@/lib/assessment/pdfTemplate/api";
import type { PdfBundle } from "@/lib/assessment/pdfTemplate/output";
import type { PdfTemplate } from "@/lib/assessment/pdfTemplate/model";
import PdfResults from "./PdfResults";
import PdfWizard, { type CarryLocks } from "./PdfWizard";
import type { AttemptCarry } from "@/lib/assessment/types";
import { asmStudent, attemptHistory, fmtDate, keepSignature, type AttemptHistory } from "@/lib/assessment/api";
import type { Attempt, Responses, ValidationError } from "@/lib/assessment/types";
import DatePicker from "@/components/ui/DatePicker";

interface Opened {
  assignment: { id: string; title: string; description: string; dueAt: string; lateUntil: string | null; status: string; unitCode: string | null; unitName: string | null };
  version: { id: string; versionNo: number };
  settings: { maxAttempts: number };
  attempt: Attempt; history: Attempt[];
  /** ASM-END-DATE-RESET: the administrator's resets of this student's attempts (no reason shown to the student). */
  resets?: { id: string; at: string; mode: "keep" | "remove"; afterAttemptNo: number }[];
  /** ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): attempt 1 = the unit end date (or today when earlier); attempts 2 and 3 = the student's date. */
  attemptDate?: AttemptDateRule | null;
}
type AttemptDateRule =
  | { kind: "unit_end"; attemptNo: 1; unitEnd: string | null; previousMarkedOn: string | null; date: string }
  | { kind: "student"; attemptNo: number; min: string | null; max: string; previousMarkedOn: string | null }
  | { kind: "set"; date: string };

/** A calendar day (yyyy-mm-dd) as 18 Dec 2026. */
const fmtDay = (d: string | null | undefined) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "");

/** `id` / `onClose` / `onSwitch` (STAY-ON-SCREEN, owner 2026-12-04): shown in a drawer over My assessments; the Back links close it. */
export default function StudentAssessmentPage({ id: drawerId, onClose, onSwitch }: { id?: string; onClose?: () => void; onSwitch?: (id: string) => void } = {}) {
  const { id: routeId = "" } = useParams();
  const id = drawerId ?? routeId;
  // ASM-QUAL-ASSIGN (owner 2026-12-02): an old batch-assignment link (converted to per-student assignments) opens the student's own one
  const navigate = useNavigate();
  useEffect(() => {
    let live = true;
    if (id) void supabase.rpc("asm_student_assignment_for", { p_assignment: id }).then(({ data }) => { if (live && typeof data === "string" && data !== id) { if (onSwitch) onSwitch(data); else navigate(`/agency/assessments/${data}${location.search}`, { replace: true }); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the search part is kept as it was when the link opened
  }, [id, navigate]);
  const [params] = useSearchParams();
  const shownParam = params.get("results");
  const location = useLocation();
  const [data, setData] = useState<Opened | null>(null);
  const [responses, setResponses] = useState<Responses>({});
  const [history, setHistory] = useState<AttemptHistory | null>(null);
  const rowVersionRef = useRef(1);
  const submitRequestId = useRef<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [pdfTpl, setPdfTpl] = useState<{ template: PdfTemplate; bytes: Uint8Array | null } | null>(null);
  const [pdfErrors, setPdfErrors] = useState<string[]>([]);
  const [pdfSigs, setPdfSigs] = useState<PdfSignature[]>([]);
  const [pdfChecked, setPdfChecked] = useState(false);
  const [prevPdf, setPrevPdf] = useState<PdfBundle | null>(null);
  const [attemptOn, setAttemptOn] = useState("");
  const [, tick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => tick((n) => n + 1), 20_000); return () => window.clearInterval(t); }, []);

  // autosave (owner 2026-11-26): retried until it goes through, kept in this browser until the server has it (per signed-in student
  // and attempt), offline / signed-out states shown, saved again when back online or signed in again
  const attemptIdRef = useRef("");
  const userIdRef = useRef("");
  const draftStore = useMemo<DraftStore<Responses>>(() => ({
    save: (v) => { if (attemptIdRef.current && userIdRef.current) localDraftStore<Responses>(draftKey(userIdRef.current, attemptIdRef.current)).save(v); },
    clear: () => { if (attemptIdRef.current && userIdRef.current) localDraftStore<Responses>(draftKey(userIdRef.current, attemptIdRef.current)).clear(); },
  }), []);
  const autosave = useAutosave<Responses>(async (r) => {
    const out = await asmStudent<{ ok: boolean; rowVersion: number; savedAt: string }>("draft_save", { attemptId: attemptIdRef.current, responses: r, rowVersion: rowVersionRef.current });
    rowVersionRef.current = out.rowVersion;
  }, { store: draftStore, resumeOn: (resume) => {
    const { data: sub } = supabase.auth.onAuthStateChange((event) => { if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") resume(); });
    return () => sub.subscription.unsubscribe();
  } });
  const queueSave = autosave.queue;
  const [leaving, setLeaving] = useState(false);
  // Sign in again: the answers are in this browser; the login page brings the student back here, where they are saved
  useEffect(() => { if (leaving) window.location.assign(loginUrl(location.pathname + location.search, true)); }, [leaving, location.pathname, location.search]);

  const load = useCallback(async () => {
    try {
      const d = await asmStudent<Opened>("assessment_open", { assignmentId: id });
      setData(d); rowVersionRef.current = d.attempt.rowVersion; attemptIdRef.current = d.attempt.id; setError("");
      // answers this student typed here and not yet on the server come back and are saved; the key carries the signed-in person,
      // so another student on this browser never sees them
      userIdRef.current = (await supabase.auth.getSession()).data.session?.user.id ?? "";
      const local = localDraftStore<Responses>(draftKey(userIdRef.current, d.attempt.id));
      const kept = userIdRef.current && d.attempt.state === "draft" && d.assignment.status === "open" ? local.read() : null;
      if (kept && JSON.stringify(kept.v) !== JSON.stringify(d.attempt.responses ?? {})) { setResponses(kept.v); queueSave(kept.v); }
      else { if (kept) local.clear(); setResponses(d.attempt.responses ?? {}); } // a kept copy equal to the server's is saved: deleted
      void attemptHistory(d.attempt.id).then(setHistory).catch(() => setHistory(null));
      const tpl = await loadStudentTemplate(d.attempt.id);
      if (tpl) {
        void pdfSignatures(d.attempt.id).then(setPdfSigs);
        setPdfTpl((cur) => cur?.template.pdf.path === tpl.pdf.path ? { ...cur, template: tpl } : { template: tpl, bytes: null });
        void downloadWorkbook(tpl.pdf.path).then((bytes) => setPdfTpl((cur) => cur && cur.template.pdf.path === tpl.pdf.path ? { ...cur, bytes } : cur)).catch(() => setError("The workbook PDF could not be opened."));
      } else setPdfTpl(null);
      setPdfChecked(true);
    } catch (e) { setError(e instanceof Error ? e.message : "The assessment did not load."); }
  }, [id, queueSave]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const attempt = data?.attempt;
  const editable = attempt?.state === "draft" && data?.assignment.status === "open";
  // the previous attempt of the same round (after a reset, round 2's attempt 1 has none)
  const prevReturned = useMemo(() => (data?.history ?? []).filter((h) => h.state === "returned" && (h.round ?? 1) === (data?.attempt.round ?? 1)).sort((x, y) => x.attemptNo - y.attemptNo).pop()?.id ?? null, [data?.history, data?.attempt.round]);
  useEffect(() => {
    if (!pdfTpl || !prevReturned) { setPrevPdf(null); return; }
    let off = false;
    void loadPdfAttempt(prevReturned).then((b) => { if (!off) setPrevPdf(b); }).catch(() => { if (!off) setPrevPdf(null); });
    return () => { off = true; };
  }, [pdfTpl, prevReturned]);

  const change = (r: Responses) => { setResponses(r); queueSave(r); };
  /** Submit waits for the save; when it does not go through, the student is told why and nothing is submitted. */
  const unsavedReason = (): string => {
    const st = autosave.current().state;
    if (st === "offline") return "You are offline. Your latest answers are kept on this device and will save when you reconnect; submit after that.";
    if (st === "expired") return "Your sign-in has expired. Sign in again to save your latest answers, then submit.";
    return "Your latest answers are not saved yet (retrying). Submit once they show as saved.";
  };

  if (error && (!data || !pdfChecked)) return <div className="p-4"><PortalError message={error} onRetry={() => void load()} />{onClose ? <button type="button" className="mt-3 inline-block text-sm underline" onClick={onClose}>Back to my assessments</button> : <Link className="mt-3 inline-block text-sm underline" to="/agency/assessments">Back to my assessments</Link>}</div>;
  if (!data || !attempt || !pdfChecked) return <PortalLoading label="Loading the assessment…" />;

  const unitCode = data.assignment.unitCode ?? "";
  const unitName = data.assignment.unitName ?? data.assignment.title;
  const due = attempt.dueAt ?? data.assignment.dueAt;
  // the last moment to submit, as the database works it out: the due date, or the later day late work is taken
  const late = Date.now() > Math.max(Date.parse(due), Date.parse(data.assignment.lateUntil ?? due));
  const savedLabel = saveLabelOf(autosave.status, "Your work saves as you go");
  const signInAgain = autosave.status.state === "expired"
    ? <button type="button" className="min-h-[36px] rounded-lg bg-primary-600 px-3 text-xs font-semibold text-white" onClick={() => setLeaving(true)} data-testid="sign-in-again">Sign in again</button> : null;
  const guard = <UnsavedGuard when={Boolean(editable) && autosave.pending && !leaving}
    message="They are kept on this device and will be saved when you come back to this assessment. Stay to let them save now." />;
  const topBar = (
    <div className="sticky top-0 z-30 -mx-4 mb-5 flex items-center justify-between gap-3 border-b border-background-200 bg-white/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
      <p className="min-w-0 truncate text-sm text-foreground-600"><span className="font-semibold text-foreground-900">{unitCode}</span>{unitCode ? " · " : ""}{unitName}</p>
      <p className="shrink-0 text-sm text-foreground-600">Due {fmtDate(due)}</p>
    </div>
  );

  if (!pdfTpl) return <div className="mx-auto max-w-3xl px-0 sm:px-2" data-testid="no-workbook">
    {topBar}
    <PortalError message="This assessment has no workbook PDF yet. Ask your trainer." />
    {onClose ? <button type="button" className="mt-3 inline-block text-sm font-semibold text-primary-700 hover:underline" onClick={onClose}>← All assessments</button>
      : <Link className="mt-3 inline-block text-sm font-semibold text-primary-700 hover:underline" to="/agency/assessments">← All assessments</Link>}
  </div>;

  /* ---------------- a submitted attempt (or an earlier one, ?results=): the result on the workbook ---------------- */
  if (!editable || shownParam) {
    const all = [...data.history, attempt];
    const shown = (shownParam ? all.find((a) => a.id === shownParam) : null) ?? attempt;
    if (shown.state !== "draft") return <div className="px-0 sm:px-2" data-testid="student-results">
      {topBar}
      {error ? <div className="mb-3"><PortalError message={error} /></div> : null}
      <PdfResults attemptId={shown.id} unit={`${unitCode} ${unitName}`.trim()} receipt={shown.id === attempt.id ? receipt ?? shown.receiptNo ?? null : shown.receiptNo ?? null}
        otherAttempts={all.filter((x) => x.id !== shown.id && x.state !== "draft" && x.state !== "void").map((x) => ({ id: x.id, attemptNo: x.attemptNo, state: x.state, round: x.round }))}
        nextOpen={attempt.state === "draft" && attempt.id !== shown.id} />
    </div>;
    if (!editable) return <div className="mx-auto max-w-3xl px-0 sm:px-2">{topBar}<PortalError message="This assessment is closed." /></div>;
  }

  /* ---------------- the draft attempt: the wizard over the workbook ---------------- */
  const studentName = history?.student?.name ?? "";
  // ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): the date printed with the student's signature (the database checks it again)
  const rule = data.attemptDate ?? null;
  const pickedOn = rule?.kind === "student" ? attemptOn || rule.max : "";
  const dateProblem = rule?.kind !== "student" ? "" : !pickedOn ? "Pick your attempt date."
    : rule.min && pickedOn < rule.min ? `Your attempt date cannot be before ${fmtDay(rule.min)}, the day attempt ${rule.attemptNo - 1} was marked.`
    : pickedOn > rule.max ? "Your attempt date cannot be after today." : "";
  const attemptDateBox = rule?.kind === "unit_end"
    ? <p className="rounded-xl border border-background-200 bg-background-50 p-3 text-sm text-foreground-700" data-testid="attempt-date-fixed">
        Your attempt date: <b>{fmtDay(rule.date)}</b>{rule.unitEnd && rule.date === rule.unitEnd ? " (the unit end date)" : rule.unitEnd ? ` (today; the unit ends ${fmtDay(rule.unitEnd)})` : ""}. It is printed with your signature.</p>
    : rule?.kind === "student"
    ? <label className="block rounded-xl border border-background-200 bg-background-50 p-3 text-sm text-foreground-700" data-testid="attempt-date-pick">
        <span className="font-semibold text-foreground-900">Your attempt date</span> (printed with your signature)
        <DatePicker type="date" className="mt-1 block w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-base" value={pickedOn} min={rule.min ?? undefined} max={rule.max}
          onChange={(e) => setAttemptOn(e.target.value)} data-testid="attempt-date-input" />
        <span className="mt-1 block text-xs text-foreground-500">{rule.min ? `From ${fmtDay(rule.min)} (when attempt ${rule.attemptNo - 1} was marked) to today.` : "Up to today."}</span>
        {dateProblem ? <span className="mt-1 block text-xs font-semibold text-primary-700" role="alert">{dateProblem}</span> : null}</label>
    : null;
  const submitPdf = async () => {
    setPdfErrors([]);
    if (dateProblem) { setPdfErrors([dateProblem]); return; }
    if (!(await autosave.flush())) { setPdfErrors([unsavedReason()]); return; }
    setBusy(true);
    try {
      const out = await asmStudent<{ ok: boolean; errors?: ValidationError[]; receiptNo?: string }>("submit", { attemptId: attempt.id, responses, rowVersion: rowVersionRef.current,
        attemptOn: rule?.kind === "student" ? pickedOn : undefined,
        declaration: { signature: (studentName || "Student").trim(), agreed: true }, requestId: (submitRequestId.current ??= crypto.randomUUID()) });
      if (!out.ok) { setPdfErrors((out.errors ?? []).map((e) => e.message)); return; }
      submitRequestId.current = null; setReceipt(out.receiptNo ?? ""); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Not submitted."); }
    finally { setBusy(false); }
  };
  const lastReset = data.resets?.length ? data.resets[data.resets.length - 1] : null;
  return <div className="px-0 sm:px-2">
    {guard}
    {error ? <div className="mb-3"><PortalError message={error} /></div> : null}
    {/* // rule-policy: technical asm-reset-note ASM-END-DATE-RESET (owner 2026-11-30): shows the round's attempt number and the max_attempts setting; no value of its own. */}
    {lastReset && (attempt.round ?? 1) > 1 ? <p className="mb-3 rounded-xl border border-background-200 bg-background-50 p-3 text-sm text-foreground-800" data-testid="reset-note">
      Your attempts were reset on {fmtDate(lastReset.at)}: this is attempt {attempt.attemptNo} of {data.settings.maxAttempts}.{lastReset.mode === "keep" ? " Your earlier attempts stay in your history." : ""}</p> : null}
    {late ? <p role="alert" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" data-testid="late-note">The due date ({fmtDate(due)}) has passed, so this cannot be submitted. Your answers are kept: ask your trainer for an extension.</p> : null}
    <PdfWizard late={late} previous={prevPdf ? previousOf(prevPdf) : null} locks={locksOf(attempt.carry)} template={pdfTpl.template} pdfBytes={pdfTpl.bytes} responses={responses} onChange={change}
      saveClass={saveTone(autosave.status)} saveAction={signInAgain} savedLabel={autosave.status.state === "idle" ? "" : savedLabel}
      // rule-policy: technical asm-attempt-date-rules ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): passes the attempt date box to the submit page; no value of its own.
      dueLabel={`Due ${fmtDate(due)}`} submitExtra={attemptDateBox} signatures={pdfSigs} busy={busy} serverErrors={pdfErrors} onSubmit={submitPdf}
      onSign={async (slot, v, statement) => { await pdfSign(attempt.id, slot, v ? (v.method === "saved" ? "saved" : v.method) : "saved", v?.png ?? null, statement); if (v) await keepSignature({ ...v, keep: true }); setPdfSigs(await pdfSignatures(attempt.id)); }}
      record={{ studentName, studentRef: history?.student?.ref ?? "", studentEmail: history?.student?.email ?? "", trainer: (history?.trainers ?? []).join(", "),
        unitCode, unitName, qualificationCode: history?.assessment?.qualification?.code ?? "", qualificationName: history?.assessment?.qualification?.name ?? "" }} />
  </div>;
}

/** ASM-RESUBMISSION-CARRY: what this attempt carried forward (locked) from the previous attempt of the round. */
function locksOf(c: AttemptCarry | null | undefined): CarryLocks | null {
  if (!c) return null;
  return { sourceAttemptNo: c.sourceAttemptNo, evaluation: c.evaluationLocked, questions: Object.fromEntries(c.questions.map((q) => [q.questionId, { attemptNo: q.attemptNo, feedback: q.feedback }])) };
}

/** The marks of the returned attempt, shown inside the next attempt's wizard. */
function previousOf(b: PdfBundle) {
  const a = b.attempts.find((x) => x.attemptNo === b.attemptNo);
  return a ? { attemptNo: a.attemptNo, overallFeedback: a.overallFeedback ?? "", marks: Object.fromEntries(a.results.filter((r) => !r.criterionId).map((r) => [r.questionId, { outcome: r.outcome, feedback: r.feedback ?? "" }])) } : null;
}
