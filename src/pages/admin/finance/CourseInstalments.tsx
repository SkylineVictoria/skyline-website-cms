// COURSE-INSTALMENTS (owner, 2026-12-07: "let's create an instalment module course-wise where SLIT defines how it collects money"):
// Finance › Payment plans › Course instalments. Pick a course: its fees, SLIT's instalment plans for it and its current students.
// A plan is a list of steps SLIT writes itself (label; a fixed amount, a percentage of the total or "the rest"; due N days / weeks /
// months before or after the course start). "Set up plan" lays the steps out from the student's start date; instalments SLIT already
// collected (before Skyline, in aXcelerate) are ticked off and left out. Invoices, reminders, warnings and late fees then run as for every
// payment plan (payment_plans_daily). The database (course_instalments_admin, payment_plan_steps_problem) checks every step.
// rule-policy: technical course-instalments 2026-12-07 owner (COURSE-INSTALMENTS): SLIT writes each course's instalment steps; no configurable value.
import { useCallback, useEffect, useMemo, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { Badge, Button, Field, Modal, Select, TextArea, TextInput } from "@/pages/admin/components/ui";
import { useToast } from "@/pages/admin/components/toastContext";
import { supabase } from "@/pages/admin/lib/supabase";
import { formatMoney } from "@/lib/signingApi";
import { DEFAULT_INPUT, SCENARIOS, dueBeforeStart, type CourseFees, type ScenarioInput } from "@/lib/courseInstalmentScenarios";
import { PLAN_STATUS, planAdmin, sendForSigning, studentSignTemplates, type Plan, type PlanStatus, type PlanStep, type SchedulePreview } from "@/lib/paymentPlans";

interface CoursePlan { id: string; name: string; schedule: string; instalments: number; intervalCount: number | null; steps: PlanStep[] | null;
  agreementTemplateId: string | null; notes: string | null; active: boolean; forAllCourses: boolean; students: number }
interface CourseStudent { enrolmentId: string; studentId: string; studentName: string; studentNumber: string | null; status: string; type: string | null;
  commencementDate: string | null; invoicedCents: number; paidCents: number;
  plan: { id: string; name: string; status: PlanStatus; totalCents: number; next: { dueDate: string; amountCents: number } | null } | null }
interface Overview { fees: { totalCents: number; tuitionCents: number; enrolmentCents: number; materialCents: number; depositCents: number; offerCents?: number } | null; plans: CoursePlan[]; students: CourseStudent[] }

const money = (cents: number) => formatMoney(cents, "AUD");
const day = (value: string | null | undefined) => (value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "—");
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" });
const toCents = (dollars: string) => Math.round(Number(dollars.replace(/[$,\s]/g, "")) * 100);
const errorText = (e: unknown, fallback: string) => (e instanceof Error ? (e.message === "Admins only" ? "Only administrators can manage course instalments." : e.message) : fallback);
// FEES-DEPOSIT-PLAN (owner 2026-12-08: "non-tuition fees we collect at the time of the offer letter which we send and the student pays it;
// the full tuition fee we collect with the plan"): the course's fees come from its fee lines (Course › Fees, course_fee_items, the course
// price without an intake). The non-tuition fees (application, enrolment, registration, material) are paid with the offer letter and are
// not in a plan; a plan collects the full tuition fee (its total = the tuition fee).
// rule-policy: technical fees-deposit-plan 2026-12-08 owner (FEES-DEPOSIT-PLAN): non-tuition fees are the deposit, tuition is spread by the plan; no configurable value.
const NON_TUITION = ["application", "enrolment", "registration", "material"];
async function courseFeesFromItems(courseId: string): Promise<(CourseFees & { offerCents: number }) | null> {
  const { data } = await supabase.from("course_fee_items").select("item_type,amount_cents").eq("course_id", courseId).is("intake_id", null);
  const rows = (data ?? []) as { item_type: string; amount_cents: number | null }[];
  if (!rows.length) return null;
  // rule-policy: technical fees-deposit-plan 2026-12-08 owner (FEES-DEPOSIT-PLAN): fee lines summed by type; no configurable value.
  const sumOf = (types: string[]) => rows.filter((r) => types.includes(r.item_type)).reduce((t, r) => t + (Number(r.amount_cents) || 0), 0);
  const tuitionCents = sumOf(["tuition"]), depositCents = sumOf(NON_TUITION);
  if (!tuitionCents && !depositCents) return null;
  // rule-policy: technical fees-deposit-plan 2026-12-08 owner (FEES-DEPOSIT-PLAN): fee lines summed by type; no configurable value.
  return { totalCents: tuitionCents, tuitionCents, enrolmentCents: 0, materialCents: 0, depositCents: 0, offerCents: depositCents };
}
async function courseAdmin<T>(action: string, data: Record<string, unknown>): Promise<T> {
  const r = await supabase.rpc("course_instalments_admin", { p_action: action, p_data: data });
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}
const UNIT_LABEL: Record<PlanStep["unit"], string> = { days: "day(s)", weeks: "week(s)", months: "month(s)" };
/** "2 weeks before the start", "on the first day", "3 months after the start" */
const whenText = (s: PlanStep) => {
  const n = Number(s.offset || 0);
  return n === 0 ? "on the first day" : `${Math.abs(n)} ${UNIT_LABEL[s.unit]} ${n < 0 ? "before" : "after"} the start`;
};
const amountText = (s: PlanStep) => (s.kind === "rest" ? "the rest" : s.kind === "percent" ? `${s.value}%` : money(toCents(s.value ?? "0")));

/** The steps laid out for a total and a start date, as payment_plan_schedule does (shown only; the database lays out the real plan). */
function layOut(steps: PlanStep[], totalCents: number, start: string) {
  const amounts = steps.map((s) => (s.kind === "amount" ? toCents(s.value ?? "0") : s.kind === "percent" ? Math.round((totalCents * Number(s.value ?? 0)) / 100) : 0));
  const fixed = amounts.reduce((t, a, i) => (steps[i].kind === "rest" ? t : t + a), 0);
  return steps.map((s, i) => {
    const d = new Date(`${start}T00:00:00Z`); const n = Number(s.offset || 0);
    if (s.unit === "months") d.setUTCMonth(d.getUTCMonth() + n); else d.setUTCDate(d.getUTCDate() + n * (s.unit === "weeks" ? 7 : 1));
    return { label: s.label, amountCents: s.kind === "rest" ? totalCents - fixed : amounts[i], dueDate: d.toISOString().slice(0, 10) };
  });
}

// COURSE-PAYMENT-OPTIONS (owner 2026-12-08: "attach fees with course after fees so admin can create payment option for student"): with
// fixedCourseId the panel is the course's own (Course setup after Fees, and the course page under its fees): no course picker.
// rule-policy: technical course-payment-options 2026-12-08 owner (COURSE-PAYMENT-OPTIONS): the panel fixed to one course; no configurable value.
export default function CourseInstalments({ onOpen, fixedCourseId, compact = false }: { onOpen?: (planId: string) => void; fixedCourseId?: string; /** EXTRAS-TIDY: setup view (no students list while there are none). */ compact?: boolean }) {
  const [courses, setCourses] = useState<{ id: string; code: string | null; name: string | null }[]>([]);
  const [pickedCourseId, setCourseId] = useState("");
  const courseId = fixedCourseId ?? pickedCourseId;
  const [data, setData] = useState<Overview | null>(null); const [error, setError] = useState("");
  const [edit, setEdit] = useState<CoursePlan | "new" | null>(null); const [assignFor, setAssignFor] = useState<CourseStudent | null>(null);
  const { push } = useToast();
  useEffect(() => {
    void supabase.from("cms_courses").select("id, code, name").order("code").then(({ data: d }) => setCourses((d ?? []) as { id: string; code: string | null; name: string | null }[]));
  }, []);
  const load = useCallback(() => {
    if (!courseId) { setData(null); return; }
    setData(null); setError("");
    Promise.all([courseAdmin<Overview>("overview", { courseId }), courseFeesFromItems(courseId).catch(() => null)])
      .then(([o, f]) => setData({ ...o, fees: f ?? o.fees })).catch((e) => setError(errorText(e, "The course could not be loaded.")));
  }, [courseId]);
  useEffect(() => { load(); }, [load]);
  const course = courses.find((c) => c.id === courseId);
  const own = (data?.plans ?? []).filter((p) => p.schedule === "custom" && !p.forAllCourses);
  return <div className="space-y-4">
    {/* // rule-policy: technical course-payment-options 2026-12-08 owner (COURSE-PAYMENT-OPTIONS): no course picker when the panel is the course's own; no configurable value. */}
    {fixedCourseId ? null : <Field label="Course"><Select value={courseId} onChange={(e) => setCourseId(e.target.value)} data-testid="course-instalments-course">
      <option value="">Choose a course…</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</Select></Field>}
    {error ? <p role="alert" className="rounded border border-red-300 p-3 text-sm text-red-700">{error}</p> : null}
    {courseId && !data && !error ? <LoadingState label="Loading the course…" /> : null}
    {data ? <>
      <section className="rounded-lg border border-background-200 bg-background-50 p-4">
        <h3 className="text-sm font-semibold text-foreground-900">Course fees</h3>
        {/* // rule-policy: technical fees-deposit-plan 2026-12-08 owner (FEES-DEPOSIT-PLAN): non-tuition fees are the deposit, tuition is spread by the plan; no configurable value. */}
        {data.fees ? <div className="mt-2 grid gap-2 sm:grid-cols-3" data-testid="course-instalments-fees">
          {/* // rule-policy: technical fees-deposit-plan 2026-12-08 owner (FEES-DEPOSIT-PLAN): non-tuition fees are the deposit, tuition is spread by the plan; no configurable value. */}
          <div className="rounded-md border border-background-200 bg-white p-2.5"><p className="text-xs text-foreground-500">Non-tuition fees · with the offer letter</p><p className="text-base font-semibold">{money(data.fees.offerCents ?? data.fees.depositCents)}</p><p className="text-[11px] text-foreground-500">Paid when the student accepts the offer; not in the plan</p></div>
          {/* // rule-policy: technical fees-deposit-plan 2026-12-08 owner (FEES-DEPOSIT-PLAN): non-tuition fees are the deposit, tuition is spread by the plan; no configurable value. */}
          <div className="rounded-md border border-background-200 bg-white p-2.5"><p className="text-xs text-foreground-500">Tuition fee · collected by the plan</p><p className="text-base font-semibold">{money(data.fees.tuitionCents)}</p><p className="text-[11px] text-foreground-500">The plan&rsquo;s total: the full tuition fee</p></div>
          <div className="rounded-md border border-background-200 bg-white p-2.5"><p className="text-xs text-foreground-500">Course total</p><p className="text-base font-semibold">{money(data.fees.tuitionCents + (data.fees.offerCents ?? 0))}</p></div>
        </div>
          : <p className="mt-1 text-sm text-amber-800">No fees saved for this course yet: type the tuition and non-tuition fees on the Fees tab first.</p>}
      </section>
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-foreground-900">{compact ? "Payment plans for the tuition fee" : `How SLIT collects the money for ${course?.code ?? "this course"}`}</h3>
          <Button icon="ri-add-line" onClick={() => setEdit("new")} data-testid="course-instalments-new">New instalment plan</Button></div>
        {/* // rule-policy: technical fees-deposit-plan 2026-12-08 owner (FEES-DEPOSIT-PLAN): a plan collects the tuition fee; example wording only, no configurable value. */}
        {!own.length ? <p className="rounded border border-dashed border-background-300 p-4 text-sm text-foreground-600">No instalment plan for this course yet. Add one for the tuition fee: e.g. 50% on the first day and the rest after 3 months, or equal monthly instalments.</p> : null}
        {own.map((p) => <div key={p.id} className="rounded-lg border border-background-200 bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold">{p.name}{!p.active ? <span className="ml-2"><Badge>Archived</Badge></span> : null} <span className="text-xs font-normal text-foreground-500">· {p.students} student{p.students === 1 ? "" : "s"}</span></p>
            <Button size="sm" variant="ghost" onClick={() => setEdit(p)}>Edit</Button></div>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-sm text-foreground-700">{(p.steps ?? []).map((s, i) => <li key={i}><b>{s.label}</b>: {amountText(s)}, {whenText(s)}</li>)}</ol>
        </div>)}
      </section>
      {compact && !data.students.length ? null : <section className="space-y-2">
        <h3 className="text-sm font-semibold text-foreground-900">Current students</h3>
        <div className="overflow-x-auto rounded-lg border border-background-200 bg-background-50"><table className="w-full text-sm">
          <thead className="bg-background-100 text-left text-xs text-foreground-600"><tr><th className="px-3 py-2">Student</th><th className="px-3 py-2">Start</th>
            <th className="px-3 py-2">Invoiced / paid so far</th><th className="px-3 py-2">Plan</th><th className="px-3 py-2">Next due</th><th className="px-3 py-2" /></tr></thead>
          <tbody>
            {!data.students.length ? <tr><td colSpan={6} className="px-3 py-6 text-center text-foreground-500">No current students in this course.</td></tr> : null}
            {data.students.map((s) => <tr key={s.enrolmentId} className="border-t border-background-200">
              <td className="px-3 py-2"><span className="font-semibold">{s.studentName}</span> <span className="text-xs text-foreground-500">{[s.studentNumber, s.type, s.status].filter(Boolean).join(" · ")}</span></td>
              <td className="px-3 py-2">{day(s.commencementDate)}</td>
              <td className="px-3 py-2">{money(s.invoicedCents)} / {money(s.paidCents)}</td>
              <td className="px-3 py-2">{s.plan ? onOpen ? <button type="button" className="font-semibold text-primary-700 hover:underline" onClick={() => onOpen(s.plan!.id)}>{s.plan.name}</button> : <span className="font-semibold">{s.plan.name}</span> : <span className="text-amber-800">No plan</span>}
                {s.plan ? <span className="block text-xs text-foreground-500">{PLAN_STATUS[s.plan.status]} · {money(s.plan.totalCents)}</span> : null}</td>
              <td className="px-3 py-2">{s.plan?.next ? `${money(s.plan.next.amountCents)} · ${day(s.plan.next.dueDate)}` : "—"}</td>
              <td className="px-3 py-2 text-right">{!s.plan ? <Button size="sm" disabled={!own.some((p) => p.active)} title={own.some((p) => p.active) ? undefined : "Add an instalment plan for this course first"}
                onClick={() => setAssignFor(s)} data-testid="course-instalments-assign">Set up plan</Button> : null}</td>
            </tr>)}
          </tbody></table></div>
      </section>}
    </> : null}
    {edit && courseId ? <StepsEditor courseId={courseId} value={edit} fees={data?.fees ?? null} onClose={() => setEdit(null)}
      onSaved={() => { setEdit(null); push("Instalment plan saved.", "success"); load(); }} /> : null}
    {assignFor && data ? <AssignCoursePlan student={assignFor} plans={own.filter((p) => p.active)} totalCents={data.fees?.totalCents ?? 0} onClose={() => setAssignFor(null)}
      onDone={(msg) => { setAssignFor(null); push(msg, "success"); load(); }} /> : null}
  </div>;
}

const BLANK: PlanStep = { label: "", kind: "amount", value: "", offset: "0", unit: "weeks" };
function StepsEditor({ courseId, value, fees, onClose, onSaved }: { courseId: string; value: CoursePlan | "new"; fees: CourseFees | null; onClose: () => void; onSaved: () => void }) {
  const existing = value === "new" ? null : value;
  const [name, setName] = useState(existing?.name ?? "");
  const [steps, setSteps] = useState<PlanStep[]>(existing?.steps?.length ? existing.steps.map((s) => ({ ...s, value: s.value ?? "", offset: String(s.offset ?? "0") }))
    // rule-policy: technical fees-deposit-plan 2026-12-08 owner (FEES-DEPOSIT-PLAN): non-tuition fees are the deposit, tuition is spread by the plan; no configurable value.
    : [{ label: "Tuition, first part", kind: "percent", value: "50", offset: "0", unit: "days" }, { label: "Tuition, balance", kind: "rest", offset: "3", unit: "months" }]);
  const [agreement, setAgreement] = useState(existing?.agreementTemplateId ?? ""); const [notes, setNotes] = useState(existing?.notes ?? ""); const [active, setActive] = useState(existing?.active ?? true);
  const [signTemplates, setSignTemplates] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  useEffect(() => { studentSignTemplates().then(setSignTemplates).catch(() => setSignTemplates([])); }, []);
  const set = (i: number, patch: Partial<PlanStep>) => setSteps((all) => all.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const move = (i: number, by: number) => setSteps((all) => { const n = [...all]; const [x] = n.splice(i, 1); n.splice(i + by, 0, x); return n; });
  const rests = steps.filter((s) => s.kind === "rest").length;
  const sample = fees?.totalCents && fees.totalCents > 0 ? fees.totalCents : 1000000;
  const preview = useMemo(() => (rests === 1 ? layOut(steps, sample, today()) : []), [steps, sample, rests]);
  const save = async () => {
    setBusy(true); setError("");
    try {
      await courseAdmin("save", { id: existing?.id ?? null, courseId, name, agreementTemplateId: agreement || null, notes, active,
        steps: steps.map((s) => ({ label: s.label.trim(), kind: s.kind, ...(s.kind === "rest" ? {} : { value: String(s.value ?? "").replace(/[$,%\s]/g, "") }), offset: String(Math.trunc(Number(s.offset || 0))), unit: s.unit })) });
      onSaved();
    } catch (e) { setError(errorText(e, "The plan could not be saved.")); } finally { setBusy(false); }
  };
  const control = "rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm";
  return <Modal open keepOpen title={existing ? `Edit ${existing.name}` : "New instalment plan"} onClose={onClose} width="max-w-4xl" footer={<div className="flex justify-end gap-2">
    <Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy || !name.trim() || rests !== 1} onClick={() => void save()} data-testid="course-instalments-save">{busy ? "Saving…" : "Save plan"}</Button></div>}>
    <div className="space-y-4 text-sm">
      <ScenarioPicker fees={fees} startOpen={!existing} onUse={(n, st) => { setName(n); setSteps(st); }} />
      <Field label="Plan name" required><TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="Deposit + 3 instalments" /></Field>
      <div className="space-y-2">
        <p className="font-semibold text-foreground-900">Instalments, in order</p>
        {steps.map((s, i) => <div key={i} className="flex flex-wrap items-center gap-2 rounded-md border border-background-200 bg-background-50 p-2" data-testid="course-instalments-step">
          <span className="w-5 text-right font-semibold text-foreground-500">{i + 1}.</span>
          <input className={`${control} w-40`} value={s.label} onChange={(e) => set(i, { label: e.target.value })} placeholder="Label" aria-label={`Instalment ${i + 1} label`} />
          <select className={control} value={s.kind} onChange={(e) => set(i, { kind: e.target.value as PlanStep["kind"] })} aria-label={`Instalment ${i + 1} amount type`}>
            <option value="amount">Fixed amount $</option><option value="percent">Percent of total %</option><option value="rest">The rest</option></select>
          {s.kind !== "rest" ? <input className={`${control} w-28`} inputMode="decimal" value={s.value ?? ""} onChange={(e) => set(i, { value: e.target.value })} placeholder={s.kind === "percent" ? "25" : "2000.00"} aria-label={`Instalment ${i + 1} amount`} /> : null}
          <span className="text-foreground-600">due</span>
          <input className={`${control} w-16`} type="number" min={0} value={Math.abs(Number(s.offset || 0))} onChange={(e) => set(i, { offset: String((Number(s.offset) < 0 ? -1 : 1) * Math.abs(Number(e.target.value || 0))) })} aria-label={`Instalment ${i + 1} how long`} />
          <select className={control} value={s.unit} onChange={(e) => set(i, { unit: e.target.value as PlanStep["unit"] })} aria-label={`Instalment ${i + 1} unit`}>
            <option value="days">day(s)</option><option value="weeks">week(s)</option><option value="months">month(s)</option></select>
          <select className={control} value={Number(s.offset) < 0 ? "before" : "after"} onChange={(e) => set(i, { offset: String((e.target.value === "before" ? -1 : 1) * Math.abs(Number(s.offset || 0))) })} aria-label={`Instalment ${i + 1} before or after`}>
            <option value="before">before the start</option><option value="after">after the start</option></select>
          <span className="ml-auto flex gap-1">
            <button type="button" className="rounded px-1.5 text-foreground-600 hover:bg-background-200 disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><i className="ri-arrow-up-line" aria-hidden="true" /></button>
            <button type="button" className="rounded px-1.5 text-foreground-600 hover:bg-background-200 disabled:opacity-30" disabled={i === steps.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><i className="ri-arrow-down-line" aria-hidden="true" /></button>
            <button type="button" className="rounded px-1.5 text-red-700 hover:bg-red-50 disabled:opacity-30" disabled={steps.length === 1} onClick={() => setSteps((all) => all.filter((_, k) => k !== i))} aria-label="Remove"><i className="ri-delete-bin-line" aria-hidden="true" /></button></span>
        </div>)}
        <Button size="sm" variant="outline" icon="ri-add-line" onClick={() => setSteps((all) => [...all, { ...BLANK }])}>Add an instalment</Button>
        {rests !== 1 ? <p className="text-xs text-amber-800">Mark exactly one instalment as &ldquo;The rest&rdquo;: it takes whatever is left, so the plan always adds up to the student&rsquo;s total.</p> : null}
      </div>
      {preview.length ? <div className="rounded bg-primary-50 p-3">
        <p className="mb-1 font-semibold">Example: {money(sample)} starting {day(today())}</p>
        <ul className="space-y-0.5">{preview.map((p, i) => <li key={i} className={p.amountCents <= 0 ? "text-red-700" : ""}>{i + 1}. {p.label || "—"}: {money(p.amountCents)} · due {day(p.dueDate)}</li>)}</ul>
        {dueBeforeStart(preview, today()) * 2 > sample ? <p className="mt-1 rounded bg-amber-50 p-2 text-xs text-amber-900">More than half of the total is due before the course starts. For international students (ESOS), a provider may receive at most 50% of the tuition fees before the start of a course longer than 24 weeks, unless the student chooses to pay more.</p> : null}
        <p className="mt-1 text-xs text-foreground-600">Each invoice is issued 15 days before its due date; reminders, warnings and late fees follow the payment plan rules.</p>
      </div> : null}
      <Field label="Payment plan agreement (Signing template)" hint="Sent to the student to sign when the plan is set up; invoices start once it is signed. Leave empty for no agreement.">
        <Select value={agreement} onChange={(e) => setAgreement(e.target.value)}><option value="">No agreement</option>{signTemplates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
      <Field label="Notes"><TextArea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <label className="flex items-center gap-2"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Offered (untick to archive)</label>
      {existing?.students ? <p className="text-xs text-foreground-600">{existing.students} student{existing.students === 1 ? " has" : "s have"} this plan: their instalments stay as they are; changes apply to plans set up from now on.</p> : null}
      {error ? <p role="alert" className="text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}

const PARAM_LABEL: Record<string, string> = { deposit: "Deposit ($)", count: "How many instalments", every: "Every", lead: "Weeks before the start (first payment)", length: "Course length (months)" };
/** COURSE-INSTALMENT-SCENARIOS: choose one of the common ways SLIT collects a course fee; it fills the steps below (still editable). */
function ScenarioPicker({ fees, startOpen, onUse }: { fees: CourseFees | null; startOpen: boolean; onUse: (name: string, steps: PlanStep[]) => void }) {
  const [open, setOpen] = useState(startOpen); const [id, setId] = useState(SCENARIOS[0].id);
  const [input, setInput] = useState<ScenarioInput>(() => ({ ...DEFAULT_INPUT(fees), ...SCENARIOS[0].defaults }));
  const sc = SCENARIOS.find((x) => x.id === id) ?? SCENARIOS[0];
  const groups = [...new Set(SCENARIOS.map((x) => x.group))];
  const pick = (next: string) => { const n = SCENARIOS.find((x) => x.id === next); setId(next); setInput({ ...DEFAULT_INPUT(fees), ...n?.defaults }); };
  const num = (k: "count" | "every" | "lead" | "length") => <TextInput type="number" min={k === "lead" ? 0 : 1} value={String(input[k])}
    onChange={(e) => setInput((v) => ({ ...v, [k]: Math.max(Number(e.target.value || 0), k === "lead" ? 0 : 1) }))} />;
  if (!open) return <Button size="sm" variant="outline" icon="ri-magic-line" onClick={() => setOpen(true)}>Start from a common way of collecting</Button>;
  return <div className="space-y-3 rounded-lg border border-primary-200 bg-primary-50 p-3" data-testid="course-instalments-scenarios">
    <div className="flex items-center justify-between"><p className="font-semibold text-foreground-900">Start from a common way of collecting</p>
      <button type="button" className="text-xs text-foreground-600 hover:underline" onClick={() => setOpen(false)}>Hide</button></div>
    <Field label="How SLIT collects the money"><Select value={id} onChange={(e) => pick(e.target.value)} data-testid="course-instalments-scenario">
      {groups.map((g) => <optgroup key={g} label={g}>{SCENARIOS.filter((x) => x.group === g).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>)}</Select></Field>
    <p className="text-xs text-foreground-700">{sc.hint}</p>
    {sc.params.length ? <div className="grid gap-3 sm:grid-cols-3">
      {sc.params.includes("deposit") ? <Field label={PARAM_LABEL.deposit}><TextInput inputMode="decimal" value={input.deposit} onChange={(e) => setInput((v) => ({ ...v, deposit: e.target.value }))} /></Field> : null}
      {sc.params.includes("count") ? <Field label={PARAM_LABEL.count}>{num("count")}</Field> : null}
      {sc.params.includes("every") ? <Field label={sc.params.includes("unit") ? PARAM_LABEL.every : "Weeks per study period"}><div className="flex gap-2">{num("every")}
        {sc.params.includes("unit") ? <Select value={input.unit} onChange={(e) => setInput((v) => ({ ...v, unit: e.target.value as "weeks" | "months" }))}><option value="weeks">week(s)</option><option value="months">month(s)</option></Select> : null}</div></Field> : null}
      {sc.params.includes("lead") ? <Field label={PARAM_LABEL.lead}>{num("lead")}</Field> : null}
      {sc.params.includes("length") ? <Field label={PARAM_LABEL.length}>{num("length")}</Field> : null}
    </div> : null}
    <div className="flex justify-end"><Button size="sm" onClick={() => { const r = sc.build(input, fees); onUse(r.name, r.steps); setOpen(false); }} data-testid="course-instalments-scenario-use">Use these steps</Button></div>
  </div>;
}

function AssignCoursePlan({ student, plans, totalCents, onClose, onDone }: { student: CourseStudent; plans: CoursePlan[]; totalCents: number; onClose: () => void; onDone: (msg: string) => void }) {
  const [templateId, setTemplateId] = useState(plans[0]?.id ?? "");
  const [total, setTotal] = useState(totalCents > 0 ? (totalCents / 100).toFixed(2) : "");
  const [start, setStart] = useState(student.commencementDate ?? "");
  const [preview, setPreview] = useState<SchedulePreview[]>([]); const [collected, setCollected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  useEffect(() => {
    const c = toCents(total);
    if (!templateId || !start || !(c >= 50)) { setPreview([]); return; }
    const t = setTimeout(() => {
      planAdmin<SchedulePreview[]>("preview", { templateId, totalCents: c, commencementDate: start }).then((p) => {
        setPreview(p);
        // instalments due before today are taken as already collected (ticked); untick any that is still owed
        setCollected(new Set(p.filter((x) => x.dueDate < today()).map((x) => x.seq)));
        setError("");
      }).catch((e) => { setPreview([]); setError(errorText(e, "The schedule could not be worked out.")); });
    }, 250);
    return () => clearTimeout(t);
  }, [templateId, start, total]);
  const plan = plans.find((p) => p.id === templateId);
  const owed = preview.filter((p) => !collected.has(p.seq));
  const owedTotal = owed.reduce((t, p) => t + p.amountCents, 0);
  const pastOwed = owed.filter((p) => p.dueDate < today()).length;
  const assign = async () => {
    setBusy(true); setError("");
    try {
      const r = await courseAdmin<{ id: string; agreementTemplateId: string | null; plan: Plan }>("assign", { enrolmentId: student.enrolmentId, templateId, totalCents: toCents(total), commencementDate: start, skipSeqs: [...collected] });
      if (r.agreementTemplateId) {
        try { await sendForSigning(r.plan, r.agreementTemplateId, { planId: r.id }); }
        catch (e) { onDone(`The plan is saved, but the agreement was not sent: ${errorText(e, "Signing failed")}. Send it from the plan.`); return; }
      }
      onDone(`${student.studentName}: ${plan?.name ?? "plan"} set up, ${owed.length} instalment${owed.length === 1 ? "" : "s"}, ${money(owedTotal)}.`);
    } catch (e) { setError(errorText(e, "The plan could not be set up.")); } finally { setBusy(false); }
  };
  return <Modal open keepOpen title={`Set up plan · ${student.studentName}`} onClose={onClose} width="max-w-2xl" footer={<div className="flex justify-end gap-2">
    <Button variant="outline" onClick={onClose}>Cancel</Button>
    <Button disabled={busy || !templateId || !start || !owed.length} onClick={() => void assign()} data-testid="course-instalments-assign-save">
      {busy ? "Saving…" : plan?.agreementTemplateId ? "Set up and send agreement to sign" : "Set up plan"}</Button></div>}>
    <div className="space-y-4 text-sm">
      <Field label="Plan" required><Select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Course total (AUD)" required hint="From the course fees; change it for this student if needed."><TextInput inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} /></Field>
        <Field label="Course start" required hint="The steps are counted from this day."><TextInput type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
      </div>
      <p className="text-foreground-700">Invoiced so far {money(student.invoicedCents)}, paid {money(student.paidCents)}.</p>
      {preview.length ? <div className="rounded border border-background-200">
        <table className="w-full text-sm"><thead className="bg-background-100 text-left text-xs text-foreground-600"><tr><th className="px-3 py-1.5">Already collected</th><th className="px-3 py-1.5">Instalment</th><th className="px-3 py-1.5">Amount</th><th className="px-3 py-1.5">Due</th></tr></thead>
          <tbody>{preview.map((p) => { const step = plan?.steps?.[p.seq - 1]; const off = collected.has(p.seq);
            return <tr key={p.seq} className={`border-t border-background-100 ${off ? "text-foreground-400 line-through" : ""}`}>
              <td className="px-3 py-1.5"><input type="checkbox" checked={off} aria-label={`Instalment ${p.seq} already collected`}
                onChange={(e) => setCollected((s) => { const n = new Set(s); if (e.target.checked) n.add(p.seq); else n.delete(p.seq); return n; })} /></td>
              <td className="px-3 py-1.5">{p.seq}. {step?.label ?? ""}</td><td className="px-3 py-1.5">{money(p.amountCents)}</td>
              <td className={`px-3 py-1.5 ${!off && p.dueDate < today() ? "font-semibold text-red-700" : ""}`}>{day(p.dueDate)}</td></tr>; })}</tbody></table>
        <p className="border-t border-background-100 px-3 py-2">The plan collects <b>{money(owedTotal)}</b> in {owed.length} instalment{owed.length === 1 ? "" : "s"}.</p>
      </div> : null}
      {pastOwed ? <p className="rounded bg-amber-50 p-2 text-amber-900">{pastOwed} instalment{pastOwed === 1 ? " is" : "s are"} already past due: {pastOwed === 1 ? "its" : "their"} invoice is issued at once and the warnings and late fees start. Tick it as collected if the student already paid.</p> : null}
      {error ? <p role="alert" className="text-red-700">{error}</p> : null}
    </div>
  </Modal>;
}
