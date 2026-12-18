// PAYMENT-PLAN-ROWS (owner 2026-12-09): a library plan's instalments from a sample course start (the course's next intake, or a date picked
// here): "Calculate by" amount or number of instalments, the rows edited directly (drag / move / amount / date / add / remove: Custom), the
// totals against the tuition, the database's errors and warnings; and the plan's change log (who changed which amounts, for the approvers).
import { centsToDollars } from "@/lib/financeAdmin";
import { TextInput } from "@/pages/admin/components/ui";
import PlanCalcBar, { type CalcBasis } from "@/components/finance/PlanCalcBar";
import PlanRowsEditor from "@/components/finance/PlanRowsEditor";
import { scheduleSummary, type PlanRow } from "@/components/finance/planRows";
import { day, when, type LibraryLogEntry, type Preview } from "./model";
import { ErrorBox, Section } from "./shared";
import SearchableSelect from "@/components/ui/SearchableSelect";

const ROW_NOTES = ["Fix the instalments marked in red."];
const SIDE: Record<string, string> = { coe: "CoE", voe: "VoE" };
const side = (load: string | null | undefined) => (load ? SIDE[load] ?? load : "Course");

/** PLAN-INTAKE-END (owner 2026-12-10): the course end the preview checks against: each dated intake starting on the sample start, else the course length. */
function courseEndText(p: Preview): string {
  if (p.courseEndSource === "intake" && p.intakeEnds?.length) return ` · ${p.intakeEnds.map((e) => `${side(e.studyLoad)} intake ends ${day(e.endDate)}`).join(" · ")}`;
  return p.courseEndDate ? ` · course ends ${day(p.courseEndDate)}${p.courseEndSource === "course" ? " (course length: no dated intake starts that day)" : ""}` : "";
}

