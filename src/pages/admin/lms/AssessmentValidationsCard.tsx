/**
 * VALIDATION-AND-CURRENCY (owner 2026-12-23): the assessment validation register (Outcome Standards 2025, Standard 1.5). Each active
 * course shows its last validation and when the next is due (five years on); Record a validation opens a drawer. The database refuses an
 * outcome decided only by people who designed or delivered the training, and a first-cohort validation without an independent validator.
 * Records are kept (no delete); shown on Complaints and notices.
 */
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import Drawer from "@/components/ui/Drawer";
import DatePicker from "@/components/ui/DatePicker";
import { useDataChanged } from "@/lib/liveData";
import { melDay } from "@/lib/annualReports";
import { validationDue } from "@/lib/complianceCheck";
import { REASONS } from "@/lib/complianceValidation";

export type Course = { id: string; code: string | null; title: string | null };
type Validation = { id: string; course_id: string; validated_on: string; reason: string; components: string; sample_size: number; validators: string; outcome: string; changes: string | null };
const box = "w-full rounded-lg border border-background-300 px-3 py-2 text-sm";
const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });

export default function AssessmentValidationsCard() {
  const today = melDay(new Date().toISOString());
  const [courses, setCourses] = useState<Course[]>([]);
  const [rows, setRows] = useState<Validation[]>([]);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => {
    const [c, v] = await Promise.all([
      supabase.from("cms_courses").select("id,code,title:name").is("archived_at", null).order("code"),
      supabase.from("assessment_validations").select("*").order("validated_on", { ascending: false }).limit(2000),
    ]);
    if (c.error || v.error) { setError((c.error ?? v.error)!.message); return; }
    setCourses((c.data ?? []) as Course[]); setRows((v.data ?? []) as Validation[]); setError("");
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);

  return <section className="space-y-3 rounded-xl border border-background-200 bg-white p-4" data-testid="assessment-validations">
    <div>
      <h2 className="font-heading text-lg font-bold text-foreground-950">Assessment validations</h2>
      <p className="text-sm text-foreground-500">{brandText("Every course on SLIT's scope is validated at least once every 5 years, and sooner after a risk, a change to the training product or feedback (Outcome Standards 2025, Standard 1.5).")}</p>
    </div>
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    <ul className="divide-y divide-background-100 rounded-lg border border-background-200">
      {courses.map((c) => {
        const mine = rows.filter((r) => r.course_id === c.id);
        const due = validationDue(mine[0]?.validated_on ?? null);
        const late = !due || due < today;
        return <li key={c.id} className="px-3 py-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen(open === c.id ? null : c.id)} aria-expanded={open === c.id}>
              <span className="font-semibold text-foreground-950">{c.code}</span> <span className="text-foreground-700">{c.title}</span>
              <span className={`ml-2 text-xs ${late ? "font-semibold text-red-700" : "text-foreground-500"}`}>
                {mine[0] ? `Last validated ${fmt(mine[0].validated_on)} · next due ${fmt(due!)}` : brandText("Never validated in Skyline")}</span>
            </button>
            <button type="button" data-testid="validation-add" onClick={() => setAdding(c.id)} className="rounded-lg border border-primary-300 px-3 py-1.5 text-xs font-semibold text-primary-700 hover:bg-primary-50">Record a validation</button>
          </div>
          {open === c.id ? (mine.length ? <ul className="mt-2 space-y-2">{mine.map((r) => <li key={r.id} className="rounded-md bg-background-50 px-3 py-2 text-xs text-foreground-700">
            <p className="font-semibold text-foreground-900">{fmt(r.validated_on)} · {REASONS.find(([k]) => k === r.reason)?.[1]} · sample {r.sample_size}</p>
            <p><b>Validated:</b> {r.components}</p><p><b>Validators:</b> {r.validators}</p><p><b>Outcome:</b> {r.outcome}</p>{r.changes ? <p><b>Changes made:</b> {r.changes}</p> : null}
          </li>)}</ul> : <p className="mt-2 text-xs text-foreground-500">No validation recorded for this course.</p>) : null}
        </li>;
      })}
    </ul>
    {adding ? <AddValidation course={courses.find((c) => c.id === adding)!} today={today} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); void load(); }} /> : null}
  </section>;
}

