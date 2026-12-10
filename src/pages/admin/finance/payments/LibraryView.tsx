// PAYMENT-CHARTS chart 02 (owner 2026-12-09): the payment plan library, per Qualification (course). A plan is the course's tuition (or an
// override with a reason) split into instalments at a frequency, the first due on the course start, each issued N days before it is due.
// Draft -> RTO Manager -> CEO -> active; returned plans are edited and resubmitted; an active plan changes through a new version; the CEO
// deactivates. Student plans are copies and never change with the library.
// PAYMENT-PLAN-ROWS (owner 2026-12-09): calculated by the amount per instalment or the number of instalments (the balance row last), or
// Custom once its rows are edited directly (drag, amounts, dates, rows added / removed); the "Balance instalment first / last" choice is gone.
// rule-policy: technical payment-charts-ui 2026-12-09 owner (PAYMENT-CHARTS): the library screen; every rule is checked by payment_library_admin.
import { useCallback, useEffect, useMemo, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import Drawer from "@/components/ui/Drawer";
import { Button, Field, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import { centsToDollars, financeRpc } from "@/lib/financeAdmin";
import type { CalcBasis } from "@/components/finance/PlanCalcBar";
import { addDays, assessRows, daysBetween, emptyRow, freqDate, rowCents, type PlanRow } from "@/components/finance/planRows";
import { FREQUENCY, PLAN_STATUS, centsInput, day, errorText, statusOf, toCents, useLoad, useOpenItem, when, whyNot,
  type CalcMode, type LibraryCourse, type LibraryDef, type LibraryList, type LibraryPlan, type Preview, type PreviewRow, type RoleState } from "./model";
import { ApprovalTrail, CommentAction, ConfirmAction, Details, Empty, ErrorBox, MoneyInput, Pill, RunButton, Section, Table, WarnBox, rowClass } from "./shared";
import { ChangesLog, LibraryRowsSection } from "./LibraryRows";

const STATUS_FILTERS = [["", "All"], ["active", "Active"], ["pending", "Waiting for approval"], ["draft", "Drafts"], ["returned", "Returned"], ["rejected", "Rejected"], ["inactive", "Inactive"]] as const;
const lib = <T,>(action: string, data: Record<string, unknown> = {}) => financeRpc<T>("payment_library_admin", action, data);
const courseLabel = (c: { code: string | null; name?: string | null; title?: string | null } | null | undefined) => (c ? [c.code, c.name ?? c.title].filter(Boolean).join(" ") : "—");
const scheduleText = (p: { amountCents: number | null; frequency: string | null; customDays: number | null; instalments: number; calcMode?: CalcMode }) => {
  if (!p.frequency) return "Older plan (steps)";
  const freq = p.frequency === "custom" ? `every ${p.customDays} days` : (FREQUENCY[p.frequency] ?? p.frequency).toLowerCase();
  return p.calcMode === "custom" ? `${p.instalments} instalments (custom) ${freq}` : p.calcMode === "count" ? `${p.instalments} instalments of about ${centsToDollars(p.amountCents)} ${freq}`
    : `${p.instalments} × ${centsToDollars(p.amountCents)} ${freq}`;
};

/** Finance › Payments › Library, or (with fixedCourseId) one course's plans inside course setup. */
export default function LibraryView({ roles, fixedCourseId, compact = false }: { roles: RoleState; fixedCourseId?: string; compact?: boolean }) {
  const embedded = Boolean(fixedCourseId);
  const [open, setOpen] = useOpenItem("plan", embedded);
  const [status, setStatus] = useState(""); const [course, setCourse] = useState("");
  const courseId = fixedCourseId ?? course;
  const list = useLoad(() => lib<LibraryList>("list", { status, courseId }), [status, courseId]);
  const courses = list.data?.courses ?? [];
  const plans = list.data?.plans ?? [];
  const newWhy = whyNot(roles, roles.admin, "Admin");
  return <div className="space-y-4" data-testid="finance-library">
    {!compact ? <p className="text-sm text-foreground-600">Each Qualification's payment plans. A plan spreads the course tuition into instalments (by an amount per instalment or a number of instalments, the balance last, or rows edited by hand), the first due on the course start date. Admins draft and submit; the RTO Manager and then the CEO approve; only active plans are offered to students. Student plans are copies: changing the library never changes a student's plan.</p> : null}
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-background-300 bg-background-50 p-3">
      <Field label="Status"><Select value={status} onChange={(e) => setStatus(e.target.value)} data-testid="library-status">
        {STATUS_FILTERS.map(([v, l]) => <option key={v} value={v}>{l}{list.data?.counts ? ` (${list.data.counts[v || "all"] ?? 0})` : ""}</option>)}</Select></Field>
      {!embedded ? <Field label="Qualification"><Select value={course} onChange={(e) => setCourse(e.target.value)} data-testid="library-course">
        <option value="">All courses</option>{courses.map((c) => <option key={c.id} value={c.id}>{courseLabel(c)}</option>)}</Select></Field> : null}
      <span className="flex-1" />
      <Button variant="outline" disabled={list.busy} onClick={() => void list.reload()}>Refresh</Button>
      <Button icon="ri-add-line" disabled={Boolean(newWhy)} title={newWhy ?? undefined} onClick={() => setOpen("new")} data-testid="library-new">New plan</Button>
    </div>
    <ErrorBox text={list.error} />
    {!list.data ? (list.error ? null : <LoadingState variant="table" columns={6} label="Loading the plan library" />)
      : !plans.length ? <Empty text={embedded ? "This course has no library plans yet. Add one with New plan." : "No library plans match these filters."} />
      : <Table testId="library-table" head={["Plan", "Qualification", "Tuition", "Schedule", "Status", "Student plans", "Updated"]}>
        {plans.map((p) => { const s = statusOf(PLAN_STATUS, p.status); return <tr key={p.id} className={rowClass} onClick={() => setOpen(p.id)} data-testid="library-row">
          <td className="px-3 py-2"><p className="font-medium text-foreground-900">{p.name}</p><p className="text-xs text-foreground-500">Version {p.version}{p.newerDraft ? " · a new version is in progress" : ""}</p></td>
          <td className="px-3">{p.courseCode ?? "—"}</td>
          <td className="px-3 whitespace-nowrap">{centsToDollars(p.totalCents)}{p.feeOverrideCents ? <span className="block text-xs text-amber-800">override</span> : null}</td>
          <td className="px-3">{scheduleText(p)}</td>
          <td className="px-3"><Pill label={s.label} tone={s.tone} /></td>
          <td className="px-3">{p.studentPlans}</td>
          <td className="px-3 whitespace-nowrap">{day(p.updatedAt ?? p.createdAt)}<span className="block text-xs text-foreground-500">{p.updatedBy ?? p.createdBy ?? ""}</span></td>
        </tr>; })}
      </Table>}
    {open ? <PlanDrawer key={open} id={open} roles={roles} courses={courses} fixedCourseId={fixedCourseId} layer={embedded ? "z-[90]" : undefined}
      onOpen={setOpen} onClose={() => setOpen(null)} onChanged={() => void list.reload()} /> : null}
  </div>;
}

interface Form { name: string; courseId: string; frequency: string; customDays: string; issueDays: string; override: boolean; overrideAmount: string; overrideReason: string;
  description: string; calcMode: CalcMode; basis: CalcBasis; amount: string; count: string }
const emptyForm = (courseId = ""): Form => ({ name: "", courseId, frequency: "monthly", customDays: "", issueDays: "", override: false, overrideAmount: "", overrideReason: "",
  description: "", calcMode: "amount", basis: "amount", amount: "", count: "" });
const formOf = (p: LibraryPlan): Form => ({ name: p.name, courseId: p.courseId ?? "", frequency: p.frequency ?? "monthly",
  customDays: p.customDays != null ? String(p.customDays) : "", issueDays: p.issueDaysBefore != null ? String(p.issueDaysBefore) : "",
  override: p.feeOverrideCents != null, overrideAmount: centsInput(p.feeOverrideCents), overrideReason: p.feeOverrideReason ?? "", description: p.description ?? "",
  calcMode: p.calcMode ?? "amount", basis: p.calcMode === "count" ? "count" : "amount", amount: centsInput(p.amountCents),
  count: p.instalmentCount != null ? String(p.instalmentCount) : p.instalments ? String(p.instalments) : "" });
/** A Custom plan's saved rows as editable rows (their dates come from the sample course start). */
const rowsOf = (p: LibraryPlan): PlanRow[] => (p.customRows ?? []).map((r) => ({ ...emptyRow("", r.amountCents), k: r.dueDays != null ? null : r.k ?? null, dueDays: r.dueDays ?? null }));
/** A preview row as an editable row (it keeps its frequency date k when it has one). */
const fromPreview = (r: PreviewRow): PlanRow => ({ ...emptyRow(r.dueDate, r.amountCents), key: `p-${r.seq}`, issueDate: r.issueDate, balance: r.balance,
  k: r.k ?? null, dueDays: r.k == null ? r.dueDays ?? null : null });
const defOf = (f: Form, rows: PlanRow[], legacyFirst: boolean): LibraryDef => ({ name: f.name.trim(), courseId: f.courseId, frequency: f.frequency,
  customDays: f.frequency === "custom" && f.customDays ? Number(f.customDays) : null, issueDaysBefore: f.issueDays.trim() === "" ? null : Number(f.issueDays),
  feeOverrideCents: f.override ? toCents(f.overrideAmount) : null, feeOverrideReason: f.override ? f.overrideReason.trim() : "", description: f.description.trim(),
  calcMode: f.calcMode,
  ...(f.calcMode === "amount" ? { amountCents: toCents(f.amount) } : f.calcMode === "count" ? { instalmentCount: f.count.trim() ? Number(f.count) : null }
    : { rows: rows.map((r) => (r.k == null && r.dueDays != null ? { amountCents: rowCents(r) ?? 0, dueDays: r.dueDays } : { amountCents: rowCents(r) ?? 0, k: r.k ?? null })) }),
  ...(legacyFirst ? { balancePosition: "first" as const } : {}) });

function PlanDrawer({ id, layer, onClose, ...rest }: { id: string; roles: RoleState; courses: LibraryCourse[]; fixedCourseId?: string;
  layer?: string; onOpen: (id: string | null) => void; onClose: () => void; onChanged: () => void }) {
  return <Drawer title={id === "new" ? "New library plan" : "Library plan"} onClose={onClose} layer={layer} testId="library-plan-drawer">
    <PlanPanel id={id} onClose={onClose} {...rest} />
  </Drawer>;
}

/** One library plan: the editor (draft / returned, Admins) or its read-only view, with the live preview, approvals and versions. */
export function PlanPanel({ id, roles, courses, fixedCourseId, onOpen, onClose, onChanged }: { id: string; roles: RoleState; courses: LibraryCourse[]; fixedCourseId?: string;
  onOpen: (id: string | null) => void; onClose: () => void; onChanged: () => void }) {
  const isNew = id === "new";
  const [plan, setPlan] = useState<LibraryPlan | null>(null); const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState<Form>(() => emptyForm(fixedCourseId));
  const [customRows, setCustomRows] = useState<PlanRow[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null); const [previewStart, setPreviewStart] = useState(""); const [previewError, setPreviewError] = useState("");
  const [saving, setSaving] = useState(false); const [error, setError] = useState(""); const [note, setNote] = useState("");
  const show = (p: LibraryPlan) => { setPlan(p); setForm(formOf(p)); setCustomRows(rowsOf(p)); };
  const load = useCallback(async () => {
    if (isNew) return;
    try { const p = await lib<LibraryPlan>("get", { id }); setPlan(p); setForm(formOf(p)); setCustomRows(rowsOf(p)); } catch (e) { setLoadError(errorText(e, "The plan could not be loaded.")); }
  }, [id, isNew]);
  useEffect(() => { void load(); }, [load]);
  const editable = Boolean((isNew || (plan && ["draft", "returned"].includes(plan.status))) && roles.admin);
  // an older plan with its balance first keeps showing it that way until it is edited (a save puts the balance last)
  const legacyFirst = !editable && plan?.balancePosition === "first" && (plan.calcMode ?? "amount") === "amount";
  const def = useMemo(() => defOf(form, customRows, legacyFirst), [form, customRows, legacyFirst]);
  // the live preview: the database lays the schedule out and checks it (errors block saving / submitting, warnings go to the approvers)
  useEffect(() => {
    if (!isNew && !plan) return;
    const t = setTimeout(() => {
      void lib<Preview>("preview", { plan: { ...def, templateId: plan?.id ?? null, lineageId: plan?.lineageId ?? null }, startDate: previewStart || null })
        .then((p) => { setPreview(p); setPreviewError(""); }).catch((e) => setPreviewError(errorText(e, "The preview could not be made.")));
    }, 350);
    return () => clearTimeout(t);
  }, [def, previewStart, isNew, plan]);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const after = async (p: LibraryPlan, message: string) => { setNote(message); onChanged(); if (p.id !== id) onOpen(p.id); else show(p); };

  // the rows: calculated by the database's preview, or (Custom) this form's own rows dated from the sample course start as you type
  const start = previewStart || preview?.startDate || "";
  const customDays = form.frequency === "custom" && form.customDays ? Number(form.customDays) : null;
  const issueDays = form.issueDays.trim() !== "" && Number.isFinite(Number(form.issueDays)) ? Number(form.issueDays)
    : preview?.rows[0] ? daysBetween(preview.rows[0].issueDate, preview.rows[0].dueDate) : 15;
  const rows = useMemo(() => (form.calcMode !== "custom" ? (preview?.rows ?? []).map(fromPreview) : customRows.map((r) => {
    const due = !start ? r.dueDate : r.k != null ? freqDate(start, form.frequency, customDays, r.k) : r.dueDays != null ? addDays(start, r.dueDays) : r.dueDate;
    return { ...r, dueDate: due, issueDate: due ? addDays(due, -issueDays) : "" };
  })), [form.calcMode, form.frequency, preview, customRows, start, customDays, issueDays]);
  const editRows = (next: PlanRow[]) => { setCustomRows(next); set("calcMode", "custom"); };
  const calculate = (b: CalcBasis) => setForm((f) => ({ ...f, basis: b, calcMode: b,
    amount: b === "amount" && !f.amount.trim() && preview?.regularCents ? centsInput(preview.regularCents) : f.amount,
    count: b === "count" && !f.count.trim() && rows.length ? String(rows.length) : f.count }));
  const dateChange = (r: PlanRow, date: string): PlanRow => (date && start ? { ...r, dueDate: date, k: null, dueDays: daysBetween(start, date) } : { ...r, dueDate: date, k: null, dueDays: null });
  const newRow = (last: PlanRow | undefined): PlanRow => ({ ...emptyRow(""), k: !last ? 0 : last.k != null ? last.k + 1 : null,
    dueDays: last && last.k == null ? (last.dueDays ?? 0) + 30 : null });
  const checked = assessRows(rows, preview?.totalCents ?? null, { courseStart: start || null, startCheck: "all", differenceBlocks: true });
  const rowsWhy = rows.length ? checked.block : null;
  const save = async (submit: boolean) => {
    setSaving(true); setError(""); setNote("");
    try {
      let p = await lib<LibraryPlan>("save", { id: isNew ? null : id, plan: def });
      if (submit) p = await lib<LibraryPlan>("submit", { id: p.id });
      await after(p, submit ? "Submitted: the RTO Manager is asked to approve it." : "Saved as a draft.");
    } catch (e) { setError(errorText(e, "The plan could not be saved.")); } finally { setSaving(false); }
  };
  const course = courses.find((c) => c.id === form.courseId);
  const adminWhy = whyNot(roles, roles.admin, "Admin");
  const ceoWhy = whyNot(roles, roles.ceo, "CEO");
  const status = plan ? statusOf(PLAN_STATUS, plan.status) : null;
  return <div className="space-y-4 py-4" data-testid="library-plan">
      {plan && status ? <div className="flex flex-wrap items-center gap-2"><h2 className="text-base font-semibold text-foreground-950">{plan.name} · version {plan.version}</h2><Pill label={status.label} tone={status.tone} />
        <span className="text-sm text-foreground-600">{courseLabel({ code: plan.courseCode, title: plan.courseTitle })}</span></div> : null}
      <ErrorBox text={loadError} />
      {!isNew && !plan && !loadError ? <LoadingState label="Loading the plan" /> : null}
      {isNew || plan ? <>
        {plan?.status === "returned" ? <WarnBox>Returned for changes: read the approvers' comments below, change the plan and submit it again.</WarnBox> : null}
        {plan?.legacy ? <WarnBox>An older plan made with steps (before the library). It cannot be edited here: make a new plan for this course.</WarnBox> : null}
        <Section title="Plan">
          <fieldset disabled={!editable || saving} className="grid gap-3 sm:grid-cols-2">
            <Field label="Plan name" required><TextInput value={form.name} maxLength={120} onChange={(e) => set("name", e.target.value)} data-testid="library-name" /></Field>
            <Field label="Qualification" required>{fixedCourseId || !editable ? <TextInput value={course ? courseLabel(course) : plan ? courseLabel({ code: plan.courseCode, title: plan.courseTitle }) : fixedCourseId ?? ""} disabled />
              : <Select value={form.courseId} onChange={(e) => set("courseId", e.target.value)} data-testid="library-plan-course"><option value="">Choose the course</option>
                {courses.map((c) => <option key={c.id} value={c.id}>{courseLabel(c)}</option>)}</Select>}</Field>
            <Field label="Course tuition" hint="From the course's tuition fee lines (LMS › Courses › Fees)."><TextInput value={preview?.courseFeeCents != null ? centsToDollars(preview.courseFeeCents) : course ? centsToDollars(course.tuitionCents) : "—"} disabled /></Field>
            <Field label="Frequency" required><Select value={form.frequency} onChange={(e) => set("frequency", e.target.value)} data-testid="library-frequency">
              {Object.entries(FREQUENCY).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
            {form.frequency === "custom" ? <Field label="Days between instalments" required><TextInput type="number" min={1} max={366} value={form.customDays} onChange={(e) => set("customDays", e.target.value)} /></Field> : null}
            <Field label="Issue days before the due date" hint="Empty: the Business Rules value (finance.plan_issue_days_before, 15)."><TextInput type="number" min={0} max={120} value={form.issueDays} placeholder="15" onChange={(e) => set("issueDays", e.target.value)} /></Field>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={form.override} onChange={(e) => set("override", e.target.checked)} /> Use a different total than the course tuition (the approvers see it and the reason)</label>
            {form.override ? <>
              <Field label="Total for this plan" required><MoneyInput value={form.overrideAmount} onChange={(v) => set("overrideAmount", v)} /></Field>
              <Field label="Reason for the different total" required><TextInput value={form.overrideReason} maxLength={1000} onChange={(e) => set("overrideReason", e.target.value)} /></Field>
            </> : null}
            <div className="sm:col-span-2"><Field label="Description (optional)"><TextArea rows={2} value={form.description} maxLength={2000} onChange={(e) => set("description", e.target.value)} /></Field></div>
          </fieldset>
          {!editable && plan && ["draft", "returned"].includes(plan.status) ? <p className="text-xs text-foreground-500">{adminWhy ?? "Read-only."}</p> : null}
          {!editable && plan && !["draft", "returned"].includes(plan.status) ? <p className="text-xs text-foreground-500">This plan is {status?.label.toLowerCase()}: it is not edited. {plan.status === "active" ? "Make a new version to change it; this one stays in use until the new version is approved." : ""}</p> : null}
        </Section>
        <LibraryRowsSection preview={preview} error={previewError} start={previewStart} onStart={setPreviewStart} rows={rows} onRows={editRows}
          readOnly={!editable || saving} custom={form.calcMode === "custom"} basis={form.basis} amount={form.amount} onAmount={(v) => set("amount", v)}
          count={form.count} onCount={(v) => set("count", v)} onCalculate={calculate} dateChange={dateChange} newRow={newRow} />
        <ErrorBox text={error} />
        {note ? <p role="status" className="rounded border border-emerald-300 bg-emerald-50 p-2 text-sm text-emerald-900">{note}</p> : null}
        <div className="flex flex-wrap items-start gap-2" data-testid="library-actions">
          {isNew || ["draft", "returned"].includes(plan?.status ?? "") ? <>
            <Button variant="outline" disabled={saving || !editable || Boolean(rowsWhy)} title={adminWhy ?? rowsWhy ?? undefined} onClick={() => void save(false)} data-testid="library-save">{saving ? "Saving…" : isNew ? "Create draft" : "Save draft"}</Button>
            <Button disabled={saving || !editable || Boolean(rowsWhy) || Boolean(preview?.errors.length)} title={adminWhy ?? rowsWhy ?? (preview?.errors.length ? "Fix the errors in the instalments first." : undefined)} onClick={() => void save(true)} data-testid="library-submit">Submit for approval</Button>
          </> : null}
          {plan ? <>
            {plan.status === "active" && !plan.newerDraft ? <RunButton label="New version" icon="ri-git-branch-line" disabledWhy={adminWhy} testId="library-new-version"
              onRun={async () => after(await lib<LibraryPlan>("new_version", { id: plan.id }), "A new draft version was made. The active version stays in use until it is approved.")} /> : null}
            {plan.newerDraft ? <Button size="sm" variant="outline" onClick={() => onOpen(plan.newerDraft)}>Open the version in progress</Button> : null}
            <CommentAction label="Duplicate" icon="ri-file-copy-line" required={false} prompt="Name of the copy (optional)" placeholder={`${plan.name} (copy)`} disabledWhy={adminWhy} testId="library-duplicate"
              onRun={async (name) => after(await lib<LibraryPlan>("duplicate", { id: plan.id, name }), "Copied as a new draft plan.")} />
            {["draft", "returned"].includes(plan.status) && !plan.approvedAt && !plan.versionStudentPlans ? <ConfirmAction label="Delete draft" icon="ri-delete-bin-line" question="Delete this unused draft? It cannot be undone."
              disabledWhy={adminWhy} testId="library-delete" onRun={async () => { await lib("delete", { id: plan.id }); onChanged(); onClose(); }} /> : null}
            {plan.status === "active" ? <CommentAction label="Deactivate" icon="ri-forbid-line" prompt="Reason (required)" disabledWhy={ceoWhy} testId="library-deactivate"
              onRun={async (reason) => after(await lib<LibraryPlan>("deactivate", { id: plan.id, reason }), "Deactivated: it is no longer offered to students.")} /> : null}
            {plan.status === "inactive" && plan.approvedAt ? <RunButton label="Reactivate" icon="ri-restart-line" disabledWhy={ceoWhy}
              onRun={async () => after(await lib<LibraryPlan>("reactivate", { id: plan.id }), "Active again.")} /> : null}
          </> : null}
        </div>
        {plan ? <>
          <Section title="Approvals"><ApprovalTrail steps={plan.approvals} /></Section>
          <ChangesLog log={plan.log} />
          <Section title="Record">
            <Details items={[["Created", `${when(plan.createdAt)}${plan.createdBy ? ` by ${plan.createdBy}` : ""}`], ["Last changed", plan.updatedAt ? `${when(plan.updatedAt)}${plan.updatedBy ? ` by ${plan.updatedBy}` : ""}` : "—"],
              ["Submitted", plan.submittedAt ? `${when(plan.submittedAt)}${plan.submittedBy ? ` by ${plan.submittedBy}` : ""}` : "—"], ["Approved", when(plan.approvedAt)],
              ["Deactivated", plan.deactivatedAt ? `${when(plan.deactivatedAt)} by ${plan.deactivatedBy ?? "—"}${plan.deactivationReason ? `: ${plan.deactivationReason}` : ""}` : "—"],
              ["Student plans made from it", `${plan.versionStudentPlans} from this version · ${plan.studentPlans} from all versions (each student keeps their own copy)`]]} />
          </Section>
          {plan.versions && plan.versions.length > 1 ? <Section title="Versions"><ul className="space-y-1 text-sm">{plan.versions.map((v) => { const s = statusOf(PLAN_STATUS, v.status); return <li key={v.id} className="flex items-center gap-2">
            <button type="button" className={`text-primary-700 hover:underline ${v.id === plan.id ? "font-semibold" : ""}`} onClick={() => onOpen(v.id)} disabled={v.id === plan.id}>Version {v.version}</button>
            <Pill label={s.label} tone={s.tone} /><span className="text-xs text-foreground-500">{v.approvedAt ? `approved ${day(v.approvedAt)}` : ""}</span></li>; })}</ul></Section> : null}
        </> : null}
      </> : null}
    </div>;
}
