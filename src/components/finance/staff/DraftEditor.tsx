// PAYMENT-CHARTS (owner 2026-12-09, chart 03): a draft student plan is fully editable by an Admin: amounts, issue and due dates, added
// rows, waived rows with a reason, the rows of another library plan; Save draft keeps it; Activate (Admin) once the database's checks pass
// (the revised total equals the agreed Letter of Offer tuition, accepted letter, CoE number). Discard removes the draft.
// PAYMENT-PLAN-ROWS (owner 2026-12-09): "Calculate by" amount or number of instalments, rows dragged / moved / edited directly (then
// Custom), the totals against the LOO tuition under the table: a difference or a row problem blocks Save and Activate.
// PLAN-QUAL-END (owner 2026-12-10, chart 05A): a draft whose last instalment is due after the Qualification end is not activated by the Admin:
// "Ask the RTO Manager" sends it for approval (Finance › Approvals) and the approval activates it, for the schedule that was asked.
import { useMemo, useState } from "react";
import { Button, ConfirmDialog, Select } from "@/pages/admin/components/ui";
import { activatePlan, discardDraft, draftPlan, requestActivation, saveDraft, type LibraryPlanOption, type StaffPlan } from "@/lib/studentPayments";
import PlanRowsEditor from "../PlanRowsEditor";
import PlanCalcBar from "../PlanCalcBar";
import { assessRows, scheduleSummary } from "../planRows";
import { blankRow, byDate, nextMonth, rowFrom, toInput, type Row } from "./rows";
import { usePlanCalc } from "./usePlanCalc";
import { day, errorText, money, today, when, type Can } from "./format";