/** The validation form (also opened from Compliance › Validation plan, prefilled from the plan); "Discard changes?" is asked inside the drawer. */
export function AddValidation({ course, today, onClose, onSaved, prefill, reason }: { course: Course; today: string; onClose: () => void; onSaved: (id: string) => void;
  prefill?: { components?: string; validators?: string }; reason?: string }) {
  const [initial] = useState(() => ({ validated_on: today, reason: reason ?? "scheduled", components: prefill?.components ?? "", sample_size: "5", validators: prefill?.validators ?? "", independent_of_delivery: false, independent_validator: false, outcome: "", changes: "" }));
  const [f, setF] = useState(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const dirty = JSON.stringify(f) !== JSON.stringify(initial);
  const tryClose = () => { if (busy) return; if (dirty && !asking) setAsking(true); else onClose(); };
  const sample = Number(f.sample_size);
  // rule-policy: regulatory validation-and-currency 2026-12-23 owner (VALIDATION-AND-CURRENCY): an independent validator for the outcome, and for a first cohort (Standard 1.5(2)(d), (f)); source https://www.legislation.gov.au/F2025L00354/asmade/text; no configurable value.
  const ready = f.components.trim().length >= 3 && f.validators.trim().length >= 3 && f.outcome.trim().length >= 10 && sample >= 1 && sample <= 1000 && f.independent_of_delivery && (f.reason !== "first_cohort" || f.independent_validator);
  const save = async () => {
    setBusy(true); setError("");
    const { data, error: e } = await supabase.from("assessment_validations").insert({ course_id: course.id, validated_on: f.validated_on, reason: f.reason, components: f.components.trim(),
      sample_size: sample, validators: f.validators.trim(), independent_of_delivery: f.independent_of_delivery, independent_validator: f.independent_validator,
      outcome: f.outcome.trim(), changes: f.changes.trim() || null }).select("id").single();
    setBusy(false);
    if (e) setError(e.message); else onSaved(String((data as { id: string }).id));
  };
  return <Drawer title={`Record a validation: ${course.code}`} onClose={tryClose} width="narrow" testId="validation-add-drawer">
    <div className="space-y-3 text-sm">
      {asking ? <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3" data-testid="validation-discard">
        <p className="font-semibold text-amber-900">Discard changes?</p><p className="text-amber-900">What you typed is not saved.</p>
        <div className="mt-2 flex gap-2"><button type="button" className="min-h-[44px] rounded-lg border border-background-300 bg-white px-4 font-semibold" onClick={() => setAsking(false)}>Keep editing</button>
          <button type="button" className="min-h-[44px] rounded-lg bg-amber-600 px-4 font-semibold text-white" onClick={onClose} data-testid="validation-discard-yes">Discard</button></div>
      </div> : null}
      <label className="block font-semibold">Validated on<DatePicker className={`${box} mt-1 font-normal`} max={today} required value={f.validated_on} onChange={(e) => setF({ ...f, validated_on: e.target.value })} /></label>
      <label className="block font-semibold">Why now<select className={`${box} mt-1 font-normal`} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })}>{REASONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label className="block font-semibold">What was validated<textarea className={`${box} mt-1 font-normal`} rows={2} maxLength={2000} placeholder="Units, tools and parts of the assessment system" value={f.components} onChange={(e) => setF({ ...f, components: e.target.value })} /></label>
      <label className="block font-semibold">Sample size (assessments checked)<input type="number" min={1} max={1000} className={`${box} mt-1 font-normal`} value={f.sample_size} onChange={(e) => setF({ ...f, sample_size: e.target.value })} /></label>
      <label className="block font-semibold">Validators<textarea className={`${box} mt-1 font-normal`} rows={2} maxLength={2000} placeholder="Names, industry background and validation credential of each" value={f.validators} onChange={(e) => setF({ ...f, validators: e.target.value })} /></label>
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={f.independent_of_delivery} onChange={(e) => setF({ ...f, independent_of_delivery: e.target.checked })} />
        <span>At least one validator neither designed nor delivered this training, so the outcome does not rest only on those who did.</span></label>
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={f.independent_validator} onChange={(e) => setF({ ...f, independent_validator: e.target.checked })} />
        <span>{brandText("An independent validator took part (not employed or contracted by SLIT, with no interest in it). Needed for a first-cohort validation.")}</span></label>
      <label className="block font-semibold">Outcome<textarea className={`${box} mt-1 font-normal`} rows={3} maxLength={4000} placeholder="Were the judgements consistent with the training product? What was found?" value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })} /></label>
      <label className="block font-semibold">Changes made because of it<textarea className={`${box} mt-1 font-normal`} rows={2} maxLength={4000} value={f.changes} onChange={(e) => setF({ ...f, changes: e.target.value })} /></label>
      {error ? <p role="alert" className="text-red-700">{error}</p> : null}
      <button type="button" disabled={!ready || busy} onClick={() => void save()} className="w-full rounded-lg bg-primary-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Save validation"}</button>
      {!ready ? <p className="text-xs text-foreground-500">Fill in what was validated, the validators and the outcome, and tick the independence box{f.reason === "first_cohort" ? " and the independent validator box" : ""}.</p> : null}
    </div>
  </Drawer>;
}
