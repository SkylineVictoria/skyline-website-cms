// PAYMENT-CHARTS (owner 2026-12-09, chart 03): a draft student plan is fully editable by an Admin: amounts, issue and due dates, added
// rows, bulk exclude / restore with a reason, the rows of another library plan; Save draft keeps it; Activate (Admin) once the database's
// checks pass (the revised total equals the agreed Letter of Offer tuition, accepted letter, CoE number). Discard removes the draft.
import { useMemo, useState } from "react";
import { Button, ConfirmDialog, Select } from "@/pages/admin/components/ui";
import {
  activatePlan, discardDraft, draftPlan, excludeRows, restoreRows, saveDraft, type LibraryPlanOption, type StaffPlan,
} from "@/lib/studentPayments";
import RowEditor from "./RowEditor";
import { ReasonModal } from "./Dialogs";
import { blankRow, byDate, nextMonth, rowFrom, rowsSum, toInput, type Row } from "./rows";
import { errorText, money, today, type Can } from "./format";

export default function DraftEditor({ plan, templates, can, onChanged }: {
  plan: StaffPlan; templates: LibraryPlanOption[]; can: Can; onChanged: (message: string) => void;
}) {
  const initial = useMemo(() => byDate(plan.instalments.filter((i) => i.kind === "tuition").map(rowFrom)), [plan]);
  const [rows, setRows] = useState<Row[]>(initial);
  const [upfront, setUpfront] = useState(plan.upfrontChoice);
  const [busy, setBusy] = useState(""); const [error, setError] = useState("");
  const [excluding, setExcluding] = useState(false); const [discarding, setDiscarding] = useState(false); const [templateId, setTemplateId] = useState("");
  const editable = can.editDraft;
  const dirty = JSON.stringify(toInput(rows, true)) !== JSON.stringify(toInput(initial, true)) || upfront !== plan.upfrontChoice;
  const selected = rows.filter((r) => r.selected && r.id);
  const sum = rowsSum(rows);
  const loo = plan.checks?.looTuitionCents ?? null;
  const coe = plan.enrolmentType === "CoE";

  const run = async (key: string, fn: () => Promise<unknown>, message: string) => {
    setBusy(key); setError("");
    try { await fn(); onChanged(message); } catch (e) { setError(errorText(e, "That did not work.")); } finally { setBusy(""); }
  };
  const add = () => {
    const dates = rows.filter((r) => !r.excluded && r.dueDate).map((r) => r.dueDate).sort();
    setRows((rs) => [...rs, blankRow(dates.length ? nextMonth(dates[dates.length - 1]) : plan.courseStartDate ?? today())]);
  };
  const problems = [
    rows.some((r) => !r.excluded && (!r.dueDate)) ? "Enter every due date." : "",
    sum === null ? "Enter every amount as dollars and cents." : "",
    rows.some((r) => !r.excluded && r.issueDate && r.dueDate && r.issueDate > r.dueDate) ? "An invoice date is after its due date." : "",
  ].filter(Boolean);

  return <div className="space-y-3 rounded-lg border border-primary-200 bg-primary-50/30 p-3" data-testid="payments-draft-editor">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm font-semibold text-foreground-900">Draft plan · {plan.planName}{plan.templateVersion ? ` (library v${plan.templateVersion})` : ""}</p>
      {editable && templates.length > 1 ? <div className="flex items-center gap-2">
        <Select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="min-w-[14rem]" aria-label="Another library plan">
          <option value="">Use another library plan…</option>
          {templates.filter((t) => t.id !== plan.templateId).map((t) => <option key={t.id} value={t.id}>{t.name} v{t.version} · {money(t.totalCents)}</option>)}
        </Select>
        <Button size="sm" variant="outline" disabled={!templateId || Boolean(busy)} onClick={() => void run("template", () => draftPlan(plan.enrolmentId, templateId), "The draft now has that library plan's rows.")}>Load its rows</Button>
      </div> : null}
    </div>
    <RowEditor rows={rows} onChange={setRows} showIssue disabled={!editable || Boolean(busy)} />
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {editable ? <>
        <Button size="sm" variant="outline" icon="ri-add-line" onClick={add} disabled={Boolean(busy)}>Add instalment</Button>
        <Button size="sm" variant="outline" disabled={!selected.length || dirty || Boolean(busy)} onClick={() => setExcluding(true)}
          title={dirty ? "Save the draft first" : undefined}>Exclude selected ({selected.filter((r) => !r.excluded).length})</Button>
        <Button size="sm" variant="outline" disabled={!selected.some((r) => r.excluded) || dirty || Boolean(busy)}
          onClick={() => void run("restore", () => restoreRows(plan.id, selected.filter((r) => r.excluded).map((r) => r.id!)), "Instalments restored.")}>Restore selected</Button>
      </> : null}
      <span className={`ml-auto ${loo != null && sum === loo ? "text-primary-800" : "font-semibold text-red-700"}`} data-testid="payments-draft-sum">
        {sum === null ? "Check the amounts" : `Rows ${money(sum)}${loo != null ? ` · LOO ${money(loo)} · difference ${money(sum - loo)}` : ""}`}{dirty ? " (not saved)" : ""}</span>
    </div>
    {coe ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={upfront} disabled={!editable} onChange={(e) => setUpfront(e.target.checked)} />
      Student chose to pay more than 50% of tuition before the course starts (ESOS, CoE students only by their choice)</label> : null}
    {problems.length ? <ul className="list-disc pl-5 text-xs text-foreground-600">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
    {error ? <p role="alert" className="rounded-md border border-red-200 p-2 text-sm text-red-700">{error}</p> : null}
    {editable ? <div className="flex flex-wrap gap-2">
      <Button onClick={() => void run("save", () => saveDraft(plan.id, toInput(rows, true), coe ? upfront : undefined), "Draft saved.")} disabled={!dirty || problems.length > 0 || Boolean(busy)}
        data-testid="payments-draft-save">{busy === "save" ? "Saving…" : "Save draft"}</Button>
      <Button variant="secondary" icon="ri-checkbox-circle-line" onClick={() => void run("activate", () => activatePlan(plan.id), "Plan activated: the student is told and the due invoices are issued.")}
        disabled={dirty || Boolean(busy) || Boolean(plan.checks?.errors.length) || plan.checks?.differenceCents !== 0} data-testid="payments-activate"
        title={dirty ? "Save the draft first" : plan.checks?.errors[0]}>{busy === "activate" ? "Activating…" : "Activate plan"}</Button>
      <Button variant="ghost" onClick={() => setDiscarding(true)} disabled={Boolean(busy)}>Discard draft</Button>
      <p className="w-full text-xs text-foreground-500">Activate is available once the draft is saved, the difference is {money(0)} and no check above blocks it. Removing a row deletes it from the draft; excluding keeps it, greyed, with its reason.</p>
    </div> : <p className="text-xs text-foreground-500">Only an Admin edits or activates a draft plan.</p>}
    {excluding ? <ReasonModal title="Exclude instalments" submit="Exclude" intro={`${selected.filter((r) => !r.excluded).length} instalment(s) leave the plan's totals; they stay listed with the reason.`}
      onClose={() => setExcluding(false)} run={async (reason) => { await excludeRows(plan.id, selected.filter((r) => !r.excluded).map((r) => r.id!), reason); setExcluding(false); onChanged("Instalments excluded."); }} /> : null}
    <ConfirmDialog open={discarding} title="Discard the draft plan?" message="The draft and its rows are removed. The Qualification then has no plan until one is created again."
      confirmLabel="Discard draft" onCancel={() => setDiscarding(false)} onConfirm={() => { setDiscarding(false); void run("discard", () => discardDraft(plan.id), "Draft discarded."); }} />
  </div>;
}
