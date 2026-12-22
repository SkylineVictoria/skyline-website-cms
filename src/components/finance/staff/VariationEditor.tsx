// PAYMENT-CHARTS (owner 2026-12-09, chart 05A): Propose change on an active plan. Moving amounts between instalments, adding, splitting or
// combining instalments with the same total and no due date later than before apply at once (a new version; the student is told and
// acknowledges it). A later date or a longer schedule needs the RTO Manager or CEO, a lower total the CEO, a higher total an authorised
// review (RTO Manager or CEO); until it is approved the current schedule stays in force. Paid or credited instalments cannot change (a
// credit note does that). The database decides; the screen only previews which route applies.
// CEO-PLAN-CHANGES (client 2026-12-14): replaces the routes above: every change to an active plan waits for the CEO alone (no change applies
// at once, no RTO Manager step); nothing changes until the CEO approves, and one change waits per plan at a time.
// OFFER-TUITION (owner 2026-12-14, answer 3) narrows it: a change that keeps the total (moves, splits, merges, dates, rebalancing) is applied at
// once and logged; a change of the total waits for the CEO (a last due date after the latest allowed date is refused: PLAN-LAST-INSTALMENT).
// PAYMENT-PLAN-ROWS (owner 2026-12-09): "Calculate by" (the current total over the unpaid rows), rows dragged / moved / edited directly,
// waived rows; a different total is a warning with its approval route, not a block. Rows are sent in date order.
// PLAN-LAST-INSTALMENT (owner 2026-12-22, replaces the CEO's approval past the Qualification end): a last instalment after the latest allowed
// date (the course end less the Business Rules days) is refused by the database; the panel shows the dates and fits them (same number spaced
// evenly, or fewer with the amounts shared out; paid instalments never change; the total stays the same).
import { useMemo, useState } from "react";
import { Button, Field, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import { financeRpc } from "@/lib/financeAdmin";
import { CHANGE_TYPES, PICKABLE_CHANGE_TYPES, proposeVariation, uploadPaymentEvidence, withAttachment, type ChangeType, type LibraryPlanOption, type StaffPlan } from "@/lib/studentPayments";
import PlanRowsEditor from "../PlanRowsEditor";
import PlanCalcBar from "../PlanCalcBar";
import { addDays, assessRows, daysBetween, scheduleSummary } from "../planRows";
import { blankRow, byDate, nextMonth, rowCents, rowFrom, rowsFromFit, toInput, type Row } from "./rows";
import CourseEndPanel from "./CourseEndPanel";
import { fitPreview, longDay, type FitOption } from "@/lib/courseEnd";
import { usePlanCalc } from "./usePlanCalc";
import { centsToInput, day, errorText, money, today } from "./format";

interface PreviewRow { seq: number; amountCents: number; dueDate: string; issueDate: string }

export default function VariationEditor({ plan, templates, canExtend = false, onCancel, onDone }: {
  plan: StaffPlan; templates: LibraryPlanOption[]; canExtend?: boolean; onCancel: () => void; onDone: (message: string) => void;
}) {
  const current = useMemo(() => byDate(plan.instalments.filter((i) => i.kind === "tuition" && !i.excluded && i.status !== "cancelled").map(rowFrom)), [plan]);
  const before = current.reduce((s, r) => s + (rowCents(r) ?? 0), 0);
  const lastBefore = current.map((r) => r.dueDate).sort().pop() ?? "";
  const [rows, setRows] = useState<Row[]>(current);
  const [reason, setReason] = useState(""); const [templateId, setTemplateId] = useState("");
  const [type, setType] = useState<ChangeType | "">(""); const [evidence, setEvidence] = useState(""); const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(""); const [error, setError] = useState(""); const [info, setInfo] = useState("");
  const calc = usePlanCalc(plan, current, setRows, false);
  const checks = { courseStart: plan.courseStartDate, startCheck: "changed" as const, waive: true };
  const a = assessRows(rows, before, { ...checks, differenceBlocks: false });
  const after = a.sum;
  const kept = rows.filter((r) => !r.excluded);
  const later = kept.some((r) => r.originalDue && r.dueDate > r.originalDue) || (kept.map((r) => r.dueDate).sort().pop() ?? "") > lastBefore;
  const totalChanges = after !== null && after !== before;
  // PLAN-CEO-CHANGES (owner 2026-12-18): more instalments than the library plan (and more than now) also go to the CEO, with the type of change
  const lib = plan.checks?.libraryInstalments ?? null;
  const moreInstalments = lib != null && kept.length > lib && kept.length > current.length;
  const lastAfter = kept.map((r) => r.dueDate).sort().pop() ?? "";
  const toCeo = totalChanges || moreInstalments;
  const route = after === null ? "" : toCeo ? `Needs the CEO's approval (${[totalChanges ? `the total goes ${after < before ? "down" : "up"}` : "",
    moreInstalments ? `${kept.length} instalments, more than the library plan's ${lib}` : ""].filter(Boolean).join("; ")}). Nothing changes until the CEO approves.`
    : `Same total: applied at once and logged${later ? " (a later date stays within the latest allowed date)" : ""}.`;
  const fit = async (option: FitOption) => {
    const f = await fitPreview(plan.id, option);
    const reason = `Fewer instalments: shared out so the last instalment is due by ${longDay(f.latestAllowed)}`;
    edit(byDate(rowsFromFit(current, f, true, reason)));
    setError("");
    setInfo(option === "spread" ? `The plan's unpaid instalments are spaced evenly up to ${longDay(f.latestAllowed)} (paid ones unchanged, same total): check them, give the reason, then apply.`
      : `Unpaid instalments after ${longDay(f.latestAllowed)} are waived and their amounts shared out over the others (paid ones unchanged, same total): check them, give the reason, then apply.`);
  };
  const selected = rows.filter((r) => r.selected && !r.locked && !r.excluded);
  const edit = (next: Row[]) => { setRows(next); calc.markCustom(); };

  /** The selected row in two halves: the second half gets a date between it and the next row (or a month later when it is the last). */
  const split = () => {
    const r = selected[0]; const c = rowCents(r) ?? 0;
    const i = rows.findIndex((x) => x.key === r.key);
    const next = rows.slice(i + 1).find((x) => !x.excluded);
    const gap = next ? daysBetween(r.dueDate, next.dueDate) : 0;
    if (c < 2 || !r.dueDate || (next && gap < 2)) { setError("There is no date between this instalment and the next one: move a date first."); return; }
    const half = Math.floor(c / 2);
    const due = next ? addDays(r.dueDate, Math.floor(gap / 2)) : nextMonth(r.dueDate);
    setError("");
    edit(rows.flatMap((x) => (x.key === r.key ? [{ ...x, amountText: centsToInput(c - half), selected: false }, blankRow(due, half)] : [x])));
  };
  const combine = () => {
    const keep = selected[0];
    const total = selected.reduce((s, r) => s + (rowCents(r) ?? 0), 0);
    const drop = new Set(selected.slice(1).map((r) => r.key));
    edit(rows.filter((r) => !drop.has(r.key)).map((r) => (r.key === keep.key ? { ...r, amountText: centsToInput(total), selected: false } : r)));
  };
  /** Another active library plan of the Qualification: its rows from the course start replace the unpaid ones (paid rows stay). */
  const loadTemplate = async () => {
    setBusy("template"); setError(""); setInfo("");
    try {
      const t = await financeRpc<Record<string, unknown>>("payment_library_admin", "get", { id: templateId });
      const def = { templateId: t.id, lineageId: t.lineageId, name: t.name, courseId: t.courseId, amountCents: t.amountCents, frequency: t.frequency, customDays: t.customDays,
        issueDaysBefore: t.issueDaysBefore, feeOverrideCents: t.feeOverrideCents, feeOverrideReason: t.feeOverrideReason, calcMode: t.calcMode, instalmentCount: t.instalmentCount,
        rows: t.customRows, ...(t.balancePosition === "first" ? { balancePosition: "first" } : {}) };
      const pv = await financeRpc<{ rows: PreviewRow[]; errors: string[] }>("payment_library_admin", "preview", { plan: def, startDate: plan.courseStartDate, endDate: plan.courseEndDate });
      if (!pv.rows?.length && pv.errors?.length) throw new Error(pv.errors[0]);
      const locked = rows.filter((r) => r.locked);
      edit(byDate([...locked, ...pv.rows.map((x) => blankRow(x.dueDate, x.amountCents))]));
      setInfo(`Loaded ${pv.rows.length} instalments of "${String(t.name)}". Paid instalments stay as they are: adjust the rows so the total is what you mean.`);
    } catch (e) { setError(errorText(e, "The library plan could not be loaded.")); } finally { setBusy(""); }
  };
  const submit = async () => {
    setBusy("propose"); setError("");
    try {
      const path = toCeo && file ? await uploadPaymentEvidence(plan.studentId, file) : null;
      const next = await proposeVariation(plan.id, toInput(rows, false), reason.trim(), toCeo ? type : "", toCeo ? withAttachment(evidence, path) : "");
      const v = next.variations?.[0];
      onDone(v?.status === "pending" ? "Change sent to the CEO for approval. The current schedule stays in force until the CEO decides."
        : `Change applied: version ${v?.appliedVersion ?? next.version}. The student is told about it.`);
    } catch (e) { setError(errorText(e, "The change could not be proposed.")); setBusy(""); }
  };
  const block = a.block ?? (!reason.trim() ? "Give the reason for the change." : toCeo && !type ? "Choose the type of change." : null);

  return <div className="space-y-3 rounded-lg border border-primary-200 bg-primary-50/30 p-3" data-testid="payments-variation-editor">
    <div className="rounded-md border border-background-200 bg-background-50 p-2 text-xs text-foreground-700">
      <p className="font-semibold text-foreground-900">How a change is applied</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        <li>Move amounts between instalments (drag a row or use the arrows), add, split, combine or waive instalments, or change a due date.</li>
        <li>A change that keeps the total (moving amounts or dates, splitting, combining, removing $0 rows) is applied at once and logged.</li>
        <li>A change of the total, or more instalments than the library plan, goes to the CEO with its type and reason; until the CEO approves, the current schedule, invoices and commission stay as they are.</li>
        <li>The last instalment is due by the latest allowed date shown below (the course end less the set number of days); a later one is refused. Add an extended CoE / VoE to move the course end.</li>
        <li>Paid or part-paid instalments cannot change (use a credit note). One change waits for the CEO at a time.</li>
      </ul>
    </div>
    {templates.length ? <div className="flex flex-wrap items-center gap-2">
      <Select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="min-w-[14rem]" aria-label="Switch to another library plan">
        <option value="">Switch to another active plan…</option>
        {templates.map((t) => <option key={t.id} value={t.id}>{t.name} v{t.version} · {money(t.totalCents)}</option>)}</Select>
      <Button size="sm" variant="outline" disabled={!templateId || Boolean(busy)} onClick={() => void loadTemplate()}>{busy === "template" ? "Loading…" : "Load its rows"}</Button>
    </div> : null}
    {info ? <p className="text-xs text-foreground-700">{info}</p> : null}
    <CourseEndPanel enrolmentId={plan.enrolmentId} lastDue={lastAfter || null} canExtend={canExtend} onFit={fit} testId="payments-variation-course-end" />
    <PlanCalcBar {...calc.bar} readOnly={Boolean(busy)} summary={scheduleSummary(rows)} calculatedCount={kept.length} />
    <PlanRowsEditor rows={rows} onChange={edit} totalCents={before} totalLabel="Current total" checks={checks} differenceBlocks={false} waive selectable
      readOnly={Boolean(busy)} newRow={(last) => blankRow(last?.dueDate ? nextMonth(last.dueDate) : plan.courseStartDate ?? today())} testId="payments-row-editor" />
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Button size="sm" variant="outline" disabled={selected.length !== 1} onClick={split}>Split selected</Button>
      <Button size="sm" variant="outline" disabled={selected.length < 2} onClick={combine}>Combine selected</Button>
    </div>
    <div className="rounded-md border border-background-200 bg-background-50 p-2 text-sm" data-testid="payments-variation-route">
      <p>Current total {money(before)} (last due {day(lastBefore)}) · proposed {after === null ? "—" : money(after)}{after !== null && after !== before ? ` · difference ${money(after - before)}` : ""}</p>
      <p className="font-semibold text-amber-900">{route}</p>
    </div>
    <Field label="Reason for the change" required hint="Kept in the plan's history and shown to the approver."><TextArea rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="payments-variation-reason" /></Field>
    {toCeo ? <div className="grid gap-2 sm:grid-cols-3" data-testid="payments-variation-ceo">
      <Field label="Type of change" required><Select value={type} onChange={(e) => setType(e.target.value as ChangeType | "")} data-testid="payments-variation-type">
        <option value="">Choose…</option>{PICKABLE_CHANGE_TYPES.map((k) => <option key={k} value={k}>{CHANGE_TYPES[k]}</option>)}</Select></Field>
      <Field label="Evidence (optional)"><TextInput value={evidence} maxLength={1500} onChange={(e) => setEvidence(e.target.value)} placeholder="Letter, email or decision" /></Field>
      <Field label="Attachment (optional)"><input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block text-sm" /></Field>
    </div> : null}
    {error ? <p role="alert" className="rounded-md border border-red-200 p-2 text-sm text-red-700">{error}</p> : null}
    <div className="flex gap-2">
      <Button onClick={() => void submit()} disabled={Boolean(block) || Boolean(busy)} title={block ?? undefined} data-testid="payments-variation-submit">{busy === "propose" ? "Sending…" : toCeo ? "Send to the CEO" : "Apply change"}</Button>
      <Button variant="outline" onClick={onCancel} disabled={busy === "propose"}>Cancel</Button>
    </div>
  </div>;
}
