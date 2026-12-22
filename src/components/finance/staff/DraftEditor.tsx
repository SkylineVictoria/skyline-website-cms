// PAYMENT-CHARTS (owner 2026-12-09, chart 03): a draft student plan is fully editable by an Admin: amounts, issue and due dates, added
// rows, waived rows with a reason, the rows of another library plan; Save draft keeps it; Activate (Admin) once the database's checks pass
// (the revised total equals the agreed Letter of Offer tuition, accepted letter, CoE number). Discard removes the draft.
// PAYMENT-PLAN-ROWS (owner 2026-12-09): "Calculate by" amount or number of instalments, rows dragged / moved / edited directly (then
// Custom), the totals against the LOO tuition under the table: a difference or a row problem blocks Save and Activate.
// PLAN-LAST-INSTALMENT (owner 2026-12-22, replaces PLAN-QUAL-END): the course end, the latest allowed date and the last instalment are shown
// together; a last instalment after the latest allowed date blocks Confirm plan (no approval lets it through); the admin fits the dates (same
// number spaced evenly, or fewer with the amounts shared out; the total never changes) or adds an extended CoE / VoE.
// PAYMENT-PLAN-CONFIRM (owner 2026-12-17): induction makes the plan as a draft; for an In Progress Qualification it shows as "Plan awaiting
// confirmation" and Activate is "Confirm plan" (only then the student gets the one email with the plan).
// OFFER-TUITION (owner 2026-12-14): the draft is made at the signed offer's tuition (the last instalments cut first; $0 rows removed with
// "Remove $0 instalments"); a draft whose total differs from the offer's tuition is activated only after the CEO approves it.
// PLAN-CEO-CHANGES (owner 2026-12-18): so is a draft with more instalments than its library plan; the request to the CEO names its type
// (Scholarship / Waiver / More instalments / Other special case) with a reason and optional evidence.
import { useMemo, useState } from "react";
import { Button, ConfirmDialog, Field, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import { sendPaymentPlanPdf } from "@/lib/inductionSetup";
import { activatePlan, CHANGE_TYPES, PICKABLE_CHANGE_TYPES, discardDraft, draftPlan, removeZeroRows, requestActivation, saveDraft, uploadPaymentEvidence, withAttachment,
  type ChangeType, type LibraryPlanOption, type StaffPlan } from "@/lib/studentPayments";
import PlanRowsEditor from "../PlanRowsEditor";
import PlanCalcBar from "../PlanCalcBar";
import { assessRows, scheduleSummary } from "../planRows";
import { blankRow, byDate, nextMonth, rowFrom, rowsFromFit, toInput, type Row } from "./rows";
import CourseEndPanel from "./CourseEndPanel";
import { fitPreview, longDay, type FitOption } from "@/lib/courseEnd";
import { usePlanCalc } from "./usePlanCalc";
import { errorText, money, today, when, type Can } from "./format";

// rule-policy: technical payment-plan-confirm 2026-12-17 owner (PAYMENT-PLAN-CONFIRM): fixed rule in fixedRules.ts; no configurable value.
export default function DraftEditor({ plan, templates, can, onChanged, awaitingConfirmation = false }: {
  plan: StaffPlan; templates: LibraryPlanOption[]; can: Can; onChanged: (message: string) => void; awaitingConfirmation?: boolean;
}) {
  const initial = useMemo(() => byDate(plan.instalments.filter((i) => i.kind === "tuition").map(rowFrom)), [plan]);
  const [rows, setRows] = useState<Row[]>(initial);
  const [upfront, setUpfront] = useState(plan.upfrontChoice);
  const [busy, setBusy] = useState(""); const [error, setError] = useState("");
  const [discarding, setDiscarding] = useState(false); const [templateId, setTemplateId] = useState("");
  const [askType, setAskType] = useState<ChangeType | "">(""); const [askReason, setAskReason] = useState(""); const [askEvidence, setAskEvidence] = useState("");
  const [askFile, setAskFile] = useState<File | null>(null);
  const [fitNote, setFitNote] = useState("");
  const calc = usePlanCalc(plan, initial, setRows, true);
  const editable = can.editDraft;
  const dirty = JSON.stringify(toInput(rows, true)) !== JSON.stringify(toInput(initial, true)) || upfront !== plan.upfrontChoice;
  const loo = plan.checks?.looTuitionCents ?? null;
  // NO-WAIVER (owner 2026-12-18): no Waive on a draft plan; a reduction is a Scholarship after the plan is attached.
  const checks = { courseStart: plan.courseStartDate, startCheck: "changed" as const };
  const a = assessRows(rows, loo, { ...checks, differenceBlocks: true });
  const coe = plan.enrolmentType === "CoE";
  const edit = (next: Row[]) => { setRows(next); calc.markCustom(); };

  const run = async (key: string, fn: () => Promise<unknown>, message: string) => {
    setBusy(key); setError("");
    try { await fn(); onChanged(message); } catch (e) { setError(errorText(e, "That did not work.")); } finally { setBusy(""); }
  };
  // INDUCTION-SETUP-COMPLETE (owner 2026-12-21): Confirm plan stores the plan's PDF on the Qualification and, ticked by default, emails it to
  // the student (one email, listed in the Communication Hub) instead of the plain confirmation email.
  const [sendPlan, setSendPlan] = useState(true);
  const confirmAndSend = async () => {
    const active = await activatePlan(plan.id, true);
    try { await sendPaymentPlanPdf(active, sendPlan); }
    catch (e) { throw new Error(`The plan is confirmed, but its PDF could not be made${sendPlan ? " or emailed" : ""}: ${errorText(e, "unknown problem")}`); }
  };
  const saveWhy = !dirty ? "Nothing to save." : a.block;
  const ea = plan.checks?.endApproval ?? null;
  const needsRto = Boolean(ea?.needed) && ea?.status !== "approved";
  const zeroRows = plan.checks?.zeroRows ?? 0;
  const ceo = Boolean(ea?.tuitionDiffers || ea?.moreInstalments);
  const approver = ceo ? "the CEO" : "the RTO Manager";
  const why = [
    ea?.tuitionDiffers ? `the total (${money(ea.planCents ?? null)}) differs from the signed offer's tuition (${money(ea.offerCents ?? null)})` : null,
    ea?.moreInstalments ? `it has ${ea.instalments} instalments, more than the library plan's ${ea.libraryInstalments}` : null].filter(Boolean).join("; ");
  const blockWhy = dirty ? "Save the draft first." : a.block ?? plan.checks?.errors[0] ?? null;
  // PLAN-LAST-INSTALMENT: the last date being edited, and the two ways to fit the dates (from the saved draft; the total never changes)
  const lastDue = rows.filter((r) => !r.excluded && r.dueDate).map((r) => r.dueDate).sort().pop() ?? null;
  const fit = async (option: FitOption) => {
    if (dirty) throw new Error("Save the draft first, then fit the dates.");
    const f = await fitPreview(plan.id, option);
    setRows(byDate(rowsFromFit(rows, f, false, ""))); calc.markCustom();
    setError("");
    setFitNote(option === "spread" ? `The same ${f.instalmentsAfter} instalments are spaced evenly up to ${longDay(f.latestAllowed)}: check them, then Save draft.`
      : `${f.instalmentsBefore - f.instalmentsAfter} instalment(s) after ${longDay(f.latestAllowed)} removed and their amounts shared out over the other ${f.instalmentsAfter}: check them, then Save draft.`);
  };
  const activateWhy = blockWhy ?? (needsRto ? `This plan needs approval: ask for it (the approval activates the plan).` : null);
  const askWhy = blockWhy ?? (ea?.status === "pending" || ea?.status === "waiting" ? "Already waiting for approval."
    : ceo && !askType ? "Choose the type of change." : ceo && askReason.trim().length < 3 ? "Give the reason for the change." : null);
  const askOpen = needsRto && ea?.status !== "pending" && ea?.status !== "waiting";
  const ask = async () => {
    const path = askFile ? await uploadPaymentEvidence(plan.studentId, askFile) : null;
    return requestActivation(plan.id, ceo ? { type: askType, reason: askReason.trim(), evidence: withAttachment(askEvidence, path) } : undefined);
  };
  const endNote = !needsRto || !ea ? null : ea.status === "pending" || ea.status === "waiting"
    ? `Waiting for ${approver}${ea.askedBy ? ` (asked by ${ea.askedBy}, ${when(ea.askedAt)})` : ""}: the approval activates the plan.`
    : ea.status === "changed" ? "The draft changed after approval was asked: ask again for this schedule."
    : ea.status === "rejected" || ea.status === "returned" ? `It was ${ea.status === "rejected" ? "rejected" : "returned"}${ea.decidedBy ? ` (${ea.decidedBy})` : ""}${ea.comments ? `: “${ea.comments}”` : ""}. Change the plan or ask again.`
    : `${approver.charAt(0).toUpperCase()}${approver.slice(1)} approves this plan before it is activated; the approval activates it.`;

  return <div className="space-y-3 rounded-lg border border-primary-200 bg-primary-50/30 p-3" data-testid="payments-draft-editor">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm font-semibold text-foreground-900" data-testid={awaitingConfirmation ? "payments-plan-to-confirm" : undefined}>{awaitingConfirmation ? "Plan awaiting confirmation" : "Draft plan"} · {plan.planName}{plan.templateVersion ? ` (library v${plan.templateVersion})` : ""}{dirty ? " · not saved" : ""}</p>
      {editable && templates.length > 1 ? <div className="flex items-center gap-2">
        <Select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="min-w-[14rem]" aria-label="Another library plan">
          <option value="">Use another library plan…</option>
          {templates.filter((t) => t.id !== plan.templateId).map((t) => <option key={t.id} value={t.id}>{t.name} v{t.version} · {money(t.totalCents)}</option>)}
        </Select>
        <Button size="sm" variant="outline" disabled={!templateId || Boolean(busy)} onClick={() => void run("template", () => draftPlan(plan.enrolmentId, templateId), "The draft now has that library plan's rows.")}>Load its rows</Button>
      </div> : null}
    </div>
    {awaitingConfirmation ? <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
      Made at induction from the Letter of Offer's plan. Nothing has been sent to the student yet: check it, change it if needed, then Confirm plan sends them one email with the plan.</p> : null}
    <PlanCalcBar {...calc.bar} readOnly={!editable || Boolean(busy)} summary={scheduleSummary(rows)}
      calculatedCount={rows.filter((r) => !r.excluded).length} />
    <PlanRowsEditor rows={rows} onChange={edit} totalCents={loo} totalLabel="Tuition (Letter of Offer)" checks={checks} differenceBlocks issue="edit"
      readOnly={!editable || Boolean(busy)} newRow={(last) => blankRow(last?.dueDate ? nextMonth(last.dueDate) : plan.courseStartDate ?? today())} testId="payments-row-editor" />
    <CourseEndPanel enrolmentId={plan.enrolmentId} lastDue={lastDue} canExtend={can.extendEnd} onFit={editable ? fit : undefined} testId="payments-course-end" />
    {fitNote ? <p role="status" className="text-xs text-primary-800" data-testid="payments-fit-note">{fitNote}</p> : null}
    {coe ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={upfront} disabled={!editable} onChange={(e) => setUpfront(e.target.checked)} />
      Student chose to pay more than 50% of tuition before the course starts (ESOS, CoE students only by their choice)</label> : null}
    {needsRto && ea ? <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="payments-end-approval">
      This plan needs approval: {why}. {endNote}</p> : null}
    {editable && askOpen && ceo ? <div className="grid gap-2 rounded-md border border-amber-200 bg-white p-2 sm:grid-cols-2" data-testid="payments-ask-ceo-form">
      <p className="text-sm font-semibold text-foreground-900 sm:col-span-2">For the CEO: what this change is and why</p>
      <Field label="Type of change" required><Select value={askType} onChange={(e) => setAskType(e.target.value as ChangeType | "")} data-testid="payments-ask-type">
        <option value="">Choose…</option>{PICKABLE_CHANGE_TYPES.map((k) => <option key={k} value={k}>{CHANGE_TYPES[k]}</option>)}</Select></Field>
      <Field label="Reason" required hint="Shown to the CEO and kept in the plan's history."><TextInput value={askReason} maxLength={1000} onChange={(e) => setAskReason(e.target.value)} data-testid="payments-ask-reason" /></Field>
      <Field label="Evidence (optional)"><TextArea rows={2} maxLength={1500} value={askEvidence} onChange={(e) => setAskEvidence(e.target.value)} placeholder="Letter, email or decision this rests on" /></Field>
      <Field label="Attachment (optional)"><input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/*" onChange={(e) => setAskFile(e.target.files?.[0] ?? null)} className="block text-sm" /></Field>
    </div> : null}
    {zeroRows > 0 ? <div className="flex flex-wrap items-center gap-2 rounded-md border border-background-200 bg-background-50 p-2 text-sm" data-testid="payments-zero-rows">
      <span>{zeroRows} instalment{zeroRows === 1 ? " is" : "s are"} {money(0)} after fitting the plan to the offer tuition.</span>
      <Button size="sm" variant="outline" disabled={!can.removeZero || dirty || Boolean(busy)} title={!can.removeZero ? "An Admin, the RTO Manager or the CEO removes them" : dirty ? "Save the draft first." : undefined}
        onClick={() => void run("zero", () => removeZeroRows(plan.id), "$0 instalments removed.")} data-testid="payments-remove-zero">{busy === "zero" ? "Removing…" : "Remove $0 instalments"}</Button>
    </div> : null}
    {error ? <p role="alert" className="rounded-md border border-red-200 p-2 text-sm text-red-700">{error}</p> : null}
    {editable ? <label className="flex items-center gap-2 text-sm text-foreground-800" data-testid="payments-send-plan">
      <input type="checkbox" className="h-4 w-4 accent-primary-600" checked={sendPlan} onChange={(e) => setSendPlan(e.target.checked)} disabled={Boolean(busy)} />
      Send payment plan to the student <span className="text-xs text-foreground-500">(one email with the plan PDF when you confirm)</span></label> : null}
    {editable ? <div className="flex flex-wrap gap-2">
      <Button onClick={() => void run("save", () => saveDraft(plan.id, toInput(rows, true), coe ? upfront : undefined), "Draft saved.")} disabled={Boolean(saveWhy) || Boolean(busy)}
        title={saveWhy ?? undefined} data-testid="payments-draft-save">{busy === "save" ? "Saving…" : "Save draft"}</Button>
      {/* // rule-policy: technical payment-plan-confirm 2026-12-17 owner (PAYMENT-PLAN-CONFIRM): fixed rule in fixedRules.ts; no configurable value. */}
      <Button variant="secondary" icon="ri-checkbox-circle-line" onClick={() => void run("activate", () => confirmAndSend(), sendPlan ? "Plan confirmed: the payment plan PDF is emailed to the student and the due invoices are issued." : "Plan confirmed: the due invoices are issued; the plan PDF is on the student's Documents (not emailed).")}
        disabled={Boolean(activateWhy) || Boolean(busy)} data-testid="payments-activate" title={activateWhy ?? undefined}>{busy === "activate" ? (awaitingConfirmation ? "Confirming…" : "Activating…") : awaitingConfirmation ? "Confirm plan" : "Activate plan"}</Button>
      {needsRto ? <Button variant="outline" icon="ri-shield-check-line" onClick={() => void run("ask", ask, `Sent to ${approver}: the approval activates the plan.`)}
        disabled={Boolean(askWhy) || Boolean(busy)} title={askWhy ?? undefined} data-testid="payments-ask-rto">{busy === "ask" ? "Sending…" : "Ask for approval"}</Button> : null}
      <Button variant="ghost" onClick={() => setDiscarding(true)} disabled={Boolean(busy)}>Discard draft</Button>
      <p className="w-full text-xs text-foreground-500">Activate is available once the draft is saved and no check above blocks it (a total other than the signed offer's tuition needs the CEO). Removing a row deletes it from the draft; waiving keeps it, greyed, with its reason.</p>
    </div> : <p className="text-xs text-foreground-500">Only an Admin edits or activates a draft plan.</p>}
    <ConfirmDialog open={discarding} title="Discard the draft plan?" message="The draft and its rows are removed. The Qualification then has no plan until one is created again."
      confirmLabel="Discard draft" onCancel={() => setDiscarding(false)} onConfirm={() => { setDiscarding(false); void run("discard", () => discardDraft(plan.id), "Draft discarded."); }} />
  </div>;
}