export default function DraftEditor({ plan, templates, can, onChanged }: {
  plan: StaffPlan; templates: LibraryPlanOption[]; can: Can; onChanged: (message: string) => void;
}) {
  const initial = useMemo(() => byDate(plan.instalments.filter((i) => i.kind === "tuition").map(rowFrom)), [plan]);
  const [rows, setRows] = useState<Row[]>(initial);
  const [upfront, setUpfront] = useState(plan.upfrontChoice);
  const [busy, setBusy] = useState(""); const [error, setError] = useState("");
  const [discarding, setDiscarding] = useState(false); const [templateId, setTemplateId] = useState("");
  const calc = usePlanCalc(plan, initial, setRows, true);
  const editable = can.editDraft;
  const dirty = JSON.stringify(toInput(rows, true)) !== JSON.stringify(toInput(initial, true)) || upfront !== plan.upfrontChoice;
  const loo = plan.checks?.looTuitionCents ?? null;
  const checks = { courseStart: plan.courseStartDate, startCheck: "changed" as const, waive: true };
  const a = assessRows(rows, loo, { ...checks, differenceBlocks: true });
  const coe = plan.enrolmentType === "CoE";
  const edit = (next: Row[]) => { setRows(next); calc.markCustom(); };

  const run = async (key: string, fn: () => Promise<unknown>, message: string) => {
    setBusy(key); setError("");
    try { await fn(); onChanged(message); } catch (e) { setError(errorText(e, "That did not work.")); } finally { setBusy(""); }
  };
  const saveWhy = !dirty ? "Nothing to save." : a.block;
  const ea = plan.checks?.endApproval ?? null;
  const needsRto = Boolean(ea?.needed) && ea?.status !== "approved";
  const blockWhy = dirty ? "Save the draft first." : a.block ?? plan.checks?.errors[0]
    ?? (plan.checks && plan.checks.differenceCents !== 0 ? "The instalments must add up to the agreed Letter of Offer tuition." : null);
  const activateWhy = blockWhy ?? (needsRto ? "The last instalment is due after the Qualification end: ask the RTO Manager (the approval activates the plan)." : null);
  const askWhy = blockWhy ?? (ea?.status === "pending" || ea?.status === "waiting" ? "Already waiting for the RTO Manager." : null);
  const endNote = !needsRto || !ea ? null : ea.status === "pending" || ea.status === "waiting"
    ? `Waiting for the RTO Manager's approval${ea.askedBy ? ` (asked by ${ea.askedBy}, ${when(ea.askedAt)})` : ""}: the approval activates the plan.`
    : ea.status === "changed" ? "The draft changed after the RTO Manager was asked: ask again for this schedule."
    : ea.status === "rejected" || ea.status === "returned" ? `The RTO Manager ${ea.status === "rejected" ? "rejected" : "returned"} it${ea.decidedBy ? ` (${ea.decidedBy})` : ""}${ea.comments ? `: “${ea.comments}”` : ""}. Change the plan or ask again.`
    : "The RTO Manager approves this plan before it is activated (chart 05A); the approval activates it.";

  return <div className="space-y-3 rounded-lg border border-primary-200 bg-primary-50/30 p-3" data-testid="payments-draft-editor">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm font-semibold text-foreground-900">Draft plan · {plan.planName}{plan.templateVersion ? ` (library v${plan.templateVersion})` : ""}{dirty ? " · not saved" : ""}</p>
      {editable && templates.length > 1 ? <div className="flex items-center gap-2">
        <Select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="min-w-[14rem]" aria-label="Another library plan">
          <option value="">Use another library plan…</option>
          {templates.filter((t) => t.id !== plan.templateId).map((t) => <option key={t.id} value={t.id}>{t.name} v{t.version} · {money(t.totalCents)}</option>)}
        </Select>
        <Button size="sm" variant="outline" disabled={!templateId || Boolean(busy)} onClick={() => void run("template", () => draftPlan(plan.enrolmentId, templateId), "The draft now has that library plan's rows.")}>Load its rows</Button>
      </div> : null}
    </div>
    <PlanCalcBar {...calc.bar} readOnly={!editable || Boolean(busy)} summary={scheduleSummary(rows)}
      calculatedCount={rows.filter((r) => !r.excluded).length} />
    <PlanRowsEditor rows={rows} onChange={edit} totalCents={loo} totalLabel="Tuition (Letter of Offer)" checks={checks} differenceBlocks issue="edit" waive
      readOnly={!editable || Boolean(busy)} newRow={(last) => blankRow(last?.dueDate ? nextMonth(last.dueDate) : plan.courseStartDate ?? today())} testId="payments-row-editor" />
    {coe ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={upfront} disabled={!editable} onChange={(e) => setUpfront(e.target.checked)} />
      Student chose to pay more than 50% of tuition before the course starts (ESOS, CoE students only by their choice)</label> : null}
    {needsRto && ea ? <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="payments-end-approval">
      The last instalment ({day(ea.lastDue)}) is due after the Qualification end ({day(ea.qualificationEnd)}). {endNote}</p> : null}
    {error ? <p role="alert" className="rounded-md border border-red-200 p-2 text-sm text-red-700">{error}</p> : null}
    {editable ? <div className="flex flex-wrap gap-2">
      <Button onClick={() => void run("save", () => saveDraft(plan.id, toInput(rows, true), coe ? upfront : undefined), "Draft saved.")} disabled={Boolean(saveWhy) || Boolean(busy)}
        title={saveWhy ?? undefined} data-testid="payments-draft-save">{busy === "save" ? "Saving…" : "Save draft"}</Button>
      <Button variant="secondary" icon="ri-checkbox-circle-line" onClick={() => void run("activate", () => activatePlan(plan.id), "Plan activated: the student is told and the due invoices are issued.")}
        disabled={Boolean(activateWhy) || Boolean(busy)} data-testid="payments-activate" title={activateWhy ?? undefined}>{busy === "activate" ? "Activating…" : "Activate plan"}</Button>
      {needsRto ? <Button variant="outline" icon="ri-shield-check-line" onClick={() => void run("ask", () => requestActivation(plan.id), "Sent to the RTO Manager: the approval activates the plan.")}
        disabled={Boolean(askWhy) || Boolean(busy)} title={askWhy ?? undefined} data-testid="payments-ask-rto">{busy === "ask" ? "Sending…" : "Ask the RTO Manager"}</Button> : null}
      <Button variant="ghost" onClick={() => setDiscarding(true)} disabled={Boolean(busy)}>Discard draft</Button>
      <p className="w-full text-xs text-foreground-500">Activate is available once the draft is saved, the difference is {money(0)} and no check above blocks it. Removing a row deletes it from the draft; waiving keeps it, greyed, with its reason.</p>
    </div> : <p className="text-xs text-foreground-500">Only an Admin edits or activates a draft plan.</p>}
    <ConfirmDialog open={discarding} title="Discard the draft plan?" message="The draft and its rows are removed. The Qualification then has no plan until one is created again."
      confirmLabel="Discard draft" onCancel={() => setDiscarding(false)} onConfirm={() => { setDiscarding(false); void run("discard", () => discardDraft(plan.id), "Draft discarded."); }} />
  </div>;
}
