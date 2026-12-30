/**
 * COMPLIANCE-MODULE section 6 (owner 2026-12-23): Compliance › Validation plan (?tab=validation). One row per course on scope with its
 * risk (Low / Medium / High and why), last validation, planned date, validators and state. A course opens in a right-side drawer
 * (?open=course:<id>): the risk reasons, another level with a reason, the plan (date, units and sample), Assign validator (staff who
 * deliver the course are greyed with the reason), past validations (?open=validation:<id>) and Record validation, which opens the
 * existing validation form in a drawer (?open=validate:<id>) and closes the plan item. Only an Admin or RTO Manager changes the plan,
 * the CEO reads, Switch view is read-only.
 */
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import DatePicker from "@/components/ui/DatePicker";
import LoadingState from "@/components/ui/LoadingState";
import { announceDataChanged, useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import {
  PLAN_FILTERS, PLAN_STATE, REASONS, RISK, matchesPlanFilter, matchesPlanSearch, overrideWhy, parsePlanOpen, planEditReason, planWhy, validationPrefill, validatorWhy,
  type PlanRow,
} from "@/lib/complianceValidation";
import { AddValidation } from "@/pages/admin/lms/AssessmentValidationsCard";
import { Discard, Facts, Field, History } from "./RegistersTab";
import type { Access } from "./PoliciesTab";

const fmt = (d: string | null | undefined) => d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "—";
const melToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne" }).format(new Date());
const input = "min-h-[44px] w-full rounded-lg border border-background-300 bg-white px-3 text-sm";
const area = "w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm";
const btn = "min-h-[44px] rounded-lg px-4 text-sm font-semibold disabled:cursor-not-allowed";
const primary = `${btn} bg-primary-600 text-white hover:bg-primary-700 disabled:bg-primary-200`;
const secondary = `${btn} border border-background-300 bg-white text-foreground-900 disabled:text-foreground-400`;
const Chip = ({ c, label, testId }: { c: string; label: string; testId?: string }) => <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${c}`} data-testid={testId}>{label}</span>;

async function call(fn: string, args: Record<string, unknown>): Promise<string> {
  const { error } = await supabase.rpc(fn, args);
  if (error) return error.message;
  announceDataChanged();
  return "";
}

export default function ValidationTab({ access, open, onOpen, onClose }: { access: Access; open: string | null; onOpen: (v: string) => void; onClose: () => void }) {
  const [, setParams] = useSearchParams();
  const today = melToday();
  const [rows, setRows] = useState<PlanRow[] | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("compliance_validation_list");
    if (e) { setError(e.message || "The validation plan could not be loaded."); return; }
    setRows((data ?? []) as PlanRow[]); setError("");
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  // A saved validation becomes the course drawer in the same history step, so Back closes the drawer.
  const openSaved = (value: string) => setParams((p) => { const n = new URLSearchParams(p); n.set("open", value); return n; }, { replace: true, state: { complianceDrawer: true } });
  const shown = useMemo(() => (rows ?? []).filter((r) => matchesPlanFilter(r, filter) && matchesPlanSearch(search, r)), [rows, filter, search]);
  const counts = useMemo(() => ({ overdue: (rows ?? []).filter((r) => r.state === "overdue").length, soon: (rows ?? []).filter((r) => r.state === "due_soon").length,
    high: (rows ?? []).filter((r) => r.risk === "high").length }), [rows]);
  const p = parsePlanOpen(open);
  const why = planEditReason(access);

  return <div className="space-y-4" data-testid="validation-tab">
    <div>
      <h2 className="font-heading text-lg font-bold text-foreground-950">Validation plan</h2>
      <p className="text-sm text-foreground-600">{brandText("Each course on scope is validated on a cycle set by its risk: High every year, Medium every 3 years, Low every 5 years (Outcome Standards 2025, Standard 1.5). The cycle years are SLIT settings.")}</p>
    </div>
    {error ? <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" data-testid="validation-error">{error}
      <button type="button" onClick={() => void load()} className="rounded-md border border-red-300 bg-white px-3 py-1 font-semibold">Try again</button></div> : null}
    {rows ? <p className="text-sm text-foreground-700" data-testid="validation-summary"><b className={counts.overdue ? "text-red-700" : ""}>{counts.overdue}</b> overdue · <b className={counts.soon ? "text-amber-700" : ""}>{counts.soon}</b> due soon · <b>{counts.high}</b> high risk</p> : null}
    {why ? <p className="text-xs text-foreground-500" data-testid="validation-why">{why}</p> : null}
    <div className="flex flex-wrap gap-2">
      <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search course or validator" aria-label="Search" className={input.replace("w-full", "w-full sm:w-72")} data-testid="validation-search" />
      <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="State" className={input.replace("w-full", "w-auto")} data-testid="validation-state">
        {PLAN_FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      <span className="self-center text-sm text-foreground-600" data-testid="validation-count">{shown.length} of {rows?.length ?? 0}</span>
    </div>
    {!rows && !error ? <LoadingState variant="panel" label="Loading the validation plan" />
      : rows && !rows.length ? <p className="rounded-xl border border-dashed border-background-300 bg-white p-6 text-center text-sm text-foreground-600" data-testid="validation-empty">No course is on scope yet. Courses appear here once they are added under Courses.</p>
      : rows && !shown.length ? <p className="rounded-xl border border-dashed border-background-300 bg-white p-6 text-center text-sm text-foreground-600" data-testid="validation-empty">Nothing matches the search and state.</p>
      : rows ? <>
        <table className="hidden w-full overflow-hidden rounded-xl border border-background-200 bg-white text-sm md:table">
          <thead className="bg-background-50 text-left text-xs text-foreground-600"><tr><th className="px-3 py-2">Course</th><th className="px-3 py-2">Risk</th><th className="px-3 py-2">Last validated</th><th className="px-3 py-2">Planned</th><th className="px-3 py-2">Validators</th><th className="px-3 py-2">State</th></tr></thead>
          <tbody className="divide-y divide-background-100">{shown.map((r) => <tr key={r.courseId} className="cursor-pointer hover:bg-background-50" onClick={() => onOpen(`course:${r.courseId}`)} data-testid="validation-row">
            <td className="px-3 py-2"><button type="button" className="text-left" onClick={(e) => { e.stopPropagation(); onOpen(`course:${r.courseId}`); }}><b>{r.code}</b> <span className="text-foreground-700">{r.name}</span></button></td>
            <td className="px-3 py-2"><Chip c={RISK[r.risk].chip} label={RISK[r.risk].label} />{r.override ? <span className="ml-1 text-xs text-foreground-500">(set)</span> : null}<span className="block text-xs text-foreground-500">{r.reasons[0]?.text ?? "Nothing raises the risk"}{r.reasons.length > 1 ? ` +${r.reasons.length - 1}` : ""}</span></td>
            <td className="px-3 py-2">{r.last ? fmt(r.last) : "Never"}<span className="block text-xs text-foreground-500">Due {fmt(r.due)}</span></td>
            <td className="px-3 py-2">{fmt(r.plannedOn)}</td>
            <td className="px-3 py-2 text-xs">{r.validators.map((v) => v.name).join(", ") || "—"}</td>
            <td className="px-3 py-2"><Chip c={PLAN_STATE[r.state].chip} label={PLAN_STATE[r.state].label} /></td>
          </tr>)}</tbody>
        </table>
        <ul className="space-y-2 md:hidden">{shown.map((r) => <li key={r.courseId}><button type="button" onClick={() => onOpen(`course:${r.courseId}`)} className="w-full rounded-xl border border-background-200 bg-white p-3 text-left text-sm" data-testid="validation-card">
          <span className="flex flex-wrap items-center gap-2"><Chip c={PLAN_STATE[r.state].chip} label={PLAN_STATE[r.state].label} /><Chip c={RISK[r.risk].chip} label={`${RISK[r.risk].label} risk`} /></span>
          <span className="mt-1 block font-semibold text-foreground-950">{r.code} {r.name}</span>
          <span className="block text-xs text-foreground-600">Last validated {r.last ? fmt(r.last) : "never"} · due {fmt(r.due)}{r.plannedOn ? ` · planned ${fmt(r.plannedOn)}` : ""}</span>
        </button></li>)}</ul>
      </> : null}

    {p && rows ? <PlanDrawer key={open ?? ""} p={p} rows={rows} access={access} today={today} onOpen={onOpen} onSaved={openSaved} onClose={onClose} /> : null}
    {p && !rows && !error ? <Drawer title="Loading" onClose={onClose} width="narrow" testId="validation-loading"><LoadingState variant="panel" label="Loading" /></Drawer> : null}
  </div>;
}

type DrawerProps = { p: NonNullable<ReturnType<typeof parsePlanOpen>>; rows: PlanRow[]; access: Access; today: string; onOpen: (v: string) => void; onSaved: (v: string) => void; onClose: () => void };
function PlanDrawer(props: DrawerProps) {
  const { p, rows, today, onSaved, onClose, onOpen } = props;
  if (p.kind === "validation") {
    const r = rows.find((x) => x.validations.some((v) => v.id === p.id));
    const v = r?.validations.find((x) => x.id === p.id);
    if (!r || !v) return <Missing onClose={onClose} />;
    return <Drawer title={`Validation: ${r.code} · ${fmt(v.on)}`} onClose={onClose} width="narrow" testId="validation-record-drawer">
      <div className="space-y-4 text-sm">
        <Facts rows={[["Validated on", fmt(v.on)], ["Why", REASONS.find(([k]) => k === v.reason)?.[1] ?? v.reason], ["What was validated", v.components], ["Sample", `${v.sample} assessments`],
          ["Validators", v.validators], ["Independent validator", v.independentValidator ? "Yes" : "No"], ["Outcome", v.outcome], ["Changes made", v.changes ?? "—"]]} />
        <p className="text-xs text-foreground-500">Validation records are kept as they are; a correction is a new validation.</p>
        <button type="button" className={secondary} onClick={() => onOpen(`course:${r.courseId}`)} data-testid="validation-back-course">Open {r.code}</button>
      </div>
    </Drawer>;
  }
  const r = rows.find((x) => x.courseId === p.id);
  if (!r) return <Missing onClose={onClose} />;
  if (p.kind === "validate") {
    const why = planEditReason(props.access);
    if (why) return <Drawer title={`Record a validation: ${r.code}`} onClose={onClose} width="narrow" testId="validation-add-drawer"><p className="text-sm text-foreground-700" data-testid="validation-why">{why}</p></Drawer>;
    return <AddValidation course={{ id: r.courseId, code: r.code, title: r.name }} today={today} prefill={validationPrefill(r)} reason={r.risk === "low" ? "scheduled" : "risk"}
      onClose={onClose} onSaved={() => onSaved(`course:${r.courseId}`)} />;
  }
  return <CourseDrawer {...props} r={r} />;
}
function Missing({ onClose }: { onClose: () => void }) {
  return <Drawer title="Not found" onClose={onClose} width="narrow" testId="validation-missing"><p className="text-sm text-foreground-700">This course is not on scope, or it is not shown to you.</p></Drawer>;
}

function CourseDrawer({ r, access, today, onOpen, onClose }: DrawerProps & { r: PlanRow }) {
  const why = planEditReason(access);
  const [panel, setPanel] = useState<"" | "risk" | "plan" | "validator">("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [risk, setRisk] = useState({ level: r.override ?? "", reason: r.overrideReason ?? "" });
  const [plan, setPlan] = useState({ date: r.plannedOn ?? "", sample: r.unitsSample ?? "" });
  const [pick, setPick] = useState({ staffId: "", external: "" });
  const [staff, setStaff] = useState<{ id: string; name: string; delivers: boolean }[] | null>(null);
  useEffect(() => {
    if (panel !== "validator" || staff) return;
    void supabase.rpc("compliance_validation_staff", { p_course: r.courseId }).then(({ data, error }) => { if (error) setErr(error.message); else setStaff((data ?? []) as { id: string; name: string; delivers: boolean }[]); });
  }, [panel, staff, r.courseId]);
  const dirty = panel === "risk" ? risk.level !== (r.override ?? "") || risk.reason !== (r.overrideReason ?? "")
    : panel === "plan" ? plan.date !== (r.plannedOn ?? "") || plan.sample !== (r.unitsSample ?? "")
    : panel === "validator" ? Boolean(pick.staffId || pick.external) : false;
  const tryClose = () => { if (busy) return; if (dirty && !asking) setAsking(true); else onClose(); };
  const run = async (fn: string, args: Record<string, unknown>, after?: () => void) => {
    setBusy(true); setErr("");
    const e = await call(fn, args);
    setBusy(false);
    if (e) setErr(e); else { setPanel(""); after?.(); }
  };
  const riskWhy = why || overrideWhy(risk.level, risk.reason, r.override);
  const planBlock = why || planWhy(plan.date, plan.sample, today);
  const pickWhy = why || (staff ? validatorWhy(pick, staff, r.validators) : "Loading staff…");

  return <Drawer title={<span className="flex flex-wrap items-center gap-2">{r.code} {r.name} <Chip c={PLAN_STATE[r.state].chip} label={PLAN_STATE[r.state].label} /></span>} onClose={tryClose} width="narrow" testId="validation-course-drawer">
    <div className="space-y-5 pb-24 text-sm">
      {asking ? <Discard onKeep={() => setAsking(false)} onDiscard={onClose} /> : null}
      {err ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700" data-testid="validation-form-error">{err}</p> : null}
      <Facts rows={[
        ["Risk", <span key="r"><Chip c={RISK[r.risk].chip} label={RISK[r.risk].label} testId="validation-risk" />{r.override ? ` set by staff (worked out: ${RISK[r.riskAuto].label}). ${r.overrideReason}` : ""}</span>],
        ["Last validated", r.last ? fmt(r.last) : brandText("Never in Skyline")],
        ["Next due", `${fmt(r.due)} (${r.years === 1 ? "every year" : `every ${r.years} years`} for ${RISK[r.risk].label.toLowerCase()} risk)`],
        ["Planned", r.plannedOn ? fmt(r.plannedOn) : "Not planned"],
        ["Units and sample", r.unitsSample ?? "—"],
      ]} />

      <section className="space-y-2" data-testid="validation-reasons"><h3 className="font-semibold text-foreground-950">Why this risk</h3>
        {r.reasons.length ? <ul className="list-disc space-y-1 pl-5">{r.reasons.map((x) => <li key={x.kind}>{x.text}</li>)}</ul>
          : <p className="text-foreground-600">{brandText("Nothing in Skyline raises the risk: no complaints about the course, no high Not Yet Competent share, no new course or first cohort, no trainer change and no open audit finding.")}</p>}
        <p className="text-xs text-foreground-500">No reason = Low, one reason = Medium, two or more or an open audit finding = High.</p>
      </section>

      <div className="flex flex-wrap gap-2">
        {(["risk", "plan", "validator"] as const).map((k) => <button key={k} type="button" className={secondary} disabled={Boolean(why)} title={why || undefined} aria-pressed={panel === k}
          onClick={() => { setErr(""); setPanel(panel === k ? "" : k); }} data-testid={`validation-open-${k}`}>{k === "risk" ? "Change risk" : k === "plan" ? (r.plannedOn ? "Change plan" : "Plan validation") : "Assign validator"}</button>)}
      </div>
      {why ? <p className="text-xs text-foreground-500" data-testid="validation-why">{why}</p> : null}

      {panel === "risk" ? <section className="space-y-3 rounded-xl border border-background-200 bg-background-50 p-3" data-testid="validation-risk-panel">
        <Field label="Risk level"><select className={input} value={risk.level} onChange={(e) => setRisk({ ...risk, level: e.target.value })} data-testid="validation-risk-level">
          <option value="">Worked out ({RISK[r.riskAuto].label})</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></Field>
        {risk.level ? <Field label="Why the risk is different" hint="Kept in the history."><textarea className={area} rows={3} maxLength={1000} value={risk.reason} onChange={(e) => setRisk({ ...risk, reason: e.target.value })} data-testid="validation-risk-reason" /></Field> : null}
        {riskWhy ? <p className="text-xs text-foreground-500" data-testid="validation-save-why">{riskWhy}</p> : null}
        <button type="button" className={primary} disabled={Boolean(riskWhy) || busy} title={riskWhy || undefined} data-testid="validation-risk-save"
          onClick={() => void run("compliance_validation_override", { p_course: r.courseId, p_risk: risk.level || null, p_reason: risk.level ? risk.reason : null })}>{busy ? "Saving…" : "Save risk"}</button>
      </section> : null}

      {panel === "plan" ? <section className="space-y-3 rounded-xl border border-background-200 bg-background-50 p-3" data-testid="validation-plan-panel">
        <Field label="Planned date" hint={`Due by ${fmt(r.due)}.`}><DatePicker className={input} min={today} value={plan.date} onChange={(e) => setPlan({ ...plan, date: e.target.value })} required /></Field>
        <Field label="Units and sample"><textarea className={area} rows={3} maxLength={2000} placeholder="Which units, and how many assessments will be checked" value={plan.sample} onChange={(e) => setPlan({ ...plan, sample: e.target.value })} data-testid="validation-plan-sample" /></Field>
        {planBlock ? <p className="text-xs text-foreground-500" data-testid="validation-save-why">{planBlock}</p> : null}
        <button type="button" className={primary} disabled={Boolean(planBlock) || busy} title={planBlock || undefined} data-testid="validation-plan-save"
          onClick={() => void run("compliance_validation_plan", { p_course: r.courseId, p_planned_on: plan.date, p_units_sample: plan.sample })}>{busy ? "Saving…" : "Save plan"}</button>
      </section> : null}

      {panel === "validator" ? <section className="space-y-3 rounded-xl border border-background-200 bg-background-50 p-3" data-testid="validation-validator-panel">
        <p className="text-xs text-foreground-600">A validator from staff must not deliver this course. Trainers who teach it are shown but cannot be chosen.</p>
        <Field label="Staff member"><select className={input} value={pick.staffId} onChange={(e) => setPick({ staffId: e.target.value, external: "" })} data-testid="validation-staff">
          <option value="">Choose…</option>
          {(staff ?? []).map((s) => <option key={s.id} value={s.id} disabled={s.delivers}>{s.name}{s.delivers ? " (delivers this course)" : ""}</option>)}</select></Field>
        <Field label="Or an outside validator"><input className={input} value={pick.external} maxLength={120} placeholder="Name" onChange={(e) => setPick({ staffId: "", external: e.target.value })} data-testid="validation-external" /></Field>
        {pickWhy ? <p className="text-xs text-foreground-500" data-testid="validation-save-why">{pickWhy}</p> : null}
        <button type="button" className={primary} disabled={Boolean(pickWhy) || busy} title={pickWhy || undefined} data-testid="validation-assign"
          onClick={() => void run("compliance_validation_validator", { p_course: r.courseId, p_action: "add", p_staff: pick.staffId || null, p_external: pick.staffId ? null : pick.external }, () => setPick({ staffId: "", external: "" }))}>{busy ? "Saving…" : "Assign validator"}</button>
      </section> : null}

      <section className="space-y-2" data-testid="validation-validators"><h3 className="font-semibold text-foreground-950">Validators</h3>
        {!r.validators.length ? <p className="text-foreground-600">No validator assigned yet.</p> : <ul className="space-y-1">{r.validators.map((v) => <li key={v.staffId ?? v.name} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-2">
          <span>{v.name}{v.external ? <span className="text-xs text-foreground-500"> · outside validator</span> : <span className="text-xs text-foreground-500"> · staff</span>}</span>
          <button type="button" className="text-xs font-semibold text-red-700 disabled:text-foreground-400" disabled={Boolean(why) || busy} title={why || undefined}
            onClick={() => void run("compliance_validation_validator", { p_course: r.courseId, p_action: "remove", p_staff: v.staffId ?? null, p_external: v.staffId ? null : v.name })}>Remove</button>
        </li>)}</ul>}
      </section>

      <section className="space-y-2"><h3 className="font-semibold text-foreground-950">Record validation</h3>
        <p className="text-foreground-600">Opens the validation form, filled in from this plan. Saving it closes this plan item.</p>
        <button type="button" className={primary} disabled={Boolean(why)} title={why || undefined} onClick={() => onOpen(`validate:${r.courseId}`)} data-testid="validation-record">Record validation</button>
      </section>

      <section className="space-y-2" data-testid="validation-past"><h3 className="font-semibold text-foreground-950">Past validations</h3>
        {!r.validations.length ? <p className="text-foreground-600">No validation recorded for this course.</p>
          : <ul className="space-y-1">{r.validations.map((v) => <li key={v.id}><button type="button" className="w-full rounded-lg bg-white px-3 py-2 text-left hover:bg-background-100" onClick={() => onOpen(`validation:${v.id}`)} data-testid="validation-past-row">
            <b>{fmt(v.on)}</b> · {REASONS.find(([k]) => k === v.reason)?.[1] ?? v.reason}<span className="block truncate text-xs text-foreground-600">{v.outcome}</span></button></li>)}</ul>}
      </section>

      {r.planId ? <History id={r.planId} /> : <p className="text-xs text-foreground-500">The history starts with the first change to this plan.</p>}
    </div>
  </Drawer>;
}