export function LibraryRowsSection({ preview, error, start, onStart, rows, onRows, readOnly, custom, basis, amount, onAmount, count, onCount, onCalculate,
  dateChange, newRow, commission, noDates = false }: {
  preview: Preview | null; error: string; start: string; onStart: (v: string) => void; rows: PlanRow[]; onRows: (rows: PlanRow[]) => void; readOnly: boolean;
  custom: boolean; basis: CalcBasis; amount: string; onAmount: (v: string) => void; count: string; onCount: (v: string) => void; onCalculate: (b: CalcBasis) => void;
  dateChange: (row: PlanRow, date: string) => PlanRow; newRow: (last: PlanRow | undefined) => PlanRow;
  /** COMMISSION-IN-PLANS: the plan's Commission eligible switch, shown with the instalments it applies to. */
  commission?: boolean;
  /** PLAN-NO-DATES (owner 2026-12-18): a course's payment plan shows its instalments only (number, amount, total): no issue or due dates. */
  noDates?: boolean;
}) {
  // the sum and the row problems are shown under the table (checked as you type); the other errors here
  const errors = (preview?.errors ?? []).filter((x) => x !== preview?.sumMessage && !ROW_NOTES.includes(x));
  const current = start || preview?.startDate || "";
  return <Section title="Instalments" actions={noDates ? undefined : <div className="flex flex-wrap items-center gap-3 text-xs text-foreground-600">
    {preview?.intakes?.length ? <label className="flex items-center gap-2">Try an intake
      <SearchableSelect className="rounded-md border border-background-300 bg-background-50 px-2 py-1 text-xs" value={preview.intakes.some((i) => i.startDate === current) ? current : ""}
        onChange={(e) => { if (e.target.value) onStart(e.target.value); }} data-testid="library-preview-intake">
        <option value="">Choose…</option>
        {preview.intakes.map((i) => <option key={i.startDate} value={i.startDate}>{day(i.startDate)} ({i.sides.map((x) => `${side(x.studyLoad)} ends ${day(x.endDate)}`).join(", ")})</option>)}
      </SearchableSelect></label> : null}
    <label className="flex items-center gap-2">Try a course start
    <TextInput type="date" className="!w-auto !py-1" value={current} onChange={(e) => onStart(e.target.value)} data-testid="library-preview-start" /></label></div>}>
    <div className="space-y-3" data-testid="library-preview">
      <ErrorBox text={error} />
      {errors.length ? <ul role="alert" className="list-disc space-y-0.5 rounded border border-red-300 bg-red-50 py-2 pl-7 pr-3 text-sm text-red-700" data-testid="library-preview-errors">{errors.map((x) => <li key={x}>{x}</li>)}</ul> : null}
      {preview?.warnings.length ? <ul className="list-disc space-y-0.5 rounded border border-amber-300 bg-amber-50 py-2 pl-7 pr-3 text-sm text-amber-900" data-testid="library-preview-warnings">{preview.warnings.map((x) => <li key={x}>{x}</li>)}</ul> : null}
      <PlanCalcBar basis={basis} custom={custom} amount={amount} onAmount={onAmount} count={count} onCount={onCount} onCalculate={onCalculate} readOnly={readOnly}
        calculatedCount={rows.length || null} summary={scheduleSummary(rows)} roundTo={preview?.roundTo} />
      {preview && noDates ? <p className="text-sm text-foreground-700" data-testid="library-preview-count">{rows.length} instalment{rows.length === 1 ? "" : "s"} · total {centsToDollars(preview.totalCents ?? 0)} · the dates are set when the plan is attached to a student (the first instalment is due on the student's start date).</p>
        : preview ? <p className="text-sm text-foreground-700">{rows.length} instalment{rows.length === 1 ? "" : "s"} · first due {day(rows[0]?.dueDate ?? preview.startDate)} (sample course start {day(start || preview.startDate)})
        {courseEndText(preview)}</p> : null}
      {commission !== undefined ? <p className={`text-sm ${commission ? "text-emerald-800" : "text-foreground-600"}`} data-testid="library-preview-commission">
        Commission eligible: <strong>{commission ? "Yes" : "No"}</strong> · {commission ? "agency commission is earned on every instalment" : "no agency commission on these instalments"} (each student's plan copies this; an instalment can be changed later with the CEO's approval).</p> : null}
      {!preview && !rows.length ? <p className="text-sm text-foreground-500">Fill in the plan to see its instalments.</p>
        : <PlanRowsEditor rows={rows} onChange={onRows} totalCents={preview?.totalCents ?? null} checks={noDates ? {} : { courseStart: start || preview?.startDate || null, startCheck: "all" }}
          differenceBlocks issue={noDates ? "none" : "show"} dates={!noDates} readOnly={readOnly} newRow={newRow} dateChange={dateChange} testId="library-rows" />}
    </div>
  </Section>;
}

const MODE: Record<string, string> = { amount: "by amount per instalment", count: "by number of instalments", custom: "custom rows" };
const ACTION: Record<string, string> = { created: "Created", saved: "Saved", copied: "Copied", total: "Plan total changed", commission: "Commission eligible changed" };
const yesNo = (v: unknown) => (v === true ? "Yes" : v === false ? "No" : "—");
const amounts = (rows: { amountCents: number }[] | null | undefined) => (rows?.length ? rows.map((r) => centsToDollars(r.amountCents)).join(" · ") : "—");

/** The plan's change log: who saved which rows, when, and the amounts before and after (approvers see who moved what). */
export function ChangesLog({ log }: { log: LibraryLogEntry[] | undefined }) {
  if (!log?.length) return null;
  return <Section title="Changes"><ul className="space-y-2 text-sm" data-testid="library-changes">{log.map((g, i) => <li key={`${g.at}-${i}`} className="rounded border border-background-200 p-2">
    <p className="text-foreground-900"><span className="font-medium">{ACTION[g.action] ?? g.action}</span> {when(g.at)}{g.by ? ` by ${g.by}` : ""}
      {g.detail?.calcMode ? <span className="text-foreground-600"> · {MODE[g.detail.calcMode] ?? g.detail.calcMode}</span> : null}
      {g.action === "copied" ? <span className="text-foreground-600"> · {g.detail?.kind === "new_version" ? "a new version" : "a copy"} of another plan</span> : null}</p>
    {g.action === "total" ? <p className="mt-1 text-xs text-foreground-700" data-testid="library-total-change">
      {g.detail?.beforeCents != null ? centsToDollars(g.detail.beforeCents) : "—"} → {g.detail?.afterCents != null ? centsToDollars(g.detail.afterCents) : "—"}
      {g.detail?.courseFeeCents != null ? ` (course fee ${centsToDollars(g.detail.courseFeeCents)})` : ""}
      {g.detail?.reason ? <> · <span className="font-medium">Reason:</span> {g.detail.reason}</> : " · back to the course fee"}</p> : null}
    {g.action === "commission" ? <p className="mt-1 text-xs text-foreground-700" data-testid="library-commission-change">Commission eligible {yesNo(g.detail?.before)} → {yesNo(g.detail?.after)}</p> : null}
    {g.detail && Array.isArray(g.detail.after) ? <div className="mt-1 space-y-0.5 text-xs text-foreground-700">
      {Array.isArray(g.detail.before) ? <p><span className="font-medium">Before:</span> {amounts(g.detail.before)}</p> : null}
      <p><span className="font-medium">{Array.isArray(g.detail.before) ? "After" : "Rows"}:</span> {amounts(g.detail.after)}</p>
    </div> : null}
  </li>)}</ul></Section>;
}
