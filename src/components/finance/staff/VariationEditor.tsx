// PAYMENT-CHARTS (owner 2026-12-09, chart 05A): Propose change on an active plan. Balancing top or bottom, moving amounts between
// instalments, adding, splitting or combining instalments with the same total and no due date later than before apply at once (a new
// version; the student is told and acknowledges it). A later date or a longer schedule needs the RTO Manager or CEO, a lower total the
// CEO, a higher total an authorised review (RTO Manager or CEO); until it is approved the current schedule stays in force. Paid or
// credited instalments cannot change (a credit note does that). The database decides; the screen only previews which route applies.
import { useMemo, useState } from "react";
import { Button, Field, Select, TextArea } from "@/pages/admin/components/ui";
import { financeRpc } from "@/lib/financeAdmin";
import { proposeVariation, type LibraryPlanOption, type StaffPlan } from "@/lib/studentPayments";
import RowEditor from "./RowEditor";
import { blankRow, byDate, nextMonth, putDifference, rowCents, rowFrom, rowsSum, toInput, type Row } from "./rows";
import { centsToInput, day, errorText, money, today } from "./format";

interface PreviewRow { seq: number; amountCents: number; dueDate: string; issueDate: string }

export default function VariationEditor({ plan, templates, onCancel, onDone }: {
  plan: StaffPlan; templates: LibraryPlanOption[]; onCancel: () => void; onDone: (message: string) => void;
}) {
  const current = useMemo(() => byDate(plan.instalments.filter((i) => i.kind === "tuition" && !i.excluded && i.status !== "cancelled").map(rowFrom)), [plan]);
  const before = current.reduce((s, r) => s + (rowCents(r) ?? 0), 0);
  const lastBefore = current.map((r) => r.dueDate).sort().pop() ?? "";
  const [rows, setRows] = useState<Row[]>(current);
  const [reason, setReason] = useState(""); const [templateId, setTemplateId] = useState("");
  const [busy, setBusy] = useState(""); const [error, setError] = useState(""); const [info, setInfo] = useState("");
  const after = rowsSum(rows);
  const later = rows.some((r) => r.originalDue && r.dueDate > r.originalDue) || (rows.map((r) => r.dueDate).sort().pop() ?? "") > lastBefore;
  const diff = after === null ? 0 : before - after;
  const route = after === null ? "" : after < before ? "Needs the CEO (the total goes down)." : after > before ? "Needs an authorised review by the RTO Manager or CEO (the total goes up)."
    : later ? "Needs the RTO Manager or CEO (a due date moves later or the schedule gets longer)." : "Applies at once: same total and no later date.";
  const free = after !== null && after === before && !later;
  const selected = rows.filter((r) => r.selected && !r.locked);

  const split = () => {
    const r = selected[0]; const c = rowCents(r) ?? 0;
    if (c < 2) return;
    const half = Math.floor(c / 2);
    setRows((rs) => byDate(rs.flatMap((x) => (x.key === r.key ? [{ ...x, amountText: centsToInput(c - half), selected: false }, { ...blankRow(x.dueDate, half) }] : [x]))));
  };
  const combine = () => {
    const sorted = byDate(selected); const keep = sorted[0];
    const total = sorted.reduce((s, r) => s + (rowCents(r) ?? 0), 0);
    const drop = new Set(sorted.slice(1).map((r) => r.key));
    setRows((rs) => rs.filter((r) => !drop.has(r.key)).map((r) => (r.key === keep.key ? { ...r, amountText: centsToInput(total), selected: false } : r)));
  };
  const balance = (where: "first" | "last") => {
    const out = putDifference(rows, diff, where);
    if (!out) { setError("No unpaid instalment can take that difference."); return; }
    setError(""); setRows(out);
  };
  const add = () => setRows((rs) => [...rs, blankRow(nextMonth(rs.map((r) => r.dueDate).filter(Boolean).sort().pop() ?? plan.courseStartDate ?? today()))]);
  /** Another active library plan of the Qualification: its rows from the course start replace the unpaid ones (paid rows stay). */
  const loadTemplate = async () => {
    setBusy("template"); setError(""); setInfo("");
    try {
      const t = await financeRpc<Record<string, unknown>>("payment_library_admin", "get", { id: templateId });
      const def = { templateId: t.id, lineageId: t.lineageId, name: t.name, courseId: t.courseId, amountCents: t.amountCents, frequency: t.frequency, customDays: t.customDays,
        balancePosition: t.balancePosition, issueDaysBefore: t.issueDaysBefore, feeOverrideCents: t.feeOverrideCents, feeOverrideReason: t.feeOverrideReason };
      const pv = await financeRpc<{ rows: PreviewRow[]; errors: string[] }>("payment_library_admin", "preview", { plan: def, startDate: plan.courseStartDate, endDate: plan.courseEndDate });
      if (pv.errors?.length) throw new Error(pv.errors[0]);
      const locked = rows.filter((r) => r.locked);
      setRows(byDate([...locked, ...pv.rows.map((x) => blankRow(x.dueDate, x.amountCents))]));
      setInfo(`Loaded ${pv.rows.length} instalments of "${String(t.name)}". Paid instalments stay as they are: adjust the rows so the total is what you mean.`);
    } catch (e) { setError(errorText(e, "The library plan could not be loaded.")); } finally { setBusy(""); }
  };
  const submit = async () => {
    setBusy("propose"); setError("");
    try {
      const next = await proposeVariation(plan.id, toInput(rows, false), reason.trim());
      const v = next.variations?.[0];
      onDone(v?.status === "pending" ? "Change sent for approval. The current schedule stays in force until it is decided."
        : `Change applied: version ${v?.appliedVersion ?? next.version}. The student is told and asked to acknowledge it.`);
    } catch (e) { setError(errorText(e, "The change could not be proposed.")); setBusy(""); }
  };
  const problems = [after === null ? "Enter every amount as dollars and cents." : "", rows.some((r) => !r.dueDate) ? "Enter every due date." : "", !reason.trim() ? "Give the reason for the change." : ""].filter(Boolean);

  return <div className="space-y-3 rounded-lg border border-primary-200 bg-primary-50/30 p-3" data-testid="payments-variation-editor">
    <div className="rounded-md border border-background-200 bg-background-50 p-2 text-xs text-foreground-700">
      <p className="font-semibold text-foreground-900">How a change is applied</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        <li>Balance top or bottom, move amounts between instalments, add, split or combine instalments: with the same total and no later due date it applies at once.</li>
        <li>A later due date or an extension needs the RTO Manager or CEO. A reduction of the total needs the CEO. An increase needs an authorised review (RTO Manager or CEO).</li>
        <li>Until it is approved the current schedule stays in force. Paid or credited instalments cannot change (use a credit note).</li>
      </ul>
    </div>
    {templates.length ? <div className="flex flex-wrap items-center gap-2">
      <Select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="min-w-[14rem]" aria-label="Switch to another library plan">
        <option value="">Switch to another active plan…</option>
        {templates.map((t) => <option key={t.id} value={t.id}>{t.name} v{t.version} · {money(t.totalCents)}</option>)}</Select>
      <Button size="sm" variant="outline" disabled={!templateId || Boolean(busy)} onClick={() => void loadTemplate()}>{busy === "template" ? "Loading…" : "Load its rows"}</Button>
    </div> : null}
    {info ? <p className="text-xs text-foreground-700">{info}</p> : null}
    <RowEditor rows={rows} onChange={setRows} showIssue={false} disabled={Boolean(busy)} />
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Button size="sm" variant="outline" icon="ri-add-line" onClick={add}>Add instalment</Button>
      <Button size="sm" variant="outline" disabled={selected.length !== 1} onClick={split}>Split selected</Button>
      <Button size="sm" variant="outline" disabled={selected.length < 2} onClick={combine}>Combine selected</Button>
      {diff !== 0 ? <>
        <Button size="sm" variant="ghost" onClick={() => balance("first")}>Balance top</Button>
        <Button size="sm" variant="ghost" onClick={() => balance("last")}>Balance bottom</Button>
      </> : null}
    </div>
    <div className="rounded-md border border-background-200 bg-background-50 p-2 text-sm" data-testid="payments-variation-route">
      <p>Current total {money(before)} (last due {day(lastBefore)}) · proposed {after === null ? "—" : money(after)}{diff !== 0 && after !== null ? ` · difference ${money(-diff)}` : ""}</p>
      <p className={free ? "font-semibold text-primary-800" : "font-semibold text-amber-900"}>{route}</p>
    </div>
    <Field label="Reason for the change" required hint="Kept in the plan's history and shown to the approver."><TextArea rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="payments-variation-reason" /></Field>
    {problems.length ? <ul className="list-disc pl-5 text-xs text-foreground-600">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
    {error ? <p role="alert" className="rounded-md border border-red-200 p-2 text-sm text-red-700">{error}</p> : null}
    <div className="flex gap-2">
      <Button onClick={() => void submit()} disabled={problems.length > 0 || Boolean(busy)} data-testid="payments-variation-submit">{busy === "propose" ? "Sending…" : free ? "Apply change" : "Ask for approval"}</Button>
      <Button variant="outline" onClick={onCancel} disabled={busy === "propose"}>Cancel</Button>
    </div>
  </div>;
}
