// STUDIO-FORMS (owner 2026-12-28): the online form as a FormDelta makes it, with made-up answers: the sections come from applyForm and the added
// questions are the wizard's own inputs and checks (AddedFields, answerProblem), so the preview shows what applicants are asked. Nothing is saved.
// rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): the one question list and online preview, used by Documents & Signatures and Document Studio; protected questions come from the database (fixed rules STUDIO-FORMS); no configurable value.
import { useState } from "react";
import AddedFields, { AddedFieldInput } from "@/components/shared/wizard/AddedFieldInput";
import type { FormSpec } from "@/lib/documentForms";
import { answerProblem, applyForm, conditionHolds, currentFields, toFieldType, type AddedField, type FormCondition, type FormDelta } from "../../../../../supabase/functions/_shared/document-form";

// rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): forms managed in Document Studio by their questions, shown as people see them (fixed rules STUDIO-FORMS-REST); no configurable value.
interface OwnField { name: string; label: string; type: string; required?: boolean; options?: string[]; description?: string; showIf?: FormCondition; added?: AddedField }
interface OwnSection { title?: string; description?: string; fields: OwnField[]; showIf?: FormCondition }
/** One of Skyline's own questions as people see it: a box to type in, a list or a choice. What is typed here is never kept. */
function OwnQuestion({ f, value, onChange }: { f: OwnField; value: string; onChange: (v: string) => void }) {
  if (["static", "table", "terms"].includes(f.type)) return f.label || f.description ? <p className="text-foreground-600">{f.label}{f.label && f.description ? ": " : ""}{f.description}</p> : null;
  if (f.type === "checkbox") {
    const ticked = value ? value.split("\n") : [];
    // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): how a question looks in the preview; display only, no configurable value.
    return <fieldset><legend className="mb-1.5 text-label font-medium text-foreground-800">{f.label}{f.required ? <span className="text-primary-600"> *</span> : null}</legend>
      {f.description ? <p className="mb-1 text-xs text-foreground-600">{f.description}</p> : null}
      <div className="max-h-48 space-y-1 overflow-y-auto">{(f.options ?? [f.label]).map((o) => <label key={o} className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={ticked.includes(o)}
        onChange={(e) => onChange((e.target.checked ? [...ticked, o] : ticked.filter((x) => x !== o)).join("\n"))} /><span>{o}</span></label>)}</div></fieldset>;
  }
  // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): how a question looks in the preview; display only, no configurable value.
  return <AddedFieldInput idPrefix="preview-own-" value={value} onChange={onChange} field={{ key: f.name, label: f.label, type: toFieldType(f.type, f.options), choices: f.options, required: f.required === true, help: f.description, step: "", by: "student" }} />;
}

// rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): forms managed in Document Studio by their questions, shown as people see them (fixed rules STUDIO-FORMS-REST); no configurable value.
export default function OnlineFormPreview({ spec, form, answers, onAnswer, phone = false, all = false }: { spec: FormSpec; form: FormDelta; answers: Record<string, string>; onAnswer: (name: string, value: string) => void; phone?: boolean; /** every section, not only the changed ones */ all?: boolean }) {
  const letter = spec.letter;
  // what is typed into Skyline's own questions stays here: the PDF prints them with its own made-up record
  const [own, setOwn] = useState<Record<string, string>>({});
  const values: Record<string, unknown> = { ...Object.fromEntries(Object.entries(own).map(([k, v]) => [k, v.includes("\n") ? v.split("\n") : v])), ...answers };
  const sections = applyForm(spec.sections as OwnSection[], form, spec.steps);
  const removed = currentFields(spec.sections, null, spec.steps).filter((f) => form.removed.includes(f.name)).map((f) => f.label);
  const shown = sections.filter((s) => (all || s.fields.some((f) => f.added || form.changed[f.name]) || (!letter && spec.steps.length < 2)));
  return <div className={`mx-auto space-y-3 ${phone ? "max-w-[390px]" : ""}`} data-testid="form-preview">
    {letter && !form.added.length ? <p>Staff are asked nothing.</p> : null}
    {letter ? null : <p className="text-xs text-foreground-600">Try it: answers here are never kept. A question that depends on another answer appears when you give that answer.</p>}
    {shown.filter((s) => conditionHolds(s.showIf, values)).map((s, i) => <section key={s.title ?? i} className="rounded-md border border-background-200 p-3">
      <h4 className="font-semibold">{s.title}</h4>
      {/* // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): forms managed in Document Studio by their questions, shown as people see them (fixed rules STUDIO-FORMS-REST); no configurable value. */}
      {letter ? <ul className="mt-1 text-foreground-600">{s.fields.filter((f) => !f.added).map((f) => <li key={f.name}>{f.label}</li>)}</ul>
        : <div className="mt-3 space-y-4">{s.fields.filter((f) => !f.added && conditionHolds(f.showIf, values)).map((f) => <OwnQuestion key={f.name} f={f} value={own[f.name] ?? ""} onChange={(v) => setOwn((o) => ({ ...o, [f.name]: v }))} />)}</div>}
      <AddedFields idPrefix="preview-" fields={s.fields.flatMap((f) => (f.added ? [f.added] : []))} answers={values} onChange={onAnswer} note={(f) => `${spec.whoLabel[f.by]} answers this.`}
        errors={Object.fromEntries(form.added.filter((f) => conditionHolds(f.showIf, values)).map((f) => [f.key, answerProblem(f, answers[f.key])]))} /></section>)}
    {removed.length ? <p>No longer asked: {removed.join(", ")}.</p> : null}</div>;
}
