// STUDIO-FORMS (owner 2026-12-28): the online form as a FormDelta makes it, with made-up answers: the sections come from applyForm and the added
// questions are the wizard's own inputs and checks (AddedFields, answerProblem), so the preview shows what applicants are asked. Nothing is saved.
// rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): the one question list and online preview, used by Documents & Signatures and Document Studio; protected questions come from the database (fixed rules STUDIO-FORMS); no configurable value.
import AddedFields from "@/components/shared/wizard/AddedFieldInput";
import type { FormSpec } from "@/lib/documentForms";
import { answerProblem, applyForm, conditionHolds, currentFields, type AddedField, type FormDelta } from "../../../../../supabase/functions/_shared/document-form";

// rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value.
export default function OnlineFormPreview({ spec, form, answers, onAnswer, phone = false, all = false }: { spec: FormSpec; form: FormDelta; answers: Record<string, string>; onAnswer: (name: string, value: string) => void; phone?: boolean; /** every section, not only the changed ones */ all?: boolean }) {
  const letter = spec.letter;
  const sections = applyForm(spec.sections as { title?: string; fields: { name: string; label: string; type: string; required?: boolean; added?: AddedField }[] }[], form, spec.steps);
  const removed = currentFields(spec.sections, null, spec.steps).filter((f) => form.removed.includes(f.name)).map((f) => f.label);
  return <div className={`mx-auto space-y-3 ${phone ? "max-w-[390px]" : ""}`} data-testid="form-preview">{letter && !form.added.length ? <p>Staff are asked nothing.</p> : null}{sections.filter((s) => all || s.fields.some((f) => f.added || form.changed[f.name]) || (!letter && spec.steps.length < 2)).map((s, i) => <section key={i} className="rounded-md border border-background-200 p-3">
        <h4 className="font-semibold">{s.title}</h4>
        {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value. */}
        <ul className="mt-1 text-foreground-600">{s.fields.filter((f) => !f.added && !["static", "table", "terms"].includes(f.type)).map((f) => <li key={f.name}>{f.label}{f.required ? " *" : ""}{all && (f as { help?: string }).help ? <span className="block text-xs text-foreground-500">{(f as { help?: string }).help}</span> : null}</li>)}</ul>
        <AddedFields idPrefix="preview-" fields={s.fields.flatMap((f) => (f.added ? [f.added] : []))} answers={answers} onChange={onAnswer} note={(f) => `${spec.whoLabel[f.by]} answers this.`}
          errors={Object.fromEntries(form.added.filter((f) => conditionHolds(f.showIf, answers)).map((f) => [f.key, answerProblem(f, answers[f.key])]))} /></section>)}
        {removed.length ? <p>No longer asked: {removed.join(", ")}.</p> : null}</div>;
}
